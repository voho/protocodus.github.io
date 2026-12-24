/* Everything short-lived: smoke, dust, splinters, sparks and spray. */
import { BODIES } from './physics.js';
import { FITTINGS, bodyPoint } from './vehicles.js';

const LIMIT = 420;
const rand = (lo, hi) => lo + Math.random() * (hi - lo);

const PUFFS = { steam: '#f4f3ee', smoke: '#6d6c70', dust: '#c9b595', snow: '#ffffff', mist: '#e2f2f2' };
const puffs = new Map();
export function puff(kind) {
  if (puffs.has(kind)) return puffs.get(kind);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = kind === 'steam' ? 128 : 64;
  const c = canvas.getContext('2d'), rgb = [1, 3, 5].map((i) => parseInt(PUFFS[kind].slice(i, i + 2), 16)).join();
  if (kind === 'steam') {
    // Billows with a shaded underside. The feathered rims let puffs join up.
    const lobes = [[44, 74, 30], [86, 72, 28], [64, 84, 28], [40, 52, 24], [88, 50, 23], [64, 42, 30], [64, 62, 32]];
    for (const [color, dx, dy, k] of [['176, 184, 194', 0, 4, 1.08], ['224, 227, 230', -1, 0, 0.98], ['255, 254, 250', -5, -7, 0.7]]) for (const [x, y, r] of lobes) {
      const g = c.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r * k);
      g.addColorStop(0, `rgba(${color}, 0.85)`); g.addColorStop(0.62, `rgba(${color}, 0.6)`); g.addColorStop(1, `rgba(${color}, 0)`);
      c.fillStyle = g; c.fillRect(0, 0, 128, 128);
    }
    puffs.set(kind, canvas);
    return canvas;
  }
  // A few overlapping lobes read as a cloud rather than a ball.
  for (const [x, y, r] of [[26, 34, 22], [40, 30, 20], [32, 24, 18], [36, 40, 18], [22, 26, 14]]) {
    const g = c.createRadialGradient(x - r * 0.2, y - r * 0.25, 0, x, y, r);
    g.addColorStop(0, `rgba(${rgb}, 0.5)`); g.addColorStop(0.55, `rgba(${rgb}, 0.26)`); g.addColorStop(1, `rgba(${rgb}, 0)`);
    c.fillStyle = g; c.fillRect(0, 0, 64, 64);
  }
  puffs.set(kind, canvas);
  return canvas;
}

const SHARDS = { wood: ['#c98b4f', '#8a5a33', '#e5b67c'], steel: ['#9fb2b5', '#5d747a'], cable: ['#8c9992'], road: ['#5a5f60', '#8f897a', '#3f4445'], stone: ['#c5b99f', '#8c8170'] };

