/* The bridge itself: two parallel planes of members with the road between
   them. Each member is painted once per material, length and colour, then
   stamped along its two joints, so moving bridges cost one image each. */
import { createRng } from '../../shared/rng.js';
import { drawSnowLoad } from './weather.js';

export const WIDTH = { road: 0.5, wood: 0.32, steel: 0.32, cable: 0.09, stone: 0.62, piston: 0.4 };
export const beamWidth = (view, mat) => Math.max(mat === 'cable' ? 1.9 : 3, WIDTH[mat] * view.scale);
export const jointRadius = (view) => Math.max(2.65, view.scale * 0.16);
/* The far side of the bridge, in metres up and to the right of the near one. */
export const DEPTH = { x: 0.36, y: 0.56 };
/* Vehicles run along the middle of the road. */
export const LANE = 0.5;

/* Green while relaxed, yellow past half, red as it nears its strength. */
export function stressColor(u) {
  const t = Math.max(0, Math.min(1, u));
  const lerp = (a, b, k) => Math.round(a + (b - a) * k);
  if (t < 0.55) {
    const k = t / 0.55;
    return `rgb(${lerp(60, 255, k)},${lerp(207, 210, k)},${lerp(110, 63, k)})`;
  }
  const k = (t - 0.55) / 0.45;
  return `rgb(255,${lerp(210, 59, k)},${lerp(63, 48, k)})`;
}

// Natural colours, and a pale version of each that takes a stress colour.
const PAINT = {
  wood: { edge: '#57391f', body: ['#e0ad72', '#c1854b', '#9a6538'], line: '#7d5130', shine: '#efc791' },
  steel: { edge: '#2f4247', body: ['#d5dfdd', '#6f878c', '#8da3a6'], line: '#44585e', shine: '#eef4f0' },
  cable: { edge: '#2f3c3a', body: ['#a9b5ae', '#79877f', '#5b6a64'], line: '#3c4a46', shine: '#d6dccd' },
  stone: { edge: '#4c463d', body: ['#d8cdb6', '#b3a78f', '#8c8170'], line: '#675d4f', shine: '#ece2cb' },
  piston: { edge: '#4a3516', body: ['#ffd36b', '#e5a02c', '#a96c16'], line: '#7a4d10', shine: '#fff0c0' },
  road: { edge: '#393d3b', body: ['#c3bda8', '#99927f', '#77715f'], line: '#5f5b4e', shine: '#dcd6c2' },
};
const PALE = { edge: '#3a4540', body: ['#ffffff', '#f4f4f4', '#cfcfcf'], line: '#9a9a9a', shine: '#ffffff' };

