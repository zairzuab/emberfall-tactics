// Every tuning value for Emberfall Tactics lives here: the logical canvas, the board grid,
// the panels around it, the palette, terrain rules, unit classes, both rosters, and the map.
// Nothing in this file draws or decides anything; it is the one place to balance the game.

/** The logical resolution every drawing and click goes through; the canvas is scaled to fit. */
export const VIEW = { width: 1280, height: 800 };

/** The top bar: game title, phase banner and the sound / end-turn buttons. */
export const HEADER = { x: 0, y: 0, width: 1280, height: 84 };

/** The battlefield: 14 columns by 10 rows of 54-pixel squares. */
export const BOARD = { x: 258, y: 96, cols: 14, rows: 10, tile: 54 };

/** Left column: the turn order strip. */
export const PANEL_LEFT = { x: 16, y: 96, width: 230, height: 540 };

/** Right column: the selected unit card, the damage preview and the action buttons. */
export const PANEL_RIGHT = { x: 1026, y: 96, width: 238, height: 540 };

/** Bottom band: the combat log and the control hints. */
export const PANEL_BOTTOM = { x: 16, y: 648, width: 1248, height: 140 };

/** Pixel centre of a board square inside the panels' coordinates. */
export function tileCentre(col, row) {
  return {
    x: BOARD.x + col * BOARD.tile + BOARD.tile / 2,
    y: BOARD.y + row * BOARD.tile + BOARD.tile / 2,
  };
}

/** The grid square under a logical-space point, or null when the point is off the board. */
export function tileAtPoint(x, y) {
  const col = Math.floor((x - BOARD.x) / BOARD.tile);
  const row = Math.floor((y - BOARD.y) / BOARD.tile);
  if (col < 0 || row < 0 || col >= BOARD.cols || row >= BOARD.rows) return null;
  return { col, row };
}

/** Colours: a dark slate field, warm ember accents, teal for the player, crimson for the Cinder warband. */
export const COLORS = {
  back: '#080b11',
  backGlow: '#141c28',
  panel: '#111823',
  panelTop: '#18212f',
  panelEdge: '#2b394d',
  panelEdgeSoft: 'rgba(120,148,180,0.20)',
  ink: '#e9f0f8',
  inkDim: '#9fb0c4',
  inkFaint: '#6c7d92',
  accent: '#ffc06a',
  ember: '#ff7a45',
  emberDeep: '#b23a1c',
  player: '#41d6c8',
  playerDeep: '#0d5f5c',
  playerSoft: 'rgba(65,214,200,0.16)',
  enemy: '#ec4c63',
  enemyDeep: '#7d1d2d',
  enemySoft: 'rgba(236,76,99,0.16)',
  gold: '#f5c96b',
  move: 'rgba(65,214,200,0.20)',
  moveEdge: 'rgba(65,214,200,0.62)',
  attack: 'rgba(255,122,69,0.22)',
  attackEdge: 'rgba(255,140,90,0.78)',
  threat: 'rgba(236,76,99,0.14)',
  shadow: 'rgba(0,0,0,0.42)',
};

/**
 * Terrain rules. `cost` is what one square of it takes from a unit's move allowance, `def` and
 * `evade` are what a unit standing on it gains, `atk` is added to a shot fired from it, `heals`
 * restores at the owner's phase start, and `burn` is damage taken at the phase start.
 */
export const TERRAIN = {
  plains: {
    name: 'Plains',
    blurb: 'Open ground. Nothing to hide behind, nothing to slow you.',
    cost: 1,
    def: 0,
    evade: 0,
    atk: 0,
  },
  forest: {
    name: 'Pine Forest',
    blurb: '+2 DEF and 20% evade. Costs 2 move to enter. The archer\u2019s friend.',
    cost: 2,
    def: 2,
    evade: 20,
    atk: 0,
  },
  hill: {
    name: 'Windswept Hill',
    blurb: '+2 damage when striking from it, 5% evade. Costs 2 move.',
    cost: 2,
    def: 1,
    evade: 5,
    atk: 2,
  },
  fort: {
    name: 'Ember Font',
    blurb: 'A captured font: +4 DEF, 15% evade, heals 4 at your phase start.',
    cost: 1,
    def: 4,
    evade: 15,
    atk: 0,
    heals: 4,
  },
  water: {
    name: 'Deep Water',
    blurb: 'Impassable. Only the bridge crosses the Ember Run.',
    cost: Infinity,
    def: 0,
    evade: 0,
    atk: 0,
    blocked: true,
  },
  wall: {
    name: 'Sunken Wall',
    blurb: 'Impassable, and it blocks line of sight for every shot.',
    cost: Infinity,
    def: 0,
    evade: 0,
    atk: 0,
    blocked: true,
    blocksSight: true,
  },
  scorch: {
    name: 'Scorched Ground',
    blurb: 'The Warden\u2019s cinders. Passable, no cover, 2 damage at phase start.',
    cost: 1,
    def: 0,
    evade: 0,
    atk: 0,
    burn: 2,
  },
};

/** The one-character map symbols, and the terrain each stands for. */
export const TERRAIN_SYMBOLS = {
  '.': 'plains',
  f: 'forest',
  h: 'hill',
  '~': 'water',
  '#': 'wall',
  F: 'fort',
};

/**
 * Unit classes. Ranges are inclusive; an archer cannot shoot a neighbour (minRange 2), while a
 * mage can. `acc` is the base chance to hit before terrain and flanking, `init` orders the strip.
 */