export function createEffects() {
  const list = [];
  const add = (p) => { if (list.length < LIMIT) list.push({ age: 0, spin: 0, angle: 0, grow: 0, gravity: 0, drag: 0, ...p }); };
  const cloud = (kind, x, y, n, spread, size, life, alpha = 0.6) => {
    for (let i = 0; i < n; i++) add({
      type: 'puff', kind, x: x + rand(-spread, spread) * 0.4, y: y + rand(-0.1, 0.2), vx: rand(-spread, spread), vy: rand(0.1, 0.9),
      size: size * rand(0.6, 1.2), grow: size * 1.1, life: life * rand(0.7, 1.2), drag: 1.8, alpha, angle: rand(0, 6), spin: rand(-0.6, 0.6),
    });
  };
  let chuff = 0;

  return {
    list,
    clear() { list.length = 0; chuff = 0; },
    /* A member giving way at a point. */
    snap(x, y, mat, angle) {
      const colors = SHARDS[mat];
      for (let i = 0; i < (mat === 'cable' ? 5 : 15); i++) add({
        type: 'shard', x: x + Math.cos(angle) * rand(-0.5, 0.5), y: y + Math.sin(angle) * rand(-0.5, 0.5), vx: rand(-4, 4), vy: rand(-0.5, 5),
        size: rand(0.1, mat === 'wood' ? 0.42 : 0.24), thin: mat === 'wood' ? 0.22 : 0.6, color: colors[i % colors.length],
        life: rand(0.9, 1.9), gravity: 9.81, angle: rand(0, 6), spin: rand(-14, 14),
      });
      if (mat === 'steel' || mat === 'cable') for (let i = 0; i < 16; i++) add({
        type: 'spark', x, y, vx: rand(-7, 7), vy: rand(-1, 7), size: 0.035, color: i % 2 ? '#ffe9a8' : '#ffb347', life: rand(0.25, 0.75), gravity: 9.81,
      });
      else cloud('dust', x, y, mat === 'stone' ? 9 : 5, 1.2, 0.35, 1.1);
    },
    splash(x, y, speed) {
      const lift = Math.min(6.4, 2.3 + speed * 0.5);
      for (let i = 0; i < 44; i++) {
        const side = i % 2 ? 1 : -1, vy = lift * rand(0.35, 1.2);
        add({ type: 'drop', x: x + side * rand(0, 0.5), y, vx: side * rand(0.25, 0.95) * lift, vy, life: 2 * vy / 9.81, gravity: 9.81, size: rand(0.021, 0.06), color: i % 3 ? '#e2f4efc8' : '#a8d9decc' });
      }
      cloud('mist', x, y + 0.2, 9, 1.8, 0.7, 1.3, 0.5);
    },
    /* A piece of the bridge dropping into the river. */
    dip(x, y, speed) {
      for (let i = 0; i < 9; i++) {
        const vy = Math.min(5, 1.4 + speed * 0.35) * rand(0.5, 1.1);
        add({ type: 'drop', x: x + rand(-0.15, 0.15), y, vx: rand(-1.3, 1.3), vy, life: 2 * vy / 9.81, gravity: 9.81, size: rand(0.02, 0.045), color: i % 3 ? '#e2f4efc8' : '#a8d9decc' });
      }
      cloud('mist', x, y + 0.1, 2, 0.7, 0.3, 0.8, 0.4);
    },
    /* Air leaving a sunken vehicle. A bubble ends at the surface. */
    bubble(x, y, surface) {
      const vy = rand(0.7, 1.5);
      add({ type: 'bubble', x: x + rand(-0.2, 0.2), y, vx: rand(-0.12, 0.12), vy, size: rand(0.04, 0.13), life: Math.min(4, (surface - y) / vy) });
    },
    /* A boulder bursting where it landed. */
    rock(x, y) {
      for (let i = 0; i < 18; i++) add({
        type: 'shard', x: x + rand(-0.4, 0.4), y: y + rand(-0.2, 0.4), vx: rand(-4.5, 4.5), vy: rand(0.5, 5), size: rand(0.12, 0.38), thin: rand(0.6, 0.95),
        color: ['#7d756c', '#a79d90', '#5f5852'][i % 3], life: rand(1.2, 2), gravity: 9.81, angle: rand(0, 6), spin: rand(-9, 9),
      });
      cloud('dust', x, y, 9, 2, 0.5, 1.3);
    },
    thud(x, y, strength) { cloud('dust', x, y, 4 + Math.round(strength * 6), 1.6, 0.42, 1.3); },
    grit(x, y, kind = 'dust') {
      add({ type: 'shard', x, y, vx: rand(-0.2, 0.2), vy: 0, size: rand(0.03, 0.07), thin: 0.8, color: kind === 'snow' ? '#ffffff' : '#a58f6e', life: rand(0.5, 0.9), gravity: 9.81, spin: 5 });
      if (Math.random() < 0.3) cloud(kind, x, y - 0.1, 1, 0.2, 0.16, 0.8, 0.4);
    },
    /* Exhaust and tyre dust from a moving vehicle. */
    drive(car, speed, dt) {
      chuff += dt * speed * (car.id === 'train' ? 0.55 : 1.1);
      const beat = chuff >= 1;
      if (beat) chuff %= 1;
      BODIES[car.id].forEach(([, , kind], i) => {
        const { exhaust } = FITTINGS[kind];
        if (!exhaust || !beat) return;
        const [x, y] = bodyPoint(car, i, exhaust);
        if (kind === 'loco') for (let n = 0; n < 5; n++) add({
          type: 'puff', kind: n % 4 === 3 ? 'smoke' : 'steam', x: x + rand(-0.08, 0.08), y: y + n * 0.1, vx: speed * 0.55 + rand(-0.4, 0.4), vy: rand(2.2, 3.4),
          size: rand(0.26, 0.4), grow: 0.75, life: rand(1.7, 2.9), drag: 1.1, alpha: 0.8, angle: rand(-0.5, 0.5), spin: rand(-0.2, 0.2),
        });
        else add({
          type: 'puff', kind: 'smoke', x, y, vx: kind === 'car' || kind === 'bus' ? -0.7 : speed * 0.35, vy: kind === 'car' || kind === 'bus' ? 0.3 : 1.5,
          size: kind === 'car' ? 0.09 : 0.15, grow: 0.42, life: rand(0.7, 1.2), drag: 1.2, alpha: kind === 'car' ? 0.32 : 0.45, angle: rand(0, 6), spin: 0.4,
        });
      });
    },
    step(dt, wind = 0) {
      for (const p of list) {
        p.age += dt;
        const drag = Math.exp(-p.drag * dt);
        p.vx = p.vx * drag + (p.type === 'puff' ? wind * dt * 1.6 : 0); p.vy = p.vy * drag - p.gravity * dt;
        p.x += p.vx * dt; p.y += p.vy * dt; p.angle += p.spin * dt; p.size += p.grow * dt * Math.exp(-p.age);
      }
      let kept = 0;
      for (const p of list) if (p.age < p.life) list[kept++] = p;
      list.length = kept;
    },
  };
}

