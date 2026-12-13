// One seeded random stream for the whole game: every roll (hit, crit, the AI's tie-breaks) comes
// from here, so the same seed and the same moves always give the same battle. Screenshot scenes
// pass a fixed seed and stay byte-stable between loads.

/** A mulberry32 stream: fast, tiny, and good enough for dice. Returns a function giving 0..1. */
export function createRandom(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A whole number from 0 to sides-1, as a die. */
export function rollDie(random, sides = 100) {
  return Math.floor(random() * sides);
}

/** A random element of a non-empty list. */
export function pick(random, list) {
  return list[Math.floor(random() * list.length)];
}

/** A small spread around a base value, -1..+1, for damage variation. */
export function spread(random) {
  return Math.floor(random() * 3) - 1;
}
