/* What a hazard looks like: falling boulders, snow lying on the bridge, wind-driven rain and
   leaves, and a sky that darkens with a storm. */
const R = Array.from({ length: 256 }, (_, i) => { const x = Math.sin(i * 91.7 + 47.3) * 24634.6345; return x - Math.floor(x); });

/* Snow on top of every member level enough to hold it. The bridge's lines are
   already in screen space. */
export function drawSnowLoad(ctx, view, lines, load, widthOf) {
  const s = view.scale, deep = s * (0.12 + load / 2200);
  ctx.lineCap = 'round';
  for (const [color, lift, width] of [['rgba(120, 160, 190, 0.75)', 0.30, 1], ['#fbfdff', 0.55, 0.8]]) {
    ctx.strokeStyle = color; ctx.lineWidth = deep * width;
    ctx.beginPath();
    for (const l of lines) {
      const dx = l.bx - l.ax, dy = l.by - l.ay, d = Math.hypot(dx, dy);
      if (l.mat === 'cable' || l.mat === 'road' || l.piece || Math.abs(dx) < d * 0.6) continue;
      const up = widthOf(view, l.mat) / 2 + deep * (lift - 0.35), t = Math.min(0.2, s * 0.25 / d);
      ctx.moveTo(l.ax + dx * t, l.ay + dy * t - up); ctx.lineTo(l.bx - dx * t, l.by - dy * t - up);
    }
    ctx.stroke();
  }
}

/* Darkens the painted sky once, so a storm costs nothing more per frame. */
export function drawStormVeil(ctx, width, height) {
  const veil = ctx.createLinearGradient(0, 0, 0, height);
  veil.addColorStop(0, 'rgba(38, 48, 64, 0.82)'); veil.addColorStop(0.55, 'rgba(52, 66, 84, 0.5)'); veil.addColorStop(1, 'rgba(38, 54, 74, 0.26)');
  ctx.fillStyle = veil; ctx.fillRect(0, 0, width, height);
}

/* A fork of lightning in front of the painted sky. `bolt` has an age in
   seconds and a seed; it fades once instead of flickering. */
export const BOLT_LIFE = 0.7;
export function drawLightning(ctx, view, bolt) {
  const left = Math.max(0, 1 - bolt.age / BOLT_LIFE) ** 1.6, end = view.sy(0) * 0.6;
  const r = (i) => R[(bolt.seed * 31 + i * 7) % 256], x0 = view.width * (0.12 + 0.76 * r(0));
  ctx.save();
  ctx.globalAlpha = left;
  const glow = ctx.createRadialGradient(x0, 0, 0, x0, 0, view.width * 0.6);
  glow.addColorStop(0, 'rgba(206, 222, 255, 0.55)'); glow.addColorStop(1, 'rgba(206, 222, 255, 0)');
  ctx.fillStyle = glow; ctx.fillRect(0, 0, view.width, end * 1.4);
  const path = new Path2D();
  const fork = (x, y, reach, k, depth) => {
    path.moveTo(x, y);
    for (let i = 1; i <= 7; i++) {
      x += (r(k + i) - 0.5) * end * 0.17 + (depth ? (depth === 1 ? 1 : -1) * end * 0.035 : 0); y += reach / 7;
      path.lineTo(x, y);
      if (!depth && (i === 3 || i === 5)) { fork(x, y, reach * 0.36, k + 10 * i, i === 3 ? 1 : 2); path.moveTo(x, y); }
    }
  };
  fork(x0, -4, end, 1, 0);
  ctx.lineJoin = 'round';
  for (const [color, width] of [['rgba(150, 180, 255, 0.28)', 11], ['rgba(200, 216, 255, 0.6)', 4.5], ['#ffffff', 1.8]]) { ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke(path); }
  ctx.restore();
}