function paintMember(c, mat, length, w, tone) {
  const half = w / 2, rng = createRng(`${mat}${Math.round(length)}`);
  const body = c.createLinearGradient(0, -half, 0, half);
  body.addColorStop(0, tone.body[0]); body.addColorStop(0.42, tone.body[1]); body.addColorStop(1, tone.body[2]);
  const edge = Math.max(0.8, w * 0.07);
  const box = (x, y, l, h, r = 0) => { c.beginPath(); c.roundRect(x, y, l, h, r); };

  if (mat === 'cable') {
    c.lineCap = 'round';
    for (const [color, width] of [[tone.edge, w + 0.9], [tone.body[1], w * 0.8]]) {
      c.strokeStyle = color; c.lineWidth = width;
      c.beginPath(); c.moveTo(0, 0); c.lineTo(length, 0); c.stroke();
    }
    if (w >= 2.4) {
      c.strokeStyle = tone.shine; c.lineWidth = Math.max(0.7, w * 0.26);
      c.beginPath();
      for (let x = w; x < length - w; x += w * 1.9) { c.moveTo(x, w * 0.26); c.lineTo(x + w * 0.62, -w * 0.3); }
      c.stroke();
    }
    // A swaged socket where the cable meets its joint.
    const socket = Math.min(length * 0.2, w * 5);
    c.fillStyle = tone.line;
    for (const x of [0, length - socket]) { box(x, -w * 0.85, socket, w * 1.7, w * 0.5); c.fill(); }
    c.fillStyle = tone.shine;
    for (const x of [socket * 0.25, length - socket * 0.85]) c.fillRect(x, -w * 0.5, socket * 0.6, w * 0.3);
    return;
  }

  if (mat === 'stone') {
    // Cut blocks with mortar between them.
    const count = Math.max(1, Math.round(length / (w * 1.25))), size = length / count;
    c.fillStyle = tone.edge; box(-edge, -half - edge, length + 2 * edge, w + 2 * edge, w * 0.1); c.fill();
    for (let i = 0; i < count; i++) {
      const inset = Math.max(0.5, w * 0.035);
      c.fillStyle = body; box(i * size + inset, -half + inset, size - 2 * inset, w - 2 * inset, w * 0.1); c.fill();
      c.globalAlpha = 0.22 * rng.next();
      c.fillStyle = tone.line; box(i * size + inset, -half + inset, size - 2 * inset, w - 2 * inset, w * 0.1); c.fill();
      c.globalAlpha = 0.6;
      c.fillStyle = tone.shine; c.fillRect(i * size + w * 0.14, -half + w * 0.1, size - w * 0.32, Math.max(0.7, w * 0.07));
      c.fillStyle = tone.line;
      if (w > 9) for (let k = 0; k < 5; k++) c.fillRect((i + 0.15 + rng.next() * 0.7) * size, (rng.next() - 0.4) * w * 0.7, w * 0.06, w * 0.05);
      c.globalAlpha = 1;
    }
    return;
  }

  if (mat === 'steel' || mat === 'piston') {
    // A rolled I-section: bright flanges, a shaded web, stiffeners and rivets.
    const flange = Math.max(1.1, w * 0.2);
    c.fillStyle = tone.edge; box(-edge, -half - edge, length + 2 * edge, w + 2 * edge, w * 0.12); c.fill();
    const web = c.createLinearGradient(0, -half, 0, half);
    web.addColorStop(0, tone.line); web.addColorStop(0.35, tone.body[1]); web.addColorStop(1, tone.body[2]);
    c.fillStyle = web; c.fillRect(0, -half, length, w);
    const bay = w * 2.7, count = Math.max(1, Math.round(length / bay));
    if (w >= 6) for (let i = 1; i < count; i++) {
      const x = length * i / count;
      c.fillStyle = tone.line; c.fillRect(x + w * 0.05, -half + flange, Math.max(0.8, w * 0.08), w - 2 * flange);
      c.fillStyle = tone.body[0]; c.fillRect(x - w * 0.05, -half + flange, Math.max(0.8, w * 0.1), w - 2 * flange);
    }
    c.fillStyle = tone.body[0]; c.fillRect(0, -half, length, flange);
    c.fillStyle = tone.shine; c.fillRect(0, -half, length, Math.max(0.6, flange * 0.4));
    c.fillStyle = tone.body[2]; c.fillRect(0, half - flange, length, flange);
    c.fillStyle = tone.line; c.fillRect(0, half - flange, length, Math.max(0.5, flange * 0.3));
    if (w >= 8) {
      c.fillStyle = tone.line;
      for (let x = w * 0.9; x < length - w * 0.6; x += w * 0.68) {
        c.beginPath(); c.arc(x, -half + flange * 0.6, w * 0.045, 0, 7); c.arc(x, half - flange * 0.45, w * 0.045, 0, 7); c.fill();
      }
    }
    return;
  }

  if (mat === 'wood') {
    c.fillStyle = tone.edge; box(-edge, -half - edge, length + 2 * edge, w + 2 * edge, w * 0.18); c.fill();
    c.fillStyle = body; box(0, -half, length, w, w * 0.12); c.fill();
    c.save(); c.clip();
    if (w >= 5) {
      c.strokeStyle = tone.line;
      for (let i = 0; i < 5; i++) {
        const y = (i / 4 - 0.5) * w * 0.8 + (rng.next() - 0.5) * w * 0.12;
        c.globalAlpha = 0.3 + rng.next() * 0.35; c.lineWidth = Math.max(0.5, w * 0.05);
        c.beginPath(); c.moveTo(rng.next() * length * 0.2, y);
        c.bezierCurveTo(length * 0.35, y + (rng.next() - 0.5) * w * 0.3, length * 0.6, y + (rng.next() - 0.5) * w * 0.3, length * (0.75 + rng.next() * 0.25), y);
        c.stroke();
      }
      for (let i = 0; i < length / (w * 7); i++) {
        const x = rng.next() * length, y = (rng.next() - 0.5) * w * 0.45;
        c.globalAlpha = 0.7;
        c.beginPath(); c.ellipse(x, y, w * 0.17, w * 0.09, 0, 0, 7); c.stroke();
        c.globalAlpha = 0.5; c.fillStyle = tone.line;
        c.beginPath(); c.ellipse(x, y, w * 0.08, w * 0.045, 0, 0, 7); c.fill();
      }
    }
    c.globalAlpha = 0.85; c.fillStyle = tone.shine; c.fillRect(0, -half, length, Math.max(0.7, w * 0.11));
    c.globalAlpha = 0.28; c.fillStyle = tone.edge; c.fillRect(0, half - w * 0.2, length, w * 0.2);
    c.restore();
    // Iron straps close to the ends.
    if (w >= 6 && length > w * 5) for (const x of [w * 0.95, length - w * 1.25]) {
      c.globalAlpha = 0.85; c.fillStyle = tone.edge; c.fillRect(x, -half - edge, w * 0.3, w + 2 * edge);
      c.globalAlpha = 0.5; c.fillStyle = tone.shine; c.fillRect(x, -half, w * 0.07, w);
      c.globalAlpha = 1;
    }
    return;
  }

  // The near edge of the deck: a kerb over a concrete beam.
  c.fillStyle = tone.edge; box(-edge, -half - edge, length + 2 * edge, w + 2 * edge, w * 0.1); c.fill();
  c.fillStyle = body; box(0, -half, length, w, w * 0.08); c.fill();
  c.fillStyle = tone.shine; c.fillRect(0, -half, length, Math.max(0.9, w * 0.16));
  c.globalAlpha = 0.55; c.fillStyle = tone.line;
  c.fillRect(0, -half + w * 0.27, length, Math.max(0.7, w * 0.07));
  c.fillRect(0, half - w * 0.14, length, w * 0.14);
  if (w >= 7) {
    c.globalAlpha = 0.28;
    for (let i = 1; i < 4; i++) c.fillRect(length * i / 4, -half + w * 0.34, Math.max(0.6, w * 0.05), w * 0.5);
    for (let i = 0; i < 9; i++) c.fillRect(rng.next() * length, (rng.next() * 0.55 - 0.1) * w, w * 0.12, w * 0.05);
  }
  c.globalAlpha = 1;
}

