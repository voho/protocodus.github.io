// Everything the garrison's tradesmen put on the field besides themselves:
// wards, fire pots, the damage they do to the engines, and the battle cries.
import { CLOTH } from './balloon.js';
import { WARD_RADIUS } from './garrison.js';
import { drawFigure, drawOrcBoot, drawOrcPart, orcUnit, paintBalloon, paintBasket, paintBoulder, paintFirePot } from './orc-art.js';

import { sprite } from './sprites.js';

const TAU = Math.PI * 2;
const LAST_FEW = 3;
const clamp = (n, low, high) => Math.max(low, Math.min(high, n));

function bakeWard() {
  const size = 384, canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const c = canvas.getContext('2d'), r = size / 2 - 4;
  c.translate(size / 2, size / 2);
  const shell = c.createRadialGradient(-r * 0.2, -r * 0.3, r * 0.2, 0, 0, r);
  for (const [at, color] of [[0, 'rgba(178,122,255,.05)'], [0.6, 'rgba(160,104,255,.13)'], [0.88, 'rgba(176,128,255,.36)'], [0.97, 'rgba(232,208,255,.85)'], [1, 'rgba(200,150,255,0)']])
    shell.addColorStop(at, color);
  c.fillStyle = shell;
  c.beginPath(); c.arc(0, 0, r, 0, TAU); c.fill();
  // Rune cells bulge toward the middle, as if drawn on the near face of a dome.
  c.save();
  c.beginPath(); c.arc(0, 0, r * 0.97, 0, TAU); c.clip();
  c.strokeStyle = 'rgba(222,192,255,.30)';
  c.lineWidth = 1.6;
  const cell = 0.23;
  const dome = (x, y) => { const d = Math.min(1, Math.hypot(x, y)), k = d ? Math.sin(d * Math.PI / 2) / d : 1; return [x * k * r, y * k * r]; };
  for (let row = -5; row <= 5; row++) for (let col = -4; col <= 4; col++) {
    const cx = (col + (row & 1) / 2) * cell * 1.05, cy = row * cell * 0.9;
    if (Math.hypot(cx, cy) > 1.05) continue;
    c.beginPath();
    for (let i = 0; i <= 6; i++) {
      const a = (i + 0.5) * TAU / 6;
      const [x, y] = dome(cx + Math.cos(a) * cell * 0.56, cy + Math.sin(a) * cell * 0.56);
      if (i) c.lineTo(x, y); else c.moveTo(x, y);
    }
    c.stroke();
  }
  c.restore();
  const shine = c.createLinearGradient(-r * 0.7, -r * 0.8, 0, 0);
  shine.addColorStop(0, 'rgba(255,250,255,.42)'); shine.addColorStop(1, 'rgba(255,250,255,0)');
  c.strokeStyle = shine;
  c.lineWidth = 9;
  c.beginPath(); c.arc(0, 0, r * 0.86, Math.PI * 1.05, Math.PI * 1.45); c.stroke();
  return canvas;
}

