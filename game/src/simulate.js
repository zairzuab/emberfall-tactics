// A headless whole-battle player: it drives battle.js with a simple but competent captain (strike
// when a strike is good, otherwise close, mend the wounded), on both sides, until the map ends.
// It backs two things: the Node check (does a real battle finish?) and the browser's ?sim= mode,
// which returns a small JSON report of full games — proof the fight resolves to victory or defeat.

import { PLAYER_ROSTER, ENEMY_ROSTER, CLASSES } from './config.js';
import {
  createBattle, beginPhase, endPhase, moveUnit, strikeUnit, healUnit, waitUnit, healTargets,
  checkOutcome, factionCount,
} from './battle.js';
import { planForUnit } from './ai.js';
import { createRandom } from './random.js';

/** The captain's pick for one player unit: mend a badly hurt ally, else the AI's own best plan. */
function playerPlan(state, unit) {
  const mends = healTargets(state, unit)
    .map((target) => ({ target, missing: target.maxHp - target.hp }))
    .sort((a, b) => b.missing - a.missing);
  if (mends.length > 0 && mends[0].missing >= 6) return { kind: 'heal', target: mends[0].target };
  const plan = planForUnit(state, unit);
  if (plan.kind === 'wait' && mends.length > 0) return { kind: 'heal', target: mends[0].target };
  return plan;
}

/** Apply a plan (player or enemy) to the battle, rolling `random`. Returns the cue or null. */
function applyPlan(state, unit, plan, random) {
  if (!unit.alive || unit.acted || state.outcome !== null) return null;
  if (plan.kind === 'strike' && plan.target?.alive) {
    return strikeUnit(state, unit, plan.target, random);
  }
  if (plan.kind === 'move-strike') {
    moveUnit(state, unit, plan.to.col, plan.to.row);
    if (plan.target?.alive) return strikeUnit(state, unit, plan.target, random);
  }
  if (plan.kind === 'heal' && plan.target?.alive) {
    return healUnit(state, unit, plan.target, random);
  }
  if ((plan.kind === 'move' || plan.kind === 'move-strike') && plan.to !== undefined) {
    moveUnit(state, unit, plan.to.col, plan.to.row);
  }
  return waitUnit(state, unit);
}

/**
 * Play one whole battle on autopilot. Returns { seed, result, turns, playersLeft, enemiesLeft,
 * lines } where `lines` is the battle log's text. `maxTurns` stops a stalemate with result 'draw'.
 */
export function playBattle(seed, options = {}) {
  const maxTurns = options.maxTurns ?? 60;
  const random = createRandom(seed);
  const state = createBattle({ players: PLAYER_ROSTER, enemies: ENEMY_ROSTER });
  beginPhase(state, 'player');
  let guard = 0;
  while (state.outcome === null && state.turn <= maxTurns && guard < 4000) {
    guard += 1;
    if (state.phase === 'player') {
      const actors = state.units.filter((u) => u.faction === 'player' && u.alive && !u.acted);
      if (actors.length === 0) {
        endPhase(state);
        continue;
      }
      for (const unit of actors) {
        if (state.outcome !== null) break;
        if (!unit.alive || unit.acted) continue;
        applyPlan(state, unit, playerPlan(state, unit), random);
        checkOutcome(state);
      }
      if (state.outcome === null) endPhase(state);
    } else {
      const actors = state.units.filter((u) => u.faction === 'enemy' && u.alive && !u.acted)
        .sort((a, b) => b.init - a.init || a.id.localeCompare(b.id));
      for (const unit of actors) {
        if (state.outcome !== null) break;
        if (!unit.alive || unit.acted) continue;
        applyPlan(state, unit, planForUnit(state, unit), random);
        checkOutcome(state);
      }
      if (state.outcome === null) endPhase(state);
    }
  }
  const result = state.outcome === null ? 'draw' : state.outcome.result;
  return {
    seed,
    result,
    turns: state.turn,
    playersLeft: factionCount(state, 'player'),
    enemiesLeft: factionCount(state, 'enemy'),
    lines: state.log.map((line) => line.text),
  };
}

/** Play several battles and summarise the outcomes, for the ?sim= report and the Node check. */
export function battleReport(seeds, options = {}) {
  const games = seeds.map((seed) => playBattle(seed, options));
  const tally = { victory: 0, defeat: 0, draw: 0 };
  for (const game of games) tally[game.result] += 1;
  const averageTurns = games.reduce((sum, game) => sum + game.turns, 0) / Math.max(1, games.length);
  return { games, tally, averageTurns: Math.round(averageTurns * 10) / 10, classes: Object.keys(CLASSES).length };
}
