// Podcare preset, strength-curve, hard-bypass, and optional-parameter checks.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as core from '../../product/podcare/dsp/core.js';
import { STAGE_CATALOG, runPipeline } from '../../product/podcare/dsp/pipeline.js';
import { FACTORY_PRESETS, getFactoryPreset } from '../../product/podcare/presets.js';

const SR = 48000;
const STRENGTH_SWEEP = [0, 0.01, 0.45, 0.8, 0.95, 1.0];

let passed = 0;
let failed = 0;

async function test(name, fn) {
  const t0 = performance.now();
  try {
    await fn();
    passed++;
    console.log(`PASS  ${name} (${(performance.now() - t0).toFixed(1)} ms)`);
  } catch (err) {
    failed++;
    console.error(`FAIL  ${name}`);
    console.error(err?.stack || err);
  }
}

function makeVoiceLike(durationS, { sr = SR, seed = 42, f0 = 155, amp = 0.22, pauseAtS = null, pauseLenS = 2.0, noise = 0.008 } = {}) {
  const n = Math.round(durationS * sr);
  const out = new Float32Array(n);
  let state = seed >>> 0;
  const rand = () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 4294967296 - 0.5;
  };
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    if (pauseAtS !== null && t >= pauseAtS && t < pauseAtS + pauseLenS) {
      out[i] = rand() * noise;
      continue;
    }
    const syl = 0.5 + 0.5 * Math.sin(2 * Math.PI * 3.4 * t);
    const env = 0.2 + 0.8 * syl * syl;
    const carrier =
      0.55 * Math.sin(2 * Math.PI * f0 * t) +
      0.30 * Math.sin(2 * Math.PI * 2 * f0 * t) +
      0.18 * Math.sin(2 * Math.PI * 3 * f0 * t) +
      0.10 * Math.sin(2 * Math.PI * 5 * f0 * t);
    out[i] = amp * env * carrier + rand() * noise;
  }
  return out;
}

const ALL_OVERRIDES = {
  dropouts: { strength: 0.9, maxGapMs: 40 },
  repair: { strength: 0.9, declickThreshold: 7, declipThreshold: 7 },
  dehum: { strength: 0.9, maxHarmonics: 18, mainsHz: 60, marginDb: 8 },
  dethump: { strength: 0.9, marginDb: 14, depthDb: 16, lowHz: 200 },
  denoise: { strength: 0.9, attenLimDb: 30 },
  dereverb: { strength: 0.9, tailDb: 15, taps: 20, iterations: 2 },
  declick: { strength: 0.9, crest: 10 },
  deess: { strength: 0.9, thresholdDb: -6, maxDb: 12 },
  tonebalance: { strength: 0.9, correction: 0.9, warmthDb: 3, presenceDb: -2, airDb: 4 },
  resonance: { strength: 0.9, marginDb: 8, maxCutDb: 9 },
  gate: { strength: 0.9, depthDb: 18, holdMs: 250 },
  breath: { strength: 0.9, depthDb: 12 },
  mixdown: { strength: 0.9, depthDb: 15 },
  tighten: { strength: 0.9, maxPauseS: 1.5, targetPauseS: 0.5 },
  leveler: { strength: 0.9, rangeDb: 8, windowS: 5.0 },
  master: { strength: 0.9, exciterAmount: 1.5, compRatio: 3, compThreshold: 0.15, compAttackMs: 4, compReleaseMs: 300, compKneeDb: 12 },
};

