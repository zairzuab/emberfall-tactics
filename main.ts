/**
 * Emberfall Tactics — hand-in.
 *
 * A make.fun entry is three things: game/, screenshots/ and the dossier.json the judge reads.
 * This script does the packaging for them, at /output (or MAKEFUN_OUTPUT_DIR when running outside
 * the grader's container):
 *
 *   1. game/ is copied over as-is: static files a desktop browser opens offline, no network.
 *   2. screenshots/ is copied over as-is; the first name is the cover.
 *   3. dossier.json is produced by the vendored make.fun library from what now sits in /output,
 *      under the scorer's own caps.
 *
 * If the library refuses the entry, nothing is written and every reason found is printed instead,
 * because the grader does not show you a run's output. Locally:
 *
 *   mkdir -p /tmp/tactics-out && MAKEFUN_OUTPUT_DIR=/tmp/tactics-out node main.ts
 *
 * and `node serve.ts` to play the game at http://localhost:8080.
 */

import {
  chmodSync,
  closeSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildDossier,
  DOSSIER_MAX_BYTES,
  DOSSIER_MAX_IMAGES,
  DossierError,
  GAME_PATH_MAX_BYTES,
  INDEX_HTML_MAX_BYTES,
  type DossierCaps,
} from './vendor/makefun-game.ts';

/** The entry's own directory: game/, screenshots/ and vendor/ hang off it. */
const ENTRY_DIR = fileURLToPath(new URL('.', import.meta.url));

/** Where the hand-in lands: the grader's /output, or a stand-in when run by hand. */
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

/**
 * The scorer's caps, from reference/gate.json. Only text_max_bytes cuts the dossier's text; the
 * rest exist so a local run refuses precisely what the scorer would refuse: more than four
 * screenshots or one over 256 KiB, more than 993 entries under game/ or 48 MiB of files in it, or a
 * path under game/ over 1000 bytes. game/ is counted alongside /output's own 1000-entry cap, its
 * screenshots/ and dossier.json.
 */
const CAPS: DossierCaps = {
  text_max_bytes: 163_840,
  screenshots: { max: 4, max_bytes: 262_144 },
  game_max_files: 993,
  game_max_bytes: 48 * 1024 * 1024,
  game_path_max_bytes: 1000,
};

// ------------------------------------------------------------------ packaging

/**
 * Copy game/ and screenshots/ beside this file into the output directory, creating it if the
 * grader did not. game/ is required; screenshots/ is not (the library refuses its absence later,
 * with a better sentence than a throw from here would give).
 */
function stage(): void {
  const gameOut = join(OUTPUT_DIR, 'game');
  const shotsOut = join(OUTPUT_DIR, 'screenshots');
  const shotsIn = join(ENTRY_DIR, 'screenshots');

  mkdirSync(OUTPUT_DIR, { recursive: true });
  cpSync(join(ENTRY_DIR, 'game'), gameOut, { recursive: true });
  mkdirSync(shotsOut, { recursive: true });
  if (existsSync(shotsIn)) cpSync(shotsIn, shotsOut, { recursive: true });

  // A restrictive host umask can drop what we just wrote to 0600; a grader reading as another user
  // would then see no entry at all. Open only the trees this script created, never OUTPUT_DIR.
  openUp(gameOut);
  openUp(shotsOut);
}

/** chmod `path` and everything under it world-readable: 0755 for directories, 0644 for files. */
function openUp(path: string): void {
  let stat;
  try {
    stat = lstatSync(path);
  } catch {
    return;
  }
  if (stat.isSymbolicLink()) return;
  try {
    chmodSync(path, stat.isDirectory() ? 0o755 : 0o644);
  } catch {
    return;
  }
  if (!stat.isDirectory()) return;
  let children: string[];
  try {
    children = readdirSync(path);
  } catch {
    return;
  }
  for (const child of children) openUp(join(path, child));
}

// ------------------------------------------------------------------ the run

function run(): void {
  stage();
  let bytes: Uint8Array;
  try {
    bytes = buildDossier(OUTPUT_DIR, CAPS);
  } catch (err) {
    if (!(err instanceof DossierError)) throw err;
    console.error(explainRefusal(OUTPUT_DIR, 'game', CAPS, err));
    process.exitCode = 1;
    return;
  }
  const dossier = join(OUTPUT_DIR, 'dossier.json');
  writeFileSync(dossier, bytes);
  openUp(dossier);
  console.log(`main.ts: wrote ${dossier} (${bytes.length} bytes)`);
}

