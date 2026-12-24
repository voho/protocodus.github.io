/* The townspeople who come to watch, and the boat that waits in the channel.
   People are drawn at 100 px per metre, feet at 0,0, looking left. */
import { createRng } from '../../shared/rng.js';
import { DEPTH } from './structure.js';

const SKIN = ['#f0c19a', '#d99c70', '#a8693f', '#7a4a2d'], HAIR = ['#3a2b27', '#6b4226', '#c98f3e', '#d8d3c8', '#1f1d24'];
const TOPS = ['#d2553c', '#3c8f9c', '#e3a93f', '#6a7fc0', '#7fa35a', '#b9698f'], LEGS = ['#35506b', '#5b4636', '#3f4450', '#6c5a7a'];

export function gatherPeople(mission) {
  const rng = createRng(`${mission.seed}:people`), pick = (list) => list[Math.floor(rng.next() * list.length)];
  const people = [];
  let x = mission.right + 1.5;
  for (let i = 0; i < 4; i++) {
    people.push({
      x, size: i === 1 ? 0.62 : 0.94 + rng.next() * 0.12, phase: rng.next() * 7, skin: pick(SKIN), hair: pick(HAIR),
      top: pick(TOPS), legs: pick(LEGS), hat: i === 0 ? 'helmet' : mission.hazard?.kind === 'snow' ? 'wool' : rng.next() < 0.4 ? 'straw' : null,
      long: rng.next() < 0.5, scarf: mission.hazard ? '#c8443c' : null,
    });
    x += 0.75 + rng.next() * 0.7;
  }
  return people;
}

function drawPerson(ctx, p, mood, t) {
  const limb = (color, width, ...points) => {
    ctx.beginPath(); points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    for (const [style, w] of [['#2b2530', width + 4], [color, width]]) { ctx.strokeStyle = style; ctx.lineWidth = w; ctx.stroke(); }
  };
  const arm = (...points) => { limb(p.skin, 8, points.at(-1), points.at(-1)); limb(p.top, 9, ...points.slice(0, -1), points.at(-1).map((v, i) => v + (points.at(-2)[i] - v) * 0.4)); };
  const beat = t * 9 + p.phase, jump = mood === 'cheer' ? Math.abs(Math.sin(beat * 0.6)) * 20 : 0;
  const sway = mood === 'cheer' ? 0 : Math.sin(t * 1.1 + p.phase) * 1.6, crouch = mood === 'gasp' ? 5 : 0;
  ctx.translate(0, -jump);
  ctx.lineCap = ctx.lineJoin = 'round';
  const hip = -78 + crouch, neck = -134 + crouch;
  limb(p.legs, 13, [6, hip], [9, -40], [9, -4]);
  limb(p.legs, 13, [-5, hip], [-7 - crouch, -40], [-7, -4]);
  limb('#3b2f2b', 9, [9, -4], [2, -3]); limb('#3b2f2b', 9, [-7, -4], [-15, -3]);
  const wave = Math.sin(beat) * 12;
  // The arm away from the viewer goes behind the body.
  if (mood === 'cheer') arm([sway + 9, neck + 10], [26, neck - 14], [22 + wave, neck - 46]);
  if (p.long) limb(p.hair, 15, [sway + 6, neck - 20], [sway + 10, neck + 8]);
  limb(p.top, 27, [sway, neck + 14], [1, hip - 6]);
  limb(p.skin, 9, [sway, neck + 6], [sway - 1, neck - 6]);
  if (p.scarf) limb(p.scarf, 9, [sway - 9, neck + 2], [sway + 8, neck + 3], [sway + 16, neck + 18 + Math.sin(t * 5 + p.phase) * 3]);
  const hx = sway - 3, hy = neck - 19;
  ctx.lineWidth = 4; ctx.strokeStyle = '#2b2530';
  ctx.fillStyle = p.hair; ctx.beginPath(); ctx.ellipse(hx + 3, hy - 3, 16, 16, 0, 0, 7); ctx.stroke(); ctx.fill();
  ctx.fillStyle = p.skin; ctx.beginPath(); ctx.ellipse(hx - 2, hy + 1, 13, 14.5, 0, 0, 7); ctx.fill(); ctx.lineWidth = 1.6; ctx.stroke();
  ctx.fillStyle = 'rgba(214, 74, 58, 0.28)'; ctx.beginPath(); ctx.arc(hx - 4, hy + 5, 3.6, 0, 7); ctx.fill();
  ctx.fillStyle = '#2a2126'; ctx.beginPath(); ctx.arc(hx - 9, hy - 1, 1.9, 0, 7); ctx.fill();
  if (mood !== 'watch') { ctx.beginPath(); ctx.ellipse(hx - 9, hy + 7, 2.2, mood === 'gasp' ? 4 : 2.6, 0, 0, 7); ctx.fill(); }
  if (p.hat) {
    ctx.fillStyle = p.hat === 'helmet' ? '#f2b632' : p.hat === 'wool' ? p.scarf : '#e6cd8f';
    ctx.beginPath(); ctx.ellipse(hx + 1, hy - 5, 17, p.hat === 'straw' ? 13 : 16, 0, Math.PI, 0); ctx.closePath(); ctx.fill(); ctx.lineWidth = 2; ctx.stroke();
    limb(ctx.fillStyle, p.hat === 'wool' ? 6 : 4, [hx - (p.hat === 'straw' ? 25 : 20), hy - 5], [hx + (p.hat === 'straw' ? 25 : 16), hy - 5]);
  }
  if (mood === 'cheer') arm([sway - 8, neck + 11], [-26, neck - 12], [-24 + wave, neck - 44]);
  else if (mood === 'gasp') arm([sway - 6, neck + 12], [-24, neck + 6], [hx - 11, hy - 6]);
  else arm([sway - 7, neck + 13], [-13, neck + 40], [-6 + sway, neck + 58]);
}

