/* Plants, stones and street furniture painted with small dabs of gouache, to
   sit with the painted panoramas. Every sprite is drawn once per world and
   pixel size, with its foot on the ground at the bottom centre. */
import { createRng } from '../../shared/rng.js';

const TAU = Math.PI * 2;
const parse = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
export const mix = (a, b, t) => {
  const pa = parse(a), pb = parse(b);
  return `#${pa.map((v, i) => Math.round(v + (pb[i] - v) * t).toString(16).padStart(2, '0')).join('')}`;
};
export const rgba = (c, a) => `rgba(${parse(c).join(',')},${a})`;

function dab(c, x, y, rx, ry, turn = 0) {
  c.beginPath(); c.ellipse(x, y, rx, ry, turn, 0, TAU); c.fill();
}

/* A clump of leaves lit from the upper left. Dark dabs go down first, so the
   light ones end up on top like the last strokes of a painting. */
function clump(c, rng, x, y, rx, ry, tones, size, count) {
  const dabs = [];
  for (let i = 0; i < count; i++) {
    const a = rng.next() * TAU, d = Math.sqrt(rng.next());
    const u = Math.cos(a) * d, v = Math.sin(a) * d;
    const light = 0.5 - 0.34 * u - 0.46 * v + (rng.next() - 0.5) * 0.42;
    dabs.push([Math.max(0, Math.min(0.999, light)), x + u * rx, y + v * ry, rng.next() * 3]);
  }
  c.fillStyle = tones[0];
  dab(c, x, y, rx * 0.8, ry * 0.76);
  for (const [light, px, py, turn] of dabs.sort((a, b) => a[0] - b[0])) {
    c.fillStyle = tones[Math.floor(light * tones.length)];
    dab(c, px, py, size * (0.8 + turn * 0.15), size * 0.55, turn);
  }
}

function trunk(c, x, y, h, w, bark, lean = 0) {
  const shade = c.createLinearGradient(x - w, 0, x + w, 0);
  shade.addColorStop(0, bark[1]); shade.addColorStop(0.45, bark[0]); shade.addColorStop(1, mix(bark[0], '#10141c', 0.45));
  c.fillStyle = shade;
  c.beginPath();
  c.moveTo(x - w, y);
  c.quadraticCurveTo(x - w * 0.45, y - h * 0.25, x - w * 0.4 + lean, y - h);
  c.lineTo(x + w * 0.4 + lean, y - h);
  c.quadraticCurveTo(x + w * 0.5, y - h * 0.25, x + w * 1.1, y);
  c.closePath(); c.fill();
}

