// What makes a wall belong to its realm: the color of its stone and timber,
// and whatever grows, settles or was inlaid on it. All of it is baked into the
// picture of each piece once, so it costs nothing while the fort falls.
import { materialFace } from './sprites.js';

const finishes = [
  { stone: '#fff6e2', wood: '#fff', growth: 'ivy' },
  { stone: '#a9c0ad', wood: '#b9bda2', growth: 'moss' },
  { stone: '#8f7d7b', wood: '#b88f7c', embers: true },
  { stone: '#cfe0f2', wood: '#d3d6e0', growth: 'snow' },
  { stone: '#fff0c9', wood: '#ffdcb8', gilt: true },
];
export const finishOf = (theme) => finishes[theme] ?? finishes[0];
export const growthOf = (theme, weather) => (weather === 'snow' ? 'snow' : finishOf(theme).growth);

function chance(seed) {
  let state = (Math.imul(seed + 1, 0x9e3779b1) ^ 0x5f3759df) >>> 0;
  return () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
}

export function tintedFace(ctx, name, tint, x, y, w, h, ...source) {
  materialFace(ctx, name, x, y, w, h, ...source);
  if (!tint || tint === '#fff') return;
  ctx.save();
  ctx.globalCompositeOperation = 'multiply';
  ctx.fillStyle = tint;
  ctx.fillRect(x, y, w, h);
  ctx.restore();
}

// Basalt that still glows inside, and the gold a king put on his own walls.
export function inlay(ctx, b, { embers, gilt }) {
  if (b.material !== 'stone') return;
  const w = b.width, h = b.height, x = -w / 2, y = -h / 2;
  if (gilt && b.detail !== 'brickwork' && b.detail !== 'curtain') {
    const band = b.detail === 'column' ? h * 0.13 : Math.min(3, h * 0.2), thick = Math.min(1.9, h * 0.15);
    for (const at of h > 24 ? [band, h - band - thick] : [band]) {
      for (const [color, from, tall] of [['#6b4214', 0, thick + 0.7], ['#eebb4c', 0, thick], ['#fff2b8', 0.1, thick * 0.4]]) {
        ctx.fillStyle = color;
        ctx.fillRect(x + 0.6, y + at + from, w - 1.2, tall);
      }
    }
    if (h > 12 && w < 34) {
      // A lozenge between the bands, set like a stone in a ring.
      const r = Math.min(4.2, h * 0.14);
      for (const [color, size] of [['#6b4214', r + 0.8], ['#eebb4c', r], ['#b3342c', r * 0.5]]) {
        ctx.fillStyle = color;
        ctx.beginPath(); ctx.moveTo(0, -size); ctx.lineTo(size * 0.8, 0); ctx.lineTo(0, size); ctx.lineTo(-size * 0.8, 0); ctx.fill();
      }
    }
  }
  if (embers && b.id % 7 < 2 && h > 9) {
    // One jagged crack from edge to edge with a short branch, widest in the middle.
    const random = chance(b.id % 7), along = w >= h, long = along ? w : h, wide = along ? h : w;
    const points = [];
    for (let i = 0, n = Math.max(3, Math.round(long / 8)); i <= n; i++)
      points.push([(i / n - 0.5) * long, (random() - 0.5) * wide * 0.55 * (i % 2 ? 1 : -0.6)]);
    ctx.save();
    if (!along) ctx.rotate(Math.PI / 2);
    ctx.lineJoin = 'miter';
    ctx.beginPath();
    points.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
    const [bx, by] = points[1 + Math.floor(random() * (points.length - 2))];
    ctx.moveTo(bx, by);
    ctx.lineTo(bx + 4, wide / 2 * (by > 0 ? -1 : 1));
    for (const [color, width] of [['#3a0f0a90', 3.2], ['#c23c12', 1.5], ['#ff9a3a', 0.8], ['#ffe39a', 0.3]]) {
      ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke();
    }
    ctx.restore();
  }
}

// How far a growth reaches past its block: above, below and to the sides.
export const GROWTH_ROOM = { top: 6, bottom: 24, side: 4 };