/* Moss, dirt and flaked paint on what an earlier builder left behind. */
function weather(c, length, w, k, pad) {
  const rng = createRng(`old${Math.round(length)}`);
  c.setTransform(k, 0, 0, k, pad * k, (pad + w / 2) * k);
  c.globalCompositeOperation = 'source-atop';
  c.fillStyle = 'rgba(66, 72, 58, 0.42)'; c.fillRect(-pad, -w, length + 2 * pad, 2 * w);
  for (let i = 0; i < length / w * 1.6; i++) {
    const x = rng.next() * length, r = w * (0.16 + 0.34 * rng.next());
    c.fillStyle = rng.pick(['rgba(104, 138, 62, 0.78)', 'rgba(134, 160, 82, 0.7)', 'rgba(58, 48, 38, 0.5)']);
    c.beginPath(); c.ellipse(x, -w * 0.5 + rng.next() * w * 0.55, r * 1.9, r, 0, 0, 7); c.fill();
  }
  c.globalCompositeOperation = 'source-over';
}

const TINTS = 24;
let sprites = new Map(), spriteScale = '', spriteNight = '';
/* tint: null for the natural material, or 0 to 1 of its strength. */
function memberSprite(mat, length, w, tint, back, scale, night, zoom, old) {
  if (zoom !== spriteScale || night !== spriteNight || sprites.size > 1500) { sprites = new Map(); spriteScale = zoom; spriteNight = night; }
  const steps = back ? TINTS / 3 : TINTS;
  const level = tint === null ? -1 : Math.round(Math.min(1, tint) * steps);
  const id = `${mat}:${Math.round(length)}:${level}:${back ? 1 : 0}${old ? 'o' : ''}`;
  let sprite = sprites.get(id);
  if (sprite) return sprite;
  // Only a cable's sockets reach further out than the outline. Clear margin costs as much to draw as paint.
  const pad = Math.ceil(w * (mat === 'cable' ? 0.9 : 0.07) + 2), k = scale;
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil((length + 2 * pad) * k); canvas.height = Math.ceil((w + 2 * pad) * k);
  const c = canvas.getContext('2d');
  c.setTransform(k, 0, 0, k, pad * k, (pad + w / 2) * k);
  paintMember(c, mat, length, w, level < 0 ? PAINT[mat] : PALE);
  const cover = (style, mode) => {
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalCompositeOperation = mode; c.fillStyle = style;
    c.fillRect(0, 0, canvas.width, canvas.height);
  };
  if (level >= 0) {
    // Multiplying would fill the clear margin too, so keep the outline's alpha.
    const mask = document.createElement('canvas');
    mask.width = canvas.width; mask.height = canvas.height;
    mask.getContext('2d').drawImage(canvas, 0, 0);
    cover(stressColor(level / steps), 'multiply');
    c.globalCompositeOperation = 'destination-in';
    c.drawImage(mask, 0, 0);
    // A relaxed member still shows what it is made of.
    c.setTransform(k, 0, 0, k, pad * k, (pad + w / 2) * k);
    c.globalCompositeOperation = 'source-over';
    c.globalAlpha = 0.32 * Math.max(0, 1 - level / steps * 1.3);
    paintMember(c, mat, length, w, PAINT[mat]);
    c.globalAlpha = 1;
  }
  if (old) weather(c, length, w, k, pad);
  if (back) cover('rgba(26, 36, 52, 0.42)', 'source-atop');
  // Stress colours stay bright after dark; they are information.
  if (night && level < 0) cover(night, 'source-atop');
  sprite = { canvas, pad, length, w: w + 2 * pad };
  sprites.set(id, sprite);
  return sprite;
}