export function drawPeople(ctx, view, people, mission, mood, time) {
  const k = view.scale / 100;
  for (const p of people) {
    const x = p.x + DEPTH.x;
    ctx.save();
    ctx.translate(view.sx(x), view.sy(mission.ground(p.x) + DEPTH.y + 0.08));
    ctx.scale(k * p.size, k * p.size);
    drawPerson(ctx, p, mood, time);
    ctx.restore();
  }
}

/* A tall ship waits upstream, comes through the open bridge and fades out
   towards the player. `sail` runs from 0 to 1 on the way. */
export function drawTallShip(ctx, view, mission, time, sail) {
  const { x0, x1, top } = mission.lift.ship;
  ctx.save();
  ctx.globalAlpha *= Math.min(1, (1 - sail) * 5);
  drawBoat(ctx, view, mission, time, { x0, x1, y1: top }, 0.84 + 0.42 * sail);
  ctx.restore();
}

/* A sailing boat seen from the front. */
export function drawBoat(ctx, view, mission, time, { x0, x1, y1 } = mission.clearance, size = 1) {
  const s = view.scale * size;
  const half = Math.min(1.5, (x1 - x0) / 2 - 0.35), mast = y1 - 0.5 - mission.water;
  ctx.save();
  ctx.translate(view.sx((x0 + x1) / 2), view.sy(mission.water + Math.sin(time * 1.3) * 0.05));
  ctx.rotate(Math.sin(time * 0.9) * 0.022);
  ctx.scale(s, -s);
  ctx.lineJoin = ctx.lineCap = 'round';
  const shape = (fill, ...points) => { ctx.fillStyle = fill; ctx.beginPath(); points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.fill(); ctx.stroke(); };
  ctx.strokeStyle = '#33241c'; ctx.lineWidth = 0.1;
  ctx.beginPath(); ctx.moveTo(0, 0.6); ctx.lineTo(0, mast); ctx.stroke();
  ctx.lineWidth = 0.03;
  ctx.beginPath(); ctx.moveTo(-half, 0.9); ctx.lineTo(0, mast - 0.05); ctx.lineTo(half, 0.9); ctx.stroke();
  ctx.lineWidth = 0.05;
  const full = 0.12 * Math.sin(time * 0.8);
  if (mast > 7) {
    // Three square sails, smaller towards the top, and a pennant.
    for (let i = 0; i < 3; i++) {
      const low = 1.5 + i * (mast - 2.1) / 3, high = low + (mast - 2.1) / 3 - 0.3, wide = half * (1.05 - i * 0.2), narrow = wide * 0.84;
      ctx.fillStyle = '#f1e3c4';
      ctx.beginPath(); ctx.moveTo(-narrow, high); ctx.lineTo(narrow, high);
      ctx.quadraticCurveTo(wide * (1.1 + full), (low + high) / 2, wide, low); ctx.quadraticCurveTo(0, low + 0.42 + full, -wide, low);
      ctx.quadraticCurveTo(-wide * (1.1 + full), (low + high) / 2, -narrow, high); ctx.closePath(); ctx.fill(); ctx.stroke();
      if (i < 2) { ctx.strokeStyle = '#c8553d'; ctx.lineWidth = 0.22; ctx.beginPath(); ctx.moveTo(-wide, (low + high) / 2); ctx.quadraticCurveTo(0, (low + high) / 2 - 0.12, wide, (low + high) / 2); ctx.stroke(); }
      ctx.strokeStyle = '#33241c'; ctx.lineWidth = 0.12;
      ctx.beginPath(); ctx.moveTo(-narrow - 0.12, high); ctx.lineTo(narrow + 0.12, high); ctx.stroke();
      ctx.lineWidth = 0.05;
    }
    shape('#c8553d', [0, mast], [0.9 + full, mast - 0.16 + full], [0, mast - 0.36]);
  } else if (mast > 2) {
    ctx.fillStyle = '#f1e3c4';
    ctx.beginPath(); ctx.moveTo(-half * 0.72, mast * 0.86); ctx.lineTo(half * 0.72, mast * 0.86);
    ctx.quadraticCurveTo(half * (0.98 + full), mast * 0.6, half * 0.8, 1.45); ctx.quadraticCurveTo(0, 1.7 + full, -half * 0.8, 1.45);
    ctx.quadraticCurveTo(-half * (0.98 + full), mast * 0.6, -half * 0.72, mast * 0.86); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = '#c8553d'; ctx.lineWidth = 0.16;
    ctx.beginPath(); ctx.moveTo(-half * 0.8, mast * 0.62); ctx.quadraticCurveTo(0, mast * 0.62 - 0.12, half * 0.8, mast * 0.62); ctx.stroke();
    ctx.strokeStyle = '#33241c'; ctx.lineWidth = 0.05;
  }
  const hull = () => { ctx.beginPath(); ctx.moveTo(-half, 0.95); ctx.quadraticCurveTo(-half * 0.95, -0.1, 0, -0.42); ctx.quadraticCurveTo(half * 0.95, -0.1, half, 0.95); ctx.quadraticCurveTo(0, 0.74, -half, 0.95); ctx.closePath(); };
  ctx.fillStyle = '#7b4a2c'; hull(); ctx.fill(); ctx.stroke();
  ctx.save(); hull(); ctx.clip();
  ctx.fillStyle = '#2f6d78'; ctx.fillRect(-half, 0.5, half * 2, 0.24);
  ctx.fillStyle = 'rgba(20, 12, 10, 0.28)'; ctx.fillRect(0, -0.5, half, 1.6);
  ctx.restore();
  ctx.beginPath(); ctx.moveTo(0, 0.86); ctx.lineTo(0, -0.4); ctx.stroke();
  // Port and starboard lamps.
  for (const [side, color] of [[-1, '#7fe08a'], [1, '#ff6a4d']]) { ctx.fillStyle = color; ctx.beginPath(); ctx.arc(side * half * 0.8, 1.02, 0.085, 0, 7); ctx.fill(); }
  ctx.restore();
}
