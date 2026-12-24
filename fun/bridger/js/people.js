/* The townspeople who come to watch, and the boat that waits in the channel. */
import { createRng } from '../../shared/rng.js';
import { image, ready } from './art.js';
import { DEPTH } from './structure.js';

/* Every sheet holds one person at 100 px per metre, 13 frames to a row, all in
   cells of one size. Listed here: where the feet stand within a cell. */
const FEET = {
  foreman: [70, 185], engineer: [42, 180], boy: [70, 170], girl: [62, 168],
  neighbour: [45, 176], teacher: [79, 202], grandpa: [63, 188], driver: [89, 214],
};
const COLUMNS = 13, ROWS = 4;

/* First frame, frames that lead in, frames that repeat, and their speeds. */
const CLIPS = {
  watch: { from: 0, lead: 0, loop: 14, leadFps: 1, fps: 2.8, still: 0 },
  cheer: { from: 14, lead: 4, loop: 20, leadFps: 14, fps: 10, still: 4 },
  gasp: { from: 38, lead: 5, loop: 8, leadFps: 14, fps: 1.6, still: 5 },
};
const FADE = 0.22;

export function gatherPeople(mission) {
  const rng = createRng(`${mission.seed}:people`);
  const cast = [rng.pick(['foreman', 'engineer']), rng.pick(['boy', 'girl']), ...rng.shuffle(['neighbour', 'teacher', 'grandpa', 'driver']).slice(0, 2)];
  let x = mission.right + 1.5;
  return cast.map((name) => {
    const person = { name, x, size: 0.97 + rng.next() * 0.07, phase: rng.next() * 5, delay: rng.next() * 0.35 };
    x += 0.85 + rng.next() * 0.55;
    return person;
  });
}

/* Draws two pictures so that the first turns into the second. One of them is
   always solid, so nothing shows through on the way. */
function dissolve(ctx, share, first, second) {
  const alpha = ctx.globalAlpha;
  ctx.globalAlpha = alpha * Math.min(1, 2 - 2 * share); first();
  if (share > 0) { ctx.globalAlpha = alpha * Math.min(1, 2 * share); second(); }
  ctx.globalAlpha = alpha;
}

function drawPose(ctx, sheet, [footX, footY], { clip, since }, time) {
  const { from, lead, loop, leadFps, fps, still } = CLIPS[clip];
  const w = sheet.width / COLUMNS, h = sheet.height / ROWS;
  const put = (frame) => () => ctx.drawImage(sheet, (from + frame) % COLUMNS * w, Math.floor((from + frame) / COLUMNS) * h, w, h, -footX, -footY, w, h);
  if (!time) return put(still)();
  const age = Math.max(0, time - since), at = age < lead / leadFps ? age * leadFps : lead + (age - lead / leadFps) * fps;
  const around = (n) => (n < lead ? n : lead + (n - lead) % loop), frame = Math.floor(at);
  dissolve(ctx, at - frame, put(around(frame)), put(around(frame + 1)));
}

/* `time` is 0 when nothing should move. */
export function drawPeople(ctx, view, people, mission, mood, time) {
  const k = view.scale / 100;
  for (const p of people) {
    const sheet = image(`person-${p.name}`);
    if (!ready(sheet)) continue;
    p.now ??= { clip: mood, since: -p.phase };
    // Everyone reacts a moment after the other.
    if (p.now.clip !== mood) { p.before = p.now; p.now = { clip: mood, since: time + p.delay }; }
    ctx.save();
    ctx.translate(view.sx(p.x + DEPTH.x), view.sy(mission.ground(p.x) + DEPTH.y + 0.26));
    ctx.scale(k * p.size, k * p.size);
    ctx.fillStyle = 'rgba(20, 14, 24, 0.3)';
    ctx.beginPath(); ctx.ellipse(3, 0, 27, 4, 0, 0, 7); ctx.fill();
    const share = time && p.before ? Math.max(0, Math.min(1, (time - p.now.since) / FADE)) : 1;
    if (share < 1) dissolve(ctx, share, () => drawPose(ctx, sheet, FEET[p.name], p.before, time), () => drawPose(ctx, sheet, FEET[p.name], p.now, time));
    else drawPose(ctx, sheet, FEET[p.name], p.now, time);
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
