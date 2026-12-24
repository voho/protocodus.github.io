/* The daily race: three kilometres against the clock, on a mountain that is
   the same for everybody that day, with a ghost of your own best run to chase.

   The day is the seed, so nothing is fetched and nothing is uploaded: two
   people comparing times rode the same hill because they opened the same date.
   Days turn over at midnight UTC for the same reason. */

import { heightAt, guideAt, corridorHalfAt } from './terrain.js';
import { tunnelNear } from './iceTunnel.js';
import { compose } from './geom.js';
import { archGeometry, bannerTexture, builtIn } from './bigair.js';

export const RACE = {
  metres: 3000,
  split: 500,
  kickerClear: 90,       // metres kept between the line and a kicker's landing
  // Seconds for the full distance, the best first
  medals: [['Gold', 85], ['Silver', 100], ['Bronze', 125]],
};
const KEY = 'alpen.race';
const HZ = 10;           // ghost samples a second
const FIELDS = 5;        // x, y, z in centimetres, yaw and flip in milliradians
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export const today = (now = new Date()) => now.toISOString().slice(0, 10);

/* The day a page address asks for, or null for an ordinary ride. */
export function raceDay(value) {
  if (!DAY.test(value || '')) return null;
  const date = new Date(`${value}T00:00:00Z`);
  // A date that rolls over (31 February) is not one
  return !Number.isNaN(date.getTime()) && today(date) === value ? value : null;
}

export const dayName = (day) => new Date(`${day}T00:00:00Z`)
  .toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });

export function clockText(seconds) {
  const hundredths = Math.round(seconds * 100);
  const s = (hundredths % 6000) / 100;
  return `${Math.floor(hundredths / 6000)}:${s.toFixed(2).padStart(5, '0')}`;
}
export const gapText = (seconds) => `${seconds < 0 ? '−' : '+'}${Math.abs(seconds).toFixed(2)}`;

export const medalFor = (seconds) => RACE.medals.find(([, par]) => seconds <= par)?.[0] ?? null;

/* The line is moved down the hill until no kicker flies over it
   and it stands in no halfpipe or ice tunnel. */
export function finishZ() {
  let z = -RACE.metres;
  while (builtIn(z - 40, z + RACE.kickerClear) || tunnelNear(z - 40, z + 40)) z -= 20;
  return z;
}