export function createFoes() {
  const dome = bakeWard();
  const pot = document.createElement('canvas');
  pot.width = pot.height = 96;
  paintFirePot(pot.getContext('2d'), 48, 56, 26);
  const boulder = document.createElement('canvas');
  boulder.width = boulder.height = 96;
  paintBoulder(boulder.getContext('2d'), 48, 48, 40);
  const cloth = document.createElement('canvas'), basket = document.createElement('canvas');
  cloth.width = basket.width = 240;
  cloth.height = 280;
  basket.height = 120;
  paintBalloon(cloth.getContext('2d'));
  paintBasket(basket.getContext('2d'));
  const cries = [];

  function drawWards(ctx, sim, time, reduced) {
    for (const guard of sim.guards) {
      const { ward } = guard;
      if (!ward?.up) continue;
      const rise = clamp((sim.time - ward.raisedAt) / 0.5, 0, 1), age = sim.time - ward.hitAt;
      const r = WARD_RADIUS * (1.02 - (1 - rise) ** 3 * 0.9) * (reduced ? 1 : 1 + 0.008 * Math.sin(time * 2.3 + guard.id));
      ctx.save();
      ctx.translate(guard.x, guard.y);
      ctx.globalAlpha = rise * (0.42 + 0.17 * ward.strength + (age < 0.4 ? 0.4 * (1 - age / 0.4) : 0));
      ctx.drawImage(dome, -r, -r, r * 2, r * 2);
      if (age < 0.5) {
        ctx.globalAlpha = 1 - age / 0.5;
        ctx.strokeStyle = '#f7e9ff';
        ctx.lineWidth = 3.4 * (1 - age / 0.5);
        const spread = 0.25 + age * 2.4;
        ctx.beginPath(); ctx.arc(0, 0, WARD_RADIUS, ward.hitAngle - spread, ward.hitAngle + spread); ctx.stroke();
      }
      // One pip for every stone the ward can still burn.
      ctx.globalAlpha = 0.95;
      for (let i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.arc((i - 1) * 8, -WARD_RADIUS - 7, 2.5, 0, TAU);
        ctx.fillStyle = i < ward.strength ? '#e3c5ff' : '#4a3d5e';
        ctx.fill();
        ctx.lineWidth = 0.9;
        ctx.strokeStyle = '#2a1c40';
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  function drawPots(ctx, sim) {
    for (const p of sim.firePots) {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate((sim.time - p.born) * 6 * p.spin);
      if (p.boulder) ctx.drawImage(boulder, -17, -17, 34, 34);
      else ctx.drawImage(pot, -15, -17, 30, 30);
      ctx.restore();
    }
  }

  // Four painted pixels to a unit, like the figures that stand near it.
  function drawBalloon(ctx, sim, time, reduced, screenScale) {
    const { balloon } = sim;
    if (!balloon) return;
    const age = balloon.poppedAt === undefined ? -1 : sim.time - balloon.poppedAt;
    if (age > 1.7) return;
    ctx.save();
    if (age >= 0) {
      // The empty cloth folds up and flutters down after its cargo.
      ctx.globalAlpha = Math.min(1, (1.7 - age) / 0.5);
      ctx.translate(balloon.x + balloon.vx * age + Math.sin(age * 7) * 9, balloon.y - CLOTH.rise + 46 * age * age);
      ctx.rotate(Math.sin(age * 5) * 0.5 * Math.min(1, age * 2));
      ctx.scale(1 - 0.35 * Math.min(1, age * 2), 1 - 0.72 * Math.min(1, age * 2.4));
      ctx.drawImage(cloth, -30, -35, 60, 70);
      ctx.restore();
      return;
    }
    ctx.translate(balloon.x, balloon.y);
    ctx.rotate(reduced ? 0 : Math.sin(sim.time * 1.3) * 0.035 + balloon.vx * 0.0016);
    ctx.strokeStyle = '#3b2a1c';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    for (const x of [-1, 1]) {
      ctx.moveTo(x * 14, -CLOTH.rise + 28); ctx.lineTo(x * 10, -9);
      ctx.moveTo(x * 5, -CLOTH.rise + 32); ctx.lineTo(x * 5, -9);
      ctx.moveTo(x * 9, 0); ctx.lineTo(x * 13, 4);
    }
    ctx.stroke();
    const glow = 9 + (reduced ? 0 : 1.6 * Math.sin(time * 23));
    drawOrcPart(ctx, 0, orcUnit(27, screenScale), screenScale);
    ctx.drawImage(basket, -30, -14, 60, 30);
    for (const x of [-1, 1]) sprite(ctx, 'keg', x * 13 - 12.7, -4, 25.4, 38);
    ctx.drawImage(cloth, -30, -CLOTH.rise - 35, 60, 70);
    ctx.globalCompositeOperation = 'screen';
    const fire = ctx.createRadialGradient(0, -CLOTH.rise + 27, 0, 0, -CLOTH.rise + 27, glow * 2.2);
    fire.addColorStop(0, '#ffd27acc'); fire.addColorStop(0.4, '#ff8a3066'); fire.addColorStop(1, '#ff5a0000');
    ctx.fillStyle = fire;
    ctx.fillRect(-24, -CLOTH.rise + 3, 48, 48);
    ctx.restore();
  }

  function drawOgre(ctx, sim, time, reduced, screenScale) {
    const { ogre } = sim;
    if (!ogre || ogre.health <= 0) return;
    const unit = orcUnit(63, screenScale), frozen = ogre.frozenUntil > sim.time;
    const step = reduced ? 0 : Math.sin(ogre.stride * 4.4), breath = reduced || frozen ? 0 : Math.sin(time * 1.9) * 0.012;
    const jolt = clamp(1 - (sim.time - ogre.hitAt) / 0.22, 0, 1);
    const pose = ogre.windupAt !== undefined ? 'ogre-windup' : sim.time - ogre.threwAt < 0.5 ? 'ogre-throw' : 'ogre';
    ctx.save();
    ctx.translate(ogre.x - ogre.dir * jolt * 4, ogre.y + 2.5);
    ctx.fillStyle = '#0d0f1455';
    ctx.beginPath(); ctx.ellipse(0, -1, 27, 4.4, 0, 0, TAU); ctx.fill();
    ctx.scale(ogre.dir * 1.12, 1);
    for (const i of [0, 1]) {
      const swing = i ? step : -step;
      ctx.save();
      ctx.translate(swing * 5, -Math.max(0, swing) * 4);
      ctx.rotate(-swing * 0.2);
      drawOrcBoot(ctx, i, unit, screenScale);
      ctx.restore();
    }
    ctx.translate(0, -Math.abs(step) * 2);
    ctx.rotate(step * 0.03);
    ctx.scale(1, 1 + breath);
    drawFigure(ctx, pose, unit, screenScale);
    ctx.restore();
    if (frozen) {
      ctx.save();
      ctx.translate(ogre.x, ogre.y - 34);
      ctx.scale(2.1, 1.75);
      drawFrost(ctx, { ...ogre, kind: 'orc' }, sim.time);
      ctx.restore();
    }
  }

  function drawOgreHealth(ctx, { ogre }, pixel) {
    if (!ogre || ogre.health <= 0) return;
    const w = 7 * Math.min(1.7, Math.max(1, pixel)), gap = w + 1.6, h = w * 0.72;
    ctx.save();
    ctx.translate(ogre.x, ogre.y - 100);
    for (let i = 0; i < ogre.full; i++) {
      const left = (i - ogre.full / 2) * gap;
      ctx.fillStyle = '#17150fd9';
      ctx.fillRect(left - 1, -1, w + 2, h + 2);
      ctx.fillStyle = i < ogre.health ? '#d8553d' : '#4a3a36';
      ctx.fillRect(left, 0, w, h);
      if (i < ogre.health) { ctx.fillStyle = '#ffffff50'; ctx.fillRect(left, 0, w, h * 0.35); }
    }
    ctx.restore();
  }

  function drawSappers(ctx, sim, time, reduced, screenScale) {
    const unit = orcUnit(30, screenScale);
    for (const s of sim.sappers) {
      const frozen = s.frozenUntil > sim.time, stride = reduced || frozen ? 0 : Math.sin((sim.time - s.born) * 15);
      ctx.save();
      ctx.translate(s.x, s.y + 1.5);
      ctx.scale(s.dir, 1);
      for (const i of [0, 1]) {
        const swing = i ? stride : -stride;
        ctx.save();
        ctx.translate(swing * 5, -Math.max(0, swing) * 4);
        ctx.rotate(-swing * 0.35);
        drawOrcBoot(ctx, i, unit, screenScale);
        ctx.restore();
      }
      ctx.translate(0, -Math.abs(stride) * 2.6);
      ctx.rotate(0.09 + stride * 0.045);
      drawFigure(ctx, 'sapper', unit, screenScale);
      if (!frozen) {
        // The fuse end sits at (74, -316) on the painted figure.
        const x = 74 * unit, y = -316 * unit;
        const flare = (reduced ? 5 : 4.4 + 1.6 * Math.sin(time * 41)) * 1.5;
        const glow = ctx.createRadialGradient(x, y, 0, x, y, flare);
        glow.addColorStop(0, '#fffbe2'); glow.addColorStop(0.35, '#ffc23dd0'); glow.addColorStop(1, '#ff6a0000');
        ctx.fillStyle = glow;
        ctx.fillRect(x - flare, y - flare, flare * 2, flare * 2);
      }
      ctx.restore();
      if (frozen) {
        ctx.save();
        ctx.translate(s.x, s.y - 17);
        drawFrost(ctx, { ...s, kind: 'orc' }, sim.time);
        ctx.restore();
      }
    }
  }

  // A lit fuse of a warning: who is about to throw, and at which engine.
  function drawWarnings(ctx, sim, pixel) {
    for (const s of sim.sappers) {
      // The nearer he gets, the faster the mark over his head beats.
      const way = (s.x - s.start) / (s.goal - s.start);
      ctx.save();
      ctx.globalAlpha = 0.65 + 0.35 * Math.cos((sim.time - s.born) * (6 + way * 16));
      ctx.font = `900 ${Math.max(17, 19 * pixel)}px Cinzel, serif`;
      ctx.textAlign = 'center';
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = '#2b120b';
      ctx.fillStyle = way > 0.6 ? '#ff6a3c' : '#ffb24a';
      ctx.strokeText('!', s.x, s.y - 52);
      ctx.fillText('!', s.x, s.y - 52);
      ctx.restore();
    }
    for (const guard of sim.ogre ? [...sim.guards, sim.ogre] : sim.guards) {
      if (guard.windupAt === undefined) continue;
      const head = guard === sim.ogre ? 112 : 33;
      const age = sim.time - guard.windupAt, beat = 0.6 + 0.4 * Math.cos(age * 17);
      ctx.save();
      ctx.globalAlpha = beat;
      ctx.font = `900 ${Math.max(17, 19 * pixel)}px Cinzel, serif`;
      ctx.textAlign = 'center';
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = '#2b120b';
      ctx.fillStyle = '#ffb24a';
      ctx.strokeText('!', guard.x, guard.y - head);
      ctx.fillText('!', guard.x, guard.y - head);
      const sling = sim.level.catapults[guard.targetSide], x = sling.x + (guard.targetSide === 'left' ? -62 : 62);
      ctx.translate(x, 356);
      ctx.rotate(age * 1.4);
      ctx.strokeStyle = '#ff7a3c';
      ctx.lineWidth = 2;
      const r = 58 - age * 14;
      for (let i = 0; i < 4; i++) { ctx.beginPath(); ctx.arc(0, 0, r, i * TAU / 4 + 0.2, (i + 1) * TAU / 4 - 0.2); ctx.stroke(); }
      ctx.restore();
    }
  }

  function drawEngines(ctx, sim, pixel) {
    const threatened = Boolean(sim.level.garrison?.bomber || sim.level.garrison?.sapper || sim.ogre);
    for (const [side, engine] of Object.entries(sim.engines)) {
      if (!threatened && engine.hull === engine.full) continue;
      const sling = sim.level.catapults[side], x = sling.x + (side === 'left' ? -62 : 62);
      const w = 11 * Math.min(1.6, Math.max(1, pixel)), gap = w + 2.5, h = w * 0.42;
      const y = sling.y + 63 + 14;
      const jolt = clamp(1 - (sim.time - (engine.hitAt ?? -9)) / 0.4, 0, 1);
      ctx.save();
      ctx.translate(x + Math.sin(sim.time * 70) * jolt * 3, y);
      for (let i = 0; i < engine.full; i++) {
        const left = (i - engine.full / 2) * gap;
        ctx.fillStyle = '#17150fd9';
        ctx.fillRect(left - 1.2, -1.2, w + 2.4, h + 2.4);
        ctx.fillStyle = i < engine.hull ? (engine.hull === 1 ? '#ec7244' : '#b8cf7a') : '#4a4338';
        ctx.fillRect(left, 0, w, h);
        if (i < engine.hull) { ctx.fillStyle = '#ffffff50'; ctx.fillRect(left, 0, w, h * 0.35); }
      }
      ctx.restore();
    }
  }

  // Whoever gave up waves a shirt on a stick. It is drawn last, so it shows from under the rubble too.
  function drawFlags(ctx, sim, time, wind) {
    const turn = wind < 0 ? -1 : 1;
    const cloth = [[0, 0], [0.35, 0.5], [0.7, 0], [1, 1], [0.92, 8], [1, 14], [0.6, 12.5], [0.3, 14], [0, 13]];
    for (const guard of sim.guards) {
      if (guard.yieldedAt === undefined) continue;
      ctx.save();
      ctx.translate(guard.x, guard.y);
      ctx.rotate(Math.sin(time * 5.2) * 0.2);
      ctx.scale(1, Math.min(1, (sim.time - guard.yieldedAt) / 0.45));
      for (const [color, width] of [['#2e2118', 3.4], ['#a87a48', 1.7]]) {
        ctx.beginPath(); ctx.moveTo(9, 10); ctx.lineTo(9, -40);
        ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke();
      }
      ctx.beginPath();
      for (const [u, v] of cloth) ctx.lineTo(9 + turn * u * 21, -39 + v + Math.sin(time * 6 - u * 4.5) * 2.4 * u);
      ctx.closePath();
      ctx.fillStyle = '#f3ecdc'; ctx.strokeStyle = '#4a4238'; ctx.lineWidth = 1;
      ctx.fill(); ctx.stroke();
      ctx.restore();
    }
  }

  // The last few orcs are hard to find in a heap of rubble, so each gets a pointer over his head.
  function drawLastFew(ctx, sim, pixel, reduced) {
    if (sim.orcsRemaining > LAST_FEW) return;
    const bob = reduced ? 0 : Math.sin(sim.time * 4) * 2.5;
    ctx.save();
    ctx.globalAlpha = clamp((sim.time - sim.lastFaint - 0.6) / 0.5, 0, 1);
    ctx.lineJoin = 'round';
    for (const guard of sim.guards) {
      if (guard.yieldedAt !== undefined || guard.windupAt !== undefined) continue;
      ctx.save();
      ctx.translate(guard.x, guard.y - 31 - (9 + bob) * pixel);
      ctx.scale(pixel * 1.5, pixel * 1.5);
      ctx.beginPath();
      ctx.moveTo(0, 5); ctx.lineTo(-8, -6); ctx.lineTo(0, -2.5); ctx.lineTo(8, -6);
      ctx.closePath();
      ctx.strokeStyle = '#2a160ce6'; ctx.lineWidth = 4; ctx.stroke();
      ctx.fillStyle = '#ffd368'; ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }

  const words = { 2: 'Double', 3: 'Triple', 4: 'Rampage', 5: 'Massacre' };
  function updateCries(events, dt) {
    for (const e of events) {
      if (e.type === 'loot' && e.gold) cries.push({ text: 'Strongbox!', gold: e.gold, age: 0, x: e.x, y: e.y - 14, count: 2 });
      if (e.type === 'yield') cries.push({ text: 'I give up!', gold: 0, age: 0, x: e.x, y: e.y - 34, count: 2 });
      if (e.type !== 'feat') continue;
      if (e.feat === 'streak') {
        // A growing streak keeps one banner instead of stacking several.
        const last = cries.find((cry) => cry.streak && cry.age < 1.6);
        const text = words[Math.min(5, e.count)] + (e.count > 5 ? ' ×' + e.count : '');
        const gold = (last && e.count > 2 ? last.gold : 0) + e.gold;
        if (last && e.count > 2) Object.assign(last, { text, gold, age: 0.06, x: e.x, y: e.y, count: e.count });
        else cries.push({ streak: true, text, gold, age: 0, x: e.x, y: e.y, count: e.count });
      } else cries.push({ text: e.feat === 'sapper' ? 'Sapper down!' : e.feat === 'balloon' ? 'Bombs away!' : 'Shot down!', gold: e.gold || 0, age: 0, x: e.x, y: e.y - 14, count: 2 });
    }
    for (let i = cries.length - 1; i >= 0; i--) if ((cries[i].age += dt) > 1.9) cries.splice(i, 1);
  }

  function drawCries(ctx, view, pixel, reduced) {
    const placed = [];
    for (const cry of cries) {
      const pop = reduced ? 1 : cry.age < 0.16 ? 0.5 + cry.age / 0.16 * 0.68 : 1 + 0.18 * Math.max(0, 1 - (cry.age - 0.16) / 0.12);
      const size = (17 + Math.min(5, cry.count) * 3) * pixel * pop;
      ctx.save();
      ctx.globalAlpha = clamp((1.9 - cry.age) / 0.5, 0, 1);
      ctx.font = `800 ${size}px Cinzel, serif`;
      ctx.textAlign = 'center';
      const half = ctx.measureText(cry.text).width / 2 + 8;
      const x = clamp(cry.x, view.x + half, view.x + view.width - half);
      let y = cry.y - 26 * pixel - cry.age * 14;
      // Two at the same spot stack instead of printing over each other.
      for (const other of placed)
        if (Math.abs(x - other.x) < half + other.half && y - size * 1.1 < other.low && other.high < y + size * 0.8) y = other.high - size * 0.85;
      placed.push({ x, half, high: y - size * 1.1, low: y + size * 0.8 });
      ctx.lineJoin = 'round';
      ctx.lineWidth = size * 0.2;
      ctx.strokeStyle = '#2a160cd9';
      ctx.strokeText(cry.text, x, y);
      const gilt = ctx.createLinearGradient(0, y - size, 0, y + size * 0.1);
      gilt.addColorStop(0, '#fff3c4'); gilt.addColorStop(0.55, '#ffcf62'); gilt.addColorStop(1, '#e8863a');
      ctx.fillStyle = gilt;
      ctx.fillText(cry.text, x, y);
      if (cry.gold) {
        ctx.font = `700 ${size * 0.55}px Inter, sans-serif`;
        ctx.lineWidth = size * 0.14;
        ctx.strokeText('+' + cry.gold + ' gold', x, y + size * 0.62);
        ctx.fillStyle = '#ffe49b';
        ctx.fillText('+' + cry.gold + ' gold', x, y + size * 0.62);
      }
      ctx.restore();
    }
  }

  return { drawWards, drawPots, drawBalloon, drawSappers, drawOgre, drawOgreHealth, drawWarnings, drawFlags, drawLastFew, drawEngines, updateCries, drawCries, reset() { cries.length = 0; } };
}

const ice = ['rgba(206,240,255,.5)', 'rgba(244,253,255,.85)'];
// Rime over a frozen piece. It thins out in the last seconds before the thaw.
export function drawFrost(ctx, b, now) {
  const left = b.frozenUntil - now;
  if (!(left > 0)) return;
  ctx.save();
  ctx.globalAlpha *= Math.min(1, left / 2.5) * Math.min(1, (now - b.frozenAt) / 0.18);
  const w = b.width / 2, h = b.height / 2;
  if (b.kind === 'orc') {
    ctx.beginPath();
    [[-15, 20], [-17, -6], [-11, -21], [2, -26], [14, -19], [17, -2], [14, 20]].forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
  } else if (b.vertices) {
    ctx.beginPath();
    b.vertices.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.closePath();
  } else {
    ctx.beginPath();
    ctx.rect(-w, -h, w * 2, h * 2);
  }
  ctx.fillStyle = ice[0];
  ctx.fill();
  ctx.strokeStyle = ice[1];
  ctx.lineWidth = 0.9;
  ctx.stroke();
  if (b.kind === 'block' && !b.vertices) {
    // Icicles hang from whatever faced down when the frost took it.
    ctx.fillStyle = ice[1];
    ctx.beginPath();
    for (let i = 0, x = -w + 3; x < w - 3; i++, x += 6 + (b.id * 7 + i * 5) % 6) {
      const drop = 3 + (b.id * 3 + i * 11) % 6;
      ctx.moveTo(x - 1.4, h); ctx.lineTo(x + 1.4, h); ctx.lineTo(x, h + drop);
    }
    ctx.fill();
  }
  ctx.restore();
}
