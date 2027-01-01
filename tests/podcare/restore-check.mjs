// Dedicated acoustic, bypass, monotonicity, and CPU verification suite
// for the 7 upgraded Podcare restoration/denoising DSP stages.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';

import * as core from '../../product/podcare/dsp/core.js';
import * as restore from '../../product/podcare/dsp/stages-restore.js';
import { adaptiveLevelEnvelope, applyLevelEnvelope } from '../../product/podcare/dsp/denoise-mix.js';
import { codecEdge, restoreDetail } from '../../product/podcare/dsp/voice-detail.js';
import { estimateSubbandT60 } from '../../product/podcare/dsp/recording.js';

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

// ---------------------------------------------------------------------------
// 2. repair (stabilized Janssen AR declipping + soft-clip + LPC declick + HPF)
// ---------------------------------------------------------------------------

check('repair: strength=0 exact bypass and monotonic mix scaling', () => {
  const n = SR * 2;
  const x = voicedHarmonic(n, 140, 0.35, SR, 16);
  for (let i = 0; i < n; i++) x[i] += 0.25 * Math.sin((2 * Math.PI * 30 * i) / SR);
  const id = restore.repairTrack({ name: 'r0', audio: x }, { strength: 0, hpfHz: 80, declip: true });
  assert.equal(id.audio, x, 'strength=0 must return exact input reference');

  const r20 = restore.repairTrack({ name: 'r20', audio: x }, { strength: 0.2, hpfHz: 80, declip: false });
  const r60 = restore.repairTrack({ name: 'r60', audio: x }, { strength: 0.6, hpfHz: 80, declip: false });
  const r100 = restore.repairTrack({ name: 'r100', audio: x }, { strength: 1.0, hpfHz: 80, declip: false });
  assert.ok(r20.metrics.mix < r60.metrics.mix && r60.metrics.mix <= r100.metrics.mix);
  assert.ok(rms(r20.audio, SR / 4, n - SR / 4) > rms(r60.audio, SR / 4, n - SR / 4));
  assert.ok(rms(r60.audio, SR / 4, n - SR / 4) > rms(r100.audio, SR / 4, n - SR / 4));
});

check('repair: zero false declips on clean sines, noisy sine, and clean speech', () => {
  const rng = makeRng(777);
  const cfg = core.normalizeConfig({ strength: 0.9, hpfHz: 0, declip: true });
  for (const f of [60, 120, 300, 1000]) {
    const s = Float32Array.from({ length: SR }, (_, i) => 0.7 * Math.sin((2 * Math.PI * f * i) / SR + 0.31));
    const out = restore.repairTrack({ name: `s${f}`, audio: s }, cfg);
    assert.equal(out.metrics.clipsRepaired, 0, `false clip on clean ${f} Hz sine`);
  }
  const noisy = Float32Array.from({ length: SR * 2 }, (_, i) => 0.2 * Math.sin((2 * Math.PI * 440 * i) / SR) + 0.005 * gauss(rng));
  const outN = restore.repairTrack({ name: 'ns', audio: noisy }, cfg);
  assert.equal(outN.metrics.clipsRepaired, 0, 'false clip on clean noisy 440 Hz sine');
  assert.ok(dbRatio(meanSq(outN.audio.map((v, i) => v - noisy[i])), meanSq(noisy)) < -90);

  const cleanVoice = voicedHarmonic(SR * 2, 140, 0.3, SR, 20, 0.9);
  const outV = restore.repairTrack({ name: 'cv', audio: cleanVoice }, cfg);
  assert.equal(outV.metrics.clipsRepaired, 0, 'false clip on clean voice');
});

check('repair: soft-clip shoulder declipping recovers tanh/cubic-saturated voice peaks', () => {
  const cfg = core.normalizeConfig({ strength: 0.9, hpfHz: 0, declip: true });
  const rng = makeRng(101);
  const clean = new Float32Array(SR);
  for (let h = 1; h <= 30; h++) {
    const f = 140 * h;
    const g = 0.3 / h + 1 / (1 + ((f - 700) / 150) ** 2) + 0.5 / (1 + ((f - 1200) / 200) ** 2);
    for (let i = 0; i < clean.length; i++) clean[i] += 0.1 * g * Math.sin((2 * Math.PI * f * i) / SR + h * h);
  }
  for (let i = 0; i < clean.length; i++) clean[i] += 0.001 * gauss(rng);
  const peak = maxAbs(clean);
  const tanhDrive = 4.0;
  const soft = clean.map((v) => (peak * Math.tanh((tanhDrive * v) / peak)) / Math.tanh(tanhDrive));
  const res = restore.repairTrack({ name: 'soft-tanh', audio: soft }, cfg);
  assert.ok(allFinite(res.audio));
  assert.ok(res.metrics.clipsRepaired > 20, `expected soft-clip detections, got ${res.metrics.clipsRepaired}`);
  // Rebuilt peaks should be strictly taller/closer to unclipped peak than soft-clipped plateaus
  assert.ok(maxAbs(res.audio) > maxAbs(soft) * 1.02, 'soft-clip peaks were not lifted outward');

  const cubic = clean.map((v) => {
    const u = Math.max(-1, Math.min(1, (1.4 * v) / peak));
    return peak * (u - (u * u * u) / 3) * 1.5;
  });
  const resC = restore.repairTrack({ name: 'soft-cubic', audio: cubic }, cfg);
  assert.ok(allFinite(resC.audio));
  assert.ok(resC.metrics.clipsRepaired > 20, `expected cubic soft-clip detections, got ${resC.metrics.clipsRepaired}`);
});

