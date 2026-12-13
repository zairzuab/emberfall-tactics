// Input: turns a mouse and a keyboard into the small set of commands main.js acts on, so the game
// logic never listens to a device directly. The canvas is CSS-scaled, so a click is mapped back
// into the 1280x800 logical space before it becomes a square. The keyboard also drives a cursor
// over the board (WASD/arrows, Enter, Esc), fully usable without a mouse.

import { VIEW, BOARD } from './config.js';

/** Every command the game understands. */
export const COMMANDS = {
  LEFT: 'cursor-left',
  RIGHT: 'cursor-right',
  UP: 'cursor-up',
  DOWN: 'cursor-down',
  CONFIRM: 'confirm',
  CANCEL: 'cancel',
  END: 'end-turn',
  RESTART: 'restart',
  SOUND: 'sound',
};

/** Keys, by their lowercased name, that move the cursor. */
const MOVES = {
  arrowleft: COMMANDS.LEFT,
  a: COMMANDS.LEFT,
  arrowright: COMMANDS.RIGHT,
  d: COMMANDS.RIGHT,
  arrowup: COMMANDS.UP,
  w: COMMANDS.UP,
  arrowdown: COMMANDS.DOWN,
  s: COMMANDS.DOWN,
};

/**
 * Attach listeners to the canvas and the window. Returns an object with the current pointer
 * (logical coordinates, or null), a queue of commands `take()` drains once per frame, and a
 * `detach()` for tidy teardown. `toLogical` maps a DOM event to the canvas's 1280x800 space.
 */
export function createInput(canvas, audio) {
  const queue = [];
  let pointer = null;

  function toLogical(event) {
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    return {
      x: ((event.clientX - rect.left) / rect.width) * VIEW.width,
      y: ((event.clientY - rect.top) / rect.height) * VIEW.height,
    };
  }

  function onPointerMove(event) {
    pointer = toLogical(event);
  }

  function onPointerDown(event) {
    pointer = toLogical(event);
    if (audio !== undefined) audio.wake();
    queue.push({ cmd: COMMANDS.CONFIRM, pointer });
  }

  function onKeyDown(event) {
    const key = event.key.toLowerCase();
    if (audio !== undefined) audio.wake();
    if (MOVES[key] !== undefined) {
      event.preventDefault();
      queue.push({ cmd: MOVES[key] });
      return;
    }
    if (key === 'enter' || key === ' ') {
      event.preventDefault();
      queue.push({ cmd: COMMANDS.CONFIRM, pointer: null });
      return;
    }
    if (key === 'escape') {
      event.preventDefault();
      queue.push({ cmd: COMMANDS.CANCEL });
      return;
    }
    if (key === 'e') queue.push({ cmd: COMMANDS.END });
    if (key === 'r') queue.push({ cmd: COMMANDS.RESTART });
    if (key === 'm') queue.push({ cmd: COMMANDS.SOUND });
  }

  function onBlur() {
    pointer = null;
  }

  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('blur', onBlur);

  return {
    /** Every command since the last call, in order. */
    take() {
      const out = queue.slice();
      queue.length = 0;
      return out;
    },
    /** The pointer's logical position right now (null when off the canvas). */
    pointer() {
      return pointer;
    },
    /** Drop the current pointer, e.g. when an enemy phase starts. */
    clearPointer() {
      pointer = null;
    },
    /** Remove every listener. */
    detach() {
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('blur', onBlur);
    },
  };
}

/** The logical-space rectangle of the board, for hit tests. */
export function boardRect() {
  return { x: BOARD.x, y: BOARD.y, w: BOARD.cols * BOARD.tile, h: BOARD.rows * BOARD.tile };
}
