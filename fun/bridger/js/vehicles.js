/* Vehicles: painted bodies over wheels that each turn on their own, a
   cyclist on a drawn bicycle, and the lamps they light after dark. */
import { BODIES, SPRITE_AXLES, BODY_COUPLERS } from './physics.js';
import { image, ready } from './art.js';

/* Where smoke leaves and light shines, in body metres (see OUTLINE). */
export const FITTINGS = {
  car: { exhaust: [-0.86, 0.3], lamp: [3.12, 0.82], tail: [-0.86, 0.72] },
  truck: { exhaust: [4.42, 2.44], lamp: [6.1, 1.1], tail: [-0.9, 0.62] },
  bus: { exhaust: [-2.45, 0.35], lamp: [6.78, 1.32], tail: [-2.44, 1.2] },
  loco: { exhaust: [4.24, 3.2], lamp: [5.42, 2.32] },
  rocket: { exhaust: [9.35, 3.5], lamp: [11.7, 1.35], tail: [-1.1, 0.75] },
  bike: { lamp: [1.12, 0.95] },
  wagon: {},
};
/* Overall wheelbase of each body in metres, from its axle offsets. */
const wheelbase = (car, fi, ri) => car.axles[ri].offset - car.axles[fi].offset;

/* A point given in body metres, in world metres. */
export function bodyPoint(car, index, [x, y]) {
  const [fi, ri] = BODIES[car.id][index], f = car.axles[fi], r = car.axles[ri], base = wheelbase(car, fi, ri);
  const c = (f.x - r.x) / base, s = (f.y - r.y) / base;
  return [r.x + c * x - s * y, r.y + s * x + c * y];
}

function drawTrainCouplings(ctx, view, car) {
  ctx.save();
  ctx.strokeStyle = '#3b3531';
  ctx.lineWidth = Math.max(1.4, view.scale * 0.11);
  ctx.lineCap = 'round';
  ctx.beginPath();
  let previous = null;
  BODIES.train.forEach(([, , kind], i) => {
    const at = (p) => { const [x, y] = bodyPoint(car, i, p); return [view.sx(x), view.sy(y)]; };
    if (previous) { ctx.moveTo(...previous); ctx.lineTo(...at(BODY_COUPLERS[kind].front)); }
    previous = at(BODY_COUPLERS[kind].rear);
  });
  ctx.stroke();
  ctx.restore();
}

/* The rider's pedals follow the rear wheel. Units are the 100 px/m of the
   bicycle's entry in SPRITE_AXLES, with the rear tyre on the road at 0,0. */
function drawCyclist(ctx, axles) {
  const r = 33, base = 110, rider = image('cyclist');
  const wheel = (x, angle) => {
    ctx.strokeStyle = '#1f2226'; ctx.lineWidth = 3.4; ctx.beginPath(); ctx.arc(x, -r, r - 1.7, 0, 7); ctx.stroke();
    ctx.strokeStyle = '#aeb5b6'; ctx.lineWidth = 1.3; ctx.beginPath(); ctx.arc(x, -r, r - 4, 0, 7); ctx.stroke();
    ctx.strokeStyle = 'rgba(214, 220, 220, 0.75)'; ctx.lineWidth = 0.6; ctx.beginPath();
    for (let i = 0; i < 9; i++) {
      const a = angle + i * Math.PI / 9, dx = Math.cos(a) * (r - 4), dy = Math.sin(a) * (r - 4);
      ctx.moveTo(x - dx, -r - dy); ctx.lineTo(x + dx, -r + dy);
    }
    ctx.stroke();
    ctx.fillStyle = '#4b5054'; ctx.beginPath(); ctx.arc(x, -r, 3, 0, 7); ctx.fill();
  };
  // A tube is dark along its edge and catches the light along its top.
  const tube = (color, width, ...points) => {
    ctx.lineCap = ctx.lineJoin = 'round';
    for (const [style, w, up] of [['#1d1a20', width + 1, 0], [color, width, 0], ['rgba(255, 255, 255, 0.35)', width * 0.3, width * 0.22]]) {
      ctx.strokeStyle = style; ctx.lineWidth = w;
      ctx.beginPath(); points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y - up) : ctx.moveTo(x, y - up))); ctx.stroke();
    }
  };
  // The legs turn slower than the wheels. The sheet holds the far half of the
  // rider and then the near half, 24 crank angles each, at 100 px per metre.
  const TURN = Math.PI * 2, turn = axles[1].angle * 0.55, at = ((turn / TURN % 1 + 1) % 1) * 24, crank = [48, -28];
  const half = (near) => {
    if (!ready(rider)) return;
    const w = rider.width / 12, h = rider.height / 4, frame = Math.round(at) % 24;
    ctx.drawImage(rider, frame % 12 * w, (Math.floor(frame / 12) + near * 2) * h, w, h, 11, -182, w, h);
  };
  const pedal = (a) => {
    const x = crank[0] + Math.cos(a) * 15, y = crank[1] + Math.sin(a) * 15;
    tube('#8d9395', 2.4, crank, [x, y]); tube('#2a2c30', 2.6, [x - 5, y + 1], [x + 5, y + 1]);
  };
  pedal(turn + Math.PI);
  half(0);
  wheel(0, axles[1].angle); wheel(base, axles[0].angle);
  tube('#234f63', 2.6, [32, -76], [0, -r], crank);
  tube('#2d6b86', 3.6, [31, -82], crank, [92, -72], [33, -74]);
  tube('#2d6b86', 3.2, [base, -r], [97, -60], [89, -88]);
  tube('#33363b', 2.6, [89, -88], [92, -95], [84, -97]);
  tube('#2a2427', 5, [22, -87], [38, -86]);
  ctx.strokeStyle = '#6d7375'; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.arc(...crank, 7.5, 0, 7); ctx.stroke();
  pedal(turn);
  half(1);
  ctx.fillStyle = '#fff3c4'; ctx.beginPath(); ctx.arc(101, -84, 3.4, 0, 7); ctx.fill();
}

