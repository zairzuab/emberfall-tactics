// Sound: every noise is synthesised with the Web Audio API at the moment it plays, so the game
// ships no audio file at all. A muted switch silences it, and a browser that refuses an audio
// context (autoplay policy) simply stays silent instead of failing.

/** The cues the game asks for, each a small recipe of oscillators and noise. */
const CUES = {
  select: [{ type: 'triangle', from: 660, to: 880, time: 0.07, gain: 0.10 }],
  move: [{ type: 'sine', from: 300, to: 420, time: 0.09, gain: 0.09 }],
  step: [{ type: 'square', from: 150, to: 120, time: 0.04, gain: 0.05 }],
  attack: [
    { type: 'sawtooth', from: 330, to: 90, time: 0.16, gain: 0.13 },
    { type: 'noise', time: 0.10, gain: 0.07 },
  ],
  hit: [{ type: 'square', from: 180, to: 70, time: 0.12, gain: 0.10 }],
  miss: [{ type: 'sine', from: 240, to: 500, time: 0.14, gain: 0.07 }],
  heal: [{ type: 'sine', from: 520, to: 880, time: 0.24, gain: 0.09 }],
  burn: [{ type: 'sawtooth', from: 210, to: 160, time: 0.20, gain: 0.06 }],
  die: [{ type: 'triangle', from: 260, to: 60, time: 0.35, gain: 0.10 }],
  turn: [
    { type: 'triangle', from: 392, to: 392, time: 0.10, gain: 0.08 },
    { type: 'triangle', from: 523, to: 523, time: 0.12, delay: 0.11, gain: 0.08 },
  ],
  victory: [
    { type: 'triangle', from: 523, to: 523, time: 0.14, gain: 0.09 },
    { type: 'triangle', from: 659, to: 659, time: 0.14, delay: 0.14, gain: 0.09 },
    { type: 'triangle', from: 784, to: 784, time: 0.26, delay: 0.28, gain: 0.09 },
  ],
  defeat: [
    { type: 'sine', from: 330, to: 330, time: 0.18, gain: 0.09 },
    { type: 'sine', from: 247, to: 247, time: 0.18, delay: 0.18, gain: 0.09 },
    { type: 'sine', from: 165, to: 165, time: 0.34, delay: 0.36, gain: 0.09 },
  ],
};

/** A little shared noise buffer, filled once, for impacts. */
function noiseBuffer(context) {
  const length = Math.floor(context.sampleRate * 0.2);
  const buffer = context.createBuffer(1, length, context.sampleRate);
  const data = buffer.getChannelData(0);
  let last = 0;
  for (let i = 0; i < length; i += 1) {
    last = (last + (Math.random() * 2 - 1) * 0.6) * 0.75;
    data[i] = last;
  }
  return buffer;
}

/**
 * The sound board. `play(name)` is safe to call every frame: a missing context, a muted board or a
 * browser that has not allowed audio yet all make it a no-op.
 */
export function createAudio() {
  let context = null;
  let master = null;
  let noise = null;
  let muted = false;

  function ensure() {
    if (context !== null) return context;
    const Ctor = window.AudioContext ?? window.webkitAudioContext;
    if (Ctor === undefined) return null;
    context = new Ctor();
    master = context.createGain();
    master.gain.value = 0.5;
    master.connect(context.destination);
    noise = noiseBuffer(context);
    return context;
  }

  /** A browser may keep the context asleep until the first gesture; wake it then. */
  function resume() {
    if (context !== null && context.state === 'suspended') context.resume().catch(() => {});
  }

  function voice(recipe, at) {
    if (recipe.type === 'noise') {
      const source = context.createBufferSource();
      source.buffer = noise;
      const gain = context.createGain();
      gain.gain.setValueAtTime(recipe.gain, at);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + recipe.time);
      source.connect(gain).connect(master);
      source.start(at);
      source.stop(at + recipe.time);
      return;
    }
    const osc = context.createOscillator();
    const gain = context.createGain();
    osc.type = recipe.type;
    osc.frequency.setValueAtTime(recipe.from, at);
    osc.frequency.exponentialRampToValueAtTime(Math.max(30, recipe.to), at + recipe.time);
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(recipe.gain, at + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + recipe.time);
    osc.connect(gain).connect(master);
    osc.start(at);
    osc.stop(at + recipe.time + 0.02);
  }

  return {
    /** Play one named cue; unknown names are ignored. */
    play(name) {
      if (muted) return;
      const cue = CUES[name];
      if (cue === undefined) return;
      if (ensure() === null) return;
      resume();
      const now = context.currentTime + 0.01;
      for (const recipe of cue) voice(recipe, now + (recipe.delay ?? 0));
    },
    /** Toggle the mute switch and return the new state (true when now silent). */
    toggle() {
      muted = !muted;
      if (!muted) resume();
      return muted;
    },
    /** Whether sound is currently off. */
    isMuted() {
      return muted;
    },
    /** Wake the audio context from a user gesture, so the first cue is not swallowed. */
    wake() {
      if (ensure() !== null) resume();
    },
  };
}
