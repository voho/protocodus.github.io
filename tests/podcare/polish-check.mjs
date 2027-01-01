// Dedicated acoustic, bypass, monotonicity, and CPU verification suite for Podcare polish stages.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';

import * as core from '../../product/podcare/dsp/core.js';
import * as polish from '../../product/podcare/dsp/stages-polish.js';
import { measureLoudness } from '../../product/podcare/dsp/master-codec.js';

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

// ---------------------------------------------------------------------------
// 3. tonebalance: packed real FFT, 500–1600 Hz median anchor, mud band, trims
// ---------------------------------------------------------------------------

check('tonebalance: strength 0 exact bypass even with manual trims, trims apply when enabled', () => {
  const rng = makeRng(201);
  const n = SR * 3;
  const x = new Float32Array(n);
  let y = 0;
  for (let i = Math.round(0.3 * SR); i < Math.round(2.7 * SR); i++) {
    y = 0.96 * y + 0.04 * gauss(rng);
    x[i] = y * 1.5;
  }
  const overrides = { tonebalance: { warmthDb: 3, presenceDb: -2, airDb: 4 } };
  const b0 = polish.tonebalanceTrack({ name: 'tb', audio: x }, core.normalizeConfig({ strength: 0, stageOverrides: overrides }));
  assert.equal(b0.audio, x, 'strength 0 must bypass even when manual trims are set');

  const trimmed = polish.tonebalanceTrack({ name: 'tb', audio: x }, core.normalizeConfig({ strength: 0.8, stageOverrides: overrides }));
  assert.ok(allFinite(trimmed.audio));
  const airDelta = dbAmp(bandRms(trimmed.audio, 8000, 12000), bandRms(x, 8000, 12000));
  const presDelta = dbAmp(bandRms(trimmed.audio, 2500, 3600), bandRms(x, 2500, 3600));
  const bodyDelta = dbAmp(bandRms(trimmed.audio, 100, 220), bandRms(x, 100, 220));
  assert.ok(airDelta > 2.0, `airDb +4 trim only changed air by ${airDelta.toFixed(2)} dB`);
  assert.ok(presDelta < -1.0, `presenceDb -2 trim only changed presence by ${presDelta.toFixed(2)} dB`);
  assert.ok(bodyDelta > 1.5, `warmthDb +3 trim only changed body by ${bodyDelta.toFixed(2)} dB`);
});

check('tonebalance: cuts boxy 420 Hz mud and protects sibilance from excessive auto air boost', () => {
  const rng = makeRng(202);
  const n = SR * 3;
  const base = new Float32Array(n);
  let y = 0;
  for (let i = Math.round(0.3 * SR); i < Math.round(2.7 * SR); i++) {
    y = 0.96 * y + 0.04 * gauss(rng);
    base[i] = y * 1.5;
  }
  const boxy = core.sosfilt([core.rbjPeaking(420, 1.5, 10, SR)], base);
  const res = polish.tonebalanceTrack({ name: 'boxy', audio: boxy }, core.normalizeConfig({ strength: 1.0 }));
  assert.ok(res.metrics.applied.some((s) => s.name === 'mud' && s.gainDb < -1.5), res.log);
  const mudDrop = dbAmp(bandRms(res.audio, 340, 500), bandRms(boxy, 340, 500));
  assert.ok(mudDrop < -1.5, `mud cut insufficient: ${mudDrop.toFixed(2)} dB`);

  // Hot 6.5 kHz sibilance with weak >8 kHz air should prevent auto air boost from sharpening S.
  const dullAir = core.sosfilt([core.rbjShelf(7500, -18, SR, true)], base);
  const sib = new Float32Array(dullAir);
  const sAt = Math.round(1.0 * SR);
  for (let i = 0; i < Math.round(0.4 * SR); i++) sib[sAt + i] += 0.25 * Math.sin((2 * Math.PI * 6500 * i) / SR);
  const sibRes = polish.tonebalanceTrack({ name: 'sib', audio: sib }, core.normalizeConfig({ strength: 1.0 }));
  const airEntry = sibRes.metrics.applied.find((s) => s.name === 'air');
  assert.ok(!airEntry || airEntry.gainDb <= 0.5, `auto air boosted despite hot sibilance: ${sibRes.log}`);
});

// ---------------------------------------------------------------------------
// 4. resonance: 250–600 Hz low honk + persistence guard + dynamic Soothe notch
// ---------------------------------------------------------------------------

