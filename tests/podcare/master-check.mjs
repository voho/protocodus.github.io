import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import * as core from '../../product/podcare/dsp/core.js';
import * as mc from '../../product/podcare/dsp/master-codec.js';

const SR = 48000;
let passed = 0;

function check(name, fn) {
  fn();
  passed++;
  console.log(`ok - ${name}`);
}

function makeRng(seed = 1234) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function allFinite(buf) {
  for (let i = 0; i < buf.length; i++) {
    if (!Number.isFinite(buf[i])) return false;
  }
  return true;
}

function rms(buf, start = 0, end = buf.length) {
  let sum = 0;
  const count = Math.max(1, end - start);
  for (let i = start; i < end; i++) sum += buf[i] * buf[i];
  return Math.sqrt(sum / count);
}

function makeSpeechLike(durS, sr = SR, amp = 0.14) {
  const n = Math.round(durS * sr);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const phrase = Math.sin(2 * Math.PI * 0.5 * t) > -0.2 ? 1 : 0;
    const syl = 0.5 + 0.5 * Math.sin(2 * Math.PI * 4.0 * t);
    const f0 = 150 + 15 * Math.sin(2 * Math.PI * 0.7 * t);
    let s = 0;
    for (let h = 1; h <= 20; h++) s += (1 / (h ** 1.35)) * Math.sin(2 * Math.PI * h * f0 * t);
    out[i] = phrase * syl * s * amp;
  }
  return out;
}

/** Measure gain reduction (in dB, <= 0) over a probe region against the dry carrier amplitude. */
function measureProbeGrDb(dry, wet, startS, endS, sr = SR) {
  const i0 = Math.round(startS * sr);
  const i1 = Math.round(endS * sr);
  return 20 * Math.log10(Math.max(rms(wet, i0, i1), 1e-12) / Math.max(rms(dry, i0, i1), 1e-12));
}

// ---------------------------------------------------------------------------
// Subsystem 1: Dual-stage program-dependent crest-aware compressor
// ---------------------------------------------------------------------------

check('compress: strength=0 and ratio=1 bypass cleanly', () => {
  const sig = makeSpeechLike(1.0);
  const out0 = mc.compress(sig, SR, { strength: 0 });
  assert.deepEqual(out0, sig);
  const outR1 = mc.compress(sig, SR, { strength: 0.8, stageOverrides: { master: { compRatio: 1.0 } } });
  assert.deepEqual(outR1, sig);
});

check('compress: dual-stage release recovers faster after short transient than after sustained load', () => {
  const cfg = core.normalizeConfig({
    strength: 0.8,
    stageOverrides: { master: { compRatio: 4.0, compThreshold: 0.1 } },
  });
  const durS = 2.0;
  const n = Math.round(durS * SR);
  const carrierAmp = 0.04; // well below threshold (-28 dBFS vs -20 dBFS threshold)
  const burstAmp = 0.8;    // ~18 dB above threshold -> strong GR

  const buildSignal = (burstStartS, burstEndS) => {
    const x = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      const amp = t >= burstStartS && t < burstEndS ? burstAmp : carrierAmp;
      x[i] = amp * Math.sin(2 * Math.PI * 1000 * t);
    }
    return x;
  };

  // Short 20 ms transient burst ending at t = 1.20 s
  const shortDry = buildSignal(1.18, 1.20);
  // Sustained 1.00 s loud tone ending at t = 1.20 s
  const longDry = buildSignal(0.20, 1.20);

  const shortWet = mc.compress(shortDry, SR, cfg, 1.0);
  const longWet = mc.compress(longDry, SR, cfg, 1.0);
  assert.ok(allFinite(shortWet) && allFinite(longWet));

  // Right after release starts (1.23–1.25 s): both should still have noticeable GR
  const shortEarlyGr = measureProbeGrDb(shortDry, shortWet, 1.23, 1.25);
  const longEarlyGr = measureProbeGrDb(longDry, longWet, 1.23, 1.25);
  assert.ok(shortEarlyGr < -1.0 && longEarlyGr < -2.0,
    `expected significant early GR: short=${shortEarlyGr.toFixed(2)} dB, long=${longEarlyGr.toFixed(2)} dB`);

  // Mid recovery (1.30–1.34 s, 100–140 ms post-burst): fast ~60 ms transient stage should have
  // recovered substantially more than the slow ~220 ms sustained opto stage.
  const shortMidGr = measureProbeGrDb(shortDry, shortWet, 1.30, 1.34);
  const longMidGr = measureProbeGrDb(longDry, longWet, 1.30, 1.34);
  assert.ok(shortMidGr > longMidGr + 2.0,
    `dual-stage release mismatch at +120ms: short=${shortMidGr.toFixed(2)} dB vs long=${longMidGr.toFixed(2)} dB`);
  assert.ok(Math.abs(shortMidGr) < 2.0,
    `short transient should mostly recover by +120ms, got ${shortMidGr.toFixed(2)} dB`);
  assert.ok(longMidGr < -2.5,
    `sustained load should still be releasing smoothly at +120ms, got ${longMidGr.toFixed(2)} dB`);
});