/* A barrel fixed at the lower joint and a polished rod that slides out of it. */
function drawPiston(ctx, view, line, d, back, night) {
  const up = line.ay < line.by, [x, y, ex, ey] = up ? [line.bx, line.by, line.ax, line.ay] : [line.ax, line.ay, line.bx, line.by];
  const w = beamWidth(view, 'piston'), barrel = (line.base || d) * 0.66, tone = PAINT.piston;
  const box = (fill, x0, h, length, r) => { ctx.fillStyle = fill; ctx.beginPath(); ctx.roundRect(x0, -h / 2, length, h, r); ctx.fill(); };
  const bar = (h, [top, middle, low]) => { const g = ctx.createLinearGradient(0, -h / 2, 0, h / 2); g.addColorStop(0, top); g.addColorStop(0.4, middle); g.addColorStop(1, low); return g; };
  ctx.save();
  ctx.translate(x, y); ctx.rotate(Math.atan2(ey - y, ex - x));
  box('#2c3537', barrel - w, w * 0.5, d - barrel + w, w * 0.2);
  box(bar(w * 0.36, ['#ffffff', '#b9c6ca', '#6d7d83']), barrel - w, w * 0.36, d - barrel + w, w * 0.15);
  box(tone.edge, 0, w * 1.12, barrel, w * 0.3);
  box(bar(w, tone.body), w * 0.06, w, barrel - w * 0.12, w * 0.25);
  if (line.stress != null) { ctx.globalAlpha = 0.85; box(stressColor(line.stress), w * 0.9, w * 0.5, barrel - w * 1.8, w * 0.2); ctx.globalAlpha = 1; }
  box(tone.line, barrel - w * 0.7, w * 1.24, w * 0.62, w * 0.16);
  box(tone.line, w * 0.25, w * 1.2, w * 0.4, w * 0.16);
  if (back || (night && line.stress == null)) { ctx.globalAlpha = 0.42; box('#1a2434', 0, w * 1.24, d, w * 0.2); }
  ctx.restore();
}

