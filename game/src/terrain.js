// The battlefield: turns the map strings in config.js into a grid of tiles, and answers the
// questions the rest of the game asks of it (what terrain is here, can a unit stand there, what
// does it cost, does it block a shot's line, where would the Warden's cinders fall). Decoration
// variants are hashed from the coordinates so a map always looks the same.

import { BOARD, MAP, TERRAIN, TERRAIN_SYMBOLS } from './config.js';

/** A cheap deterministic hash of a square, 0..999: used to vary tree and rock placement. */
export function tileHash(col, row, salt = 0) {
  let h = (col * 73856093) ^ (row * 19349663) ^ (salt * 83492791);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return Math.abs(h ^ (h >>> 16)) % 1000;
}

/** One square of the field. */
function makeTile(col, row, symbol) {
  const key = TERRAIN_SYMBOLS[symbol];
  const terrain = TERRAIN[key];
  if (terrain === undefined) throw new Error(`terrain.js: map symbol ${symbol} at ${col},${row} names no terrain`);
  return {
    col,
    row,
    symbol,
    key,
    name: terrain.name,
    blocked: terrain.blocked === true,
    blocksSight: terrain.blocksSight === true,
    cost: terrain.cost,
    def: terrain.def,
    evade: terrain.evade,
    atkBonus: terrain.atk,
    heals: terrain.heals ?? 0,
    burn: terrain.burn ?? 0,
    variant: tileHash(col, row),
  };
}

/** The whole field from config's map, plus a stable tile lookup by "col,row". */
export function createBoard() {
  const rows = [];
  for (let row = 0; row < BOARD.rows; row += 1) {
    const line = MAP[row] ?? '';
    const tiles = [];
    for (let col = 0; col < BOARD.cols; col += 1) {
      tiles.push(makeTile(col, row, line[col] ?? '.'));
    }
    rows.push(tiles);
  }
  return { rows, cols: BOARD.cols, rowCount: BOARD.rows };
}

/** Whether a square exists on the field. */
export function insideBoard(board, col, row) {
  return col >= 0 && row >= 0 && col < board.cols && row < board.rowCount;
}

/** The tile at a square, or null when the square is off the field. */
export function tileAt(board, col, row) {
  if (!insideBoard(board, col, row)) return null;
  return board.rows[row][col];
}

/** Every tile, in reading order. */
export function allTiles(board) {
  const out = [];
  for (const row of board.rows) for (const tile of row) out.push(tile);
  return out;
}

/** The four neighbours of a square, on the field only. */
export function neighbours(board, col, row) {
  const out = [];
  const offsets = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (const [dx, dy] of offsets) {
    const tile = tileAt(board, col + dx, row + dy);
    if (tile !== null) out.push(tile);
  }
  return out;
}

/** What it costs a unit to step onto a square, or Infinity when no one can. */
export function stepCost(tile) {
  return tile === null || tile.blocked ? Infinity : tile.cost;
}

/** Whether a shot's line may pass through this square (walls stop it, woods do not). */
function seesThrough(tile) {
  return !tile.blocksSight;
}

/**
 * Whether a unit on `from` can see the square `to`, by the Bresenham walk used for shots: the
 * squares strictly between them must not block sight, so a wall shadows what is behind it.
 */
export function hasLineOfSight(board, from, to) {
  let x0 = from.col;
  let y0 = from.row;
  const x1 = to.col;
  const y1 = to.row;
  const dx = Math.abs(x1 - x0);
  const dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;
  for (let guard = 0; guard < 64; guard += 1) {
    if (x0 === x1 && y0 === y1) return true;
    const e2 = 2 * err;
    if (e2 > -dy) {
      err -= dy;
      x0 += sx;
    }
    if (e2 < dx) {
      err += dx;
      y0 += sy;
    }
    if (x0 === x1 && y0 === y1) return true;
    const tile = tileAt(board, x0, y0);
    if (tile === null || !seesThrough(tile)) return false;
  }
  return true;
}

/** The tiles a Cinder Wave from `centre` would scorch: plains, hills and woods within radius. */
export function scorchArea(board, centre, radius) {
  const out = [];
  for (const tile of allTiles(board)) {
    const dist = Math.abs(tile.col - centre.col) + Math.abs(tile.row - centre.row);
    if (dist === 0 || dist > radius) continue;
    if (tile.blocked) continue;
    if (tile.key === 'fort') continue;
    out.push(tile);
  }
  return out;
}

/** A short label for the terrain panel, e.g. "Pine Forest (4,2)". */
export function describeTile(tile) {
  const def = tile.def > 0 ? ` +${tile.def} DEF` : '';
  const ev = tile.evade > 0 ? ` ${tile.evade}% evade` : '';
  return `${tile.name}${def}${ev}`;
}
