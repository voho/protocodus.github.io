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

console.log(`master-check: ${passed} passed, 0 failed`);