check('compress: high-crest transient limits slow opto memory more than low-crest sustained burst', () => {
  const cfg = core.normalizeConfig({
    strength: 0.8,
    stageOverrides: { master: { compRatio: 4.0, compThreshold: 0.08 } },
  });
  const n = SR * 2;
  const carrierAmp = 0.02;
  const rng = makeRng(99);
  const spiky = new Float32Array(n);
  const steady = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const carrier = carrierAmp * Math.sin(2 * Math.PI * 1000 * t);
    if (t >= 0.4 && t < 1.0) {
      // Steady low-crest sine (~3 dB crest)
      steady[i] = 0.4 * Math.sin(2 * Math.PI * 1000 * t);
      // High-crest spiky impulse train with comparable K-weighted RMS energy
      const inPulse = (i % 480) < 16;
      spiky[i] = inPulse ? 1.8 * (rng() < 0.5 ? 1 : -1) : carrier;
    } else {
      steady[i] = carrier;
      spiky[i] = carrier;
    }
  }
  const wetSteady = mc.compress(steady, SR, cfg, 1.0);
  const wetSpiky = mc.compress(spiky, SR, cfg, 1.0);
  const grSteadyDuring = measureProbeGrDb(steady, wetSteady, 0.85, 0.99);
  const grSpikyDuring = measureProbeGrDb(spiky, wetSpiky, 0.85, 0.99);
  const grSteadyAfter = measureProbeGrDb(steady, wetSteady, 1.14, 1.18);
  const grSpikyAfter = measureProbeGrDb(spiky, wetSpiky, 1.14, 1.18);
  // Normalize recovery fraction relative to GR held at end of burst
  const steadyRetained = grSteadyAfter / Math.min(-0.5, grSteadyDuring);
  const spikyRetained = grSpikyAfter / Math.min(-0.5, grSpikyDuring);
  assert.ok(spikyRetained < steadyRetained - 0.12,
    `expected spiky crest to release more cleanly: spiky=${(spikyRetained * 100).toFixed(1)}% vs steady=${(steadyRetained * 100).toFixed(1)}%`);
});