check('resonance: strength 0 exact bypass, catches steady 380 Hz room honk, ignores gliding fundamental', () => {
  const rng = makeRng(203);
  const n = SR * 9;
  const voice = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    phase += (2 * Math.PI * (150 + 45 * Math.sin(2 * Math.PI * 0.6 * t))) / SR;
    voice[i] = 0.0005 * gauss(rng);
    if (t < 1 || t > 8) continue;
    voice[i] += 0.02 * gauss(rng);
    for (let h = 1; h <= 20; h++) voice[i] += (0.2 / h) * Math.sin(h * phase);
  }
  const honk = core.sosfilt([core.rbjPeaking(380, 14, 18, SR)], voice);

  const b0 = polish.resonanceTrack({ name: 'r', audio: honk }, core.normalizeConfig({ strength: 0 }));
  assert.equal(b0.audio, honk, 'strength 0 must return exact same reference');
  assert.equal(b0.metrics.notches.length, 0);

  // Clean gliding voice (fundamental ~105..195 Hz, 2nd harmonic 210..390 Hz) must not be notched.
  const cleanRes = polish.resonanceTrack({ name: 'clean', audio: voice }, core.normalizeConfig({ strength: 0.9 }));
  assert.equal(cleanRes.metrics.notches.length, 0, cleanRes.log);

  // Steady 380 Hz small-room honk must be caught and attenuated.
  const honkRes = polish.resonanceTrack({ name: 'honk', audio: honk }, core.normalizeConfig({ strength: 0.9 }));
  assert.ok(honkRes.metrics.notches.some((p) => Math.abs(p.hz - 380) < 35), honkRes.log);
  const drop = dbAmp(bandRms(honkRes.audio, 355, 405), bandRms(honk, 355, 405));
  assert.ok(drop < -3.0, `380 Hz honk drop only ${drop.toFixed(2)} dB`);
});

check('resonance: dynamic notch cuts harder when ringing is excited than when absent', () => {
  const rng = makeRng(204);
  const n = SR * 9;
  const x = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    phase += (2 * Math.PI * (150 + 40 * Math.sin(2 * Math.PI * 0.7 * t))) / SR;
    x[i] = 0.0005 * gauss(rng);
    if (t < 1 || t > 8) continue;
    x[i] += 0.02 * gauss(rng);
    for (let h = 1; h <= 20; h++) x[i] += (0.2 / h) * Math.sin(h * phase);
    // Steady ringing across thirds [1..3s, 3.5..5.5s, 6..8s], but weaker in [4.5..5.5s] test window.
    if (t >= 1.2 && t < 3.0 || t >= 3.5 && t < 4.3 || t >= 6.0 && t < 7.8) {
      x[i] += 0.08 * Math.sin(2 * Math.PI * 2400 * t);
    } else if (t >= 4.6 && t < 5.4) {
      x[i] += 0.005 * Math.sin(2 * Math.PI * 2400 * t);
    }
  }
  const res = polish.resonanceTrack({ name: 'dyn', audio: x }, core.normalizeConfig({ strength: 0.9 }));
  assert.ok(res.metrics.notches.some((p) => Math.abs(p.hz - 2400) < 40), res.log);
  const hotCut = dbAmp(bandRms(res.audio, 2360, 2440, Math.round(1.6 * SR), Math.round(2.4 * SR)), bandRms(x, 2360, 2440, Math.round(1.6 * SR), Math.round(2.4 * SR)));
  const mildCut = dbAmp(bandRms(res.audio, 2360, 2440, Math.round(4.7 * SR), Math.round(5.3 * SR)), bandRms(x, 2360, 2440, Math.round(4.7 * SR), Math.round(5.3 * SR)));
  assert.ok(hotCut < mildCut - 1.5, `expected dynamic depth: excited ${hotCut.toFixed(2)} dB vs unexcited ${mildCut.toFixed(2)} dB`);
  // Fast attack (~5 ms) engages deeper right after 1.2 s onset than 15 ms into the release at 4.3 s.
  const onsetCut = dbAmp(bandRms(res.audio, 2360, 2440, Math.round(1.205 * SR), Math.round(1.225 * SR)), bandRms(x, 2360, 2440, Math.round(1.205 * SR), Math.round(1.225 * SR)));
  assert.ok(onsetCut < -2.0, `dynamic notch attack too slow at +5..25 ms: ${onsetCut.toFixed(2)} dB`);
});