function snowCap(ctx, w, y, random) {
  const left = -w / 2 - 2, right = w / 2 + 2.6;
  const drift = () => {
    ctx.beginPath();
    ctx.moveTo(left, y + 1.5);
    ctx.quadraticCurveTo(left, y - 3.4, left + 4, y - 3.6);
    for (let x = left + 4; x < right - 4;) {
      const next = Math.min(right - 4, x + 8 + random() * 10);
      ctx.quadraticCurveTo((x + next) / 2, y - 4.4 - random() * 1.4, next, y - 3.5);
      x = next;
    }
    ctx.quadraticCurveTo(right, y - 3.2, right, y + 1.5);
    for (let x = right; x > left;) {
      const next = Math.max(left, x - 4 - random() * 7);
      ctx.quadraticCurveTo((x + next) / 2, y + 2 + random() * 5, next, y + 1.5);
      x = next;
    }
  };
  const light = ctx.createLinearGradient(0, y - 5, 0, y + 5);
  light.addColorStop(0, '#ffffff'); light.addColorStop(0.55, '#e7f1fc'); light.addColorStop(1, '#a9c4e2');
  ctx.fillStyle = light;
  drift();
  ctx.fill();
  ctx.fillStyle = '#e6f4ffd0';
  for (let x = left + 3 + random() * 8; x < right - 3; x += 5 + random() * 14) {
    const drop = 3 + random() * 7;
    ctx.beginPath(); ctx.moveTo(x - 1.1, y + 2.2); ctx.lineTo(x + 1.1, y + 2.2); ctx.lineTo(x + 0.1, y + 2.2 + drop); ctx.fill();
  }
}

const greens = {
  ivy: ['#35591f', '#4f7f2b', '#79a63c'],
  moss: ['#24452f', '#3b6841', '#6b9358'],
};
function foliage(ctx, kind, w, y, random) {
  const [dark, mid, pale] = greens[kind];
  // Runners hang from the ledge, then a fringe of tufts hides where they start.
  const strands = Math.round(w / 26 * (0.4 + random()));
  for (let n = 0; n < strands; n++) {
    let x = (random() - 0.5) * (w - 6), py = y;
    const long = 7 + random() * 15, leaf = kind === 'ivy' ? 1.9 : 1.25;
    for (let d = 0; d < long; d += kind === 'ivy' ? 2.2 : 1.6) {
      x += (random() - 0.5) * 1.8;
      py = y + d;
      ctx.fillStyle = random() < 0.4 ? dark : random() < 0.75 ? mid : pale;
      ctx.beginPath();
      ctx.ellipse(x + (random() - 0.5) * 2.4, py, leaf * (1.1 - d / long * 0.5), leaf * 0.75, random() * 3, 0, 7);
      ctx.fill();
    }
    if (kind === 'ivy' && random() < 0.3) {
      ctx.fillStyle = '#f0e6f4';
      ctx.beginPath(); ctx.arc(x, py - 3, 1.15, 0, 7); ctx.fill();
      ctx.fillStyle = '#e4b545';
      ctx.beginPath(); ctx.arc(x, py - 3, 0.4, 0, 7); ctx.fill();
    }
  }
  for (const [color, lift, size] of [[dark, 0.9, 2.5], [mid, 0, 2.1], [pale, -0.9, 1.1]]) {
    ctx.fillStyle = color;
    ctx.beginPath();
    for (let x = -w / 2 + 1; x < w / 2; x += size * 1.35) {
      if (random() < (kind === 'ivy' ? 0.42 : 0.2)) continue;
      const r = size * (0.6 + random() * 0.6);
      ctx.moveTo(x + r, y + lift);
      ctx.ellipse(x, y + lift, r, r * 0.68, 0, 0, 7);
    }
    ctx.fill();
  }
}

export function growOn(ctx, b) {
  const random = chance(b.id);
  if (b.growth === 'snow') snowCap(ctx, b.width, -b.height / 2, random);
  else foliage(ctx, b.growth, b.width, -b.height / 2, random);
}

// Snow and leaves on both slopes of a pitched roof, painted for all of its width.
export function growOnRoof(ctx, b, growth) {
  const [a, c] = b.vertices.slice().sort((p, q) => q.y - p.y).slice(0, 2).sort((p, q) => p.x - q.x);
  const tip = b.vertices.reduce((high, p) => (p.y < high.y ? p : high)), random = chance(b.id);
  for (const [from, to] of [[a, tip], [tip, c]]) {
    const run = Math.hypot(to.x - from.x, to.y - from.y);
    ctx.save();
    ctx.translate((from.x + to.x) / 2, (from.y + to.y) / 2);
    ctx.rotate(Math.atan2(to.y - from.y, to.x - from.x));
    if (growth === 'snow') snowCap(ctx, run - 4, 0.5, random);
    else foliage(ctx, growth, run * 0.8, 0.8, random);
    ctx.restore();
  }
}

// The pieces with nothing but sky over them.
export function openToSky(bodies) {
  const blocks = bodies.filter((e) => e.kind === 'block');
  return blocks.filter((b) => {
    const left = b.x - b.width * 0.3, right = b.x + b.width * 0.3, top = b.y - b.height / 2;
    return !blocks.some((o) => o !== b && o.y < top && o.x + o.width / 2 > left && o.x - o.width / 2 < right);
  });
}