check('repair: stabilized Janssen AR declipping + LPC declicking + CPU benchmark', () => {
  const n = SR * 4;
  const clean = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let v = 0;
    for (let h = 1; h <= 20; h++) v += (0.2 / h) * Math.sin((2 * Math.PI * 140 * h * i) / SR + h * 0.7);
    clean[i] = v;
  }
  const peak = maxAbs(clean);
  const limit = peak * 0.6;
  const damaged = clean.map((v) => Math.max(-limit, Math.min(limit, v)));
  for (let c = 0; c < 3; c++) damaged[24000 + c * 50000] = 0.9;

  const t0 = performance.now();
  const res = restore.repairTrack({ name: 'bench', audio: damaged }, { strength: 0.8, hpfHz: 80, declip: true });
  const dt = performance.now() - t0;
  assert.ok(allFinite(res.audio));
  assert.ok(res.metrics.clipsRepaired > 20, `expected hard clips repaired, got ${res.metrics.clipsRepaired}`);
  assert.ok(res.metrics.clicksRepaired >= 3, `expected clicks repaired, got ${res.metrics.clicksRepaired}`);
  assert.ok(dt < 3000, `repair too slow: ${dt.toFixed(1)} ms`);
  console.log(`      CPU repair 4s (clips=${res.metrics.clipsRepaired}, clicks=${res.metrics.clicksRepaired}): ${dt.toFixed(2)} ms`);
});

// ---------------------------------------------------------------------------
// 3. dehum (golden-section sub-bin fitSteady, polar bridging, MAX_HZ=1800, mainsHz)
// ---------------------------------------------------------------------------

check('dehum: strength=0 exact bypass and monotonic attenuation', () => {
  const n = SR * 4;
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    for (let k = 1; k <= 6; k++) x[i] += (0.06 / Math.sqrt(k)) * Math.sin((2 * Math.PI * 50 * k * i) / SR + k);
  }
  const id = restore.dehumTrack({ name: 'h0', audio: x }, { strength: 0 });
  assert.equal(id.audio, x, 'strength=0 must return exact input reference');

  const r3 = restore.dehumTrack({ name: 'h3', audio: x }, { strength: 0.3 });
  const r9 = restore.dehumTrack({ name: 'h9', audio: x }, { strength: 0.9 });
  assert.ok(rms(r3.audio) > rms(r9.audio), `expected monotonic reduction: s=0.3 rms=${rms(r3.audio)} vs s=0.9 rms=${rms(r9.audio)}`);
});

check('dehum: mainsHz override locks 50/60 Hz detection and auto=0 detects either', () => {
  const n = SR * 4;
  const hum60 = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    for (let k = 1; k <= 6; k++) hum60[i] += (0.05 / Math.sqrt(k)) * Math.sin((2 * Math.PI * 60 * k * i) / SR + k * 0.3);
  }
  const locked50 = restore.dehumTrack({ name: 'l50', audio: hum60 }, { strength: 0.9, stageOverrides: { dehum: { mainsHz: 50 } } });
  assert.equal(locked50.metrics.f0, null, 'mainsHz=50 must ignore pure 60 Hz hum');
  const locked60 = restore.dehumTrack({ name: 'l60', audio: hum60 }, { strength: 0.9, stageOverrides: { dehum: { mainsHz: 60 } } });
  assert.ok(Math.abs(locked60.metrics.f0 - 60) < 0.2, `mainsHz=60 should lock ~60 Hz, got ${locked60.metrics.f0}`);
  const auto = restore.dehumTrack({ name: 'auto', audio: hum60 }, { strength: 0.9, stageOverrides: { dehum: { mainsHz: 0 } } });
  assert.ok(Math.abs(auto.metrics.f0 - 60) < 0.2, `mainsHz=0 should auto-detect 60 Hz, got ${auto.metrics.f0}`);
});