await test('strength curves: monotonic progression across [0, 0.01, 0.45, 0.8, 0.95, 1.0] with no dead zones', () => {
  const increasing = [
    ['repairMix', (c) => core.repairMix(c, 'repair')],
    ['dropoutMaxGapMs', core.dropoutMaxGapMs],
    ['dehumMaxHarmonics', core.dehumMaxHarmonics],
    ['dethumpDepthDb', core.dethumpDepthDb],
    ['dfAttenLimDb(neural)', (c) => core.dfAttenLimDb(c, 'neural', false)],
    ['dfAttenLimDb(spectral)', (c) => core.dfAttenLimDb(c, 'spectral', false)],
    ['dfAttenLimDb(echo)', (c) => core.dfAttenLimDb(c, 'neural', true)],
    ['wpeTaps', core.wpeTaps],
    ['wpeIterations', core.wpeIterations],
    ['dereverbTailDb', core.dereverbTailDb],
    ['deessMaxDb', core.deessMaxDb],
    ['eqCorrection', core.eqCorrection],
    ['resonanceMaxCutDb', core.resonanceMaxCutDb],
    ['gateDepthDb', core.gateDepthDb],
    ['breathDepthDb', core.breathDepthDb],
    ['crosstalkDepthDb', core.crosstalkDepthDb],
    ['pauseAmounts.gap', (c) => core.pauseAmounts(c).gap],
    ['pauseAmounts.outer', (c) => core.pauseAmounts(c).outer],
    ['levelerRangeDb', core.levelerRangeDb],
    ['compRatio', core.compRatio],
    ['effExciterAmount', core.effExciterAmount],
  ];

  const decreasing = [
    ['repairDeclickThreshold', core.repairDeclickThreshold],
    ['repairDeclipThreshold', core.repairDeclipThreshold],
    ['dehumMarginDb', core.dehumMarginDb],
    ['dethumpMarginDb', core.dethumpMarginDb],
    ['declickCrest', core.declickCrest],
    ['deessThresholdDb', core.deessThresholdDb],
    ['resonanceMarginDb', core.resonanceMarginDb],
    ['effMaxPause', core.effMaxPause],
    ['effTargetPause', core.effTargetPause],
    ['compThreshold', core.compThreshold],
  ];

  // Check active dead zones at s=0.01 (wpeTaps/wpeIterations are integer steps that activate smoothly via dereverbTailDb).
  const allowEqualAt001 = new Set(['wpeTaps', 'wpeIterations']);

  for (const [label, fn] of increasing) {
    const vals = STRENGTH_SWEEP.map((s) => fn(core.normalizeConfig({ strength: s })));
    for (let i = 1; i < vals.length; i++) {
      assert.ok(vals[i] >= vals[i - 1], `${label} not monotonic non-decreasing at s=${STRENGTH_SWEEP[i]}: ${vals}`);
    }
    if (!allowEqualAt001.has(label)) {
      assert.ok(vals[1] > vals[0], `${label} has a dead zone at s=0.01: ${vals}`);
    }
    assert.ok(vals.at(-1) > vals[0], `${label} has zero span: ${vals}`);
  }

  for (const [label, fn] of decreasing) {
    const vals = STRENGTH_SWEEP.map((s) => fn(core.normalizeConfig({ strength: s })));
    for (let i = 1; i < vals.length; i++) {
      assert.ok(vals[i] <= vals[i - 1], `${label} not monotonic non-increasing at s=${STRENGTH_SWEEP[i]}: ${vals}`);
    }
    assert.ok(vals[1] < vals[0], `${label} has a dead zone at s=0.01: ${vals}`);
    assert.ok(vals.at(-1) < vals[0], `${label} has zero span: ${vals}`);
  }

  assert.deepEqual(
    STRENGTH_SWEEP.map((s) => core.dehumMaxHarmonics(core.normalizeConfig({ strength: s }))),
    [0, 1, 5, 10, 11, 12],
    'dehumMaxHarmonics sweep should have no 1% dead zone and keep 0/10/12 anchors',
  );
  assert.equal(core.DEFAULT_CONFIG.deessHiHz, 11000, 'default deessHiHz should cover bright mics up to 11 kHz');
});