/* Streaks across the window. `gust` runs from 0 to about 1. */
export function drawStorm(ctx, width, height, theme, gust, time) {
  const slant = 0.5 + 1.1 * gust, count = Math.round(width * height / 9000);
  ctx.lineCap = 'round'; ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(226, 240, 246, 0.34)';
  ctx.beginPath();
  for (let i = 0; i < count; i++) {
    const speed = 620 + 380 * R[i % 256], len = 12 + 15 * R[(i * 7) % 256];
    const y = (R[(i * 3) % 256] * (height + 60) + i * 37 + time * speed) % (height + 60) - 30;
    const x = ((R[(i * 5) % 256] * width + i * 53 + y * slant) % (width + 40)) - 20;
    ctx.moveTo(x, y); ctx.lineTo(x - len * slant * 0.7, y - len);
  }
  ctx.stroke();
  // Torn leaves and long pale lines show which way the gust pushes.
  for (let i = 0; i < 12; i++) {
    const speed = 210 + 260 * R[i + 20], x = (R[i + 40] * width + time * speed) % (width + 80) - 40;
    const y = height * (0.12 + 0.62 * R[i + 60]) + Math.sin(time * 3 + i * 2) * 16;
    ctx.save(); ctx.translate(x, y); ctx.rotate(time * (3 + 4 * R[i]) + i);
    ctx.fillStyle = theme.flora.leaf[i % theme.flora.leaf.length]; ctx.globalAlpha = 0.85;
    ctx.beginPath(); ctx.ellipse(0, 0, 5.5, 2.2, 0, 0, 7); ctx.fill(); ctx.restore();
  }
  ctx.lineWidth = 1.2;
  for (let i = 0; i < 5; i++) {
    const k = (time * 0.55 + R[i + 80]) % 1, x = k * (width + 300) - 150, y = height * (0.18 + 0.5 * R[i + 90]);
    const fade = ctx.createLinearGradient(x - 130, 0, x + 70, 0);
    fade.addColorStop(0, 'rgba(255, 255, 255, 0)'); fade.addColorStop(0.7, 'rgba(255, 255, 255, 0.55)'); fade.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.strokeStyle = fade; ctx.globalAlpha = gust * Math.sin(k * Math.PI);
    ctx.beginPath(); ctx.moveTo(x - 130, y); ctx.bezierCurveTo(x - 60, y - 12, x + 10, y + 12, x + 70, y); ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

/* Large flakes near the viewer, small ones far off. */
export function drawSnowfall(ctx, width, height, load, time) {
  const count = Math.round(width * height / 5200 * (0.5 + load / 220));
  ctx.fillStyle = '#ffffff';
  for (const [layer, size, alpha] of [[0, 1.1, 0.6], [1, 1.8, 0.75], [2, 2.7, 0.85]]) {
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    for (let i = layer; i < count; i += 3) {
      const speed = 26 + 24 * layer + 14 * R[i % 256];
      const y = (R[(i * 3) % 256] * height + i * 29 + time * speed) % (height + 12) - 6;
      const x = (R[(i * 5) % 256] * width + i * 61 + time * 9 * layer + Math.sin(time * 0.9 + i) * (6 + 5 * layer)) % width;
      ctx.moveTo(x + size, y); ctx.arc(x, y, size, 0, 7);
    }
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

/* A boulder seen from the front, `r` pixels in radius. */
const FACETS = [[-0.98, -0.12], [-0.72, -0.74], [-0.1, -1], [0.62, -0.82], [1, -0.2], [0.86, 0.5], [0.3, 0.96], [-0.44, 0.92], [-0.9, 0.42]];
function drawBoulder(ctx, x, y, r, angle = 0) {
  const face = (color, ...points) => { ctx.fillStyle = color; ctx.beginPath(); points.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py))); ctx.closePath(); ctx.fill(); };
  ctx.save();
  ctx.translate(x, y); ctx.rotate(angle); ctx.scale(r, r);
  face('#7d756c', ...FACETS);
  ctx.lineWidth = 0.14; ctx.lineJoin = 'round'; ctx.strokeStyle = '#2b2623'; ctx.stroke();
  face('#a79d90', FACETS[0], FACETS[1], FACETS[2], [-0.05, -0.35], [-0.5, 0.1]);
  face('#918779', FACETS[2], FACETS[3], [0.42, -0.2], [-0.05, -0.35]);
  face('#5f5852', FACETS[5], FACETS[6], FACETS[7], [-0.1, 0.42], [0.5, 0.2]);
  ctx.restore();
}

/* Streaks behind it grow with its speed. */
export function drawFallingRock(ctx, x, y, r, vy, angle) {
  const length = Math.max(0, -vy) * r * 0.55;
  if (length > r) {
    ctx.save(); ctx.lineCap = 'round'; ctx.lineWidth = r * 0.16;
    for (const [side, share] of [[-0.75, 0.6], [-0.25, 1], [0.3, 0.8], [0.8, 0.5]]) {
      const from = y - r * 0.7, to = from - length * share, fade = ctx.createLinearGradient(0, from, 0, to);
      fade.addColorStop(0, 'rgba(255, 246, 226, 0.6)'); fade.addColorStop(1, 'rgba(255, 246, 226, 0)');
      ctx.strokeStyle = fade; ctx.beginPath(); ctx.moveTo(x + side * r, from); ctx.lineTo(x + side * r, to); ctx.stroke();
    }
    ctx.restore();
  }
  drawBoulder(ctx, x, y, r, angle);
}

/* Where boulders will come down, while the bridge is being built. */
export function drawRockMarks(ctx, view, { hazard, deck, bounds }, cell, time) {
  const top = Math.max(view.sy(bounds.maxY * cell + 0.8), view.height * 0.2), r = Math.max(9, view.scale * 0.55);
  ctx.save();
  for (const gx of hazard.at) {
    const x = view.sx(gx * cell), end = view.sy(deck) - 8;
    ctx.setLineDash([3, 8]); ctx.lineDashOffset = -time * 14; ctx.lineCap = 'round';
    for (const [color, width] of [['rgba(20, 30, 36, 0.5)', 5], ['#ffd469', 2.6]]) { ctx.strokeStyle = color; ctx.lineWidth = width; ctx.beginPath(); ctx.moveTo(x, top + r); ctx.lineTo(x, end); ctx.stroke(); }
    ctx.setLineDash([]);
    drawBoulder(ctx, x, top, r, gx);
  }
  ctx.restore();
}