/* One attempt after another at one day's course. No drawing in here. */
export function createRaceClock(storage, day, end) {
  let best = null;
  try {
    const saved = JSON.parse(storage?.getItem(KEY) ?? 'null');
    if (saved?.day === day && saved.time > 0 && Array.isArray(saved.ghost)
      && saved.ghost.length >= FIELDS * 2 && saved.ghost.every(Number.isFinite)) best = saved;
  } catch { /* an unreadable record is no record */ }

  const splits = Math.ceil(-end / RACE.split) - 1;
  const clock = {
    time: 0, done: false, gap: null, result: null,
    get best() { return best; },
  };
  let trace = [];
  let split = 0;
  let cursor = 0;
  let lastZ = 0;

  function reset() {
    clock.time = 0;
    clock.done = false;
    clock.gap = null;
    clock.result = null;
    trace = [];
    split = 0;
    cursor = 0;
    lastZ = 0;
  }

  // When the ghost was this far down. The rider only ever asks further on.
  function ghostTimeAt(z) {
    const g = best.ghost;
    const last = g.length / FIELDS - 1;
    while (cursor < last && g[(cursor + 1) * FIELDS + 2] / 100 > z) cursor++;
    if (cursor >= last) return best.time;
    const a = g[cursor * FIELDS + 2] / 100;
    const b = g[(cursor + 1) * FIELDS + 2] / 100;
    return (cursor + (a > b ? Math.max(0, (a - z) / (a - b)) : 0)) / HZ;
  }

  /* Returns what just happened: nothing, a split, or the finish. */
  function update(dt, pos, yaw, flip) {
    if (clock.done) return null;
    const from = clock.time;
    clock.time += dt;
    if (trace.length / FIELDS <= clock.time * HZ) {
      trace.push(Math.round(pos.x * 100), Math.round(pos.y * 100), Math.round(pos.z * 100),
        Math.round(yaw * 1000), Math.round(flip * 1000));
    }
    if (best) clock.gap = clock.time - ghostTimeAt(pos.z);
    if (pos.z <= end) {
      // To the hundredth it was crossed at, not to the frame that noticed
      const over = lastZ > pos.z ? Math.min(1, Math.max(0, (lastZ - end) / (lastZ - pos.z))) : 1;
      clock.time = Math.round((from + dt * over) * 100) / 100;
      clock.done = true;
      const previous = best?.time ?? null;
      const record = previous === null || clock.time < previous;
      clock.gap = previous === null ? null : clock.time - previous;
      clock.result = { type: 'finish', time: clock.time, previous, record, medal: medalFor(clock.time) };
      if (record) {
        best = { day, time: clock.time, ghost: trace };
        try { storage?.setItem(KEY, JSON.stringify(best)); } catch { /* full or refused */ }
      }
      return clock.result;
    }
    lastZ = pos.z;
    if (split < splits && pos.z <= -(split + 1) * RACE.split) {
      split++;
      return { type: 'split', metres: split * RACE.split, time: clock.time, gap: clock.gap };
    }
    return null;
  }

  /* Where the ghost is now, into `out`; false once it has finished. */
  function ghost(out) {
    if (!best || clock.done || clock.time >= best.time) return false;
    const g = best.ghost;
    const t = clock.time * HZ;
    const i = Math.min(Math.floor(t), g.length / FIELDS - 2);
    const f = Math.min(1, t - i);
    const at = (k) => g[i * FIELDS + k] + (g[(i + 1) * FIELDS + k] - g[i * FIELDS + k]) * f;
    out.x = at(0) / 100;
    out.y = at(1) / 100;
    out.z = at(2) / 100;
    // Both are unwrapped angles, except where a landing puts the rider's back in range
    const angle = (k) => {
      const turn = g[(i + 1) * FIELDS + k] - g[i * FIELDS + k];
      return (Math.abs(turn) > 3142 ? g[(i + 1) * FIELDS + k] : at(k)) / 1000;
    };
    out.yaw = angle(3);
    out.flip = angle(4);
    return true;
  }

  return Object.assign(clock, { reset, update, ghost });
}

/* A rider made of light: crouched, arms out, nose down the hill at −Z. */
function ghostGeometry(THREE) {
  const ball = new THREE.SphereGeometry(1, 12, 8);
  const limb = new THREE.CapsuleGeometry(1, 1, 3, 8);
  const c = '#ffffff';
  const g = compose(THREE, [
    { geo: ball, color: c, pos: [0, 0.03, 0], scale: [0.15, 0.03, 0.80] },
    { geo: limb, color: c, pos: [0.02, 0.34, -0.27], rot: [0.30, 0, 0], scale: [0.085, 0.22, 0.09] },
    { geo: limb, color: c, pos: [0.02, 0.34, 0.27], rot: [-0.30, 0, 0], scale: [0.085, 0.22, 0.09] },
    { geo: limb, color: c, pos: [-0.04, 0.92, 0], rot: [0, 0, 0.18], scale: [0.16, 0.22, 0.20] },
    { geo: ball, color: c, pos: [-0.10, 1.40, -0.03], scale: [0.13, 0.15, 0.14] },
    { geo: limb, color: c, pos: [-0.08, 1.02, -0.40], rot: [1.15, 0, 0], scale: [0.055, 0.18, 0.055] },
    { geo: limb, color: c, pos: [-0.08, 1.02, 0.40], rot: [-1.15, 0, 0], scale: [0.055, 0.18, 0.055] },
  ]);
  ball.dispose();
  limb.dispose();
  return g;
}

