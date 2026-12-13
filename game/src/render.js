// The one drawing module: everything the player sees is painted here on a 1280x800 logical canvas
// that is scaled to fit the window. It is a pure reader of the battle and of a small view model
// (selection, overlays, preview, hover, message, animation clock); it changes no game state.
// The look is a dark slate field, a warm ember horizon, teal for the Ember Watch and crimson for
// the Cinder warband, with thick silhouettes so units read even at contact-sheet size.

import { VIEW, HEADER, BOARD, PANEL_LEFT, PANEL_RIGHT, PANEL_BOTTOM, COLORS, CLASSES, tileCentre } from './config.js';
import { healthFraction, fullName } from './units.js';
import { rangeLabel } from './battle.js';
import { gridDistance } from './pathfinding.js';

const UI_FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const DISPLAY_FONT = 'Georgia, "Times New Roman", serif';

/** The four board edges, in logical pixels. */
const BOARD_W = BOARD.cols * BOARD.tile;
const BOARD_H = BOARD.rows * BOARD.tile;

/** Rounded rectangle path helper. */
function roundRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/** A filled panel with a top highlight and a hairline edge. */
function panelBox(ctx, x, y, w, h, opts = {}) {
  const radius = opts.radius ?? 10;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 6;
  roundRect(ctx, x, y, w, h, radius);
  const grad = ctx.createLinearGradient(x, y, x, y + h);
  grad.addColorStop(0, opts.top ?? COLORS.panelTop);
  grad.addColorStop(1, opts.bottom ?? COLORS.panel);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.restore();
  roundRect(ctx, x + 0.5, y + 0.5, w - 1, h - 1, radius);
  ctx.strokeStyle = opts.edge ?? COLORS.panelEdge;
  ctx.lineWidth = 1;
  ctx.stroke();
  if (opts.accent !== undefined) {
    ctx.save();
    roundRect(ctx, x + 1, y + 1, w - 2, 3, 2);
    ctx.fillStyle = opts.accent;
    ctx.globalAlpha = 0.85;
    ctx.fill();
    ctx.restore();
  }
  return { x, y, w, h };
}

/** Small caps section label. */
function sectionLabel(ctx, text, x, y, color = COLORS.inkFaint) {
  ctx.save();
  ctx.font = `600 10px ${UI_FONT}`;
  ctx.fillStyle = color;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const tracked = text.toUpperCase().split('').join(' ');
  ctx.fillText(tracked, x, y);
  ctx.restore();
}

/** Ordinary text with explicit font, size, weight, colour and alignment. */
function label(ctx, text, x, y, opts = {}) {
  ctx.save();
  ctx.font = `${opts.weight ?? 500} ${opts.size ?? 13}px ${opts.font ?? UI_FONT}`;
  ctx.fillStyle = opts.color ?? COLORS.ink;
  ctx.textAlign = opts.align ?? 'left';
  ctx.textBaseline = opts.baseline ?? 'middle';
  if (opts.tracking) {
    const chars = String(text).split('');
    const width = chars.reduce((sum, ch) => sum + ctx.measureText(ch).width, 0) + opts.tracking * (chars.length - 1);
    let cursor = opts.align === 'center' ? x - width / 2 : opts.align === 'right' ? x - width : x;
    for (const ch of chars) {
      ctx.fillText(ch, cursor, y);
      cursor += ctx.measureText(ch).width + opts.tracking;
    }
  } else {
    ctx.fillText(text, x, y);
  }
  ctx.restore();
}

/** Text that fits a width, with an ellipsis when it does not. */
function fitText(ctx, text, x, y, maxWidth, opts = {}) {
  ctx.save();
  ctx.font = `${opts.weight ?? 500} ${opts.size ?? 13}px ${opts.font ?? UI_FONT}`;
  let out = String(text);
  if (ctx.measureText(out).width > maxWidth) {
    while (out.length > 1 && ctx.measureText(`${out}\u2026`).width > maxWidth) out = out.slice(0, -1);
    out = `${out.trimEnd()}\u2026`;
  }
  ctx.restore();
  label(ctx, out, x, y, opts);
}

/** A horizontal bar with a fill fraction and an optional segmented track. */
function drawBar(ctx, x, y, w, h, fraction, color, opts = {}) {
  ctx.save();
  roundRect(ctx, x, y, w, h, h / 2);
  ctx.fillStyle = opts.track ?? 'rgba(0,0,0,0.45)';
  ctx.fill();
  if (fraction > 0) {
    ctx.save();
    roundRect(ctx, x, y, w, h, h / 2);
    ctx.clip();
    ctx.fillStyle = color;
    ctx.fillRect(x, y, Math.max(1, w * fraction), h);
    ctx.restore();
  }
  roundRect(ctx, x + 0.5, y + 0.5, w - 1, h - 1, h / 2);
  ctx.strokeStyle = opts.edge ?? 'rgba(255,255,255,0.10)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
}

/** The health colour: teal when hale, gold low, crimson critical. */
function healthColor(unit) {
  const fraction = healthFraction(unit);
  if (fraction > 0.55) return unit.faction === 'player' ? '#3fd8a4' : '#e0566d';
  if (fraction > 0.28) return '#f5c96b';
  return '#f0643f';
}

// ---------------------------------------------------------------- terrain art

/** A deterministic detail point inside a tile, from the tile's own hash. */
function detail(tile, index) {
  const h = (tile.variant * (index + 3) * 2654435761) % 1000;
  return h / 1000;
}

