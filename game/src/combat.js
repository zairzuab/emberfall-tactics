// Combat maths, kept apart from animation and input so the damage preview and the real strike
// use exactly the same numbers. One strike is:
//   hit chance = class accuracy + flank bonus (a rogue's is bigger) - the defender's terrain evade
//   damage     = attack + the hill bonus when firing from one + flank damage - defence - shieldwall
// A strike is flanked when a second foe stands next to the defender. Melee defenders counter.

import { gridDistance } from './pathfinding.js';
import { rollDie, spread } from './random.js';

/** The four squares beside a square. */
const NEIGHBOURS = [[0, -1], [1, 0], [0, 1], [-1, 0]];

/** The best defence bonus a friendly knight gives a unit (the Bulwark aura), 0 when none. */
export function shieldwallBonus(units, target) {
  let best = 0;
  for (const ally of units) {
    if (!ally.alive || ally.faction !== target.faction || ally === target) continue;
    if (ally.cls !== 'knight') continue;
    if (Math.abs(ally.col - target.col) + Math.abs(ally.row - target.row) !== 1) continue;
    best = Math.max(best, 2);
  }
  return best;
}

/** Whether `target` has at least two foes adjacent, and `attacker` is one of them (a flank). */
export function isFlank(units, attacker, target) {
  let adjacentFoes = 0;
  for (const [dx, dy] of NEIGHBOURS) {
    const other = units.find((u) => u.alive && u.faction !== target.faction && u.col === target.col + dx && u.row === target.row + dy);
    if (other !== undefined) adjacentFoes += 1;
  }
  const adjacent = Math.abs(attacker.col - target.col) + Math.abs(attacker.row - target.row) === 1;
  return adjacent && adjacentFoes >= 2;
}

/**
 * Everything the preview panel needs for one strike: the chance to hit and every modifier that
 * made it, the damage band, whether it is a flank, whether the defender answers back, and the
 * numbers to show for that counter.
 */
export function previewStrike(state, attacker, defender, from = null) {
  const origin = from ?? attacker;
  const attackTile = state.board.rows[origin.row][origin.col];
  const defendTile = state.board.rows[defender.row][defender.col];
  const flank = isFlank(state.units, { col: origin.col, row: origin.row, faction: attacker.faction }, defender);
  const shield = shieldwallBonus(state.units, defender);
  const flankHit = flank ? (attacker.flank ? 10 : 5) : 0;
  const flankDamage = flank ? (attacker.flank ? Math.round(attacker.atk * 0.5) : 1) : 0;
  const hillBonus = attackTile.atkBonus;
  const cover = defendTile.def;
  const damageBase = attacker.atk + hillBonus + flankDamage - defender.def - cover - shield;
  const low = Math.max(1, damageBase - 1);
  const high = Math.max(1, damageBase + 1);
  const hit = Math.max(5, Math.min(98, attacker.acc + flankHit - defendTile.evade));
  const distance = gridDistance(origin, defender);
  const counters = defender.minRange <= 1 && distance <= defender.maxRange;
  return {
    kind: 'strike',
    attacker,
    defender,
    from: { col: origin.col, row: origin.row },
    flank,
    hillBonus,
    cover,
    shieldwall: shield,
    hit,
    hitParts: [
      { label: `${attacker.label} accuracy`, value: `${attacker.acc}%` },
      { label: 'Flank bonus', value: flankHit > 0 ? `+${flankHit}%` : 'none' },
      { label: `${defendTile.name} evade`, value: defendTile.evade > 0 ? `-${defendTile.evade}%` : 'none' },
    ],
    damageParts: [
      { label: `${attacker.label} attack`, value: String(attacker.atk) },
      { label: 'Firing from a hill', value: hillBonus > 0 ? `+${hillBonus}` : 'none' },
      { label: flank ? (attacker.flank ? 'Backstab (flank)' : 'Flanked') : 'Flank', value: flankDamage > 0 ? `+${flankDamage}` : 'none' },
      { label: `${defender.label} defence`, value: `-${defender.def}` },
      { label: `${defendTile.name} cover`, value: cover > 0 ? `-${cover}` : 'none' },
      { label: 'Knight shieldwall', value: shield > 0 ? `-${shield}` : 'none' },
    ],
    low,
    high,
    burn: attacker.burn ?? null,
    lethal: low >= defender.hp,
    counters,
    counter: counters ? previewCounter(state, defender, attacker) : null,
  };
}

/** What the defender's answer would be: a weaker strike, no flank, no counter-of-a-counter. */
export function previewCounter(state, defender, attacker) {
  const defendTile = state.board.rows[attacker.row][attacker.col];
  const shield = shieldwallBonus(state.units, attacker);
  const base = Math.max(1, Math.round(defender.atk * 0.6) - attacker.def - defendTile.def - shield);
  const hit = Math.max(5, Math.min(95, defender.acc - defendTile.evade - shield));
  return { hit, low: Math.max(1, base - 1), high: base + 1 };
}

/** The chance a mend lands (a heal always lands; this is the number the panel shows). */
export function previewHeal(state, healer, target) {
  const amount = healer.heal?.amount ?? 0;
  return {
    kind: 'heal',
    attacker: healer,
    defender: target,
    amount,
    missing: target.maxHp - target.hp,
    willRestore: Math.min(amount, target.maxHp - target.hp),
  };
}

/** The damage one landed strike deals, rolled inside the preview's band. */
export function rollDamage(random, preview) {
  const span = preview.high - preview.low + 1;
  return preview.low + Math.min(span - 1, Math.floor(random() * span));
}

/** Whether the strike lands, rolled against the preview's chance. */
export function rollHit(random, preview) {
  return rollDie(random) < preview.hit;
}

/** A mend's amount with a little grain, never past the target's missing health. */
export function rollHeal(random, amount, target) {
  const healed = Math.max(1, amount + spread(random));
  return Math.min(healed, target.maxHp - target.hp);
}

/** The line the log writes for a hit's modifiers, short enough for the panel. */
export function describeHit(preview) {
  const notes = [];
  if (preview.flank) notes.push('flanked');
  if (preview.hillBonus > 0) notes.push('high ground');
  if (preview.cover > 0) notes.push('in cover');
  if (preview.shieldwall > 0) notes.push('shieldwall');
  return notes.length > 0 ? ` (${notes.join(', ')})` : '';
}