check('compress: honors compAttackMs, compReleaseMs, and compKneeDb overrides', () => {
  const n = SR * 2;
  const dry = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const amp = t >= 0.3 && t < 1.0 ? 0.5 : 0.03;
    dry[i] = amp * Math.sin(2 * Math.PI * 1000 * t);
  }
  const baseOverrides = { compRatio: 4.0, compThreshold: 0.1 };

  // Attack: fast 2 ms attenuates the first 10 ms more than slow 40 ms
  const attFast = mc.compress(dry, SR, { strength: 0.8, stageOverrides: { master: { ...baseOverrides, compAttackMs: 2 } } });
  const attSlow = mc.compress(dry, SR, { strength: 0.8, stageOverrides: { master: { ...baseOverrides, compAttackMs: 40 } } });
  const grFast = measureProbeGrDb(dry, attFast, 0.30, 0.312);
  const grSlow = measureProbeGrDb(dry, attSlow, 0.30, 0.312);
  assert.ok(grFast < grSlow - 0.8, `fast attack should clamp harder: fast=${grFast.toFixed(2)} vs slow=${grSlow.toFixed(2)}`);

  // Release: 50 ms recovers much faster than 450 ms after sustained tone
  const relFast = mc.compress(dry, SR, { strength: 0.8, stageOverrides: { master: { ...baseOverrides, compReleaseMs: 50 } } });
  const relSlow = mc.compress(dry, SR, { strength: 0.8, stageOverrides: { master: { ...baseOverrides, compReleaseMs: 450 } } });
  const rFastGr = measureProbeGrDb(dry, relFast, 1.12, 1.16);
  const rSlowGr = measureProbeGrDb(dry, relSlow, 1.12, 1.16);
  assert.ok(rFastGr > rSlowGr + 2.5, `50 ms release should recover faster than 450 ms: fast=${rFastGr.toFixed(2)} vs slow=${rSlowGr.toFixed(2)}`);

  // Knee: hard knee (0 dB) leaves signal 2 dB below threshold untouched; soft knee (12 dB) compresses it
  const sub = new Float32Array(SR);
  const subAmp = 0.2 * core.dbToLin(-2); // -2 dB relative to threshold 0.2 (RMS ≈ 0.112 -> adjust directly)
  // Compute sine with RMS = 0.2 * 10^(-2/20) taking K-weighting at 1 kHz (+0.69 dB) into account
  for (let i = 0; i < sub.length; i++) sub[i] = subAmp * Math.SQRT2 * core.dbToLin(-0.69) * Math.sin(2 * Math.PI * 1000 * i / SR);
  const kneeHard = mc.compress(sub, SR, { strength: 0.8, stageOverrides: { master: { compRatio: 4.0, compThreshold: 0.2, compKneeDb: 0 } } });
  const kneeSoft = mc.compress(sub, SR, { strength: 0.8, stageOverrides: { master: { compRatio: 4.0, compThreshold: 0.2, compKneeDb: 12 } } });
  const hardGr = measureProbeGrDb(sub, kneeHard, 0.2, 0.8);
  const softGr = measureProbeGrDb(sub, kneeSoft, 0.2, 0.8);
  assert.ok(Math.abs(hardGr) < 0.05, `hard knee should leave -2 dB signal untouched, got ${hardGr.toFixed(3)} dB`);
  assert.ok(softGr < -0.5, `12 dB soft knee should compress -2 dB signal, got ${softGr.toFixed(3)} dB`);
});

check('compress: level invariance and 10 s CPU budget', () => {
  const prog = makeSpeechLike(10);
  const cfg = core.normalizeConfig({ strength: 0.8 });
  mc.compress(prog, SR, cfg, 1.0); // warmup
  const t0 = performance.now();
  const loud = mc.compress(prog, SR, cfg, 1.0);
  const ms = performance.now() - t0;
  const quiet = mc.compress(prog.map((v) => v * 0.25), SR, cfg, 0.25);
  let maxErr = 0;
  for (let i = 0; i < prog.length; i++) maxErr = Math.max(maxErr, Math.abs(quiet[i] * 4 - loud[i]));
  assert.ok(maxErr < 1e-5, `level invariance error ${maxErr}`);
  assert.ok(ms < 100, `compress(10s) too slow: ${ms.toFixed(1)} ms`);
  console.log(`  [cpu] compress(10s): ${ms.toFixed(2)} ms`);
});

