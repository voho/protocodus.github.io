/* What the particles emit, read back from the instance attributes they
   write: slow motion ages them on simulated time, a frame's births are
   spread over the frame, and a crash's impacts share one small budget of
   dust so the rider is never lost in it. */
import assert from 'node:assert/strict';
import * as THREE from '../../../assets/vendor/three/three.module.min.js';
import { PARTICLES } from '../js/config.js';
import { createSnapshot } from '../js/snapshot.js';

globalThis.window = { matchMedia: () => ({ matches: false }) };
const { createParticles } = await import('../js/particles.js');

const LOOSE = 1;
const slope = (z) => 2050 - 0.15 * z;
let checks = 0;

function make() {
  const scene = new THREE.Scene();
  const ground = { sample: (x, z, hint, out) => { out.y = slope(z); out.surface = LOOSE; return out; } };
  const particles = createParticles(THREE, { tier: 'high', scene, atmosphere: { uniforms: {}, glsl: { pars: '' } }, ground });
  const mesh = scene.getObjectByName('particles');
  const a = mesh.geometry.attributes;
  // Every slot ever written: x, z, birth time, life, start size, fall, opacity.
  const born = () => {
    const out = [];
    for (let i = 0; i < a.aVel.count; i++) {
      if (a.aVel.array[i * 4 + 3] === 0) continue;
      out.push({
        x: a.aSpawn.array[i * 4], z: a.aSpawn.array[i * 4 + 2], t: a.aSpawn.array[i * 4 + 3],
        life: a.aVel.array[i * 4 + 3], size: a.aShape.array[i * 4], fall: a.aShape.array[i * 4 + 3], alpha: a.aColor.array[i * 4 + 3],
      });
    }
    return out;
  };
  return { particles, mesh, born };
}

// Both tyres sliding hard on loose ground at v, t seconds in.
function skid(snap, t, v) {
  snap.mode = 0; snap.epoch = 0;
  snap.vx = 0; snap.vz = v; snap.vy = -0.15 * v; snap.speed = v;
  snap.pz = v * t; snap.py = slope(snap.pz) + 0.3;
  snap.cRx = 0; snap.cRz = snap.pz - 0.37; snap.cRy = slope(snap.cRz);
  snap.cFx = 0; snap.cFz = snap.pz + 0.61; snap.cFy = slope(snap.cFz);
  snap.contactF = snap.contactR = 1; snap.surfaceF = snap.surfaceR = LOOSE;
  snap.skidR = 1; snap.slipR = snap.slipF = 3;
  snap.nx = 0; snap.ny = 1; snap.nz = 0; snap.airTime = 0;
  return snap;
}

/* 1. A skid filmed at 20 and at 240 frames a second throws up the same
      dust, and at 20 it is not beaded: births fall at as many distinct
      instants, and no more than a stride apart along the path. */
const runs = {};
for (const fps of [20, 240]) {
  const { particles, born } = make();
  const snap = createSnapshot();
  const frame = { dt: 1 / fps, time: 0, snap, mode: 'playing', reducedMotion: false, timeScale: 1 };
  for (let k = 1; k <= 2 * fps; k++) {
    skid(snap, k / fps, 12);
    particles.update(frame);
  }
  const dust = born().filter((p) => p.fall === 0);
  const zs = dust.map((p) => p.z).sort((a, b) => a - b);
  let gap = 0;
  for (let i = 1; i < zs.length; i++) gap = Math.max(gap, zs[i] - zs[i - 1]);
  runs[fps] = { count: dust.length, instants: new Set(dust.map((p) => p.t)).size, gap };
}
assert.ok(Math.abs(runs[20].count - runs[240].count) <= 0.05 * runs[240].count, `the same dust at 20 and 240 fps (${runs[20].count} vs ${runs[240].count})`);
assert.ok(runs[20].instants >= 0.9 * runs[20].count, `20 fps: ${runs[20].instants} birth instants for ${runs[20].count} puffs`);
assert.ok(runs[20].gap < 12 / 20, `20 fps: dust ${runs[20].gap.toFixed(2)} m apart at worst, against a ${(12 / 20).toFixed(2)} m frame`);
checks += 3;

/* 2. In slow motion particles age with the world: a second drawn at
      timeScale 0.35 is 0.35 s of their life. A paused frame emits nothing. */
{
  const { particles, mesh, born } = make();
  const snap = createSnapshot();
  const frame = { dt: 1 / 60, time: 0, snap, mode: 'crash', reducedMotion: false, timeScale: 0.35 };
  for (let k = 1; k <= 60; k++) particles.update(frame);
  assert.ok(Math.abs(mesh.material.uniforms.uNow.value - 0.35) < 1e-6, `slow motion: ${mesh.material.uniforms.uNow.value.toFixed(3)} s of particle time in a drawn second`);
  frame.dt = 0;
  frame.timeScale = 1;
  skid(snap, 1, 12);
  for (let k = 1; k <= 60; k++) particles.update(frame);
  assert.equal(born().length, 0, 'a paused frame emits nothing');
  checks += 2;
}

/* 3. A crash: twenty hard blows. Those landing together in one spot share a
      cloud; the crash as a whole raises at most its budget of small, thin
      puffs; and once the bike is back on the trail the next crash has its own. */
{
  const { particles, born } = make();
  const snap = createSnapshot();
  const frame = { dt: 1 / 60, time: 0, snap, mode: 'crash', reducedMotion: false, timeScale: 1 };
  snap.mode = 2;
  particles.update(frame);
  for (let n = 0; n < 6; n++) particles.emit('impact', 0.15 * n, slope(0), 0, 0, 0, 0, 1);
  const together = born().filter((p) => p.fall === 0).length;
  assert.ok(together > 0 && together <= PARTICLES.impact.puffs, `six blows in one spot raise ${together} puffs`);
  for (let n = 0; n < 20; n++) {
    particles.update(frame);
    particles.emit('impact', 0, slope(3 * n), 3 * n, 0, 0, 0, 1);
  }
  const dust = born().filter((p) => p.fall === 0);
  const { cloud, budget } = PARTICLES.impact;
  assert.ok(dust.length <= budget, `a crash raises ${dust.length} puffs, at most ${budget}`);
  assert.ok(dust.every((p) => p.size <= cloud.size[0] * 1.2 + 1e-6 && p.alpha <= cloud.alpha * 1.3 + 1e-6 && p.life <= cloud.life[1] + 1e-6),
    'crash dust is small, thin and short-lived');
  assert.ok(born().length - dust.length >= 20, 'most of what a crash throws is clods');
  snap.mode = 0;
  frame.mode = 'playing';
  particles.update(frame);
  snap.mode = 2;
  particles.update(frame);
  const before = born().filter((p) => p.fall === 0).length;
  particles.emit('impact', 0, slope(200), 200, 0, 0, 0, 1);
  assert.ok(born().filter((p) => p.fall === 0).length > before, 'the next crash has dust of its own');
  checks += 5;
}

console.log(`particles-check: ok (${checks} checks)`);
