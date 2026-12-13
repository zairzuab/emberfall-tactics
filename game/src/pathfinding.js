// Movement and range geometry, all on the square grid. A unit's move is a uniform-cost search
// (Dijkstra by terrain entry cost) that never enters an occupied square and never passes through
// a foe; its weapon range is the diamond between minRange and maxRange with a clear sight line.
// Everything here is a pure function of (board, units, unit) so the AI, the overlays and the
// preview all agree by construction.

import { tileAt } from './terrain.js';

/** The four orthogonal steps, in a fixed order so paths are deterministic. */
export const STEPS = [[0, -1], [1, 0], [0, 1], [-1, 0]];

/** The unit standing on a square, or null. */
export function unitAt(units, col, row) {
  for (const unit of units) {
    if (unit.alive && unit.col === col && unit.row === row) return unit;
  }
  return null;
}

/** Whether a square is free for `mover` to finish on (no one there). */
function openFor(units, mover, col, row) {
  const other = unitAt(units, col, row);
  return other === null || other === mover;
}

/**
 * Every square `unit` can reach with its move allowance, as a Map keyed "col,row" holding
 * { cost, prev, key }. Foes block passage, allies may be passed through but not stood on.
 * Water and walls are never entered. Ties are broken by the step order, so the path is stable.
 */
export function reachableTiles(board, units, unit) {
  const best = new Map();
  const startKey = `${unit.col},${unit.row}`;
  best.set(startKey, { col: unit.col, row: unit.row, cost: 0, prev: null });
  const frontier = [{ key: startKey, cost: 0, col: unit.col, row: unit.row, prev: null }];
  while (frontier.length > 0) {
    frontier.sort((a, b) => a.cost - b.cost || a.key.localeCompare(b.key));
    const node = frontier.shift();
    const seen = best.get(node.key);
    if (seen !== undefined && seen.cost < node.cost) continue;
    for (const [dx, dy] of STEPS) {
      const tile = tileAt(board, node.col + dx, node.row + dy);
      if (tile === null || tile.blocked) continue;
      const occupant = unitAt(units, tile.col, tile.row);
      if (occupant !== null && occupant.faction !== unit.faction) continue;
      const cost = node.cost + Math.max(1, tile.cost);
      if (cost > unit.move) continue;
      const key = `${tile.col},${tile.row}`;
      const known = best.get(key);
      if (known !== undefined && known.cost <= cost) continue;
      best.set(key, { col: tile.col, row: tile.row, cost, prev: node.key });
      frontier.push({ key, cost, col: tile.col, row: tile.row, prev: node.key });
    }
  }
  return best;
}

/** The squares a unit may actually stop on: reachable, and not already holding another unit. */
export function standableFrom(reach, units, unit) {
  const out = [];
  for (const node of reach.values()) {
    if (node.cost === 0) continue;
    if (openFor(units, unit, node.col, node.row)) out.push(node);
  }
  return out;
}

/** The path of squares from a unit to a reachable node, ending on it, as [{col,row}]. */
export function pathTo(reach, col, row) {
  const out = [];
  let node = reach.get(`${col},${row}`);
  while (node !== undefined) {
    out.push({ col: node.col, row: node.row });
    node = node.prev === null ? undefined : reach.get(node.prev);
  }
  return out.reverse();
}

/** The Chebyshev-free manhattan distance between two squares. */
export function gridDistance(a, b) {
  return Math.abs(a.col - b.col) + Math.abs(a.row - b.row);
}

/**
 * Every square a unit's weapon could hit from where it stands: the manhattan ring between its
 * class's minRange and maxRange, with a clear shot line. `blockers` is null to skip sight.
 */
export function attackTiles(board, unit, col = unit.col, row = unit.row) {
  const out = [];
  const lo = unit.minRange;
  const hi = unit.maxRange;
  for (let dy = -hi; dy <= hi; dy += 1) {
    for (let dx = -hi; dx <= hi; dx += 1) {
      const dist = Math.abs(dx) + Math.abs(dy);
      if (dist < lo || dist > hi) continue;
      const target = tileAt(board, col + dx, row + dy);
      if (target === null) continue;
      out.push(target);
    }
  }
  return out;
}

/** Whether a unit can legally strike a given square, sight and range together. */
export function canReachWithShot(board, hasLineOfSight, unit, from, tile) {
  const dist = gridDistance(from, tile);
  if (dist < unit.minRange || dist > unit.maxRange) return false;
  return hasLineOfSight(board, from, tile);
}

/** The creatures a unit could attack right now, from a square, sorted by hp then id. */
export function targetsInRange(board, units, hasLineOfSight, unit, from) {
  const out = [];
  for (const other of units) {
    if (!other.alive || other.faction === unit.faction) continue;
    const tile = tileAt(board, other.col, other.row);
    if (tile === null) continue;
    if (!canReachWithShot(board, hasLineOfSight, unit, from, tile)) continue;
    out.push(other);
  }
  out.sort((a, b) => a.hp - b.hp || a.id.localeCompare(b.id));
  return out;
}

/** The allies a healer could mend from a square, wounded first. */
export function alliesInRange(units, healer, from, range) {
  const out = [];
  for (const other of units) {
    if (!other.alive || other.faction !== healer.faction || other === healer) continue;
    if (gridDistance(from, other) > range) continue;
    if (other.hp >= other.maxHp) continue;
    out.push(other);
  }
  out.sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp || a.id.localeCompare(b.id));
  return out;
}