check('masterTrack: manual compAttackMs/compReleaseMs/compKneeDb override keepDynamics on clear tracks', () => {
  const clean = makeSpeechLike(2.0);
  const base = mc.masterTrack({ audio: clean, clear: true }, core.normalizeConfig({}));
  assert.doesNotMatch(base.log, /comp \d/);
  const tuned = mc.masterTrack(
    { audio: clean, clear: true },
    core.normalizeConfig({ stageOverrides: { master: { compAttackMs: 5, compReleaseMs: 180, compKneeDb: 9 } } }),
  );
  assert.match(tuned.log, /comp \d/);
});

// ---------------------------------------------------------------------------
// Subsystem 2: Dual-stage true-peak limiter + localized overshoot micro-trim
// ---------------------------------------------------------------------------

check('limiter: dual-stage release clears isolated click fast without pumping sustained recovery', () => {
  const ceilDb = -3.0;
  const n = SR * 2;
  const carrier = 0.08;
  const build = (startS, endS, burstAmp) => {
    const x = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      const amp = t >= startS && t < endS ? burstAmp : carrier;
      x[i] = amp * Math.sin(2 * Math.PI * 1000 * t);
    }
    return x;
  };
  // Single isolated 1 ms click vs sustained 350 ms hot burst ending at t = 1.00 s
  const clickDry = build(0.999, 1.000, 1.4);
  const sustDry = build(0.650, 1.000, 1.4);
  const clickWet = mc.applyTruePeakLimiter(clickDry, SR, ceilDb);
  const sustWet = mc.applyTruePeakLimiter(sustDry, SR, ceilDb);
  assert.ok(allFinite(clickWet) && allFinite(sustWet));
  assert.ok(mc.measureLoudness(clickWet, SR).truePeakDb <= ceilDb + 1e-4);
  assert.ok(mc.measureLoudness(sustWet, SR).truePeakDb <= ceilDb + 1e-4);

  // At +60..80 ms after burst ends, isolated click should be almost completely recovered
  // while sustained limiting still holds smooth slow release.
  const clickGr = measureProbeGrDb(clickDry, clickWet, 1.06, 1.08);
  const sustGr = measureProbeGrDb(sustDry, sustWet, 1.06, 1.08);
  assert.ok(Math.abs(clickGr) < 0.7, `isolated click pumped adjacent word: ${clickGr.toFixed(2)} dB`);
  assert.ok(sustGr < clickGr - 2.0, `sustained limiting should hold smoother slow release: sust=${sustGr.toFixed(2)} vs click=${clickGr.toFixed(2)}`);
});

check('limiter: localized overshoot micro-trim enforces brickwall dBTP and preserves clean regions & LUFS', () => {
  const ceilDb = -2.0;
  const speech = makeSpeechLike(8.0, SR, 0.25);
  const prog = speech.slice();
  // Insert isolated Nyquist-adjacent intersample spikes in quiet phrase gaps/onsets
  // so we verify brickwall dBTP, bit-exact clean speech preservation (no global
  // safety trim), and integrated LUFS preserved within ±0.05 LU.
  for (const posS of [1.8, 5.8]) {
    const idx = Math.round(posS * SR);
    for (let k = 0; k < 4; k++) {
      prog[idx + k] += (k % 2 === 0 ? 1 : -1) * 1.45;
    }
  }
  const speechLufs = mc.measureLoudness(speech, SR, false).lufsDualMono;
  const limited = mc.applyTruePeakLimiter(prog, SR, ceilDb);
  assert.ok(allFinite(limited));
  const m = mc.measureLoudness(limited, SR);
  assert.ok(m.truePeakDb <= ceilDb + 1e-4, `residual true peak ${m.truePeakDb.toFixed(4)} > ${ceilDb}`);

  // Independent 8x oversampling peak check around the first spike
  const s0 = Math.round(1.8 * SR);
  const os = core.resampleAudio(limited.subarray(s0 - 4000, s0 + 4000), SR, 8 * SR);
  let osPeak = 0;
  for (let i = 0; i < os.length; i++) osPeak = Math.max(osPeak, Math.abs(os[i]));
  assert.ok(core.linToDb(osPeak) <= ceilDb + 0.05, `8x oversampled peak ${core.linToDb(osPeak).toFixed(3)} dBTP`);

  // Clean speech well away from the spikes must remain bit-identical (no global whole-track safety trim!)
  let cleanMaxDiff = 0;
  for (let i = 0; i < Math.round(1.5 * SR); i++) {
    cleanMaxDiff = Math.max(cleanMaxDiff, Math.abs(limited[i] - prog[i]));
  }
  assert.equal(cleanMaxDiff, 0, `expected bit-identical clean prefix, got max diff ${cleanMaxDiff}`);

  // Integrated LUFS matches the un-spiked speech within ±0.05 LU
  const lufsDelta = Math.abs(m.lufsDualMono - speechLufs);
  assert.ok(lufsDelta <= 0.05, `expected LUFS preservation <= 0.05 LU, got ${lufsDelta.toFixed(4)} LU`);
});