check('dehum: 30s off-bin 50.03 Hz hum reaches 20 harmonics / 1800 Hz with golden-section sub-bin lock', () => {
  const n = SR * 30;
  const hum = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    for (let k = 1; k <= 20; k++) {
      hum[i] += (0.04 / Math.sqrt(k)) * Math.sin((2 * Math.PI * 50.03 * k * i) / SR + k * 0.4);
    }
  }
  const t0 = performance.now();
  const res = restore.dehumTrack({ name: 'offbin30s', audio: hum }, { strength: 1.0, stageOverrides: { dehum: { maxHarmonics: 20 } } });
  const dt = performance.now() - t0;
  assert.ok(allFinite(res.audio));
  assert.equal(res.metrics.harmonics.length, 20, `expected 20 harmonics tracked, got ${res.metrics.harmonics.length}`);
  const redDb = dbRatio(meanSq(hum), meanSq(res.audio));
  assert.ok(redDb > 22, `expected > 22 dB sub-bin reduction over 30 s, got ${redDb.toFixed(2)} dB`);
  assert.ok(dt < 2000, `dehum 30s too slow: ${dt.toFixed(1)} ms`);
  console.log(`      CPU dehum 30s 50.03Hz (20h): ${dt.toFixed(2)} ms, reduction ${redDb.toFixed(2)} dB`);
});

check('dehum: polar bridging handles drifting hum with masked speech gaps cleanly', () => {
  const rng = makeRng(404);
  const n = SR * 12;
  const speech = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const on = (i % SR) < SR * 0.45 ? 1 : 0;
    speech[i] = 0.001 * gauss(rng) + on * 0.18 * Math.sin((2 * Math.PI * (165 + 35 * Math.sin(3 * i / SR)) * i) / SR);
  }
  const mix = speech.slice();
  let ph = 0;
  for (let i = 0; i < n; i++) {
    ph += (2 * Math.PI * (50.0 + 0.12 * Math.sin((2 * Math.PI * i) / (n * 0.8)))) / SR;
    for (let k = 1; k <= 8; k++) mix[i] += (0.025 / Math.sqrt(k)) * Math.sin(ph * k);
  }
  const res = restore.dehumTrack({ name: 'polar', audio: mix }, { strength: 0.9 });
  assert.ok(allFinite(res.audio));
  const errIn = meanSq(mix.map((v, i) => v - speech[i]));
  const errOut = meanSq(res.audio.map((v, i) => v - speech[i]));
  const redDb = dbRatio(errIn, errOut);
  assert.ok(redDb > 10.5, `polar-bridged drifting hum reduction ${redDb.toFixed(2)} dB (expected > 10.5 dB)`);
});

// ---------------------------------------------------------------------------
// 4. dethump (10 ms lookahead, adaptive release, baritone protection, lowHz)
// ---------------------------------------------------------------------------

check('dethump: strength=0 exact bypass and monotonic burst reduction', () => {
  const n = SR * 4;
  const x = voicedHarmonic(n, 140, 0.15, SR, 12);
  const s = Math.round(1.5 * SR), len = Math.round(0.05 * SR);
  for (let i = 0; i < len; i++) x[s + i] += 0.7 * Math.sin((Math.PI * i) / len) * Math.sin((2 * Math.PI * 75 * i) / SR);

  const id = restore.dethumpTrack({ name: 'dt0', audio: x }, { strength: 0 });
  assert.equal(id.audio, x, 'strength=0 must return exact input reference');

  const r3 = restore.dethumpTrack({ name: 'dt3', audio: x }, { strength: 0.3 });
  const r9 = restore.dethumpTrack({ name: 'dt9', audio: x }, { strength: 0.9 });
  assert.ok(rms(r3.audio, s, s + len) >= rms(r9.audio, s, s + len), 'higher strength must reduce thump >= lower strength');
  assert.ok(dbAmp(rms(r9.audio, s, s + len), rms(x, s, s + len)) < -4.0);
});

check('dethump: baritone chest voice protected while plosive P and desk bump are crushed', () => {
  const n = SR * 5;
  const rng = makeRng(505);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = 0.002 * gauss(rng);
  // Deep baritone vowel (f0 = 95 Hz with rich upper harmonics) from 0.5..2.0 s
  const barStart = Math.round(0.5 * SR), barLen = Math.round(1.5 * SR);
  const baritone = voicedHarmonic(barLen, 95, 0.25, SR, 20, 0.85);
  for (let i = 0; i < barLen; i++) x[barStart + i] += baritone[i];
  // Emphasized baritone chest swell (1.6x louder) at 1.2..1.4 s with full harmonics
  for (let i = Math.round(0.7 * barLen); i < Math.round(0.85 * barLen); i++) x[barStart + i] += 0.35 * baritone[i];
  // Plosive / desk bump at 3.2 s (60 Hz)
  const bStart = Math.round(3.2 * SR), bLen = Math.round(0.06 * SR);
  for (let i = 0; i < bLen; i++) x[bStart + i] += 0.75 * Math.sin((Math.PI * i) / bLen) * Math.sin((2 * Math.PI * 60 * i) / SR);

  const res = restore.dethumpTrack({ name: 'bari', audio: x }, { strength: 0.9 });
  assert.ok(allFinite(res.audio));
  const barBefore = rms(x, barStart + 2400, barStart + barLen - 2400);
  const barAfter = rms(res.audio, barStart + 2400, barStart + barLen - 2400);
  const bumpBefore = rms(x, bStart, bStart + bLen);
  const bumpAfter = rms(res.audio, bStart, bStart + bLen);
  assert.ok(Math.abs(dbAmp(barAfter, barBefore)) < 0.8, `baritone voice altered by ${dbAmp(barAfter, barBefore).toFixed(2)} dB`);
  assert.ok(dbAmp(bumpAfter, bumpBefore) < -5.0, `desk bump reduction only ${dbAmp(bumpAfter, bumpBefore).toFixed(2)} dB`);
});

