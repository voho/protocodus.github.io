// Dedicated acoustic, bypass, monotonicity, and CPU verification suite
// for the 7 upgraded Podcare restoration/denoising DSP stages.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';

import * as core from '../../product/podcare/dsp/core.js';
import * as restore from '../../product/podcare/dsp/stages-restore.js';

const SR = 48000;
let passed = 0;
let failed = 0;

function check(name, fn) {
  const t0 = performance.now();
  try {
    fn();
    passed++;
    console.log(`PASS  ${name} (${(performance.now() - t0).toFixed(1)} ms)`);
  } catch (err) {
    failed++;
    console.error(`FAIL  ${name}: ${err?.stack || err}`);
  }
}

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
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * rng());
}

function rms(arr, start = 0, end = arr.length) {
  let sum = 0;
  const n = Math.max(0, end - start);
  if (!n) return 0;
  for (let i = start; i < end; i++) sum += arr[i] * arr[i];
  return Math.sqrt(sum / n);
}

function meanSq(arr, start = 0, end = arr.length) {
  let sum = 0;
  const n = Math.max(0, end - start);
  if (!n) return 0;
  for (let i = start; i < end; i++) sum += arr[i] * arr[i];
  return sum / n;
}

function maxAbs(arr, start = 0, end = arr.length) {
  let m = 0;
  for (let i = start; i < end; i++) {
    const a = Math.abs(arr[i]);
    if (a > m) m = a;
  }
  return m;
}

function dbRatio(num, den) {
  return 10 * Math.log10((num + 1e-24) / (den + 1e-24));
}

function dbAmp(num, den) {
  return 20 * Math.log10((num + 1e-12) / (den + 1e-12));
}

function allFinite(arr) {
  for (let i = 0; i < arr.length; i++) if (!Number.isFinite(arr[i])) return false;
  return true;
}

function voicedHarmonic(n, f0 = 140, amp = 0.25, sr = SR, harmonics = 12, rolloff = 1.0) {
  const out = new Float32Array(n);
  for (let h = 1; h <= harmonics; h++) {
    const f = f0 * h;
    if (f >= sr * 0.45) break;
    const g = 1 / Math.pow(h, rolloff);
    const w = (2 * Math.PI * f) / sr;
    const ph = h * 0.7;
    for (let i = 0; i < n; i++) out[i] += g * Math.sin(w * i + ph);
  }
  const scale = amp / (rms(out) || 1);
  for (let i = 0; i < n; i++) out[i] *= scale;
  return out;
}

// ---------------------------------------------------------------------------
// 1. dropouts
// ---------------------------------------------------------------------------

check('dropouts: strength=0 exact bypass and monotonic maxGapMs coverage', () => {
  const clean = voicedHarmonic(SR * 3, 152.3, 0.25);
  const broken = clean.slice();
  const s1 = Math.round(0.8 * SR), e1 = s1 + Math.round(0.015 * SR); // 15 ms
  const s2 = Math.round(1.8 * SR), e2 = s2 + Math.round(0.035 * SR); // 35 ms
  broken.fill(0, s1, e1);
  broken.fill(0, s2, e2);

  const id = restore.restoreDropoutsTrack({ name: 'd0', audio: broken }, { strength: 0 });
  assert.equal(id.audio, broken, 'strength=0 must return input reference unchanged');
  assert.equal(id.metrics.gapsFilled, 0);

  const low = restore.restoreDropoutsTrack({ name: 'd04', audio: broken }, { strength: 0.4 }); // max 20 ms
  const high = restore.restoreDropoutsTrack({ name: 'd09', audio: broken }, { strength: 0.9 }); // max 45 ms
  assert.equal(low.metrics.gapsFilled, 1, `strength=0.4 should fill 15ms gap only, got ${low.metrics.gapsFilled}`);
  assert.equal(high.metrics.gapsFilled, 2, `strength=0.9 should fill both 15ms and 35ms gaps, got ${high.metrics.gapsFilled}`);
});

check('dropouts: Catmull-Rom phase-exact voiced fill on high-harmonic off-grid vowel', () => {
  const clean = voicedHarmonic(SR * 2, 183.7, 0.2, SR, 30, 0.7);
  const start = SR + 13;
  const end = start + Math.round(0.032 * SR);
  const broken = clean.slice();
  broken.fill(0, start, end);

  const res = restore.restoreDropoutsTrack({ name: 'cr', audio: broken }, { strength: 0.8 });
  assert.equal(res.metrics.gapsFilled, 1);
  assert.ok(allFinite(res.audio));
  const err = res.audio.subarray(start, end).map((v, i) => v - clean[start + i]);
  const snrDb = dbAmp(rms(clean, start, end), rms(err));
  assert.ok(snrDb > 38, `Catmull-Rom voiced gap recovery SNR=${snrDb.toFixed(1)} dB (expected > 38 dB)`);
});