// ---------------------------------------------------------------------------
// 5. gate: sliding floor, speech-band sidechain, soft knee, holdMs override
// ---------------------------------------------------------------------------

check('gate: strength 0 bypass, holdMs override keeps word tails open longer', () => {
  const rng = makeRng(301);
  const n = SR * 4;
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = 0.002 * gauss(rng);
  x.set(voicedHarmonic(Math.round(0.8 * SR), 160, 0.12), Math.round(0.5 * SR));
  x.set(voicedHarmonic(Math.round(0.8 * SR), 160, 0.12), Math.round(2.7 * SR));

  const b0 = polish.gateTrack({ name: 'g', audio: x }, core.normalizeConfig({ strength: 0, stageOverrides: { gate: { holdMs: 250 } } }));
  assert.equal(b0.audio, x, 'strength 0 must return exact same reference');

  const gShort = polish.gateTrack({ name: 'g', audio: x }, core.normalizeConfig({ strength: 1.0, stageOverrides: { gate: { holdMs: 0 } } }));
  const gLong = polish.gateTrack({ name: 'g', audio: x }, core.normalizeConfig({ strength: 1.0, stageOverrides: { gate: { holdMs: 300 } } }));
  assert.ok(allFinite(gShort.audio) && allFinite(gLong.audio));
  // 150..250 ms after speech ends at 1.3 s: short hold already closed, 300 ms hold still open.
  const win0 = Math.round(1.45 * SR);
  const win1 = Math.round(1.55 * SR);
  const dropShort = dbAmp(rms(gShort.audio, win0, win1), rms(x, win0, win1));
  const dropLong = dbAmp(rms(gLong.audio, win0, win1), rms(x, win0, win1));
  assert.ok(dropLong > dropShort + 3.0, `holdMs=300 (${dropLong.toFixed(2)} dB) should stay open longer than holdMs=0 (${dropShort.toFixed(2)} dB)`);
});

check('gate: sliding local noise floor adapts when AC turns on mid-episode', () => {
  const rng = makeRng(302);
  const n = SR * 12;
  const x = new Float32Array(n);
  // First 6 s: very quiet room (-72 dBFS); last 6 s: AC turns on (-42 dBFS)
  for (let i = 0; i < n; i++) x[i] = (i < SR * 6 ? 0.00025 : 0.008) * gauss(rng);
  for (const t of [1.0, 3.5, 7.0, 10.0]) x.set(voicedHarmonic(SR, 155, 0.12), Math.round(t * SR));

  const res = polish.gateTrack({ name: 'ac', audio: x }, core.normalizeConfig({ strength: 0.9 }));
  assert.ok(allFinite(res.audio));
  // AC gap at [8.5..9.5s] should still be expanded down despite being 30 dB louder than the early floor.
  const acDrop = dbAmp(rms(res.audio, Math.round(8.5 * SR), Math.round(9.5 * SR)), rms(x, Math.round(8.5 * SR), Math.round(9.5 * SR)));
  assert.ok(acDrop < -5.0, `sliding floor failed to gate mid-episode AC noise (${acDrop.toFixed(2)} dB)`);
});

// ---------------------------------------------------------------------------
// 6. breath: boundary trim, target-capped ducking, formant/flatness guard
// ---------------------------------------------------------------------------