check('limiter: 10 s CPU budget', () => {
  const prog = makeSpeechLike(10, SR, 0.35);
  for (let i = 12000; i < prog.length; i += 24000) prog[i] += 0.95;
  mc.applyTruePeakLimiter(prog, SR, -2.5); // warmup
  const t0 = performance.now();
  const out = mc.applyTruePeakLimiter(prog, SR, -2.5);
  const ms = performance.now() - t0;
  assert.ok(mc.measureLoudness(out, SR).truePeakDb <= -2.5 + 1e-4);
  assert.ok(ms < 150, `applyTruePeakLimiter(10s) too slow: ${ms.toFixed(1)} ms`);
  console.log(`  [cpu] applyTruePeakLimiter(10s): ${ms.toFixed(2)} ms`);
});

// ---------------------------------------------------------------------------
// Subsystem 3: Optimized 2x oversampled harmonic air exciter
// ---------------------------------------------------------------------------

function bandPower(buf, sr, lo, hi) {
  const sos = core.butterworthSos(2, [lo, hi], 'bandpass', sr);
  const y = core.sosfiltfilt(sos, buf, 96);
  let sum = 0;
  for (let i = 0; i < y.length; i++) sum += y[i] * y[i];
  return sum / Math.max(1, y.length);
}

check('exciter: adds harmonic air to dull voice, stays zero-shift, protects sibilants & bypasses at 0', () => {
  const cfg = core.normalizeConfig({ strength: 0.8 });
  const dull = makeSpeechLike(3.0, SR, 0.14);
  const out0 = mc.applyExciter(dull, SR, { strength: 0 }, 1.0);
  assert.deepEqual(out0, dull);

  // Dull voice gains > 2 dB air in 6–12 kHz without adding low-end mud
  const excited = mc.applyExciter(dull, SR, cfg, 1.0);
  assert.ok(allFinite(excited));
  const airBefore = bandPower(dull, SR, 6000, 12000);
  const airAfter = bandPower(excited, SR, 6000, 12000);
  const airGainDb = 10 * Math.log10(Math.max(airAfter, 1e-20) / Math.max(airBefore, 1e-20));
  assert.ok(airGainDb > 2.0, `expected > 2 dB air lift on dull voice, got ${airGainDb.toFixed(2)} dB`);

  // Zero-shift alignment check: cross-correlation peak between dry and excited stays at lag 0
  let bestLag = 0;
  let bestCorr = -Infinity;
  for (let lag = -8; lag <= 8; lag++) {
    let c = 0;
    for (let i = SR; i < SR * 2; i++) c += dull[i] * excited[i + lag];
    if (c > bestCorr) {
      bestCorr = c;
      bestLag = lag;
    }
  }
  assert.equal(bestLag, 0, `expected zero-shift lag=0, got ${bestLag}`);

  // Sibilance guard: a short intense 7.5 kHz burst inside a dull voice should NOT be boosted
  const sib = dull.slice();
  const s0 = Math.round(1.2 * SR);
  for (let i = 0; i < Math.round(0.08 * SR); i++) {
    sib[s0 + i] += 0.25 * Math.sin(2 * Math.PI * 7500 * i / SR);
  }
  const sibOut = mc.applyExciter(sib, SR, cfg, 1.0);
  const sibGainDb = 20 * Math.log10(rms(sibOut, s0 + 480, s0 + 3000) / rms(sib, s0 + 480, s0 + 3000));
  assert.ok(sibGainDb < 0.2, `sibilant burst was over-excited by ${sibGainDb.toFixed(3)} dB`);
});

