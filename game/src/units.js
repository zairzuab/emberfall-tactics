// Units: builds the twelve creatures from config's rosters, and the small questions the rules,
// the AI and the panels ask about them (who is alive, who is on a square, who acts next, what a
// unit's health fraction is). A unit is plain data: a class's numbers copied in, plus position,
// health and the few flags a battle sets.

import { CLASSES } from './config.js';

/** The roster a faction fights with. */
const ROSTERS = {
  player: 'PLAYER_ROSTER',
  enemy: 'ENEMY_ROSTER',
};

/** Copy one roster entry into a live unit, with a fresh copy of any class status effect. */
function makeUnit(entry, faction, roster) {
  const cls = CLASSES[entry.cls];
  if (cls === undefined) throw new Error(`units.js: ${entry.id} names no class ${entry.cls}`);
  return {
    id: entry.id,
    name: entry.name,
    cls: entry.cls,
    label: cls.label,
    glyph: cls.glyph,
    faction,
    roster,
    col: entry.col,
    row: entry.row,
    maxHp: cls.hp,
    hp: cls.hp,
    atk: cls.atk,
    def: cls.def,
    move: cls.move,
    minRange: cls.minRange,
    maxRange: cls.maxRange,
    acc: cls.acc,
    init: cls.init,
    heal: cls.heal ? { ...cls.heal } : null,
    burnAttack: cls.burn ? { ...cls.burn } : null,
    flank: cls.flank === true,
    boss: cls.boss === true,
    scorchRadius: cls.scorchRadius ?? 0,
    alive: true,
    acted: false,
    moved: false,
    burn: null,
  };
}

/** Both warbands, in roster order: the five of the Ember Watch, then the seven of the Cinder. */
export function createUnits(players, enemies) {
  const out = [];
  for (const entry of players) out.push(makeUnit(entry, 'player', ROSTERS.player));
  for (const entry of enemies) out.push(makeUnit(entry, 'enemy', ROSTERS.enemy));
  return out;
}

/** The unit with this id, or null. */
export function unitById(units, id) {
  return units.find((unit) => unit.id === id) ?? null;
}

/** The living units of a faction, or of both when `faction` is omitted. */
export function aliveUnits(units, faction = null) {
  return units.filter((unit) => unit.alive && (faction === null || unit.faction === faction));
}

/** The unit standing on a square, or null. */
export function unitOnSquare(units, col, row) {
  return units.find((unit) => unit.alive && unit.col === col && unit.row === row) ?? null;
}

/** Health as a 0..1 fraction, for bars. */
export function healthFraction(unit) {
  return unit.maxHp <= 0 ? 0 : Math.max(0, Math.min(1, unit.hp / unit.maxHp));
}

/** A unit's name and class for a log line, e.g. "Bram the Knight". */
export function fullName(unit) {
  if (unit.name.startsWith(unit.label) || unit.name.endsWith(unit.label)) return unit.name;
  return `${unit.name} the ${unit.label}`;
}

/** Whether a unit still has its move and its action this phase. */
export function canAct(unit) {
  return unit.alive && !unit.acted;
}

/** How many units of the acting faction have yet to act. */
export function remainingActors(units, faction) {
  return units.filter((unit) => unit.alive && unit.faction === faction && !unit.acted).length;
}

/**
 * The turn-order strip's list: every unit, the acting faction's first, each band in initiative
 * order (fastest first), so the strip reads as the order the phases will run.
 */
export function turnOrder(units, actingFaction) {
  const rank = (unit) => (unit.faction === actingFaction ? 0 : 1);
  return [...units]
    .filter((unit) => unit.alive)
    .sort((a, b) => rank(a) - rank(b) || b.init - a.init || a.id.localeCompare(b.id));
}

/** Every unit, dead ones last, for the strip when a unit has fallen but its slot should stay. */
export function rosterOrder(units, actingFaction) {
  const rank = (unit) => (unit.faction === actingFaction ? 0 : 1);
  return [...units].sort((a, b) => rank(a) - rank(b) || b.init - a.init || a.id.localeCompare(b.id));
}
