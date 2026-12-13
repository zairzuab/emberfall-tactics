// The page's one script: it owns the canvas, the clock, the animation queue and the camera of
// selection, and it calls the rules (battle.js), the enemy brain (ai.js), the sound board
// (audio.js), the keyboard and mouse (input.js) and the painter (render.js). The rules never ask
// who is playing: the same calls serve a human click, the AI's plan and the screenshot scenes.
//
// Two query flags make the page pose for the kit without changing how it plays:
//   ?shot=cover|battle|preview|victory   stage a fixed scene, paint it, raise window.__shotReady
//   ?sim=1                              run whole battles headless and return the JSON report
//   ?seed=…                             seed the dice (battles are otherwise unseeded)

import { VIEW, BEAT, COLORS, tileAtPoint, BOARD } from './config.js';
import {
  createBattle, beginPhase, endPhase, moveUnit, strikeUnit, healUnit, waitUnit,
  strikeTargets, strikePreview, healTargets, healPreview, moveOptions, reachMap, walkPath,
  stripEntries, factionWaiting, checkOutcome, factionCount, isOver,
} from './battle.js';
import { PLAYER_ROSTER, ENEMY_ROSTER } from './config.js';
import { createRandom } from './random.js';
import { createInput, COMMANDS } from './input.js';
import { createAudio } from './audio.js';
import { planForUnit, planEnemyPhase, enemyThreatTiles } from './ai.js';
import { drawFrame, describeScreen, blurbFor } from './render.js';
import { stageShot } from './shots.js';
import { battleReport } from './simulate.js';
import { healthFraction, fullName } from './units.js';

const params = new URLSearchParams(window.location.search);

/* ------------------------------------------------------------------ the canvas and the clock */

const canvas = document.getElementById('game');
const status = document.getElementById('status');
const ctx = canvas.getContext('2d');

/** Fit the logical 1280x800 canvas to the window, crisp on high-density screens. */
function resize() {
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  const scale = Math.min(window.innerWidth / VIEW.width, window.innerHeight / VIEW.height);
  const cssW = Math.floor(VIEW.width * scale);
  const cssH = Math.floor(VIEW.height * scale);
  canvas.style.width = `${cssW}px`;
  canvas.style.height = `${cssH}px`;
  canvas.width = Math.round(VIEW.width * dpr);
  canvas.height = Math.round(VIEW.height * dpr);
  ctx.setTransform(canvas.width / VIEW.width, 0, 0, canvas.height / VIEW.height, 0, 0);
}
resize();
window.addEventListener('resize', resize);

/* ------------------------------------------------------------------------ the page's state */

/** Everything the renderer reads. It is the battle plus the small view model around it. */
const ui = {
  state: null,
  screen: 'title',
  selectedId: null,
  selected: null,
  preview: null,
  path: [],
  reachKeys: new Set(),
  attackKeys: new Set(),
  healKeys: new Set(),
  threatKeys: new Set(),
  targets: [],
  strip: [],
  hover: null,
  hoverTile: null,
  terrainTile: null,
  terrainBlurb: '',
  cursor: null,
  clock: 0,
  pulse: 0,
  soundOn: true,
  showThreat: false,
  playerWaiting: 0,
  enemyWaiting: 0,
  outcomeStats: null,
  floats: [],
  unitEffects: [],
  unitAnim: {},
  message: '',
};

const audio = createAudio();
const input = createInput(canvas, audio);
// A read-only hook for local debugging and for the screenshot script's own checks.
if (params.get('debug') !== null) window.__ui = ui;
let random = createRandom(resolveSeed());
let battleSeed = resolveSeed();