check('exciter: 2x oversampling suppresses aliasing and sub-band leakage', () => {
  // Feed a dull voice plus a subtle 10 kHz tone while keeping the overall program
  // dull enough for airProfile() to engage the exciter.
  const cfg = core.normalizeConfig({ strength: 0.9, exciterDrive: 5.0 });
  const sig = makeSpeechLike(2.0, SR, 0.25);
  for (let i = 0; i < sig.length; i++) {
    sig[i] += 0.0012 * Math.sin(2 * Math.PI * 10000 * i / SR);
  }
  const wet = mc.applyExciter(sig, SR, cfg, 1.0);
  assert.notStrictEqual(wet, sig, 'exciter should engage on dull signal');
  const diff = new Float32Array(sig.length);
  for (let i = 0; i < sig.length; i++) diff[i] = wet[i] - sig[i];
  assert.ok(allFinite(diff));
  const subLowEnergy = bandPower(diff, SR, 500, 1500);
  const subEnergy = bandPower(diff, SR, 500, 2500);
  const airEnergy = bandPower(diff, SR, 4500, 15000);
  assert.ok(airEnergy > 1e-8, `expected active harmonic air energy, got ${airEnergy}`);
  const ratioLowDb = 10 * Math.log10(Math.max(subLowEnergy, 1e-24) / airEnergy);
  const ratioDb = 10 * Math.log10(Math.max(subEnergy, 1e-24) / airEnergy);
  assert.ok(ratioLowDb < -40, `expected < -40 dB (500–1500 Hz) sub-band leakage, got ${ratioLowDb.toFixed(1)} dB`);
  assert.ok(ratioDb < -20, `expected < -20 dB (500–2500 Hz) sub-band leakage, got ${ratioDb.toFixed(1)} dB`);
});

check('exciter: multi-chunk 18 s path reuses scratch cleanly without boundary clicks', () => {
  const prog = makeSpeechLike(18, SR, 0.14);
  const cfg = core.normalizeConfig({ strength: 0.8 });
  const out = mc.applyExciter(prog, SR, cfg, 1.0);
  assert.equal(out.length, prog.length);
  assert.ok(allFinite(out));
  // Check across the 15 s chunk seam (samples 15*SR-200 .. 15*SR+200) for discontinuities
  const seam = 15 * SR;
  let maxStep = 0;
  for (let i = seam - 200; i < seam + 200; i++) {
    maxStep = Math.max(maxStep, Math.abs((out[i] - prog[i]) - (out[i - 1] - prog[i - 1])));
  }
  assert.ok(maxStep < 0.01, `unexpected seam discontinuity at 15 s boundary: ${maxStep}`);
});

