// Battle state and the rules of a turn: what can be done now (select, move, strike, mend, wait,
// end the phase), and how an action resolves into log lines and an animation cue. This is the one
// module that changes the battle; input and the AI both call it, so player and enemies obey the
// same rules. Animations are described, not played: the cue is returned and main.js runs it.

import { BANNER_TIME } from './config.js';
import { createBoard } from './terrain.js';
import { createUnits, aliveUnits, unitOnSquare, fullName, remainingActors, turnOrder } from './units.js';
import { reachableTiles, standableFrom, pathTo, canReachWithShot, targetsInRange, alliesInRange, gridDistance } from './pathfinding.js';
import { previewStrike, previewHeal, rollDamage, rollHit, rollHeal, describeHit } from './combat.js';
import { hasLineOfSight, scorchArea } from './terrain.js';

/** The most lines the combat log keeps. */
const LOG_LIMIT = 60;

/**
 * A fresh battle: an empty log, the player to act first, and an opening note. `seed` seeds nothing
 * here (dice live in random.js) but is kept on the state for the screenshot scenes' report.
 */
export function createBattle(roster) {
  const board = createBoard();
  const units = createUnits(roster.players, roster.enemies);
  return {
    board,
    units,
    phase: 'player',
    turn: 1,
    log: [],
    pending: null,
    banner: { text: 'Player Phase', sub: 'Ember Watch to act', left: 0, faction: 'player' },
    outcome: null,
    logSeq: 0,
    stats: { damageDealt: 0, damageTaken: 0, worst: 0, felled: 0, mends: 0 },
  };
}

/** Add one line to the battle log, oldest first, newest last, trimmed to LOG_LIMIT. */
export function pushLog(state, text, tone = 'plain') {
  state.logSeq += 1;
  state.log.push({ id: state.logSeq, text, tone });
  if (state.log.length > LOG_LIMIT) state.log.splice(0, state.log.length - LOG_LIMIT);
}

/** Raise the phase banner over the board for BANNER_TIME seconds. */
function showBanner(state, text, sub, faction) {
  state.banner = { text, sub, left: BANNER_TIME, faction };
}

/** The faction whose phase it is. */
export function actingFaction(state) {
  return state.phase === 'player' ? 'player' : 'enemy';
}

/** Whether the battle is over. */
export function isOver(state) {
  return state.outcome !== null;
}

/** Whether an enemy still stands (the Cinder Warden counts as one of them). */
function enemiesRemain(state) {
  return aliveUnits(state.units, 'enemy').length > 0;
}

/** Whether the Ember Watch still stands. */
function playersRemain(state) {
  return aliveUnits(state.units, 'player').length > 0;
}

/** The squares a unit selected right now could walk to. */
export function moveOptions(state, unit) {
  if (unit === null || unit.faction !== actingFaction(state) || unit.acted) return [];
  const reach = reachableTiles(state.board, state.units, unit);
  return standableFrom(reach, state.units, unit);
}

/** The reach map for a unit, for drawing the overlay and the path preview. */
export function reachMap(state, unit) {
  return reachableTiles(state.board, state.units, unit);
}

/** The path a unit would walk to a square. */
export function walkPath(state, unit, col, row) {
  return pathTo(reachableTiles(state.board, state.units, unit), col, row);
}

/** A unit's weapon range in the terms the panel and the overlay use. */
export function rangeLabel(unit) {
  if (unit.maxRange <= 1) return '1';
  if (unit.minRange === unit.maxRange) return `${unit.minRange}`;
  return `${unit.minRange}-${unit.maxRange}`;
}

/**
 * The strike `attacker` would land on `defender` right now, with the preview the panel shows.
 * Null when no strike is legal from where the attacker stands.
 */
export function strikePreview(state, attacker, defender) {
  const tile = state.board.rows[defender.row][defender.col];
  if (!canReachWithShot(state.board, hasLineOfSight, attacker, attacker, tile)) return null;
  return previewStrike(state, attacker, defender);
}

/** The foes an attacker could strike from where it stands. */
export function strikeTargets(state, attacker) {
  return targetsInRange(state.board, state.units, hasLineOfSight, attacker, attacker);
}

/** The wounded allies a cleric could mend from where she stands. */
export function healTargets(state, healer) {
  if (healer.heal === null) return [];
  return alliesInRange(state.units, healer, healer, healer.heal.range);
}

/** The mend preview for the panel. */
export function healPreview(state, healer, target) {
  return previewHeal(state, healer, target);
}

/** The order the strip shows, for this phase. */
export function order(state) {
  return turnOrder(state.units, actingFaction(state));
}

/** The units of the acting faction that have not acted yet, fastest first. */
export function waitingUnits(state) {
  return aliveUnits(state.units, actingFaction(state))
    .filter((unit) => !unit.acted)
    .sort((a, b) => b.init - a.init || a.id.localeCompare(b.id));
}

/**
 * Move a unit to a square it can reach. Returns a cue for the animation and the log text, or null
 * when the square is out of reach. Moving spends the move, not the action.
 */
