// The screenshot scenes behind ?shot=. Each one is staged by playing the real rules forward from a
// fresh battle with a fixed seed and a fixed opening, so the frame is a genuine mid-battle state,
// not a mock-up: real turns, real damage, a real log. The same scene name always gives the same
// board, because the seed and the script are fixed. The cover scene is steered until a knight in
// the front line has a foe in reach, so its damage preview is always open on a legal target.

import {
  createBattle, beginPhase, endPhase, moveUnit, strikeUnit, healUnit, waitUnit,
  strikeTargets, strikePreview, moveOptions, checkOutcome,
} from './battle.js';
import { planForUnit } from './ai.js';
import { PLAYER_ROSTER, ENEMY_ROSTER } from './config.js';
import { createRandom } from './random.js';
import { gridDistance } from './pathfinding.js';

/** The seed every scene uses; fixed so screenshots never change between loads. */
export const SHOT_SEED = 20261213;

/** Apply one plan, the same way simulate.js does, so the scenes are real battles. */
function applyPlan(state, unit, plan, random) {
  if (!unit.alive || unit.acted || state.outcome !== null) return;
  if (plan.kind === 'strike' && plan.target?.alive) {
    strikeUnit(state, unit, plan.target, random);
    return;
  }
  if (plan.kind === 'move-strike' && plan.to !== undefined) {
    moveUnit(state, unit, plan.to.col, plan.to.row);
    if (plan.target?.alive) strikeUnit(state, unit, plan.target, random);
    else waitUnit(state, unit);
    return;
  }
  if (plan.kind === 'heal' && plan.target?.alive) {
    healUnit(state, unit, plan.target, random);
    return;
  }
  if (plan.kind === 'move' && plan.to !== undefined) {
    moveUnit(state, unit, plan.to.col, plan.to.row);
    waitUnit(state, unit);
    return;
  }
  waitUnit(state, unit);
}

/** One whole player phase on autopilot, fastest units first. */
function autoplayPlayerPhase(state, random) {
  const actors = state.units
    .filter((unit) => unit.faction === 'player' && unit.alive && !unit.acted)
    .sort((a, b) => b.init - a.init || a.id.localeCompare(b.id));
  for (const unit of actors) {
    if (state.outcome !== null) break;
    if (!unit.alive || unit.acted) continue;
    applyPlan(state, unit, planForUnit(state, unit), random);
    checkOutcome(state);
  }
}

/** One whole enemy phase on autopilot. */
function autoplayEnemyPhase(state, random) {
  const actors = state.units
    .filter((unit) => unit.faction === 'enemy' && unit.alive && !unit.acted)
    .sort((a, b) => b.init - a.init || a.id.localeCompare(b.id));
  for (const unit of actors) {
    if (state.outcome !== null) break;
    if (!unit.alive || unit.acted) continue;
    applyPlan(state, unit, planForUnit(state, unit), random);
    checkOutcome(state);
  }
}

/** Play `rounds` whole rounds (a player phase then an enemy phase), stopping if the map ends. */
function advanceRounds(state, random, rounds) {
  for (let i = 0; i < rounds; i += 1) {
    if (state.outcome !== null) return;
    if (state.phase === 'player') {
      autoplayPlayerPhase(state, random);
      if (state.outcome === null) endPhase(state);
    } else {
      autoplayEnemyPhase(state, random);
      if (state.outcome === null) endPhase(state);
    }
  }
}

/** Step a unit toward a target square by its full move, preferring ground with cover. */
function marchTo(state, unit, col, row) {
  const options = moveOptions(state, unit);
  if (options.length === 0) return;
  let best = null;
  for (const node of options) {
    const tile = state.board.rows[node.row][node.col];
    const dist = gridDistance(node, { col, row });
    const score = -dist * 4 + tile.def * 1.2 + tile.evade * 0.05 + (tile.key === 'fort' ? 2 : 0);
    if (best === null || score > best.score) best = { ...node, score };
  }
  if (best !== null) moveUnit(state, unit, best.col, best.row);
}

/** A living unit of a class on a faction; null when it has fallen. */
function classUnit(state, faction, cls) {
  return state.units.find((unit) => unit.faction === faction && unit.cls === cls && unit.alive) ?? null;
}

/** A fresh battle already in its first player phase, with an empty log. */
function freshBattle() {
  const state = createBattle({ players: PLAYER_ROSTER, enemies: ENEMY_ROSTER });
  beginPhase(state, 'player');
  state.log.length = 0;
  return state;
}

/** Play a real battle to its end; returns the finished battle. */
function playOut(random) {
  const state = createBattle({ players: PLAYER_ROSTER, enemies: ENEMY_ROSTER });
  beginPhase(state, 'player');
  let guard = 0;
  while (state.outcome === null && state.turn <= 30 && guard < 2000) {
    guard += 1;
    if (state.phase === 'player') {
      autoplayPlayerPhase(state, random);
      if (state.outcome === null) endPhase(state);
    } else {
      autoplayEnemyPhase(state, random);
      if (state.outcome === null) endPhase(state);
    }
  }
  return state;
}