check('exciter: 10 s CPU speedup check', () => {
  const prog = makeSpeechLike(10, SR, 0.14);
  const cfg = core.normalizeConfig({ strength: 0.8 });
  mc.applyExciter(prog, SR, cfg, 1.0); // warmup
  // The fastest of several runs: a shared test machine can interrupt any single one.
  let ms = Infinity, out;
  for (let i = 0; i < 5; i++) {
    const t0 = performance.now();
    out = mc.applyExciter(prog, SR, cfg, 1.0);
    ms = Math.min(ms, performance.now() - t0);
  }
  assert.ok(allFinite(out));
  // Baseline was 111.41 ms (excite2x ~71 ms -> ~17 ms, ~4.1x faster; end-to-end ~1.93x faster)
  assert.ok(ms < 75, `applyExciter(10s) expected speedup vs 111.4 ms baseline, got ${ms.toFixed(1)} ms`);
  console.log(`  [cpu] applyExciter(10s): ${ms.toFixed(2)} ms (baseline 111.41 ms)`);
});

check('filters: digital silence costs no more than sound', () => {
  // A filter state left to decay into subnormal numbers ran about nine times slower.
  const sound = makeSpeechLike(4, SR, 0.14).map((v, i) => v + 0.01 * Math.sin(i));
  const pauses = sound.map((v, i) => (i % SR < SR / 2 ? v : 0));
  const sos = core.butterworthSos(2, [4000, 16000], 'bandpass', SR);
  const fastest = audio => {
    let ms = Infinity;
    for (let i = 0; i < 9; i++) {
      const t0 = performance.now();
      core.sosfiltfilt(sos, audio, 96);
      ms = Math.min(ms, performance.now() - t0);
    }
    return ms;
  };
  fastest(sound); // warmup
  const ratio = fastest(pauses) / fastest(sound);
  assert.ok(ratio < 2, `a signal with pauses took ${ratio.toFixed(1)} times as long`);
});

// ---------------------------------------------------------------------------
// Subsystem 4: Bookends & multi-target delivery convergence
// ---------------------------------------------------------------------------

function makeJingle(durS, freq = 330, amp = 0.25, sr = SR) {
  const n = Math.round(durS * sr);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const env = Math.min(1, i / 480, (n - 1 - i) / 480);
    out[i] = env * amp * (Math.sin(2 * Math.PI * freq * i / sr) + 0.3 * Math.sin(2 * Math.PI * freq * 1.5 * i / sr));
  }
  return out;
}

check('delivery: masterTrack + finalizeDelivery converge on -23, -19/-3, -16, -14 targets', () => {
  const targets = [
    { name: 'broadcast', lufs: -23, truePeakDb: -1.0, tpLimiterMarginDb: 0.5 },
    { name: 'audiobook', lufs: -19, truePeakDb: -3.0, tpLimiterMarginDb: 0.3 },
    { name: 'podcast',   lufs: -16, truePeakDb: -1.5, tpLimiterMarginDb: 1.0 },
    { name: 'social',    lufs: -14, truePeakDb: -1.0, tpLimiterMarginDb: 0.5 },
  ];
  const intro = makeJingle(1.2, 330);
  const outro = makeJingle(1.0, 262);
  for (const spikes of [false, true]) {
    const prog = makeSpeechLike(6.0, SR, 0.14);
    if (spikes) {
      for (let i = Math.round(0.3 * SR); i < prog.length; i += Math.round(0.8 * SR)) prog[i] += 0.85;
    }
    for (const target of targets) {
      const cfg = core.normalizeConfig({ ...target, strength: 0.8 });
      const res = mc.masterTrack({ name: 'prog', audio: prog }, cfg, { intro, outro });
      assert.ok(allFinite(res.audio));
      assert.equal(res.metrics.joined, true);
      const fin = mc.finalizeDelivery(res.audio, SR, cfg);
      const qc = fin.qc;
      const tpLimit = cfg.truePeakDb - cfg.tpLimiterMarginDb;
      assert.equal(qc.ok, true, `${target.name} spikes=${spikes} QC failed: ${qc.warnings.join('; ')}`);
      assert.ok(Math.abs(qc.lufsDualMono - cfg.lufs) <= 0.05,
        `${target.name} spikes=${spikes} LUFS ${qc.lufsDualMono.toFixed(2)} vs ${cfg.lufs}`);
      assert.ok(qc.truePeakDb <= tpLimit + 0.01,
        `${target.name} spikes=${spikes} TP ${qc.truePeakDb.toFixed(2)} > ${tpLimit}`);
    }
  }
});