export function moveUnit(state, unit, col, row) {
  if (isOver(state) || unit.acted || unit.faction !== actingFaction(state)) return null;
  const options = moveOptions(state, unit);
  const node = options.find((option) => option.col === col && option.row === row);
  if (node === undefined) return null;
  const path = walkPath(state, unit, col, row);
  const from = { col: unit.col, row: unit.row };
  unit.col = col;
  unit.row = row;
  unit.moved = true;
  return { kind: 'move', unit, from, to: { col, row }, path, cue: 'move' };
}

/**
 * Resolve one strike from attacker on defender, rolling the seed's dice. Returns the cue (for
 * animation), and appends the strike and any counter, burn and death to the log. If the defender
 * answers, the cue holds the counter too, for the animation to play in order.
 */
export function strikeUnit(state, attacker, defender, random) {
  if (isOver(state)) return null;
  const preview = strikePreview(state, attacker, defender);
  if (preview === null) return null;
  attacker.acted = true;
  const hit = rollHit(random, preview);
  const cue = {
    kind: 'strike',
    attacker,
    defender,
    from: { col: attacker.col, row: attacker.row },
    hit,
    damage: 0,
    counter: null,
    cue: 'attack',
    burn: null,
    died: false,
    defenderDied: false,
    feedback: hit ? 'HIT' : 'MISS',
  };
  if (hit) {
    const damage = Math.min(defender.hp, rollDamage(random, preview));
    defender.hp -= damage;
    cue.damage = damage;
    if (attacker.faction === 'player') {
      state.stats.damageDealt += damage;
      state.stats.worst = Math.max(state.stats.worst, damage);
    } else {
      state.stats.damageTaken += damage;
    }
    pushLog(state, `${fullName(attacker)} strikes ${defender.name} for ${damage}${describeHit(preview)}.`, 'hit');
    if (attacker.burnAttack !== null && defender.hp > 0) {
      defender.burn = { damage: attacker.burnAttack.damage, turns: attacker.burnAttack.turns };
      cue.burn = { target: defender, damage: attacker.burnAttack.damage };
      pushLog(state, `${defender.name} is set burning (${attacker.burnAttack.damage} a turn).`, 'burn');
    }
  } else {
    pushLog(state, `${fullName(attacker)} strikes at ${defender.name} and misses (${preview.hit}% to hit).`, 'miss');
  }
  if (defender.hp <= 0) {
    killUnit(state, defender);
    cue.defenderDied = true;
  } else if (preview.counters && defender.minRange <= 1) {
    // The answer: a weaker strike back, also rolled.
    const answer = preview.counter;
    const lands = Math.floor(random() * 100) < answer.hit;
    cue.counter = { defender, attacker, hit: lands, damage: 0, died: false };
    if (lands) {
      const back = Math.min(attacker.hp, answer.low + Math.min(answer.high - answer.low, Math.floor(random() * (answer.high - answer.low + 1))));
      attacker.hp -= back;
      cue.counter.damage = back;
      if (defender.faction === 'player') {
        state.stats.damageDealt += back;
        state.stats.worst = Math.max(state.stats.worst, back);
      } else {
        state.stats.damageTaken += back;
      }
      pushLog(state, `${defender.name} answers for ${back}.`, 'hit');
      if (attacker.hp <= 0) {
        killUnit(state, attacker);
        cue.counter.died = true;
      }
    } else {
      pushLog(state, `${defender.name} swings back and misses.`, 'miss');
    }
  }
  checkOutcome(state);
  return cue;
}

/** Mend an ally: the cleric spends her action, the ally regains health. */
export function healUnit(state, healer, target, random) {
  if (isOver(state) || healer.acted || healer.heal === null) return null;
  const distance = gridDistance(healer, target);
  if (distance > healer.heal.range || target.faction !== healer.faction || target.hp >= target.maxHp) return null;
  healer.acted = true;
  const amount = rollHeal(random, healer.heal.amount, target);
  target.hp += amount;
  state.stats.mends += amount;
  pushLog(state, `${fullName(healer)} mends ${target.name} for ${amount}.`, 'heal');
  return { kind: 'heal', attacker: healer, defender: target, amount, cue: 'heal' };
}

/** A unit stands down for this phase. */
export function waitUnit(state, unit) {
  if (isOver(state) || unit.acted) return null;
  unit.acted = true;
  pushLog(state, `${fullName(unit)} holds position.`, 'plain');
  return { kind: 'wait', unit, cue: 'select' };
}

/** Mark a unit dead and log it. */
export function killUnit(state, unit) {
  unit.hp = 0;
  unit.alive = false;
  unit.burn = null;
  if (unit.faction === 'enemy') state.stats.felled += 1;
  pushLog(state, `${fullName(unit)} falls.`, unit.faction === 'player' ? 'loss' : 'kill');
}