check('breath: strength 0 bypass, trims pre-sentence inhale, proportional ducking, protects whispered formant', () => {
  const rng = makeRng(303);
  const n = SR * 6;
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = 0.0005 * gauss(rng);
  const makeBreath = (len, amp) => {
    const raw = Float32Array.from({ length: len }, () => gauss(rng));
    const filt = core.sosfilt(core.butterworthSos(4, [700, 3200], 'bandpass', SR), raw);
    const sc = amp / (rms(filt) || 1);
    return Float32Array.from(filt, (v) => v * sc);
  };
  // Loud inhale [0.76..0.98s] ending only 20 ms before speech onset at 1.0 s (would be discarded without trim!)
  const loudB = makeBreath(Math.round(0.22 * SR), 0.08);
  x.set(loudB, Math.round(0.76 * SR));
  x.set(voicedHarmonic(Math.round(0.8 * SR), 145, 0.28), Math.round(1.0 * SR));
  // Soft isolated breath [2.4..2.65s]
  const softB = makeBreath(Math.round(0.25 * SR), 0.012);
  x.set(softB, Math.round(2.4 * SR));
  // Whispered formant-resonant vowel [3.5..3.8s] (sharp F1=750, F2=1950 Hz peaks)
  const wRaw = Float32Array.from({ length: Math.round(0.30 * SR) }, () => gauss(rng));
  const wFilt = core.sosfilt([core.rbjPeaking(750, 8, 22, SR), core.rbjPeaking(1950, 8, 18, SR)], wRaw);
  const wBand = core.sosfilt(core.butterworthSos(2, [500, 4000], 'bandpass', SR), wFilt);
  const wSc = 0.05 / (rms(wBand) || 1);
  for (let i = 0; i < wBand.length; i++) x[Math.round(3.5 * SR) + i] += wBand[i] * wSc;
  x.set(voicedHarmonic(Math.round(0.9 * SR), 150, 0.28), Math.round(4.6 * SR));

  const b0 = polish.breathTrack({ name: 'br', audio: x }, core.normalizeConfig({ strength: 0 }));
  assert.equal(b0.audio, x, 'strength 0 must return exact same reference');

  const res = polish.breathTrack({ name: 'br', audio: x }, core.normalizeConfig({ strength: 1.0 }));
  assert.ok(allFinite(res.audio));
  const loudDrop = dbAmp(rms(res.audio, Math.round(0.78 * SR), Math.round(0.92 * SR)), rms(x, Math.round(0.78 * SR), Math.round(0.92 * SR)));
  const softDrop = dbAmp(rms(res.audio, Math.round(2.44 * SR), Math.round(2.60 * SR)), rms(x, Math.round(2.44 * SR), Math.round(2.60 * SR)));
  const whisperDrop = dbAmp(rms(res.audio, Math.round(3.54 * SR), Math.round(3.76 * SR)), rms(x, Math.round(3.54 * SR), Math.round(3.76 * SR)));
  const onsetDrop = dbAmp(rms(res.audio, Math.round(1.0 * SR), Math.round(1.05 * SR)), rms(x, Math.round(1.0 * SR), Math.round(1.05 * SR)));
  assert.ok(loudDrop < -6.0, `pre-sentence inhale should be trimmed & ducked (${loudDrop.toFixed(2)} dB)`);
  assert.ok(softDrop > loudDrop + 2.0, `proportional ducking: soft (${softDrop.toFixed(2)} dB) should be gentler than loud (${loudDrop.toFixed(2)} dB)`);
  assert.ok(Math.abs(whisperDrop) < 0.3, `whispered formant protected (${whisperDrop.toFixed(2)} dB)`);
  assert.ok(Math.abs(onsetDrop) < 0.3, `word onset untouched (${onsetDrop.toFixed(2)} dB)`);
});

// ---------------------------------------------------------------------------
// 7. mixdown: 3-host bleed sum, Dugan overlap gain sharing, true-peak headroom
// ---------------------------------------------------------------------------

check('mixdown: Dugan automix prevents double-talk spikes while preserving single-talker loudness', () => {
  const n = SR * 6;
  const a = new Float32Array(n);
  const b = new Float32Array(n);
  // Single talk A [0.2..2.0s], overlap A+B [2.2..3.8s], single talk B [4.0..5.8s]
  a.set(voicedHarmonic(Math.round(1.8 * SR), 130, 0.16), Math.round(0.2 * SR));
  a.set(voicedHarmonic(Math.round(1.6 * SR), 130, 0.16), Math.round(2.2 * SR));
  b.set(voicedHarmonic(Math.round(1.6 * SR), 205, 0.16), Math.round(2.2 * SR));
  b.set(voicedHarmonic(Math.round(1.8 * SR), 205, 0.16), Math.round(4.0 * SR));

  const res = polish.mixdownSession({ sr: SR, tracks: [{ name: 'a', audio: a }, { name: 'b', audio: b }] }, core.normalizeConfig({ strength: 0.9 }));
  assert.ok(allFinite(res.tracks[0].audio));
  const mix = res.tracks[0].audio;
  const gMatch = core.dbToLin(res.metrics.levelMatchDb[0]);
  const singleA = rms(mix, Math.round(0.6 * SR), Math.round(1.6 * SR)) / gMatch;
  const overlapAB = rms(mix, Math.round(2.6 * SR), Math.round(3.4 * SR)) / gMatch;
  const spikeDb = dbAmp(overlapAB, singleA);
  // Without Dugan, two equal uncorrelated voices jump +3.0 dB; with Dugan, combined RMS stays ~0 dB.
  assert.ok(spikeDb < 1.0, `double-talk spike not controlled: ${spikeDb.toFixed(2)} dB`);
  assert.ok(res.metrics.crosstalk.duganMinDb < -2.0, `expected Dugan reduction during overlap: ${res.metrics.crosstalk.duganMinDb.toFixed(2)} dB`);

  // strength=0 remains an exact plain sum.
  const dry = polish.mixdownSession({ sr: SR, tracks: [{ name: 'a', audio: a }, { name: 'b', audio: b }] }, core.normalizeConfig({ strength: 0, master: true }));
  const plain = polish.sumTracksMono([{ audio: a }, { audio: b }]);
  assert.deepEqual(dry.tracks[0].audio, plain);
});

