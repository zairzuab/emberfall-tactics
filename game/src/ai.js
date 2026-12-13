// The Cinder warband's mind. It is deliberately simple, and readable: for the unit acting it
// scores every legal plan (strike the weakest or the one it can kill; otherwise close on the
// nearest foe, taking a better square when one is available), plus a pull toward the Ember Font
// and away from bad ground. It plans with the same rules the player obeys, then returns the plan
// as an action for battle.js to resolve, so the AI cannot cheat and always has a legal move.

import { aliveUnits } from './units.js';
import { moveOptions, walkPath, strikeTargets, strikePreview } from './battle.js';
import { gridDistance, attackTiles } from './pathfinding.js';
import { hasLineOfSight } from './terrain.js';

/** How much a plan values a kill that stops an enemy from striking back. */
const VALUE_KILL = 24;
/** How much it values getting closer to the nearest foe. */
const VALUE_APPROACH = 3;
/** How much it values standing on the Ember Font. */
const VALUE_FONT = 7;
/** How much a plan loses for standing where a foe can strike it. */
const VALUE_EXPOSURE = 2.5;

/** The nearest living foe to a square, by walking distance estimate (manhattan). */
function nearestFoe(units, unit, from) {
  let best = null;
  let bestDist = Infinity;
  for (const foe of aliveUnits(units, unit.faction === 'player' ? 'enemy' : 'player')) {
    const dist = gridDistance(from, foe);
    if (dist < bestDist) {
      bestDist = dist;
      best = foe;
    }
  }
  return { foe: best, dist: bestDist };
}

/** How many living foes could strike a square from where they stand next turn (a rough exposure). */
function exposureAt(state, unit, col, row) {
  let count = 0;
  for (const foe of aliveUnits(state.units, unit.faction === 'player' ? 'enemy' : 'player')) {
    const tile = state.board.rows[row][col];
    const dist = gridDistance({ col, row }, foe);
    if (dist < foe.minRange || dist > foe.maxRange + foe.move) continue;
    if (!hasLineOfSight(state.board, foe, tile)) continue;
    count += 1;
  }
  return count;
}

/** The score for striking a target from where the unit is (higher is better). */
function scoreStrike(state, attacker, target) {
  const preview = strikePreview(state, attacker, target);
  if (preview === null) return -Infinity;
  const expected = (preview.low + preview.high) / 2;
  const kill = preview.lethal ? VALUE_KILL : 0;
  const lowHp = (1 - target.hp / target.maxHp) * 8;
  const counterRisk = preview.counters ? (target.hp > expected ? 4 : 0) : 0;
  const bossBonus = target.boss ? 5 : 0;
  return expected * 1.6 + kill + lowHp + bossBonus - counterRisk;
}

/** The best plan for a unit: an action object battle.js can resolve, or a wait. */
export function planForUnit(state, unit) {
  const options = moveOptions(state, unit);
  const here = { col: unit.col, row: unit.row };
  let best = { kind: 'wait', score: -Infinity };
  const consider = (action) => {
    if (action.score > best.score) best = action;
  };

  // Strike from where it stands.
  for (const target of strikeTargets(state, unit)) {
    consider({ kind: 'strike', target, from: here, score: scoreStrike(state, unit, target) + 2 });
  }

  // Or step somewhere, then strike from there (or strike nothing and just take the ground).
  for (const node of options) {
    const spot = { col: node.col, row: node.row };
    const tile = state.board.rows[node.row][node.col];
    for (const foe of aliveUnits(state.units, unit.faction === 'player' ? 'enemy' : 'player')) {
      const dist = gridDistance(spot, foe);
      if (dist < unit.minRange || dist > unit.maxRange) continue;
      if (!hasLineOfSight(state.board, spot, foe)) continue;
      const moved = { ...unit, col: node.col, row: node.row };
      const preview = strikePreview(state, moved, foe);
      if (preview === null) continue;
      const expected = (preview.low + preview.high) / 2;
      const kill = preview.lethal ? VALUE_KILL : 0;
      const lowHp = (1 - foe.hp / foe.maxHp) * 8;
      const cover = tile.def * 1.5 + tile.evade * 0.12;
      const hill = tile.atkBonus * 1.2;
      const bossBonus = foe.boss ? 5 : 0;
      consider({
        kind: 'move-strike',
        target: foe,
        to: spot,
        path: walkPath(state, unit, node.col, node.row),
        score: expected * 1.6 + kill + lowHp + bossBonus + cover + hill,
      });
    }

    // Ground: closer is better, the font is best, standing in a foe's reach costs.
    const near = nearestFoe(state.units, unit, spot);
    let score = -near.dist * VALUE_APPROACH;
    if (tile.key === 'fort') score += VALUE_FONT;
    score += tile.def * 0.8 + tile.evade * 0.05;
    score -= exposureAt(state, unit, node.col, node.row) * VALUE_EXPOSURE;
    if (spot.row === 4 || spot.row === 5) score += 0.6;
    consider({ kind: 'move', to: spot, path: walkPath(state, unit, node.col, node.row), score });
  }

  return best;
}

/** Whether a unit still has a legal strike or a step worth taking from where it stands. */
function hasAnythingBetterThanWait(state, unit) {
  if (strikeTargets(state, unit).length > 0) return true;
  return moveOptions(state, unit).length > 0;
}

/**
 * The whole enemy phase, as a list of actions in the order the units act (fastest first). The AI
 * is stateless between calls: each plan is made from the battle's current state, so if the player
 * interrupts nothing is out of step. `planEnemyPhase` does not mutate the battle.
 */
export function planEnemyPhase(state) {
  const acts = aliveUnits(state.units, 'enemy')
    .filter((unit) => !unit.acted)
    .sort((a, b) => b.init - a.init || a.id.localeCompare(b.id));
  const plans = [];
  for (const unit of acts) {
    const plan = planForUnit(state, unit);
    if (plan.kind === 'wait' && hasAnythingBetterThanWait(state, unit)) {
      // Nothing scored, but the unit can still move: walk toward the nearest foe.
      const near = nearestFoe(state.units, unit, unit);
      if (near.foe !== null) {
        const options = moveOptions(state, unit);
        const step = options.sort((a, b) => gridDistance(a, near.foe) - gridDistance(b, near.foe))[0];
        if (step !== undefined) {
          plans.push({ kind: 'move', unit, to: { col: step.col, row: step.row }, path: walkPath(state, unit, step.col, step.row) });
          continue;
        }
      }
    }
    plans.push({ ...plan, unit });
  }
  return plans;
}

/** The squares the enemy warband is threatening this phase, for the player's overlay. */
export function enemyThreatTiles(state) {
  const tiles = new Map();
  for (const foe of aliveUnits(state.units, 'enemy')) {
    const squares = attackTiles(state.board, foe);
    for (const tile of squares) {
      if (!hasLineOfSight(state.board, foe, tile)) continue;
      tiles.set(`${tile.col},${tile.row}`, tile);
    }
  }
  return [...tiles.values()];
}