/** Set the battle's outcome once one side is wiped out. Returns the outcome or null. */
export function checkOutcome(state) {
  if (state.outcome !== null) return state.outcome;
  if (!enemiesRemain(state)) {
    state.outcome = { result: 'victory', turn: state.turn };
    pushLog(state, 'The Cinder warband is broken. The bridge holds.', 'victory');
    showBanner(state, 'Victory', 'The Ember Watch holds the bridge', 'player');
    return state.outcome;
  }
  if (!playersRemain(state)) {
    state.outcome = { result: 'defeat', turn: state.turn };
    pushLog(state, 'The Ember Watch has fallen. The bridge is lost.', 'defeat');
    showBanner(state, 'Defeat', 'The Ember Watch has fallen', 'enemy');
    return state.outcome;
  }
  return null;
}

/**
 * Start of a faction's phase: clear the acted flags, burn what is burning, heal what stands on a
 * font, and raise the banner. Returns the cues to animate (burns, heals), in unit order.
 */
export function beginPhase(state, faction) {
  state.phase = faction;
  const cues = [];
  for (const unit of state.units) {
    if (!unit.alive) continue;
    unit.acted = false;
    unit.moved = false;
  }
  for (const unit of state.units) {
    if (!unit.alive) continue;
    const tile = state.board.rows[unit.row][unit.col];
    if (unit.burn !== null) {
      const damage = Math.min(unit.hp, unit.burn.damage);
      unit.hp -= damage;
      unit.burn.turns -= 1;
      if (unit.faction === 'player') state.stats.damageTaken += damage;
      else state.stats.damageDealt += damage;
      cues.push({ kind: 'burn', unit, amount: damage, cue: 'burn' });
      pushLog(state, `${unit.name} burns for ${damage}.`, 'burn');
      if (unit.burn.turns <= 0) unit.burn = null;
      if (unit.hp <= 0) {
        killUnit(state, unit);
        cues.push({ kind: 'die', unit, cue: 'die' });
      }
    }
  }
  for (const unit of state.units) {
    if (!unit.alive || tileHeals(state, unit) === 0) continue;
    const heal = Math.min(tileHeals(state, unit), unit.maxHp - unit.hp);
    if (heal <= 0) continue;
    unit.hp += heal;
    cues.push({ kind: 'heal', defender: unit, amount: heal, cue: 'heal' });
    pushLog(state, `${unit.name} draws ${heal} from the Ember Font.`, 'heal');
  }
  checkOutcome(state);
  if (state.outcome === null) {
    if (faction === 'player') showBanner(state, `Player Phase`, `Turn ${state.turn} \u2014 Ember Watch to act`, 'player');
    else showBanner(state, 'Enemy Phase', 'The Cinder warband moves', 'enemy');
  }
  return cues;
}

/** The healing a square gives its occupant (the Ember Font), 0 elsewhere. */
function tileHeals(state, unit) {
  return state.board.rows[unit.row][unit.col].heals ?? 0;
}

/** End the acting phase: the other faction begins, and a new turn starts on the player's return. */
export function endPhase(state) {
  if (isOver(state)) return null;
  if (state.phase === 'player') {
    return { next: 'enemy', cues: beginPhase(state, 'enemy') };
  }
  state.turn += 1;
  return { next: 'player', cues: beginPhase(state, 'player') };
}

/**
 * The Warden's Cinder Wave: at the start of each enemy phase after his first, the ground around
 * him scorches and any foe standing on it takes 2 and burns. Returns cues.
 */
export function cinderWave(state, warden, random) {
  if (warden === null || !warden.alive || warden.scorchRadius <= 0) return [];
  const cues = [];
  const tiles = scorchArea(state.board, warden, warden.scorchRadius);
  for (const tile of tiles) {
    tile.key = 'scorch';
    tile.name = 'Scorched Ground';
    tile.cost = 1;
    tile.def = 0;
    tile.evade = 0;
    tile.atkBonus = 0;
    tile.heals = 0;
    tile.burn = 2;
  }
  for (const unit of state.units) {
    if (!unit.alive) continue;
    const tile = state.board.rows[unit.row][unit.col];
    if (tile.key !== 'scorch') continue;
    const damage = Math.min(unit.hp, 2);
    unit.hp -= damage;
    cues.push({ kind: 'burn', unit, amount: damage, cue: 'burn' });
    if (unit.hp <= 0) {
      killUnit(state, unit);
      cues.push({ kind: 'die', unit, cue: 'die' });
    }
  }
  pushLog(state, `The Ashen Warden raises a Cinder Wave: the ground around him scorches.`, 'burn');
  checkOutcome(state);
  return cues;
}

/** How many of a faction's units still stand, for the header's tally. */
export function factionCount(state, faction) {
  return aliveUnits(state.units, faction).length;
}

/** How many of a faction's units have yet to act, for the header's tally. */
export function factionWaiting(state, faction) {
  return remainingActors(state.units, faction);
}

/** Everything the strip needs: the acting faction's order, with each unit's state. */
export function stripEntries(state) {
  return order(state).map((unit) => ({
    unit,
    acting: unit.faction === actingFaction(state),
    done: unit.acted,
  }));
}