check('dethump: lowHz override adjusts upper cutoff (80..250 Hz)', () => {
  const n = SR * 4;
  const rng = makeRng(606);
  const x = voicedHarmonic(n, 240, 0.12, SR, 8);
  for (let i = 0; i < n; i++) x[i] += 0.002 * gauss(rng);
  const bStart = Math.round(1.5 * SR), bLen = Math.round(0.06 * SR);
  // 180 Hz low-mid thump: above 80 Hz & 150 Hz, below 250 Hz
  for (let i = 0; i < bLen; i++) x[bStart + i] += 0.65 * Math.sin((Math.PI * i) / bLen) * Math.sin((2 * Math.PI * 180 * i) / SR);

  const low80 = restore.dethumpTrack({ name: 'l80', audio: x }, { strength: 0.95, stageOverrides: { dethump: { lowHz: 80 } } });
  const high240 = restore.dethumpTrack({ name: 'l240', audio: x }, { strength: 0.95, stageOverrides: { dethump: { lowHz: 240 } } });
  assert.equal(low80.metrics.lowHz, 80);
  assert.equal(high240.metrics.lowHz, 240);
  const e80 = rms(low80.audio, bStart, bStart + bLen);
  const e240 = rms(high240.audio, bStart, bStart + bLen);
  assert.ok(dbAmp(e240, e80) < -3.0, `lowHz=240 should attenuate 180 Hz burst more than lowHz=80: ${dbAmp(e240, e80).toFixed(2)} dB`);
});

check('dethump: CPU benchmark (10s @ 48 kHz)', () => {
  const n = SR * 10;
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let v = 0;
    for (let h = 1; h <= 12; h++) v += (0.15 / h) * Math.sin((2 * Math.PI * 110 * h * i) / SR + h * 0.5);
    x[i] = v * ((i % SR) < SR * 0.7 ? 1 : 0.05);
  }
  for (const t of [1.5, 4.5, 7.5]) {
    const s = Math.round(t * SR), len = Math.round(0.05 * SR);
    for (let i = 0; i < len; i++) x[s + i] += 0.7 * Math.sin((Math.PI * i) / len) * Math.sin((2 * Math.PI * 70 * i) / SR);
  }
  const t0 = performance.now();
  const res = restore.dethumpTrack({ name: 'bench', audio: x }, { strength: 0.9 });
  const dt = performance.now() - t0;
  assert.ok(res.metrics.duckedBlocks > 0);
  assert.ok(dt < 300, `dethump too slow: ${dt.toFixed(1)} ms`);
  console.log(`      CPU dethump 10s (blocks=${res.metrics.duckedBlocks}): ${dt.toFixed(2)} ms`);
});

// ---------------------------------------------------------------------------
// 5. align (speech-band regularized GCC-PHAT, parabolic sub-sample lag, Blackman sinc warp)
// ---------------------------------------------------------------------------

check('align: speech-band regularized GCC-PHAT rejects heavy rumble/hiss and locks drift accurately', () => {
  const rng = makeRng(808);
  const n = SR * 30;
  const host = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const sp = (t % 2 < 1.2 ? 1 : 0) * (
      0.15 * Math.sin(2 * Math.PI * 210 * t) +
      0.1 * Math.sin(2 * Math.PI * 530 * t) +
      0.08 * Math.sin(2 * Math.PI * 1180 * t)
    );
    host[i] = sp + 0.015 * gauss(rng);
  }
  const drift = 120e-6;
  const guest = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const pos = Math.min(n - 2, Math.max(0, (i - 1500) * (1 + drift)));
    const k = Math.floor(pos);
    guest[i] = host[k] + (pos - k) * (host[k + 1] - host[k]);
  }
  // Add heavy sub-80 Hz rumble on guest track only to stress speech-band weighting
  for (let i = 0; i < n; i++) guest[i] += 0.35 * Math.sin((2 * Math.PI * 45 * i) / SR);

  const t0 = performance.now();
  const res = restore.alignSession({ sr: SR, tracks: [{ name: 'h', audio: host }, { name: 'g', audio: guest }] }, {});
  const dt = performance.now() - t0;
  const info = res.metrics.offsets[0];
  assert.equal(info.applied, true, 'expected alignment applied despite heavy rumble');
  assert.ok(Math.abs(info.lagSamples - 1500) <= 3, `lag off: ${info.lagSamples}`);
  assert.ok(Math.abs(info.driftPpm + 120) < 2.0, `drift off: ${info.driftPpm.toFixed(2)} ppm (expected ~-120 ppm)`);
  assert.ok(dt < 2000, `align 30s too slow: ${dt.toFixed(1)} ms`);
  console.log(`      CPU align 30s (120ppm+rumble): ${dt.toFixed(2)} ms, lag=${info.lagSamples}, drift=${info.driftPpm.toFixed(2)} ppm, z=${info.z.toFixed(1)}`);
});