check('mixdown: 3-host crosstalkGains sums cumulative bleed power across active mics', () => {
  const n = SR * 12;
  const rng = makeRng(401);
  const speak = (f0, turns) => {
    const tone = voicedHarmonic(n, f0, 0.2);
    const out = new Float32Array(n);
    for (const [from, to] of turns) {
      for (let i = Math.round(from * SR); i < Math.round(to * SR); i++) out[i] = tone[i];
    }
    return out;
  };
  const a = speak(125, [[0.5, 4.0], [8.5, 11.5]]);
  const b = speak(193, [[4.2, 8.0], [8.5, 11.5]]);
  const c = speak(263, []); // idle listener hearing both A and B bleed
  const mic = (own, o1, o2) => Float32Array.from(own, (v, i) => v + 0.18 * (o1[i - 120] || 0) + 0.18 * (o2[i - 180] || 0) + 1e-4 * gauss(rng));
  const tracks = [
    { name: 'a', audio: mic(a, b, c) },
    { name: 'b', audio: mic(b, a, c) },
    { name: 'c', audio: mic(c, a, b) },
  ];
  const { gains, hop } = polish.crosstalkGains(tracks, SR, 14);
  const ov = gains[2].subarray(Math.round((9.0 * SR) / hop), Math.round((11.0 * SR) / hop));
  const maxIdle = Math.max(...ov);
  assert.ok(maxIdle <= -12.0, `idle 3rd mic opened during A+B double-talk: max ${maxIdle.toFixed(1)} dB`);
});

check('mixdown: raw master=false headroom guards inter-sample true peak', () => {
  // Fs/4 tone shifted by pi/4: sample peak = 0.707 (-3 dBFS), true peak = 1.0 (0 dBTP)!
  const n = 4800;
  const x = Float32Array.from({ length: n }, (_, i) => 0.96 * Math.sin(0.5 * Math.PI * i + 0.25 * Math.PI));
  const res = polish.mixdownSession({ sr: SR, tracks: [{ name: 'tp', audio: x }] }, core.normalizeConfig({ master: false, strength: 0 }));
  const tpAfter = measureLoudness(res.tracks[0].audio, SR, true).truePeakDb;
  assert.ok(tpAfter <= -0.95, `raw mixdown true peak ${tpAfter.toFixed(2)} dBTP exceeds -1 dBTP`);
});

// ---------------------------------------------------------------------------
// 8. tighten: quietest-edge placement, 45 ms phase-matched xfade, exact cuts
// ---------------------------------------------------------------------------

check('tighten: shifts pause cut away from inhale and reports exact timeline cuts', () => {
  const rng = makeRng(501);
  const n = SR * 8;
  const x = new Float32Array(n);
  // Subtle floor
  for (let i = 0; i < n; i++) x[i] = 0.0002 * gauss(rng);
  x.set(voicedHarmonic(SR, 150, 0.22), Math.round(0.5 * SR));
  x.set(voicedHarmonic(SR, 155, 0.22), Math.round(5.5 * SR));
  // Place a small breath/rustle right at the nominal left cut endpoint (~1.78 s) inside the pause.
  const bAt = Math.round(1.75 * SR);
  for (let i = 0; i < Math.round(0.08 * SR); i++) x[bAt + i] += 0.004 * gauss(rng);

  const b0 = polish.tightenTrack({ name: 't', audio: x }, core.normalizeConfig({ strength: 0 }));
  assert.deepEqual(b0.metrics.cuts, []);
  assert.equal(b0.audio, x);

  const res = polish.tightenTrack({ name: 't', audio: x }, core.normalizeConfig({ strength: 0.8, leadTrailS: 0 }));
  assert.ok(allFinite(res.audio));
  assert.ok(res.metrics.cuts.length >= 1);
  const totalShift = res.metrics.cuts.reduce((s, c) => s + c.shift, 0);
  assert.equal(res.audio.length, n - Math.round(totalShift * SR), 'cuts shifts must match lost sample count exactly');
  const midCut = res.metrics.cuts.find((c) => c.start > 1.0 && c.end < 5.5);
  assert.ok(midCut, 'expected an interior pause cut');
  // The cut endpoint should move away from the 1.75..1.83 s rustle rather than slicing its middle.
  assert.ok(midCut.start < 1.75 || midCut.start > 1.81, `cut start ${midCut.start.toFixed(3)} sliced through rustle`);
});