await test('strength=0 hard bypass: blocks ALL overrides in core helpers and end-to-end pipeline', async () => {
  const c0 = core.normalizeConfig({ strength: 0, stageOverrides: ALL_OVERRIDES, exciterAmount: 1.5, maxPauseS: 1.0, targetPauseS: 0.3 });

  assert.equal(core.stageStrength(c0, 'repair'), 0);
  assert.equal(core.repairMix(c0, 'repair'), 0);
  assert.equal(core.dropoutMaxGapMs(c0), 0);
  assert.equal(core.repairDeclickThreshold(c0), 12);
  assert.equal(core.repairDeclipThreshold(c0), 14);
  assert.equal(core.dehumMaxHarmonics(c0), 0);
  assert.equal(core.dehumMainsHz(c0), 0);
  assert.equal(core.dehumMarginDb(c0), 20);
  assert.equal(core.dethumpMarginDb(c0), 27);
  assert.equal(core.dethumpDepthDb(c0), 0);
  assert.equal(core.dethumpLowHz(c0), 150);
  assert.equal(core.dfAttenLimDb(c0, 'neural'), 0);
  assert.equal(core.dfAttenLimDb(c0, 'spectral'), 0);
  assert.equal(core.wpeTaps(c0), 8);
  assert.equal(core.wpeIterations(c0), 1);
  assert.equal(core.dereverbTailDb(c0), 0);
  assert.equal(core.declickCrest(c0), 40);
  assert.equal(core.deessThresholdDb(c0), 6);
  assert.equal(core.deessMaxDb(c0), 0);
  assert.equal(core.eqCorrection(c0), 0);
  assert.equal(core.toneWarmthDb(c0), 0);
  assert.equal(core.tonePresenceDb(c0), 0);
  assert.equal(core.toneAirDb(c0), 0);
  assert.equal(core.resonanceMarginDb(c0), 18);
  assert.equal(core.resonanceMaxCutDb(c0), 0);
  assert.equal(core.gateDepthDb(c0), 0);
  assert.equal(core.gateHoldMs(c0), 120);
  assert.equal(core.breathDepthDb(c0), 0);
  assert.equal(core.crosstalkDepthDb(c0), 0);
  assert.equal(core.effMaxPause(c0), 4.0);
  assert.equal(core.effTargetPause(c0), 1.2);
  assert.deepEqual(core.pauseAmounts(c0), { gap: 0, outer: 0 });
  assert.equal(core.levelerRangeDb(c0), 0);
  assert.equal(core.levelerWindowS(c0), 3.0);
  assert.equal(core.compRatio(c0), 1.0);
  assert.equal(core.compThreshold(c0), 0.30);
  assert.equal(core.compAttackMs(c0), 9);
  assert.equal(core.compReleaseMs(c0), 125);
  assert.equal(core.compKneeDb(c0), 6);
  assert.equal(core.effExciterAmount(c0), 0);

  // End-to-end bypass with master=false & align=false must be bit-identical to input.
  const src = makeVoiceLike(2.0, { amp: 0.25, noise: 0.01 });
  const res = await runPipeline({
    tracks: [{ name: 'host', audio: src.slice(), sr: SR }],
    config: {
      strength: 0,
      master: false,
      align: false,
      stageOverrides: ALL_OVERRIDES,
    },
  });
  assert.equal(res.outputAudio.length, src.length);
  for (let i = 0; i < src.length; i++) {
    assert.equal(res.outputAudio[i], src[i], `sample ${i} modified under strength=0 with overrides`);
  }
});