check('align: Blackman-windowed sinc warpClock preserves 20 kHz amplitude during clock-drift warping', () => {
  const rng = makeRng(909);
  const n = SR * 15;
  const host = new Float32Array(n);
  const base = new Float32Array(n);
  const fHi = 20000;
  // Unique broadband speech-like signal so GCC-PHAT locks uniquely + continuous 20 kHz test tone
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const sp = (t % 1.5 < 0.9 ? 1 : 0) * (0.2 * Math.sin(2 * Math.PI * 240 * t) + 0.14 * Math.sin(2 * Math.PI * 780 * t) + 0.06 * gauss(rng));
    base[i] = sp;
    host[i] = sp + 0.15 * Math.sin(2 * Math.PI * fHi * t);
  }
  const drift = 150e-6;
  const guest = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const pos = Math.min(n - 2, Math.max(0, i * (1 + drift)));
    const k = Math.floor(pos);
    const s = base[k] + (pos - k) * (base[k + 1] - base[k]);
    guest[i] = s + 0.15 * Math.sin((2 * Math.PI * fHi * i * (1 + drift)) / SR);
  }
  const res = restore.alignSession({ sr: SR, tracks: [{ name: 'h', audio: host }, { name: 'g', audio: guest }] }, {});
  assert.equal(res.metrics.offsets[0].applied, true);
  assert.ok(Math.abs(res.metrics.offsets[0].driftPpm) > 100, 'drift should be detected');
  // Measure 20 kHz band energy after warping (middle 4 s away from edges)
  const bp = core.butterworthSos(4, [18500, 21500], 'bandpass', SR);
  const midStart = 5 * SR, midEnd = 9 * SR;
  const hiIn = rms(core.sosfiltfilt(bp, guest.subarray(midStart, midEnd)), SR / 4, 3 * SR / 4);
  const hiOut = rms(core.sosfiltfilt(bp, res.tracks[1].audio.subarray(midStart, midEnd)), SR / 4, 3 * SR / 4);
  const deltaDb = dbAmp(hiOut, hiIn);
  assert.ok(Math.abs(deltaDb) < 0.25, `20 kHz loss/gain during warpClock: ${deltaDb.toFixed(2)} dB`);
  console.log(`      20 kHz warpClock delta: ${deltaDb.toFixed(3)} dB`);
});

// ---------------------------------------------------------------------------
// 6. denoise (OM-LSA + 3-bin SPP + adaptive alpha_dd, adaptive leveling, voice-detail)
// ---------------------------------------------------------------------------

check('denoise Classic: strength=0 exact bypass, monotonic SNR gain, OM-LSA floor & onset speed', () => {
  const rng = makeRng(1101);
  const n = SR * 10;
  const noisy = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const sp = (t % 2 < 1.0) ? 0.25 * Math.sin(2 * Math.PI * 180 * t) : 0;
    noisy[i] = sp + 0.04 * gauss(rng);
  }
  const id = restore.denoiseTrack({ name: 'dn0', audio: noisy }, { strength: 0 });
  assert.equal(id.audio, noisy, 'strength=0 must return exact input reference');

  const d3 = restore.denoiseTrack({ name: 'dn3', audio: noisy }, { strength: 0.3 });
  const d7 = restore.denoiseTrack({ name: 'dn7', audio: noisy }, { strength: 0.7 });
  const t0 = performance.now();
  const d10 = restore.denoiseTrack({ name: 'dn10', audio: noisy }, { strength: 1.0 });
  const dt = performance.now() - t0;

  // Measure noise drop in pure-noise segment [1.2s..1.8s]
  const n0 = Math.round(1.2 * SR), n1 = Math.round(1.8 * SR);
  const nIn = rms(noisy, n0, n1);
  const drop3 = dbAmp(rms(d3.audio, n0, n1), nIn);
  const drop7 = dbAmp(rms(d7.audio, n0, n1), nIn);
  const drop10 = dbAmp(rms(d10.audio, n0, n1), nIn);
  assert.ok(drop3 > drop7 && drop7 > drop10, `expected monotonic noise drop: ${drop3.toFixed(1)}, ${drop7.toFixed(1)}, ${drop10.toFixed(1)}`);
  assert.ok(drop10 < -9.5 && drop10 > -15.0, `OM-LSA floor out of range: ${drop10.toFixed(2)} dB`);
  assert.ok(allFinite(d10.audio));
  assert.ok(dt < 600, `denoise Classic 10s too slow: ${dt.toFixed(1)} ms`);
  console.log(`      CPU denoise Classic 10s (OM-LSA): ${dt.toFixed(2)} ms, noise drop ${drop10.toFixed(2)} dB`);
});