export function drawMember(ctx, view, line, back = false, night = '') {
  const dx = line.bx - line.ax, dy = line.by - line.ay, d = Math.hypot(dx, dy);
  if (!d) return;
  if (line.mat === 'piston' && !line.piece) { drawPiston(ctx, view, line, d, back, night); return; }
  const w = beamWidth(view, line.mat), rest = line.rest || d, pixels = view.pixels || 1;
  const sprite = memberSprite(line.mat, rest, w, line.stress ?? null, back, pixels, night, `${pixels}:${view.scale}`, line.old);
  ctx.save();
  // The light falls from above, so a member is always painted left to right.
  const flip = dx < 0 || (dx === 0 && dy < 0);
  ctx.translate(flip ? line.bx : line.ax, flip ? line.by : line.ay);
  ctx.rotate(Math.atan2(flip ? -dy : dy, flip ? -dx : dx));
  ctx.scale(d / rest, 1);
  // Sprites are already at their final size, so costly filtering adds nothing.
  ctx.imageSmoothingQuality = 'low';
  ctx.drawImage(sprite.canvas, -sprite.pad, -sprite.w / 2, sprite.canvas.width / pixels, sprite.canvas.height / pixels);
  ctx.restore();
}

export function drawJoints(ctx, view, points, back) {
  const r = jointRadius(view) * (back ? 0.8 : 1);
  ctx.lineWidth = Math.max(0.9, r * 0.23);
  for (const [x, y] of points) {
    ctx.fillStyle = back ? '#3c4648' : '#6d777a'; ctx.strokeStyle = back ? '#2a3234' : '#2c3537';
    ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill(); ctx.stroke();
    if (back) continue;
    ctx.fillStyle = '#dcdcc6';
    ctx.beginPath(); ctx.arc(x - r * 0.1, y - r * 0.15, r * 0.66, 0, 7); ctx.fill();
    if (r > 3.1) {
      ctx.strokeStyle = '#737a6e';
      ctx.beginPath(); ctx.moveTo(x - r * 0.3, y + r * 0.12); ctx.lineTo(x + r * 0.2, y - r * 0.25); ctx.stroke();
    }
  }
}

/* The far truss, the cross-beams that tie the two sides together, the far
   railing and the road surface. The vehicle is drawn after this. */