export const CLASSES = {
  knight: {
    label: 'Knight',
    glyph: 'shield',
    hp: 34,
    atk: 10,
    def: 5,
    move: 3,
    minRange: 1,
    maxRange: 1,
    acc: 88,
    init: 6,
    blurb: 'Bulwark: allies beside him take 2 less damage. Anchor of the line.',
  },
  archer: {
    label: 'Archer',
    glyph: 'bow',
    hp: 21,
    atk: 8,
    def: 2,
    move: 3,
    minRange: 2,
    maxRange: 3,
    acc: 84,
    init: 8,
    blurb: 'Longbow, range 2-3, cannot shoot a neighbour. Gains the hill\u2019s bonus.',
  },
  mage: {
    label: 'Mage',
    glyph: 'flame',
    hp: 19,
    atk: 8,
    def: 1,
    move: 3,
    minRange: 1,
    maxRange: 2,
    acc: 90,
    init: 7,
    blurb: 'Emberbolt, range 1-2: sets the target burning (3 a turn, 2 turns).',
    burn: { damage: 3, turns: 2 },
  },
  cleric: {
    label: 'Cleric',
    glyph: 'sun',
    hp: 23,
    atk: 5,
    def: 3,
    move: 3,
    minRange: 1,
    maxRange: 1,
    acc: 84,
    init: 5,
    blurb: 'Mend: heals an ally within 2 for 9. Her staff still swings.',
    heal: { amount: 9, range: 2 },
  },
  rogue: {
    label: 'Rogue',
    glyph: 'dagger',
    hp: 19,
    atk: 10,
    def: 2,
    move: 4,
    minRange: 1,
    maxRange: 1,
    acc: 90,
    init: 9,
    blurb: 'Backstab: +50% damage and +10% hit when striking a flanked foe.',
    flank: true,
  },
  blade: {
    label: 'Cinder Blade',
    glyph: 'sword',
    hp: 24,
    atk: 8,
    def: 2,
    move: 3,
    minRange: 1,
    maxRange: 1,
    acc: 84,
    init: 6,
    blurb: 'Warband line infantry.',
  },
  ashArcher: {
    label: 'Ash Archer',
    glyph: 'bow',
    hp: 20,
    atk: 7,
    def: 1,
    move: 3,
    minRange: 2,
    maxRange: 3,
    acc: 80,
    init: 8,
    blurb: 'Warband skirmisher.',
  },
  hound: {
    label: 'Cinder Hound',
    glyph: 'fang',
    hp: 18,
    atk: 6,
    def: 1,
    move: 4,
    minRange: 1,
    maxRange: 1,
    acc: 82,
    init: 10,
    blurb: 'Fast, fragile, always first.',
  },
  warden: {
    label: 'Ashen Warden',
    glyph: 'horn',
    hp: 44,
    atk: 10,
    def: 3,
    move: 2,
    minRange: 1,
    maxRange: 2,
    acc: 80,
    init: 4,
    blurb: 'Cinder Wave: scorches ground around him each enemy phase.',
    boss: true,
    scorchRadius: 2,
  },
};

/** The five who hold the bridge, in deployment order. */
export const PLAYER_ROSTER = [
  { id: 'p1', name: 'Bram', cls: 'knight', col: 3, row: 5 },
  { id: 'p2', name: 'Wren', cls: 'archer', col: 1, row: 3 },
  { id: 'p3', name: 'Ilya', cls: 'mage', col: 2, row: 4 },
  { id: 'p4', name: 'Maren', cls: 'cleric', col: 1, row: 6 },
  { id: 'p5', name: 'Vex', cls: 'rogue', col: 4, row: 7 },
];

/** The seven of the Cinder warband: two hounds, two blades, two archers, and the Warden. */
export const ENEMY_ROSTER = [
  { id: 'e1', name: 'Ash Hound', cls: 'hound', col: 10, row: 7 },
  { id: 'e2', name: 'Ash Hound', cls: 'hound', col: 12, row: 4 },
  { id: 'e3', name: 'Cinder Blade', cls: 'blade', col: 9, row: 4 },
  { id: 'e4', name: 'Cinder Blade', cls: 'blade', col: 9, row: 5 },
  { id: 'e5', name: 'Ash Archer', cls: 'ashArcher', col: 11, row: 3 },
  { id: 'e6', name: 'Ash Archer', cls: 'ashArcher', col: 9, row: 7 },
  { id: 'e7', name: 'Ashen Warden', cls: 'warden', col: 11, row: 2 },
];

/**
 * The field: 10 rows of 14 characters, read [row][col]. The Ember Run (water) splits the map down
 * column 8; rows 4 and 5 are the stone bridge, the only crossing, and the fight turns on it.
 */
export const MAP = [
  'ff......~.....',
  'fff..h..~..F..',
  '...hhh..~.....',
  '..#.....~.hh..',
  '..............',
  '..............',
  '....f...~.....',
  '..ff....~..h..',
  '.ff.....~.....',
  '.ff.....~.....',
];

/** How long the phase banner stays on screen, in seconds. */
export const BANNER_TIME = 1.9;

/** How long one animation beat runs, in seconds (a slide, a lunge, a flash). */
export const BEAT = { slide: 0.22, lunge: 0.20, settle: 0.12, float: 0.95, step: 1 / 60 };