check('denoise-mix: adaptiveLevelEnvelope lifts quiet speech in HDR track with exact inverse', () => {
  const n = SR * 12;
  const hdr = new Float32Array(n);
  // 0..5 s: loud speech (-10 dBFS), 7..12 s: quiet speech (-34 dBFS)
  for (let i = 0; i < 5 * SR; i++) hdr[i] = 0.32 * Math.sin((2 * Math.PI * 200 * i) / SR);
  for (let i = 7 * SR; i < n; i++) hdr[i] = 0.02 * Math.sin((2 * Math.PI * 200 * i) / SR);

  const env = adaptiveLevelEnvelope(hdr, SR);
  assert.ok(env !== null, 'expected adaptive leveling envelope for 24 dB HDR track');
  const leveled = applyLevelEnvelope(hdr, env, false);
  const loudRms = rms(leveled, 1 * SR, 4 * SR);
  const quietRms = rms(leveled, 8 * SR, 11 * SR);
  assert.ok(quietRms > 0.1, `quiet section should be lifted near target, got ${quietRms.toFixed(4)}`);
  assert.ok(maxAbs(leveled) <= 1.26, `leveled peak exceeded headroom: ${maxAbs(leveled).toFixed(3)}`);
  assert.ok(loudRms / quietRms < 3.0, `HDR spread should shrink sharply: ratio ${(loudRms / quietRms).toFixed(2)}`);

  const restored = applyLevelEnvelope(leveled, env, true);
  let maxErr = 0;
  for (let i = 0; i < n; i++) maxErr = Math.max(maxErr, Math.abs(restored[i] - hdr[i]));
  assert.ok(maxErr < 1e-6, `inverse envelope error too large: ${maxErr}`);

  // Uniform track returns null (zero extra allocation)
  const uniform = voicedHarmonic(SR * 8, 160, 0.25);
  assert.equal(adaptiveLevelEnvelope(uniform, SR), null, 'uniform track should skip adaptive envelope');
});

check('voice-detail: packed N/2 real FFT speedup & 24-48 kHz sample-rate support', () => {
  const rng = makeRng(1202);
  for (const sr of [24000, 32000, 44100, 48000]) {
    const n = sr * 2;
    const raw = new Float32Array(n);
    for (let i = 0; i < n; i++) raw[i] = 0.2 * gauss(rng);
    // Low-pass sharply at 8 kHz (well below Nyquist for 24–48 kHz)
    const lp = core.butterworthSos(16, 8000, 'lowpass', sr);
    const bandLimited = core.sosfiltfilt(lp, raw);
    const edge = codecEdge(bandLimited, sr);
    assert.ok(edge > 0, `codecEdge should detect 8 kHz cutoff at ${sr} Hz`);
    const res = restoreDetail(bandLimited, bandLimited, { sr, edge, strength: 0.8, echo: false });
    assert.ok(allFinite(res.audio));
    assert.ok(res.extendedFrames > 0, `expected extended frames at ${sr} Hz`);
  }
  // Still rejects < 24 kHz
  const raw16 = new Float32Array(16000);
  for (let i = 0; i < raw16.length; i++) raw16[i] = 0.2 * gauss(rng);
  assert.equal(codecEdge(raw16, 16000), 0, 'should reject 16 kHz');

  // CPU benchmark on 10s @ 48 kHz
  const n = SR * 10;
  const dry = new Float32Array(n);
  for (let i = 0; i < n; i++) dry[i] = 0.15 * gauss(rng);
  const wet = dry.map((v, i) => v * ((i % 4096) < 2048 ? 0.5 : 0.9));
  const t0 = performance.now();
  const res = restoreDetail(dry, wet, { sr: SR, edge: 0, strength: 0.8, echo: false });
  const dt = performance.now() - t0;
  assert.ok(res.restoredFrames > 0);
  assert.ok(dt < 120, `restoreDetail 10s too slow: ${dt.toFixed(1)} ms`);
  console.log(`      CPU restoreDetail 10s (packed N/2 RFFT): ${dt.toFixed(2)} ms, frames=${res.restoredFrames}`);
});

// ---------------------------------------------------------------------------
// 7. dereverb (Hermitian Cholesky WPE, [f-1,f,f+1] PSD, sub-band T60, DD Wiener)
// ---------------------------------------------------------------------------