/** Plains: a warm ground with a few grass tufts and stones. */
function paintPlains(ctx, tile, x, y, s) {
  const shade = 0.5 + tile.variant / 4000;
  const grad = ctx.createLinearGradient(x, y, x, y + s);
  grad.addColorStop(0, `rgba(58,64,54,${0.95})`);
  grad.addColorStop(1, `rgba(44,50,44,${0.95})`);
  ctx.fillStyle = grad;
  ctx.fillRect(x, y, s, s);
  ctx.save();
  ctx.fillStyle = 'rgba(122,142,96,0.30)';
  for (let i = 0; i < 3; i += 1) {
    const px = x + 6 + detail(tile, i) * (s - 12);
    const py = y + 8 + detail(tile, i + 7) * (s - 16);
    ctx.fillRect(px, py, 1.6, 4 + detail(tile, i + 2) * 3);
  }
  if (shade > 0.62) {
    ctx.fillStyle = 'rgba(160,150,130,0.22)';
    ctx.beginPath();
    ctx.ellipse(x + s * 0.7, y + s * 0.72, 3.2, 2.1, 0.4, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** A bridge plank surface where plains meets the water. */
function paintBridge(ctx, x, y, s, horizontal) {
  ctx.fillStyle = '#4a382a';
  ctx.fillRect(x, y, s, s);
  ctx.save();
  ctx.strokeStyle = 'rgba(28,20,14,0.65)';
  ctx.lineWidth = 1.4;
  for (let i = 1; i < 6; i += 1) {
    ctx.beginPath();
    if (horizontal) {
      ctx.moveTo(x, y + (s / 6) * i);
      ctx.lineTo(x + s, y + (s / 6) * i);
    } else {
      ctx.moveTo(x + (s / 6) * i, y);
      ctx.lineTo(x + (s / 6) * i, y + s);
    }
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(120,92,62,0.65)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x + 3, y + 3);
  ctx.lineTo(x + s - 3, y + 3);
  ctx.moveTo(x + 3, y + s - 3);
  ctx.lineTo(x + s - 3, y + s - 3);
  ctx.stroke();
  ctx.restore();
}

/** Forest: dark green ground with three pines and their shadows. */
function paintForest(ctx, tile, x, y, s) {
  ctx.fillStyle = 'rgba(24,44,34,0.97)';
  ctx.fillRect(x, y, s, s);
  ctx.save();
  const trees = [
    [0.30, 0.62, 0.92],
    [0.68, 0.66, 0.78],
    [0.48, 0.38, 0.66],
  ];
  for (const [fx, fy, scale] of trees) {
    const cx = x + fx * s;
    const base = y + fy * s;
    const h = s * 0.46 * scale;
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.beginPath();
    ctx.ellipse(cx, base + 1, h * 0.30, h * 0.13, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#2c6b46';
    for (let tier = 0; tier < 3; tier += 1) {
      const tierY = base - h * 0.18 - tier * h * 0.30;
      const half = h * (0.42 - tier * 0.09);
      ctx.beginPath();
      ctx.moveTo(cx, tierY - h * 0.42);
      ctx.lineTo(cx - half, tierY);
      ctx.lineTo(cx + half, tierY);
      ctx.closePath();
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(120,190,140,0.20)';
    ctx.beginPath();
    ctx.moveTo(cx, base - h * 0.98);
    ctx.lineTo(cx - h * 0.10, base - h * 0.5);
    ctx.lineTo(cx + h * 0.06, base - h * 0.5);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

/** Hill: a rocky mound with a lit crest. */
function paintHill(ctx, tile, x, y, s) {
  ctx.fillStyle = 'rgba(52,52,58,0.97)';
  ctx.fillRect(x, y, s, s);
  ctx.save();
  const cx = x + s * 0.5;
  const base = y + s * 0.86;
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.beginPath();
  ctx.ellipse(cx, base, s * 0.44, s * 0.10, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#6b6357';
  ctx.beginPath();
  ctx.moveTo(x + s * 0.06, base);
  ctx.quadraticCurveTo(x + s * 0.30, y + s * 0.22, cx, y + s * 0.20);
  ctx.quadraticCurveTo(x + s * 0.76, y + s * 0.24, x + s * 0.94, base);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = 'rgba(196,184,150,0.45)';
  ctx.beginPath();
  ctx.moveTo(cx, y + s * 0.22);
  ctx.quadraticCurveTo(x + s * 0.72, y + s * 0.30, x + s * 0.84, base);
  ctx.lineTo(cx + s * 0.10, base);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(30,28,26,0.5)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x + s * 0.34, y + s * 0.6);
  ctx.lineTo(x + s * 0.46, y + s * 0.48);
  ctx.lineTo(x + s * 0.56, y + s * 0.62);
  ctx.stroke();
  ctx.restore();
}

/** Water: deep blue with two glints, and a soft bank edge. */
function paintWater(ctx, tile, x, y, s) {
  const grad = ctx.createLinearGradient(x, y, x, y + s);
  grad.addColorStop(0, '#17293f');
  grad.addColorStop(1, '#0e1c2d');
  ctx.fillStyle = grad;
  ctx.fillRect(x, y, s, s);
  ctx.save();
  ctx.strokeStyle = 'rgba(110,170,210,0.30)';
  ctx.lineWidth = 1.6;
  for (let i = 0; i < 2; i += 1) {
    const wy = y + s * (0.32 + i * 0.34);
    const wx = x + s * (0.12 + detail(tile, i) * 0.2);
    ctx.beginPath();
    ctx.moveTo(wx, wy);
    ctx.quadraticCurveTo(wx + s * 0.16, wy - 3.4, wx + s * 0.32, wy);
    ctx.stroke();
  }
  ctx.restore();
}

/** Wall: a sunken stone block, blocking sight. */
function paintWall(ctx, tile, x, y, s) {
  ctx.fillStyle = 'rgba(38,40,46,0.98)';
  ctx.fillRect(x, y, s, s);
  ctx.save();
  ctx.fillStyle = '#4d4f58';
  ctx.beginPath();
  ctx.moveTo(x + s * 0.10, y + s * 0.88);
  ctx.lineTo(x + s * 0.10, y + s * 0.32);
  ctx.lineTo(x + s * 0.50, y + s * 0.14);
  ctx.lineTo(x + s * 0.90, y + s * 0.32);
  ctx.lineTo(x + s * 0.90, y + s * 0.88);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#63656f';
  ctx.beginPath();
  ctx.moveTo(x + s * 0.10, y + s * 0.32);
  ctx.lineTo(x + s * 0.50, y + s * 0.14);
  ctx.lineTo(x + s * 0.90, y + s * 0.32);
  ctx.lineTo(x + s * 0.50, y + s * 0.48);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(16,17,20,0.6)';
  ctx.lineWidth = 1.2;
  for (let i = 1; i < 3; i += 1) {
    ctx.beginPath();
    ctx.moveTo(x + s * (0.10 + i * 0.26), y + s * 0.42);
    ctx.lineTo(x + s * (0.10 + i * 0.26), y + s * 0.86);
    ctx.stroke();
  }
  ctx.restore();
}

/** The Ember Font: a rune circle over dark stone, glowing warm. */
function paintFort(ctx, tile, x, y, s, pulse) {
  ctx.fillStyle = 'rgba(40,36,34,0.98)';
  ctx.fillRect(x, y, s, s);
  ctx.save();
  const cx = x + s / 2;
  const cy = y + s / 2;
  const glow = ctx.createRadialGradient(cx, cy, 2, cx, cy, s * 0.55);
  glow.addColorStop(0, `rgba(255,150,80,${0.42 + pulse * 0.10})`);
  glow.addColorStop(1, 'rgba(255,120,60,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(x, y, s, s);
  ctx.strokeStyle = '#c07b3c';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, s * 0.26, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = `rgba(255,196,120,${0.55 + pulse * 0.3})`;
  ctx.lineWidth = 1.4;
  for (let i = 0; i < 3; i += 1) {
    const angle = -Math.PI / 2 + (i * Math.PI * 2) / 3;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * s * 0.10, cy + Math.sin(angle) * s * 0.10);
    ctx.lineTo(cx + Math.cos(angle) * s * 0.26, cy + Math.sin(angle) * s * 0.26);
    ctx.stroke();
  }
  ctx.fillStyle = '#f0a45a';
  ctx.beginPath();
  ctx.arc(cx, cy, 2.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** Scorched ground: blackened with ember cracks. */
function paintScorch(ctx, tile, x, y, s) {
  ctx.fillStyle = 'rgba(34,28,26,0.98)';
  ctx.fillRect(x, y, s, s);
  ctx.save();
  ctx.strokeStyle = 'rgba(226,96,52,0.55)';
  ctx.lineWidth = 1.3;
  for (let i = 0; i < 3; i += 1) {
    ctx.beginPath();
    const sx = x + s * (0.16 + detail(tile, i) * 0.3);
    const sy = y + s * (0.2 + detail(tile, i + 4) * 0.3);
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx + s * 0.2, sy + s * 0.18);
    ctx.lineTo(sx + s * 0.12, sy + s * 0.34);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(255,140,80,0.35)';
  ctx.beginPath();
  ctx.arc(x + s * 0.6, y + s * 0.6, 2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** Whether a plains square is part of the bridge (water on a horizontal side). */
function isBridge(board, tile) {
  if (tile.key !== 'plains') return false;
  const left = board.rows[tile.row]?.[tile.col - 1];
  const right = board.rows[tile.row]?.[tile.col + 1];
  return left?.key === 'water' || right?.key === 'water';
}

/** Paint one square of terrain. */
function paintTile(ctx, board, tile, x, y, s, pulse) {
  switch (tile.key) {
    case 'plains':
      if (isBridge(board, tile)) paintBridge(ctx, x, y, s, true);
      else paintPlains(ctx, tile, x, y, s);
      break;
    case 'forest':
      paintForest(ctx, tile, x, y, s);
      break;
    case 'hill':
      paintHill(ctx, tile, x, y, s);
      break;
    case 'water':
      paintWater(ctx, tile, x, y, s);
      break;
    case 'wall':
      paintWall(ctx, tile, x, y, s);
      break;
    case 'fort':
      paintFort(ctx, tile, x, y, s, pulse);
      break;
    case 'scorch':
      paintScorch(ctx, tile, x, y, s);
      break;
    default:
      paintPlains(ctx, tile, x, y, s);
  }
}

// ---------------------------------------------------------------- unit silhouettes

/** The emblem each class draws inside its token, in bright ink. */
function drawEmblem(ctx, glyph, cx, cy, r, color) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = Math.max(2, r * 0.16);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  switch (glyph) {
    case 'shield': {
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.62, cy - r * 0.68);
      ctx.lineTo(cx + r * 0.62, cy - r * 0.68);
      ctx.lineTo(cx + r * 0.62, cy + r * 0.10);
      ctx.quadraticCurveTo(cx + r * 0.62, cy + r * 0.70, cx, cy + r * 0.86);
      ctx.quadraticCurveTo(cx - r * 0.62, cy + r * 0.70, cx - r * 0.62, cy + r * 0.10);
      ctx.closePath();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx, cy - r * 0.50);
      ctx.lineTo(cx, cy + r * 0.50);
      ctx.moveTo(cx - r * 0.34, cy - r * 0.10);
      ctx.lineTo(cx + r * 0.34, cy - r * 0.10);
      ctx.stroke();
      break;
    }
    case 'bow': {
      ctx.beginPath();
      ctx.arc(cx + r * 0.22, cy, r * 0.74, Math.PI * 0.60, Math.PI * 1.40);
      ctx.stroke();
      ctx.lineWidth = Math.max(1.6, r * 0.10);
      ctx.beginPath();
      ctx.moveTo(cx + r * 0.22 + Math.cos(Math.PI * 0.60) * r * 0.74, cy + Math.sin(Math.PI * 0.60) * r * 0.74);
      ctx.lineTo(cx + r * 0.22 + Math.cos(Math.PI * 1.40) * r * 0.74, cy + Math.sin(Math.PI * 1.40) * r * 0.74);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.52, cy);
      ctx.lineTo(cx + r * 0.78, cy);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx + r * 0.78, cy);
      ctx.lineTo(cx + r * 0.46, cy - r * 0.22);
      ctx.lineTo(cx + r * 0.46, cy + r * 0.22);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'flame': {
      ctx.beginPath();
      ctx.moveTo(cx, cy - r * 0.88);
      ctx.quadraticCurveTo(cx + r * 0.66, cy - r * 0.18, cx + r * 0.40, cy + r * 0.34);
      ctx.quadraticCurveTo(cx + r * 0.24, cy + r * 0.78, cx, cy + r * 0.80);
      ctx.quadraticCurveTo(cx - r * 0.24, cy + r * 0.78, cx - r * 0.40, cy + r * 0.34);
      ctx.quadraticCurveTo(cx - r * 0.66, cy - r * 0.18, cx, cy - r * 0.88);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx, cy + r * 0.42);
      ctx.quadraticCurveTo(cx + r * 0.24, cy + r * 0.10, cx, cy - r * 0.14);
      ctx.quadraticCurveTo(cx - r * 0.24, cy + r * 0.10, cx, cy + r * 0.42);
      ctx.fill();
      break;
    }
    case 'sun': {
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.34, 0, Math.PI * 2);
      ctx.stroke();
      for (let i = 0; i < 8; i += 1) {
        const angle = (i * Math.PI) / 4;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(angle) * r * 0.50, cy + Math.sin(angle) * r * 0.50);
        ctx.lineTo(cx + Math.cos(angle) * r * 0.82, cy + Math.sin(angle) * r * 0.82);
        ctx.stroke();
      }
      break;
    }
    case 'dagger': {
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.58, cy + r * 0.58);
      ctx.lineTo(cx + r * 0.50, cy - r * 0.50);
      ctx.lineTo(cx + r * 0.78, cy - r * 0.78);
      ctx.lineTo(cx + r * 0.30, cy - r * 0.30);
      ctx.closePath();
      ctx.fill();
      ctx.lineWidth = Math.max(2, r * 0.14);
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.20, cy + r * 0.02);
      ctx.lineTo(cx + r * 0.10, cy + r * 0.32);
      ctx.moveTo(cx - r * 0.52, cy + r * 0.30);
      ctx.lineTo(cx - r * 0.24, cy + r * 0.58);
      ctx.stroke();
      break;
    }
    case 'sword': {
      ctx.beginPath();
      ctx.moveTo(cx, cy - r * 0.86);
      ctx.lineTo(cx + r * 0.24, cy + r * 0.18);
      ctx.lineTo(cx, cy + r * 0.34);
      ctx.lineTo(cx - r * 0.24, cy + r * 0.18);
      ctx.closePath();
      ctx.fill();
      ctx.lineWidth = Math.max(2, r * 0.14);
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.42, cy + r * 0.36);
      ctx.lineTo(cx + r * 0.42, cy + r * 0.36);
      ctx.moveTo(cx, cy + r * 0.36);
      ctx.lineTo(cx, cy + r * 0.82);
      ctx.stroke();
      break;
    }
    case 'fang': {
      ctx.beginPath();
      ctx.moveTo(cx, cy - r * 0.30);
      ctx.quadraticCurveTo(cx + r * 0.72, cy - r * 0.10, cx + r * 0.56, cy + r * 0.42);
      ctx.quadraticCurveTo(cx, cy + r * 0.82, cx - r * 0.56, cy + r * 0.42);
      ctx.quadraticCurveTo(cx - r * 0.72, cy - r * 0.10, cx, cy - r * 0.30);
      ctx.fill();
      ctx.fillStyle = 'rgba(10,12,16,0.85)';
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.30, cy + r * 0.10);
      ctx.lineTo(cx - r * 0.10, cy + r * 0.52);
      ctx.lineTo(cx + r * 0.04, cy + r * 0.10);
      ctx.closePath();
      ctx.moveTo(cx + r * 0.10, cy + r * 0.10);
      ctx.lineTo(cx + r * 0.30, cy + r * 0.52);
      ctx.lineTo(cx + r * 0.42, cy + r * 0.10);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'horn': {
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.72, cy - r * 0.52);
      ctx.quadraticCurveTo(cx - r * 0.52, cy + r * 0.10, cx - r * 0.10, cy + r * 0.30);
      ctx.lineTo(cx + r * 0.10, cy + r * 0.30);
      ctx.quadraticCurveTo(cx + r * 0.52, cy + r * 0.10, cx + r * 0.72, cy - r * 0.52);
      ctx.quadraticCurveTo(cx + r * 0.40, cy - r * 0.10, cx, cy - r * 0.06);
      ctx.quadraticCurveTo(cx - r * 0.40, cy - r * 0.10, cx - r * 0.72, cy - r * 0.52);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.26, cy + r * 0.10);
      ctx.lineTo(cx, cy + r * 0.78);
      ctx.lineTo(cx + r * 0.26, cy + r * 0.10);
      ctx.closePath();
      ctx.fill();
      break;
    }
    default:
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.5, 0, Math.PI * 2);
      ctx.fill();
  }
  ctx.restore();
}