// ------------------------------------------------------------------ refusals
//
// buildDossier stops at the first rule an entry breaks. This half walks the same trees by the same
// rules and reports all of them, so one local run is enough to see everything that needs fixing.

type HandInRoot = 'game' | 'app';

/** Thousands separators, so a byte count can be read at a glance. */
const num = (value: number): string => value.toLocaleString('en-US');

/** A screenshot name: letters, digits and . _ -, 1 to 128 characters, not opening with . or -. */
const SHOT_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

const PNG_HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_HEAD = Buffer.from([0xff, 0xd8, 0xff]);

/** What an entry would earn as its refusal report: every reason, then the library's own words. */
function explainRefusal(dir: string, root: HandInRoot, caps: DossierCaps, err: Error): string {
  let reasons: string[] = [];
  try {
    reasons = [...treeReasons(dir, root, caps), ...shotReasons(dir, caps)];
  } catch {
    // Something moved under the walk. The library's own sentence below still names what it refused.
  }
  if (reasons.length === 0) return `main.ts: no dossier.json written: ${err.message}`;
  const wording = reasons.length === 1 ? '1 reason' : `${reasons.length} reasons`;
  return [
    `main.ts: no dossier.json written: buildDossier refuses this entry (${wording}):`,
    ...reasons.map((line) => `  ${line}`),
    `(buildDossier stopped at the first it met: ${err.message})`,
  ].join('\n');
}

/** The cap `caps` sets for this root, or the built-in one (or no cap) when it sets none. */
function capOf(caps: DossierCaps, root: HandInRoot, key: 'max_files' | 'max_bytes' | 'path_max_bytes'): number {
  const raw = (caps as unknown as Record<string, number | undefined>)[`${root}_${key}`];
  if (raw !== undefined) return raw;
  return key === 'path_max_bytes' ? GAME_PATH_MAX_BYTES : Infinity;
}