export function drawFarSide(ctx, view, bridge, { rails = false, night = '', road = '#474b4d', snow = 0 } = {}) {
  const dx = DEPTH.x * view.scale, dy = -DEPTH.y * view.scale;
  ctx.save();
  ctx.translate(dx, dy);
  for (const line of bridge.lines) if (line.mat !== 'road' && !line.piece) drawMember(ctx, view, line, true, night);
  if (snow) drawSnowLoad(ctx, view, bridge.lines, snow, beamWidth);
  drawJoints(ctx, view, bridge.joints, true);
  ctx.restore();

  ctx.lineCap = 'round';
  for (const [color, width] of [['#26302f', 0.17], ['#5c6a6b', 0.1]]) {
    ctx.strokeStyle = color; ctx.lineWidth = Math.max(1, width * view.scale);
    ctx.beginPath();
    for (const [x, y] of bridge.joints) { ctx.moveTo(x, y); ctx.lineTo(x + dx, y + dy); }
    ctx.stroke();
  }

  const decks = bridge.lines.filter((l) => l.mat === 'road' && !l.piece);
  if (!decks.length) return;
  const top = -WIDTH.road * view.scale * 0.42;
  railing(ctx, view, decks, dx, dy + top);
  // Neighbouring pieces overlap by a hair so no light shows through a seam.
  ctx.fillStyle = snow ? '#dfe9ef' : night ? '#2b3038' : road;
  ctx.beginPath();
  for (const l of decks) {
    ctx.moveTo(l.ax - 0.4, l.ay + 1); ctx.lineTo(l.bx + 0.4, l.by + 1);
    ctx.lineTo(l.bx + dx + 0.4, l.by + dy + top); ctx.lineTo(l.ax + dx - 0.4, l.ay + dy + top); ctx.closePath();
  }
  ctx.fill();
  const strip = (at, width, color, from = 0, to = 1) => {
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineCap = 'butt';
    ctx.beginPath();
    for (const l of decks) {
      const x0 = l.ax + dx * at, y0 = l.ay + (dy + top) * at, ex = l.bx - l.ax, ey = l.by - l.ay;
      ctx.moveTo(x0 + ex * from, y0 + ey * from); ctx.lineTo(x0 + ex * to, y0 + ey * to);
    }
    ctx.stroke();
  };
  if (rails) {
    ctx.strokeStyle = '#6b4a30'; ctx.lineWidth = Math.max(1.4, view.scale * 0.14);
    ctx.beginPath();
    for (const l of decks) for (let i = 0; i < 4; i++) {
      const t = (i + 0.5) / 4, x = l.ax + (l.bx - l.ax) * t, y = l.ay + (l.by - l.ay) * t;
      ctx.moveTo(x + dx * 0.24, y + (dy + top) * 0.24); ctx.lineTo(x + dx * 0.84, y + (dy + top) * 0.84);
    }
    ctx.stroke();
    strip(0.74, Math.max(1, view.scale * 0.055), '#aeb7ba'); strip(0.36, Math.max(1.1, view.scale * 0.065), '#ccd3d2');
  } else {
    strip(0.97, Math.max(0.8, view.scale * 0.05), 'rgba(255, 255, 255, 0.3)');
    strip(0.55, Math.max(0.9, view.scale * 0.05), 'rgba(255, 240, 200, 0.72)', 0.18, 0.62);
  }
}

function railing(ctx, view, decks, dx, dy) {
  const h = view.scale * 0.44;
  ctx.strokeStyle = '#46545a';
  ctx.lineCap = 'round';
  ctx.lineWidth = Math.max(0.9, view.scale * 0.05);
  ctx.beginPath();
  for (const l of decks) {
    for (const t of [0, 0.5]) {
      const x = l.ax + (l.bx - l.ax) * t + dx, y = l.ay + (l.by - l.ay) * t + dy;
      ctx.moveTo(x, y); ctx.lineTo(x, y - h);
    }
    for (const k of [1, 0.52]) { ctx.moveTo(l.ax + dx, l.ay + dy - h * k); ctx.lineTo(l.bx + dx, l.by + dy - h * k); }
  }
  ctx.stroke();
}

/* Everything between the vehicle and the player. */
export function drawNearSide(ctx, view, bridge, { night = '', hot = null, snow = 0 } = {}) {
  for (const line of bridge.lines) {
    drawMember(ctx, view, line, false, night);
    const mark = line.overlay || (hot && hot === line.member ? 'rgba(255, 255, 255, 0.6)' : null);
    if (mark) {
      const w = beamWidth(view, line.mat);
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(20, 26, 30, 0.5)'; ctx.lineWidth = Math.max(2.6, w * 0.46);
      ctx.beginPath(); ctx.moveTo(line.ax, line.ay); ctx.lineTo(line.bx, line.by); ctx.stroke();
      ctx.strokeStyle = mark; ctx.lineWidth = Math.max(1.5, w * 0.3);
      ctx.stroke();
    }
  }
  if (snow) drawSnowLoad(ctx, view, bridge.lines, snow, beamWidth);
  drawJoints(ctx, view, bridge.joints);
}