check('dereverb: strength=0 exact bypass and monotonic tail reduction', () => {
  const rng = makeRng(1301);
  const n = SR * 4;
  const dry = new Float32Array(n);
  for (let b = 0; b < 4; b++) {
    const start = Math.round((0.3 + b * 0.9) * SR), len = Math.round(0.18 * SR);
    const burst = voicedHarmonic(len, 160, 0.35);
    for (let i = 0; i < len; i++) dry[start + i] = burst[i] * Math.sin((Math.PI * i) / len);
  }
  const irLen = Math.round(0.5 * SR);
  const ir = new Float32Array(irLen);
  ir[0] = 1.0;
  for (let i = 48; i < irLen; i++) ir[i] = 0.08 * Math.exp((-6.9 * i) / irLen) * gauss(rng);
  const wet = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = dry[i];
    if (!x) continue;
    const end = Math.min(n, i + irLen);
    for (let j = i; j < end; j++) wet[j] += x * ir[j - i];
  }

  const id = restore.dereverbTrack({ name: 'dr0', audio: wet }, { strength: 0 });
  assert.equal(id.audio, wet, 'strength=0 must return exact input reference');

  const r3 = restore.dereverbTrack({ name: 'dr3', audio: wet }, { strength: 0.3 });
  const r9 = restore.dereverbTrack({ name: 'dr9', audio: wet }, { strength: 0.95 });
  const tailMs = (y) => meanSq(y, Math.round(0.6 * SR), Math.round(0.85 * SR)) + meanSq(y, Math.round(1.5 * SR), Math.round(1.75 * SR));
  assert.ok(tailMs(r3.audio) > tailMs(r9.audio), 'higher strength must reduce tail more than lower strength');
  assert.ok(dbRatio(tailMs(wet), tailMs(r9.audio)) > 10, `expected > 10 dB tail drop, got ${dbRatio(tailMs(wet), tailMs(r9.audio)).toFixed(2)} dB`);
});

check('dereverb: estimateSubbandT60 returns bounded low/mid/high/air bands and null on dry', () => {
  const rng = makeRng(1402);
  const n = SR * 6;
  const dry = new Float32Array(n);
  for (let b = 0; b < 6; b++) {
    const start = Math.round((0.3 + b * 0.9) * SR), len = Math.round(0.18 * SR);
    const burst = voicedHarmonic(len, 160, 0.35);
    for (let i = 0; i < len; i++) dry[start + i] = burst[i] * Math.sin((Math.PI * i) / len);
  }
  const irLen = Math.round(0.55 * SR);
  const ir = new Float32Array(irLen);
  ir[0] = 1.0;
  for (let i = 48; i < irLen; i++) ir[i] = 0.09 * Math.exp((-6.9 * i) / irLen) * gauss(rng);
  const wet = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = dry[i];
    if (!x) continue;
    const end = Math.min(n, i + irLen);
    for (let j = i; j < end; j++) wet[j] += x * ir[j - i];
  }
  const broad = restore.estimateT60(wet, SR);
  const sub = estimateSubbandT60(wet, SR, broad);
  assert.ok(sub && sub.t60s.length === 4, 'expected 4 sub-bands');
  for (const t of sub.t60s) {
    assert.ok(Number.isFinite(t) && t > 0 && t <= broad + 1e-9, `sub-band T60 ${t} must be bounded by broadband ${broad}`);
  }
  assert.equal(estimateSubbandT60(dry, SR, 0), null, 'dry signal with T60=0 must return null');
});

check('dereverb: CPU benchmark (10s reverberant track @ 48 kHz)', () => {
  const rng = makeRng(321);
  const n = SR * 10;
  const dry = new Float32Array(n);
  for (let b = 0; b < 10; b++) {
    const start = Math.round((0.3 + b * 0.9) * SR), len = Math.round(0.18 * SR);
    for (let i = 0; i < len; i++) {
      let v = 0;
      for (let h = 1; h <= 12; h++) v += (0.25 / h) * Math.sin((2 * Math.PI * 160 * h * i) / SR + h * 0.7);
      dry[start + i] = v * Math.sin((Math.PI * i) / len);
    }
  }
  const irLen = Math.round(0.5 * SR);
  const ir = new Float32Array(irLen);
  ir[0] = 1.0;
  for (let i = 48; i < irLen; i++) ir[i] = 0.08 * Math.exp((-6.9 * i) / irLen) * gauss(rng);
  const wet = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = dry[i];
    if (!x) continue;
    const end = Math.min(n, i + irLen);
    for (let j = i; j < end; j++) wet[j] += x * ir[j - i];
  }
  const t0 = performance.now();
  const res = restore.dereverbTrack({ name: 'bench', audio: wet }, { strength: 0.9 });
  const dt = performance.now() - t0;
  let t0e = 0, t1e = 0;
  for (let b = 0; b < 10; b++) {
    const a0 = Math.round((0.6 + b * 0.9) * SR), a1 = Math.round((0.85 + b * 0.9) * SR);
    for (let i = a0; i < a1; i++) { t0e += wet[i] ** 2; t1e += res.audio[i] ** 2; }
  }
  const dropDb = dbRatio(t0e, t1e);
  assert.ok(allFinite(res.audio));
  assert.ok(dropDb > 15, `expected > 15 dB tail drop on 10s, got ${dropDb.toFixed(2)} dB`);
  assert.ok(dt < 1200, `dereverb 10s too slow: ${dt.toFixed(1)} ms`);
  console.log(`      CPU dereverb 10s (Cholesky WPE + sub-band DD Wiener): ${dt.toFixed(2)} ms, tail drop ${dropDb.toFixed(2)} dB`);
});