/* Each painter fills a box h pixels tall and `aspect` times as wide. */
const PAINT = {
  broadleaf: { aspect: 1, paint(c, w, h, rng, p) {
    const x = w / 2;
    trunk(c, x, h, h * 0.55, h * 0.035, p.bark, (rng.next() - 0.5) * h * 0.06);
    c.strokeStyle = p.bark[0]; c.lineCap = 'round';
    for (const side of [-1, 1]) {
      c.lineWidth = h * 0.022;
      c.beginPath(); c.moveTo(x, h * 0.66); c.quadraticCurveTo(x + side * h * 0.05, h * 0.55, x + side * h * 0.17, h * 0.46); c.stroke();
    }
    const heads = [[-0.27, 0.45, 0.17], [0.27, 0.43, 0.18], [0.02, 0.5, 0.19], [-0.15, 0.27, 0.2], [0.17, 0.25, 0.19], [0, 0.17, 0.16]];
    for (const [dx, y, r] of heads) {
      const jx = (rng.next() - 0.5) * 0.05, s = 0.9 + rng.next() * 0.2;
      clump(c, rng, x + (dx + jx) * h, y * h, r * h * s * 1.1, r * h * s * 0.88, p.leaf, h * 0.021, 190);
    }
  } },
  spruce: { aspect: 0.52, paint(c, w, h, rng, p) {
    const x = w / 2;
    trunk(c, x, h, h * 0.4, h * 0.022, p.bark);
    const tiers = 11;
    for (let i = tiers - 1; i >= 0; i--) {
      const t = (i + 1) / tiers, y = h * (0.04 + 0.84 * t), half = w * 0.47 * t ** 0.85 * (0.88 + rng.next() * 0.2);
      const drop = h * 0.085;
      for (let j = 0; j < 16 + i * 5; j++) {
        const u = rng.next() * 2 - 1, reach = Math.abs(u);
        const light = 0.62 - 0.36 * u - 0.24 * rng.next();
        c.strokeStyle = p.leaf[Math.max(0, Math.min(p.leaf.length - 1, Math.floor(light * p.leaf.length)))];
        c.lineWidth = Math.max(0.8, h * 0.013);
        c.lineCap = 'round';
        c.beginPath();
        c.moveTo(x + u * half * 0.35, y - drop * (0.9 - reach * 0.4));
        c.quadraticCurveTo(x + u * half * 0.75, y - drop * 0.35, x + u * half, y + drop * (0.25 - reach * 0.15) + rng.next() * drop * 0.25);
        c.stroke();
      }
      if (p.snow) for (let j = 0; j < 4 + i; j++) {
        const u = rng.next() * 1.7 - 0.95;
        c.fillStyle = rgba(p.snow, 0.92);
        dab(c, x + u * half * 0.72, y - drop * (0.62 - Math.abs(u) * 0.45), half * 0.13 + h * 0.008, h * 0.010, u * 0.5);
      }
    }
    c.strokeStyle = p.leaf[1]; c.lineWidth = Math.max(0.8, h * 0.012);
    c.beginPath(); c.moveTo(x, h * 0.07); c.lineTo(x, 1); c.stroke();
  } },
  palm: { aspect: 0.95, paint(c, w, h, rng, p) {
    const x = w * 0.5, lean = (rng.next() - 0.5) * h * 0.16, top = h * 0.3;
    for (let i = 0; i <= 26; i++) {
      const t = i / 26, px = x + lean * t * t, y = h - (h - top) * t;
      c.fillStyle = i % 2 ? p.bark[0] : p.bark[1];
      dab(c, px, y, h * (0.026 - 0.011 * t), h * 0.018);
    }
    const cx = x + lean, cy = top;
    c.lineCap = 'round';
    // Dark fronds hang behind, light ones arch in front. Gaps between them keep each one readable.
    const fronds = [[-0.1, 0], [1.1, 0], [0.28, 0], [0.72, 0], [0.02, 1], [0.98, 1], [0.5, 1], [0.16, 2], [0.84, 2], [0.36, 2], [0.64, 2]];
    for (const [turn, tone] of fronds) {
      const a = -Math.PI * (turn + (rng.next() - 0.5) * 0.05), len = h * (0.37 + rng.next() * 0.06), side = Math.cos(a) < 0 ? -1 : 1;
      const tipX = Math.cos(a) * len, tipY = Math.sin(a) * len * 0.42 + len * 0.3;
      const bendX = Math.cos(a) * len * 0.55, bendY = Math.sin(a) * len * 0.75 - len * 0.16;
      const at = (t) => [cx + 2 * (1 - t) * t * bendX + t * t * tipX, cy + 2 * (1 - t) * t * bendY + t * t * tipY];
      const shade = (n) => p.leaf[Math.min(p.leaf.length - 1, n)];
      for (let j = 1; j <= 24; j++) {
        const t = j / 24, [px, py] = at(t), [qx, qy] = at(t - 0.04), way = Math.atan2(py - qy, px - qx);
        const s = len * 0.2 * Math.sin(Math.PI * Math.min(1, t * 0.82 + 0.16));
        c.lineWidth = Math.max(0.7, h * 0.0085);
        for (const [open, reach, n] of [[-0.55, 0.62, tone + 1], [0.75, 1, tone]]) {
          c.strokeStyle = shade(n + (j % 4 === 0 ? 1 : 0));
          const out = way + side * open;
          c.beginPath(); c.moveTo(px, py);
          c.quadraticCurveTo(px + Math.cos(out) * s * reach * 0.6, py + Math.sin(out) * s * reach * 0.6, px + Math.cos(out) * s * reach, py + Math.sin(out) * s * reach + s * 0.25); c.stroke();
        }
      }
      c.strokeStyle = shade(tone + 1); c.lineWidth = Math.max(0.8, h * 0.008);
      c.beginPath(); c.moveTo(cx, cy); c.quadraticCurveTo(cx + bendX, cy + bendY, cx + tipX, cy + tipY); c.stroke();
    }
    c.fillStyle = '#6b4526';
    for (const [dx, dy] of [[-0.016, 0.014], [0.018, 0.018], [0.002, 0.03]]) dab(c, cx + dx * h, cy + dy * h, h * 0.017, h * 0.018);
  } },
  cactus: { aspect: 0.62, paint(c, w, h, rng, p) {
    const x = w / 2, flip = rng.next() < 0.5 ? -1 : 1, blooms = [];
    // A limb is a curve that turns upward: from the trunk, out, then up.
    const limb = (from, out, top, width) => {
      const path = new Path2D(), bend = Math.min(Math.abs(out) * 0.9, h * 0.09);
      path.moveTo(x, from);
      if (out) path.bezierCurveTo(x + out * 0.75, from + h * 0.012, x + out, from - bend * 0.15, x + out, from - bend * 1.25);
      path.lineTo(x + out, top);
      c.lineCap = c.lineJoin = 'round';
      const layer = (color, k, dx) => { c.save(); c.translate(dx * width, 0); c.strokeStyle = color; c.lineWidth = width * k; c.stroke(path); c.restore(); };
      layer(p.leaf[0], 1, 0); layer(p.leaf[1], 0.8, -0.09); layer(p.leaf[2], 0.42, -0.2);
      for (const dx of [-0.3, -0.06, 0.2]) layer(rgba(p.leaf[0], 0.55), 0.055, dx);
      c.strokeStyle = 'rgba(255, 246, 214, 0.75)'; c.lineWidth = Math.max(0.6, h * 0.003);
      for (let y = top; y < (out ? from - bend : h); y += h * 0.03) for (const dx of [-0.42, -0.18, 0.08, 0.36]) {
        const px = x + out + dx * width, py = y + (rng.next() - 0.5) * h * 0.012;
        c.beginPath(); c.moveTo(px - h * 0.005, py - h * 0.005); c.lineTo(px, py); c.lineTo(px + h * 0.005, py - h * 0.005); c.stroke();
      }
      blooms.push([x + out, top - width * 0.48]);
    };
    const reach = () => h * (0.17 + rng.next() * 0.035);
    limb(h * (0.56 + rng.next() * 0.06), -flip * reach(), h * (0.24 + rng.next() * 0.08), h * 0.072);
    limb(h * (0.68 + rng.next() * 0.05), flip * reach(), h * (0.36 + rng.next() * 0.1), h * 0.066);
    limb(h * 1.05, 0, h * 0.08, h * 0.112);
    for (const [bx, by] of blooms) for (const [dx, dy, color] of [[-0.012, 0.004, '#e8577a'], [0.012, 0.004, '#e8577a'], [0, -0.004, '#ff8fa3']]) { c.fillStyle = color; dab(c, bx + dx * h, by + dy * h, h * 0.011, h * 0.013); }
  } },
  bush: { aspect: 1.7, paint(c, w, h, rng, p) {
    for (const [dx, y, r] of [[-0.42, 0.66, 0.32], [0.42, 0.68, 0.31], [0.02, 0.55, 0.42]]) {
      clump(c, rng, w / 2 + dx * h, y * h, r * h * 1.15, r * h * 0.92, p.leaf, h * 0.046, 130);
    }
    if (p.bloom) for (let i = 0; i < 12; i++) {
      c.fillStyle = p.bloom[i % p.bloom.length];
      dab(c, w * (0.18 + rng.next() * 0.64), h * (0.3 + rng.next() * 0.45), h * 0.035, h * 0.03);
    }
  } },
  shrub: { aspect: 1.5, paint(c, w, h, rng, p) {
    // Dry desert scrub: a fan of twigs with a few leaves left on them.
    c.lineCap = 'round';
    for (let i = 0; i < 46; i++) {
      const a = -Math.PI * (0.1 + 0.8 * rng.next()), len = h * (0.55 + 0.4 * rng.next());
      const tx = w / 2 + Math.cos(a) * len, ty = h + Math.sin(a) * len;
      c.strokeStyle = i % 3 ? p.leaf[i % p.leaf.length] : p.bark[0];
      c.lineWidth = Math.max(0.6, h * 0.02);
      c.beginPath(); c.moveTo(w / 2 + (rng.next() - 0.5) * h * 0.14, h);
      c.quadraticCurveTo(w / 2 + Math.cos(a) * len * 0.4, h + Math.sin(a) * len * 0.7, tx, ty); c.stroke();
      c.fillStyle = p.leaf[Math.min(p.leaf.length - 1, 1 + i % 3)];
      dab(c, tx, ty, h * 0.035, h * 0.022, a);
    }
  } },
  fern: { aspect: 1.8, paint(c, w, h, rng, p) {
    c.lineCap = 'round';
    for (let i = 0; i < 9; i++) {
      const u = (i / 8 * 2 - 1) * 0.95, len = h * (0.95 + 0.1 * rng.next());
      const tip = [w / 2 + u * len * 0.92, h - len * (0.42 + 0.5 * (1 - Math.abs(u)))];
      const bend = [w / 2 + u * len * 0.42, h - len * 1.02];
      const at = (t) => [0, 1].map((k) => 2 * (1 - t) * t * bend[k] + t * t * tip[k] + (1 - t) ** 2 * [w / 2, h][k]);
      const tone = p.leaf[Math.min(p.leaf.length - 1, u < 0.2 ? 2 : 1)];
      for (let j = 2; j < 16; j++) {
        const t = j / 16, [x, y] = at(t), [nx, ny] = at(t + 0.04), a = Math.atan2(ny - y, nx - x);
        const s = h * 0.17 * Math.sin(Math.PI * (0.12 + 0.86 * t)) + 1;
        c.strokeStyle = j % 3 ? tone : p.leaf[p.leaf.length - 1];
        c.lineWidth = Math.max(0.6, h * 0.025);
        for (const side of [-1, 1]) { c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.cos(a + side) * s, y + Math.sin(a + side) * s); c.stroke(); }
      }
    }
  } },
  tuft: { aspect: 1.5, paint(c, w, h, rng, p) {
    c.lineCap = 'round';
    for (let i = 0; i < 17; i++) {
      const u = rng.next() * 2 - 1, len = h * (0.55 + 0.42 * rng.next());
      c.strokeStyle = p.leaf[Math.floor(rng.next() * p.leaf.length)];
      c.lineWidth = Math.max(0.7, h * 0.055);
      c.beginPath(); c.moveTo(w / 2 + u * h * 0.16, h);
      c.quadraticCurveTo(w / 2 + u * h * 0.24, h - len * 0.6, w / 2 + u * h * 0.62, h - len); c.stroke();
    }
    if (p.bloom && rng.next() < 0.7) for (let i = 0; i < 4; i++) {
      const x = w * (0.22 + rng.next() * 0.56), y = h * (0.08 + rng.next() * 0.4);
      c.strokeStyle = p.leaf[1]; c.lineWidth = Math.max(0.6, h * 0.03);
      c.beginPath(); c.moveTo(w / 2, h); c.quadraticCurveTo(x, h * 0.7, x, y); c.stroke();
      c.fillStyle = p.bloom[i % p.bloom.length];
      for (let k = 0; k < 5; k++) dab(c, x + Math.cos(k * 1.26) * h * 0.05, y + Math.sin(k * 1.26) * h * 0.05, h * 0.042, h * 0.036);
      c.fillStyle = '#ffe48a'; dab(c, x, y, h * 0.028, h * 0.028);
    }
  } },
  reed: { aspect: 1, paint(c, w, h, rng, p) {
    c.lineCap = 'round';
    for (let i = 0; i < 13; i++) {
      const u = rng.next() * 2 - 1, len = h * (0.55 + 0.42 * rng.next()), x = w / 2 + u * h * 0.24, tx = x + u * h * 0.13;
      c.strokeStyle = p.leaf[i % p.leaf.length]; c.lineWidth = Math.max(0.6, h * 0.02);
      c.beginPath(); c.moveTo(x, h); c.quadraticCurveTo(x, h - len * 0.6, tx, h - len); c.stroke();
      if (i % 3 === 0) { c.fillStyle = '#7b5534'; dab(c, tx, h - len + h * 0.05, h * 0.02, h * 0.062, u * 0.15); }
    }
  } },
  boulder: { aspect: 1.7, paint(c, w, h, rng, p) {
    const ring = [], n = 9;
    for (let i = 0; i <= n; i++) {
      const a = Math.PI + Math.PI * i / n, r = 0.82 + rng.next() * 0.18;
      ring.push([w / 2 + Math.cos(a) * w * 0.47 * r, h + Math.sin(a) * h * 0.95 * r]);
    }
    // Broad facets, lit from the upper left, around a flatter front.
    const front = ring.map(([x, y]) => [w * 0.47 + (x - w * 0.47) * (0.5 + rng.next() * 0.16), h * 1.02 + (y - h * 1.02) * (0.58 + rng.next() * 0.14)]);
    const tone = (t) => (t < 0.5 ? mix(p.stone[0], p.stone[1], t * 2) : mix(p.stone[1], p.stone[2], Math.min(1, t * 2 - 1)));
    const facet = (t, ...points) => { c.fillStyle = c.strokeStyle = tone(Math.max(0, Math.min(1, t))); c.lineWidth = 1; c.beginPath(); for (const q of points) c.lineTo(...q); c.closePath(); c.fill(); c.stroke(); };
    c.save();
    c.beginPath(); c.moveTo(ring[0][0], h); for (const q of ring) c.lineTo(...q); c.lineTo(ring[n][0], h); c.closePath(); c.clip();
    for (let i = 0; i < n; i++) {
      const at = Math.PI + Math.PI * (i + 0.5) / n, light = 0.5 - 0.27 * Math.cos(at) - 0.36 * Math.sin(at) - 0.04;
      facet(light + (rng.next() - 0.5) * 0.12, ring[i], ring[i + 1], front[i]);
      facet(light - 0.08 + (rng.next() - 0.5) * 0.12, ring[i + 1], front[i + 1], front[i]);
    }
    const foot = [w * (0.32 + rng.next() * 0.1), h], edge = [w * (0.52 + rng.next() * 0.1), h * (0.6 + rng.next() * 0.1)];
    facet(0.7, ...front.slice(0, 4), edge, foot);
    facet(0.6, front[3], front[4], front[5], front[6], edge);
    facet(0.42, edge, ...front.slice(6), [w * 0.6, h]);
    facet(0.52, foot, edge, [w * 0.6, h]);
    for (let i = 0; i < 26; i++) { c.fillStyle = rgba(p.stone[i % 2 ? 0 : 2], 0.3); dab(c, rng.next() * w, h * (0.25 + rng.next() * 0.75), h * 0.012, h * 0.009); }
    if (p.snow) { c.fillStyle = p.snow; dab(c, w * 0.44, h * 0.08, w * 0.36, h * 0.2, -0.08); }
    c.restore();
  } },
  lamp: { aspect: 0.42, paint(c, w, h) {
    const x = w * 0.34, iron = c.createLinearGradient(x - h * 0.02, 0, x + h * 0.02, 0);
    iron.addColorStop(0, '#647487'); iron.addColorStop(0.5, '#334050'); iron.addColorStop(1, '#1d2732');
    c.fillStyle = iron;
    c.fillRect(x - h * 0.011, h * 0.12, h * 0.022, h * 0.88);
    c.fillRect(x - h * 0.024, h * 0.8, h * 0.048, h * 0.2);
    c.fillRect(x - h * 0.034, h * 0.95, h * 0.068, h * 0.05);
    c.strokeStyle = '#334050'; c.lineWidth = h * 0.018; c.lineCap = 'round';
    c.beginPath(); c.moveTo(x, h * 0.14); c.quadraticCurveTo(x, h * 0.03, x + h * 0.14, h * 0.05); c.stroke();
    c.fillStyle = '#26313d'; c.beginPath(); c.moveTo(x + h * 0.09, h * 0.085); c.lineTo(x + h * 0.12, h * 0.045); c.lineTo(x + h * 0.16, h * 0.045); c.lineTo(x + h * 0.19, h * 0.085); c.fill();
    c.fillStyle = '#ffe3a1'; dab(c, x + h * 0.14, h * 0.093, h * 0.04, h * 0.018);
  } },
  hedge: { aspect: 2.6, paint(c, w, h, rng, p) {
    for (let i = 0; i < 6; i++) clump(c, rng, w * (0.13 + i * 0.148), h * 0.55, h * 0.36, h * 0.43, p.leaf, h * 0.055, 46);
    c.fillStyle = '#5a5f68'; c.fillRect(w * 0.02, h * 0.82, w * 0.96, h * 0.18);
    c.fillStyle = '#8a909a'; c.fillRect(w * 0.02, h * 0.8, w * 0.96, h * 0.05);
  } },
};

const sprites = new Map();
/* A sprite `height` device pixels tall. Heights are rounded so that plants of
   nearly the same size share one painting. */
export function plant(kind, height, variant, palette, night) {
  const h = Math.max(4, Math.round(height / 4) * 4), { aspect, paint } = PAINT[kind];
  const id = `${kind}:${h}:${variant}:${palette.leaf.join()}:${night}`;
  let canvas = sprites.get(id);
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.width = Math.ceil(h * aspect); canvas.height = h;
    const c = canvas.getContext('2d');
    paint(c, canvas.width, h, createRng(`${kind}${variant}`), palette);
    if (night && kind !== 'lamp') {
      c.globalCompositeOperation = 'source-atop';
      c.fillStyle = night; c.fillRect(0, 0, canvas.width, h);
    }
    // One river's worth of plants; a resize starts a fresh set.
    if (sprites.size > 160) sprites.clear();
    sprites.set(id, canvas);
  }
  return canvas;
}