function isDirectory(path: string): boolean {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Everything wrong with `<root>/`: the walk buildDossier makes (every file, directory and link is
 * an entry, the files' sizes are summed), then index.html, the page a browser opens.
 */
function treeReasons(dir: string, root: HandInRoot, caps: DossierCaps): string[] {
  const treeDir = join(dir, root);
  if (!isDirectory(treeDir)) {
    return [`dossier: ${root}/ is missing or not a directory (it is a directory of static files, its index.html at its root)`];
  }

  const maxEntries = capOf(caps, root, 'max_files');
  const maxBytes = capOf(caps, root, 'max_bytes');
  const maxPath = capOf(caps, root, 'path_max_bytes');

  const reasons: string[] = [];
  const files: { path: string; bytes: number }[] = [];
  const directories: string[] = [];
  const longPaths: string[] = [];
  /** Entries per first path segment: where a count over the cap comes from. */
  const crowds = new Map<string, number>();
  let entries = 0;

  const descend = (rel: string): void => {
    const shown = rel === '' ? `${root}/` : `${root}/${rel}/`;
    let children: import('node:fs').Dirent[];
    try {
      children = readdirSync(rel === '' ? treeDir : join(treeDir, rel), { withFileTypes: true });
    } catch {
      reasons.push(`dossier: ${shown} cannot be read`);
      return;
    }
    for (const child of children) {
      const path = rel === '' ? child.name : `${rel}/${child.name}`;
      const pathBytes = Buffer.byteLength(path, 'utf8');
      if (pathBytes > maxPath) {
        longPaths.push(`dossier cap: ${root}/${path} is a path of ${num(pathBytes)} bytes (max ${num(maxPath)})`);
      }
      entries += 1;
      if (rel !== '') {
        // path is always `rel/name` here, so it holds a separator.
        const top = path.slice(0, path.indexOf('/'));
        crowds.set(top, (crowds.get(top) ?? 0) + 1);
      }
      const full = join(treeDir, path);
      const stat = lstatSync(full);
      if (stat.isDirectory()) {
        directories.push(path);
        descend(path);
      } else if (stat.isFile()) {
        files.push({ path, bytes: stat.size });
      } else {
        reasons.push(`dossier: ${root}/${path} is a symbolic link or special file (${root}/ holds plain files and directories only)`);
      }
    }
  };
  descend('');

  reasons.push(...longPaths.slice(0, 5));
  if (longPaths.length > 5) {
    reasons.push(`dossier cap: ... and ${num(longPaths.length - 5)} more paths under ${root}/ over ${num(maxPath)} bytes`);
  }

  if (entries > maxEntries) {
    const busiest = [...crowds]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([top, count]) => `${root}/${top}/ (${num(count)})`);
    reasons.push(
      `dossier cap: ${root}/ has ${num(entries)} files and directories (max ${num(maxEntries)})` +
        (busiest.length > 0 ? `; the most in ${busiest.join(', ')}` : ''),
    );
  }

  const totalBytes = files.reduce((sum, file) => sum + file.bytes, 0);
  if (totalBytes > maxBytes) {
    const largest = [...files]
      .sort((a, b) => b.bytes - a.bytes)
      .slice(0, 3)
      .map((file) => `${root}/${file.path} (${num(file.bytes)} bytes)`);
    reasons.push(
      `dossier cap: ${root}/'s files come to ${num(totalBytes)} bytes (max ${num(maxBytes)}); the largest: ${largest.join(', ')}`,
    );
  }

  const index = files.find((file) => file.path === 'index.html');
  if (directories.includes('index.html')) {
    reasons.push(`dossier: ${root}/index.html is a directory, not the page`);
  } else if (index === undefined) {
    reasons.push(`dossier: ${root}/index.html is missing (the page a browser opens, at ${root}/'s root)`);
  } else if (index.bytes > INDEX_HTML_MAX_BYTES) {
    reasons.push(`dossier cap: ${root}/index.html is ${num(index.bytes)} bytes (max ${num(INDEX_HTML_MAX_BYTES)})`);
  }

  return reasons;
}

/**
 * Everything wrong with screenshots/: the plain files whose names do not start with '.', in name
 * order, as buildDossier reads them — the first by name is the cover.
 */
function shotReasons(dir: string, caps: DossierCaps): string[] {
  const shotsDir = join(dir, 'screenshots');
  if (!isDirectory(shotsDir)) {
    return ['dossier: screenshots/ is missing or not a directory (it holds your PNG or JPEG screenshots, the first by name the cover)'];
  }

  const maxShots = Math.min(caps.screenshots?.max ?? DOSSIER_MAX_IMAGES, DOSSIER_MAX_IMAGES);
  const maxShotBytes = Math.min(caps.screenshots?.max_bytes ?? DOSSIER_MAX_BYTES, DOSSIER_MAX_BYTES);

  let names: string[];
  try {
    names = readdirSync(shotsDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && !entry.name.startsWith('.'))
      .map((entry) => entry.name)
      .sort();
  } catch {
    return ['dossier: screenshots/ cannot be read'];
  }

  const reasons: string[] = [];
  if (names.length === 0) reasons.push('dossier: screenshots/ holds no image (the first by name is the cover)');
  if (names.length > maxShots) {
    reasons.push(`dossier cap: screenshots/ has ${num(names.length)} files (max ${num(maxShots)}): ${names.join(', ')}`);
  }

  for (const name of names) {
    if (!SHOT_NAME.test(name)) {
      reasons.push(
        `dossier: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters, not starting with . or -`,
      );
    }
    const path = join(shotsDir, name);
    const size = lstatSync(path).size;
    if (size > maxShotBytes) {
      reasons.push(`dossier cap: screenshots/${name} is ${num(size)} bytes (max ${num(maxShotBytes)})`);
    }
    if (!isImage(path)) {
      reasons.push(
        `dossier: screenshots/${name} is neither a PNG nor a JPEG (screenshots/ holds only the images: keep a file such as shots.json beside it)`,
      );
    }
  }

  return reasons;
}

/** Whether a file opens as PNG or JPEG, from its first 8 bytes and no more. */
function isImage(path: string): boolean {
  const head = Buffer.alloc(8);
  const fd = openSync(path, 'r');
  try {
    readSync(fd, head, 0, head.length, 0);
  } finally {
    closeSync(fd);
  }
  return head.equals(PNG_HEAD) || head.subarray(0, JPEG_HEAD.length).equals(JPEG_HEAD);
}

// Everything above is declarations: only now, once every binding is initialized, does the run start.
run();