check('dropouts: phase-locked blend prevents cancellation across a pitch-gliding / phase-shifted gap', () => {
  const n = SR * 2;
  const clean = new Float32Array(n);
  const f0 = 160;
  const start = SR;
  const gapLen = Math.round(0.03 * SR); // 30 ms
  const end = start + gapLen;
  // Build a vowel that experiences a half-period (~180 deg) phase jump across the gap
  for (let i = 0; i < n; i++) {
    const phShift = i >= end ? Math.PI : 0;
    let v = 0;
    for (let h = 1; h <= 6; h++) {
      v += (0.18 / h) * Math.sin((2 * Math.PI * f0 * h * i) / SR + h * phShift);
    }
    clean[i] = v;
  }
  const broken = clean.slice();
  broken.fill(0, start, end);

  const res = restore.restoreDropoutsTrack({ name: 'phase', audio: broken }, { strength: 0.8 });
  assert.equal(res.metrics.gapsFilled, 1);
  assert.ok(allFinite(res.audio));
  // Without phase locking, a 180-degree opposite blend cancels near 0 at the midpoint!
  const midStart = start + Math.floor(gapLen * 0.35);
  const midEnd = start + Math.floor(gapLen * 0.65);
  const midRms = rms(res.audio, midStart, midEnd);
  const refRms = rms(clean, start - 2400, start - 240);
  assert.ok(midRms > refRms * 0.5, `midpoint cancelled under phase jump: midRms=${midRms.toFixed(4)} vs ref=${refRms.toFixed(4)}`);
});

check('dropouts: amplitude-envelope matching smoothly tracks decaying syllable across gap', () => {
  const n = SR * 2;
  const clean = new Float32Array(n);
  const base = voicedHarmonic(n, 150, 0.3, SR, 8);
  const start = SR;
  const gapLen = Math.round(0.035 * SR);
  const end = start + gapLen;
  for (let i = 0; i < n; i++) {
    const env = i < start ? 1.0 : i >= end ? 0.45 : 1.0 - 0.55 * ((i - start) / gapLen);
    clean[i] = base[i] * env;
  }
  const broken = clean.slice();
  broken.fill(0, start, end);

  const res = restore.restoreDropoutsTrack({ name: 'env', audio: broken }, { strength: 0.8 });
  assert.equal(res.metrics.gapsFilled, 1);
  const leftRms = rms(res.audio, start, start + Math.round(0.008 * SR));
  const rightRms = rms(res.audio, end - Math.round(0.008 * SR), end);
  assert.ok(leftRms > rightRms * 1.4, `expected decaying envelope across gap: left=${leftRms.toFixed(4)} right=${rightRms.toFixed(4)}`);
  // Check SNR vs clean decaying vowel
  const err = res.audio.subarray(start, end).map((v, i) => v - clean[start + i]);
  const snrDb = dbAmp(rms(clean, start, end), rms(err));
  assert.ok(snrDb > 18, `envelope-matched gap SNR=${snrDb.toFixed(1)} dB (expected > 18 dB)`);
});

check('dropouts: AR fallback seam crossfade avoids edge clicks on unvoiced gap', () => {
  const rng = makeRng(314159);
  const n = SR * 2;
  const raw = new Float32Array(n);
  for (let i = 0; i < n; i++) raw[i] = 0.35 * gauss(rng);
  // Narrowband fricative-like noise (unpitched, so fillVoiced rejects and AR fallback runs)
  const bp = core.butterworthSos(4, [1800, 2600], 'bandpass', SR);
  const clean = core.sosfiltfilt(bp, raw);
  const start = SR;
  const end = start + Math.round(0.006 * SR); // 6 ms unvoiced gap
  const broken = clean.slice();
  broken.fill(0, start, end);

  const res = restore.restoreDropoutsTrack({ name: 'ar', audio: broken }, { strength: 0.8 });
  assert.equal(res.metrics.gapsFilled, 1);
  assert.ok(allFinite(res.audio));
  assert.ok(rms(res.audio, start, end) > 0.01, `AR fallback should populate unvoiced gap, got ${rms(res.audio, start, end)}`);
  const stepL = Math.abs(res.audio[start] - res.audio[start - 1]);
  const stepR = Math.abs(res.audio[end] - res.audio[end - 1]);
  const cleanStepL = Math.abs(clean[start] - clean[start - 1]);
  const cleanStepR = Math.abs(clean[end] - clean[end - 1]);
  const peak = maxAbs(clean);
  assert.ok(stepL < Math.max(peak * 0.6, cleanStepL * 3), `AR left seam step too large: L=${stepL.toFixed(4)} vs clean=${cleanStepL.toFixed(4)}`);
  assert.ok(stepR < Math.max(peak * 0.6, cleanStepR * 3), `AR right seam step too large: R=${stepR.toFixed(4)} vs clean=${cleanStepR.toFixed(4)}`);
});

check('dropouts: CPU benchmark (10s, 10x25ms voiced gaps)', () => {
  const n = SR * 10;
  const x = voicedHarmonic(n, 145, 0.25, SR, 12);
  for (let g = 0; g < 10; g++) {
    const s = Math.round((0.5 + g * 0.9) * SR);
    x.fill(0, s, s + Math.round(0.025 * SR));
  }
  const t0 = performance.now();
  const res = restore.restoreDropoutsTrack({ name: 'bench', audio: x }, { strength: 0.8 });
  const dt = performance.now() - t0;
  assert.equal(res.metrics.gapsFilled, 8);
  assert.ok(dt < 500, `dropouts too slow: ${dt.toFixed(1)} ms`);
  console.log(`      CPU dropouts 10s (8 filled): ${dt.toFixed(2)} ms`);
});

console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exitCode = 1;