check('bookends: hard-cut edges crossfade without clicks and nocut skips bookends', () => {
  const prog = new Float32Array(SR * 2);
  const intro = new Float32Array(SR);
  const outro = new Float32Array(SR);
  // Constant opposite-polarity edges at the exact join points to stress click suppression
  for (let i = 0; i < prog.length; i++) prog[i] = -0.22 * Math.cos(2 * Math.PI * 180 * i / SR);
  for (let i = 0; i < intro.length; i++) intro[i] = 0.22;
  for (let i = 0; i < outro.length; i++) outro[i] = 0.22;

  const cfg = core.normalizeConfig({ lufs: -16, truePeakDb: -1.5, tpLimiterMarginDb: 1.0, strength: 0.8 });
  const joined = mc.masterTrack({ name: 'edge', audio: prog }, cfg, { intro, outro });
  assert.ok(allFinite(joined.audio));
  assert.equal(joined.metrics.joined, true);
  // Measure max sample-to-sample step across both join regions
  const j1 = Math.round(joined.metrics.introS * SR);
  let step1 = 0;
  for (let i = Math.max(1, j1 - 300); i < Math.min(joined.audio.length, j1 + 300); i++) {
    step1 = Math.max(step1, Math.abs(joined.audio[i] - joined.audio[i - 1]));
  }
  const j2 = joined.audio.length - outro.length;
  let step2 = 0;
  for (let i = Math.max(1, j2 - 300); i < Math.min(joined.audio.length, j2 + 300); i++) {
    step2 = Math.max(step2, Math.abs(joined.audio[i] - joined.audio[i - 1]));
  }
  assert.ok(step1 < 0.05 && step2 < 0.05, `click detected at bookend join: intro=${step1.toFixed(4)} outro=${step2.toFixed(4)}`);

  // nocut keeps original timeline and skips bookends
  const nocut = mc.masterTrack({ name: 'edge', audio: prog }, { ...cfg, nocut: true }, { intro, outro });
  assert.equal(nocut.metrics.joined, false);
  assert.equal(nocut.audio.length, prog.length);
  assert.match(nocut.log, /nocut/);

  // finalizeDelivery handles partial unnormalized config safely
  const finPartial = mc.finalizeDelivery(joined.audio, SR, { lufs: -16, truePeakDb: -1.5 });
  assert.ok(finPartial.qc.finite && finPartial.qc.truePeakDb <= -1.5 + 0.01);
});

check('bookends: dynamic jingle on audiobook (-19/-3) stays within limiter ceiling without clipping', () => {
  const cfg = core.normalizeConfig({ lufs: -19, truePeakDb: -3.0, tpLimiterMarginDb: 0.3, strength: 0.8 });
  const prog = makeSpeechLike(4.0, SR, 0.14);
  const hotIntro = makeJingle(1.0, 440, 0.9);
  const res = mc.masterTrack({ name: 'book', audio: prog }, cfg, { intro: hotIntro });
  const qc = mc.verifyDelivery(res.audio, SR, cfg);
  assert.ok(qc.ok, `audiobook with hot intro failed QC: ${qc.warnings.join('; ')}`);
  assert.ok(qc.truePeakDb <= -3.3 + 0.01, `audiobook TP ${qc.truePeakDb.toFixed(2)} > -3.3`);
});

check('effExciterAmount: clamps negative cfg.exciterAmount to 0', () => {
  const c = core.normalizeConfig({ exciterAmount: -1.5 });
  assert.equal(core.effExciterAmount(c), 0);
  const cOv = core.normalizeConfig({ stageOverrides: { master: { exciterAmount: -1.5 } } });
  assert.equal(core.effExciterAmount(cOv), 0);
});

console.log(`master-check: ${passed} passed, 0 failed`);