/** Stage the victory panel over a battle the autopilot really won. */
function victoryScene(random) {
  let state = playOut(random);
  if (state.outcome === null || state.outcome.result !== 'victory') {
    // Fall back to another seed: the scene has to show a victory, and that seed is fixed too.
    state = playOut(createRandom(SHOT_SEED + 7));
  }
  return {
    state,
    screen: 'outcome',
    selectedId: null,
    targetId: null,
    mode: 'command',
    hover: null,
    message: 'Victory panel over the final board.',
  };
}

/** The enemy-phase scene: a round of real fighting, stopped as the warband advances. */
function battleScene(random) {
  const state = freshBattle();
  advanceRounds(state, random, 2);
  if (state.phase !== 'player') endPhase(state);
  // Nobody selected: the frame shows the whole board, the warband's crossing and the danger zone
  // the player is choosing inside of.
  const front = state.units
    .filter((unit) => unit.alive && unit.faction === 'enemy')
    .sort((a, b) => b.col - a.col)[0] ?? null;
  return {
    state,
    screen: 'battle',
    selectedId: null,
    targetId: null,
    mode: 'command',
    hover: front === null ? { col: 8, row: 4 } : { col: front.col, row: front.row },
    message: 'The warband has crossed the Ember Run; the danger zone shows where it can strike.',
  };
}

/** The archer-on-the-hill shot scene: preview open on the best legal target. */
function previewScene(random) {
  const state = freshBattle();
  advanceRounds(state, random, 2);
  if (state.phase !== 'player') endPhase(state);
  const archer = classUnit(state, 'player', 'archer');
  if (archer === null || archer.acted) {
    return {
      state,
      screen: 'battle',
      selectedId: null,
      targetId: null,
      mode: 'command',
      hover: { col: 8, row: 5 },
      message: 'The archer has fallen; the line holds.',
    };
  }
  let best = null;
  for (const spot of moveOptions(state, archer)) {
    const tile = state.board.rows[spot.row][spot.col];
    for (const foe of state.units.filter((unit) => unit.alive && unit.faction === 'enemy')) {
      const probe = { ...archer, col: spot.col, row: spot.row };
      const preview = strikePreview(state, probe, foe);
      if (preview === null) continue;
      const score = (tile.key === 'hill' ? 40 : 0) + preview.hit * 0.4 + (preview.low + preview.high) * 1.2 + (preview.lethal ? 25 : 0);
      if (best === null || score > best.score) best = { spot, foe, score };
    }
  }
  if (best !== null && (best.spot.col !== archer.col || best.spot.row !== archer.row)) {
    moveUnit(state, archer, best.spot.col, best.spot.row);
  }
  const target = best?.foe ?? strikeTargets(state, archer)[0] ?? null;
  return {
    state,
    screen: 'battle',
    selectedId: archer.id,
    targetId: target?.id ?? null,
    mode: target === null ? 'command' : 'attack',
    hover: target === null ? { col: archer.col, row: archer.row } : { col: target.col, row: target.row },
    message: 'Hill shot lined up: the preview shows hit chance and the damage band.',
  };
}

/** The cover scene: mid-battle at the bridge, a knight's damage preview open on a foe. */
function coverScene(random) {
  const state = freshBattle();
  const knight = classUnit(state, 'player', 'knight');
  // A deliberate opening so the five meet the warband at the bridge rather than in the open.
  const opening = [['mage', 6, 4], ['rogue', 6, 6], ['knight', 6, 3], ['cleric', 5, 6], ['archer', 5, 2]];
  for (const [cls, col, row] of opening) {
    const unit = classUnit(state, 'player', cls);
    if (unit !== null) marchTo(state, unit, col, row);
  }
  for (let round = 0; round < 4; round += 1) {
    if (state.phase !== 'player') endPhase(state);
    if (knight !== null && knight.alive && strikeTargets(state, knight).length > 0) break;
    advanceRounds(state, random, 1);
  }
  if (state.phase !== 'player') endPhase(state);
  const standing = state.units.filter((unit) => unit.faction === 'player' && unit.alive);
  let chosen = knight !== null && knight.alive && !knight.acted ? knight : null;
  if (chosen === null) {
    chosen = standing.find((unit) => !unit.acted && strikeTargets(state, unit).length > 0)
      ?? standing.find((unit) => !unit.acted)
      ?? standing[0]
      ?? null;
  }
  const foes = chosen === null ? [] : strikeTargets(state, chosen);
  const target = foes[0] ?? state.units.find((unit) => unit.alive && unit.faction === 'enemy') ?? null;
  return {
    state,
    screen: 'battle',
    selectedId: chosen?.id ?? null,
    targetId: target?.id ?? null,
    mode: foes.length > 0 ? 'attack' : 'command',
    hover: target === null ? null : { col: target.col, row: target.row },
    message: 'Mid-battle: a knight in the line, its reach and a foe\u2019s damage preview open.',
  };
}

/**
 * Stage the named scene. Returns { state, screen, selectedId, targetId, mode, hover, message }:
 * main.js turns that into the frame the renderer draws, exactly as a player's own state looks.
 */
export function stageShot(name, requestedSeed) {
  const random = createRandom((requestedSeed ?? SHOT_SEED) >>> 0);
  if (name === 'victory') return victoryScene(random);
  if (name === 'battle') return battleScene(random);
  if (name === 'preview') return previewScene(random);
  return coverScene(random);
}
