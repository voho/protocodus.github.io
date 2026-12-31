// Dedicated acoustic, bypass, monotonicity, and CPU verification suite for Podcare polish stages.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';

import * as core from '../../product/podcare/dsp/core.js';
import * as polish from '../../product/podcare/dsp/stages-polish.js';

const SR = 48000;

function makeRng(seed = 2026) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gauss(rng) {
  const u1 = Math.max(1e-12, rng());
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

function rms(arr, start = 0, end = arr.length) {
  let sum = 0;
  const n = Math.max(0, end - start);
  if (n === 0) return 0;
  for (let i = start; i < end; i++) sum += arr[i] * arr[i];
  return Math.sqrt(sum / n);
}

function dbAmp(num, den) {
  return 20 * Math.log10((num + 1e-12) / (den + 1e-12));
}

function allFinite(arr) {
  for (let i = 0; i < arr.length; i++) if (!Number.isFinite(arr[i])) return false;
  return true;
}

function sine(n, freq, amp = 0.25, sr = SR) {
  const out = new Float32Array(n);
  const w = (2 * Math.PI * freq) / sr;
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin(w * i);
  return out;
}

function voicedHarmonic(n, f0 = 150, amp = 0.25, sr = SR, harmonics = 12) {
  const out = new Float32Array(n);
  for (let h = 1; h <= harmonics; h++) {
    const f = f0 * h;
    if (f >= sr * 0.45) break;
    const g = 1 / h;
    const w = (2 * Math.PI * f) / sr;
    for (let i = 0; i < n; i++) out[i] += g * Math.sin(w * i + h * 0.7);
  }
  const r = rms(out) || 1;
  const scale = amp / r;
  for (let i = 0; i < n; i++) out[i] *= scale;
  return out;
}

function bandRms(arr, lo, hi, start = 0, end = arr.length) {
  const seg = arr.subarray(start, end);
  const sos = core.butterworthSos(4, [lo, hi], 'bandpass', SR);
  return rms(core.sosfiltfilt(sos, seg));
}

let passed = 0;
const failures = [];
function check(name, fn) {
  const t0 = performance.now();
  try {
    fn();
    console.log(`PASS  ${name} (${(performance.now() - t0).toFixed(1)} ms)`);
    passed++;
  } catch (err) {
    console.error(`FAIL  ${name}: ${err.message}`);
    failures.push({ name, error: err });
  }
}

// ---------------------------------------------------------------------------
// 1. declick: 50% overlap, dual-band localized ducking, gap interpolation
// ---------------------------------------------------------------------------

check('declick: strength 0 exact bypass and monotonic attenuation', () => {
  const rng = makeRng(101);
  const x = new Float32Array(SR * 3);
  x.set(voicedHarmonic(SR, 160, 0.25), Math.round(0.2 * SR));
  x.set(voicedHarmonic(SR, 160, 0.25), Math.round(1.8 * SR));
  for (let i = 0; i < x.length; i++) x[i] += 0.0004 * gauss(rng);
  const cAt = Math.round(1.4 * SR);
  for (let i = 0; i < 64; i++) x[cAt + i] += 0.12 * Math.sin((Math.PI * i) / 64) * Math.sin((2 * Math.PI * 2200 * i) / SR);

  const b0 = polish.declickTrack({ name: 't', audio: x }, core.normalizeConfig({ strength: 0 }));
  assert.equal(b0.audio, x, 'strength 0 must return exact same Float32Array reference');
  assert.equal(b0.metrics.removedClicks, 0);

  const levels = [0.2, 0.5, 0.8, 1.0].map((s) => {
    const res = polish.declickTrack({ name: 't', audio: x }, core.normalizeConfig({ strength: s }));
    assert.ok(allFinite(res.audio));
    return rms(res.audio, cAt, cAt + 64);
  });
  for (let i = 1; i < levels.length; i++) {
    assert.ok(levels[i] <= levels[i - 1] + 1e-6, `declick not monotonic: ${levels.join(', ')}`);
  }
  assert.ok(dbAmp(levels[3], rms(x, cAt, cAt + 64)) < -10.0, 'gap click interpolation should cut >10 dB');
});

check('declick: dual-band tames 2.2 kHz mouth thock without dulling 5 kHz air, and catches boundary-straddling snap', () => {
  const rng = makeRng(102);
  const x = new Float32Array(SR * 3);
  const vowel = voicedHarmonic(SR, 170, 0.22, SR, 8);
  // Add steady 5.5 kHz brightness over the vowel so we verify low-mid ducking preserves treble.
  const air = sine(SR, 5500, 0.015);
  for (let i = 0; i < SR; i++) x[Math.round(0.3 * SR) + i] = vowel[i] + air[i];
  for (let i = 0; i < x.length; i++) x[i] += 0.0004 * gauss(rng);

  // Low-mid 2.2 kHz mouth thock riding on the vowel, intentionally straddling a 64-sample boundary.
  const thockAt = Math.round(0.75 * SR) - (Math.round(0.75 * SR) % 64) + 52;
  const thockLen = 48; // 1 ms
  for (let i = 0; i < thockLen; i++) {
    x[thockAt + i] += 0.22 * Math.sin((Math.PI * i) / thockLen) * Math.sin((2 * Math.PI * 2200 * i) / SR);
  }
  // Isolated 1 ms gap snap straddling a 64-sample boundary.
  const snapAt = Math.round(2.1 * SR) - (Math.round(2.1 * SR) % 64) + 48;
  for (let i = 0; i < 48; i++) {
    x[snapAt + i] += 0.10 * Math.sin((Math.PI * i) / 48) * Math.sin((2 * Math.PI * 4200 * i) / SR);
  }

  const res = polish.declickTrack({ name: 'dual', audio: x }, core.normalizeConfig({ strength: 1.0 }));
  assert.ok(allFinite(res.audio));
  assert.equal(res.metrics.removedClicks, 2, res.log);

  // 2.2 kHz thock reduced significantly while 5.5 kHz steady air stays virtually untouched.
  const thockBefore = bandRms(x, 1600, 3200, thockAt - 200, thockAt + 248);
  const thockAfter = bandRms(res.audio, 1600, 3200, thockAt - 200, thockAt + 248);
  assert.ok(dbAmp(thockAfter, thockBefore) < -3.0, `low-mid thock reduction ${dbAmp(thockAfter, thockBefore).toFixed(2)} dB`);
  const airBefore = bandRms(x, 4800, 6200, thockAt - 200, thockAt + 248);
  const airAfter = bandRms(res.audio, 4800, 6200, thockAt - 200, thockAt + 248);
  assert.ok(Math.abs(dbAmp(airAfter, airBefore)) < 0.8, `low-mid thock ducking altered 5.5 kHz air by ${dbAmp(airAfter, airBefore).toFixed(2)} dB`);

  // Isolated gap click cleanly interpolated (>12 dB reduction).
  const snapDrop = dbAmp(rms(res.audio, snapAt, snapAt + 48), rms(x, snapAt, snapAt + 48));
  assert.ok(snapDrop < -12.0, `isolated gap snap reduction ${snapDrop.toFixed(2)} dB`);
});

// ---------------------------------------------------------------------------
// 2. deess: 3 overlapping sub-bands, centroid protection, program-dependent release
// ---------------------------------------------------------------------------

check('deess: strength 0 exact bypass and monotonic attenuation', () => {
  const n = SR * 2;
  const x = new Float32Array(n);
  x.set(sine(Math.round(0.8 * SR), 400, 0.25), 0);
  x.set(sine(Math.round(0.3 * SR), 7000, 0.28), SR);

  const b0 = polish.deessTrack({ name: 't', audio: x }, core.normalizeConfig({ strength: 0 }));
  assert.equal(b0.audio, x, 'strength 0 must return exact same reference');
  assert.equal(b0.metrics.sibilantBlocks, 0);

  const levels = [0.25, 0.5, 0.8, 1.0].map((s) => {
    const res = polish.deessTrack({ name: 't', audio: x }, core.normalizeConfig({ strength: s }));
    assert.ok(allFinite(res.audio));
    return rms(res.audio, SR + 2000, SR + Math.round(0.3 * SR) - 2000);
  });
  for (let i = 1; i < levels.length; i++) {
    assert.ok(levels[i] <= levels[i - 1] + 1e-5, `deess not monotonic: ${levels.join(', ')}`);
  }
  assert.ok(dbAmp(levels[3], rms(x, SR + 2000, SR + Math.round(0.3 * SR) - 2000)) < -6.0);
});

check('deess: sub-band independence tames 5.2 kHz sh without dulling 8.8 kHz air, protects bright vowels', () => {
  const n = SR * 3;
  const x = new Float32Array(n);
  // Loud voiced body reference [0..1.0s]
  x.set(voicedHarmonic(SR, 150, 0.25, SR, 10), 0);
  // Bright vowel with a strong low body + mild 5.2 kHz harmonic [1.0..1.5s]
  const vowel = voicedHarmonic(Math.round(0.5 * SR), 220, 0.25, SR, 8);
  const brightH = sine(Math.round(0.5 * SR), 5200, 0.06);
  for (let i = 0; i < vowel.length; i++) x[SR + i] = vowel[i] + brightH[i];
  // Simultaneous harsh 5.2 kHz "sh" + mild 8.8 kHz air [1.7..2.1s]
  const shStart = Math.round(1.7 * SR);
  const shLen = Math.round(0.4 * SR);
  const sh = sine(shLen, 5200, 0.42);
  const mildAir = sine(shLen, 8800, 0.04);
  for (let i = 0; i < shLen; i++) x[shStart + i] = sh[i] + mildAir[i];

  const res = polish.deessTrack({ name: 'sub', audio: x }, core.normalizeConfig({ strength: 0.95 }));
  assert.ok(allFinite(res.audio));
  assert.equal(res.metrics.subbands, 3);

  // 5.2 kHz harsh "sh" strongly tamed.
  const shDrop = dbAmp(
    bandRms(res.audio, 4700, 5700, shStart + 3000, shStart + shLen - 3000),
    bandRms(x, 4700, 5700, shStart + 3000, shStart + shLen - 3000)
  );
  assert.ok(shDrop < -5.0, `5.2 kHz sh drop ${shDrop.toFixed(2)} dB`);

  // Co-occurring mild 8.8 kHz air is untouched by the 5.2 kHz sub-band cut!
  const airShift = Math.abs(dbAmp(
    bandRms(res.audio, 8200, 9400, shStart + 3000, shStart + shLen - 3000),
    bandRms(x, 8200, 9400, shStart + 3000, shStart + shLen - 3000)
  ));
  assert.ok(airShift < 0.8, `8.8 kHz air shifted by ${airShift.toFixed(2)} dB during 5.2 kHz de-ess`);

  // Bright vowel harmonic protected by centroid guard.
  const vShift = Math.abs(dbAmp(
    bandRms(res.audio, 4700, 5700, SR + 3000, Math.round(1.5 * SR) - 3000),
    bandRms(x, 4700, 5700, SR + 3000, Math.round(1.5 * SR) - 3000)
  ));
  assert.ok(vShift < 1.2, `bright vowel 5.2 kHz over-attenuated by ${vShift.toFixed(2)} dB`);
});

check('deess: program-dependent release recovers faster after short spike than sustained sibilant', () => {
  const n = SR * 3;
  const x = new Float32Array(n);
  x.set(voicedHarmonic(Math.round(0.6 * SR), 150, 0.25), 0);
  // Short 20 ms sibilant spike followed by 7 kHz tail probe
  const p1 = Math.round(0.8 * SR);
  const s1Len = Math.round(0.02 * SR);
  x.set(sine(s1Len, 7000, 0.30), p1);
  x.set(sine(Math.round(0.08 * SR), 7000, 0.04), p1 + s1Len);
  // Long 250 ms sustained sibilant followed by identical 7 kHz tail probe
  const p2 = Math.round(1.5 * SR);
  const s2Len = Math.round(0.25 * SR);
  x.set(sine(s2Len, 7000, 0.30), p2);
  x.set(sine(Math.round(0.08 * SR), 7000, 0.04), p2 + s2Len);

  const res = polish.deessTrack({ name: 'rel', audio: x }, core.normalizeConfig({ strength: 0.95 }));
  // Measure attenuation in the [15..35 ms] window right after each sibilant ends.
  const tailDrop1 = dbAmp(rms(res.audio, p1 + s1Len + 720, p1 + s1Len + 1680), rms(x, p1 + s1Len + 720, p1 + s1Len + 1680));
  const tailDrop2 = dbAmp(rms(res.audio, p2 + s2Len + 720, p2 + s2Len + 1680), rms(x, p2 + s2Len + 720, p2 + s2Len + 1680));
  assert.ok(tailDrop1 > tailDrop2 + 0.5, `short spike should recover faster than sustained S (${tailDrop1.toFixed(2)} vs ${tailDrop2.toFixed(2)} dB)`);
});

console.log(`\npolish-check: ${passed} passed, ${failures.length} failed`);
if (failures.length > 0) process.exit(1);