// ---------------------------------------------------------------------------
// 9. leveler: Hann kernel smoothing, noise-floor boost cap, windowS override
// ---------------------------------------------------------------------------

check('leveler: strength 0 bypass, windowS override, noise-floor caps positive boost', () => {
  const rng = makeRng(601);
  const n = SR * 12;
  const clean = new Float32Array(n);
  clean.set(voicedHarmonic(SR * 5, 150, 0.25), Math.round(0.5 * SR));
  clean.set(voicedHarmonic(SR * 5, 150, 0.08), Math.round(6.5 * SR));

  const b0 = polish.levelerTrack({ name: 'l', audio: clean }, core.normalizeConfig({ strength: 0, stageOverrides: { leveler: { windowS: 5.0 } } }));
  assert.equal(b0.audio, clean);
  assert.equal(b0.metrics.skipped, true);

  const w1 = polish.levelerTrack({ name: 'l', audio: clean }, core.normalizeConfig({ strength: 1.0, stageOverrides: { leveler: { windowS: 1.0 } } }));
  const w6 = polish.levelerTrack({ name: 'l', audio: clean }, core.normalizeConfig({ strength: 1.0, stageOverrides: { leveler: { windowS: 6.0 } } }));
  assert.equal(w1.metrics.windowS, 1.0);
  assert.equal(w6.metrics.windowS, 6.0);
  assert.ok(w1.metrics.maxDb > 2.0, `clean quiet voice should still receive boost (${w1.metrics.maxDb.toFixed(2)} dB)`);

  // Noisy version: high floor (-36 dBFS) under the quiet speaker (-22 dBFS -> low SNR ~14 dB)
  const noisy = Float32Array.from(clean, (v) => v + 0.016 * gauss(rng));
  const nRes = polish.levelerTrack({ name: 'ln', audio: noisy }, core.normalizeConfig({ strength: 1.0 }));
  assert.ok(allFinite(nRes.audio));
  assert.ok(nRes.metrics.maxDb < w1.metrics.maxDb - 1.5, `noisy floor should cap boost: noisy +${nRes.metrics.maxDb.toFixed(2)} dB vs clean +${w1.metrics.maxDb.toFixed(2)} dB`);
});

check('crosstalkGains: sharedPath stays time-aligned with xtSpectra hop across non-48 kHz sample rates', () => {
  for (const sr of [16000, 22050, 24000, 32000, 44100, 48000, 88200, 96000]) {
    const rng = makeRng(701 + sr);
    const n = Math.round(22 * sr);
    const host = new Float32Array(n);
    const guest = new Float32Array(n);
    const d = Math.round(0.005 * sr);
    for (let i = Math.round(20 * sr); i < Math.round(21.8 * sr); i++) host[i] = 0.3 * (rng() * 2 - 1);
    for (let i = d; i < n; i++) guest[i] = 0.125 * host[i - d];
    const res = polish.crosstalkGains([{ name: 'h', audio: host }, { name: 'g', audio: guest }], sr, 15);
    assert.ok(res !== null, `crosstalkGains missed -18 dB delayed bleed at sr=${sr}`);
    const quietSlice = res.gains[1].subarray(Math.floor(20.5 * sr / res.hop), Math.floor(21.5 * sr / res.hop));
    const minGain = Math.min(...quietSlice);
    assert.ok(minGain < -10, `expected strong attenuation at sr=${sr}, got ${minGain.toFixed(2)} dB`);
  }
});