export function drawVehicle(ctx, view, car, night = false) {
  if (car.id === 'train') drawTrainCouplings(ctx, view, car);
  const wheel = image(car.id === 'train' ? 'wheel-rail' : 'wheel-road');
  BODIES[car.id].forEach(([fi, ri, kind, coat], index) => {
    const front = car.axles[fi], rear = car.axles[ri];
    const [rearPixel, frontPixel, groundPixel, wheelPixel] = SPRITE_AXLES[kind];
    const scale = view.scale * Math.hypot(front.x - rear.x, front.y - rear.y) / (frontPixel - rearPixel);
    ctx.save();
    ctx.translate(view.sx(rear.x), view.sy(rear.y));
    ctx.rotate(-Math.atan2(front.y - rear.y, front.x - rear.x));
    ctx.scale(scale, scale);
    if (kind === 'bike') { drawCyclist(ctx, car.axles); ctx.restore(); return; }
    for (let i = fi; i <= ri; i++) {
      const axle = car.axles[i];
      const x = (rear.offset - axle.offset) / (rear.offset - front.offset) * (frontPixel - rearPixel);
      ctx.save();
      ctx.translate(x, -wheelPixel);
      ctx.rotate(axle.angle);
      if (ready(wheel)) ctx.drawImage(wheel, -wheelPixel, -wheelPixel, wheelPixel * 2, wheelPixel * 2);
      ctx.restore();
    }
    // The fenders cover the wheel sprites at every axle angle. On the move,
    // the body sways a few centimetres on its springs.
    const body = image(coat ? `${kind}-${coat}` : kind), bob = (car.bob?.[index] ?? 0) * view.scale / scale;
    if (ready(body)) ctx.drawImage(body, -rearPixel, -groundPixel - bob);
    ctx.restore();
  });
  if (car.load > 1) drawBallast(ctx, view, car);
}

/* Cast-iron weights on the roof while a load test runs. */
const ROOF = { car: [1.15, 1.6], truck: [2, 2.4], bus: [2.1, 2.92], wagon: [2.1, 2.42], rocket: [3, 3.3], bike: [0.62, 1.74] };
function drawBallast(ctx, view, car) {
  const count = Math.min(6, Math.ceil((car.load - 1) * 2)), rows = count > 3 ? [3, count - 3] : [count];
  BODIES[car.id].forEach(([fi, ri, kind], i) => {
    if (!ROOF[kind]) return;
    const f = car.axles[fi], r = car.axles[ri], [x, y] = bodyPoint(car, i, ROOF[kind]), s = view.scale * (kind === 'bike' ? 0.42 : 0.8);
    ctx.save();
    ctx.translate(view.sx(x), view.sy(y + (car.bob?.[i] ?? 0)));
    ctx.rotate(-Math.atan2(f.y - r.y, f.x - r.x));
    ctx.scale(s, s);
    ctx.strokeStyle = '#11151d'; ctx.lineWidth = 0.07; ctx.lineJoin = 'round';
    rows.forEach((n, row) => {
      for (let k = 0; k < n; k++) {
        const cx = (k - (n - 1) / 2) * 1.02, base = -row * 0.86;
        ctx.beginPath(); ctx.arc(cx, base - 0.78, 0.15, Math.PI, 0); ctx.lineWidth = 0.17; ctx.stroke();
        ctx.strokeStyle = '#59657a'; ctx.lineWidth = 0.07; ctx.stroke(); ctx.strokeStyle = '#11151d';
        const iron = ctx.createLinearGradient(cx - 0.45, 0, cx + 0.45, 0);
        iron.addColorStop(0, '#333c4c'); iron.addColorStop(0.35, '#6d7a90'); iron.addColorStop(1, '#262d3a');
        ctx.fillStyle = iron;
        ctx.beginPath(); ctx.moveTo(cx - 0.47, base); ctx.lineTo(cx - 0.33, base - 0.76); ctx.lineTo(cx + 0.33, base - 0.76); ctx.lineTo(cx + 0.47, base);
        ctx.closePath(); ctx.fill(); ctx.stroke();
      }
    });
    ctx.restore();
  });
}