check('denoise: rising noise adapts within same physical time at 16 kHz and 24 kHz as 48 kHz', () => {
  for (const sr of [16000, 24000, 48000, 96000]) {
    const rng = makeRng(901);
    const n = 12 * sr;
    const x = new Float32Array(n);
    for (let i = 0; i < n; i++) x[i] = (i / sr < 3 ? 0.001 : 0.05) * (rng() * 2 - 1);
    const res = restore.denoiseTrack({ name: 'rise', audio: x }, { sr, strength: 0.8 });
    assert.ok(allFinite(res.audio));
    const rmsDb = (a, t0, t1) => {
      let s = 0;
      const i0 = Math.round(t0 * sr), i1 = Math.round(t1 * sr);
      for (let i = i0; i < i1; i++) s += a[i] * a[i];
      return 10 * Math.log10(s / (i1 - i0) + 1e-20);
    };
    const delta = rmsDb(res.audio, 7, 9) - rmsDb(x, 7, 9);
    assert.ok(delta < -6.0, `expected >6 dB noise reduction by 7–9 s at sr=${sr}, got ${delta.toFixed(2)} dB`);
  }
});

check('bh-r4: dehum preserves exact-zero muted gaps instead of injecting sinusoid', () => {
  const sr = 48000;
  const x = new Float32Array(sr * 3);
  for (let i = 0; i < x.length; i++) {
    const t = i / sr;
    x[i] = 0.02 * Math.sin(2 * Math.PI * 50 * t) + 0.01 * Math.sin(2 * Math.PI * 150 * t) + 0.1 * Math.sin(2 * Math.PI * 440 * t);
  }
  x.fill(0, Math.round(1.0 * sr), Math.round(1.2 * sr));
  const res = restore.dehumTrack({ name: 'mute', audio: x }, { sr, strength: 0.8 });
  assert.ok(res.metrics.harmonics.length >= 2);
  let peakMute = 0;
  for (let i = Math.round(1.0 * sr); i < Math.round(1.2 * sr); i++) {
    peakMute = Math.max(peakMute, Math.abs(res.audio[i]));
  }
  assert.equal(peakMute, 0, `expected exact zero in muted gap, got ${peakMute}`);
});

check('bh-r4: classic denoise adapts normally after leading digital silence', () => {
  const sr = 48000;
  const rng = makeRng(941);
  const x = new Float32Array(sr * 4);
  const lead = Math.round(0.05 * sr);
  for (let i = lead; i < x.length; i++) x[i] = 0.05 * (rng() * 2 - 1);
  const res = restore.denoiseTrack({ name: 'lead0', audio: x }, { sr, strength: 0.8 });
  assert.ok(allFinite(res.audio));
  let eIn = 0, eOut = 0;
  for (let i = sr; i < 2 * sr; i++) { eIn += x[i] * x[i]; eOut += res.audio[i] * res.audio[i]; }
  const deltaDb = 10 * Math.log10(eOut / eIn);
  assert.ok(deltaDb < -6.0, `expected >6 dB reduction in 1–2 s after leading zeros, got ${deltaDb.toFixed(2)} dB`);
});

check('bh-r4: restoreDropoutsTrack stays finite at EOF when resampled fill is 1 sample short', () => {
  const sr = 48000;
  const rng = makeRng(942);
  const x = Float32Array.from({ length: 96000 }, () => 0.1 * (rng() * 2 - 1));
  x.fill(0, 95516, 95996);
  const res = restore.restoreDropoutsTrack({ name: 'eof', audio: x }, { sr, strength: 0.8 });
  assert.ok(res.metrics.gapsFilled >= 1);
  assert.ok(allFinite(res.audio), 'dropout repair at EOF must not emit NaN');
});

check('bh-r6b: classic denoise adapts normally after >=2.5 s leading digital silence', () => {
  const sr = 48000;
  const rng = makeRng(961);
  const x = new Float32Array(sr * 6);
  const lead = Math.round(2.5 * sr);
  for (let i = lead; i < x.length; i++) x[i] = 0.05 * (rng() * 2 - 1);
  const res = restore.denoiseTrack({ name: 'lead25', audio: x }, { sr, strength: 0.8 });
  assert.ok(allFinite(res.audio));
  let eIn = 0, eOut = 0;
  for (let i = Math.round(3.5 * sr); i < Math.round(4.5 * sr); i++) {
    eIn += x[i] * x[i];
    eOut += res.audio[i] * res.audio[i];
  }
  const deltaDb = 10 * Math.log10(eOut / eIn);
  assert.ok(deltaDb < -6.0, `expected >6 dB reduction after 2.5 s leading zeros, got ${deltaDb.toFixed(2)} dB`);
});

console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exitCode = 1;