check('declick: scales hop and gap-click limits with sample rate', () => {
  const changed = {};
  for (const sr of [16000, 24000, 48000, 96000]) {
    const rng = makeRng(801);
    const n = sr;
    const x = new Float32Array(n);
    for (let i = 0; i < n; i++) x[i] = 0.1 * Math.sin((2 * Math.PI * 220 * i) / sr);
    const cAt = Math.round(0.5 * sr);
    const cLen = Math.max(1, Math.round(0.0001 * sr));
    for (let i = 0; i < cLen; i++) x[cAt + i] += 0.6;
    const res = polish.declickTrack({ name: 'dc', audio: x }, core.normalizeConfig({ sr, strength: 0.8 }));
    assert.ok(allFinite(res.audio));
    assert.equal(res.metrics.removedClicks, 1, `expected 1 click removed at sr=${sr}`);
    assert.ok(Math.abs(res.audio[cAt]) < 0.35, `click peak not reduced at sr=${sr}: ${Math.abs(res.audio[cAt])}`);

    // 10 ms noise burst in silence: verify consistent handling across SRs (no 96 kHz miss)
    const burst = new Float32Array(2 * sr);
    const len = Math.round(0.01 * sr);
    for (let i = 0; i < len; i++) burst[sr + i] = 0.25 * (rng() * 2 - 1);
    const bRes = polish.declickTrack({ name: 'b', audio: burst }, core.normalizeConfig({ sr, strength: 0.8 }));
    changed[sr] = bRes.metrics.removedClicks;
  }
  assert.equal(changed[96000], changed[48000], `96 kHz burst handling (${changed[96000]}) diverged from 48 kHz (${changed[48000]})`);
  assert.equal(changed[16000], changed[48000], `16 kHz burst handling (${changed[16000]}) diverged from 48 kHz (${changed[48000]})`);
});

check('bh-r4: tightenTrack uses actual hop/sr at 22.05 kHz without drift', () => {
  const sr = 22050;
  const durS = 60;
  const x = new Float32Array(sr * durS);
  // Alternating 5 s speech / 5 s silence
  for (let i = 0; i < x.length; i++) {
    const t = i / sr;
    if (Math.floor(t / 5) % 2 === 0) x[i] = 0.2 * Math.sin(2 * Math.PI * 180 * t);
  }
  const res = polish.tightenTrack({ name: 't22', audio: x }, core.normalizeConfig({ sr, strength: 0.8, leadTrailS: 0 }));
  assert.ok(res.metrics.cuts.length >= 4);
  const lastCut = res.metrics.cuts.at(-1);
  // Last speech ends at 55.0 s; trailing cut must start near 55.15 s, not drifted by 0.23%
  assert.ok(Math.abs(lastCut.start - 55.15) < 0.08, `unexpected drifted cut start ${lastCut.start.toFixed(3)} s`);
});

check('bh-r6b: declick gapMaxSamples preserves exact 8-hop limit at 16/22.05/88.2 kHz', () => {
  for (const sr of [16000, 22050, 88200]) {
    const hop = Math.max(8, Math.round(32 * (sr / 48000)));
    const x = new Float32Array(sr);
    // Hop-aligned 6-hop windowed 2.4 kHz click burst spans 8 hops with filter skirts:
    // gap-interpolated to silence (<-300 dB) with exact 8-hop limit, missed (>-27 dB) with 7-hop rounding.
    const start = Math.floor((sr * 0.4) / hop) * hop;
    const len = 6 * hop;
    for (let i = 0; i < len; i++) {
      x[start + i] = 0.5 * Math.sin((2 * Math.PI * 2400 * i) / sr) * Math.sin((Math.PI * i) / (len - 1));
    }
    const res = polish.declickTrack({ name: 'g', audio: x }, core.normalizeConfig({ sr, strength: 1.0 }));
    assert.ok(allFinite(res.audio));
    assert.ok(res.metrics.removedClicks >= 1, `expected click caught at sr=${sr}, got ${res.metrics.removedClicks}`);
    let eIn = 0, eOut = 0;
    for (let i = start; i < start + len; i++) { eIn += x[i] * x[i]; eOut += res.audio[i] * res.audio[i]; }
    const db = 10 * Math.log10((eOut + 1e-30) / eIn);
    assert.ok(db < -60, `expected 8-hop gap interpolation (<-60 dB) at sr=${sr}, got ${db.toFixed(1)} dB`);
  }
});

console.log(`\npolish-check: ${passed} passed, ${failures.length} failed`);
if (failures.length > 0) process.exit(1);