export function createRace(THREE, shading, storage, day) {
  const group = new THREE.Group();
  group.name = 'race';
  const end = finishZ();
  const clock = createRaceClock(storage, day, end);

  const ghostMat = new THREE.ShaderMaterial({
    uniforms: { uFade: { value: 0 } },
    vertexShader: `
      varying vec3 vN; varying vec3 vV;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalMatrix * normal; vV = -mv.xyz;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform float uFade; varying vec3 vN; varying vec3 vV;
      void main() {
        float rim = 1.0 - abs(dot(normalize(vN), normalize(vV)));
        gl_FragColor = vec4(mix(vec3(0.05, 0.42, 0.78), vec3(0.35, 0.95, 1.35), rim),
          uFade * (0.42 + 0.5 * rim));
      }`,
    transparent: true,
  });
  const ghost = new THREE.Mesh(ghostGeometry(THREE), ghostMat);
  ghost.name = 'race-ghost';
  ghost.rotation.order = 'YXZ';
  group.add(ghost);

  const x = guideAt(end);
  const inflated = shading.apply(new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.55, emissive: '#ff7a3c',
  }));
  const map = bannerTexture(THREE, 'FINISH');
  const printed = shading.apply(new THREE.MeshLambertMaterial({
    map, side: THREE.DoubleSide, emissive: '#ffffff', emissiveMap: map,
  }));
  const arch = new THREE.Mesh(archGeometry(THREE), inflated);
  arch.name = 'race-finish';
  arch.castShadow = arch.receiveShadow = true;
  arch.position.set(x, heightAt(x, end), end);
  const banner = new THREE.Mesh(new THREE.PlaneGeometry(10.4, 1.3), printed);
  banner.position.set(0, 6.3, 0.72);
  arch.add(banner);
  group.add(arch);

  /* The line itself, dyed into the snow from edge to edge, chequered. */
  const half = corridorHalfAt(end);
  const pos = [];
  const col = [];
  const index = [];
  const across = Math.round(half * 2);
  for (let j = 0; j < 3; j++) {
    for (let i = 0; i < across; i++) {
      const dark = (i + j) % 2;
      const base = pos.length / 3;
      for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const px = x - half + i + u;
        const pz = end - j - v;
        pos.push(px, heightAt(px, pz) + 0.05, pz);
        col.push(...(dark ? [0.02, 0.04, 0.07] : [0.95, 0.30, 0.10]));
      }
      index.push(base, base + 1, base + 3, base, base + 3, base + 2);
    }
  }
  const paint = new THREE.BufferGeometry();
  paint.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  paint.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  paint.setIndex(index);
  paint.computeVertexNormals();
  const line = new THREE.Mesh(paint, shading.apply(new THREE.MeshLambertMaterial({
    vertexColors: true, transparent: true, opacity: 0.8, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
  })));
  line.receiveShadow = true;
  line.renderOrder = 1;
  group.add(line);

  const at = { x: 0, y: 0, z: 0, yaw: 0, flip: 0 };

  function update(dt, rider, night) {
    const event = clock.update(dt, rider.pos, rider.yaw, rider.flip);
    place(rider, night);
    return event;
  }

  function place(rider, night) {
    ghost.visible = clock.ghost(at);
    if (ghost.visible) {
      ghost.position.set(at.x, at.y, at.z);
      ghost.rotation.set(at.flip, -at.yaw, 0);
      // Transparent where it would stand in the rider or the lens behind them
      const d = Math.hypot(at.x - rider.pos.x, at.z - rider.pos.z);
      ghostMat.uniforms.uFade.value = Math.min(1, Math.max(0.12, (d - 1) / 5));
    }
    const near = rider.pos.z < end + 900 && rider.pos.z > end - 200;
    arch.visible = line.visible = near;
    inflated.emissiveIntensity = 0.55 * night;
    printed.emissiveIntensity = 0.7 * night;
  }

  /* One line for the pause screen, and one to send to a friend. */
  function status() {
    const best = clock.best;
    const next = [...RACE.medals].reverse().find(([, par]) => !best || best.time > par);
    return [
      best ? `Best ${clockText(best.time)}${medalFor(best.time) ? `, ${medalFor(best.time)}` : ''}.` : 'No time yet.',
      next ? `${next[0]} at ${clockText(next[1])}.` : 'Every medal is yours.',
    ].join(' ');
  }
  const share = (url) => `Alpen, race of ${dayName(day)}: ${clockText(clock.best.time)}${
    medalFor(clock.best.time) ? ` (${medalFor(clock.best.time)})` : ''} ${url}`;

  return { group, day, end, clock, update, place, status, share, reset: clock.reset };
}
