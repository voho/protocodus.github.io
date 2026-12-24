/* What a hazard looks like: snow lying on the bridge, wind-driven rain and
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

/* Streaks across the window. `gust` runs from 0 to about 1. */
export function drawStorm(ctx, width, height, theme, gust, time) {
  const veil = ctx.createLinearGradient(0, 0, 0, height * 0.7);
  veil.addColorStop(0, `rgba(38, 54, 74, ${0.5 + 0.12 * gust})`); veil.addColorStop(1, 'rgba(38, 54, 74, 0.08)');
  ctx.fillStyle = veil; ctx.fillRect(0, 0, width, height);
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