await test('STAGE_CATALOG: all 17 stages and new optional params are wired with valid autoFn bounds', () => {
  assert.equal(STAGE_CATALOG.length, 17);
  const byId = new Map(STAGE_CATALOG.map((s) => [s.id, s]));
  const c8 = core.normalizeConfig({ strength: 0.8 });

  for (const stage of STAGE_CATALOG) {
    for (const p of stage.params) {
      if (p.target === 'override') {
        assert.equal(typeof p.autoFn, 'function', `${stage.id}.${p.key} missing autoFn`);
        const val = p.autoFn(c8);
        assert.ok(Number.isFinite(val), `${stage.id}.${p.key} autoFn must return a finite number (got ${val})`);
        if (p.type === 'range') {
          assert.ok(val >= p.min && val <= p.max, `${stage.id}.${p.key} auto=${val} outside [${p.min}, ${p.max}]`);
        }
        if (p.type === 'select') {
          assert.ok(p.options.some((o) => o.value === val), `${stage.id}.${p.key} auto=${val} not in options`);
        }
      }
    }
  }

  const dehumMax = byId.get('dehum').params.find((p) => p.key === 'maxHarmonics');
  assert.equal(dehumMax.max, 20, 'dehum.maxHarmonics max should allow up to 20 harmonics');

  const expected = [
    ['dehum', 'mainsHz', 0],
    ['dethump', 'lowHz', 150],
    ['tonebalance', 'warmthDb', 0],
    ['tonebalance', 'presenceDb', 0],
    ['tonebalance', 'airDb', 0],
    ['gate', 'holdMs', 120],
    ['leveler', 'windowS', 3.0],
    ['master', 'compAttackMs', 9],
    ['master', 'compReleaseMs', 125],
    ['master', 'compKneeDb', 6],
  ];
  for (const [stageId, key, defVal] of expected) {
    const param = byId.get(stageId).params.find((p) => p.key === key);
    assert.ok(param, `missing STAGE_CATALOG param ${stageId}.${key}`);
    assert.equal(param.autoFn(c8), defVal, `unexpected default for ${stageId}.${key}`);
  }

  // Verify clamping and valid discrete values with overrides active.
  const cOv = core.normalizeConfig({
    strength: 0.8,
    stageOverrides: {
      dehum: { mainsHz: 50, maxHarmonics: 20 },
      dethump: { lowHz: 999 },
      tonebalance: { warmthDb: -99, presenceDb: 99, airDb: 2.5 },
      gate: { holdMs: 999 },
      leveler: { windowS: 0.2 },
      master: { compAttackMs: 0, compReleaseMs: 900, compKneeDb: -5 },
    },
  });
  assert.equal(core.dehumMainsHz(cOv), 50);
  assert.equal(core.dehumMaxHarmonics(cOv), 20);
  assert.equal(core.dethumpLowHz(cOv), 250);
  assert.equal(core.toneWarmthDb(cOv), -6);
  assert.equal(core.tonePresenceDb(cOv), 6);
  assert.equal(core.toneAirDb(cOv), 2.5);
  assert.equal(core.gateHoldMs(cOv), 400);
  assert.equal(core.levelerWindowS(cOv), 1.0);
  assert.equal(core.compAttackMs(cOv), 1);
  assert.equal(core.compReleaseMs(cOv), 600);
  assert.equal(core.compKneeDb(cOv), 0);
});

await test('factory presets: 8 presets run end-to-end hitting LUFS/dBTP and honoring nocut/protectClear', async () => {
  assert.equal(FACTORY_PRESETS.length, 8);
  const ids = FACTORY_PRESETS.map((p) => p.id);
  assert.deepEqual(ids, ['podcare-standard', 'gentle', 'strong', 'interview', 'voiceover', 'audiobook', 'broadcast', 'field']);

  const host = makeVoiceLike(5.0, { seed: 10, f0: 145, amp: 0.22, pauseAtS: 1.8, pauseLenS: 2.2, noise: 0.01 });
  const guest = makeVoiceLike(5.0, { seed: 20, f0: 210, amp: 0.14, pauseAtS: 1.8, pauseLenS: 2.2, noise: 0.01 });

  // Verify field explicitly requests studio neural engine, 95 Hz HPF, and protectClear: false.
  const fieldPreset = getFactoryPreset('field');
  assert.equal(fieldPreset.config.strength, 0.92);
  assert.equal(fieldPreset.config.denoiseEngine, 'studio');
  assert.equal(fieldPreset.config.hpfHz, 95);
  assert.equal(fieldPreset.config.protectClear, false);

  for (const preset of FACTORY_PRESETS) {
    const cfg = core.normalizeConfig({
      ...preset.config,
      // Use spectral fallback in this unit check so we test all 8 presets fast & offline without loading 55 MB WASM.
      denoiseEngine: 'spectral',
    });
    const tracks = preset.id === 'interview'
      ? [{ name: 'host', audio: host.slice(), sr: SR }, { name: 'guest', audio: guest.slice(), sr: SR }]
      : [{ name: 'host', audio: host.slice(), sr: SR }];

    const res = await runPipeline({ tracks, config: cfg });
    assert.ok(Number.isFinite(res.qc.lufsDualMono), `${preset.id}: finite LUFS`);
    assert.ok(Number.isFinite(res.qc.truePeakDb), `${preset.id}: finite dBTP`);
    assert.ok(
      Math.abs(res.qc.lufsDualMono - cfg.lufs) <= 1.0,
      `${preset.id}: LUFS ${res.qc.lufsDualMono.toFixed(2)} off target ${cfg.lufs}`,
    );
    assert.ok(
      res.qc.truePeakDb <= cfg.truePeakDb + 0.1,
      `${preset.id}: true peak ${res.qc.truePeakDb.toFixed(2)} exceeds ceiling ${cfg.truePeakDb}`,
    );

    if (cfg.nocut) {
      assert.equal(res.outputAudio.length, host.length, `${preset.id}: nocut must preserve exact sample length`);
      assert.equal(res.timeline.cuts.length, 0, `${preset.id}: nocut must produce zero cuts`);
      assert.ok(res.stageLogs.find((s) => s.stageId === 'align').skipped, `${preset.id}: nocut must skip align`);
      assert.ok(res.stageLogs.find((s) => s.stageId === 'tighten').skipped, `${preset.id}: nocut must skip tighten`);
    }

    if (preset.id === 'interview') {
      assert.equal(cfg.nocut, false);
      assert.ok(!res.stageLogs.find((s) => s.stageId === 'align').skipped, 'interview runs align');
      assert.ok(res.outputAudio.length < host.length, 'interview tightens long pause');
    }

    if (preset.id === 'field') {
      const repairLog = res.stageLogs.find((s) => s.stageId === 'repair');
      assert.ok(!repairLog.skipped && /95 Hz/.test(repairLog.log), `field should force 95 Hz HPF (got: ${repairLog.log})`);
      assert.ok(!Object.values(repairLog.metrics || {}).some((m) => m?.protected), 'field should not protectClear-skip');
    }
  }
});