/** `?seed=` when given, otherwise a fresh seed per load so a replay is a different battle. */
function resolveSeed() {
  const raw = params.get('seed');
  if (raw !== null && /^\d+$/.test(raw)) return Number(raw) >>> 0;
  return (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0;
}

/** A fresh battle, with the camera reset. */
function newBattle() {
  ui.state = createBattle({ players: PLAYER_ROSTER, enemies: ENEMY_ROSTER });
  random = createRandom(battleSeed);
  beginPhase(ui.state, 'player');
  ui.selectedId = null;
  ui.preview = null;
  ui.path = [];
  ui.reachKeys = new Set();
  ui.attackKeys = new Set();
  ui.healKeys = new Set();
  ui.targets = [];
  ui.showThreat = false;
  ui.cursor = null;
  ui.floats = [];
  ui.unitAnim = {};
  ui.screen = 'battle';
  clearOverlays();
  sync();
  audio.play('turn');
  announce();
}

/* ------------------------------------------------------------------------- view model glue */

/** Recompute the panels and the overlays from the battle and the current selection. */
function sync() {
  const state = ui.state;
  if (state === null) return;
  ui.selected = state.units.find((unit) => unit.id === ui.selectedId && unit.alive) ?? null;
  if (ui.screen !== 'battle') {
    ui.strip = stripEntries(state);
    ui.preview = null;
    ui.reachKeys = new Set();
    ui.attackKeys = new Set();
    ui.healKeys = new Set();
    return;
  }
  ui.strip = stripEntries(state);
  ui.playerWaiting = factionWaiting(state, 'player');
  ui.enemyWaiting = factionWaiting(state, 'enemy');
  const unit = ui.selected;
  const mine = unit !== null && unit.faction === state.phase && !unit.acted;

  ui.reachKeys = new Set();
  ui.attackKeys = new Set();
  ui.healKeys = new Set();
  ui.targets = [];

  if (mine) {
    if (unit.heal !== null) {
      for (const ally of healTargets(state, unit)) ui.healKeys.add(`${ally.col},${ally.row}`);
    }
    if (!unit.moved) {
      for (const node of moveOptions(state, unit)) ui.reachKeys.add(`${node.col},${node.row}`);
    }
    // Strike squares: every square in the weapon's band with a clear line, from where it stands.
    for (const foe of state.units) {
      if (!foe.alive || foe.faction === unit.faction) continue;
      if (strikePreview(state, unit, foe) !== null) {
        ui.attackKeys.add(`${foe.col},${foe.row}`);
        ui.targets.push(foe);
      }
    }
    // While it still has its move, show where a strike could land after stepping.
    if (!unit.moved) {
      for (const node of moveOptions(state, unit)) {
        for (const foe of state.units) {
          if (!foe.alive || foe.faction === unit.faction) continue;
          const probe = { ...unit, col: node.col, row: node.row };
          if (strikePreview(state, probe, foe) !== null) {
            ui.attackKeys.add(`${foe.col},${foe.row}`);
            if (!ui.targets.includes(foe)) ui.targets.push(foe);
          }
        }
      }
    }
  }

  // The enemy's danger zone, only while the player is choosing.
  ui.showThreat = state.phase === 'player' && ui.screen === 'battle';
  ui.threatKeys = new Set();
  if (ui.showThreat) {
    for (const tile of enemyThreatTiles(state)) ui.threatKeys.add(`${tile.col},${tile.row}`);
  }

  ui.unitEffects = [];
  if (unit !== null) {
    if (unit.burn !== null) ui.unitEffects.push(`Burning: ${unit.burn.damage} a turn, ${unit.burn.turns} left`);
    if (unit.heal !== null) ui.unitEffects.push(`Mends ${unit.heal.amount} HP at range ${unit.heal.range}`);
    if (unit.burnAttack !== null) ui.unitEffects.push(`Sets the struck foe burning (${unit.burnAttack.damage} a turn)`);
    if (unit.cls === 'knight') ui.unitEffects.push('Shieldwall: +2 DEF to an adjacent ally');
    if (unit.boss) ui.unitEffects.push('Cinder Wave: scorches the ground each enemy phase');
  }
  ui.terrainTile = unit === null ? null : state.board.rows[unit.row][unit.col];
  ui.terrainBlurb = ui.terrainTile === null ? '' : blurbFor(ui.terrainTile);
  if (state.outcome !== null) {
    ui.screen = 'outcome';
    ui.outcomeStats = {
      turns: state.outcome.turn,
      felled: state.stats.felled,
      standing: factionCount(state, 'player'),
      damage: state.stats.damageDealt,
      taken: state.stats.damageTaken,
      worst: state.stats.worst,
    };
    audio.play(state.outcome.result === 'victory' ? 'victory' : 'defeat');
    saveBest();
  }
}

/** Clear the transient overlays when the selection changes. */
function clearOverlays() {
  ui.path = [];
  ui.preview = null;
}

/** Push the live-region text so a screen reader follows the battle. */
function announce() {
  if (status === null) return;
  const text = describeScreen(ui);
  if (status.textContent !== text) status.textContent = text;
}

/** Remember the fastest victory in this browser, shown on the title screen. */
function saveBest() {
  try {
    const key = 'emberfall.best';
    const prev = Number(window.localStorage.getItem(key) ?? '0');
    const outcome = ui.state.outcome;
    if (outcome === null || outcome.result !== 'victory') return;
    if (prev === 0 || outcome.turn < prev) window.localStorage.setItem(key, String(outcome.turn));
  } catch {
    // A private window may refuse storage; the game plays on without a record.
  }
}

/* ------------------------------------------------------------------------- animation queue */

/** Rise a number over a square. */
function spawnFloat(col, row, text, color, size = 22) {
  ui.floats.push({ col, row, text, color, size, life: BEAT.float, maxLife: BEAT.float });
}

/** Mark a unit as lifting or flashing, for the next few frames. */
function animateUnit(unit, { lift = 0, flash = 0 } = {}) {
  if (unit === null || unit === undefined) return;
  const current = ui.unitAnim[unit.id] ?? { lift: 0, flash: 0 };
  ui.unitAnim[unit.id] = {
    lift: Math.max(current.lift, lift),
    flash: Math.max(current.flash, flash),
  };
}

/**
 * Turn a rule's cue into sight and sound: a strike lunges, a hit flashes and a number rises, a
 * death fades, a mend glows green. This is the only place a cue becomes an animation.
 */
function playCue(cue) {
  if (cue === null || cue === undefined) return;
  if (cue.kind === 'move') {
    animateUnit(cue.unit, { lift: 3 });
    audio.play('move');
    return;
  }
  if (cue.kind === 'strike') {
    animateUnit(cue.attacker, { lift: 5 });
    animateUnit(cue.defender, { flash: 0.9, lift: 2 });
    if (cue.hit) {
      spawnFloat(cue.defender.col, cue.defender.row, `-${cue.damage}`, '#ffd7c2', 24);
      audio.play('hit');
    } else {
      spawnFloat(cue.defender.col, cue.defender.row, 'miss', '#c8d6e4', 17);
      audio.play('miss');
    }
    if (cue.burn !== null) {
      spawnFloat(cue.burn.target.col, cue.burn.target.row, 'burning', '#ff9c5a', 15);
    }
    if (cue.counter !== null && cue.counter.hit) {
      spawnFloat(cue.attacker.col, cue.attacker.row, `-${cue.counter.damage}`, '#ffb0b0', 20);
    }
    if (cue.defenderDied || (cue.counter !== null && cue.counter.died)) audio.play('die');
    return;
  }
  if (cue.kind === 'heal') {
    animateUnit(cue.defender, { lift: 2 });
    spawnFloat(cue.defender.col, cue.defender.row, `+${cue.amount}`, '#8ef0c4', 22);
    audio.play('heal');
    return;
  }
  if (cue.kind === 'burn') {
    animateUnit(cue.unit, { flash: 0.5 });
    spawnFloat(cue.unit.col, cue.unit.row, `-${cue.amount}`, '#ff9c5a', 18);
    audio.play('burn');
    return;
  }
  if (cue.kind === 'die') {
    audio.play('die');
    return;
  }
  if (cue.kind === 'wait') {
    audio.play('select');
  }
}

/* ---------------------------------------------------------------------------- player orders */

/** Select one of the player's units, or clear the selection with null. */
function select(unit) {
  ui.selectedId = unit?.id ?? null;
  clearOverlays();
  ui.cursor = unit === null ? null : { col: unit.col, row: unit.row };
  if (unit !== null) audio.play('select');
  sync();
  announce();
}

/** Step the selected unit to a square it can reach; the move does not spend its action. */
function orderMove(col, row) {
  const unit = ui.selected;
  if (unit === null) return false;
  const cue = moveUnit(ui.state, unit, col, row);
  if (cue === null) return false;
  playCue(cue);
  ui.path = [];
  ui.cursor = { col, row };
  if (ui.state.phase === 'enemy') {
    // never moves on the warband's phase; kept for safety
    endPlayerPhase();
    return true;
  }
  sync();
  announce();
  return true;
}

/** Show the damage preview for a foe, if the selected unit can strike it. */
function orderPreview(foe) {
  const unit = ui.selected;
  if (unit === null || foe === null) return false;
  const preview = strikePreview(ui.state, unit, foe);
  if (preview === null) return false;
  ui.preview = preview;
  ui.hover = { col: foe.col, row: foe.row };
  ui.hoverTile = ui.state.board.rows[foe.row][foe.col];
  sync();
  return true;
}

/** Commit the strike the preview is showing. */
function orderStrike() {
  const unit = ui.selected;
  const preview = ui.preview;
  if (unit === null || preview === null) return false;
  const foe = preview.defender;
  const cue = strikeUnit(ui.state, unit, foe, random);
  if (cue === null) return false;
  playCue(cue);
  ui.preview = null;
  ui.cursor = { col: foe.col, row: foe.row };
  if (!isOver(ui.state)) {
    // A unit that struck has spent its action; select the next one that can still act.
    autoSelectNext();
  }
  sync();
  announce();
  return true;
}

/** Mend the ally the preview names. */
function orderHeal(target) {
  const unit = ui.selected;
  if (unit === null || target === null) return false;
  const cue = healUnit(ui.state, unit, target, random);
  if (cue === null) return false;
  playCue(cue);
  if (!isOver(ui.state)) autoSelectNext();
  sync();
  announce();
  return true;
}

/** Stand the selected unit down. */
function orderWait() {
  const unit = ui.selected;
  if (unit === null) return false;
  const cue = waitUnit(ui.state, unit);
  if (cue !== null) playCue(cue);
  if (!isOver(ui.state)) autoSelectNext();
  sync();
  announce();
  return true;
}

/** Select the fastest unit that has not acted, so the player never has to hunt for one. */
function autoSelectNext() {
  const next = ui.state.units
    .filter((unit) => unit.faction === 'player' && unit.alive && !unit.acted)
    .sort((a, b) => b.init - a.init || a.id.localeCompare(b.id))[0] ?? null;
  ui.selectedId = next?.id ?? null;
  clearOverlays();
  ui.cursor = next === null ? null : { col: next.col, row: next.row };
  sync();
}

/** A click or Enter on a square: pick, move, preview or strike depending on what is there. */
function activateSquare(col, row) {
  const state = ui.state;
  if (state === null || ui.screen !== 'battle' || state.phase !== 'player') return;
  const occupant = state.units.find((unit) => unit.alive && unit.col === col && unit.row === row) ?? null;

  // A foe: preview its strike, or mend it if it is an ally in mend range.
  if (occupant !== null && ui.selected !== null && occupant.faction !== ui.selected.faction) {
    if (ui.preview !== null && ui.preview.defender === occupant) {
      orderStrike();
      return;
    }
    if (orderPreview(occupant)) return;
  }
  if (occupant !== null && ui.selected !== null && occupant.faction === ui.selected.faction && occupant !== ui.selected) {
    if (ui.healKeys.has(`${col},${row}`)) {
      orderHeal(occupant);
      return;
    }
    select(occupant);
    return;
  }
  // One of your own units: select it.
  if (occupant !== null && occupant.faction === 'player') {
    select(occupant);
    return;
  }
  // An empty square in reach: walk there.
  if (ui.selected !== null && ui.reachKeys.has(`${col},${row}`)) {
    orderMove(col, row);
    return;
  }
  // Nothing to do there: drop the selection.
  if (ui.preview !== null) {
    ui.preview = null;
    sync();
    return;
  }
  if (ui.selected !== null) select(null);
}

/** End the player's phase and hand the map to the warband. */
function endPlayerPhase() {
  if (ui.state === null || ui.state.phase !== 'player' || isOver(ui.state)) return;
  const result = endPhase(ui.state);
  if (result === null) return;
  ui.selectedId = null;
  clearOverlays();
  ui.cursor = null;
  sync();
  audio.play('turn');
  announce();
  enemyTimer = 0.45;
}

/* ------------------------------------------------------------------------- the enemy phase */

let enemyTimer = 0;
let enemyQueue = [];

/** Take one enemy plan off the queue and resolve it, one unit every beat. */
function stepEnemyPhase() {
  const state = ui.state;
  if (state === null || isOver(state)) return;
  if (state.phase !== 'enemy') return;
  if (enemyQueue.length === 0) {
    enemyQueue = planEnemyPhase(state);
    if (enemyQueue.length === 0) {
      const result = endPhase(state);
      if (result !== null) {
        audio.play('turn');
        sync();
        announce();
      }
      return;
    }
  }
  const plan = enemyQueue.shift();
  const unit = plan.unit;
  if (unit === undefined || !unit.alive || unit.acted) return;
  if (plan.kind === 'strike' && plan.target?.alive) {
    playCue(strikeUnit(state, unit, plan.target, random));
  } else if (plan.kind === 'move-strike' && plan.to !== undefined) {
    playCue(moveUnit(state, unit, plan.to.col, plan.to.row));
    if (plan.target?.alive) playCue(strikeUnit(state, unit, plan.target, random));
    else waitUnit(state, unit);
  } else if (plan.kind === 'move' && plan.to !== undefined) {
    playCue(moveUnit(state, unit, plan.to.col, plan.to.row));
    waitUnit(state, unit);
  } else {
    waitUnit(state, unit);
  }
  checkOutcome(state);
  sync();
  announce();
  enemyTimer = 0.5;
}

/* -------------------------------------------------------------------------- the input pump */

/** Run one command from the keyboard or a click. */
function runCommand(entry) {
  const cmd = entry.cmd;
  const state = ui.state;

  if (cmd === COMMANDS.SOUND) {
    ui.soundOn = !ui.soundOn;
    audio.setMuted(!ui.soundOn);
    return;
  }
  if (cmd === COMMANDS.RESTART) {
    if (ui.screen !== 'title') {
      newBattle();
      return;
    }
  }
  if (ui.screen === 'title') {
    if (cmd === COMMANDS.CONFIRM) newBattle();
    return;
  }
  if (ui.screen === 'outcome') {
    if (cmd === COMMANDS.CONFIRM) newBattle();
    if (cmd === COMMANDS.CANCEL) {
      ui.screen = 'title';
      battleSeed = resolveSeed();
      sync();
    }
    return;
  }
  if (state === null) return;

  if (cmd === COMMANDS.CONFIRM && entry.pointer != null) {
    const p = entry.pointer;
    // The header buttons come first, then the board.
    if (p.y >= 22 && p.y <= 62) {
      if (p.x >= VIEW.width - 246 && p.x <= VIEW.width - 136) {
        if (state.phase === 'player') endPlayerPhase();
        return;
      }
      if (p.x >= VIEW.width - 126 && p.x <= VIEW.width - 20) {
        ui.soundOn = !ui.soundOn;
        audio.setMuted(!ui.soundOn);
        return;
      }
    }
    const square = tileAtPoint(p.x, p.y);
    if (square === null) return;
    // A click also moves the keyboard cursor, so the two input styles agree.
    ui.cursor = { col: square.col, row: square.row };
    ui.hover = square;
    ui.hoverTile = state.board.rows[square.row][square.col];
    activateSquare(square.col, square.row);
    return;
  }

  if (cmd === COMMANDS.END) {
    if (state.phase === 'player') endPlayerPhase();
    return;
  }
  if (cmd === COMMANDS.CANCEL) {
    if (ui.preview !== null) {
      ui.preview = null;
      sync();
      return;
    }
    if (ui.selected !== null) select(null);
    return;
  }
  // The keyboard cursor.
  const step = {
    [COMMANDS.LEFT]: [-1, 0],
    [COMMANDS.RIGHT]: [1, 0],
    [COMMANDS.UP]: [0, -1],
    [COMMANDS.DOWN]: [0, 1],
  }[cmd];
  if (step !== undefined) {
    if (state.phase !== 'player') return;
    const base = ui.cursor ?? { col: 0, row: 0 };
    const col = Math.max(0, Math.min(BOARD.cols - 1, base.col + step[0]));
    const row = Math.max(0, Math.min(BOARD.rows - 1, base.row + step[1]));
    ui.cursor = { col, row };
    ui.hover = { col, row };
    ui.hoverTile = state.board.rows[row][col];
    // Trace the walk to the square under the cursor, so the path is visible before the order.
    ui.path = [];
    if (ui.selected !== null && ui.selected.faction === 'player' && !ui.selected.acted) {
      if (ui.reachKeys.has(`${col},${row}`)) ui.path = walkPath(state, ui.selected, col, row);
      const occupant = state.units.find((unit) => unit.alive && unit.col === col && unit.row === row);
      if (occupant !== null && occupant.faction === 'enemy') orderPreview(occupant);
      else if (ui.preview !== null) {
        ui.preview = null;
        sync();
      }
    }
    audio.play('select');
    return;
  }
  if (cmd === COMMANDS.CONFIRM) {
    const at = ui.cursor;
    if (at === null) {
      autoSelectNext();
      return;
    }
    activateSquare(at.col, at.row);
  }
}

/* ------------------------------------------------------------------------------ the frame */

let lastTime = 0;

/** One animation frame: pump input, tick the clocks, advance the enemy phase, paint. */
function frame(now) {
  const dt = Math.min(0.05, lastTime === 0 ? 1 / 60 : (now - lastTime) / 1000);
  lastTime = now;
  ui.clock += dt;
  ui.pulse = 0.5 + Math.sin(ui.clock * 2.4) * 0.5;

  for (const entry of input.take()) runCommand(entry);

  if (ui.state !== null) {
    if (ui.state.banner !== null && ui.state.banner.left > 0) {
      ui.state.banner.left = Math.max(0, ui.state.banner.left - dt);
    }
    if (ui.state.phase === 'enemy' && ui.screen === 'battle' && !isOver(ui.state)) {
      enemyTimer -= dt;
      if (enemyTimer <= 0) stepEnemyPhase();
    }
  }

  // Floats rise and fade; unit lifts settle; flashes decay.
  ui.floats = ui.floats.filter((float) => {
    float.life -= dt;
    return float.life > 0;
  });
  for (const [id, anim] of Object.entries(ui.unitAnim)) {
    anim.lift = Math.max(0, anim.lift - dt * 26);
    anim.flash = Math.max(0, anim.flash - dt * 4.2);
    if (anim.lift === 0 && anim.flash === 0) delete ui.unitAnim[id];
  }

  // The pointer's hover, when the mouse is over the board.
  const p = input.pointer();
  if (p !== null && ui.screen === 'battle') {
    const square = tileAtPoint(p.x, p.y);
    ui.hover = square;
    ui.hoverTile = square === null || ui.state === null ? null : ui.state.board.rows[square.row][square.col];
    if (square !== null && ui.selected !== null && ui.state.phase === 'player') {
      const occupant = ui.state.units.find((unit) => unit.alive && unit.col === square.col && unit.row === square.row);
      if (occupant !== null && occupant.faction === 'enemy') orderPreview(occupant);
      else if (ui.preview !== null) {
        ui.preview = null;
        sync();
      }
      ui.path = ui.reachKeys.has(`${square.col},${square.row}`) && ui.selected.moved === false
        ? walkPath(ui.state, ui.selected, square.col, square.row)
        : [];
    }
  } else if (p === null) {
    ui.path = [];
  }

  paint();
  window.requestAnimationFrame(frame);
}

/** Paint one frame and keep the live region in step. */
function paint() {
  ctx.clearRect(0, 0, VIEW.width, VIEW.height);
  drawFrame(ctx, ui);
  announce();
}

/* ------------------------------------------------------------------------ the screenshot scenes */

/** Stage `?shot=`, paint twice, and tell the kit the frame is ready. */
function poseForShot(name) {
  const scene = stageShot(name, Number(params.get('seed') ?? 0) || undefined);
  ui.state = scene.state;
  ui.screen = scene.screen;
  ui.selectedId = scene.selectedId;
  ui.preview = null;
  ui.cursor = null;
  ui.hover = scene.hover ?? null;
  ui.floats = [];
  ui.unitAnim = {};
  ui.clock = 2.2;
  ui.pulse = 0.5;
  ui.showThreat = scene.state.phase === 'enemy';
  sync();
  if (scene.selectedId !== null) {
    const unit = scene.state.units.find((u) => u.id === scene.selectedId) ?? null;
    if (unit !== null && scene.targetId !== null) {
      const target = scene.state.units.find((u) => u.id === scene.targetId) ?? null;
      if (target !== null) {
        const preview = strikePreview(scene.state, unit, target);
        if (preview !== null) ui.preview = preview;
      }
    }
  }
  if (ui.hover !== null) ui.hoverTile = scene.state.board.rows[ui.hover.row][ui.hover.col];
  if (ui.screen === 'outcome') {
    const state = scene.state;
    ui.outcomeStats = {
      turns: state.outcome.turn,
      felled: state.stats.felled,
      standing: factionCount(state, 'player'),
      damage: state.stats.damageDealt,
      taken: state.stats.damageTaken,
      worst: state.stats.worst,
    };
  }
  // The banner would cover the board in a still; keep it out of the shot.
  if (scene.state.banner !== null) scene.state.banner = { ...scene.state.banner, left: 0 };
  paint();
  paint();
  window.__shotReady = true;
}

/* ----------------------------------------------------------------------------- the sim report */

/** `?sim=1`: play whole battles headless and answer with the JSON report. */
function runSim() {
  const seeds = [];
  const count = Number(params.get('games') ?? 24);
  const base = Number(params.get('seed') ?? 1);
  for (let i = 0; i < count; i += 1) seeds.push(base + i);
  const report = battleReport(seeds);
  window.__simReport = report;
  const pre = document.createElement('pre');
  pre.id = 'sim';
  pre.textContent = JSON.stringify(report, null, 2);
  document.body.appendChild(pre);
  if (status !== null) status.textContent = `Simulated ${seeds.length} battles: ${report.tally.victory} victories.`;
}

/* ----------------------------------------------------------------------------------- the boot */

if (params.get('sim') !== null) {
  runSim();
} else if (params.get('shot') !== null) {
  poseForShot(params.get('shot'));
} else {
  ui.screen = 'title';
  paint();
  window.requestAnimationFrame(frame);
}