/* Soft ground contact, so the vehicle sits on the road. */
export function drawVehicleShadow(ctx, view, car) {
  ctx.fillStyle = 'rgba(12, 16, 24, 0.20)';
  for (const [fi, ri] of BODIES[car.id]) {
    const f = car.axles[fi], r = car.axles[ri];
    ctx.save();
    ctx.translate(view.sx((f.x + r.x) / 2), view.sy((f.y + r.y) / 2));
    ctx.rotate(-Math.atan2(f.y - r.y, f.x - r.x));
    ctx.beginPath(); ctx.ellipse(0, 0, (Math.hypot(f.x - r.x, f.y - r.y) / 2 + 0.75) * view.scale, 0.13 * view.scale, 0, 0, 7); ctx.fill();
    ctx.restore();
  }
}

/* Headlamp beams and tail lights in the dark worlds. */
export function drawLamps(ctx, view, car) {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  BODIES[car.id].forEach(([fi, ri, kind], i) => {
    const { lamp, tail } = FITTINGS[kind], f = car.axles[fi], r = car.axles[ri], s = view.scale;
    const angle = -Math.atan2(f.y - r.y, f.x - r.x);
    if (lamp) {
      const [x, y] = bodyPoint(car, i, lamp), px = view.sx(x), py = view.sy(y), reach = s * (kind === 'loco' ? 9 : kind === 'bike' ? 4 : 7);
      ctx.save(); ctx.translate(px, py); ctx.rotate(angle + 0.05);
      const beam = ctx.createRadialGradient(0, 0, 0, 0, 0, reach), halo = ctx.createRadialGradient(0, 0, 0, 0, 0, s * 0.8);
      beam.addColorStop(0, 'rgba(255, 232, 170, 0.2)'); beam.addColorStop(0.3, 'rgba(255, 220, 150, 0.09)'); beam.addColorStop(1, 'rgba(255, 210, 140, 0)');
      halo.addColorStop(0, 'rgba(255, 244, 205, 0.85)'); halo.addColorStop(0.18, 'rgba(255, 228, 160, 0.4)'); halo.addColorStop(1, 'rgba(255, 214, 140, 0)');
      // Nested cones, so that the edge of the light is soft.
      ctx.fillStyle = beam;
      for (const width of [0.25, 0.5, 0.75, 1]) { ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, reach, -0.18 * width, 0.22 * width); ctx.closePath(); ctx.fill(); }
      ctx.fillStyle = halo; ctx.fillRect(-s * 0.8, -s * 0.8, s * 1.6, s * 1.6);
      ctx.restore();
    }
    if (tail) {
      const [x, y] = bodyPoint(car, i, tail), px = view.sx(x), py = view.sy(y);
      const glow = ctx.createRadialGradient(px, py, 0, px, py, s * 0.55);
      glow.addColorStop(0, 'rgba(255, 70, 40, 0.6)'); glow.addColorStop(1, 'rgba(255, 60, 30, 0)');
      ctx.fillStyle = glow; ctx.fillRect(px - s, py - s, 2 * s, 2 * s);
    }
  });
  ctx.restore();
}

/* Sway each body on its springs; `car.bob` is only for show. */
export function swayBodies(car, dt) {
  if (!(dt > 0)) return;
  car.sway ??= BODIES[car.id].map(() => ({ y: null, speed: 0, at: 0, rate: 0 }));
  car.bob ??= BODIES[car.id].map(() => 0);
  BODIES[car.id].forEach(([fi, ri], i) => {
    const s = car.sway[i], y = (car.axles[fi].y + car.axles[ri].y) / 2;
    if (s.y === null) s.y = y;
    const speed = (y - s.y) / dt, push = Math.max(-14, Math.min(14, (speed - s.speed) / dt));
    s.y = y; s.speed = speed;
    s.rate += (-push - 190 * s.at - 11 * s.rate) * dt;
    s.at = Math.max(-0.06, Math.min(0.07, s.at + s.rate * dt));
    car.bob[i] = s.at;
  });
}