await test('presetConfig(): preserves nocut/outSr when unset, honors explicit factory values, and leaves user presets alone', () => {
  const appSrc = readFileSync(new URL('../../product/podcare/app.js', import.meta.url), 'utf8');
  const match = appSrc.match(/function presetConfig\(preset\) \{[\s\S]*?\n\}/);
  assert.ok(match, 'could not locate presetConfig() in product/podcare/app.js');

  const makePresetConfig = (currentConfig) => {
    const state = { config: currentConfig };
    // eslint-disable-next-line no-new-func
    return new Function('state', `${match[0]}; return presetConfig;`)(state);
  };

  const presetConfig = makePresetConfig({ nocut: true, outSr: 44100 });

  // Balanced, Gentle, Strong, and Field leave nocut/outSr undefined -> preserve user state.
  for (const id of ['podcare-standard', 'gentle', 'strong', 'field']) {
    const out = presetConfig(getFactoryPreset(id));
    assert.equal(out.nocut, true, `${id} should preserve user nocut`);
    assert.equal(out.outSr, 44100, `${id} should preserve user outSr`);
  }

  // Interview explicitly sets nocut: false -> overrides user nocut: true, preserves outSr.
  const interviewOut = presetConfig(getFactoryPreset('interview'));
  assert.equal(interviewOut.nocut, false, 'interview should honor explicit nocut: false');
  assert.equal(interviewOut.outSr, 44100, 'interview should preserve user outSr when unset');

  // Voiceover, Audiobook, Broadcast explicitly set nocut: true -> override user nocut: false.
  const fromCut = makePresetConfig({ nocut: false, outSr: 24000 });
  for (const id of ['voiceover', 'audiobook', 'broadcast']) {
    const out = fromCut(getFactoryPreset(id));
    assert.equal(out.nocut, true, `${id} should honor explicit nocut: true`);
    assert.equal(out.outSr, 24000, `${id} should preserve user outSr when unset`);
  }

  // Factory preset explicitly specifying outSr must be honored.
  const customFactory = { factory: true, config: { strength: 0.7, outSr: 48000, nocut: true } };
  const factorySrOut = fromCut(customFactory);
  assert.equal(factorySrOut.outSr, 48000, 'explicit factory outSr must not be clobbered');
  assert.equal(factorySrOut.nocut, true, 'explicit factory nocut must not be clobbered');

  // User preset never inherits state.config.nocut/outSr.
  const userPreset = { factory: false, config: { strength: 0.6, nocut: false, outSr: 48000 } };
  const userOut = presetConfig(userPreset);
  assert.equal(userOut.nocut, false);
  assert.equal(userOut.outSr, 48000);
});

console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