/** The colour pair for a faction. */
function factionColors(unit) {
  return unit.faction === 'player'
    ? { disc: '#123f42', ring: COLORS.player, ink: '#c9fff7', deep: COLORS.playerDeep }
    : { disc: '#431823', ring: COLORS.enemy, ink: '#ffd9df', deep: COLORS.enemyDeep };
}

/**
 * One unit token: a plinth, a coloured disc with a thick class emblem, a health bar, and the
 * small state marks (acted, burning, boss). `lift` is the animation's height offset, `flash` a
 * 0..1 white wash after a hit, `lunge` a 0..1 nudge toward a struck foe.
 */
function drawUnit(ctx, unit, x, y, opts = {}) {
  const r = opts.radius ?? 19;
  const lift = opts.lift ?? 0;
  const flash = opts.flash ?? 0;
  const colors = factionColors(unit);
  const cy = y - lift;
  ctx.save();
  if (!unit.alive) {
    ctx.globalAlpha = 0.22;
  }
  // ground shadow
  ctx.fillStyle = COLORS.shadow;
  ctx.beginPath();
  ctx.ellipse(x, y + r * 1.05, r * 0.92, r * 0.34, 0, 0, Math.PI * 2);
  ctx.fill();
  // plinth ring
  ctx.beginPath();
  ctx.arc(x, cy, r + 3, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(6,9,14,0.9)';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = colors.ring;
  ctx.stroke();
  // disc
  const disc = ctx.createLinearGradient(x, cy - r, x, cy + r);
  disc.addColorStop(0, colors.disc);
  disc.addColorStop(1, '#0a1119');
  ctx.beginPath();
  ctx.arc(x, cy, r - 1, 0, Math.PI * 2);
  ctx.fillStyle = disc;
  ctx.fill();
  // emblem
  drawEmblem(ctx, unit.glyph, x, cy, r * 0.86, colors.ink);
  // boss crown
  if (unit.boss) {
    ctx.fillStyle = COLORS.gold;
    ctx.beginPath();
    ctx.moveTo(x - 9, cy - r - 2);
    ctx.lineTo(x - 5, cy - r - 9);
    ctx.lineTo(x, cy - r - 3);
    ctx.lineTo(x + 5, cy - r - 9);
    ctx.lineTo(x + 9, cy - r - 2);
    ctx.closePath();
    ctx.fill();
  }
  // burn mark
  if (unit.burn !== null) {
    ctx.fillStyle = '#ff8a4c';
    ctx.beginPath();
    ctx.moveTo(x + r * 0.72, cy - r * 0.86);
    ctx.quadraticCurveTo(x + r * 1.08, cy - r * 0.40, x + r * 0.86, cy - r * 0.06);
    ctx.quadraticCurveTo(x + r * 0.60, cy - r * 0.34, x + r * 0.72, cy - r * 0.86);
    ctx.fill();
  }
  // health bar
  const barW = r * 2.1;
  drawBar(ctx, x - barW / 2, cy + r + 2, barW, 5, healthFraction(unit), healthColor(unit));
  // acted check
  if (unit.acted && opts.showActed !== false) {
    ctx.fillStyle = 'rgba(10,16,22,0.82)';
    ctx.beginPath();
    ctx.arc(x, cy, r - 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(200,220,235,0.75)';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(x - 6, cy);
    ctx.lineTo(x - 1, cy + 6);
    ctx.lineTo(x + 8, cy - 6);
    ctx.stroke();
  }
  if (flash > 0) {
    ctx.fillStyle = `rgba(255,255,255,${0.65 * flash})`;
    ctx.beginPath();
    ctx.arc(x, cy, r - 1, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

// ---------------------------------------------------------------- board and overlays

/** The board frame, its grid lines, and every terrain square. */
function drawBoard(ctx, ui) {
  const { board } = ui.state;
  const s = BOARD.tile;
  ctx.save();
  // stone frame
  ctx.shadowColor = 'rgba(0,0,0,0.55)';
  ctx.shadowBlur = 26;
  ctx.shadowOffsetY = 10;
  roundRect(ctx, BOARD.x - 8, BOARD.y - 8, BOARD_W + 16, BOARD_H + 16, 12);
  ctx.fillStyle = '#0b1018';
  ctx.fill();
  ctx.restore();
  roundRect(ctx, BOARD.x - 8.5, BOARD.y - 8.5, BOARD_W + 17, BOARD_H + 17, 12);
  ctx.strokeStyle = COLORS.panelEdge;
  ctx.stroke();

  for (let row = 0; row < BOARD.rows; row += 1) {
    for (let col = 0; col < BOARD.cols; col += 1) {
      const tile = board.rows[row][col];
      const x = BOARD.x + col * s;
      const y = BOARD.y + row * s;
      paintTile(ctx, board, tile, x, y, s, ui.pulse ?? 0);
    }
  }
  // grid hairline
  ctx.strokeStyle = 'rgba(8,12,18,0.42)';
  ctx.lineWidth = 1;
  for (let col = 1; col < BOARD.cols; col += 1) {
    ctx.beginPath();
    ctx.moveTo(BOARD.x + col * s + 0.5, BOARD.y);
    ctx.lineTo(BOARD.x + col * s + 0.5, BOARD.y + BOARD_H);
    ctx.stroke();
  }
  for (let row = 1; row < BOARD.rows; row += 1) {
    ctx.beginPath();
    ctx.moveTo(BOARD.x, BOARD.y + row * s + 0.5);
    ctx.lineTo(BOARD.x + BOARD_W, BOARD.y + row * s + 0.5);
    ctx.stroke();
  }
  // coordinate ticks are a subtle detail, skipped to keep the board clean
}

/** Outline only the outer boundary of a set of squares, so a fill never hides the board. */
function strokeTileSetEdge(ctx, keys, color, width, dash = []) {
  const s = BOARD.tile;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.setLineDash(dash);
  ctx.lineCap = 'round';
  for (const key of keys) {
    const [col, row] = key.split(',').map(Number);
    const x = BOARD.x + col * s;
    const y = BOARD.y + row * s;
    const edges = [
      ['0,-1', x, y, x + s, y],
      ['0,1', x, y + s, x + s, y + s],
      ['-1,0', x, y, x, y + s],
      ['1,0', x + s, y, x + s, y + s],
    ];
    for (const [offset, x1, y1, x2, y2] of edges) {
      const [dx, dy] = offset.split(',').map(Number);
      if (keys.has(`${col + dx},${row + dy}`)) continue;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
  }
  ctx.restore();
}

/** Fill a set of squares translucently, with a light inner square for depth. */
function fillTileSet(ctx, keys, fill) {
  const s = BOARD.tile;
  ctx.save();
  ctx.fillStyle = fill;
  for (const key of keys) {
    const [col, row] = key.split(',').map(Number);
    ctx.fillRect(BOARD.x + col * s, BOARD.y + row * s, s, s);
  }
  ctx.restore();
}

/** The overlays: enemy threat, move range, attack range, path, hover, cursor, selection. */
function drawOverlays(ctx, ui) {
  const s = BOARD.tile;
  const { state } = ui;
  const pulse = ui.pulse ?? 0;

  // Enemy danger zone, faint crimson, only while the player is choosing.
  if (ui.showThreat && ui.threatKeys !== undefined) {
    fillTileSet(ctx, ui.threatKeys, COLORS.threat);
    strokeTileSetEdge(ctx, ui.threatKeys, 'rgba(236,76,99,0.28)', 1, [4, 6]);
  }

  // Move range: teal fill, dashed boundary.
  if (ui.reachKeys !== undefined && ui.reachKeys.size > 0) {
    fillTileSet(ctx, ui.reachKeys, COLORS.move);
    strokeTileSetEdge(ctx, ui.reachKeys, COLORS.moveEdge, 2);
  }

  // Attack range: ember fill that pulses, dashed boundary, never opaque.
  if (ui.attackKeys !== undefined && ui.attackKeys.size > 0) {
    const alpha = 0.16 + pulse * 0.06;
    fillTileSet(ctx, ui.attackKeys, `rgba(255,122,69,${alpha.toFixed(3)})`);
    strokeTileSetEdge(ctx, ui.attackKeys, COLORS.attackEdge, 2, [7, 5]);
  }

  // Heal range: pale gold.
  if (ui.healKeys !== undefined && ui.healKeys.size > 0) {
    fillTileSet(ctx, ui.healKeys, 'rgba(245,201,107,0.16)');
    strokeTileSetEdge(ctx, ui.healKeys, 'rgba(245,201,107,0.75)', 2, [6, 5]);
  }

  // Path preview: dots on each square and a chevron on the destination.
  if (ui.path !== undefined && ui.path.length > 1) {
    ctx.save();
    for (let i = 1; i < ui.path.length; i += 1) {
      const c = tileCentre(ui.path[i].col, ui.path[i].row);
      ctx.fillStyle = 'rgba(200,255,246,0.82)';
      ctx.beginPath();
      ctx.arc(c.x, c.y, 3.4, 0, Math.PI * 2);
      ctx.fill();
      if (i > 1) {
        const p = tileCentre(ui.path[i - 1].col, ui.path[i - 1].row);
        ctx.strokeStyle = 'rgba(200,255,246,0.42)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(c.x, c.y);
        ctx.stroke();
      }
    }
    const end = tileCentre(ui.path[ui.path.length - 1].col, ui.path[ui.path.length - 1].row);
    ctx.fillStyle = 'rgba(200,255,246,0.90)';
    ctx.beginPath();
    ctx.moveTo(end.x, end.y - 9);
    ctx.lineTo(end.x + 7, end.y + 3);
    ctx.lineTo(end.x - 7, end.y + 3);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // Hovered square.
  if (ui.hover !== null && ui.hover !== undefined) {
    const x = BOARD.x + ui.hover.col * s;
    const y = BOARD.y + ui.hover.row * s;
    ctx.save();
    ctx.strokeStyle = 'rgba(232,244,255,0.72)';
    ctx.lineWidth = 2;
    roundRect(ctx, x + 1.5, y + 1.5, s - 3, s - 3, 5);
    ctx.stroke();
    ctx.restore();
  }

  // Keyboard cursor.
  if (ui.cursor !== undefined && ui.cursor !== null) {
    const x = BOARD.x + ui.cursor.col * s;
    const y = BOARD.y + ui.cursor.row * s;
    ctx.save();
    ctx.strokeStyle = COLORS.accent;
    ctx.lineWidth = 2.4;
    ctx.setLineDash([6, 4]);
    ctx.lineDashOffset = -((ui.clock ?? 0) * 14) % 20;
    roundRect(ctx, x + 2.5, y + 2.5, s - 5, s - 5, 6);
    ctx.stroke();
    ctx.restore();
  }

  // Selected unit's ring, drawn on the ground under the token.
  if (ui.selected !== null && ui.selected !== undefined && ui.selected.alive) {
    const c = tileCentre(ui.selected.col, ui.selected.row);
    ctx.save();
    ctx.strokeStyle = COLORS.gold;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.ellipse(c.x, c.y + 6, 24 + pulse * 2, 12 + pulse, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = `rgba(255,208,120,${0.28 + pulse * 0.2})`;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.ellipse(c.x, c.y + 6, 29 + pulse * 2, 15 + pulse, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
}

/** The target rings under every foe that can be struck from the current stance. */
function drawTargetRings(ctx, units, pulse) {
  for (const unit of units) {
    const c = tileCentre(unit.col, unit.row);
    ctx.save();
    ctx.strokeStyle = `rgba(255,138,90,${0.65 + pulse * 0.25})`;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.ellipse(c.x, c.y + 6, 25, 13, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
}

// ---------------------------------------------------------------- header, panels, screens

/** The top bar: the game's name, the phase banner and the two buttons. */
function drawHeader(ctx, ui) {
  ctx.save();
  const grad = ctx.createLinearGradient(0, 0, 0, HEADER.height);
  grad.addColorStop(0, 'rgba(22,30,42,0.98)');
  grad.addColorStop(1, 'rgba(12,17,25,0.98)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, VIEW.width, HEADER.height);
  ctx.strokeStyle = COLORS.panelEdge;
  ctx.beginPath();
  ctx.moveTo(0, HEADER.height - 0.5);
  ctx.lineTo(VIEW.width, HEADER.height - 0.5);
  ctx.stroke();
  ctx.fillStyle = COLORS.ember;
  ctx.fillRect(0, HEADER.height - 2, VIEW.width * 0.32, 2);
  ctx.fillStyle = 'rgba(255,122,69,0.18)';
  ctx.fillRect(VIEW.width * 0.32, HEADER.height - 2, VIEW.width * 0.68, 2);
  ctx.restore();

  label(ctx, 'Emberfall', 20, 30, { font: DISPLAY_FONT, size: 26, weight: 700, color: COLORS.ink });
  label(ctx, 'TACTICS', 22, 54, { size: 12, weight: 700, color: COLORS.ember, tracking: 5.5 });
  label(ctx, 'The Ember Run, last crossing', 20, 70, { size: 10.5, color: COLORS.inkFaint });

  // Phase banner, centred.
  const cx = VIEW.width / 2;
  const isPlayer = ui.state.phase === 'player';
  const bannerColor = isPlayer ? COLORS.player : COLORS.enemy;
  roundRect(ctx, cx - 150, 16, 300, 52, 12);
  ctx.fillStyle = isPlayer ? 'rgba(24,64,64,0.85)' : 'rgba(74,22,32,0.85)';
  ctx.fill();
  ctx.strokeStyle = bannerColor;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx - 122, 42, 7, 0, Math.PI * 2);
  ctx.fillStyle = bannerColor;
  ctx.shadowColor = bannerColor;
  ctx.shadowBlur = 12;
  ctx.fill();
  ctx.restore();
  label(ctx, isPlayer ? 'PLAYER PHASE' : 'ENEMY PHASE', cx + 6, 35, {
    size: 17,
    weight: 700,
    color: isPlayer ? '#b9fff4' : '#ffd2d8',
    align: 'center',
    tracking: 1.6,
  });
  label(ctx, `Turn ${ui.state.turn} \u00b7 ${isPlayer ? `${ui.playerWaiting} of your squad still to act` : `${ui.enemyWaiting} enemies to move`}`, cx + 6, 56, {
    size: 11,
    color: COLORS.inkDim,
    align: 'center',
  });

  // Buttons on the right.
  drawButton(ctx, VIEW.width - 246, 22, 110, 40, `End turn`, ui.soundOn ? 'E' : 'E', false, COLORS.accent);
  drawButton(ctx, VIEW.width - 126, 22, 106, 40, ui.soundOn ? 'Sound on' : 'Muted', ui.soundOn ? '\u266b' : '\u2715', false, COLORS.inkDim);
}

/** A pill button with an optional key hint on its right. */
function drawButton(ctx, x, y, w, h, text, key, primary, color) {
  ctx.save();
  roundRect(ctx, x, y, w, h, 9);
  ctx.fillStyle = primary ? 'rgba(255,192,106,0.18)' : 'rgba(255,255,255,0.05)';
  ctx.fill();
  ctx.strokeStyle = primary ? COLORS.accent : 'rgba(160,180,205,0.28)';
  ctx.lineWidth = 1.3;
  ctx.stroke();
  ctx.restore();
  label(ctx, key, x + 13, y + h / 2, { size: 12, weight: 700, color: color, align: 'left' });
  label(ctx, text, x + 30, y + h / 2, { size: 12.5, weight: 600, color: COLORS.ink });
}

/** The left column: the initiative strip. */
function drawTurnOrder(ctx, ui) {
  const { x, y, width, height } = PANEL_LEFT;
  panelBox(ctx, x, y, width, height, { accent: COLORS.player });
  sectionLabel(ctx, 'Initiative', x + 14, y + 22);
  label(ctx, 'acts in this order', x + width - 14, y + 22, { size: 9.5, color: COLORS.inkFaint, align: 'right' });

  const entries = ui.strip;
  const rowH = Math.min(40, (height - 46) / Math.max(1, entries.length));
  let cursor = y + 38;
  ctx.save();
  for (const entry of entries) {
    const unit = entry.unit;
    const isActing = entry.acting;
    if (isActing) {
      roundRect(ctx, x + 8, cursor + 1, width - 16, rowH - 3, 7);
      ctx.fillStyle = unit.faction === 'player' ? 'rgba(65,214,200,0.10)' : 'rgba(236,76,99,0.10)';
      ctx.fill();
      ctx.strokeStyle = unit.faction === 'player' ? 'rgba(65,214,200,0.35)' : 'rgba(236,76,99,0.35)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    const colors = factionColors(unit);
    const dotX = x + 22;
    const dotY = cursor + rowH / 2 - 1;
    if (!unit.alive) ctx.globalAlpha = 0.32;
    ctx.beginPath();
    ctx.arc(dotX, dotY, 9, 0, Math.PI * 2);
    ctx.fillStyle = colors.disc;
    ctx.fill();
    ctx.strokeStyle = colors.ring;
    ctx.lineWidth = 1.4;
    ctx.stroke();
    drawEmblem(ctx, unit.glyph, dotX, dotY, 8, colors.ink);
    fitText(ctx, unit.name, x + 38, dotY - 1, width - 74, { size: 11.5, weight: 600, color: unit.alive ? COLORS.ink : COLORS.inkFaint });
    label(ctx, unit.alive ? unit.label : 'fallen', x + 38, dotY + 10, { size: 8.5, color: COLORS.inkFaint });
    if (unit.alive) {
      label(ctx, `INIT ${unit.init}`, x + width - 14, dotY - 4, { size: 8.5, color: COLORS.inkFaint, align: 'right' });
      drawBar(ctx, x + width - 56, dotY + 5, 42, 4, healthFraction(unit), healthColor(unit));
    }
    if (entry.done && unit.alive) {
      ctx.fillStyle = 'rgba(9,14,20,0.55)';
      ctx.beginPath();
      ctx.arc(dotX, dotY, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(220,235,245,0.9)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(dotX - 3.5, dotY);
      ctx.lineTo(dotX - 0.5, dotY + 3.5);
      ctx.lineTo(dotX + 4, dotY - 3.5);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    cursor += rowH;
  }
  ctx.restore();
}

/** A stat pill: label above, value below. */
function statPill(ctx, x, y, w, h, name, value, color = COLORS.ink) {
  roundRect(ctx, x, y, w, h, 6);
  ctx.fillStyle = 'rgba(255,255,255,0.04)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(160,180,205,0.16)';
  ctx.lineWidth = 1;
  ctx.stroke();
  label(ctx, name, x + w / 2, y + 8, { size: 8, color: COLORS.inkFaint, align: 'center', tracking: 0.6 });
  label(ctx, String(value), x + w / 2, y + h - 10, { size: 14, weight: 700, color, align: 'center' });
}

/** The right column: the selected unit, the terrain under it, and the damage preview. */
function drawUnitPanel(ctx, ui) {
  const { x, y, width, height } = PANEL_RIGHT;
  panelBox(ctx, x, y, width, height, { accent: COLORS.ember });
  const unit = ui.selected;
  if (unit === null || unit === undefined) {
    sectionLabel(ctx, 'Squad', x + 14, y + 22);
    let cursor = y + 46;
    for (const member of ui.state.units.filter((u) => u.faction === 'player')) {
      const colors = factionColors(member);
      if (!member.alive) ctx.globalAlpha = 0.35;
      ctx.beginPath();
      ctx.arc(x + 26, cursor + 12, 11, 0, Math.PI * 2);
      ctx.fillStyle = colors.disc;
      ctx.fill();
      ctx.strokeStyle = colors.ring;
      ctx.lineWidth = 1.4;
      ctx.stroke();
      drawEmblem(ctx, member.glyph, x + 26, cursor + 12, 10, colors.ink);
      fitText(ctx, member.name, x + 44, cursor + 7, width - 60, { size: 12, weight: 600 });
      label(ctx, `${member.label} \u00b7 ${member.hp}/${member.maxHp}`, x + 44, cursor + 20, { size: 9, color: COLORS.inkFaint });
      drawBar(ctx, x + 44, cursor + 26, width - 60, 4, healthFraction(member), healthColor(member));
      ctx.globalAlpha = 1;
      cursor += 42;
    }
    label(ctx, 'Click one of your units\nto give it orders.', x + width / 2, y + height - 46, {
      size: 11,
      color: COLORS.inkDim,
      align: 'center',
    });
    return;
  }

  sectionLabel(ctx, unit.faction === 'player' ? 'Your unit' : 'Enemy unit', x + 14, y + 22, unit.faction === 'player' ? COLORS.player : COLORS.enemy);
  const colors = factionColors(unit);
  ctx.beginPath();
  ctx.arc(x + 38, y + 52, 20, 0, Math.PI * 2);
  ctx.fillStyle = colors.disc;
  ctx.fill();
  ctx.strokeStyle = colors.ring;
  ctx.lineWidth = 2;
  ctx.stroke();
  drawEmblem(ctx, unit.glyph, x + 38, y + 52, 18, colors.ink);
  fitText(ctx, unit.name, x + 66, y + 42, width - 80, { size: 16, weight: 700 });
  label(ctx, `${unit.label}${unit.boss ? ' \u00b7 Warband leader' : ''}`, x + 66, y + 59, { size: 10.5, color: COLORS.inkDim });
  label(ctx, `HP ${unit.hp}/${unit.maxHp}`, x + width - 14, y + 42, { size: 11, weight: 600, color: healthColor(unit), align: 'right' });
  drawBar(ctx, x + 14, y + 78, width - 28, 8, healthFraction(unit), healthColor(unit));

  const pillW = (width - 28 - 4 * 6) / 5;
  statPill(ctx, x + 14, y + 94, pillW, 34, 'ATK', unit.atk);
  statPill(ctx, x + 14 + (pillW + 6), y + 94, pillW, 34, 'DEF', unit.def);
  statPill(ctx, x + 14 + (pillW + 6) * 2, y + 94, pillW, 34, 'MOV', unit.move);
  statPill(ctx, x + 14 + (pillW + 6) * 3, y + 94, pillW, 34, 'RNG', rangeLabel(unit));
  statPill(ctx, x + 14 + (pillW + 6) * 4, y + 94, pillW, 34, 'ACC', `${unit.acc}`);

  // Terrain under the unit.
  const tile = ui.state.board.rows[unit.row][unit.col];
  roundRect(ctx, x + 14, y + 136, width - 28, 34, 7);
  ctx.fillStyle = 'rgba(255,255,255,0.04)';
  ctx.fill();
  label(ctx, `Standing on ${tile.name}`, x + 24, y + 147, { size: 10.5, weight: 600, color: COLORS.accent });
  label(ctx, terrainSummary(tile), x + 24, y + 160, { size: 9.5, color: COLORS.inkDim });

  if (ui.preview !== null && ui.preview !== undefined) {
    drawPreview(ctx, ui.preview, x + 14, y + 180, width - 28, height - 250);
  } else {
    drawOrders(ctx, ui, x + 14, y + 180, width - 28, height - 250);
  }

  // Confirm / cancel footer.
  const fy = y + height - 58;
  if (ui.preview !== null && ui.preview !== undefined) {
    drawButton(ctx, x + 14, fy, (width - 28) / 2 - 4, 40, 'Confirm', '\u23ce', true, COLORS.accent);
    drawButton(ctx, x + 14 + (width - 28) / 2 + 4, fy, (width - 28) / 2 - 4, 40, 'Cancel', 'Esc', false, COLORS.inkDim);
  } else {
    drawButton(ctx, x + 14, fy, width - 28, 40, unit.faction === 'player' ? 'Wait this unit' : 'Enemy turn', 'W', false, COLORS.inkDim);
  }
}

/** The terrain's bonuses in one short line. */
function terrainSummary(tile) {
  const parts = [];
  if (tile.def > 0) parts.push(`+${tile.def} DEF`);
  if (tile.evade > 0) parts.push(`${tile.evade}% evade`);
  if (tile.atkBonus > 0) parts.push(`+${tile.atkBonus} damage`);
  if (tile.heals > 0) parts.push(`heals ${tile.heals}`);
  if (tile.burn > 0) parts.push(`${tile.burn} burn`);
  if (tile.blocked) parts.push('impassable');
  if (parts.length === 0) parts.push('no cover');
  return parts.join(' \u00b7 ');
}

/** What the unit can do now, as a list of hints. */
function drawOrders(ctx, ui, x, y, w) {
  const unit = ui.selected;
  sectionLabel(ctx, 'Orders', x + 2, y + 4);
  const lines = [];
  if (unit.faction !== 'player') {
    lines.push(['Enemy unit', 'It acts on the warband\u2019s phase.']);
  } else if (unit.acted) {
    lines.push(['Has acted', 'Wait for the next player phase.']);
  } else {
    if (unit.heal !== null) lines.push(['Click an ally', `Mend up to ${unit.heal.range} squares away (+${unit.heal.amount} HP).`]);
    lines.push(['Click a square', 'Teal squares are reachable for this move.']);
    lines.push(['Click a foe', 'Ember squares are in weapon range.']);
    lines.push(['Damage preview', 'Hovering a foe shows hit, damage and any counter.']);
  }
  let cursor = y + 22;
  for (const [head, text] of lines) {
    ctx.save();
    ctx.fillStyle = COLORS.ember;
    ctx.beginPath();
    ctx.arc(x + 5, cursor + 4, 2.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    label(ctx, head, x + 14, cursor, { size: 10.5, weight: 700, color: COLORS.ink });
    cursor += 14;
    const words = text.split(' ');
    let line = '';
    for (const word of words) {
      ctx.save();
      ctx.font = `400 10px ${UI_FONT}`;
      const test = line === '' ? word : `${line} ${word}`;
      const tooWide = ctx.measureText(test).width > w - 20;
      ctx.restore();
      if (tooWide && line !== '') {
        label(ctx, line, x + 14, cursor, { size: 10, weight: 400, color: COLORS.inkDim });
        cursor += 13;
        line = word;
      } else {
        line = test;
      }
    }
    if (line !== '') {
      label(ctx, line, x + 14, cursor, { size: 10, weight: 400, color: COLORS.inkDim });
      cursor += 20;
    } else {
      cursor += 7;
    }
  }
  if (ui.unitEffects !== undefined && ui.unitEffects.length > 0) {
    cursor += 4;
    sectionLabel(ctx, 'Effects', x + 2, cursor);
    cursor += 16;
    for (const effect of ui.unitEffects) {
      label(ctx, effect, x + 10, cursor, { size: 10, color: COLORS.accent });
      cursor += 15;
    }
  }
}

/** The damage preview card: hit chance, the band, and what it is made of. */
function drawPreview(ctx, preview, x, y, w, h) {
  if (preview.kind === 'heal') {
    sectionLabel(ctx, 'Mend preview', x + 2, y + 4, COLORS.gold);
    roundRect(ctx, x, y + 16, w, h - 24, 8);
    ctx.fillStyle = 'rgba(245,201,107,0.08)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(245,201,107,0.35)';
    ctx.stroke();
    label(ctx, `+${preview.willRestore} HP`, x + 16, y + 46, { size: 26, weight: 700, color: COLORS.gold });
    label(ctx, `${preview.defender.name}: ${preview.defender.hp} \u2192 ${preview.defender.hp + preview.willRestore}`, x + 16, y + 70, { size: 11, color: COLORS.ink });
    label(ctx, `Mend restores up to ${preview.amount}; no roll to miss.`, x + 16, y + 88, { size: 10, color: COLORS.inkDim });
    return;
  }
  sectionLabel(ctx, 'Damage preview', x + 2, y + 4, COLORS.ember);
  roundRect(ctx, x, y + 16, w, h - 24, 8);
  ctx.fillStyle = 'rgba(8,12,18,0.55)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,122,69,0.38)';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  const big = Math.min(30, w * 0.30);
  label(ctx, `${preview.hit}%`, x + 14, y + 52, { size: big, weight: 700, color: preview.hit >= 75 ? '#8ef0c4' : preview.hit >= 45 ? COLORS.gold : '#ff9070' });
  label(ctx, 'to hit', x + 14, y + 74, { size: 10, color: COLORS.inkFaint });
  label(ctx, `${preview.low}\u2013${preview.high}`, x + w - 14, y + 52, { size: big - 4, weight: 700, color: COLORS.ink, align: 'right' });
  label(ctx, 'damage', x + w - 14, y + 74, { size: 10, color: COLORS.inkFaint, align: 'right' });

  // Target line with the target's health after the low roll.
  const target = preview.defender;
  const afterLow = Math.max(0, target.hp - preview.high);
  const afterHigh = Math.max(0, target.hp - preview.low);
  label(ctx, `${preview.attacker.name} \u2192 ${target.name}`, x + 14, y + 94, { size: 11, weight: 600, color: COLORS.ink });
  drawBar(ctx, x + 14, y + 102, w - 28, 7, healthFraction(target), healthColor(target));
  label(ctx, `${target.hp} HP`, x + 14, y + 118, { size: 9.5, color: COLORS.inkDim });
  label(ctx, `after: ${afterLow}\u2013${afterHigh}`, x + w - 14, y + 118, { size: 9.5, color: COLORS.inkDim, align: 'right' });

  if (preview.lethal) {
    roundRect(ctx, x + 14, y + 128, w - 28, 20, 5);
    ctx.fillStyle = 'rgba(142,240,196,0.16)';
    ctx.fill();
    label(ctx, 'Certain kill on the low roll', x + w / 2, y + 138, { size: 9.5, weight: 700, color: '#8ef0c4', align: 'center' });
  }

  let cursor = y + (preview.lethal ? 158 : 138);
  sectionLabel(ctx, 'Hit chance', x + 2, cursor, COLORS.inkFaint);
  cursor += 15;
  for (const part of preview.hitParts) {
    label(ctx, part.label, x + 8, cursor, { size: 9.5, color: COLORS.inkDim });
    label(ctx, String(part.value), x + w - 8, cursor, { size: 9.5, weight: 600, color: COLORS.ink, align: 'right' });
    cursor += 13;
  }
  cursor += 5;
  sectionLabel(ctx, 'Damage', x + 2, cursor, COLORS.inkFaint);
  cursor += 15;
  for (const part of preview.damageParts) {
    label(ctx, part.label, x + 8, cursor, { size: 9.5, color: COLORS.inkDim });
    label(ctx, String(part.value), x + w - 8, cursor, { size: 9.5, weight: 600, color: COLORS.ink, align: 'right' });
    cursor += 13;
  }
  cursor += 5;
  if (preview.counters) {
    label(ctx, `Counter: ${preview.counter.hit}% for ${preview.counter.low}\u2013${preview.counter.high}`, x + 8, cursor, { size: 9.5, weight: 600, color: '#ff9c7a' });
  } else {
    label(ctx, 'No counter (out of its reach)', x + 8, cursor, { size: 9.5, color: COLORS.inkFaint });
  }
  if (preview.flank) {
    label(ctx, preview.attacker.flank ? 'Backstab: flanking bonus' : 'Flanked: +5% to hit', x + 8, cursor + 15, { size: 9.5, weight: 600, color: COLORS.gold });
  }
}

/** The bottom band: the combat log, the terrain note and the control hints. */
function drawBottom(ctx, ui) {
  const { x, y, width, height } = PANEL_BOTTOM;
  panelBox(ctx, x, y, width, height);
  sectionLabel(ctx, 'Battle log', x + 14, y + 18);
  const logW = width * 0.58;
  const rows = ui.state.log.slice(-5).reverse();
  let cursor = y + 34;
  const toneColor = {
    hit: '#ffb4a0',
    miss: COLORS.inkDim,
    heal: '#8ef0c4',
    burn: '#ff9c5a',
    kill: '#9ff0c9',
    loss: '#ff8fa3',
    victory: COLORS.gold,
    defeat: '#ff8fa3',
    plain: COLORS.inkDim,
  };
  for (const line of rows) {
    ctx.save();
    ctx.fillStyle = toneColor[line.tone] ?? COLORS.inkDim;
    ctx.beginPath();
    ctx.arc(x + 18, cursor + 1, 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    fitText(ctx, line.text, x + 26, cursor, logW - 40, { size: 10.5, color: toneColor[line.tone] ?? COLORS.inkDim });
    cursor += 19;
  }
  if (rows.length === 0) label(ctx, 'The battle has not begun.', x + 26, y + 34, { size: 10.5, color: COLORS.inkFaint });

  // Divider.
  ctx.strokeStyle = COLORS.panelEdgeSoft;
  ctx.beginPath();
  ctx.moveTo(x + logW + 10, y + 14);
  ctx.lineTo(x + logW + 10, y + height - 14);
  ctx.stroke();

  // Terrain note for the hovered or selected square.
  const infoX = x + logW + 26;
  const tile = ui.hoverTile ?? ui.terrainTile ?? null;
  sectionLabel(ctx, 'Terrain', infoX, y + 18);
  if (tile !== null) {
    label(ctx, tile.name, infoX, y + 36, { size: 13, weight: 700, color: COLORS.accent });
    label(ctx, terrainSummary(tile), infoX, y + 52, { size: 10, color: COLORS.inkDim });
    const blurb = (ui.terrainBlurb ?? '');
    if (blurb !== '') fitText(ctx, blurb, infoX, y + 68, width - (infoX - x) - 200, { size: 9.5, color: COLORS.inkFaint });
  } else {
    label(ctx, 'Hover a square to read the ground.', infoX, y + 42, { size: 10.5, color: COLORS.inkFaint });
  }

  // Controls.
  const hintX = x + width - 14;
  sectionLabel(ctx, 'Controls', hintX - 150, y + 18, COLORS.inkFaint);
  const hints = [
    ['WASD / arrows', 'move cursor'],
    ['Enter / click', 'select, move, attack'],
    ['Esc', 'cancel'],
    ['E', 'end turn'],
    ['R', 'restart'],
    ['M', 'sound'],
  ];
  let hy = y + 36;
  for (const [keys, what] of hints) {
    label(ctx, keys, hintX - 76, hy, { size: 9.5, weight: 700, color: COLORS.accent, align: 'right' });
    label(ctx, what, hintX - 68, hy, { size: 9.5, color: COLORS.inkDim });
    hy += 16;
  }
}

/** Rising numbers and words over the board, from the animation clock. */
function drawFloats(ctx, ui) {
  for (const float of ui.floats) {
    const t = 1 - float.life / float.maxLife;
    const c = tileCentre(float.col, float.row);
    const y = c.y - 14 - t * 40;
    ctx.save();
    ctx.globalAlpha = Math.max(0, 1 - t * t);
    ctx.font = `800 ${float.size ?? 22}px ${UI_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(6,9,14,0.85)';
    ctx.strokeText(float.text, c.x, y);
    ctx.fillStyle = float.color;
    ctx.fillText(float.text, c.x, y);
    ctx.restore();
  }
}

/** The phase banner: a wide translucent band with the faction colour. */
function drawBanner(ctx, ui) {
  const banner = ui.state.banner;
  if (banner === null || banner.left <= 0) return;
  const t = Math.min(1, banner.left / 0.45);
  const alpha = banner.left > 0.45 ? 1 : Math.max(0, t);
  const color = banner.faction === 'player' ? COLORS.player : COLORS.enemy;
  ctx.save();
  ctx.globalAlpha = alpha * 0.96;
  const bh = 104;
  const by = BOARD.y + BOARD_H / 2 - bh / 2;
  const grad = ctx.createLinearGradient(BOARD.x, 0, BOARD.x + BOARD_W, 0);
  grad.addColorStop(0, 'rgba(8,11,17,0.0)');
  grad.addColorStop(0.2, banner.faction === 'player' ? 'rgba(14,60,62,0.94)' : 'rgba(70,18,28,0.94)');
  grad.addColorStop(0.8, banner.faction === 'player' ? 'rgba(14,60,62,0.94)' : 'rgba(70,18,28,0.94)');
  grad.addColorStop(1, 'rgba(8,11,17,0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(BOARD.x, by, BOARD_W, bh);
  ctx.strokeStyle = color;
  ctx.globalAlpha = alpha * 0.8;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(BOARD.x + 40, by);
  ctx.lineTo(BOARD.x + BOARD_W - 40, by);
  ctx.moveTo(BOARD.x + 40, by + bh);
  ctx.lineTo(BOARD.x + BOARD_W - 40, by + bh);
  ctx.stroke();
  ctx.globalAlpha = alpha;
  label(ctx, banner.text.toUpperCase(), BOARD.x + BOARD_W / 2, by + 42, {
    font: DISPLAY_FONT,
    size: 34,
    weight: 700,
    color: '#f4fbff',
    align: 'center',
    tracking: 4,
  });
  label(ctx, banner.sub, BOARD.x + BOARD_W / 2, by + 72, { size: 12, color: 'rgba(230,242,255,0.8)', align: 'center', tracking: 1 });
  ctx.restore();
}

// ---------------------------------------------------------------- screens

/** The ember horizon every screen sits on. */
function drawBackdrop(ctx, clock) {
  const grad = ctx.createLinearGradient(0, 0, 0, VIEW.height);
  grad.addColorStop(0, '#070a10');
  grad.addColorStop(0.55, '#0b1018');
  grad.addColorStop(1, '#0e1116');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, VIEW.width, VIEW.height);
  const glow = ctx.createRadialGradient(VIEW.width * 0.5, VIEW.height + 80, 40, VIEW.width * 0.5, VIEW.height + 80, 620);
  glow.addColorStop(0, 'rgba(255,118,58,0.20)');
  glow.addColorStop(0.5, 'rgba(180,60,30,0.08)');
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, VIEW.width, VIEW.height);
  // a few rising embers, deterministic from the clock
  ctx.save();
  for (let i = 0; i < 26; i += 1) {
    const seed = i * 97.31;
    const x = ((seed * 71) % VIEW.width + Math.sin(clock * 0.3 + i) * 18 + VIEW.width) % VIEW.width;
    const y = VIEW.height - ((clock * (12 + (i % 5) * 6) + seed * 13) % (VIEW.height + 60));
    const a = 0.10 + ((i * 7) % 10) / 60;
    ctx.fillStyle = `rgba(255,150,90,${a.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(x, y, 1.2 + (i % 3) * 0.7, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** A class card for the title screen: emblem, name, one-line role. */
function drawClassCard(ctx, x, y, w, h, cls, tint) {
  roundRect(ctx, x, y, w, h, 10);
  const grad = ctx.createLinearGradient(x, y, x, y + h);
  grad.addColorStop(0, 'rgba(26,36,50,0.95)');
  grad.addColorStop(1, 'rgba(14,20,29,0.95)');
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.strokeStyle = 'rgba(140,170,200,0.22)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.save();
  ctx.beginPath();
  ctx.arc(x + w / 2, y + 34, 22, 0, Math.PI * 2);
  ctx.fillStyle = '#0c1620';
  ctx.fill();
  ctx.strokeStyle = tint;
  ctx.lineWidth = 1.6;
  ctx.stroke();
  drawEmblem(ctx, cls.glyph, x + w / 2, y + 34, 20, tint === COLORS.player ? '#c9fff7' : '#ffd9df');
  ctx.restore();
  label(ctx, cls.label, x + w / 2, y + 68, { size: 13, weight: 700, align: 'center' });
  label(ctx, cls.role, x + w / 2, y + 86, { size: 9.5, color: COLORS.inkDim, align: 'center' });
}

/** The title screen: name, premise, the five classes, and how to play. */
function drawTitle(ctx, ui) {
  drawBackdrop(ctx, ui.clock);
  const cx = VIEW.width / 2;
  label(ctx, 'EMBERFALL', cx, 158, { font: DISPLAY_FONT, size: 78, weight: 700, align: 'center', color: '#f2f7fc', tracking: 6 });
  label(ctx, 'T A C T I C S', cx, 206, { size: 20, weight: 700, align: 'center', color: COLORS.ember, tracking: 9 });
  label(ctx, 'Five of the Ember Watch hold the last bridge over the Ember Run against seven of the Cinder warband.', cx, 246, {
    size: 13,
    color: COLORS.inkDim,
    align: 'center',
  });

  const cards = [
    ['knight', 'Knight', 'Shieldwall \u00b7 33 HP'],
    ['archer', 'Archer', 'Range 2-3 \u00b7 no adjacent'],
    ['mage', 'Mage', 'Range 1-2 \u00b7 sets burning'],
    ['cleric', 'Cleric', 'Mends allies \u00b7 2 squares'],
    ['rogue', 'Rogue', 'Backstab \u00b7 move 4'],
  ];
  const cardW = 168;
  const gap = 16;
  const totalW = cards.length * cardW + (cards.length - 1) * gap;
  let cardX = cx - totalW / 2;
  for (const [key, name, role] of cards) {
    const cls = { ...CLASSES[key], label: name, role };
    drawClassCard(ctx, cardX, 278, cardW, 100, cls, COLORS.player);
    cardX += cardW + gap;
  }

  // How to play.
  const hx = cx - 430;
  const hy = 408;
  panelBox(ctx, hx, hy, 860, 216, { accent: COLORS.accent });
  sectionLabel(ctx, 'How to play', hx + 18, hy + 22);
  const steps = [
    ['1', 'Pick a unit', 'Click one of your five, or steer the gold cursor with WASD and press Enter.'],
    ['2', 'Read the ground', 'Teal squares are this move\u2019s reach; ember squares are its weapon range. Woods give cover, hills add damage.'],
    ['3', 'Preview, then strike', 'Hover a foe to see its hit chance, damage band and any counter before you commit. Enter confirms, Esc cancels.'],
    ['4', 'Win the bridge', 'Defeat all seven Cinder fighters, the Ashen Warden last. Lose all five of yours and the crossing falls.'],
  ];
  let sy = hy + 48;
  for (const [num, head, text] of steps) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(hx + 32, sy + 4, 11, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,192,106,0.16)';
    ctx.fill();
    ctx.strokeStyle = COLORS.accent;
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.restore();
    label(ctx, num, hx + 32, sy + 4, { size: 11, weight: 700, color: COLORS.accent, align: 'center' });
    label(ctx, head, hx + 54, sy, { size: 12.5, weight: 700 });
    fitText(ctx, text, hx + 54, sy + 16, 780, { size: 10.5, color: COLORS.inkDim });
    sy += 42;
  }

  // Start prompt, pulsing gently.
  const pulse = 0.55 + Math.sin(ui.clock * 3) * 0.2;
  ctx.save();
  ctx.globalAlpha = pulse;
  roundRect(ctx, cx - 190, 664, 380, 52, 26);
  ctx.fillStyle = 'rgba(255,192,106,0.16)';
  ctx.fill();
  ctx.strokeStyle = COLORS.accent;
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.restore();
  label(ctx, 'Press Enter or click to take the bridge', cx, 691, { size: 14, weight: 700, color: COLORS.accent, align: 'center' });
  label(ctx, 'Mouse and keyboard \u00b7 E ends your phase \u00b7 M mutes sound', cx, 744, { size: 10.5, color: COLORS.inkFaint, align: 'center' });
}

/** The victory or defeat screen over the finished board. */
function drawOutcome(ctx, ui) {
  const outcome = ui.state.outcome;
  const win = outcome.result === 'victory';
  ctx.save();
  ctx.fillStyle = 'rgba(4,7,11,0.55)';
  ctx.fillRect(0, 0, VIEW.width, VIEW.height);
  ctx.restore();
  const w = 620;
  const h = 430;
  const x = (VIEW.width - w) / 2;
  const y = (VIEW.height - h) / 2;
  panelBox(ctx, x, y, w, h, { accent: win ? COLORS.gold : COLORS.enemy });
  label(ctx, win ? 'VICTORY' : 'DEFEAT', x + w / 2, y + 70, {
    font: DISPLAY_FONT,
    size: 52,
    weight: 700,
    align: 'center',
    color: win ? COLORS.gold : '#ff8fa3',
    tracking: 6,
  });
  label(ctx, win ? 'The Cinder warband is broken \u2014 the bridge holds.' : 'The Ember Watch has fallen \u2014 the crossing is lost.', x + w / 2, y + 112, {
    size: 12.5,
    color: COLORS.inkDim,
    align: 'center',
  });
  const stats = ui.outcomeStats;
  const rows = [
    ['Turns taken', String(stats.turns)],
    ['Enemies felled', `${stats.felled} of 7`],
    ['Squad standing', `${stats.standing} of 5`],
    ['Damage dealt', String(stats.damage)],
    ['Damage taken', String(stats.taken)],
    ['Worst hit', String(stats.worst)],
  ];
  let sy = y + 152;
  rows.forEach(([name, value], index) => {
    if (index % 2 === 0) {
      roundRect(ctx, x + 60, sy - 13, w - 120, 26, 6);
      ctx.fillStyle = 'rgba(255,255,255,0.035)';
      ctx.fill();
    }
    label(ctx, name, x + 76, sy, { size: 11.5, color: COLORS.inkDim });
    label(ctx, value, x + w - 76, sy, { size: 12, weight: 700, align: 'right', color: COLORS.ink });
    sy += 30;
  });
  drawButton(ctx, x + 60, y + h - 74, (w - 132) / 2, 44, 'Play again', 'R', true, COLORS.accent);
  drawButton(ctx, x + 60 + (w - 132) / 2 + 12, y + h - 74, (w - 132) / 2, 44, 'Back to title', 'Esc', false, COLORS.inkDim);
}

// ---------------------------------------------------------------- the entry point

/**
 * Paint one frame. `ui` carries the battle in `state`, plus the view model described in main.js.
 * Nothing here reads the DOM; the caller has already scaled and cleared the canvas.
 */
export function drawFrame(ctx, ui) {
  drawBackdrop(ctx, ui.clock);
  if (ui.screen === 'title') {
    drawTitle(ctx, ui);
    return { board: { x: 0, y: 0, w: VIEW.width, h: VIEW.height } };
  }
  drawHeader(ctx, ui);
  drawBoard(ctx, ui);
  drawOverlays(ctx, ui);
  if (ui.targets !== undefined && ui.targets.length > 0) drawTargetRings(ctx, ui.targets, ui.pulse ?? 0);
  // Units, sorted by row so lower ones overlap upper ones; dead ones fade under the living.
  const units = [...ui.state.units].sort((a, b) => a.row - b.row || a.col - b.col);
  for (const unit of units) {
    const c = tileCentre(unit.col, unit.row);
    const anim = ui.unitAnim?.[unit.id];
    drawUnit(ctx, unit, c.x, c.y, {
      lift: anim?.lift ?? 0,
      flash: anim?.flash ?? 0,
      radius: unit.boss ? 21 : 19,
    });
  }
  drawFloats(ctx, ui);
  drawBanner(ctx, ui);
  drawTurnOrder(ctx, ui);
  drawUnitPanel(ctx, ui);
  drawBottom(ctx, ui);
  if (ui.screen === 'outcome') drawOutcome(ctx, ui);
  return { board: { x: BOARD.x, y: BOARD.y, w: BOARD_W, h: BOARD_H } };
}

/** The full-screen message the page's live region announces, for screen readers. */
export function describeScreen(ui) {
  if (ui.screen === 'title') return 'Emberfall Tactics. Press Enter or click to begin.';
  if (ui.screen === 'outcome') return ui.state.outcome.result === 'victory' ? 'Victory. The bridge holds.' : 'Defeat. The bridge is lost.';
  const unit = ui.selected;
  const phase = ui.state.phase === 'player' ? 'Player phase' : 'Enemy phase';
  if (unit === null || unit === undefined) return `${phase}. Turn ${ui.state.turn}. Select a unit.`;
  return `${phase}. ${fullName(unit)} selected, ${unit.hp} of ${unit.maxHp} health.`;
}

/** A terrain blurb, exported for the bottom panel's longer note. */
export function blurbFor(tile) {
  if (tile === null) return '';
  const lines = {
    plains: 'Open ground: no cover, no bonus.',
    forest: `Pine forest: +${tile.def} DEF and ${tile.evade}% evade, costs 2 move to enter.`,
    hill: `Hill: +${tile.atkBonus} damage when striking from it, ${tile.evade}% evade.`,
    fort: `Ember Font: heals ${tile.heals} at the start of your phase.`,
    water: 'Deep water: impassable, save for the stone bridge.',
    wall: 'Sunken wall: impassable, and it blocks every shot\u2019s line.',
    scorch: 'Scorched ground: 2 damage at the start of a phase.',
  };
  return lines[tile.key] ?? '';
}

/** Distance in squares, re-exported so the panels can mention it without importing pathfinding. */
export { gridDistance };