/* Puffs drift behind the near side of the bridge; the rest fly in front. */
export function drawEffects(ctx, view, list, behind) {
  for (const p of list) {
    if ((p.type === 'puff') !== behind) continue;
    const left = 1 - p.age / p.life, x = view.sx(p.x), y = view.sy(p.y);
    if (p.type === 'puff') {
      const r = p.size * view.scale;
      ctx.globalAlpha = p.alpha * Math.min(1, p.age * 9) * left;
      ctx.save(); ctx.translate(x, y); ctx.rotate(p.angle); ctx.drawImage(puff(p.kind), -r, -r, 2 * r, 2 * r); ctx.restore();
      continue;
    }
    if (p.type === 'bubble') {
      const r = Math.max(1.2, p.size * view.scale), wobble = Math.sin(p.age * 7 + p.x * 9) * r * 0.5;
      ctx.globalAlpha = 0.75;
      ctx.strokeStyle = '#eafaf8'; ctx.lineWidth = Math.max(0.8, r * 0.25);
      ctx.beginPath(); ctx.arc(x + wobble, y, r, 0, 7); ctx.stroke();
      continue;
    }
    ctx.globalAlpha = Math.min(1, left * 3);
    ctx.fillStyle = p.color;
    if (p.type === 'shard') {
      const l = Math.max(1.6, p.size * view.scale), w = Math.max(1, l * p.thin);
      ctx.save(); ctx.translate(x, y); ctx.rotate(p.angle); ctx.fillRect(-l / 2, -w / 2, l, w); ctx.restore();
    } else {
      const r = Math.max(0.65, p.size * view.scale), stretch = p.type === 'spark' ? 5 : 1 + Math.min(1.9, Math.hypot(p.vx, p.vy) * 0.24);
      ctx.beginPath(); ctx.ellipse(x, y, r * stretch, r, Math.atan2(-p.vy, p.vx), 0, 7); ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
}
