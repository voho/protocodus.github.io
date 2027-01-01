// Unit tests for Samplay's prompt composer, T5 tokenizer, and pingpong sampler.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { MAX_PROMPT_TOKENS, MODIFIERS, PRESETS, RANDOM_PROMPTS, composePrompt, durationForBars, estimatePromptTokens, hasModifier, pickRandomPrompt, toggleModifier } from '../../product/samplay/engine/prompt.js';
import { condCacheKey, createCondCache, createJobQueue, isStaleJobError, rejectPendingMap } from '../../product/samplay/engine/jobs.js';
import { compactSampleSnapshot, formatPitchText, formatWidthText, maxHistoryLimit, popTake, pushTake, resolveShortcutAction, resolveWaveformKey, swapTake } from '../../product/samplay/engine/history.js';
import { Wave, computeWavePeaks } from '../../product/samplay/wave.js';
import { audioSize, createZipBlob, crc32 } from '../../assets/js/audio-downloads.js';
import { insertFlacVorbisComment } from '../../product/samplay/engine/flac-meta.js';
import { appendWavChunks, buildAcidChunk, buildListInfoChunk, buildSmplChunk, cleanInfoText, formatWavComment, midiToNoteName, noteToMidi, shiftKeyName, shiftMidiNote } from '../../product/samplay/engine/wav-meta.js';
import { encodeFlac16, encodeWav } from '../../product/podcare/dsp/master-codec.js';
import { encodeSampleBytes } from '../../product/samplay/engine/export.js';
import { bindDeviceLost, createDitSession, isOomError, isRetryableDownloadError, loadWithRetry, prefetchConcurrency, releaseSessions, requestWebGpuAdapter, shouldAutoLoadModel, shouldBatchDit, streamOrderedParts } from '../../product/samplay/engine/runtime.js';
import { SamplePlayer, semitonesToRate } from '../../product/samplay/player.js';
import { checkAudioInvariants, fuzzParser } from '../helpers/dsp-invariants.mjs';
import {
  LATENT_CHANNELS,
  LATENT_STEPS,
  SIMILAR_STRENGTHS,
  adaptiveLoopXfadeMs,
  addNoise,
  applyLoopPatch,
  applyStereoWidth,
  createRng,
  decodePieces,
  estimateTruePeak,
  findLeadingSilenceEnd,
  latentLengthForSeconds,
  makeSeamlessLoop,
  parseSeedInput,
  pingpongSchedule,
  pingpongStep,
  postprocessAudio,
  postprocessWithLoop,
  randn,
  resamplePitch,
  resolveSeeds,
  resolveSimilarStep,
  sliceLatent,
  trimLeadingSilence,
} from '../../product/samplay/engine/sampler.js';
import { createTokenizer } from '../../product/samplay/engine/tokenizer.js';

const ref = JSON.parse(await readFile(new URL('./reference.json', import.meta.url), 'utf8'));

// 1. Prompt composition & musical duration math.
{
  assert.equal(durationForBars(1, 120), 2);
  assert.equal(durationForBars(2, 120), 4);
  assert.equal(durationForBars(0.5, 120), 1);
  assert.equal(durationForBars(4, 160), 6);

  const s1 = composePrompt({
    prompt: 'Expressive guitar solo',
    bpm: '120',
    key: 'G minor',
    note: 'G2',
    durationMode: 'bars',
    bars: '1',
    channels: 'stereo',
  });
  assert.equal(s1.error, '');
  assert.equal(s1.text, 'Expressive guitar solo, 120 BPM, G minor, note G2');
  assert.equal(s1.seconds, 2);
  assert.equal(s1.targetFrames, 88200);
  assert.equal(s1.channelsMode, 'stereo');
  assert.match(s1.slug, /expressive-guitar-solo-120bpm-gmin-g2-1bar-stereo/);

  // Duplicate tags in prompt should not be appended again.
  const s2 = composePrompt({
    prompt: 'Drum fill 140 BPM in G min on G2',
    bpm: '140',
    key: 'G minor',
    note: 'G2',
    durationMode: 'seconds',
    seconds: 3.5,
    channels: 'mono',
  });
  assert.equal(s2.text, 'Drum fill 140 BPM in G min on G2');
  assert.equal(s2.channelsMode, 'mono');
  assert.equal(s2.targetFrames, Math.round(3.5 * 44100));

  // Bars exceeding 11 s at slow BPM should return a clear validation error.
  const tooLong = composePrompt({
    prompt: 'ambient pad',
    bpm: '80',
    durationMode: 'bars',
    bars: '4',
  });
  assert.match(tooLong.error, /max 11 s/);

  const badBpm = composePrompt({ prompt: 'kick', bpm: '10', durationMode: 'seconds', seconds: 2 });
  assert.match(badBpm.error, /40 and 240/);

  // Random prompts pool & exclusion.
  assert.ok(RANDOM_PROMPTS.length >= 12, 'enough varied random prompts');
  const first = pickRandomPrompt();
  assert.ok(first.prompt.length > 10);
  for (let i = 0; i < 10; i++) {
    const next = pickRandomPrompt(first.prompt);
    assert.notEqual(next.prompt, first.prompt, 'random prompt avoids repeating current prompt');
  }

  // hasKey / hasNote false-positive fixes.
  const amVerb = composePrompt({ prompt: 'I am playing warm electric guitar', key: 'A minor', durationMode: 'seconds', seconds: 3 });
  assert.equal(amVerb.text, 'I am playing warm electric guitar, A minor', '"am" verb must not suppress A minor');
  const amChord = composePrompt({ prompt: 'warm pad in Am', key: 'A minor', durationMode: 'seconds', seconds: 3 });
  assert.equal(amChord.text, 'warm pad in Am', 'explicit "Am" key is recognized');
  const cSharpVsC = composePrompt({ prompt: 'dark synth bass in C# minor', key: 'C minor', durationMode: 'seconds', seconds: 3 });
  assert.equal(cSharpVsC.text, 'dark synth bass in C# minor, C minor', 'C# minor does not suppress C minor');
  const f1Car = composePrompt({ prompt: 'f1 race car passing by fast', note: 'F1', durationMode: 'seconds', seconds: 3 });
  assert.equal(f1Car.text, 'f1 race car passing by fast, note F1', '"f1 race car" must not suppress note F1');
  const f1Note = composePrompt({ prompt: 'deep bass hit note f1', note: 'F1', durationMode: 'seconds', seconds: 3 });
  assert.equal(f1Note.text, 'deep bass hit note f1', 'explicit "note f1" is recognized');
  const fmSynth = composePrompt({ prompt: 'warm FM synth bassline', key: 'F minor', durationMode: 'seconds', seconds: 3 });
  assert.equal(fmSynth.text, 'warm FM synth bassline, F minor', '"FM synth" must not suppress F minor');
  const fmKey = composePrompt({ prompt: 'warm pad in Fm', key: 'F minor', durationMode: 'seconds', seconds: 3 });
  assert.equal(fmKey.text, 'warm pad in Fm', 'explicit "Fm" key is recognized');
  const inFmLower = composePrompt({ prompt: 'deep bass in fm', key: 'F minor', durationMode: 'seconds', seconds: 3 });
  assert.equal(inFmLower.text, 'deep bass in fm', 'explicit "in fm" key is recognized');
  const inFmSynth = composePrompt({ prompt: 'pad in fm synthesis', key: 'F minor', durationMode: 'seconds', seconds: 3 });
  assert.equal(inFmSynth.text, 'pad in fm synthesis, F minor', '"in fm synthesis" must not suppress F minor');
  const gmToken = composePrompt({ prompt: 'vintage GM drum kit', key: 'G minor', durationMode: 'seconds', seconds: 3 });
  assert.equal(gmToken.text, 'vintage GM drum kit, G minor', '"GM" must not suppress G minor');
  const cm7Chord = composePrompt({ prompt: 'jazzy CM7 piano stab', key: 'C minor', durationMode: 'seconds', seconds: 3 });
  assert.equal(cm7Chord.text, 'jazzy CM7 piano stab, C minor', '"CM7" (major 7) must not suppress C minor');
  const dm7Chord = composePrompt({ prompt: 'warm DM7 electric piano', key: 'D minor', durationMode: 'seconds', seconds: 3 });
  assert.equal(dm7Chord.text, 'warm DM7 electric piano, D minor', '"DM7" (major 7) must not suppress D minor');
  const fiveCm = composePrompt({ prompt: 'tap on 5 cm wood block', key: 'C minor', durationMode: 'seconds', seconds: 3 });
  assert.equal(fiveCm.text, 'tap on 5 cm wood block, C minor', '"5 cm" must not suppress C minor');
  const cm7Minor = composePrompt({ prompt: 'smooth Cm7 Rhodes', key: 'C minor', durationMode: 'seconds', seconds: 3 });
  assert.equal(cm7Minor.text, 'smooth Cm7 Rhodes', 'explicit "Cm7" IS recognized as C minor');
  const fSharpMin = composePrompt({ prompt: 'dark pad in F#m', key: 'F# minor', durationMode: 'seconds', seconds: 3 });
  assert.equal(fSharpMin.text, 'dark pad in F#m', 'explicit "F#m" IS recognized as F# minor');
  const inFmHyphen = composePrompt({ prompt: 'lead in fm-synthesis', key: 'F minor', durationMode: 'seconds', seconds: 3 });
  assert.equal(inFmHyphen.text, 'lead in fm-synthesis, F minor', '"in fm-synthesis" must not suppress F minor');
  const inFmBells = composePrompt({ prompt: 'bright chime in fm bells', key: 'F minor', durationMode: 'seconds', seconds: 3 });
  assert.equal(inFmBells.text, 'bright chime in fm bells, F minor', '"in fm bells" must not suppress F minor');
  const inFmPads = composePrompt({ prompt: 'lush chord in fm pads', key: 'F minor', durationMode: 'seconds', seconds: 3 });
  assert.equal(inFmPads.text, 'lush chord in fm pads, F minor', '"in fm pads" must not suppress F minor');
  const lowerFSharpM = composePrompt({ prompt: 'dark pad f#m', key: 'F# minor', durationMode: 'seconds', seconds: 3 });
  assert.equal(lowerFSharpM.text, 'dark pad f#m', 'lowercase sharp minor "f#m" IS recognized');
  const lowerCSharpM = composePrompt({ prompt: 'bass loop c#m', key: 'C# minor', durationMode: 'seconds', seconds: 3 });
  assert.equal(lowerCSharpM.text, 'bass loop c#m', 'lowercase sharp minor "c#m" IS recognized');
  const lowerGm = composePrompt({ prompt: 'gm chill beat', key: 'G minor', durationMode: 'seconds', seconds: 3 });
  assert.equal(lowerGm.text, 'gm chill beat, G minor', 'bare lowercase "gm" must not suppress G minor');
  const inGmLower = composePrompt({ prompt: 'chill beat in gm', key: 'G minor', durationMode: 'seconds', seconds: 3 });
  assert.equal(inGmLower.text, 'chill beat in gm', 'explicit "in gm" IS recognized as G minor');
  const lowerEbm = composePrompt({ prompt: 'ebm texture', key: 'Eb minor', durationMode: 'seconds', seconds: 3 });
  assert.equal(lowerEbm.text, 'ebm texture, Eb minor', 'bare lowercase "ebm" must not suppress Eb minor');
  const ebmKey = composePrompt({ prompt: 'warm pad Ebm', key: 'Eb minor', durationMode: 'seconds', seconds: 3 });
  assert.equal(ebmKey.text, 'warm pad Ebm', 'explicit "Ebm" IS recognized as Eb minor');
  const inEbmLower = composePrompt({ prompt: 'warm pad in ebm', key: 'Eb minor', durationMode: 'seconds', seconds: 3 });
  assert.equal(inEbmLower.text, 'warm pad in ebm', 'explicit "in ebm" IS recognized as Eb minor');
  const dmMe = composePrompt({ prompt: 'dm snare hit', key: 'D minor', durationMode: 'seconds', seconds: 3 });
  assert.equal(dmMe.text, 'dm snare hit, D minor', 'bare lowercase "dm" must not suppress D minor');
  const gmKey = composePrompt({ prompt: 'warm bass Gm', key: 'G minor', durationMode: 'seconds', seconds: 3 });
  assert.equal(gmKey.text, 'warm bass Gm', 'explicit "Gm" IS recognized as G minor');
  const longText = 'warm expressive vintage analog polyphonic synthesizer pad slowly evolving with shimmering lush hall reverb and subtle stereo tape chorus modulation';
  const longSpec = composePrompt({ prompt: `${longText} ${longText}`, bpm: '124', key: 'G minor', note: 'G2', durationMode: 'seconds', seconds: 4 });
  assert.equal(longSpec.likelyTruncated, true);
  assert.ok(estimatePromptTokens(longSpec.text) > MAX_PROMPT_TOKENS);
  assert.equal(longSpec.tagsText, '124 BPM, G minor, note G2');
}

// 2. Pingpong schedule & step math.
{
  const tt = pingpongSchedule(8);
  assert.equal(tt.length, 9);
  assert.equal(tt[0], 1);
  assert.equal(tt[8], 0);
  for (let i = 0; i < ref.schedule.length; i++) {
    assert.ok(Math.abs(tt[i] - ref.schedule[i]) < 1e-6, `schedule[${i}] mismatch: ${tt[i]} vs ${ref.schedule[i]}`);
  }

  const x = new Float32Array([1.0, -0.5]);
  const v = new Float32Array([0.5, -0.25]);
  const noise = new Float32Array([0.2, 0.4]);
  const mid = pingpongStep(x, v, 0.8, 0.5, noise);
  // den = x - 0.8*v = [0.6, -0.3]; out = 0.5*den + 0.5*noise = [0.4, 0.05]
  assert.ok(Math.abs(mid[0] - 0.4) < 1e-6);
  assert.ok(Math.abs(mid[1] - 0.05) < 1e-6);
  const fin = pingpongStep(x, v, 0.8, 0.0, null);
  assert.ok(Math.abs(fin[0] - 0.6) < 1e-6);
  assert.ok(Math.abs(fin[1] + 0.3) < 1e-6);

  // The start of a variation is the model's own mix: a perfect prediction of its velocity recovers the source.
  const source = new Float32Array([1.5, -2]);
  const mixed = addNoise(source, noise, 0.75);
  const back = pingpongStep(mixed, noise.map((n, i) => n - source[i]), 0.75, 0, null);
  back.forEach((value, i) => assert.ok(Math.abs(value - source[i]) < 1e-6));
}

// 3. Deterministic RNG & Gaussian noise.
{
  const a = randn(256, createRng(42));
  const b = randn(256, createRng(42));
  const c = randn(256, createRng(43));
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
  for (const val of a) assert.ok(Number.isFinite(val));
}

// 4. Latent length & slicing.
{
  assert.ok(latentLengthForSeconds(2) < LATENT_STEPS);
  assert.equal(latentLengthForSeconds(11), 239);
  assert.equal(latentLengthForSeconds(15), LATENT_STEPS);
  const full = new Float32Array(LATENT_CHANNELS * LATENT_STEPS);
  for (let ch = 0; ch < LATENT_CHANNELS; ch++) full[ch * LATENT_STEPS + 3] = ch + 0.5;
  const sliced = sliceLatent(full, 16);
  assert.equal(sliced.length, LATENT_CHANNELS * 16);
  for (let ch = 0; ch < LATENT_CHANNELS; ch++) assert.equal(sliced[ch * 16 + 3], ch + 0.5);
  assert.equal(sliceLatent(full, 16, 2)[1], 0.5);

  // The decoder's pieces cover the sample once, in equal windows that hold the 10 steps it hears to either side.
  for (const size of [32, 52]) {
    for (let latlen = 4; latlen <= LATENT_STEPS; latlen++) {
      let at = 0;
      for (const { first, length, start, end } of decodePieces(latlen, size)) {
        assert.equal(start, at);
        assert.ok(end > start);
        assert.equal(length, Math.min(latlen, size));
        assert.ok(first >= 0 && first <= Math.max(0, start - 10));
        assert.ok(first + length <= latlen && first + length >= Math.min(latlen, end + 10));
        at = end;
      }
      assert.equal(at, latlen);
    }
  }
}

// 5. Postprocessing: exact frame trim, DC-blocker, mono mixdown, fade-out, peak safety.
{
  const rawLen = 96000;
  const raw = new Float32Array(2 * rawLen);
  for (let i = 0; i < rawLen; i++) {
    const tone = 0.25 * Math.sin((2 * Math.PI * 440 * i) / 44100);
    raw[i] = tone + 0.15;      // L with +0.15 DC offset
    raw[rawLen + i] = -tone + 0.15; // R inverted so mono cancels tone, leaves DC offset test below
  }
  const stereo = postprocessAudio(raw, 88200, 'stereo', 44100);
  assert.equal(stereo.length, 2);
  assert.equal(stereo[0].length, 88200);
  assert.equal(stereo[1].length, 88200);
  assert.ok(Math.abs(stereo[0][88199]) < 1e-3, 'fade-out eliminates tail discontinuity');
  // DC offset in the second half should be attenuated near zero.
  let mean = 0;
  for (let i = 44100; i < 88200; i++) mean += stereo[0][i];
  mean /= 44100;
  assert.ok(Math.abs(mean) < 0.01, `20 Hz DC blocker removes DC wander (mean=${mean})`);

  const monoRaw = new Float32Array(2 * 44100);
  for (let i = 0; i < 44100; i++) {
    const s = 0.2 * Math.sin((2 * Math.PI * 440 * i) / 44100);
    monoRaw[i] = s;
    monoRaw[44100 + i] = s;
  }
  const mono = postprocessAudio(monoRaw, 44100, 'mono', 44100);
  assert.equal(mono.length, 1);
  assert.equal(mono[0].length, 44100);
  let monoPeak = 0;
  for (const v of mono[0]) monoPeak = Math.max(monoPeak, Math.abs(v));
  assert.ok(Math.abs(monoPeak - 0.944) < 0.01, `quiet mono mixdown is safely leveled to -0.5 dBFS (${monoPeak})`);

  const hot = new Float32Array(2 * 4000);
  for (let i = 0; i < 4000; i++) {
    const s = 2.5 * Math.sin((2 * Math.PI * 440 * i) / 44100);
    hot[i] = s;
    hot[4000 + i] = s;
  }
  const limited = postprocessAudio(hot, 4000, 'stereo', 44100);
  let maxPeak = 0;
  for (const ch of limited) for (const v of ch) maxPeak = Math.max(maxPeak, Math.abs(v));
  assert.ok(maxPeak <= 0.946, `hot audio is pulled under full scale (${maxPeak})`);

  // DC bias at sample 0 is removed immediately without an initial transient impulse.
  assert.ok(Math.abs(stereo[0][0]) < 1e-4, `mean-centered DC removal avoids start step (start0=${stereo[0][0]})`);
  const pureDc = new Float32Array(2 * 44100).fill(0.15);
  const dcOut = postprocessAudio(pureDc, 44100, 'stereo', 44100);
  let dcMax = 0;
  for (const ch of dcOut) for (const v of ch) dcMax = Math.max(dcMax, Math.abs(v));
  assert.ok(dcMax < 1e-5, `pure DC produces zero HPF ringing impulse (max=${dcMax})`);

  // Quiet audio boost is capped (+18 dB = 8x) and pure silence stays silent.
  const quiet = new Float32Array(2 * 4000);
  for (let i = 0; i < 4000; i++) {
    const s = 0.005 * Math.sin((2 * Math.PI * 440 * i) / 44100);
    quiet[i] = s;
    quiet[4000 + i] = s;
  }
  const boosted = postprocessAudio(quiet, 4000, 'stereo', 44100);
  let quietPeak = 0;
  for (const ch of boosted) for (const v of ch) quietPeak = Math.max(quietPeak, Math.abs(v));
  assert.ok(quietPeak <= 0.042 && quietPeak >= 0.035, `quiet floor boost capped at +18 dB (${quietPeak})`);

  const silent = new Float32Array(2 * 2000);
  for (let i = 0; i < 2000; i++) {
    const d = 0.00004 * Math.sin((2 * Math.PI * 440 * i) / 44100);
    silent[i] = d;
    silent[2000 + i] = d;
  }
  const stayedSilent = postprocessAudio(silent, 2000, 'mono', 44100);
  let silentPeak = 0;
  for (const v of stayedSilent[0]) silentPeak = Math.max(silentPeak, Math.abs(v));
  assert.ok(silentPeak < 0.0001, `digital silence is never boosted (${silentPeak})`);

  // Out-of-phase stereo folds to mono without cancelling the signal.
  const antiPhase = new Float32Array(2 * 44100);
  for (let i = 0; i < 44100; i++) {
    const s = 0.6 * Math.sin((2 * Math.PI * 440 * i) / 44100);
    antiPhase[i] = s + 0.1;       // DC-biased L
    antiPhase[44100 + i] = -s + 0.1; // inverted R with same DC bias
  }
  const folded = postprocessAudio(antiPhase, 44100, 'mono', 44100);
  let foldedRms = 0;
  for (const v of folded[0]) foldedRms += v * v;
  foldedRms = Math.sqrt(foldedRms / folded[0].length);
  assert.ok(foldedRms > 0.35, `out-of-phase stereo avoids mono cancellation (rms=${foldedRms})`);

  // Inter-sample true-peak guard pulls high-frequency ISP overshoots below -0.5 dBTP.
  const isp = new Float32Array(2 * 4000);
  for (let i = 0; i < 4000; i++) {
    const y = 1.2 * Math.sin((Math.PI / 2) * i + Math.PI / 4); // sample peak 0.849, true peak > 1.0
    isp[i] = y;
    isp[4000 + i] = y;
  }
  const ispSafe = postprocessAudio(isp, 4000, 'stereo', 44100);
  const ispTp = estimateTruePeak(ispSafe[0]);
  assert.ok(ispTp <= 0.95, `inter-sample true peak pulled under -0.5 dBTP (tp=${ispTp})`);

  // Sub-bass (30 Hz / 41.2 Hz E1 / 50 Hz) stays transparent with minimal kick overshoot.
  for (const [freq, maxLossDb] of [[30, 0.15], [41.2, 0.08], [50, 0.06]]) {
    const subLen = 44100 * 2;
    const sub = new Float32Array(2 * subLen);
    for (let i = 0; i < subLen; i++) {
      const s = 0.8 * Math.sin((2 * Math.PI * freq * i) / 44100);
      sub[i] = sub[subLen + i] = s;
    }
    const subOut = postprocessAudio(sub, subLen, 'stereo', 44100);
    let rmsIn = 0;
    let rmsOut = 0;
    for (let i = 44100; i < subLen - 1000; i++) {
      rmsIn += sub[i] * sub[i];
      rmsOut += subOut[0][i] * subOut[0][i];
    }
    const lossDb = -10 * Math.log10(rmsOut / rmsIn);
    assert.ok(lossDb <= maxLossDb, `${freq} Hz sub-bass loss ${lossDb.toFixed(2)} dB <= ${maxLossDb} dB`);
  }
  const kickLen = 44100;
  const kick = new Float32Array(2 * kickLen);
  for (let i = 0; i < kickLen; i++) {
    const t = i / 44100;
    const s = 0.85 * Math.exp(-t * 5) * Math.sin(2 * Math.PI * (55 + 140 * Math.exp(-t * 28)) * t);
    kick[i] = kick[kickLen + i] = s;
  }
  const kickOut = postprocessAudio(kick, kickLen, 'stereo', 44100);
  let kickInPeak = 0;
  let kickOutPeak = 0;
  for (let i = 0; i < 441; i++) {
    kickInPeak = Math.max(kickInPeak, Math.abs(kick[i]));
    kickOutPeak = Math.max(kickOutPeak, Math.abs(kickOut[0][i]));
  }
  assert.ok(kickOutPeak / kickInPeak <= 1.015, `kick transient overshoot ${(kickOutPeak / kickInPeak).toFixed(3)} <= 1.015`);

  // Zero-frame edge case returns empty channel arrays safely.
  assert.equal(postprocessAudio(new Float32Array(0), 0, 'stereo').length, 2);
  assert.equal(postprocessAudio(new Float32Array(0), 0, 'mono')[0].length, 0);
}

// 6. Pure-JS T5 tokenizer matches reference token IDs.
{
  const gz = await readFile(new URL('../../product/samplay/model/v2/tokenizer.json.gz', import.meta.url));
  const tokJson = JSON.parse(gunzipSync(gz).toString('utf8'));
  const tokenize = createTokenizer(tokJson);
  for (const sample of ref.tokenizations) {
    const { inputIds, attentionMask } = tokenize(sample.text);
    assert.equal(inputIds.length, 64);
    assert.equal(attentionMask.length, 64);
    assert.deepEqual(
      Array.from(inputIds, Number),
      sample.input_ids,
      `token IDs mismatch for ${JSON.stringify(sample.text)}`,
    );
    assert.deepEqual(
      Array.from(attentionMask, Number),
      sample.attention_mask,
      `attention mask mismatch for ${JSON.stringify(sample.text)}`,
    );
  }

  // withTags preserves BPM/key/note conditioning tags when base prompt overflows 64 tokens.
  const verbose = 'expressive vintage analog synthesizer texture with shimmering reverb, dusty tape saturation, warm harmonic overtones, deep stereo chorus, slow swelling envelopes, cinematic evolving atmosphere and delicate resonant filter movement across the entire phrase with lush wide room ambience and punchy crisp transient articulation';
  const tags = '128 BPM, G minor, note G2';
  const plain = tokenize(`${verbose}, ${tags}`);
  const plainIds = Array.from(plain.inputIds, Number);
  const tagOnly = tokenize(tags);
  const tagSeq = Array.from(tagOnly.inputIds, Number).filter((id) => id > 1);
  const kept = tokenize.withTags(verbose, tags, 64);
  const keptIds = Array.from(kept.inputIds, Number);
  const eosIdx = kept.tokenCount - 1;
  assert.equal(kept.truncated, true);
  assert.equal(keptIds[eosIdx], 1, 'EOS token immediately follows preserved tags');
  const tailSlice = keptIds.slice(eosIdx - tagSeq.length, eosIdx);
  assert.deepEqual(tailSlice, tagSeq, 'musical tags survive 64-token truncation');
  assert.notDeepEqual(plainIds.slice(63 - tagSeq.length, 63), tagSeq, 'plain truncation would have dropped musical tags');

  // Short prompt with withTags matches tokenize(fullText) bit-for-bit.
  const shortFull = tokenize('tight drum fill, 120 BPM, G minor');
  const shortTagged = tokenize.withTags('tight drum fill', '120 BPM, G minor');
  assert.equal(shortTagged.truncated, false);
  assert.deepEqual(Array.from(shortTagged.inputIds, Number), Array.from(shortFull.inputIds, Number));
  assert.deepEqual(Array.from(shortTagged.attentionMask, Number), Array.from(shortFull.attentionMask, Number));
}

// 7. Job serialization, stale error filtering, and pending export failure recovery.
{
  const queue = createJobQueue();
  let inFlight = 0;
  let maxInFlight = 0;
  const order = [];

  const runJob = (id, fail = false) => queue.enqueue(async () => {
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    order.push(`start:${id}`);
    await new Promise((resolve) => setTimeout(resolve, id === 1 ? 20 : 5));
    order.push(`end:${id}`);
    inFlight -= 1;
    if (fail) throw new Error(`boom:${id}`);
  });

  const p1 = runJob(1, true);
  const p2 = runJob(2, false);
  await assert.rejects(p1, /boom:1/);
  await p2;
  assert.equal(maxInFlight, 1, 'queued jobs never overlap');
  assert.deepEqual(order, ['start:1', 'end:1', 'start:2', 'end:2'], 'a failing job never stalls the queue');

  // Stale error filtering.
  assert.equal(isStaleJobError({ loading: false, id: 1 }, 2), true, 'error from older job is ignored');
  assert.equal(isStaleJobError({ loading: false, id: 1 }, 0), true, 'error from cancelled job is ignored');
  assert.equal(isStaleJobError({ loading: false, id: 2 }, 2), false, 'error from active job is handled');
  assert.equal(isStaleJobError({ loading: true, id: 1 }, 0), false, 'model load error is always handled');
  assert.equal(isStaleJobError({ loading: false }, 2), false, 'unscoped worker error is handled');

  // Pending export rejection clears map and rejects every waiter.
  const pending = new Map();
  const waiters = [1, 2].map((id) => new Promise((resolve, reject) => pending.set(id, { resolve, reject })));
  const count = rejectPendingMap(pending, new Error('export crashed'));
  assert.equal(count, 2);
  assert.equal(pending.size, 0);
  for (const w of waiters) await assert.rejects(w, /export crashed/);
}

// 8. WebGPU adapter retry, adaptive batching, and FP16->FP32 DiT fallback.
{
  // Adapter retry: high-performance returning null falls back to bare requestAdapter().
  const calls = [];
  const fakeAdapter = { features: new Set(['shader-f16']) };
  const adapter = await requestWebGpuAdapter({
    async requestAdapter(opts) {
      calls.push(opts ?? 'bare');
      return opts ? null : fakeAdapter;
    },
  });
  assert.equal(adapter, fakeAdapter);
  assert.deepEqual(calls, [{ powerPreference: 'high-performance' }, 'bare']);

  // Missing gpu returns null cleanly.
  assert.equal(await requestWebGpuAdapter(undefined), null);
  assert.equal(await requestWebGpuAdapter({ async requestAdapter() { throw new Error('blocked'); } }), null);

  // Adaptive batching: desktop batches; low-RAM, small buffer, and mobile use batch=1.
  assert.equal(shouldBatchDit({ deviceMemory: 16, maxBufferSize: 1024 ** 3, userAgent: 'Mozilla/5.0 Macintosh' }), true);
  assert.equal(shouldBatchDit({ deviceMemory: 4, maxBufferSize: 1024 ** 3, userAgent: 'Mozilla/5.0 Linux' }), false);
  assert.equal(shouldBatchDit({ deviceMemory: 16, maxBufferSize: 256 * 1024 ** 2, userAgent: 'Mozilla/5.0 Macintosh' }), false);
  assert.equal(shouldBatchDit({ deviceMemory: 8, maxBufferSize: 1024 ** 3, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)' }), false);
  assert.equal(shouldBatchDit({ deviceMemory: 8, maxBufferSize: 1024 ** 3, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8)' }), false);
  assert.equal(shouldBatchDit({}), true, 'unknown desktop environment keeps batched speed');

  // OOM error classification.
  assert.equal(isOomError(new Error('Failed to allocate GPU buffer')), true);
  assert.equal(isOomError(new Error('WebGPU device lost')), true);
  assert.equal(isOomError(new Error('HTTP 503')), false);

  // DiT FP16->FP32 fallback.
  const loaded = [];
  const fakeSession = { id: 'fp32-dit' };
  const fakeOrt = {
    InferenceSession: {
      async create(graph) {
        if (graph.name === 'dit.onnx') throw new Error('shader-f16 compile failed');
        return fakeSession;
      },
    },
  };
  const result = await createDitSession(fakeOrt, {
    wide: false,
    loadGraph: async (meta) => { loaded.push(meta.name); return meta; },
    ditData: new Uint8Array(8),
    webgpuEp: [],
    files: { dit: { name: 'dit.onnx' }, ditWide: { name: 'dit.fp32.onnx' } },
  });
  assert.equal(result.session, fakeSession);
  assert.equal(result.wide, true);
  assert.deepEqual(loaded, ['dit.onnx', 'dit.fp32.onnx']);

  // saveData / 2G auto-load guard.
  assert.equal(shouldAutoLoadModel(undefined), true);
  assert.equal(shouldAutoLoadModel({ saveData: false, effectiveType: '4g' }), true);
  assert.equal(shouldAutoLoadModel({ saveData: true, effectiveType: '4g' }), false);
  assert.equal(shouldAutoLoadModel({ saveData: false, effectiveType: '2g' }), false);
  assert.equal(shouldAutoLoadModel({ saveData: false, effectiveType: 'slow-2g' }), false);

  // device.lost handler fires on real loss and ignores intentional 'destroyed'.
  let lostMsg = null;
  let resolveLost;
  assert.equal(bindDeviceLost({ lost: new Promise((r) => { resolveLost = r; }) }, (m) => { lostMsg = m; }), true);
  resolveLost({ reason: 'unknown', message: 'GPU reset' });
  await Promise.resolve();
  assert.equal(lostMsg, 'GPU reset');

  let destroyedFired = false;
  let resolveDestroyed;
  bindDeviceLost({ lost: new Promise((r) => { resolveDestroyed = r; }) }, () => { destroyedFired = true; });
  resolveDestroyed({ reason: 'destroyed', message: 'closed' });
  await Promise.resolve();
  assert.equal(destroyedFired, false);
  assert.equal(bindDeviceLost(null, () => {}), false);

  // loadWithRetry retries transient/5xx/408/429 errors with backoff and skips 4xx errors.
  assert.equal(isRetryableDownloadError(new Error('HTTP 503')), true);
  assert.equal(isRetryableDownloadError(new Error('HTTP 429')), true);
  assert.equal(isRetryableDownloadError(new Error('HTTP 408')), true);
  assert.equal(isRetryableDownloadError(new Error('Incomplete model file')), true);
  assert.equal(isRetryableDownloadError(new Error('TypeError: Failed to fetch')), true);
  assert.equal(isRetryableDownloadError(new Error('dit.data.gz.1: HTTP 404')), false);
  assert.equal(isRetryableDownloadError(new Error('cond.onnx: HTTP 403')), false);

  const slept = [];
  let tries = 0;
  const val = await loadWithRetry(async (attempt) => {
    tries += 1;
    if (attempt < 2) throw new Error('cond.data.gz.1: HTTP 503');
    return 'ok';
  }, { delays: [500, 1500], sleep: async (ms) => { slept.push(ms); } });
  assert.equal(val, 'ok');
  assert.equal(tries, 3);
  assert.deepEqual(slept, [500, 1500]);

  let notFoundTries = 0;
  await assert.rejects(loadWithRetry(async () => {
    notFoundTries += 1;
    throw new Error('missing.onnx: HTTP 404');
  }, { delays: [500, 1500], sleep: async () => { throw new Error('should not sleep on 404'); } }), /HTTP 404/);
  assert.equal(notFoundTries, 1);
}

// 9. SamplePlayer iOS Safari audioSession, interruption recovery, NaN guards, and node disconnect.
{
  const listeners = new Map();
  const doc = {
    visibilityState: 'visible',
    addEventListener(type, fn) { listeners.set(type, fn); },
    removeEventListener(type, fn) { if (listeners.get(type) === fn) listeners.delete(type); },
  };
  const nav = { audioSession: { type: 'ambient' } };
  let disconnected = 0;
  let resumeBehavior = 'resolve';
  let ctxListeners = new Map();
  const fakeCtx = {
    state: 'suspended',
    currentTime: 0,
    destination: {},
    addEventListener(type, fn) { ctxListeners.set(type, fn); },
    removeEventListener(type, fn) { if (ctxListeners.get(type) === fn) ctxListeners.delete(type); },
    async resume() {
      if (resumeBehavior === 'reject') throw new Error('gesture required');
      this.state = 'running';
      ctxListeners.get('statechange')?.();
    },
    createGain() {
      return {
        gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {}, setTargetAtTime() {} },
        connect() {},
        disconnect() { disconnected += 1; },
      };
    },
    createBufferSource() {
      return {
        buffer: null,
        loop: false,
        loopEnd: 0,
        connect() {},
        start() {},
        stop() {},
        disconnect() { disconnected += 1; },
        onended: null,
      };
    },
  };

  let changes = 0;
  const player = new SamplePlayer(() => { changes += 1; }, {
    createContext: () => fakeCtx,
    document: doc,
    navigator: nav,
  });
  player.setBuffer(0, { duration: 4.0 });
  player.play(0, NaN);
  assert.equal(nav.audioSession.type, 'playback', 'sets iOS audioSession to playback inside gesture');
  assert.equal(player.position, 0, 'NaN play position clamps to 0');
  assert.equal(player.playing, true);

  // Advance clock and trigger iOS interruption.
  fakeCtx.currentTime = 1.515;
  assert.ok(Math.abs(player.timeOf(0) - 1.5) < 1e-6);
  fakeCtx.state = 'interrupted';
  ctxListeners.get('statechange')?.();
  assert.ok(Math.abs(player.position - 1.5) < 1e-6, 'interruption snapshots playhead');
  fakeCtx.currentTime = 99;
  assert.ok(Math.abs(player.timeOf(0) - 1.5) < 1e-6, 'interrupted context freezes playhead');

  // Resuming from interruption re-anchors startedAt without double-counting elapsed time.
  fakeCtx.state = 'running';
  ctxListeners.get('statechange')?.();
  assert.ok(Math.abs(player.timeOf(0) - 1.5) < 1e-6, 'resume does not double-count elapsed time');
  fakeCtx.currentTime = 99.5;
  assert.ok(Math.abs(player.timeOf(0) - 2.0) < 1e-6, 'playhead advances smoothly after resume');

  // Re-interrupt at 2.0s and test rejected visibility resume.
  fakeCtx.state = 'interrupted';
  ctxListeners.get('statechange')?.();
  resumeBehavior = 'reject';
  await listeners.get('visibilitychange')();
  assert.equal(player.playing, false, 'failed resume resets playing=false');
  assert.ok(Math.abs(player.position - 2.0) < 1e-6, 'failed resume preserves playhead');
  assert.equal(disconnected, 2, 'interrupted stop disconnects old source and gain immediately');

  // Seeking NaN clamps to 0.
  player.seek(0, NaN);
  assert.equal(player.position, 0);

  // Successful resume on return keeps state consistent and disconnects nodes on end.
  resumeBehavior = 'resolve';
  player.play(0, 0.5);
  const src = player.node.source;
  src.onended();
  assert.equal(disconnected, 4, 'source and gain nodes disconnect on end');
  assert.equal(player.playing, false);
  assert.ok(changes > 0);
  player.dispose();
  assert.equal(listeners.size, 0, 'dispose removes visibility listener');
  assert.equal(ctxListeners.size, 0, 'dispose removes statechange listener');
}

// 10. Variation strength mapping and seamless equal-power loop crossfade.
{
  assert.equal(resolveSimilarStep('subtle'), 6);
  assert.equal(resolveSimilarStep('balanced'), 5);
  assert.equal(resolveSimilarStep('loose'), 4);
  assert.equal(resolveSimilarStep('unknown'), 5, 'unknown strength defaults to balanced (step 5)');
  assert.equal(resolveSimilarStep(undefined), 5);
  assert.deepEqual(SIMILAR_STRENGTHS, { subtle: 6, balanced: 5, loose: 4 });

  // Equal-power crossfade with real post-bar tail preserves exact frame count and wrap continuity.
  const sr = 44100;
  const barLen = 22050; // 0.5 s
  const xfade = Math.round(0.03 * sr);
  const fullLen = barLen + xfade + 512;
  const freq = 100; // exact integer cycles per 0.5 s -> seamless phase at wrap
  const rawBar = new Float32Array(2 * fullLen);
  for (let i = 0; i < fullLen; i++) {
    const s = 0.6 * Math.sin((2 * Math.PI * freq * i) / sr);
    rawBar[i] = s;
    rawBar[fullLen + i] = s * 0.9;
  }
  const { channels, loopPatch } = postprocessWithLoop(rawBar, barLen, 'stereo', sr, 30);
  assert.equal(channels[0].length, barLen);
  assert.ok(loopPatch, 'returns compact loopPatch when extra tail exists');
  assert.equal(loopPatch.wrapHead[0].length, xfade);

  const looped = applyLoopPatch(channels, loopPatch);
  assert.equal(looped[0].length, barLen, 'seamless loop preserves exact frame count');
  const rawWrapStep = Math.abs(channels[0][barLen - 1] - channels[0][0]);
  const loopWrapStep = Math.abs(looped[0][barLen - 1] - looped[0][0]);
  const expectedStep = 0.6 * (2 * Math.PI * freq) / sr;
  assert.ok(loopWrapStep < expectedStep * 1.5, `wrap boundary is sample-continuous (${loopWrapStep} vs raw ${rawWrapStep})`);

  // Fallback equal-power seam bridge (no extra tail) also preserves exact frame count and closes step.
  const discontinuous = [new Float32Array(4000).fill(0.5)];
  discontinuous[0][3999] = -0.5;
  const bridged = makeSeamlessLoop(discontinuous, sr, { xfadeMs: 20 });
  assert.equal(bridged[0].length, 4000);
  assert.ok(Math.abs(bridged[0][3999] - bridged[0][0]) < 1e-4, 'fallback loop bridge closes wrap step');
}

// 11. Previous-take history cap and keyboard auditioning shortcuts.
{
  assert.equal(maxHistoryLimit({ deviceMemory: 16, userAgent: 'Mozilla/5.0 Macintosh' }), 2);
  assert.equal(maxHistoryLimit({ deviceMemory: 4, userAgent: 'Mozilla/5.0 Linux' }), 1);
  assert.equal(maxHistoryLimit({ deviceMemory: 8, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)' }), 1);

  let hist = [];
  const t1 = [{ id: 1 }, null, null, null];
  const t2 = [{ id: 2 }, null, null, null];
  const t3 = [{ id: 3 }, null, null, null];
  hist = pushTake(hist, [null, null, null, null], 2);
  assert.equal(hist.length, 0, 'empty take is not pushed');
  hist = pushTake(hist, t1, 2);
  hist = pushTake(hist, t2, 2);
  hist = pushTake(hist, t3, 2);
  assert.equal(hist.length, 2, 'history capped at 2 on desktop');
  const first = popTake(hist);
  assert.equal(first.take[0].id, 3);
  const second = popTake(first.history);
  assert.equal(second.take[0].id, 2);
  assert.equal(popTake(second.history).take, null);

  const samples = [null, { id: 'b' }, null, { id: 'd' }];
  const fakeEvent = (props) => ({ metaKey: false, ctrlKey: false, altKey: false, isComposing: false, target: null, ...props });
  assert.deepEqual(resolveShortcutAction(fakeEvent({ code: 'Space' }), { samples, activeIndex: -1 }), { type: 'toggle', index: 1 }, 'Space falls back to first available sample');
  assert.deepEqual(resolveShortcutAction(fakeEvent({ code: 'Space' }), { samples, activeIndex: 3 }), { type: 'toggle', index: 3 }, 'Space toggles active sample');
  assert.deepEqual(resolveShortcutAction(fakeEvent({ key: '4' }), { samples }), { type: 'toggle', index: 3 });
  assert.equal(resolveShortcutAction(fakeEvent({ key: '1' }), { samples }), null, 'empty slot ignored');
  assert.deepEqual(resolveShortcutAction(fakeEvent({ key: 'l' }), { samples, loopDisabled: false }), { type: 'loop' });
  assert.equal(resolveShortcutAction(fakeEvent({ key: 'L' }), { samples, loopDisabled: true }), null);
  assert.equal(resolveShortcutAction(fakeEvent({ key: '2', target: { closest: () => ({}) } }), { samples }), null, 'ignores shortcuts inside form controls');
  const linkTarget = { closest: (sel) => (sel.split(',').some((s) => s.trim() === 'a') ? {} : null) };
  assert.deepEqual(resolveShortcutAction(fakeEvent({ key: 'Escape', target: linkTarget }), { samples, playing: true }), { type: 'pause' }, 'Escape still pauses when focus is on a link');
  assert.deepEqual(resolveShortcutAction(fakeEvent({ code: 'Space', target: linkTarget }), { samples, activeIndex: 1 }), { type: 'toggle', index: 1 }, 'Space still toggles when focus is on a link');
  assert.equal(resolveShortcutAction(fakeEvent({ key: '2', metaKey: true }), { samples }), null, 'ignores modified shortcuts');
  assert.deepEqual(resolveShortcutAction(fakeEvent({ key: 'Escape' }), { samples, playing: true }), { type: 'pause' }, 'Escape pauses active playback');
  assert.equal(resolveShortcutAction(fakeEvent({ key: 'Escape' }), { samples, playing: false }), null, 'Escape is no-op when paused');
  assert.deepEqual(resolveShortcutAction(fakeEvent({ key: '?' }), { samples }), { type: 'help' }, '? opens shortcut legend');
  assert.equal(resolveShortcutAction(fakeEvent({ key: '?', target: { closest: () => ({}) } }), { samples }), null, 'ignores ? inside inputs');
}

// 12. Shared zero-copy STORE ZIP blob builder and CRC-32 validation.
{
  const enc = new TextEncoder();
  assert.equal(crc32(enc.encode('123456789')), 0xcbf43926, 'CRC-32 matches standard test vector');
  const f1 = new Uint8Array([0, 1, 2, 3, 255, 128]);
  const f2 = enc.encode('RIFFsampledata');
  const blob = createZipBlob([
    { name: 'drum-1.wav', data: f1 },
    { name: 'drum-2.wav', data: f2 },
  ], new Date('2026-12-31T12:00:00Z'));
  const archive = new Uint8Array(await blob.arrayBuffer());
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  // First local file header.
  assert.equal(view.getUint32(0, true), 0x04034b50, 'local file header magic');
  assert.equal(view.getUint16(6, true), 0x0800, 'UTF-8 flag set');
  assert.equal(view.getUint16(8, true), 0, 'STORE compression method');
  assert.equal(view.getUint32(14, true), crc32(f1));
  assert.equal(view.getUint32(18, true), f1.length);
  assert.equal(view.getUint32(22, true), f1.length);
  // End of central directory at tail (22 bytes).
  const eocd = archive.length - 22;
  assert.equal(view.getUint32(eocd, true), 0x06054b50, 'EOCD magic');
  assert.equal(view.getUint16(eocd + 10, true), 2, '2 entries recorded');
  const cdOffset = view.getUint32(eocd + 16, true);
  assert.equal(view.getUint32(cdOffset, true), 0x02014b50, 'central directory header magic');
}

// 13. Leading-silence trim (pre-roll + zero-crossing snap) and exact silent-end loop gain alignment.
{
  const sr = 44100;
  // 150 ms dead air followed by a 440 Hz burst.
  const lead = Math.round(0.15 * sr);
  const total = lead + Math.round(0.2 * sr);
  const chL = new Float32Array(total);
  const chR = new Float32Array(total);
  for (let i = lead; i < total; i++) {
    const s = 0.8 * Math.sin((2 * Math.PI * 440 * (i - lead)) / sr);
    chL[i] = s;
    chR[i] = s * 0.7;
  }
  const cut = findLeadingSilenceEnd([chL, chR], sr);
  // Pre-roll is 3 ms -> cut should land ~147 ms (between 140 and 149 ms).
  assert.ok(cut >= Math.round(0.140 * sr) && cut <= Math.round(0.149 * sr), `trim preserves 3ms pre-roll (cut=${(cut / sr * 1000).toFixed(1)} ms)`);
  const trimmed = trimLeadingSilence([chL, chR], sr);
  assert.equal(trimmed.length, 2);
  assert.equal(trimmed[0].length, total - cut);
  assert.equal(trimmed[1].length, total - cut, 'stereo channels stay aligned');
  assert.ok(Math.abs(trimmed[0][0]) < 0.01, 'trimmed onset starts near zero crossing');

  // Already hot audio & pure silence are left untouched.
  const hotHit = [Float32Array.from({ length: 4000 }, (_, i) => (i === 10 ? 0.9 : 0))];
  assert.equal(findLeadingSilenceEnd(hotHit, sr), 0, 'immediate transient is not trimmed');
  const silenceOnly = [new Float32Array(4000).fill(0.00001)];
  assert.equal(findLeadingSilenceEnd(silenceOnly, sr), 0, 'silent clip is not trimmed');

  // Silent-end clip with louder tail spike in post-bar region aligns gain exactly (no refRms=0 fallback bug).
  const barLen = 22050;
  const xfade = Math.round(0.03 * sr);
  const extLen = barLen + xfade + 500;
  const silentEnd = new Float32Array(2 * extLen);
  // Quiet body in first half (0.2), silent second half ending at barLen, huge spike (2.0) in tail.
  for (let i = 0; i < 4000; i++) {
    const s = 0.2 * Math.sin((2 * Math.PI * 220 * i) / sr);
    silentEnd[i] = s;
    silentEnd[extLen + i] = s;
  }
  silentEnd[barLen + 100] = 2.0;
  silentEnd[extLen + barLen + 100] = 2.0;
  const { channels: seCh, loopPatch: sePatch } = postprocessWithLoop(silentEnd, barLen, 'stereo', sr, 30);
  assert.ok(sePatch, 'produces loopPatch even when bar ends silently');
  // Base boosts 0.2 -> ~0.944 (gain ~4.72x); ext attenuates 2.0 -> ~0.944 (gain ~0.472x).
  // Exact scale ratio restores tail level (without refRms=0 fallback) while clamping prevents wrap clipping.
  assert.ok(Math.abs(sePatch.wrapHead[0][100]) > 0.85 && Math.abs(sePatch.wrapHead[0][100]) <= 0.945,
    `exact gain ratio matches base and clamps safely on silent bar end (got ${sePatch.wrapHead[0][100]})`);
  assert.equal(seCh[0].length, barLen);
}

// 14. Audition pitch rate conversion, playhead scaling, and M/S stereo width helper.
{
  assert.ok(Math.abs(semitonesToRate(0) - 1.0) < 1e-9);
  assert.ok(Math.abs(semitonesToRate(12) - 2.0) < 1e-9);
  assert.ok(Math.abs(semitonesToRate(-12) - 0.5) < 1e-9);
  assert.equal(semitonesToRate(99), 2.0, 'clamps high semitones to +12');
  assert.equal(semitonesToRate(-99), 0.5, 'clamps low semitones to -12');
  assert.equal(semitonesToRate(NaN), 1.0, 'NaN semitones default to 0 st');

  let rateSet = 1;
  const pitchCtx = {
    state: 'running',
    currentTime: 0,
    destination: {},
    addEventListener() {},
    removeEventListener() {},
    async resume() {},
    createGain() {
      return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {}, setTargetAtTime() {} }, connect() {}, disconnect() {} };
    },
    createBufferSource() {
      return {
        buffer: null,
        loop: false,
        loopEnd: 0,
        playbackRate: { value: 1, setValueAtTime(v) { rateSet = v; this.value = v; } },
        connect() {}, start() {}, stop() {}, disconnect() {}, onended: null,
      };
    },
  };
  const pitchPlayer = new SamplePlayer(() => {}, { createContext: () => pitchCtx, document: { addEventListener() {}, removeEventListener() {} } });
  pitchPlayer.setBuffer(0, { duration: 4.0 });
  pitchPlayer.play(0, 0);
  pitchPlayer.setPitch(12);
  assert.equal(rateSet, 2.0);
  pitchCtx.currentTime = 0.515; // 0.5 s elapsed after 0.015 s start lookahead
  assert.ok(Math.abs(pitchPlayer.timeOf(0) - 1.0) < 1e-6, 'playhead advances at 2x when pitched +12 st');
  pitchPlayer.setPitch(-12);
  assert.equal(rateSet, 0.5);
  pitchCtx.currentTime = 1.515; // 1.0 s elapsed after re-anchor
  assert.ok(Math.abs(pitchPlayer.timeOf(0) - 1.5) < 1e-6, 'playhead re-anchors cleanly when pitch changes mid-playback');
  pitchPlayer.dispose();

  // Stereo width M/S helper: mono passthrough, 0% mono fold, 100% identity, 150% widened with peak cap.
  const mono = [new Float32Array([0.5, -0.5])];
  assert.equal(applyStereoWidth(mono, 1.5), mono, 'mono input untouched');
  const stereoIn = [new Float32Array([0.8, 0.2]), new Float32Array([0.2, 0.8])];
  assert.equal(applyStereoWidth(stereoIn, 1.0), stereoIn, 'width=1 returns identity');
  const collapsed = applyStereoWidth(stereoIn, 0);
  assert.ok(Math.abs(collapsed[0][0] - collapsed[1][0]) < 1e-6, 'width=0 collapses to mono');
  assert.ok(Math.abs(collapsed[0][0] - 0.5) < 1e-6);
  const wide = applyStereoWidth([new Float32Array([0.9, -0.9]), new Float32Array([-0.9, 0.9])], 1.5);
  let widePeak = 0;
  for (const ch of wide) for (const v of ch) widePeak = Math.max(widePeak, Math.abs(v));
  assert.ok(widePeak <= 0.945, `widened stereo peak capped safely (${widePeak})`);
}

// 15. Seed input validation and deterministic seed resolution.
{
  assert.deepEqual(parseSeedInput(''), { seed: null, error: '' });
  assert.deepEqual(parseSeedInput('  #42  '), { seed: 42, error: '' });
  assert.deepEqual(parseSeedInput('999999999'), { seed: 999999999, error: '' });
  assert.match(parseSeedInput('0').error, /1 and 999999999/);
  assert.match(parseSeedInput('-5').error, /whole number/);
  assert.match(parseSeedInput('abc').error, /whole number/);
  assert.match(parseSeedInput('1000000000').error, /1 and 999999999/);

  assert.deepEqual(resolveSeeds(4, 100), [100, 101, 102, 103]);
  assert.deepEqual(resolveSeeds(3, 999999998), [999999998, 999999999, 1], 'wraps cleanly at MAX_SEED');
  const rnd = resolveSeeds(4, null);
  assert.equal(rnd.length, 4);
  for (const s of rnd) assert.ok(s >= 1 && s <= 999999999);
}

// 16. LRU conditioning cache and normalized cache keys.
{
  const k1 = condCacheKey({ baseText: 'warm  pad', tagsText: '120 BPM', seconds: 4 });
  const k2 = condCacheKey({ baseText: 'warm pad', tagsText: '120 BPM', seconds: 4.0 });
  const k3 = condCacheKey({ baseText: 'warm pad', tagsText: '128 BPM', seconds: 4 });
  assert.equal(k1, k2, 'whitespace-normalized keys hit cache');
  assert.notEqual(k1, k3, 'different tags produce distinct keys');

  const lru = createCondCache(2);
  lru.set('a', { cross: 1 });
  lru.set('b', { cross: 2 });
  assert.deepEqual(lru.get('a'), { cross: 1 }, 'hit promotes key to MRU');
  lru.set('c', { cross: 3 });
  assert.equal(lru.size, 2);
  assert.equal(lru.get('b'), null, 'LRU entry evicted');
  assert.deepEqual(lru.get('a'), { cross: 1 });
  assert.deepEqual(lru.get('c'), { cross: 3 });
  lru.clear();
  assert.equal(lru.size, 0);
  // Non-finite maxEntries falls back to bounded default (8); 0/negative clamp to 1.
  const nanLru = createCondCache(NaN);
  for (let i = 0; i < 12; i++) nanLru.set(`k${i}`, i);
  assert.equal(nanLru.size, 8, 'createCondCache(NaN) bounds size to default 8');
  const zeroLru = createCondCache(0);
  zeroLru.set('a', 1);
  zeroLru.set('b', 2);
  assert.equal(zeroLru.size, 1, 'createCondCache(0) clamps size to 1');
  const negLru = createCondCache(-5);
  negLru.set('a', 1);
  negLru.set('b', 2);
  assert.equal(negLru.size, 1, 'createCondCache(-5) clamps size to 1');
}

// 17. Production modifier chips toggle cleanly without duplication or orphan commas.
{
  assert.equal(MODIFIERS.length, 4);
  let p = 'tight drum fill';
  p = toggleModifier(p, MODIFIERS[0].phrase);
  assert.equal(p, 'tight drum fill, dry close-miked');
  assert.equal(hasModifier(p, MODIFIERS[0].phrase), true);
  p = toggleModifier(p, MODIFIERS[2].phrase);
  assert.equal(p, 'tight drum fill, dry close-miked, warm analog saturation');
  p = toggleModifier(p, MODIFIERS[0].phrase);
  assert.equal(p, 'tight drum fill, warm analog saturation', 'removes middle modifier cleanly');
  assert.equal(hasModifier(p, MODIFIERS[0].phrase), false);
  p = toggleModifier(p, MODIFIERS[2].phrase);
  assert.equal(p, 'tight drum fill', 'removes trailing modifier without orphan comma');
  assert.equal(toggleModifier('', MODIFIERS[1].phrase), 'wide stereo image');
  assert.equal(toggleModifier('wide stereo image', MODIFIERS[1].phrase), '');

  // Deduplication across all 18 RANDOM_PROMPTS x 4 MODIFIERS (0 duplicate descriptor words) + round-trip toggle.
  const tracked = ['close-miked', 'stereo', 'analog', 'warm', 'tight', 'wide', 'dry', 'saturation', 'decay'];
  for (const item of RANDOM_PROMPTS) {
    for (const mod of MODIFIERS) {
      const on = toggleModifier(item.prompt, mod.phrase);
      assert.equal(hasModifier(on, mod.phrase), true, `${mod.label} active after toggle on "${item.prompt}"`);
      const beforeCounts = {};
      for (const w of (item.prompt.toLowerCase().match(/[a-z-]+/g) || [])) beforeCounts[w] = (beforeCounts[w] || 0) + 1;
      const afterCounts = {};
      for (const w of (on.toLowerCase().match(/[a-z-]+/g) || [])) afterCounts[w] = (afterCounts[w] || 0) + 1;
      for (const w of tracked) {
        if ((afterCounts[w] || 0) > 1) {
          assert.equal(afterCounts[w], beforeCounts[w], `no duplicate "${w}" added for ${mod.label} on "${item.prompt}"`);
        }
      }
      const off = toggleModifier(on, mod.phrase);
      assert.equal(off, item.prompt, `round-trip toggle restores prompt for ${mod.label} on "${item.prompt}"`);
    }
  }

  // Unicode sharp/flat normalization and integer BPM math parity.
  const uniKey = composePrompt({ prompt: 'lush pad in F♯ minor', key: 'F# minor', durationMode: 'seconds', seconds: 3 });
  assert.equal(uniKey.text, 'lush pad in F♯ minor', 'Unicode sharp recognized in hasKey');
  const uniFlat = composePrompt({ prompt: 'horn stab in B♭ major', key: 'Bb major', durationMode: 'seconds', seconds: 2 });
  assert.equal(uniFlat.text, 'horn stab in B♭ major', 'Unicode flat recognized in hasKey');
  const uniNote = composePrompt({ prompt: '808 sub note E♭2', note: 'Eb2', durationMode: 'seconds', seconds: 2 });
  assert.equal(uniNote.text, '808 sub note E♭2', 'Unicode flat recognized in hasNote');
  const fracBpm = composePrompt({ prompt: 'kick loop', bpm: '120.6', durationMode: 'bars', bars: 1 });
  assert.equal(fracBpm.bpm, 121);
  assert.ok(Math.abs(fracBpm.seconds - durationForBars(1, 121)) < 1e-9, 'bar duration uses rounded integer BPM');
}

// 18. Adaptive loop crossfade scales cleanly from 8 ms (0.5 s) to 35 ms (4–11 s).
{
  assert.equal(adaptiveLoopXfadeMs(0.5), 8);
  assert.equal(adaptiveLoopXfadeMs(1.0), 15);
  assert.equal(adaptiveLoopXfadeMs(2.0), 30);
  assert.equal(adaptiveLoopXfadeMs(4.0), 35);
  assert.equal(adaptiveLoopXfadeMs(11.0), 35);
  assert.equal(adaptiveLoopXfadeMs(NaN), 30);

  const sr = 44100;
  const shortFrames = Math.round(0.5 * sr);
  const shortRaw = new Float32Array(2 * (shortFrames + 2048));
  for (let i = 0; i < shortFrames + 2048; i++) {
    const s = 0.5 * Math.sin((2 * Math.PI * 220 * i) / sr);
    shortRaw[i] = shortRaw[shortFrames + 2048 + i] = s;
  }
  const { loopPatch: shortPatch } = postprocessWithLoop(shortRaw, shortFrames, 'stereo', sr);
  assert.equal(shortPatch.wrapHead[0].length, Math.round(0.008 * sr), '0.5 s loop uses 8 ms crossfade (1.6%)');

  const longFrames = Math.round(4.0 * sr);
  const longRaw = new Float32Array(2 * (longFrames + 2048));
  for (let i = 0; i < longFrames + 2048; i++) {
    const s = 0.5 * Math.sin((2 * Math.PI * 220 * i) / sr);
    longRaw[i] = longRaw[longFrames + 2048 + i] = s;
  }
  const { loopPatch: longPatch } = postprocessWithLoop(longRaw, longFrames, 'stereo', sr);
  assert.equal(longPatch.wrapHead[0].length, Math.round(0.035 * sr), '4.0 s loop uses 35 ms crossfade (0.88%)');
}

// 19. Torture regression guards: coherent wrap clipping, seam-bridge clipping, and NaN latent length.
{
  assert.equal(latentLengthForSeconds(NaN), 4);
  assert.equal(latentLengthForSeconds(-2), 4);
  assert.equal(latentLengthForSeconds(0), 4);

  const sr = 44100;
  // Coherent 808 + 12 kHz stereo signal previously clipped to 1.232 (+1.81 dBFS) in equal-power wrap.
  const n = sr + 2048;
  const raw = new Float32Array(2 * n);
  for (let i = 0; i < n; i++) {
    const s = 0.6 * Math.sin((2 * Math.PI * 40 * i) / sr) + 0.5 * Math.sin((2 * Math.PI * 12000 * i) / sr);
    raw[i] = s;
    raw[n + i] = s * 0.8;
  }
  for (const mode of ['stereo', 'mono']) {
    const { channels, loopPatch } = postprocessWithLoop(raw, sr, mode, sr);
    const looped = applyLoopPatch(channels, loopPatch);
    let peak = 0;
    for (const ch of looped) for (let i = 0; i < ch.length; i++) peak = Math.max(peak, Math.abs(ch[i]));
    assert.ok(peak <= 0.945, `coherent wrap stays <= -0.5 dBFS (${mode} peak=${peak})`);
  }

  // makeSeamlessLoop with coherent extraTail also stays <= 0.944.
  const head = [new Float32Array(2000).fill(0.9), new Float32Array(2000).fill(0.45)];
  const tail = [new Float32Array(2000).fill(0.9), new Float32Array(2000).fill(0.45)];
  const wrapped = makeSeamlessLoop(head, sr, { extraTail: tail, xfadeMs: 20 });
  let wrapPeak = 0;
  for (const ch of wrapped) for (let i = 0; i < ch.length; i++) wrapPeak = Math.max(wrapPeak, Math.abs(ch[i]));
  assert.ok(wrapPeak <= 0.945, `makeSeamlessLoop extraTail stays <= -0.5 dBFS (peak=${wrapPeak})`);
  // Stereo L/R ratio preserved under linked cap.
  assert.ok(Math.abs(wrapped[0][441] / wrapped[1][441] - 2.0) < 1e-4, 'linked cap preserves stereo L/R balance');

  // Alternating polarity fallback bridge previously peaked at 1.887 (+5.52 dBFS).
  const alt = new Float32Array([10, -10, -10, 10]);
  const { channels: altCh } = postprocessWithLoop(alt, 2, 'stereo', sr);
  const altLoop = makeSeamlessLoop(altCh, sr);
  let altPeak = 0;
  for (const ch of altLoop) for (let i = 0; i < ch.length; i++) altPeak = Math.max(altPeak, Math.abs(ch[i]));
  assert.ok(altPeak <= 0.945, `alternating seam bridge stays <= -0.5 dBFS (peak=${altPeak})`);
}

// 20. WAV smpl loop-point & MIDI root-note chunk builder and RIFF appending.
{
  assert.equal(noteToMidi('C4'), 60);
  assert.equal(noteToMidi('A4'), 69);
  assert.equal(noteToMidi('G2'), 43);
  assert.equal(noteToMidi('C#1'), 25);
  assert.equal(noteToMidi('B♭3'), 58);
  assert.equal(noteToMidi(''), null);
  assert.equal(noteToMidi('H2'), null);

  assert.equal(buildSmplChunk({ sr: 44100, frames: 88200, loop: false, midiNote: null }), null);
  const badSrSmpl = buildSmplChunk({ sr: NaN, frames: 44100, loop: true, midiNote: 60 });
  assert.equal(new DataView(badSrSmpl.buffer).getUint32(16, true), Math.round(1e9 / 44100), 'NaN sample rate falls back to 44100 Hz');
  const zeroSrSmpl = buildSmplChunk({ sr: 0, frames: 44100, loop: true, midiNote: 60 });
  assert.equal(new DataView(zeroSrSmpl.buffer).getUint32(16, true), Math.round(1e9 / 44100), 'zero sample rate falls back to 44100 Hz');

  const noteOnly = buildSmplChunk({ sr: 44100, frames: 44100, loop: false, midiNote: 43 });
  assert.equal(noteOnly.byteLength, 44, 'note-only smpl chunk is 44 bytes');
  assert.equal(new DataView(noteOnly.buffer).getUint32(20, true), 43);
  assert.equal(new DataView(noteOnly.buffer).getUint32(36, true), 0);

  const smpl = buildSmplChunk({ sr: 44100, frames: 88200, loop: true, midiNote: 43 });
  assert.equal(smpl.byteLength, 68, 'loop+note smpl chunk is 68 bytes');
  const wav = encodeWav([new Float32Array(88200), new Float32Array(88200)], 44100, 24);
  const tagged = appendWavChunks(wav, [smpl]);
  const dv = new DataView(tagged.buffer, tagged.byteOffset, tagged.byteLength);
  assert.equal(dv.getUint32(4, true), tagged.byteLength - 8, 'RIFF size updated');
  assert.equal(dv.getUint16(22, true), 2, 'channels intact at offset 22');
  assert.equal(dv.getUint32(24, true), 44100, 'sampleRate intact at offset 24');
  assert.equal(dv.getUint32(40, true), 88200 * 2 * 3, 'data byte size intact at offset 40');
  const off = wav.byteLength;
  assert.equal(Buffer.from(tagged.subarray(off, off + 4)).toString('latin1'), 'smpl');
  assert.equal(dv.getUint32(off + 4, true), 60, 'smpl payload = 36 + 24');
  assert.equal(dv.getUint32(off + 16, true), Math.round(1e9 / 44100), 'sample period in ns');
  assert.equal(dv.getUint32(off + 20, true), 43, 'MIDI unity note G2 = 43');
  assert.equal(dv.getUint32(off + 36, true), 1, '1 loop entry');
  assert.equal(dv.getUint32(off + 52, true), 0, 'loop start = 0');
  assert.equal(dv.getUint32(off + 56, true), 88199, 'loop end = frames - 1');

  // acid tempo/beat chunk + odd-length base WAV even-byte padding.
  assert.equal(buildAcidChunk({ bpm: null }), null);
  assert.equal(buildAcidChunk({ bpm: 25 }), null);
  const acid = buildAcidChunk({ bpm: 120, bars: 2, seconds: 4, loop: true, midiNote: 43 });
  assert.equal(acid.byteLength, 32, 'acid chunk is 32 bytes');
  const adv = new DataView(acid.buffer);
  assert.equal(Buffer.from(acid.subarray(0, 4)).toString('latin1'), 'acid');
  assert.equal(adv.getUint32(4, true), 24, 'acid payload = 24 bytes');
  assert.equal(adv.getUint32(8, true), 0x02, 'loop + root-note flags');
  assert.equal(adv.getUint16(12, true), 43, 'root note G2 = 43');
  assert.equal(adv.getUint32(20, true), 8, '2 bars = 8 beats');
  assert.equal(adv.getUint16(24, true), 4, '4/4 denominator');
  assert.equal(adv.getUint16(26, true), 4, '4/4 numerator');
  assert.equal(adv.getFloat32(28, true), 120, 'tempo = 120 BPM');

  const acidShot = buildAcidChunk({ bpm: 95, bars: null, seconds: 2.5, loop: false, midiNote: null });
  assert.equal(new DataView(acidShot.buffer).getUint32(8, true), 0x01, 'one-shot flag set when not looping');

  // Odd-frame 24-bit mono WAV now emits a spec-compliant trailing pad byte (54 bytes);
  // also pass the unpadded 53-byte slice to confirm appendWavChunks still handles odd inputs.
  const evenWav = encodeWav([new Float32Array(3)], 44100, 24);
  assert.equal(evenWav.byteLength, 54, '3-frame 24-bit mono WAV includes RIFF trailing pad byte');
  const oddWav = evenWav.subarray(0, evenWav.byteLength - 1);
  assert.equal(oddWav.byteLength & 1, 1, 'unpadded 3-frame 24-bit mono WAV slice is odd length');
  const padded = appendWavChunks(oddWav, [smpl, acid]);
  const pdv = new DataView(padded.buffer, padded.byteOffset, padded.byteLength);
  const smplOff = oddWav.byteLength + 1;
  assert.equal(smplOff & 1, 0, 'appended chunk starts on even byte offset');
  assert.equal(Buffer.from(padded.subarray(smplOff, smplOff + 4)).toString('latin1'), 'smpl');
  assert.equal(Buffer.from(padded.subarray(smplOff + 68, smplOff + 72)).toString('latin1'), 'acid');
  assert.equal(pdv.getUint32(4, true), padded.byteLength - 8, 'RIFF size includes pad + smpl + acid');

  // LIST/INFO chunk builder (INAM / ISFT / ICMT) with control-char stripping, UTF-8 truncation, and even alignment.
  assert.equal(buildListInfoChunk({ title: '', software: '', comment: '' }), null);
  assert.equal(formatWavComment({ seed: 42, bpm: 120.4, key: 'G minor', note: 'G2' }), 'Seed #42 · 120 BPM · G minor · G2');
  assert.equal(formatWavComment({ bpm: 95 }), '95 BPM');

  const comment = formatWavComment({ seed: 42, bpm: 120, key: 'G minor', note: 'G2' });
  const info = buildListInfoChunk({ title: 'Warm\npad\tloop', software: 'Protocodus Samplay', comment });
  assert.equal(info.byteLength & 1, 0, 'LIST/INFO chunk is even-aligned');
  const idv = new DataView(info.buffer, info.byteOffset, info.byteLength);
  assert.equal(Buffer.from(info.subarray(0, 4)).toString('latin1'), 'LIST');
  assert.equal(idv.getUint32(4, true), info.byteLength - 8, 'LIST payload size exact');
  assert.equal(Buffer.from(info.subarray(8, 12)).toString('latin1'), 'INFO');
  const infoFields = {};
  let cursor = 12;
  while (cursor < info.byteLength) {
    assert.equal(cursor & 1, 0, 'every INFO subchunk starts on even byte offset');
    const id = Buffer.from(info.subarray(cursor, cursor + 4)).toString('latin1');
    const len = idv.getUint32(cursor + 4, true);
    assert.equal(info[cursor + 8 + len - 1], 0, `${id} is NUL-terminated`);
    infoFields[id] = Buffer.from(info.subarray(cursor + 8, cursor + 8 + len - 1)).toString('utf8');
    cursor += 8 + len + (len & 1);
  }
  assert.equal(cursor, info.byteLength, 'LIST/INFO subchunks tile exact chunk size');
  assert.deepEqual(infoFields, { INAM: 'Warm pad loop', ISFT: 'Protocodus Samplay', ICMT: comment });

  // Long multibyte UTF-8 title truncates cleanly on a codepoint boundary within 255 bytes.
  const longInfo = buildListInfoChunk({ title: '♪'.repeat(120), software: '', comment: '' });
  const ldv = new DataView(longInfo.buffer, longInfo.byteOffset, longInfo.byteLength);
  const inamLen = ldv.getUint32(16, true);
  assert.ok(inamLen - 1 <= 255 && (inamLen - 1) % 3 === 0, 'UTF-8 truncation preserves 3-byte codepoints');

  // Trim start consistency: trimmed 1.5 s buffer @ 120 BPM updates smpl loop end & acid numBeats (3, not stale 4).
  const trimmedFrames = Math.round(1.5 * 44100);
  const trimWav = encodeWav([new Float32Array(trimmedFrames), new Float32Array(trimmedFrames)], 44100, 16);
  const trimSmpl = buildSmplChunk({ sr: 44100, frames: trimmedFrames, loop: true, midiNote: noteToMidi('G2') });
  const trimAcid = buildAcidChunk({ bpm: 120, bars: null, seconds: trimmedFrames / 44100, loop: true, midiNote: noteToMidi('G2') });
  const fullTagged = appendWavChunks(trimWav, [trimSmpl, trimAcid, info]);
  const fdv = new DataView(fullTagged.buffer, fullTagged.byteOffset, fullTagged.byteLength);
  assert.equal(fdv.getUint32(4, true), fullTagged.byteLength - 8);
  assert.equal(fdv.getUint32(40, true), trimmedFrames * 2 * 2, 'offsets 0..43 intact');
  const walk = [];
  for (let p = trimWav.byteLength; p < fullTagged.byteLength;) {
    assert.equal(p & 1, 0, 'all appended chunks even-aligned');
    const tag = Buffer.from(fullTagged.subarray(p, p + 4)).toString('latin1');
    const sz = fdv.getUint32(p + 4, true);
    walk.push([tag, p, sz]);
    p += 8 + sz + (sz & 1);
  }
  assert.deepEqual(walk.map(([t]) => t), ['smpl', 'acid', 'LIST']);
  assert.equal(fdv.getUint32(walk[0][1] + 56, true), trimmedFrames - 1, 'smpl loop end matches trimmed buffer');
  assert.equal(fdv.getUint32(walk[1][1] + 8, true), 0x02, 'acid loop + root-note flags accurate');
  assert.equal(fdv.getUint32(walk[1][1] + 20, true), 3, 'acid numBeats matches trimmed 1.5 s @ 120 BPM');
}

// 21. FLAC VORBIS_COMMENT metadata block insertion (STREAMINFO + MD5 + frames preserved verbatim).
{
  const sr = 44100;
  const n = 4410;
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    l[i] = 0.4 * Math.sin((2 * Math.PI * 220 * i) / sr);
    r[i] = 0.3 * Math.sin((2 * Math.PI * 330 * i) / sr);
  }
  const baseFlac = encodeFlac16([l, r], sr);
  // Empty metadata leaves bytes untouched.
  assert.equal(insertFlacVorbisComment(baseFlac, { title: '', encoder: '', description: '' }), baseFlac);
  // Non-FLAC input leaves bytes untouched.
  const bogus = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0]);
  assert.equal(insertFlacVorbisComment(bogus, { title: 'Test' }), bogus);

  const desc = formatWavComment({ seed: 1337, bpm: 120, key: 'G minor', note: 'G2' });
  const taggedFlac = insertFlacVorbisComment(baseFlac, {
    title: 'Warm\npad — loop ♪',
    encoder: 'Protocodus Samplay',
    description: desc,
  });
  assert.equal(Buffer.from(taggedFlac.subarray(0, 4)).toString('latin1'), 'fLaC');
  assert.equal(taggedFlac[4], 0x00, 'STREAMINFO last-block bit cleared, type stays 0');
  const siLen = (taggedFlac[5] << 16) | (taggedFlac[6] << 8) | taggedFlac[7];
  assert.equal(siLen, 34, 'STREAMINFO payload length is 34 bytes');
  assert.deepEqual(
    taggedFlac.subarray(8, 42),
    baseFlac.subarray(8, 42),
    'STREAMINFO payload (incl. sample rate, channels, bps, samples, MD5) untouched',
  );
  // Verify VORBIS_COMMENT block header (BE) at offset 42.
  assert.equal(taggedFlac[42], 0x84, 'VORBIS_COMMENT has last-block=1 and type=4');
  const vcLen = (taggedFlac[43] << 16) | (taggedFlac[44] << 8) | taggedFlac[45];
  const vcStart = 46;
  const vcEnd = vcStart + vcLen;
  const vdv = new DataView(taggedFlac.buffer, taggedFlac.byteOffset, taggedFlac.byteLength);
  let vp = vcStart;
  const vendorLen = vdv.getUint32(vp, true); vp += 4;
  const vendor = Buffer.from(taggedFlac.subarray(vp, vp + vendorLen)).toString('utf8'); vp += vendorLen;
  const count = vdv.getUint32(vp, true); vp += 4;
  const parsed = {};
  for (let i = 0; i < count; i++) {
    const len = vdv.getUint32(vp, true); vp += 4;
    const entry = Buffer.from(taggedFlac.subarray(vp, vp + len)).toString('utf8'); vp += len;
    const eq = entry.indexOf('=');
    parsed[entry.slice(0, eq)] = entry.slice(eq + 1);
  }
  assert.equal(vp, vcEnd, 'VORBIS_COMMENT entries tile exact block size');
  assert.equal(vendor, 'Protocodus Samplay');
  assert.deepEqual(parsed, {
    TITLE: 'Warm pad — loop ♪',
    ENCODER: 'Protocodus Samplay',
    DESCRIPTION: desc,
  });
  assert.deepEqual(
    taggedFlac.subarray(vcEnd),
    baseFlac.subarray(42),
    'FLAC audio frames preserved verbatim after VORBIS_COMMENT block',
  );
  // Non-last STREAMINFO preserves has-more bit on inserted VORBIS_COMMENT (0x04 instead of 0x84).
  const nonLast = baseFlac.slice();
  nonLast[4] = 0x00;
  const chained = insertFlacVorbisComment(nonLast, { title: 'Chain' });
  assert.equal(chained[4], 0x00);
  assert.equal(chained[42], 0x04, 'preserves non-last flag when more metadata blocks follow');
}

// 22. Band-limited windowed-sinc pitch resampling, mono seam-mode lock, and MIDI note shifting.
{
  const sr = 44100;
  const n = 22050; // 0.5 s
  const tone = [new Float32Array(n), new Float32Array(n)];
  for (let i = 0; i < n; i++) {
    const s = 0.6 * Math.sin((2 * Math.PI * 440 * i) / sr);
    tone[0][i] = s;
    tone[1][i] = s * 0.5;
  }

  // 0 st is exact reference identity.
  assert.equal(resamplePitch(tone, 0), tone, '0 st returns input untouched');
  assert.equal(resamplePitch(tone, NaN), tone, 'NaN st returns input untouched');

  // Helper: exact zero-crossing frequency estimate between first and last rising crossing in steady middle window.
  const estFreq = (ch) => {
    const start = Math.floor(ch.length * 0.2);
    const end = Math.floor(ch.length * 0.8);
    let first = -1;
    let last = -1;
    let crossings = 0;
    for (let i = start + 1; i < end; i++) {
      if (ch[i - 1] < 0 && ch[i] >= 0) {
        const frac = -ch[i - 1] / (ch[i] - ch[i - 1]);
        const pos = i - 1 + frac;
        if (first < 0) first = pos;
        last = pos;
        crossings += 1;
      }
    }
    return ((crossings - 1) * sr) / (last - first);
  };
  const rmsOf = (ch) => {
    const start = Math.floor(ch.length * 0.2);
    const end = Math.floor(ch.length * 0.8);
    let sum = 0;
    for (let i = start; i < end; i++) sum += ch[i] * ch[i];
    return Math.sqrt(sum / (end - start));
  };

  // +12 st doubles frequency (440 -> 880 Hz), halves length, keeps stereo L/R balance & amplitude.
  const up = resamplePitch(tone, 12);
  assert.equal(up[0].length, Math.round(n / 2));
  assert.ok(Math.abs(estFreq(up[0]) - 880) < 6, `+12 st shifts 440 -> ~880 Hz (got ${estFreq(up[0]).toFixed(1)})`);
  assert.ok(Math.abs(rmsOf(up[0]) / rmsOf(tone[0]) - 1) < 0.03, '+12 st preserves passband gain');
  assert.ok(Math.abs(rmsOf(up[0]) / rmsOf(up[1]) - 2.0) < 0.01, '+12 st preserves stereo L/R balance');

  // -12 st halves frequency (440 -> 220 Hz) and doubles length.
  const down = resamplePitch(tone, -12);
  assert.equal(down[0].length, n * 2);
  assert.ok(Math.abs(estFreq(down[0]) - 220) < 3, `-12 st shifts 440 -> ~220 Hz (got ${estFreq(down[0]).toFixed(1)})`);
  assert.ok(Math.abs(rmsOf(down[0]) / rmsOf(tone[0]) - 1) < 0.03, '-12 st preserves passband gain');

  // Anti-aliasing: 15 kHz sine pitched +12 st must be attenuated > 40 dB (naive linear aliases at ~14.1 kHz).
  const hi = [new Float32Array(n)];
  for (let i = 0; i < n; i++) hi[0][i] = 0.8 * Math.sin((2 * Math.PI * 15000 * i) / sr);
  const hiUp = resamplePitch(hi, 12);
  const attenDb = 20 * Math.log10(rmsOf(hiUp[0]) / rmsOf(hi[0]));
  assert.ok(attenDb < -40, `15 kHz pitched +12 st is attenuated > 40 dB (got ${attenDb.toFixed(1)} dB)`);

  // Overshoot safety: near-full-scale transient signal stays <= -0.5 dBFS (0.944).
  const hotEdge = [Float32Array.from({ length: 4000 }, (_, i) => (i % 16 < 8 ? 0.944 : -0.944))];
  const hotUp = resamplePitch(hotEdge, 7);
  let hotPeak = 0;
  for (const v of hotUp[0]) hotPeak = Math.max(hotPeak, Math.abs(v));
  assert.ok(hotPeak <= 0.945, `pitched square edge stays <= -0.5 dBFS (peak=${hotPeak})`);

  // Mono fold-down seam-mode lock: base has corr = -0.28 and eL > eR (picks 'left');
  // tail has L = +0.61*s, R = +0.2*s (Wait: make base corr = -0.28, tail pushes ext corr > -0.25 while R = -s at bLen).
  const bLen = 8820; // 0.2 s (44 exact cycles of 220 Hz)
  const xf = Math.round(0.015 * sr); // 662 frames
  const totalB = bLen + xf + 100;
  const seamTest = new Float32Array(2 * totalB);
  for (let i = 0; i < bLen; i++) {
    const s = Math.sin((2 * Math.PI * 220 * i) / sr);
    const ortho = Math.cos((2 * Math.PI * 220 * i) / sr);
    seamTest[i] = 0.62 * s;
    seamTest[totalB + i] = 0.6 * (-0.28 * s + Math.sqrt(1 - 0.28 ** 2) * ortho);
  }
  for (let i = bLen; i < totalB; i++) {
    const s = Math.sin((2 * Math.PI * 220 * i) / sr);
    // Strong in-phase tail energy would flip ext's correlation above -0.25 if ext recomputed monoMode.
    // Make R = +2.5 * s (and L = +0.62 * s) so 'sum' jumps far above 'left' if unlocked!
    seamTest[i] = 0.62 * s;
    seamTest[totalB + i] = 2.5 * s;
  }
  const { channels: seamMono, loopPatch: seamMonoPatch } = postprocessWithLoop(seamTest, bLen, 'mono', sr);
  assert.equal(seamMono.length, 1);
  assert.ok(seamMonoPatch);
  // Check continuity across the entire 15 ms tail-vs-head seam: locked 'left' keeps exact 0.62 * sin phase!
  const seamDelta = Math.abs(seamMonoPatch.wrapHead[0][0] - seamMonoPatch.unFadedEnd[0][seamMonoPatch.unFadedEnd[0].length - 1]);
  const expectedStep = 0.62 * (2 * Math.PI * 220) / sr;
  assert.ok(seamDelta < expectedStep * 2.0, `mono loop seam stays continuous across correlation flip (delta=${seamDelta.toFixed(5)})`);
  // Verify tail peak wasn't contaminated by R=2.5 (which 'sum' would average into 1.56!).
  let headPeak = 0;
  for (let i = 0; i < seamMonoPatch.wrapHead[0].length; i++) headPeak = Math.max(headPeak, Math.abs(seamMonoPatch.wrapHead[0][i]));
  assert.ok(headPeak <= 0.945, `locked monoMode keeps tail peak bounded (headPeak=${headPeak.toFixed(4)})`);
  // Check base level matches locked 'left' channel peak (~0.62), NOT attenuated/scaled by R=2.5 tail!
  let basePeak = 0;
  for (let i = 0; i < bLen; i++) basePeak = Math.max(basePeak, Math.abs(seamMono[0][i]));
  assert.ok(Math.abs(basePeak - 0.62) < 0.02, `locked monoMode preserves base left channel level (basePeak=${basePeak.toFixed(4)})`);
  // Mid-wrap sample at ~quarter cycle of 220 Hz (i=50): coherent equal-power crossfade of locked 'left'
  // (0.62*sin) gives ~0.62 * (cos(theta) + sin(theta)) ≈ 0.74, whereas unlocked 'sum' with R=2.5 jumps to 0.944!
  const theta50 = (Math.PI * 0.5 * 50) / seamMonoPatch.wrapHead[0].length;
  const expected50 = seamMono[0][50] * (Math.cos(theta50) + Math.sin(theta50));
  assert.ok(Math.abs(seamMonoPatch.wrapHead[0][50] - expected50) < 0.02,
    `locked monoMode prevents R=2.5 tail from polluting mono sum (got ${seamMonoPatch.wrapHead[0][50].toFixed(4)}, expected ~${expected50.toFixed(4)})`);

  // MIDI note shifting & pitch comment formatting.
  assert.equal(shiftMidiNote(60, 0), 60);
  assert.equal(shiftMidiNote(43, -2), 41);
  assert.equal(shiftMidiNote(43, 12), 55);
  assert.equal(shiftMidiNote(5, -12), null, 'out-of-range shifted MIDI note returns null');
  assert.equal(shiftMidiNote(122, 12), null, 'above-127 shifted MIDI note returns null');
  assert.equal(shiftMidiNote(null, 3), null);
  assert.equal(formatWavComment({ seed: 7, bpm: 120, note: 'G2', semitones: 3 }), 'Seed #7 · 120 BPM · G2 · +3 st');
  assert.equal(formatWavComment({ seed: 7, bpm: 120, note: 'G2', semitones: 0 }), 'Seed #7 · 120 BPM · G2');
}

// 23. Ordered sliding-window weight streaming (no head-of-line blocking, bounded peak RAM, preloaded DiT graph).
{
  assert.equal(prefetchConcurrency({ batched: true, light: false }), 6, 'desktop uses 6-way prefetch');
  assert.equal(prefetchConcurrency({ batched: false, light: false }), 3, 'mobile/low-RAM stays capped at 3');
  assert.equal(prefetchConcurrency({ batched: true, light: true }), 3, 'light mode stays capped at 3');

  // Out-of-order fetch completion writes strictly in order AND refills the window before writePart finishes.
  const written = [];
  const started = [];
  let inFlight = 0;
  let maxInFlight = 0;
  let part3StartedWhileWrite0Blocked = false;
  let releaseWrite0;
  const write0Gate = new Promise((resolve) => { releaseWrite0 = resolve; });
  const resolvers = new Map();

  const streamPromise = streamOrderedParts({
    parts: 5,
    concurrency: 3,
    maxBuffered: 3,
    fetchPart: (idx) => {
      started.push(idx);
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      if (idx === 3 && written.length === 0) part3StartedWhileWrite0Blocked = true;
      return new Promise((resolve) => {
        resolvers.set(idx, (val) => {
          inFlight -= 1;
          resolve(val);
        });
      });
    },
    writePart: async (val, idx) => {
      if (idx === 0) await write0Gate;
      written.push(val);
    },
  });

  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(started, [0, 1, 2], 'starts initial concurrency window');
  // Complete out of order: 2, 1, then 0.
  resolvers.get(2)('p2');
  resolvers.get(1)('p1');
  await Promise.resolve();
  assert.equal(written.length, 0, 'does not write out of order before part 0');
  assert.equal(started.length, 3, 'strictly respects maxBuffered=3 while waiting for part 0');

  resolvers.get(0)('p0');
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(part3StartedWhileWrite0Blocked, true, 'part 3 starts fetching while writePart(0) is still blocked');
  assert.equal(resolvers.has(4), false, 'strictly holds part 4 until a buffer slot frees');
  releaseWrite0();
  await new Promise((r) => setTimeout(r, 10));
  resolvers.get(3)('p3');
  await new Promise((r) => setTimeout(r, 10));
  resolvers.get(4)('p4');
  await streamPromise;
  assert.deepEqual(written, ['p0', 'p1', 'p2', 'p3', 'p4'], 'writes strictly in order');
  assert.ok(maxInFlight <= 3, `never exceeds bounded concurrency (maxInFlight=${maxInFlight})`);

  // Fetch failure rejects cleanly and stops launching remaining parts.
  const errStarted = [];
  await assert.rejects(streamOrderedParts({
    parts: 6,
    concurrency: 2,
    fetchPart: async (idx) => {
      errStarted.push(idx);
      if (idx === 1) throw new Error('chunk 1 lost');
      return `ok-${idx}`;
    },
    writePart: async () => {},
  }), /chunk 1 lost/);
  assert.ok(errStarted.length <= 3, `stops launching parts after failure (started=${errStarted.length})`);

  // createDitSession reuses preloaded initialGraph without calling loadGraph for the FP16 primary attempt.
  const fallbackLoads = [];
  const preloadSession = { id: 'fp16-preloaded' };
  const preloadResult = await createDitSession({
    InferenceSession: {
      async create(graph) {
        assert.equal(graph.name, 'preloaded-fp16');
        return preloadSession;
      },
    },
  }, {
    wide: false,
    initialGraph: { name: 'preloaded-fp16' },
    loadGraph: async (meta) => { fallbackLoads.push(meta.name); return meta; },
    ditData: new Uint8Array(4),
    webgpuEp: [],
    files: { dit: { name: 'dit.onnx' }, ditWide: { name: 'dit.fp32.onnx' } },
  });
  assert.equal(preloadResult.session, preloadSession);
  assert.deepEqual(preloadResult.wide, false);
  assert.deepEqual(fallbackLoads, [], 'reuses preloaded graph with zero redundant fetch');
}

// 24. Accessibility valuetext formatters and ARIA waveform slider keyboard navigation.
{
  assert.equal(formatPitchText(0), '0 semitones (original)');
  assert.equal(formatPitchText(1), '+1 semitone');
  assert.equal(formatPitchText(-1), '-1 semitone');
  assert.equal(formatPitchText(5), '+5 semitones');
  assert.equal(formatPitchText(-12), '-12 semitones');
  assert.equal(formatPitchText(99), '+12 semitones');

  assert.equal(formatWidthText(0), '0% (mono)');
  assert.equal(formatWidthText(60), '60% (narrow stereo)');
  assert.equal(formatWidthText(100), '100% (original stereo)');
  assert.equal(formatWidthText(150), '150% (wide stereo)');
  assert.equal(formatWidthText(NaN), '100% (original stereo)');

  const keyEv = (props) => ({ shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, isComposing: false, ...props });
  assert.deepEqual(resolveWaveformKey(keyEv({ key: 'ArrowRight' }), 1.0, 4.0), { type: 'seek', time: 1.5 });
  assert.deepEqual(resolveWaveformKey(keyEv({ key: 'ArrowLeft' }), 1.0, 4.0), { type: 'seek', time: 0.5 });
  assert.deepEqual(resolveWaveformKey(keyEv({ key: 'ArrowRight', shiftKey: true }), 1.0, 4.0), { type: 'seek', time: 3.0 });
  assert.deepEqual(resolveWaveformKey(keyEv({ key: 'ArrowLeft', shiftKey: true }), 1.0, 4.0), { type: 'seek', time: 0 });
  assert.deepEqual(resolveWaveformKey(keyEv({ key: 'Home' }), 2.5, 4.0), { type: 'seek', time: 0 });
  assert.deepEqual(resolveWaveformKey(keyEv({ key: 'End' }), 0.5, 4.0), { type: 'seek', time: 4.0 });
  assert.deepEqual(resolveWaveformKey(keyEv({ key: 'Enter' }), 0.5, 4.0), { type: 'toggle' });
  assert.equal(resolveWaveformKey(keyEv({ key: 'ArrowRight', metaKey: true }), 1.0, 4.0), null);
  assert.equal(resolveWaveformKey(keyEv({ key: 'x' }), 1.0, 4.0), null);
}

// 25. History derived-cache eviction (RAM cap) and zero-division waveform peak extraction.
{
  const srcBuf = { kind: 'source' };
  const derived = {
    buffer: srcBuf,
    loopPatch: { wrapHead: [] },
    latent: new Float32Array(4),
    loopBuffer: { kind: 'derived' },
    trimmedBuffer: { kind: 'derived' },
    trimmedLoopBuffer: { kind: 'derived' },
    widthBuffer: { kind: 'derived' },
    widthKey: 'shot:r:150',
    widthCache: new Map([['shot:r:150', {}]]),
  };
  const compact = compactSampleSnapshot(derived);
  assert.equal(compact.buffer, srcBuf, 'preserves source buffer');
  assert.equal(compact.loopPatch, derived.loopPatch, 'preserves loopPatch');
  assert.equal(compact.latent, derived.latent, 'preserves latent');
  assert.equal(compact.loopBuffer, null, 'releases loopBuffer');
  assert.equal(compact.trimmedBuffer, null, 'releases trimmedBuffer');
  assert.equal(compact.trimmedLoopBuffer, null, 'releases trimmedLoopBuffer');
  assert.equal(compact.widthBuffer, null, 'releases widthBuffer');
  assert.equal(compact.widthKey, '', 'clears widthKey');
  assert.equal('widthCache' in compact, false, 'drops legacy widthCache Map');
  assert.ok(derived.loopBuffer !== null, 'does not mutate live sample object');

  const hist = pushTake([], [derived, null, null, null], 2);
  assert.equal(hist[0][0].loopBuffer, null, 'pushTake automatically evicts derived caches');
  assert.equal(hist[0][0].buffer, srcBuf);

  // computeWavePeaks matches naive reference bit-for-bit across mono, stereo, short, and empty inputs.
  assert.equal(computeWavePeaks([], 16).length, 16);
  assert.equal(computeWavePeaks([new Float32Array(0)], 16).every((v) => v === 0), true);
  const stereoTest = [
    Float32Array.from({ length: 12345 }, (_, i) => Math.sin(i * 0.03) * 0.7),
    Float32Array.from({ length: 12345 }, (_, i) => Math.cos(i * 0.07) * 0.9),
  ];
  const fastPeaks = computeWavePeaks(stereoTest, 1200);
  assert.equal(fastPeaks.length, 1200);
  let maxErr = 0;
  const step = stereoTest[0].length / 1200;
  for (let col = 0; col < 1200; col++) {
    const s = Math.floor(col * step);
    const e = col === 1199 ? stereoTest[0].length : Math.floor((col + 1) * step);
    let refMax = 0;
    for (let i = s; i < e; i++) {
      refMax = Math.max(refMax, Math.abs(stereoTest[0][i]), Math.abs(stereoTest[1][i]));
    }
    maxErr = Math.max(maxErr, Math.abs(fastPeaks[col] - refMax));
  }
  assert.equal(maxErr, 0, 'computeWavePeaks is bit-exact');
  const shortPeaks = computeWavePeaks([new Float32Array([0.1, -0.8, 0.4])], 12);
  assert.ok(Math.abs(shortPeaks[0] - 0.1) < 1e-6 && Math.abs(shortPeaks[4] - 0.8) < 1e-6 && Math.abs(shortPeaks[11] - 0.4) < 1e-6,
    'computeWavePeaks handles signals shorter than column count');

  // SamplePlayer invokes prepareBuffer lazily before play/toggle so stale inactive buffers are never played.
  let prepared = -1;
  const freshBuf = { duration: 2.0, tag: 'fresh' };
  const lazyCtx = {
    state: 'running',
    currentTime: 0,
    destination: {},
    addEventListener() {},
    removeEventListener() {},
    async resume() {},
    createGain() { return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {}, setTargetAtTime() {} }, connect() {}, disconnect() {} }; },
    createBufferSource() { return { buffer: null, loop: false, loopEnd: 0, playbackRate: { value: 1 }, connect() {}, start() {}, stop() {}, disconnect() {}, onended: null }; },
  };
  const lazyPlayer = new SamplePlayer(() => {}, {
    createContext: () => lazyCtx,
    document: { addEventListener() {}, removeEventListener() {} },
    prepareBuffer: (idx) => {
      prepared = idx;
      lazyPlayer.buffers[idx] = freshBuf;
    },
  });
  lazyPlayer.buffers[1] = { duration: 2.0, tag: 'stale' };
  lazyPlayer.toggle(1);
  assert.equal(prepared, 1, 'prepareBuffer called before toggle');
  assert.equal(lazyPlayer.node.source.buffer, freshBuf, 'plays freshly synced buffer instead of stale buffer');
  lazyPlayer.dispose();
}

// 26. Circular pitch-loop wrap, midiToNoteName(), and DAW/DJ FLAC Vorbis comments.
{
  // Circular boundary wrap eliminates the ~0.5 ms edge dip on pitched seamless loops.
  const sr = 44100;
  const loopLen = 4410; // exact 22 cycles of 220 Hz
  const cosLoop = [Float32Array.from({ length: loopLen }, (_, i) => 0.6 * Math.cos((2 * Math.PI * 220 * i) / sr))];
  const zeroPadded = resamplePitch(cosLoop, 5, { loop: false });
  const circular = resamplePitch(cosLoop, 5, { loop: true });
  // At i = 0, cos(0) = +0.6: zero-padding drops onset (~0.507, -1.5 dB dip) while circular preserves full ~0.6.
  assert.ok(Math.abs(circular[0][0] - 0.6) < 0.02, `circular wrap preserves onset peak (got ${circular[0][0].toFixed(4)})`);
  assert.ok(zeroPadded[0][0] < 0.55, `zero-padded onset dips (got ${zeroPadded[0][0].toFixed(4)})`);
  const cStep = Math.abs(circular[0][0] - circular[0][circular[0].length - 1]);
  assert.ok(cStep < 0.06, `circular wrap keeps seam continuous (c=${cStep.toFixed(4)})`);

  // midiToNoteName round-trips cleanly.
  assert.equal(midiToNoteName(60), 'C4');
  assert.equal(midiToNoteName(43), 'G2');
  assert.equal(midiToNoteName(shiftMidiNote(noteToMidi('G2'), -2)), 'F2');
  assert.equal(midiToNoteName(null), '');
  assert.equal(midiToNoteName(128), '');

  // Extended DAW/DJ FLAC tags: BPM, INITIALKEY, COMMENT, LOOPSTART, LOOPLENGTH.
  const baseFlac = encodeFlac16([new Float32Array(2205)], sr);
  const dawFlac = insertFlacVorbisComment(baseFlac, {
    title: 'Acid bass loop',
    encoder: 'Protocodus Samplay',
    description: 'Seed #7 · 128 BPM · F minor · F2',
    comment: 'Seed #7 · 128 BPM · F minor · F2',
    bpm: 128,
    key: 'F minor',
    loopStart: 0,
    loopLength: 2205,
  });
  const vcLen = (dawFlac[43] << 16) | (dawFlac[44] << 8) | dawFlac[45];
  const dv = new DataView(dawFlac.buffer, dawFlac.byteOffset, dawFlac.byteLength);
  let p = 46;
  const vLen = dv.getUint32(p, true); p += 4 + vLen;
  const nComments = dv.getUint32(p, true); p += 4;
  const tags = {};
  for (let i = 0; i < nComments; i++) {
    const len = dv.getUint32(p, true); p += 4;
    const str = Buffer.from(dawFlac.subarray(p, p + len)).toString('utf8'); p += len;
    const eq = str.indexOf('=');
    tags[str.slice(0, eq)] = str.slice(eq + 1);
  }
  assert.equal(p, 46 + vcLen);
  assert.deepEqual(tags, {
    TITLE: 'Acid bass loop',
    ENCODER: 'Protocodus Samplay',
    DESCRIPTION: 'Seed #7 · 128 BPM · F minor · F2',
    COMMENT: 'Seed #7 · 128 BPM · F minor · F2',
    BPM: '128',
    INITIALKEY: 'F minor',
    LOOPSTART: '0',
    LOOPLENGTH: '2205',
  });

  // Key transposition & iPadOS 13+ desktop-UA memory guards.
  assert.equal(shiftKeyName('G minor', 0), 'G minor');
  assert.equal(shiftKeyName('G minor', -2), 'F minor');
  assert.equal(shiftKeyName('A major', 3), 'C major');
  assert.equal(shiftKeyName('B♭ min', 2), 'C minor');
  assert.equal(shiftKeyName('', 5), '');
  assert.equal(shouldBatchDit({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 5 }), false, 'iPadOS 13+ uses sequential batch=1');
  assert.equal(shouldBatchDit({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 0 }), true, 'desktop Mac keeps batching');
  assert.equal(maxHistoryLimit({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 5 }), 1, 'iPadOS 13+ caps history at 1');
}

// 27. Batch 2 DSP/resilience overhaul: non-finite guards, blank BPM, abortable retries, SamplePlayer cleanup.
{
  // Whitespace-only BPM treated as unset (no false "40 and 240" validation error).
  const blankBpm = composePrompt({ prompt: 'snare hit', bpm: '   ', durationMode: 'seconds', seconds: 2 });
  assert.equal(blankBpm.error, '');
  assert.equal(blankBpm.bpm, null);

  // estimateTruePeak ignores NaN/Infinity without poisoning peak to Infinity.
  const dirtyPeak = Float32Array.of(0.1, NaN, Infinity, -Infinity, 0.7, 0.2, -0.3);
  const tp = estimateTruePeak(dirtyPeak);
  assert.ok(Number.isFinite(tp) && tp >= Math.fround(0.7) && tp < 1.0, `estimateTruePeak stays finite (got ${tp})`);

  // applyStereoWidth sanitizes non-finite samples so peak cap never collapses to 0.
  const dirtyWide = applyStereoWidth([Float32Array.of(NaN, 0.8, 0.4), Float32Array.of(Infinity, 0.2, 0.4)], 1.4);
  assert.ok(dirtyWide[0].every((v) => Number.isFinite(v)) && dirtyWide[1].every((v) => Number.isFinite(v)));
  assert.ok(dirtyWide[0][1] > 0.5, 'valid stereo samples preserved alongside non-finite input');

  // resamplePitch sanitizes non-finite input so one bad sample never spreads NaN across 129 taps.
  const dirtyTone = Float32Array.from({ length: 4000 }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 440 * i) / 44100));
  dirtyTone[2000] = NaN;
  dirtyTone[2001] = Infinity;
  const resampledDirty = resamplePitch([dirtyTone], 5);
  assert.ok(resampledDirty[0].every((v) => Number.isFinite(v)), 'resamplePitch emits zero non-finite samples');

  // addNoise loop returns Float32Array matching (1 - t) * latent + t * noise.
  const an = addNoise(Float32Array.of(1.0, -2.0), Float32Array.of(0.0, 2.0), 0.25);
  assert.ok(an instanceof Float32Array);
  assert.ok(Math.abs(an[0] - 0.75) < 1e-6 && Math.abs(an[1] + 1.0) < 1e-6);

  // computeWavePeaks skips NaN/Infinity samples cleanly (both long and short paths).
  const dirtyPeaksLong = computeWavePeaks([Float32Array.from({ length: 2000 }, (_, i) => (i === 5 ? NaN : i === 6 ? Infinity : 0.4))], 100);
  assert.ok(dirtyPeaksLong.every((v) => Number.isFinite(v) && v <= 0.41));
  const dirtyPeaksShort = computeWavePeaks([Float32Array.of(NaN, -0.6, Infinity)], 12);
  assert.ok(dirtyPeaksShort.every((v) => Number.isFinite(v) && v <= 0.61));

  // runtime.js: AbortError is non-retryable; loadWithRetry honors AbortSignal; releaseSessions tolerates failures.
  assert.equal(isRetryableDownloadError(new DOMException('Aborted', 'AbortError')), false);
  const ac = new AbortController();
  let abortedTries = 0;
  await assert.rejects(() => loadWithRetry(async () => {
    abortedTries += 1;
    ac.abort(new Error('cancelled'));
    throw new Error('HTTP 503');
  }, { signal: ac.signal, delays: [500, 1500] }), /cancelled|HTTP 503/);
  assert.equal(abortedTries, 1, 'loadWithRetry stops retrying on AbortSignal');

  const ac2 = new AbortController();
  let seenSignal = null;
  await assert.rejects(() => streamOrderedParts({
    parts: 4,
    concurrency: 2,
    signal: ac2.signal,
    fetchPart: async (idx, sig) => {
      seenSignal = sig;
      if (idx === 0) ac2.abort(new Error('stop stream'));
      return idx;
    },
    writePart: async () => {},
  }), /stop stream/);
  assert.ok(seenSignal?.aborted, 'streamOrderedParts passes abortable signal to fetchPart');

  // External abort also unblocks a stalled writePart immediately.
  const ac3 = new AbortController();
  const stalledWrite = streamOrderedParts({
    parts: 2,
    concurrency: 1,
    signal: ac3.signal,
    fetchPart: async (idx) => idx,
    writePart: () => new Promise(() => {}),
  });
  setTimeout(() => ac3.abort(new Error('write cancelled')), 5);
  await assert.rejects(() => stalledWrite, /write cancelled/);

  // postprocessWithLoop sanitizes NaN/±Infinity and extreme HPF-overflowing finite inputs (never zeros whole clip).
  const dirtyRaw = new Float32Array(2 * 4000);
  for (let i = 0; i < 4000; i++) {
    const s = 0.5 * Math.sin((2 * Math.PI * 440 * i) / 44100);
    dirtyRaw[i] = s;
    dirtyRaw[4000 + i] = s;
  }
  dirtyRaw[100] = NaN;
  dirtyRaw[200] = Infinity;
  dirtyRaw[300] = -Infinity;
  const dirtyOut = postprocessWithLoop(dirtyRaw, 3500, 'stereo', 44100);
  assert.ok(dirtyOut.channels[0].every((v) => Number.isFinite(v)));
  assert.ok(dirtyOut.channels[0].some((v) => Math.abs(v) > 0.3), 'dirty raw still preserves healthy audio');

  const overflowRaw = new Float32Array(2 * 2000);
  overflowRaw[10] = 1e38;
  overflowRaw[11] = -1e38;
  overflowRaw[500] = 0.5;
  overflowRaw[2000 + 500] = 0.5;
  const overflowOut = postprocessWithLoop(overflowRaw, 2000, 'stereo', 44100);
  assert.ok(overflowOut.channels[0].every((v) => Number.isFinite(v)), 'extreme finite HPF overflow emits only finite samples (huge peak still scales gain near 0)');

  // capOverlapPeak (via makeSeamlessLoop extraTail) & findLeadingSilenceEnd non-finite guards.
  const dirtyHead = [new Float32Array(1000).fill(0.5), new Float32Array(1000).fill(0.5)];
  const dirtyTail = [new Float32Array(1000).fill(0.5), new Float32Array(1000).fill(0.5)];
  dirtyTail[0][10] = NaN;
  dirtyTail[1][12] = Infinity;
  const dirtyLoop = makeSeamlessLoop(dirtyHead, 44100, { extraTail: dirtyTail, xfadeMs: 10 });
  assert.ok(dirtyLoop[0].every((v) => Number.isFinite(v)) && dirtyLoop[1].every((v) => Number.isFinite(v)));
  const dirtyLead = [new Float32Array(10000)];
  dirtyLead[0][50] = Infinity;
  dirtyLead[0][51] = NaN;
  for (let i = 6000; i < 10000; i++) dirtyLead[0][i] = 0.8 * Math.sin((2 * Math.PI * 440 * i) / 44100);
  const dirtyCut = findLeadingSilenceEnd(dirtyLead, 44100);
  assert.ok(dirtyCut > 5000 && dirtyCut < 6000, `findLeadingSilenceEnd ignores non-finite spikes (cut=${dirtyCut})`);

  // resamplePitch interior fast-path matches circular/general path across exact boundary transitions.
  const boundarySrc = [Float32Array.from({ length: 400 }, (_, i) => Math.sin(i * 0.13) * 0.6)];
  const resUp = resamplePitch(boundarySrc, 7, { loop: false });
  const resLoop = resamplePitch(boundarySrc, 7, { loop: true });
  assert.ok(Math.abs(resUp[0][120] - resLoop[0][120]) < 1e-6, 'interior fast path matches loop path strictly inside bounds');
  for (const idx of [40, 80, 180, 220]) {
    assert.ok(Number.isFinite(resUp[0][idx]) && Number.isFinite(resLoop[0][idx]));
  }

  // SamplePlayer: cancelAndHoldAtTime branch and dispose() during pending visibility resume.
  let holdCalls = 0;
  let createCalls = 0;
  let resolveVisResume;
  const visListeners = new Map();
  const visDoc = {
    visibilityState: 'visible',
    addEventListener(type, fn) { visListeners.set(type, fn); },
    removeEventListener(type, fn) { if (visListeners.get(type) === fn) visListeners.delete(type); },
  };
  let lateCtxChanges = 0;
  const holdPlayer = new SamplePlayer(() => { lateCtxChanges += 1; }, {
    document: visDoc,
    createContext: () => {
      createCalls += 1;
      return {
        state: 'running',
        currentTime: 0.5,
        destination: {},
        addEventListener() {},
        removeEventListener() {},
        close() { return Promise.resolve(); },
        resume() { return new Promise((resolve) => { resolveVisResume = resolve; }); },
        createGain() {
          return {
            gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {}, cancelAndHoldAtTime() { holdCalls += 1; }, setTargetAtTime() {} },
            connect() {}, disconnect() {},
          };
        },
        createBufferSource() {
          return { buffer: null, loop: false, loopEnd: 0, playbackRate: { value: 1 }, connect() {}, start() {}, stop() {}, disconnect() {}, onended: null };
        },
      };
    },
  });
  holdPlayer.setBuffer(0, { duration: 4.0 });
  holdPlayer.play(0, 0);
  holdPlayer.pause();
  assert.equal(holdCalls, 1, 'pause uses cancelAndHoldAtTime when available');
  holdPlayer.ctx.state = 'suspended';
  holdPlayer.playing = true;
  const visTask = visListeners.get('visibilitychange')();
  const changesAtDispose = lateCtxChanges;
  holdPlayer.dispose();
  resolveVisResume?.();
  await visTask;
  assert.equal(createCalls, 1, 'dispose during pending resume never recreates AudioContext');
  assert.equal(lateCtxChanges, changesAtDispose, 'dispose during pending resume emits no stale onChange');
  holdPlayer.play(0, 0);
  assert.equal(createCalls, 1, 'play after dispose is a safe no-op');

  const released = [];
  await releaseSessions(
    { release: async () => { released.push('cond'); } },
    { release: async () => { throw new Error('already freed'); } },
    null,
    { release: async () => { released.push('dec'); } },
  );
  assert.deepEqual(released, ['cond', 'dec']);

  // SamplePlayer: setBuffers clears stale loopBuffers, zero-duration play no-op, lookahead setPitch,
  // fallback fade clamp during 8 ms fade-in (Firefox/no cancelAndHoldAtTime), and full dispose/close.
  let closed = 0;
  let fallbackSetVal = null;
  let fallbackSetCount = 0;
  let spChanges = 0;
  const spCtx = {
    state: 'running',
    currentTime: 1.0,
    destination: {},
    addEventListener() {},
    removeEventListener() {},
    close() { closed += 1; return Promise.resolve(); },
    async resume() {},
    createGain() {
      return {
        gain: {
          value: 1,
          setValueAtTime(v) { fallbackSetVal = v; fallbackSetCount += 1; },
          linearRampToValueAtTime() {},
          cancelScheduledValues() {},
          setTargetAtTime() {},
        },
        connect() {},
        disconnect() {},
      };
    },
    createBufferSource() {
      return {
        buffer: null,
        loop: false,
        loopEnd: 0,
        playbackRate: { value: 1, setValueAtTime(v) { this.value = v; } },
        connect() {},
        start() {},
        stop() {},
        disconnect() {},
        onended: null,
      };
    },
  };
  const sp = new SamplePlayer(() => { spChanges += 1; }, {
    createContext: () => spCtx,
    document: { addEventListener() {}, removeEventListener() {} },
  });
  sp.setBuffer(0, { duration: 4.0 }, { duration: 4.0, isLoop: true });
  assert.ok(sp.loopBuffers[0]?.isLoop);
  sp.setBuffers([{ duration: 0 }]);
  assert.equal(sp.loopBuffers.length, 0, 'setBuffers clears stale loopBuffers');
  sp.play(0, 0);
  assert.equal(sp.playing, false, 'zero-duration play is a safe no-op');

  sp.setBuffers([{ duration: 4.0 }]);
  const cBefore = spChanges;
  sp.setPitch(0);
  assert.equal(spChanges, cBefore, 'unchanged setPitch skips redundant onChange');

  sp.play(0, 0.5);
  const startLookahead = sp.startedAt;
  spCtx.currentTime = startLookahead - 0.01;
  sp.setPitch(3);
  assert.equal(sp.startedAt, startLookahead, 'setPitch preserves pending lookahead startedAt');

  // Stop mid-fade-in (4 ms into 8 ms ramp) -> fallback must hold ~0.5, NOT base gain.value 1.
  spCtx.currentTime = startLookahead + 0.004;
  const setsBeforePause = fallbackSetCount;
  sp.pause();
  assert.ok(fallbackSetCount > setsBeforePause, 'pause calls fallback setValueAtTime when cancelAndHoldAtTime is absent');
  assert.ok(Math.abs(fallbackSetVal - 0.5) < 0.05, `fallback fade-in hold estimates ~0.5 (got ${fallbackSetVal})`);
  assert.ok(sp._pendingTimers.size > 0);
  sp.dispose();
  assert.equal(sp._pendingTimers.size, 0, 'dispose cancels pending node disconnect timers');
  assert.equal(closed, 1, 'dispose closes AudioContext');
  assert.equal(sp.ctx, null);

  // encodeSampleBytes rejects empty audio and writes valid tagged WAV/FLAC bytes on pitched export.
  assert.throws(() => encodeSampleBytes([], 44100, 'wav_24'), /empty/i);
  assert.throws(() => encodeSampleBytes([new Float32Array(0)], 44100, 'flac_16'), /empty/i);
  const expTone = [Float32Array.from({ length: 4410 }, (_, i) => 0.4 * Math.sin((2 * Math.PI * 220 * i) / 44100))];
  const expWav = encodeSampleBytes(expTone, 44100, 'wav_24', { loop: true, bpm: 120, key: 'G minor', note: 'G2', semitones: -2, seed: 7, title: 'Acid' });
  assert.equal(Buffer.from(expWav.subarray(0, 4)).toString('ascii'), 'RIFF');
  const expWavStr = Buffer.from(expWav).toString('utf8');
  assert.ok(expWavStr.includes('F minor') && expWavStr.includes('F2'), 'pitched WAV metadata transposes key and note');
  const expFlac = encodeSampleBytes(expTone, 44100, 'flac_16', { loop: true, bpm: 120, key: 'G minor', note: 'G2', semitones: 2, seed: 9, title: 'Lead' });
  assert.equal(Buffer.from(expFlac.subarray(0, 4)).toString('ascii'), 'fLaC');
  assert.ok(Buffer.from(expFlac).toString('utf8').includes('INITIALKEY=A minor'), 'pitched FLAC metadata transposes key');

  // Round 2 fuzzing regressions: decodePieces termination & bounds, pingpongSchedule, loop/postprocess NaN/sr guards,
  // resamplePitch mismatched empty channel & maxPeak, cleanInfoText/appendWavChunks, composePrompt(null), computeWavePeaks(NaN),
  // SamplePlayer play() start-throw cleanup & disposed seek guard.
  assert.deepEqual(decodePieces(0, 64), []);
  assert.deepEqual(decodePieces(-5, 64), []);
  assert.deepEqual(decodePieces(NaN, 64), []);
  for (const size of [0, -1, 1, 10, 20, 21, 32, 64, NaN]) {
    const pieces = decodePieces(100, size);
    assert.ok(pieces.length >= 1, `decodePieces(100, ${size}) returns at least 1 piece`);
    let cursor = 0;
    for (const p of pieces) {
      assert.equal(p.start, cursor);
      assert.ok(p.end > p.start && p.end <= 100);
      assert.ok(p.first >= 0 && p.first + p.length <= 100);
      assert.ok(p.start >= p.first && p.end <= p.first + p.length);
      cursor = p.end;
    }
    assert.equal(cursor, 100, `decodePieces(100, ${size}) covers full range`);
  }
  assert.equal(pingpongSchedule(0).length, 0);
  assert.equal(pingpongSchedule(-2).length, 0);
  assert.equal(pingpongSchedule(NaN).length, 0);

  const nanLoopIn = [new Float32Array(1000).fill(0.5)];
  nanLoopIn[0][0] = NaN;
  nanLoopIn[0][999] = NaN;
  const nanLoopOut = makeSeamlessLoop(nanLoopIn, 44100, { xfadeMs: NaN });
  assert.ok(nanLoopOut[0].every(Number.isFinite), 'makeSeamlessLoop tolerates NaN endpoints and xfadeMs');

  const tailNanIn = [new Float32Array(100).fill(0.4)];
  const tailNan = [new Float32Array(10).fill(0.6)];
  tailNan[0][2] = NaN;
  const tailNanOut = makeSeamlessLoop(tailNanIn, 44100, { extraTail: tailNan, xfadeMs: 0 });
  assert.ok(tailNanOut[0].every(Number.isFinite), 'makeSeamlessLoop sanitizes NaN in extraTail');
  const zeroXfadeIn = [new Float32Array(100).fill(0.5)];
  zeroXfadeIn[0][99] = 0;
  const zeroXfadeOut = makeSeamlessLoop(zeroXfadeIn, 44100, { xfadeMs: 0 });
  assert.equal(zeroXfadeOut[0][96], 0.5, 'xfadeMs: 0 keeps minimal 2-sample bridge');

  const rawLoopNaN = new Float32Array(2 * 5000);
  for (let i = 0; i < 5000; i++) {
    const s = 0.3 * Math.sin((2 * Math.PI * 220 * i) / 44100);
    rawLoopNaN[i] = s;
    rawLoopNaN[5000 + i] = s;
  }
  const ppLoopNaN = postprocessWithLoop(rawLoopNaN, 4000, 'stereo', 0, NaN);
  assert.ok(ppLoopNaN.channels[0].some((x) => Math.abs(x) > 0.1), 'postprocessWithLoop/Core guards sr=0');
  assert.ok(ppLoopNaN.loopPatch && ppLoopNaN.loopPatch.wrapHead[0].length > 0, 'postprocessWithLoop guards xfadeMs=NaN');
  assert.ok(findLeadingSilenceEnd([new Float32Array(2000).fill(0.5)], 0) === 0);

  const mismatchRp = resamplePitch([new Float32Array(1000).fill(0.2), new Float32Array(0)], 5, { loop: true, maxPeak: NaN });
  assert.ok(mismatchRp[0].every(Number.isFinite) && mismatchRp[1].every((v) => v === 0), 'resamplePitch guards empty ch1 in loop mode');
  const mismatchShortRp = resamplePitch([new Float32Array(1000).fill(0.2), Float32Array.from({ length: 10 }, (_, i) => Math.sin(i))], 5, { loop: true });
  assert.equal(mismatchShortRp[1].length, mismatchShortRp[0].length);
  assert.ok(mismatchShortRp[1].every(Number.isFinite), 'resamplePitch handles mismatched non-empty ch1 in loop mode');
  const maxPeakZero = resamplePitch([new Float32Array(200).fill(0.5)], 5, { maxPeak: 0 });
  assert.ok(Math.max(...maxPeakZero[0].map(Math.abs)) > 0.1, 'resamplePitch guards maxPeak=0');

  assert.equal(cleanInfoText('a'.repeat(400), NaN).length, 255);
  assert.equal(cleanInfoText('hello world', 0), '');
  assert.equal(cleanInfoText('hello world', -4), '');
  const notBytes = { byteLength: 44 };
  assert.equal(appendWavChunks(notBytes, [new Uint8Array(8)]), notBytes);
  assert.equal(composePrompt({ prompt: null }).text, '');
  assert.equal(computeWavePeaks([new Float32Array(100)], NaN).length, 1200);
  const peakMismatch = computeWavePeaks([new Float32Array(2000), new Float32Array(50).fill(0.5)], 100);
  assert.equal(peakMismatch[0], 0.5, 'shorter secondary channel aligns at timeline start');
  assert.equal(peakMismatch[99], 0, 'shorter secondary channel does not stretch past its length');
  const peakShort = computeWavePeaks([new Float32Array(20), new Float32Array(5).fill(0.4)], 100);
  assert.equal(peakShort[0], Math.fround(0.4));
  assert.equal(peakShort[99], 0);

  let startThrowDisconnects = 0;
  let throwChanges = 0;
  const throwPlayer = new SamplePlayer(() => { throwChanges += 1; }, {
    createContext: () => ({
      state: 'running',
      currentTime: 0,
      destination: {},
      addEventListener() {},
      removeEventListener() {},
      close() {},
      async resume() {},
      createGain() {
        return {
          gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {}, setTargetAtTime() {} },
          connect() {},
          disconnect() { startThrowDisconnects += 1; },
        };
      },
      createBufferSource() {
        return {
          buffer: null,
          loop: false,
          loopEnd: 0,
          playbackRate: { value: 1 },
          connect() {},
          start() { throw new Error('start failed'); },
          stop() {},
          disconnect() { startThrowDisconnects += 1; },
          onended: null,
        };
      },
    }),
    document: { addEventListener() {}, removeEventListener() {} },
  });
  throwPlayer.setBuffer(0, { duration: 2.0 });
  throwPlayer.play(0, 0);
  assert.equal(throwPlayer.playing, false, 'play recovers cleanly when source.start throws');
  assert.equal(startThrowDisconnects, 2, 'play disconnects source and gain when source.start throws');
  throwPlayer.dispose();
  const afterDisposeChanges = throwChanges;
  throwPlayer.seek(0, 1.0);
  assert.equal(throwChanges, afterDisposeChanges, 'seek is a no-op after dispose');
}

// 28. Wave 1 audit regressions: safeSr fades, 1-sample loop guards, pushTake(limit=0/NaN),
// contenteditable shortcut guard, tokenize.withTags NaN maxLength, streamOrderedParts NaN concurrency,
// wav-meta bounds clamping, and SamplePlayer paused clamp / loop-end wrap / toggle skip / closed context.
{
  // postprocessCore & trimLeadingSilence use safeSr for edge fades when sr <= 0 or NaN.
  const rawFade = new Float32Array(2 * 4000);
  for (let i = 0; i < 4000; i++) {
    const v = 0.5 * Math.sin((2 * Math.PI * 220 * i) / 44100);
    rawFade[i] = v;
    rawFade[4000 + i] = v;
  }
  const fadedZeroSr = postprocessAudio(rawFade, 4000, 'stereo', 0);
  assert.ok(Math.abs(fadedZeroSr[0][3999]) < 1e-3, 'postprocessAudio still applies fade-out when sr=0');
  const fadedNaNSr = postprocessWithLoop(rawFade, 3500, 'stereo', NaN);
  assert.ok(fadedNaNSr.loopPatch && fadedNaNSr.loopPatch.unFadedEnd[0].length > 0, 'postprocessWithLoop builds unFadedEnd when sr=NaN');
  const trimIn = [new Float32Array(3000)];
  for (let i = 1000; i < 3000; i++) trimIn[0][i] = 0.6;
  const trimOut = trimLeadingSilence(trimIn, 0, { preRollMs: 0, searchZeroMs: 0 });
  assert.ok(trimOut[0].length < trimIn[0].length && Math.abs(trimOut[0][0]) < 0.05, 'trimLeadingSilence fades onset even when sr=0');

  // 1-sample audio in makeSeamlessLoop and postprocessWithLoop does not OOB or emit NaN.
  const oneLoop = makeSeamlessLoop([new Float32Array([NaN])], 44100, { extraTail: [new Float32Array([0.5, 0.5])] });
  assert.equal(oneLoop[0].length, 1);
  assert.equal(oneLoop[0][0], 0, '1-sample makeSeamlessLoop sanitizes NaN without OOB');
  const onePp = postprocessWithLoop(new Float32Array([0.5, 0.5, 0.5, 0.5, 0.5, 0.5]), 1, 'stereo', 44100);
  assert.equal(onePp.channels[0].length, 1);
  assert.equal(onePp.loopPatch, null, '1-sample postprocessWithLoop skips loopPatch');
  const fracPp = postprocessAudio(rawFade, 100.9, 'stereo', 44100);
  assert.equal(fracPp[0].length, 100, 'fractional targetFrames floored safely');

  // pushTake with limit=0 or NaN returns [] instead of slice(-0) returning entire history.
  const sampleTake = [{ seed: 1 }, null, null, null];
  assert.deepEqual(pushTake([sampleTake], sampleTake, 0), [], 'pushTake limit=0 empties history');
  assert.deepEqual(pushTake([sampleTake], sampleTake, NaN), [], 'pushTake limit=NaN empties history');
  assert.deepEqual(pushTake([sampleTake], [null, null, null, null], 0), [], 'pushTake empty samples with limit=0 returns []');

  // resolveShortcutAction ignores [contenteditable] variants other than exact "true".
  const cePlain = { closest: (sel) => sel.includes('contenteditable') ? {} : null };
  assert.equal(resolveShortcutAction({ code: 'Space', target: cePlain }, { samples: sampleTake }), null);

  // tokenize.withTags normalizes NaN/0 maxLength instead of dropping entire baseText.
  const tokJson2 = JSON.parse(gunzipSync(await readFile(new URL('../../product/samplay/model/v2/tokenizer.json.gz', import.meta.url))).toString('utf8'));
  const tok2 = createTokenizer(tokJson2);
  const wtNaN = tok2.withTags('warm analog pad', '120 BPM', NaN);
  const wtDefault = tok2.withTags('warm analog pad', '120 BPM', 64);
  assert.equal(wtNaN.truncated, false, 'withTags NaN maxLength uses default cap');
  assert.deepEqual(wtNaN.inputIds, wtDefault.inputIds, 'withTags NaN maxLength matches default 64');
  const wtZero = tok2.withTags('warm analog pad', '120 BPM', 0);
  assert.deepEqual(wtZero.inputIds, wtDefault.inputIds, 'withTags 0 maxLength matches default 64');

  // streamOrderedParts does not deadlock on NaN concurrency/maxBuffered.
  const streamed = [];
  await streamOrderedParts({
    parts: 3,
    concurrency: NaN,
    maxBuffered: NaN,
    fetchPart: async (i) => i,
    writePart: async (chunk) => { streamed.push(chunk); },
  });
  assert.deepEqual(streamed, [0, 1, 2], 'streamOrderedParts finishes with NaN concurrency');

  // wav-meta clamps extreme sr / Infinity frames / Infinity bars safely.
  const smplInf = buildSmplChunk({ sr: 1e-6, frames: Infinity, loop: true, midiNote: 60 });
  const smplDv = new DataView(smplInf.buffer);
  assert.equal(smplDv.getUint32(16, true), 0xffffffff, 'buildSmplChunk clamps dwSamplePeriod to uint32 max');
  assert.equal(smplDv.getUint32(36, true), 0, 'buildSmplChunk ignores Infinity frames for loop');
  const acidInf = buildAcidChunk({ bpm: 120, bars: Infinity, seconds: Infinity, loop: true });
  assert.equal(new DataView(acidInf.buffer).getUint32(20, true), 1, 'buildAcidChunk guards Infinity beats');

  // SamplePlayer: paused setBuffer clamps position, toggle pause skips prepareBuffer,
  // loop play wraps end position to 0, and closed AudioContext stops stuck playback.
  let stateChangeFn = null;
  let prepareCalls = 0;
  let startedOffset = -1;
  let mockChanges = 0;
  const mockCtx = {
    state: 'running',
    currentTime: 0,
    destination: {},
    addEventListener(type, fn) { if (type === 'statechange') stateChangeFn = fn; },
    removeEventListener() {},
    close() {},
    async resume() {},
    createGain() { return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {}, setTargetAtTime() {} }, connect() {}, disconnect() {} }; },
    createBufferSource() {
      return {
        buffer: null, loop: false, loopEnd: 0, playbackRate: { value: 1 },
        connect() {}, start(_when, offset) { startedOffset = offset; }, stop() {}, disconnect() {}, onended: null,
      };
    },
  };
  const w1Player = new SamplePlayer(() => { mockChanges += 1; }, {
    createContext: () => mockCtx,
    document: { addEventListener() {}, removeEventListener() {} },
    prepareBuffer: () => { prepareCalls += 1; },
  });
  w1Player.setBuffer(0, { duration: 4.0 });
  w1Player.seek(0, 3.0);
  w1Player.setBuffer(0, { duration: 1.5 });
  assert.equal(w1Player.position, 1.5, 'paused setBuffer clamps position to shortened duration');
  w1Player.setLoop(true);
  w1Player.play(0, 1.5);
  assert.equal(startedOffset, 0, 'loop play wraps offset==duration to 0');
  const prepBeforePause = prepareCalls;
  w1Player.toggle(0);
  assert.equal(w1Player.playing, false);
  assert.equal(prepareCalls, prepBeforePause, 'toggle pause does not wastefully call prepareBuffer');
  w1Player.play(0, 0);
  assert.equal(w1Player.playing, true);
  mockCtx.state = 'closed';
  const chBeforeClose = mockChanges;
  stateChangeFn?.();
  assert.equal(w1Player.playing, false, 'AudioContext close stops playing state');
  assert.ok(mockChanges > chBeforeClose, 'AudioContext close notifies listener');
  w1Player.dispose();
}

// 29. Wave 2 perf regressions: single-pass postprocessWithLoop bit-exact parity + DC seam continuity,
// resamplePitch 25-tap interior/boundary safety across tiny lengths & negative semitones, tight export buffers.
{
  const sr2 = 44100;
  const f2 = 22050;
  const tail2 = 2048;
  const raw2 = new Float32Array(2 * (f2 + tail2));
  for (let i = 0; i < f2 + tail2; i++) {
    const l = 0.4 * Math.sin((2 * Math.PI * 220 * i) / sr2) + 0.12;
    const r = 0.35 * Math.sin((2 * Math.PI * 330 * i) / sr2 + 0.3) - 0.08;
    raw2[i] = l;
    raw2[f2 + tail2 + i] = r;
  }
  for (const mode of ['stereo', 'mono']) {
    const pw = postprocessWithLoop(raw2, f2, mode, sr2);
    const pa = postprocessAudio(raw2, f2, mode, sr2);
    assert.equal(pw.channels.length, pa.length);
    for (let c = 0; c < pa.length; c++) {
      assert.deepEqual(pw.channels[c], pa[c], `single-pass postprocessWithLoop (${mode}) matches postprocessAudio bit-for-bit`);
    }
    assert.ok(pw.loopPatch, `postprocessWithLoop (${mode}) returns loopPatch`);
    const patched = applyLoopPatch(pw.channels, pw.loopPatch);
    assert.equal(patched[0].length, f2);
    assert.ok(patched.every((ch) => ch.every(Number.isFinite)));
  }

  // DC-biased tail maintains seamless continuity across the frame boundary (no DC-mean step).
  const dcRaw = new Float32Array(2 * (f2 + tail2));
  for (let i = 0; i < f2 + tail2; i++) {
    const v = 0.25 * Math.sin((2 * Math.PI * 440 * i) / sr2) + 0.3;
    dcRaw[i] = v;
    dcRaw[f2 + tail2 + i] = v;
  }
  const dcLoop = postprocessWithLoop(dcRaw, f2, 'stereo', sr2, 20);
  const endPrev = dcLoop.loopPatch.unFadedEnd[0][dcLoop.loopPatch.unFadedEnd[0].length - 2];
  const endVal = dcLoop.loopPatch.unFadedEnd[0][dcLoop.loopPatch.unFadedEnd[0].length - 1];
  const wrapVal = dcLoop.loopPatch.wrapHead[0][0];
  const prevDelta = endVal - endPrev;
  const wrapDelta = wrapVal - endVal;
  assert.ok(Math.abs(wrapDelta - prevDelta) < 0.005, `single-pass DC loop wrap has continuous slope (prevDelta=${prevDelta}, wrapDelta=${wrapDelta})`);

  // Non-finite samples inside loop tail are sanitized cleanly without corrupting main channels.
  const nanTailRaw = raw2.slice();
  nanTailRaw[f2 + 5] = NaN;
  nanTailRaw[f2 + tail2 + f2 + 12] = Infinity;
  const nanTailOut = postprocessWithLoop(nanTailRaw, f2, 'stereo', sr2);
  assert.ok(nanTailOut.channels.every((ch) => ch.every(Number.isFinite)));
  assert.ok(nanTailOut.loopPatch.wrapHead.every((ch) => ch.every(Number.isFinite)));

  // Out-of-phase stereo mono fold-down matches postprocessAudio bit-for-bit.
  const oopRaw = new Float32Array(2 * (4410 + 1024));
  for (let i = 0; i < 4410 + 1024; i++) {
    const v = 0.4 * Math.sin((2 * Math.PI * 220 * i) / sr2);
    oopRaw[i] = v;
    oopRaw[4410 + 1024 + i] = -v;
  }
  const oopPw = postprocessWithLoop(oopRaw, 4410, 'mono', sr2);
  const oopPa = postprocessAudio(oopRaw, 4410, 'mono', sr2);
  assert.deepEqual(oopPw.channels[0], oopPa[0], 'out-of-phase mono matches postprocessAudio bit-for-bit');
  assert.ok(Math.max(...oopPw.loopPatch.wrapHead[0].map(Math.abs)) > 0.1, 'out-of-phase tail preserves chosen channel');

  // resamplePitch 25-tap kernel and boundary split across tiny lengths & all negative/positive edge shifts.
  for (const len of [1, 2, 12, 24, 25, 26, 54, 55, 56, 200]) {
    const sig = Float32Array.from({ length: len }, (_, i) => 0.4 * Math.sin((2 * Math.PI * 5 * i) / Math.max(1, len)));
    for (const st of [-12, -5, -1, 1, 5, 12]) {
      for (const loop of [false, true]) {
        const res = resamplePitch([sig], st, { loop });
        assert.ok(res[0].length >= 1 && res[0].every(Number.isFinite), `resamplePitch len=${len} st=${st} loop=${loop}`);
      }
    }
  }

  // encodeSampleBytes outputs tight ArrayBuffers ready for zero-copy transfer.
  const tightIn = [Float32Array.from({ length: 4410 }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 220 * i) / sr2))];
  for (const fmt of ['wav_16', 'wav_24', 'wav_32', 'flac_16']) {
    const out = encodeSampleBytes(tightIn, sr2, fmt, { loop: true, bpm: 120, key: 'G minor', note: 'G2', seed: 1, title: 'T' });
    assert.equal(out.byteOffset, 0, `${fmt} byteOffset === 0`);
    assert.equal(out.byteLength, out.buffer.byteLength, `${fmt} tight buffer`);
  }
}

// 30. Wave 3 memory leak & crash regressions: SamplePlayer node/buffer/timer cleanup over 50 cycles,
// Wave canvas cap & remove teardown, malformed export/metadata/latent/stereo inputs,
// streamOrderedParts chunk release, and createDitSession preloaded graph release.
{
  // 50 play/onended/stop/throw cycles with strict node/buffer/timer tracking.
  let liveGains = 0;
  let liveSources = 0;
  let nonNullBuffers = 0;
  let throwNextSource = false;
  const createdSources = [];
  const leakCtx = {
    state: 'running',
    currentTime: 0,
    destination: {},
    addEventListener() {},
    removeEventListener() {},
    close() {},
    async resume() {},
    createGain() {
      liveGains += 1;
      let disconnected = false;
      return {
        gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {}, setTargetAtTime() {} },
        connect() {},
        disconnect() { if (!disconnected) { disconnected = true; liveGains -= 1; } },
      };
    },
    createBufferSource() {
      if (throwNextSource) {
        throwNextSource = false;
        throw new Error('source creation failed');
      }
      liveSources += 1;
      let disconnected = false;
      let _buf = null;
      const src = {
        get buffer() { return _buf; },
        set buffer(v) {
          if (_buf && !v) nonNullBuffers -= 1;
          else if (!_buf && v) nonNullBuffers += 1;
          _buf = v;
        },
        loop: false,
        loopEnd: 0,
        playbackRate: { value: 1 },
        connect() {},
        start() {},
        stop() {},
        disconnect() { if (!disconnected) { disconnected = true; liveSources -= 1; } },
        onended: null,
      };
      createdSources.push(src);
      return src;
    },
  };
  const docListeners = new Map();
  const fakeDoc = {
    visibilityState: 'visible',
    addEventListener(type, fn) { docListeners.set(type, fn); },
    removeEventListener(type) { docListeners.delete(type); },
  };
  const lp = new SamplePlayer(() => {}, { createContext: () => leakCtx, document: fakeDoc });
  lp.setBuffer(0, { duration: 2.0 });
  for (let i = 0; i < 50; i++) {
    lp.play(0, 0);
    if (i % 2 === 0) {
      lp.pause();
      // Simulate natural onended finishing before the 70 ms timer fires.
      createdSources[createdSources.length - 1].onended?.();
    } else {
      createdSources[createdSources.length - 1].onended?.();
    }
  }
  assert.equal(lp._pendingTimers.size, 0, 'onended cancels pending disconnect timers');
  assert.equal(lp._pendingNodes.size, 0, 'onended releases pending nodes immediately');
  assert.equal(liveGains, 0, 'zero leaked GainNodes after 50 cycles');
  assert.equal(liveSources, 0, 'zero leaked AudioBufferSourceNodes after 50 cycles');
  assert.equal(nonNullBuffers, 0, 'every AudioBufferSourceNode.buffer nulled on disconnect');

  // If createBufferSource throws after createGain connected, fade GainNode is still disconnected.
  throwNextSource = true;
  lp.play(0, 0);
  assert.equal(lp.playing, false);
  assert.equal(liveGains, 0, 'fade GainNode disconnected when createBufferSource throws');

  // _handleVisibility handles closed AudioContext cleanly.
  lp.play(0, 0);
  leakCtx.state = 'closed';
  await lp._handleVisibility();
  assert.equal(lp.playing, false, 'visibility handler stops stuck playback on closed AudioContext');

  // dispose releases buffers, listeners, timers, and nodes.
  lp.dispose();
  assert.equal(lp.buffers.length, 0, 'dispose clears buffers array');
  assert.equal(lp.loopBuffers.length, 0, 'dispose clears loopBuffers array');
  assert.equal(docListeners.size, 0, 'dispose removes visibilitychange listener');
  assert.equal(liveGains, 0);
  assert.equal(liveSources, 0);
  assert.equal(nonNullBuffers, 0);

  // Wave tolerates missing ResizeObserver, caps huge canvas dimensions, and releases backing store on remove().
  const savedRO = globalThis.ResizeObserver;
  const savedDpr = globalThis.devicePixelRatio;
  try {
    globalThis.ResizeObserver = undefined;
    globalThis.devicePixelRatio = 3;
    const fakeCanvas = {
      clientWidth: 10000,
      clientHeight: 5000,
      width: 0,
      height: 0,
      getContext() { return { clearRect() {}, fillRect() {}, fillStyle: '' }; },
    };
    const w = new Wave(fakeCanvas, '#000');
    w.setBuffer({ numberOfChannels: 1, getChannelData: () => new Float32Array(128).fill(0.2) });
    assert.ok(fakeCanvas.width <= 4096 && fakeCanvas.height <= 1024, `Wave caps canvas size (${fakeCanvas.width}x${fakeCanvas.height})`);
    w.remove();
    assert.equal(fakeCanvas.width, 0, 'Wave.remove zeroes canvas width');
    assert.equal(fakeCanvas.height, 0, 'Wave.remove zeroes canvas height');
    assert.equal(w.peaks, null, 'Wave.remove releases peaks array');
  } finally {
    globalThis.ResizeObserver = savedRO;
    globalThis.devicePixelRatio = savedDpr;
  }

  // encodeSampleBytes rejects malformed inputs cleanly.
  const ch100 = new Float32Array(100);
  assert.throws(() => encodeSampleBytes('bad', 44100, 'wav_24'), /empty/i);
  assert.throws(() => encodeSampleBytes([ch100], 0, 'wav_24'), /sample rate/i);
  assert.throws(() => encodeSampleBytes([ch100], NaN, 'wav_24'), /sample rate/i);
  assert.throws(() => encodeSampleBytes([ch100], 44100, null), /format/i);
  assert.throws(() => encodeSampleBytes([ch100, new Float32Array(50)], 44100, 'wav_24'), /mismatched/i);
  assert.throws(() => encodeSampleBytes([ch100, null], 44100, 'wav_24'), /mismatched/i);

  // insertFlacVorbisComment ignores malformed/giant STREAMINFO headers without crashing or allocating.
  const badFlacLen = new Uint8Array([0x66, 0x4c, 0x61, 0x43, 0x80, 0xff, 0xff, 0xff, 0x00]);
  assert.equal(insertFlacVorbisComment(badFlacLen, { title: 'Test' }), badFlacLen);
  const truncFlac = new Uint8Array([0x66, 0x4c, 0x61, 0x43, 0x80, 0x00, 0x00, 0x22, 0x00]);
  assert.equal(insertFlacVorbisComment(truncFlac, { title: 'Test' }), truncFlac);

  // sliceLatent and applyStereoWidth malformed-input crash guards.
  assert.equal(sliceLatent(new Float32Array(64), 0).length, 0);
  assert.equal(sliceLatent(new Float32Array(64), -5).length, 0);
  assert.equal(sliceLatent(new Float32Array(64), NaN).length, 0);
  const nullPair = [null, null];
  assert.equal(applyStereoWidth(nullPair, 1.5), nullPair);

  // createDitSession drops initialGraph before fallback attempt.
  let seenAttempts = 0;
  const fakeOrt = {
    InferenceSession: {
      async create() {
        seenAttempts += 1;
        if (seenAttempts === 1) throw new Error('fp16 unsupported');
        return { id: 'fp32-ok' };
      },
    },
  };
  const preloadedGraph = new Uint8Array([1, 2, 3]);
  const ditRes = await createDitSession(fakeOrt, {
    wide: false,
    initialGraph: preloadedGraph,
    loadGraph: async () => new Uint8Array([4, 5, 6]),
    ditData: new Uint8Array(1),
    webgpuEp: [],
    extra: null,
    files: { dit: { path: 'a' }, ditWide: { path: 'b' } },
  });
  assert.equal(ditRes.wide, true);
  assert.equal(seenAttempts, 2);
}

// 31. Wave 4 consistency: shared audio-tools integration (bindAudioRecovery/unlockAudioContext/disposeAudioNode),
// #error-dismiss markup, and deduplicated style.css.
{
  const stateListeners = new Set();
  let unlockSrcCreated = 0;
  let unlockSrcDisconnected = 0;
  const rCtx = {
    state: 'suspended',
    currentTime: 0,
    destination: {},
    addEventListener(type, fn) { if (type === 'statechange') stateListeners.add(fn); },
    removeEventListener(type, fn) { if (type === 'statechange') stateListeners.delete(fn); },
    async resume() { rCtx.state = 'running'; },
    close() {},
    createBuffer(ch, len, sr) { return { ch, len, sr }; },
    createGain() {
      return {
        gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {}, setTargetAtTime() {} },
        connect() {},
        disconnect() {},
      };
    },
    createBufferSource() {
      const idx = unlockSrcCreated++;
      return {
        buffer: null,
        loop: false,
        loopEnd: 0,
        playbackRate: { value: 1 },
        connect() {},
        start() {},
        stop() {},
        disconnect() { if (idx === 0) unlockSrcDisconnected += 1; },
        onended: null,
      };
    },
  };
  const rp = new SamplePlayer(() => {}, {
    createContext: () => rCtx,
    document: { addEventListener() {}, removeEventListener() {} },
  });
  rp.setBuffer(0, { duration: 2.0 });
  rp.play(0, 0);
  assert.equal(stateListeners.size, 1, 'bindAudioRecovery attaches single statechange listener');
  assert.ok(unlockSrcCreated >= 2, 'play unlocks suspended AudioContext before main buffer source');
  rp.dispose();
  assert.equal(stateListeners.size, 0, 'dispose removes bindAudioRecovery statechange listener');
  assert.equal(unlockSrcDisconnected, 0, 'unlock source awaits onended disconnect cleanly');

  const html = await readFile(new URL('../../product/samplay/index.html', import.meta.url), 'utf8');
  assert.match(html, /id="error-text"/, 'index.html exposes #error-text');
  assert.match(html, /id="error-dismiss"/, 'index.html exposes #error-dismiss');
  const css = await readFile(new URL('../../product/samplay/style.css', import.meta.url), 'utf8');
  for (const dup of ['.shortcuts-dialog', '.shortcuts-head', '.shortcuts-list', '.save-zip', 'button.shortcuts-btn']) {
    assert.ok(!css.includes(dup), `style.css must not duplicate shared rule ${dup}`);
  }
}

// 32. Wave 5 enharmonics, invalid-BPM metadata consistency, condCacheKey collision hardening,
// and fuzz boundary stress matrix (8k-192k SR, 0/1/odd lengths, NaN/Inf/subnormals/extreme amplitudes).
{
  // Enharmonic note names with exact octave wrap.
  assert.equal(noteToMidi('Cb4'), 59);
  assert.equal(noteToMidi('C♭4'), 59);
  assert.equal(noteToMidi('Fb4'), 64);
  assert.equal(noteToMidi('E#4'), 65);
  assert.equal(noteToMidi('E♯4'), 65);
  assert.equal(noteToMidi('B#3'), 60);
  assert.equal(noteToMidi('Cb-1'), null);
  assert.equal(noteToMidi('B#9'), null);
  assert.equal(shiftKeyName('Cb major', 1), 'C major');
  assert.equal(shiftKeyName('B# minor', -1), 'B minor');
  assert.equal(shiftKeyName('E# major', 1), 'F# major');
  assert.equal(shiftKeyName('Fb minor', -1), 'Eb minor');

  // Invalid BPM (outside 40..240) is omitted consistently from WAV acid, WAV ICMT, and FLAC BPM tags even at 0 st.
  const bpmTone = [Float32Array.from({ length: 4410 }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 220 * i) / 44100))];
  for (const badBpm of [0, -120, 30, 300, NaN, Infinity]) {
    const w = encodeSampleBytes(bpmTone, 44100, 'wav_24', { bpm: badBpm, semitones: 0, key: 'G minor', seed: 3, title: 'Test' });
    const f = encodeSampleBytes(bpmTone, 44100, 'flac_16', { bpm: badBpm, semitones: 0, key: 'G minor', seed: 3, title: 'Test' });
    const ws = Buffer.from(w).toString('utf8');
    const fs = Buffer.from(f).toString('utf8');
    assert.ok(!ws.includes('acid'), `WAV omits acid chunk for invalid bpm=${badBpm}`);
    assert.ok(!ws.includes('BPM'), `WAV comment omits invalid bpm=${badBpm}`);
    assert.ok(!fs.includes('BPM='), `FLAC omits BPM Vorbis comment for invalid bpm=${badBpm}`);
    assert.ok(!fs.includes(' BPM'), `FLAC comment omits invalid bpm=${badBpm}`);
  }

  // condCacheKey is collision-free across literal delimiters and non-finite seconds.
  assert.notEqual(
    condCacheKey({ baseText: 'pad || 120 BPM', tagsText: 'G minor', seconds: 4 }),
    condCacheKey({ baseText: 'pad', tagsText: '120 BPM || G minor', seconds: 4 }),
  );
  assert.notEqual(
    condCacheKey({ promptText: 'pad||120 BPM', seconds: 4 }),
    condCacheKey({ baseText: 'pad', tagsText: '120 BPM', seconds: 4 }),
  );
  assert.equal(
    condCacheKey({ promptText: 'pad', seconds: NaN }),
    condCacheKey({ promptText: 'pad', seconds: 0 }),
  );

  // Boundary/fuzz matrix: extreme SR (8k..192k), tiny/odd lengths, NaN/Inf/subnormals/huge values.
  const fuzzSrs = [8000, 16000, 24000, 44100, 48000, 96000, 192000];
  const fuzzLens = [0, 1, 2, 3, 17, 127, 4097];
  const fuzzVals = [0, 1e-40, -1e-40, NaN, Infinity, -Infinity, 10, -10, 1e6, 1e38];
  for (const sr of fuzzSrs) {
    for (const len of fuzzLens) {
      const ext = len + (len > 4 ? 17 : 0);
      const raw = new Float32Array(2 * ext);
      for (let i = 0; i < ext; i++) {
        raw[i] = i % 11 === 0 ? fuzzVals[i % fuzzVals.length] : 0.4 * Math.sin((2 * Math.PI * 440 * i) / sr);
        raw[ext + i] = i % 13 === 0 ? fuzzVals[(i + 2) % fuzzVals.length] : 0.35 * Math.cos((2 * Math.PI * 330 * i) / sr);
      }
      for (const mode of ['stereo', 'mono']) {
        const pw = postprocessWithLoop(raw, len, mode, sr);
        assert.ok(pw.channels.every((ch) => ch.every(Number.isFinite)));
        if (len > 0) {
          const pa = postprocessAudio(raw, len, mode, sr);
          for (let c = 0; c < pa.length; c++) {
            assert.deepEqual(pw.channels[c], pa[c], `fuzz parity sr=${sr} len=${len} mode=${mode}`);
          }
          assert.ok(applyLoopPatch(pw.channels, pw.loopPatch).every((ch) => ch.every(Number.isFinite)));
          assert.ok(applyStereoWidth(pw.channels, 1.5).every((ch) => ch.every(Number.isFinite)));
          assert.ok(trimLeadingSilence(pw.channels, sr).every((ch) => ch.every(Number.isFinite)));
          assert.ok(computeWavePeaks(pw.channels, 64).every(Number.isFinite));
          assert.ok(resamplePitch(pw.channels, -12, { loop: true }).every((ch) => ch.every(Number.isFinite)));
        }
      }
    }
  }
}

// 33. Wave 6 peer cross-audit regressions: SamplePlayer closed-context recreation,
// applyStereoWidth Float32 overflow safety, estimateTruePeak extreme Float64 safety,
// and Wave post-remove canvas release + null guards.
{
  // get context() recreates a fresh AudioContext after the previous one closed.
  let ctxCount = 0;
  const ctxs = [];
  const recPlayer = new SamplePlayer(() => {}, {
    createContext: () => {
      const c = {
        id: ++ctxCount,
        state: 'running',
        currentTime: 0,
        destination: {},
        addEventListener() {},
        removeEventListener() {},
        close() { c.state = 'closed'; },
        async resume() {},
        createGain() {
          return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {}, setTargetAtTime() {} }, connect() {}, disconnect() {} };
        },
        createBufferSource() {
          return { buffer: null, loop: false, loopEnd: 0, playbackRate: { value: 1 }, connect() {}, start() {}, stop() {}, disconnect() {}, onended: null };
        },
      };
      ctxs.push(c);
      return c;
    },
    document: { addEventListener() {}, removeEventListener() {} },
  });
  recPlayer.setBuffer(0, { duration: 2.0 });
  recPlayer.play(0, 0);
  assert.equal(ctxs.length, 1);
  ctxs[0].state = 'closed';
  recPlayer.play(0, 0);
  assert.equal(ctxs.length, 2, 'get context() recreates AudioContext when previous context is closed');
  assert.equal(recPlayer.playing, true, 'playback recovers on recreated AudioContext');
  recPlayer.dispose();

  // applyStereoWidth with huge opposite-phase Float32 inputs must not overflow to Infinity -> NaN.
  const hugeW = applyStereoWidth([new Float32Array([3e38, 1e38]), new Float32Array([-3e38, 1e38])], 1.5);
  assert.ok(hugeW.every((ch) => ch.every(Number.isFinite)), 'applyStereoWidth avoids Float32 overflow -> NaN');

  // estimateTruePeak handles extreme Float64Array values (> 1e306) without overflowing to Infinity.
  const hugeF64 = new Float64Array([0, 1e307, -1e307, 0, 1e307]);
  const hugeTp = estimateTruePeak(hugeF64);
  assert.ok(Number.isFinite(hugeTp) && hugeTp >= 1e307, `estimateTruePeak extreme Float64 stays finite (${hugeTp})`);

  // Wave.remove() nulls canvas reference and clear()/draw() are safe no-ops afterwards.
  const savedRO2 = globalThis.ResizeObserver;
  try {
    globalThis.ResizeObserver = undefined;
    const wCanvas = { clientWidth: 100, clientHeight: 40, width: 100, height: 40, getContext: () => ({ clearRect() {}, fillRect() {} }) };
    const ww = new Wave(wCanvas, '#000');
    ww.remove();
    assert.equal(ww.canvas, null, 'Wave.remove() nulls canvas reference');
    assert.doesNotThrow(() => ww.clear(), 'Wave.clear() safe after remove()');
    assert.doesNotThrow(() => ww.draw(), 'Wave.draw() safe after remove()');
  } finally {
    globalThis.ResizeObserver = savedRO2;
  }
}

// 34. Wave 7 binary container, parser, codec, ReDoS & history mutation fuzzing.
{
  const fuzzRng = createRng(0x5a3b1234);
  const fTone = [Float32Array.from({ length: 256 }, (_, i) => 0.3 * Math.sin(i * 0.1))];
  const baseWav = encodeSampleBytes(fTone, 44100, 'wav_24', null);
  const baseFlac = encodeSampleBytes(fTone, 44100, 'flac_16', null);

  // appendWavChunks ignores non-Uint8Array array-like chunks safely.
  const onlyFakeChunk = appendWavChunks(baseWav, [{ byteLength: 10 }, null, new Uint8Array(0)]);
  assert.equal(onlyFakeChunk, baseWav, 'appendWavChunks ignores non-Uint8Array chunks');

  // Strict format allowlist rejects unknown formats including flac_99 and prototype keys.
  for (const badFmt of ['wav_8', 'wav_0', 'wav_NaN', 'flac_99', 'mp3_320', '__proto__', 'constructor', '']) {
    assert.throws(() => encodeSampleBytes(fTone, 44100, badFmt), /format/i, `rejects invalid format ${badFmt}`);
  }

  // pushTake / popTake handle non-array/null history gracefully.
  assert.equal(pushTake(null, [{ seed: 1 }], 2).length, 1);
  assert.deepEqual(popTake(null), { take: null, history: [] });

  // 250 deterministic seeded bit-flip / truncation / RF64 / misaligned-view mutations on WAV & FLAC.
  for (let i = 0; i < 250; i++) {
    const mode = i % 4;
    let wBuf = baseWav.slice();
    let fBuf = baseFlac.slice();
    if (mode === 0) {
      wBuf = wBuf.subarray(0, Math.floor(fuzzRng() * wBuf.length));
      fBuf = fBuf.subarray(0, Math.floor(fuzzRng() * fBuf.length));
    } else if (mode === 1) {
      const flips = 1 + Math.floor(fuzzRng() * 6);
      for (let f = 0; f < flips; f++) {
        wBuf[Math.floor(fuzzRng() * wBuf.length)] ^= Math.floor(fuzzRng() * 256);
        fBuf[Math.floor(fuzzRng() * fBuf.length)] ^= Math.floor(fuzzRng() * 256);
      }
    } else if (mode === 2) {
      wBuf[0] = 0x52; wBuf[1] = 0x46; wBuf[2] = 0x36; wBuf[3] = 0x34; // RF64
      fBuf[5] = 0xff; fBuf[6] = 0xff; fBuf[7] = 0xff; // huge STREAMINFO
    } else {
      const wp = new Uint8Array(wBuf.length + 7);
      wp.set(wBuf, 3);
      wBuf = wp.subarray(3, 3 + wBuf.length);
      const fp = new Uint8Array(fBuf.length + 5);
      fp.set(fBuf, 5);
      fBuf = fp.subarray(5, 5 + fBuf.length);
    }
    const wOut = appendWavChunks(wBuf, [
      new Uint8Array([0x4a, 0x55, 0x4e, 0x4b, 1, 0, 0, 0, 0xaa]), // odd chunk
      buildSmplChunk({ sr: 44100, frames: 256, loop: true, midiNote: 60 }),
      buildListInfoChunk({ title: '\uD800lone\uDFFF\x00' + 'č'.repeat(90), comment: 'seed' }),
    ]);
    if (wOut !== wBuf) {
      assert.equal(new DataView(wOut.buffer, wOut.byteOffset, wOut.byteLength).getUint32(4, true), wOut.byteLength - 8);
      assert.equal(wOut.byteLength & 1, 0, 'appended WAV remains even-byte aligned');
    }
    const fOut = insertFlacVorbisComment(fBuf, { title: '\uD800bad\uDFFF' + '🎸'.repeat(70), bpm: 120, key: 'G minor' });
    if (fOut !== fBuf) {
      assert.equal(fOut[4] & 0x80, 0, 'STREAMINFO last-block flag cleared');
      assert.equal(fOut[42] & 0x7f, 4, 'inserted block is VORBIS_COMMENT');
    }
  }

  // cleanInfoText lone surrogate UTF-8 cap remains strictly <= maxBytes.
  assert.ok(new TextEncoder().encode(cleanInfoText('\uD800'.repeat(150), 255)).byteLength <= 255);

  // Prompt & tokenizer adversarial/Unicode/ReDoS safety (must finish fast with valid output).
  const tokJson7 = JSON.parse(gunzipSync(await readFile(new URL('../../product/samplay/model/v2/tokenizer.json.gz', import.meta.url))).toString('utf8'));
  const tok7 = createTokenizer(tokJson7);
  const evil = [' '.repeat(10000), 'a,'.repeat(5000), 'in '.repeat(2500) + 'fm', 'f1 '.repeat(2500) + 'race car', '\uD800\uDFFF'.repeat(2000)];
  for (const s of evil) {
    const t0 = performance.now();
    composePrompt({ prompt: s, bpm: 120, key: 'F minor', note: 'F1', seconds: 4 });
    toggleModifier(s, 'warm analog saturation');
    assert.ok(performance.now() - t0 < 250, 'prompt regexes stay linear (no ReDoS)');
    const r = tok7.withTags(s.slice(0, 2000), '120 BPM, G minor', 64);
    assert.equal(r.inputIds.length, 64);
    assert.equal(r.attentionMask.length, 64);
  }
}

// 35. Wave 8 perf regressions: octave-up/down resamplePitch fast paths (+12/-12 st) and
// postprocessCore memcpy + post-sum finite check + in-place mono sum reuse.
{
  // Exact -12 st interior even samples copy input directly; tiny lengths & loop modes stay finite.
  const m12In = Float32Array.from({ length: 200 }, (_, i) => 0.4 * Math.sin((2 * Math.PI * 7 * i) / 200));
  const m12Out = resamplePitch([m12In], -12, { loop: false })[0];
  assert.equal(m12Out.length, 400);
  for (let idx = 14; idx < 185; idx++) {
    assert.equal(m12Out[idx * 2], m12In[idx], `-12 st even sample[${idx * 2}] exact copy`);
  }
  for (const len of [1, 2, 12, 13, 24, 25, 26, 27, 28, 54, 55, 56, 200]) {
    const s = Float32Array.from({ length: len }, (_, i) => 0.35 * Math.sin((2 * Math.PI * 3 * i) / Math.max(1, len)));
    for (const st of [-12, 12]) {
      for (const loop of [false, true]) {
        const res = resamplePitch([s], st, { loop })[0];
        assert.ok(res.length >= 1 && res.every(Number.isFinite), `octave fast path len=${len} st=${st} loop=${loop}`);
      }
    }
  }

  // +12 st symmetric phase=0 output preserves symmetry on symmetric pulse.
  const symIn = new Float32Array(256);
  symIn[128] = 0.5;
  const p12Out = resamplePitch([symIn], 12, { loop: false })[0];
  assert.ok(Math.abs(p12Out[63] - p12Out[65]) < 1e-6, '+12 st symmetric impulse response');

  // postprocessWithLoop mono in-place sum + post-sum finiteness check matches postprocessAudio bit-for-bit.
  const dirtyMonoLen = 4410 + 1024;
  const dirtyMono = new Float32Array(2 * dirtyMonoLen);
  for (let i = 0; i < dirtyMonoLen; i++) {
    dirtyMono[i] = i === 100 ? NaN : i === 200 ? Infinity : 0.3 * Math.sin((2 * Math.PI * 220 * i) / 44100);
    dirtyMono[dirtyMonoLen + i] = i === 300 ? -Infinity : 0.25 * Math.sin((2 * Math.PI * 220 * i) / 44100);
  }
  dirtyMono[4410 + 5] = NaN;
  const pwM = postprocessWithLoop(dirtyMono, 4410, 'mono', 44100);
  const paM = postprocessAudio(dirtyMono, 4410, 'mono', 44100);
  assert.deepEqual(pwM.channels[0], paM[0], 'in-place mono sum matches postprocessAudio bit-for-bit');
  assert.ok(pwM.channels[0].every(Number.isFinite));
  assert.ok(pwM.loopPatch.wrapHead[0].every(Number.isFinite));
}

// 36. Wave 10 async-race & re-entrancy regressions: SamplePlayer visibility resume race,
// rapid cancel+restart job queue ordering, and app.js worker/exporter identity guards.
{
  // If user switches to a different sample while _handleVisibility awaits resume(),
  // the stale non-running resume must NOT pause the newly started playback.
  const resolvers = [];
  const raceCtx = {
    state: 'suspended',
    currentTime: 0,
    destination: {},
    addEventListener() {},
    removeEventListener() {},
    close() {},
    resume() {
      return new Promise((resolve) => { resolvers.push(resolve); });
    },
    createGain() {
      return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {}, setTargetAtTime() {} }, connect() {}, disconnect() {} };
    },
    createBufferSource() {
      return { buffer: null, loop: false, loopEnd: 0, playbackRate: { value: 1 }, connect() {}, start() {}, stop() {}, disconnect() {}, onended: null };
    },
  };
  const racePlayer = new SamplePlayer(() => {}, {
    createContext: () => raceCtx,
    document: { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} },
  });
  racePlayer.setBuffers([{ duration: 2.0 }, { duration: 2.0 }]);
  racePlayer.play(0, 0);
  const visPromise = racePlayer._handleVisibility();
  // User starts sample 1 before the pending resume finishes.
  racePlayer.play(1, 0);
  // Resolve only the stale visibility resume (leave play(1)'s pending resume untouched).
  resolvers[1]?.();
  resolvers[0]?.();
  await visPromise;
  assert.equal(racePlayer.activeIndex, 1, 'stale visibility resume does not overwrite activeIndex');
  assert.equal(racePlayer.playing, true, 'stale visibility resume does not pause newly started sample');
  racePlayer.dispose();

  // Rapid jobQueue cancel+restart executes strictly serialized without stale error bleed.
  const q = createJobQueue();
  const order = [];
  const p1 = q.enqueue(async () => { order.push('start1'); throw new Error('job1 cancelled'); });
  const p2 = q.enqueue(async () => { order.push('start2'); return 'ok2'; });
  await assert.rejects(() => p1, /job1 cancelled/);
  assert.equal(await p2, 'ok2');
  assert.deepEqual(order, ['start1', 'start2']);
  assert.equal(isStaleJobError({ loading: false, id: 1 }, 2), true);
  assert.equal(isStaleJobError({ loading: false, id: 2 }, 2), false);

  // Confirm app.js guards stale worker/exporter callbacks and preparing/ready state transitions.
  const appSrc = await readFile(new URL('../../product/samplay/app.js', import.meta.url), 'utf8');
  assert.match(appSrc, /if \(worker !== nextWorker\) return;/, 'worker handlers guard against stale worker');
  assert.match(appSrc, /if \(exporter !== w\) return;/, 'exporter handlers guard against stale worker');
  assert.match(appSrc, /if \(state\.model !== 'downloading' && state\.model !== 'preparing'\) return;/, 'preparing/ready ignore failed state');
}

// 37. Wave 12 Claude audit fixes: seek B stops A, setLoop(false) wrapped timeOf order,
// unlockAudioContext returning false pauses stuck UI, plus app/worker invariants.
{
  let stopCount = 0;
  let unlockResolve;
  const w12Ctx = {
    state: 'running',
    currentTime: 0,
    destination: {},
    addEventListener() {},
    removeEventListener() {},
    close() {},
    resume() { return new Promise((r) => { unlockResolve = r; }); },
    createBuffer(ch, len, sr) { return { ch, len, sr }; },
    createGain() {
      return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {}, setTargetAtTime() {} }, connect() {}, disconnect() {} };
    },
    createBufferSource() {
      return { buffer: null, loop: false, loopEnd: 0, playbackRate: { value: 1 }, connect() {}, start() {}, stop() { stopCount += 1; }, disconnect() {}, onended: null };
    },
  };
  const w12Player = new SamplePlayer(() => {}, {
    createContext: () => w12Ctx,
    document: { addEventListener() {}, removeEventListener() {} },
  });
  w12Player.setBuffers([{ duration: 4.0 }, { duration: 4.0 }]);

  // Seeking slot B while slot A plays stops slot A instead of leaving audio desynced.
  w12Player.play(0, 0);
  assert.equal(w12Player.playing, true);
  w12Player.seek(1, 1.5);
  assert.equal(w12Player.playing, false, 'seek(B) stops currently playing A');
  assert.equal(w12Player.activeIndex, 1);
  assert.equal(w12Player.position, 1.5);
  assert.ok(stopCount >= 1);

  // Toggling loop OFF after wrapping past duration preserves wrapped playhead position.
  w12Player.setBuffer(0, { duration: 4.0 }, { duration: 4.0, isLoop: true });
  w12Player.setLoop(true);
  w12Player.play(0, 0);
  w12Ctx.currentTime = w12Player.startedAt + 5.25; // wrapped to 1.25 s on 4.0 s loop
  w12Player.setLoop(false);
  assert.ok(Math.abs(w12Player.position - 1.25) < 0.05, `loop-off preserves wrapped position (got ${w12Player.position})`);

  // When unlockAudioContext resolves false (blocked autoplay), playback stops cleanly instead of sticking.
  w12Player.pause();
  w12Ctx.state = 'suspended';
  w12Player.play(0, 0);
  assert.equal(w12Player.playing, true);
  unlockResolve?.();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(w12Player.playing, false, 'blocked unlockAudioContext stops stuck playing state');
  w12Player.dispose();

  // Verify Wave 12 app.js / worker.js fixes are present.
  const appSrc12 = await readFile(new URL('../../product/samplay/app.js', import.meta.url), 'utf8');
  assert.match(appSrc12, /Unpin a sample to generate variations\./, '3-pinned Similar/Vary exits cleanly before history push');
  assert.match(appSrc12, /restoreGenFocus\(\)/, 'restores keyboard focus after generate finishes/cancels');
  assert.match(appSrc12, /pointer: coarse\) and \(hover: none/, 'gates auto-download on mobile touch browsers');
  assert.match(appSrc12, /working\('export'\)/, 'sets crashWatch working(export) during saves');
  assert.match(appSrc12, /audioSize\('flac_16', getActiveBuffer\(sample\)\)/, 'estimates pitched FLAC size with correct audioSize arg order');
  const pitchBuf = {
    numberOfChannels: 1,
    sampleRate: 44100,
    length: 8820,
    getChannelData: () => Float32Array.from({ length: 8820 }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 220 * i) / 44100)),
  };
  const flacEst = audioSize('flac_16', pitchBuf);
  assert.ok(flacEst.bytes > 42, `audioSize('flac_16', buf) returns positive estimate (got ${flacEst.bytes})`);
  const workerSrc12 = await readFile(new URL('../../product/samplay/engine/worker.js', import.meta.url), 'utf8');
  assert.match(workerSrc12, /STALL_TIMEOUT_MS/, 'worker fetchAsset enforces no-progress stall timeout');
  assert.match(appSrc12, /sanitizeFilename\(sample\.slug, 'sample', \{ suffix: `-\$\{index \+ 1\}\.\$\{ext\}` \}\)/, 'saveZip preserves index+ext suffix during 255B UTF-8 truncation');
}

// 38. Wave 13c Claude diff-review fixes: swapTake 3-take cycle, export crash light-mode guard,
// syncWorkingStage restoration, stalled network classification, focus restoration & mobile conn gate.
{
  const mk = (seed, extra = {}) => [{ seed, ...extra }, null, null, null];
  const takeA = mk(101, { loopBuffer: { tmp: true } });
  const takeB = mk(202, { widthBuffer: { tmp: true } });
  const takeC = mk(303, { trimmedBuffer: { tmp: true } });

  // Desktop limit=2: pushing A, B while C is current must cycle C -> B -> A -> C without trapping A.
  let hist = pushTake([], takeA, 2);
  hist = pushTake(hist, takeB, 2);
  let cur = takeC;
  const seen = [];
  for (let i = 0; i < 4; i++) {
    const res = swapTake(hist, cur, 2);
    cur = res.take;
    hist = res.history;
    seen.push(cur[0].seed);
  }
  assert.deepEqual(seen, [202, 101, 303, 202], 'swapTake cycles cleanly through all 3 takes (B -> A -> C -> B)');
  assert.equal(hist[0][0].trimmedBuffer, null, 'swapTake compacts trimmedBuffer cache on takeC');
  assert.equal(hist[1][0].loopBuffer, null, 'swapTake keeps loopBuffer cache compacted on takeA');
  assert.equal(cur[0].widthBuffer, null, 'swapTake compacts widthBuffer cache on takeB');

  // Mobile limit=1: cleanly toggles between 2 takes.
  let mHist = pushTake([], takeA, 1);
  let mCur = takeB;
  const m1 = swapTake(mHist, mCur, 1);
  assert.equal(m1.take[0].seed, 101);
  const m2 = swapTake(m1.history, m1.take, 1);
  assert.equal(m2.take[0].seed, 202);

  // Edge cases: empty/null history, limit=0/NaN, empty currentSamples.
  assert.deepEqual(swapTake(null, takeC, 2), { take: null, history: [] });
  assert.deepEqual(swapTake([takeA], takeC, 0), { take: takeA, history: [] });
  assert.deepEqual(swapTake([takeA], takeC, NaN), { take: takeA, history: [] });
  const emptySwap = swapTake([takeA, takeB], [null, null, null, null], 2);
  assert.equal(emptySwap.take[0].seed, 202);
  assert.equal(emptySwap.history.length, 1);

  // Verify app.js & index.html W13c invariants.
  const appSrc13 = await readFile(new URL('../../product/samplay/app.js', import.meta.url), 'utf8');
  const htmlSrc13 = await readFile(new URL('../../product/samplay/index.html', import.meta.url), 'utf8');
  assert.match(htmlSrc13, /<h2 id="results-heading" tabindex="-1">/, 'results-heading is programmatically focusable');
  assert.match(appSrc13, /NETWORK_ERROR_RE\s*=\s*\/.*stalled.*\/i/, 'NETWORK_ERROR_RE classifies stalled downloads as network');
  assert.match(appSrc13, /const isExportCrash = \(stage\) => stage === 'export' \|\| \(typeof stage === 'string' && stage\.startsWith\('export:'\)\);/, 'recognizes legacy export and export:<ext> crash stages');
  assert.match(appSrc13, /if \(!exportCrash\)\s*\{\s*state\.light = true;\s*keepLight\(\);/, 'export crash does not lock device into light mode');
  assert.match(appSrc13, /track\('samplay_export_error', \{ file_extension: ext \}\)/, 'export crash emits schema-valid samplay_export_error');
  assert.match(appSrc13, /const gateUnknownMobile = \(isMobileTouch \|\| IOS\) && !navigator\.connection;/, 'mobile auto-download gate blocks touch/iOS devices without navigator.connection');
  assert.match(appSrc13, /focus\(\{ preventScroll: true \}\)/, 'restoreGenFocus uses preventScroll: true');
  assert.match(appSrc13, /if \(hadJob\) restoreGenFocus\(\);/, 'error path calls restoreGenFocus() after updateActions()');
  assert.match(appSrc13, /const insideWork = Boolean\(active && \$\('work'\)\.contains\(active\)\);/, 'cancel treats focus inside #work as lost');
  assert.match(appSrc13, /function syncWorkingStage\(\)/, 'export finally restores active model/job stage via syncWorkingStage()');
  assert.match(appSrc13, /function loadModel\(\{ keepError = false \} = \{\}\)/, 'loadModel accepts keepError option');
  assert.match(appSrc13, /if \(!keepError\) showError\(''\);/, 'loadModel preserves visible error when keepError is true');
  assert.match(appSrc13, /loadModel\(\{ keepError: Boolean\(crashed\) \}\)/, 'startup auto-load preserves export crash message');
  assert.doesNotMatch(appSrc13, /finally\s*\{[\s\S]{0,120}working\(null\);/, 'saveZip/saveSamples finally blocks do not blindly clear working(null)');
}

// Round 1 bug-hunt regressions: linked stereo peak limiting in loop paths, modifier punctuation/prose safety,
// `in am` / dash key parsing, and trailing comma dedupe in composePrompt + tokenize.withTags.
{
  // 1. makeSeamlessLoop (no-tail path) preserves stereo L/R balance when seam bridge hits TARGET_PEAK.
  const nLoop = 4410;
  const sL = new Float32Array(nLoop).fill(0.8);
  const sR = new Float32Array(nLoop).fill(0.4);
  sL[0] = 0.9; sR[0] = 0.45;
  sL[nLoop - 1] = -0.9; sR[nLoop - 1] = -0.45;
  const [oL, oR] = makeSeamlessLoop([sL, sR], 44100, { xfadeMs: 10 });
  for (let i = nLoop - 441; i < nLoop; i++) {
    assert.ok(Math.abs(oL[i]) <= 0.9441 && Math.abs(oR[i]) <= 0.9441, `seam bridge stays <= TARGET_PEAK at ${i}`);
    if (Math.abs(oL[i]) > 0.2) {
      assert.ok(Math.abs(oR[i] / oL[i] - 0.5) < 1e-4, `makeSeamlessLoop preserves L/R balance at ${i} (ratio=${oR[i] / oL[i]})`);
    }
  }

  // 2. postprocessWithLoop preserves stereo L/R balance in unFadedEnd and scaledTail/wrapHead.
  const srLoop = 44100;
  const framesLoop = 4410;
  const extraLoop = 2000;
  const rawEndSpike = new Float32Array(2 * (framesLoop + extraLoop));
  const rawTailSpike = new Float32Array(2 * (framesLoop + extraLoop));
  for (let i = 0; i < framesLoop + extraLoop; i++) {
    const base = 0.2 * Math.sin((2 * Math.PI * 100 * i) / srLoop);
    const endSpike = i >= framesLoop - 100 && i < framesLoop ? 0.8 : base;
    rawEndSpike[i] = endSpike;
    rawEndSpike[framesLoop + extraLoop + i] = endSpike * 0.5;
    const tailSpike = i >= framesLoop && i < framesLoop + 100 ? 0.8 : base;
    rawTailSpike[i] = tailSpike;
    rawTailSpike[framesLoop + extraLoop + i] = tailSpike * 0.5;
  }
  const ppEnd = postprocessWithLoop(rawEndSpike, framesLoop, 'stereo', srLoop);
  const endLen = ppEnd.loopPatch.unFadedEnd[0].length;
  const eL = ppEnd.loopPatch.unFadedEnd[0][endLen - 50];
  const eR = ppEnd.loopPatch.unFadedEnd[1][endLen - 50];
  assert.ok(Math.abs(eL) <= 0.9441 && Math.abs(eR) <= 0.9441, 'unFadedEnd stays <= TARGET_PEAK');
  assert.ok(Math.abs(eR / eL - 0.5) < 1e-4, `unFadedEnd preserves stereo balance (ratio=${eR / eL})`);

  const ppTail = postprocessWithLoop(rawTailSpike, framesLoop, 'stereo', srLoop);
  const wL = ppTail.loopPatch.wrapHead[0][10];
  const wR = ppTail.loopPatch.wrapHead[1][10];
  assert.ok(Math.abs(wL) <= 0.9441 && Math.abs(wR) <= 0.9441, 'wrapHead stays <= TARGET_PEAK');
  assert.ok(Math.abs(wR / wL - 0.5) < 1e-3, `wrapHead/scaledTail preserves stereo balance (ratio=${wR / wL})`);

  // 3. hasModifier / toggleModifier / stripPhrase handle punctuation, parens, inline prose, and scattered words.
  assert.equal(hasModifier('foo (bar baz)', 'bar baz'), true);
  assert.equal(toggleModifier('warm pad, wide stereo image.', 'wide stereo image'), 'warm pad.');
  assert.equal(toggleModifier('tight drum fill (dry close-miked)', 'dry close-miked'), 'tight drum fill');
  assert.equal(toggleModifier('kick drum, warm analog saturation!', 'warm analog saturation'), 'kick drum!');
  assert.equal(toggleModifier('bass with tight punchy decay.', 'tight punchy decay'), 'bass with.');
  assert.equal(toggleModifier('a dry close-miked snare', 'dry close-miked'), 'a snare');
  assert.equal(toggleModifier('pad, dry close-miked; reverb', 'dry close-miked'), 'pad; reverb');
  assert.equal(toggleModifier('warm pad — dry close-miked', 'dry close-miked'), 'warm pad');
  // Scattered modifier words in user prose must not be deleted on toggle off.
  assert.equal(toggleModifier('wide stereo reverb', 'wide stereo image'), 'wide stereo reverb');
  assert.equal(toggleModifier('close-miked dry snare', 'dry close-miked'), 'close-miked dry snare');
  assert.equal(toggleModifier('warm tape saturation with analog grit', 'warm analog saturation'), 'warm tape saturation with analog grit');
  assert.equal(toggleModifier('tight snare with punchy decay', 'tight punchy decay'), 'tight snare with punchy decay');

  // 4. hasKey guards "in am" radio/band prose, recognizes hyphen/en-dash separators, and avoids double commas.
  const amRadio = composePrompt({ prompt: 'radio ad in am band', key: 'A minor', durationMode: 'seconds', seconds: 3 });
  assert.equal(amRadio.text, 'radio ad in am band, A minor', '"in am band" must not suppress A minor');
  const amRadio2 = composePrompt({ prompt: 'kick in am radio', key: 'A minor', durationMode: 'seconds', seconds: 3 });
  assert.equal(amRadio2.text, 'kick in am radio, A minor', '"in am radio" must not suppress A minor');
  const inAmEnd = composePrompt({ prompt: 'warm pad in am', key: 'A minor', durationMode: 'seconds', seconds: 3 });
  assert.equal(inAmEnd.text, 'warm pad in am', 'end-of-phrase "in am" IS recognized as A minor');
  const inAmPunct = composePrompt({ prompt: 'warm pad in am, 120 BPM', key: 'A minor', durationMode: 'seconds', seconds: 3 });
  assert.equal(inAmPunct.text, 'warm pad in am, 120 BPM', 'punctuated "in am," IS recognized as A minor');
  const enDashKey = composePrompt({ prompt: 'pad in F–minor', key: 'F minor', durationMode: 'seconds', seconds: 3 });
  assert.equal(enDashKey.text, 'pad in F–minor', 'en-dash "F–minor" recognized in hasKey');
  const hyphenKey = composePrompt({ prompt: 'pad in F-minor', key: 'F minor', durationMode: 'seconds', seconds: 3 });
  assert.equal(hyphenKey.text, 'pad in F-minor', 'hyphen "F-minor" recognized in hasKey');
  const flatDashKey = composePrompt({ prompt: 'horn in B♭–major', key: 'Bb major', durationMode: 'seconds', seconds: 3 });
  assert.equal(flatDashKey.text, 'horn in B♭–major', 'unicode flat + en-dash major recognized in hasKey');
  const trailCommaPrompt = composePrompt({ prompt: 'warm pad,', bpm: 120, durationMode: 'seconds', seconds: 3 });
  assert.equal(trailCommaPrompt.text, 'warm pad, 120 BPM', 'trailing comma does not produce double comma');
  const trailSemiPrompt = composePrompt({ prompt: 'warm pad; ', bpm: 120, durationMode: 'seconds', seconds: 3 });
  assert.equal(trailSemiPrompt.text, 'warm pad, 120 BPM', 'trailing semicolon does not produce ";,"');

  // 5. tokenize.withTags strips trailing comma/semicolon before joining tags on the non-truncated path too.
  const tokRef = createTokenizer({
    model: {
      unk_id: 2,
      vocab: [
        ['<pad>', 0], ['</s>', 0], ['<unk>', 0],
        ['\u2581', -1], ['\u2581warm', -1], ['\u2581pad', -1], [',', -1],
        ['\u2581120', -1], ['\u2581BPM', -1],
      ],
    },
  });
  const taggedTrail = tokRef.withTags('warm pad,', '120 BPM', 64);
  const taggedClean = tokRef('warm pad, 120 BPM', 64);
  assert.deepEqual(Array.from(taggedTrail.inputIds), Array.from(taggedClean.inputIds), 'withTags strips trailing comma on short prompts');
}

// Round 2 bug-hunt regressions: SamplePlayer.setLoop(false) after wrap on same buffer,
// errorCode instance-reference parity, generate() buffer release, and widthRaf cancellation before loop/export.
{
  let now = 10;
  const mockCtx = {
    state: 'running',
    destination: {},
    get currentTime() { return now; },
    addEventListener() {},
    removeEventListener() {},
    createGain: () => ({
      gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {}, cancelAndHoldAtTime() {} },
      connect() {},
      disconnect() {},
    }),
    createBufferSource: () => ({
      buffer: null,
      loop: false,
      loopEnd: 0,
      playbackRate: { value: 1, setValueAtTime() {} },
      onended: null,
      connect() {},
      disconnect() {},
      start() {},
      stop() {},
    }),
  };
  const sameBuf = { duration: 4.0, length: 176400, sampleRate: 44100, numberOfChannels: 2 };
  const wrapPlayer = new SamplePlayer(() => {}, { createContext: () => mockCtx });
  wrapPlayer.setBuffer(0, sameBuf, sameBuf);
  wrapPlayer.setLoop(true);
  wrapPlayer.play(0, 3.9);
  now = 10.015 + 0.5; // wrapped past 4.0 -> 0.4
  assert.ok(Math.abs(wrapPlayer.timeOf(0) - 0.4) < 1e-6);
  wrapPlayer.setLoop(false);
  assert.equal(wrapPlayer.node.source.loop, false);
  assert.ok(Math.abs(wrapPlayer.timeOf(0) - 0.4) < 1e-6, `setLoop(false) after wrap resets playhead to 0.4 (got ${wrapPlayer.timeOf(0)})`);
  wrapPlayer.dispose();

  const appSrcR2 = await readFile(new URL('../../product/samplay/app.js', import.meta.url), 'utf8');
  assert.match(appSrcR2, /errorCode\s*=\s*\(message\)\s*=>\s*[\s\S]{0,160}instance reference/, 'errorCode matches instance reference to enable light mode');
  assert.match(appSrcR2, /if \(!state\.samples\[i\]\) \{\s*player\.buffers\[i\] = null;\s*player\.loopBuffers\[i\] = null;\s*\}/, 'generate() releases player buffers for cleared slots');
  assert.match(appSrcR2, /function setLoopMode\(enabled\) \{\s*if \(state\.saving\) return;\s*const hadPendingWidth = Boolean\(widthRaf\);\s*cancelWidthRaf\(\);/, 'setLoopMode cancels pending widthRaf');
  assert.match(appSrcR2, /async function saveZip\(format\) \{[\s\S]{0,260}if \(widthRaf\) \{\s*cancelWidthRaf\(\);\s*syncStereoBuffers\(\{ activeOnly: true \}\);/, 'saveZip flushes pending widthRaf before locking state.saving');
  assert.match(appSrcR2, /async function saveSamples\(format, onlyIndex\) \{[\s\S]{0,300}if \(widthRaf\) \{\s*cancelWidthRaf\(\);\s*syncStereoBuffers\(\{ activeOnly: true \}\);/, 'saveSamples flushes pending widthRaf before locking state.saving');
}

// Round 3 bug-hunt regressions: formatWavComment omits whitespace/control-only key and note fields.
{
  assert.equal(formatWavComment({ seed: 7, bpm: NaN, key: '   ', note: '\n\t\x00', semitones: -0 }), 'Seed #7');
  assert.equal(formatWavComment({ seed: 7, bpm: 120, key: '\x1f\x7f', note: 'G2', semitones: 0 }), 'Seed #7 · 120 BPM · G2');
}

// Round 4 Slice 3 bug-hunt regressions (#245): all 7 confirmed Samplay bugs.
{
  // 1. composePrompt appends target BPM when prompt mentions a DIFFERENT BPM (skips only matching BPM).
  const mismatchBpm = composePrompt({ prompt: 'boom bap break 90 BPM', bpm: 120, durationMode: 'bars', bars: 2 });
  assert.equal(mismatchBpm.text, 'boom bap break 90 BPM, 120 BPM', 'different BPM in prompt does not suppress selected BPM');
  const matchBpm = composePrompt({ prompt: 'boom bap break 120 BPM', bpm: 120, durationMode: 'bars', bars: 2 });
  assert.equal(matchBpm.text, 'boom bap break 120 BPM', 'matching BPM in prompt is not duplicated');
  const roundMatchBpm = composePrompt({ prompt: 'groove 120.4 BPM', bpm: 120, durationMode: 'seconds', seconds: 2 });
  assert.equal(roundMatchBpm.text, 'groove 120.4 BPM', 'rounded matching BPM is not duplicated');

  // 2. Deduped tone chips toggle off cleanly even after another chip is appended after them.
  for (const item of [...PRESETS, ...RANDOM_PROMPTS]) {
    for (let a = 0; a < MODIFIERS.length; a++) {
      for (let b = 0; b < MODIFIERS.length; b++) {
        if (a === b) continue;
        const afterA = toggleModifier(item.prompt, MODIFIERS[a].phrase);
        const afterB = toggleModifier(afterA, MODIFIERS[b].phrase);
        const afterOffA = toggleModifier(afterB, MODIFIERS[a].phrase);
        assert.equal(
          hasModifier(afterOffA, MODIFIERS[a].phrase),
          false,
          `${MODIFIERS[a].id} must toggle off after ${MODIFIERS[b].id} on "${item.prompt}" (got "${afterOffA}")`,
        );
      }
    }
  }

  // 3. SamplePlayer.seek() to end while playing stops at end instead of restarting from 0 when !loop.
  let nowSeek = 10;
  const seekCtx = {
    state: 'running',
    destination: {},
    get currentTime() { return nowSeek; },
    addEventListener() {},
    removeEventListener() {},
    createGain: () => ({
      gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {}, cancelAndHoldAtTime() {} },
      connect() {},
      disconnect() {},
    }),
    createBufferSource: () => ({
      buffer: null,
      loop: false,
      loopEnd: 0,
      playbackRate: { value: 1, setValueAtTime() {} },
      onended: null,
      connect() {},
      disconnect() {},
      start() {},
      stop() {},
    }),
  };
  const seekPlayer = new SamplePlayer(() => {}, { createContext: () => seekCtx });
  seekPlayer.setBuffer(0, { duration: 4.0, length: 176400, sampleRate: 44100, numberOfChannels: 2 });
  seekPlayer.play(0, 0.5);
  assert.equal(seekPlayer.playing, true);
  seekPlayer.seek(0, 4.0);
  assert.equal(seekPlayer.playing, false, 'seek to end stops playback when !loop');
  assert.equal(seekPlayer.position, 4.0, 'seek to end keeps playhead at end');
  seekPlayer.play(0, 0.5);
  seekPlayer.setLoop(true);
  seekPlayer.seek(0, 4.0);
  assert.equal(seekPlayer.playing, true, 'seek to end wraps and continues when loop=true');
  assert.equal(seekPlayer.position, 0, 'loop seek to duration wraps to 0');
  seekPlayer.dispose();

  // 4. app.js invariants: NETWORK_ERROR_RE includes Load failed, pointermove mouse-buttons guard,
  //    locked-seed dedupe against pinned samples, and sequential diffusion progress/ETA via calcDoneUnits.
  const appSrcR4 = await readFile(new URL('../../product/samplay/app.js', import.meta.url), 'utf8');
  assert.match(appSrcR4, /NETWORK_ERROR_RE\s*=\s*\/.*Load failed.*\/i/, 'NETWORK_ERROR_RE classifies Safari Load failed as network');
  assert.match(appSrcR4, /bindWaveformScrub\(paper,/, 'waveform delegates drag/orphan-mouse-release guard to shared bindWaveformScrub');
  assert.match(appSrcR4, /const usedSeeds = new Set\([\s\S]{0,320}\.map\(\(s\) => s\.seed\)/, 'generate() excludes kept/pinned seeds');
  assert.match(appSrcR4, /function calcDoneUnits\(job\)/, 'showWork uses unified calcDoneUnits for batched and sequential diffusion');
  assert.match(appSrcR4, /state\.job\.steadyUnits = calcDoneUnits\(state\.job\);/, 'ETA anchors steadyUnits from calcDoneUnits');
}

// Round 4b stress regressions: hyphenated "F1-car" and "in cm" unit collision guards.
{
  const f1Hyphen = composePrompt({ prompt: 'F1-car engine revving', note: 'F1', durationMode: 'seconds', seconds: 3 });
  assert.equal(f1Hyphen.text, 'F1-car engine revving, note F1', '"F1-car" must not suppress note F1');
  const f1DashNote = composePrompt({ prompt: 'bass hit note F1-car', note: 'F1', durationMode: 'seconds', seconds: 3 });
  assert.equal(f1DashNote.text, 'bass hit note F1-car', 'explicit "note F1" still recognized before automotive word');
  const inCmUnit = composePrompt({ prompt: 'measured in cm wood block', key: 'C minor', durationMode: 'seconds', seconds: 3 });
  assert.equal(inCmUnit.text, 'measured in cm wood block, C minor', '"in cm wood block" must not suppress C minor');
  const inCmEnd = composePrompt({ prompt: 'warm pad in cm', key: 'C minor', durationMode: 'seconds', seconds: 3 });
  assert.equal(inCmEnd.text, 'warm pad in cm', 'end-of-phrase "in cm" IS recognized as C minor');
  const inCmPunct = composePrompt({ prompt: 'pad in cm, soft attack', key: 'C minor', durationMode: 'seconds', seconds: 3 });
  assert.equal(inCmPunct.text, 'pad in cm, soft attack', 'punctuated "in cm," IS recognized as C minor');
  const hyphenBpm = composePrompt({ prompt: 'drum fill 120-bpm', durationMode: 'bars', bars: 1, bpm: 120 });
  assert.equal(hyphenBpm.text, 'drum fill 120-bpm', 'hyphenated "120-bpm" is not duplicated');
}

// Round 4c IME (keyCode === 229) and shortcuts-dialog modifier guards.
{
  assert.equal(resolveShortcutAction({ key: '?', keyCode: 229 }, {}), null, 'IME keyCode 229 ignored by resolveShortcutAction');
  assert.equal(resolveShortcutAction({ code: 'Space', key: ' ', keyCode: 229 }, { samples: [{}], activeIndex: 0 }), null);
  assert.equal(resolveWaveformKey({ key: 'Enter', keyCode: 229 }, 0, 4), null, 'IME keyCode 229 ignored by resolveWaveformKey');
  assert.equal(resolveWaveformKey({ key: 'ArrowRight', keyCode: 229 }, 0, 4), null);
  const appSrcR4c = await readFile(new URL('../../product/samplay/app.js', import.meta.url), 'utf8');
  assert.match(appSrcR4c, /event\.key === 'Enter' && !event\.shiftKey && !isComposingKey\(event\)/, '#prompt Enter guards IME via isComposingKey');
  assert.match(appSrcR4c, /if \(!isComposingKey\(event\) && !hasShortcutModifier\(event\)/, 'shortcuts dialog close guards IME and modifier keys');
}

// Round 4c Slice 2 (#278): all 8 verified Samplay bugs.
{
  // 1. toggleModifier removes the rightmost appended deduped suffix, preserving user prose words.
  for (const [base, modIdx, expected] of [
    ['ambient pad, close-miked', 0, 'ambient pad, close-miked'],
    ['ambient pad, stereo', 1, 'ambient pad, stereo'],
    ['ambient pad, saturation', 2, 'ambient pad, saturation'],
    ['ambient pad, decay', 3, 'ambient pad, decay'],
  ]) {
    const on = toggleModifier(base, MODIFIERS[modIdx].phrase);
    const off = toggleModifier(on, MODIFIERS[modIdx].phrase);
    assert.equal(off, expected, `${MODIFIERS[modIdx].id} round-trip preserves user word in "${base}"`);
    const withAnother = toggleModifier(on, MODIFIERS[(modIdx + 1) % 4].phrase);
    const offAfter = toggleModifier(withAnother, MODIFIERS[modIdx].phrase);
    assert.equal(hasModifier(offAfter, MODIFIERS[modIdx].phrase), false);
    assert.ok(offAfter.startsWith(expected), `${MODIFIERS[modIdx].id} off after another chip preserves user word (got "${offAfter}")`);
  }

  // 2. resolveShortcutAction allows Esc/1-4/L/? on focused buttons while still blocking Space.
  const btnTarget = { closest: (sel) => (sel.split(',').some((s) => s.trim() === 'button') ? {} : null) };
  const sArr = [{ id: 'a' }, { id: 'b' }];
  assert.equal(resolveShortcutAction({ code: 'Space', target: btnTarget }, { samples: sArr, activeIndex: 0 }), null, 'Space on button stays native');
  assert.deepEqual(resolveShortcutAction({ key: 'Escape', target: btnTarget }, { samples: sArr, playing: true }), { type: 'pause' }, 'Esc pauses when Play button focused');
  assert.deepEqual(resolveShortcutAction({ key: '2', target: btnTarget }, { samples: sArr }), { type: 'toggle', index: 1 }, '1-4 work when button focused');
  assert.deepEqual(resolveShortcutAction({ key: 'l', target: btnTarget }, { samples: sArr, loopDisabled: false }), { type: 'loop' }, 'L works when button focused');
  assert.deepEqual(resolveShortcutAction({ key: '?', target: btnTarget }, { samples: sArr }), { type: 'help' }, '? works when button focused');

  // 3. SamplePlayer._handleVisibility resets startedAt when resuming from interrupted before statechange.
  let visNow = 10;
  let onVis = null;
  const visDoc = {
    visibilityState: 'visible',
    addEventListener(type, fn) { if (type === 'visibilitychange') onVis = fn; },
    removeEventListener() {},
  };
  const visCtx = {
    state: 'running',
    destination: {},
    get currentTime() { return visNow; },
    addEventListener() {},
    removeEventListener() {},
    resume() { visCtx.state = 'running'; return Promise.resolve(); },
    createGain: () => ({
      gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {}, cancelAndHoldAtTime() {} },
      connect() {},
      disconnect() {},
    }),
    createBufferSource: () => ({
      buffer: null,
      loop: false,
      loopEnd: 0,
      playbackRate: { value: 1, setValueAtTime() {} },
      onended: null,
      connect() {},
      disconnect() {},
      start() {},
      stop() {},
    }),
  };
  const visPlayer = new SamplePlayer(() => {}, { createContext: () => visCtx, document: visDoc });
  visPlayer.setBuffer(0, { duration: 4.0, length: 176400, sampleRate: 44100, numberOfChannels: 2 });
  visPlayer.play(0, 0);
  visNow = 11.015;
  visPlayer._interrupted = true;
  visPlayer.position = 1.0;
  visCtx.state = 'suspended';
  visNow = 20.0; // clock jumped while interrupted
  await visPlayer._handleVisibility();
  assert.equal(visPlayer._interrupted, false);
  assert.equal(visPlayer.startedAt, 20.0, 'visibility resume resets startedAt when clearing _interrupted');
  assert.ok(Math.abs(visPlayer.timeOf(0) - 1.0) < 1e-6, `playhead stays at 1.0 instead of jumping (got ${visPlayer.timeOf(0)})`);
  visPlayer.dispose();

  // 4. app.js & index.html invariants for #278 items 1, 5, 6, 7, 8.
  const appSrcS2 = await readFile(new URL('../../product/samplay/app.js', import.meta.url), 'utf8');
  const htmlSrcS2 = await readFile(new URL('../../product/samplay/index.html', import.meta.url), 'utf8');
  assert.match(appSrcS2, /if \(labelEl\.textContent !== nextLabel\) labelEl\.textContent = nextLabel;/, 'generate-label writes only when changed (Safari blur/click fix)');
  assert.match(appSrcS2, /bpm: bpmEl\.validity\?\.badInput \? NaN : bpmEl\.value\.trim\(\)/, 'badInput BPM surfaces validation error instead of defaulting to Auto');
  assert.match(htmlSrcS2, /<input id="pitch"[^>]*autocomplete="off"/, '#pitch disables Firefox bfcache/reload restore');
  assert.match(htmlSrcS2, /<input id="width"[^>]*autocomplete="off"/, '#width disables Firefox bfcache/reload restore');
  const restoreMatches = appSrcS2.match(/const restoreFocus = (?:\/\*\* @type \{any\} \*\/ \()?document\.activeElement\)?;/g) || [];
  assert.equal(restoreMatches.length, 2, 'saveZip and saveSamples capture restoreFocus before disabling download button');
  assert.match(appSrcS2, /if \(!event\.repeat\) shortcuts\.close\(\);/, 'shortcuts dialog close ignores held key repeat');
  assert.match(appSrcS2, /event\.preventDefault\(\);\s*if \(event\.repeat\) return;\s*if \(action\.type === 'toggle'\)/, 'global shortcuts preventDefault and ignore key repeat');
  assert.match(appSrcS2, /else if \(!event\.repeat\) player\.toggle\(i\);/, 'waveform Enter ignores key repeat');
}

// Round 5a sister-bug regressions: Firefox input stream classification, start-delay gain=0, worker activeJob cleanup.
{
  const appSrcR5a = await readFile(new URL('../../product/samplay/app.js', import.meta.url), 'utf8');
  const workerSrcR5a = await readFile(new URL('../../product/samplay/engine/worker.js', import.meta.url), 'utf8');
  assert.match(appSrcR5a, /NETWORK_ERROR_RE\s*=\s*\/.*input stream.*\/i/, 'NETWORK_ERROR_RE classifies Firefox input stream as network');
  assert.match(workerSrcR5a, /finally \{\s*if \(activeJob === id\) activeJob = 0;\s*\}/, 'worker clears activeJob on completion/error');

  let gainInit = -1;
  const gainEvents = [];
  const gCtx = {
    state: 'running',
    destination: {},
    currentTime: 5,
    addEventListener() {},
    removeEventListener() {},
    createGain: () => ({
      gain: {
        set value(v) { gainInit = v; },
        get value() { return gainInit; },
        setValueAtTime(v, t) { gainEvents.push(['set', v, t]); },
        linearRampToValueAtTime(v, t) { gainEvents.push(['lin', v, t]); },
        setTargetAtTime() {},
        cancelScheduledValues() {},
        cancelAndHoldAtTime() {},
      },
      connect() {},
      disconnect() {},
    }),
    createBufferSource: () => ({
      buffer: null,
      loop: false,
      loopEnd: 0,
      playbackRate: { value: 1, setValueAtTime() {} },
      onended: null,
      connect() {},
      disconnect() {},
      start() {},
      stop() {},
    }),
  };
  const gPlayer = new SamplePlayer(() => {}, { createContext: () => gCtx });
  gPlayer.setBuffer(0, { duration: 2.0, length: 88200, sampleRate: 44100, numberOfChannels: 2 });
  gPlayer.play(0, 0);
  assert.equal(gainInit, 0, 'fade.gain.value initialized to 0 before scheduling ramp');
  assert.deepEqual(gainEvents[0], ['set', 0, 5], 'fade.gain pinned to 0 at now during start delay');
  gPlayer.dispose();
}

// Round 6b diff-review regressions (#308): all 5 Samplay findings.
{
  // 1. Single-word deduped modifier suffixes (warm/analog/tight/punchy) toggle off cleanly.
  for (const [base, modIdx] of [
    ['synth analog and saturation pad', 2],
    ['synth punchy and decay pad', 3],
    ['warm analog synth pad', 2],
    ['tight punchy drum loop', 3],
    ['wide ambient wash', 1],
    ['dry vocal chop', 0],
  ]) {
    const on = toggleModifier(base, MODIFIERS[modIdx].phrase);
    assert.equal(hasModifier(on, MODIFIERS[modIdx].phrase), true, `${MODIFIERS[modIdx].id} on "${base}"`);
    const off = toggleModifier(on, MODIFIERS[modIdx].phrase);
    assert.equal(off, base, `${MODIFIERS[modIdx].id} round-trip restores "${base}" (got "${off}")`);
  }

  // 2. stripPhrase preserves decimal point space and avoids "(," / ";," artifacts.
  assert.equal(toggleModifier('hit with .5 s tail, dry close-miked', 'dry close-miked'), 'hit with .5 s tail');
  assert.equal(toggleModifier('(dry close-miked, roomy)', 'dry close-miked'), '(roomy)');
  assert.equal(toggleModifier('pad; dry close-miked, roomy', 'dry close-miked'), 'pad; roomy');
  assert.equal(toggleModifier('; dry close-miked, roomy', 'dry close-miked'), 'roomy');

  // 3. app.js invariants: pinLabel guarded write, drag.resume scrub recovery, spec-scoped usedSeeds.
  const appSrcR6b = await readFile(new URL('../../product/samplay/app.js', import.meta.url), 'utf8');
  assert.match(appSrcR6b, /if \(row\.pinLabel\.textContent !== nextPinText\) row\.pinLabel\.textContent = nextPinText;/, 'pinLabel writes only when changed (Safari blur/click fix)');
  assert.match(appSrcR6b, /createScrubResumeTracker\(\{ endGuard: 0\.03 \}\)/, 'scrub drag uses shared createScrubResumeTracker');
  assert.match(appSrcR6b, /bindWaveformScrub\(paper,[\s\S]{0,600}scrubResume\.step\(/, 'waveform uses shared bindWaveformScrub + scrubResume.step');
  assert.doesNotMatch(appSrcR6b, /drag\.resume/, 'no unconditional drag.resume that overrides mid-drag Space pause');
  assert.match(appSrcR6b, /s\.prompt === spec\.baseText && s\.seconds === spec\.seconds[\s\S]{0,120}s\.channelsMode === spec\.channelsMode/, 'usedSeeds only skips kept samples with matching spec');
}

// Shared DSP invariant matrix + parser mutation fuzzing.
checkAudioInvariants(
  'samplay.applyStereoWidth',
  ({ channels }) => applyStereoWidth(channels, 1.35),
  {
    sampleRates: [16000, 44100, 48000, 96000],
    channels: [1, 2],
    maxAbs: 10,
    allowNaNInput: false,
    checkBypass: ({ channels }) => applyStereoWidth(channels, 1),
  },
);
fuzzParser(
  'samplay.parseSeedInput',
  (input) => parseSeedInput(input),
  ['', '0', '42', '4294967295', '-1', '99999999999999', 'abc'],
  { iterations: 128, allowThrow: false },
);
fuzzParser(
  'samplay.composePrompt',
  (input) => composePrompt({ prompt: input, durationMode: 'bars', bars: 2, bpm: 120, key: 'F minor', note: 'F1' }),
  ['kick drum', 'ambient pad, 120 bpm', 'f1 race car in cm', '(dry, warm)', ';'],
  { iterations: 200, allowThrow: false },
);
fuzzParser(
  'samplay.toggleModifier',
  (input) => {
    for (const m of MODIFIERS) toggleModifier(input, m.phrase);
  },
  ['warm analog pad', 'dry close-miked, roomy', 'tight punchy drum loop', ''],
  { iterations: 160, allowThrow: false },
);

// Wave 3B regressions: null AudioContext, setLoop(false) final-30ms stop, syncStereoBuffers dedup.
{
  const nullPlayer = new SamplePlayer(() => {}, { createContext: () => null });
  nullPlayer.setBuffer(0, { duration: 2.0, length: 88200, sampleRate: 44100, numberOfChannels: 2 });
  nullPlayer.play(0, 0);
  assert.equal(nullPlayer.playing, false, 'SamplePlayer.play bails cleanly when AudioContext is null');
  nullPlayer.dispose();

  let now = 0;
  const lCtx = {
    state: 'running',
    destination: {},
    get currentTime() { return now; },
    addEventListener() {},
    removeEventListener() {},
    createGain: () => ({ gain: { value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {}, cancelAndHoldAtTime() {} }, connect() {}, disconnect() {} }),
    createBufferSource: () => ({ buffer: null, loop: false, loopEnd: 0, playbackRate: { value: 1, setValueAtTime() {} }, onended: null, connect() {}, disconnect() {}, start() {}, stop() {} }),
  };
  const lp = new SamplePlayer(() => {}, { createContext: () => lCtx });
  lp.setBuffer(0, { duration: 2.0, length: 88200, sampleRate: 44100, numberOfChannels: 2 });
  lp.loopBuffers[0] = { duration: 2.0, length: 88200, sampleRate: 44100, numberOfChannels: 2 };
  lp.setLoop(true);
  lp.play(0, 1.98);
  assert.equal(lp.playing, true);
  lp.setLoop(false);
  assert.equal(lp.playing, false, 'setLoop(false) inside final 30ms stops instead of rewinding to 0');
  assert.ok(lp.position >= 1.98, `position stays at tail (got ${lp.position})`);
  lp.dispose();

  const samAppSrc = await readFile(new URL('../../product/samplay/app.js', import.meta.url), 'utf8');
  assert.match(samAppSrc, /sample\.appliedStereoKey === appliedKey && !sample\.widthShotDirty/, 'syncStereoBuffers skips redundant re-render/restart');
}

// Wave 3C regressions: decodePieces(0.5), makeSeamlessLoop n=2 seam, postprocessWithLoop unFadedHead, toggleModifier punct.
{
  assert.deepEqual(decodePieces(0.5, 64), [], 'decodePieces(0.5) returns [] instead of zero-length piece');
  const pair = makeSeamlessLoop([Float32Array.of(0.5, 0)], 44100);
  assert.ok(Math.abs(pair[0][0] - pair[0][1]) < 1e-6, `makeSeamlessLoop n=2 closes seam cleanly (got ${pair[0][0]} vs ${pair[0][1]})`);
  const len = 4410;
  const raw = new Float32Array((len + 64) * 2);
  for (let i = 0; i < len + 64; i++) {
    const v = 0.8 * Math.cos((2 * Math.PI * 100 * i) / 44100);
    raw[i * 2] = v;
    raw[i * 2 + 1] = v;
  }
  const looped = postprocessWithLoop(raw, len, 'stereo', 44100, 0);
  assert.ok(looped.loopPatch && Math.abs(looped.loopPatch.wrapHead[0][0]) > 0.5, 'postprocessWithLoop preserves un-faded head at loop wrap');
  assert.equal(toggleModifier('warm synth, analog saturation.', 'warm analog saturation'), 'warm synth.');
  assert.equal(toggleModifier('warm synth, analog saturation; drums', 'warm analog saturation'), 'warm synth; drums');
}

// Wave 3I regressions: compactSampleSnapshot clones & clears stereo flags, isDeviceLostError, createDitSession skip fallback, steadyAt reset.
{
  const { compactSampleSnapshot } = await import('../../product/samplay/engine/history.js');
  const { isDeviceLostError, createDitSession } = await import('../../product/samplay/engine/runtime.js');
  const raw = { buffer: {}, appliedStereoKey: 'r:125:s', widthShotDirty: true };
  const snap = compactSampleSnapshot(raw);
  assert.notEqual(snap, raw, 'compactSampleSnapshot always clones to prevent shared mutable refs');
  assert.equal(snap.appliedStereoKey, '', 'compactSampleSnapshot clears stale appliedStereoKey');
  assert.equal(snap.widthShotDirty, false, 'compactSampleSnapshot clears stale widthShotDirty');

  assert.equal(isDeviceLostError(new Error('GPU device lost')), true);
  assert.equal(isDeviceLostError(new Error('out of memory')), false);

  let wideLoads = 0;
  await assert.rejects(() => createDitSession(
    { InferenceSession: { async create() { throw new Error('GPU device lost'); } } },
    {
      wide: false,
      initialGraph: new Uint8Array([1]),
      loadGraph: async () => { wideLoads++; return new Uint8Array([2]); },
      ditData: new Uint8Array([3]),
      webgpuEp: ['webgpu'],
      files: { dit: { path: 'dit.onnx' }, ditWide: { path: 'dit.fp32.onnx' } },
    },
  ), /device lost/i);
  assert.equal(wideLoads, 0, 'createDitSession must not download FP32 ditWide after device loss');
  // Safari "Load failed" skips FP32 retry; shader "storage buffer" error still falls back to FP32.
  let loadFailedWide = 0;
  await assert.rejects(() => createDitSession(
    { InferenceSession: { async create() { throw new TypeError('Load failed'); } } },
    {
      wide: false,
      initialGraph: new Uint8Array([1]),
      loadGraph: async () => { loadFailedWide++; return new Uint8Array([2]); },
      ditData: new Uint8Array([3]),
      webgpuEp: ['webgpu'],
      files: { dit: { path: 'dit.onnx' }, ditWide: { path: 'dit.fp32.onnx' } },
    },
  ), /Load failed/i);
  assert.equal(loadFailedWide, 0, 'createDitSession skips FP32 fallback on Safari Load failed');
  let shaderWide = 0;
  const shaderRes = await createDitSession(
    {
      InferenceSession: {
        calls: 0,
        async create() {
          if (++this.calls === 1) throw new Error('storage buffer shader compile error');
          return { ok: true };
        },
      },
    },
    {
      wide: false,
      initialGraph: new Uint8Array([1]),
      loadGraph: async () => { shaderWide++; return new Uint8Array([2]); },
      ditData: new Uint8Array([3]),
      webgpuEp: ['webgpu'],
      files: { dit: { path: 'dit.onnx' }, ditWide: { path: 'dit.fp32.onnx' } },
    },
  );
  assert.equal(shaderWide, 1, 'createDitSession still falls back to FP32 on shader storage buffer error');
  assert.equal(shaderRes.wide, true);

  const samAppSrc = await readFile(new URL('../../product/samplay/app.js', import.meta.url), 'utf8');
  assert.match(samAppSrc, /if \(data\.stage === 'diffuse' && prevSample === 0 && data\.sample > 0\)/, 'progress resets steadyAt on batched->sequential fallback');
  assert.match(samAppSrc, /if \(sample\) \{\s*clearWidthCache\(sample\);\s*sample\.sizes = \{\};/, 'restorePreviousTake clears width cache before setBuffer');

  // Wave 4B regressions: Digit1..4 code mapping, Space ignores a/summary, batch delay skipped on last item.
  const { resolveShortcutAction } = await import('../../product/samplay/engine/history.js');
  const slots = [{}, {}, {}, {}];
  assert.deepEqual(resolveShortcutAction({ code: 'Digit2', key: 'ě', target: {} }, { samples: slots }), { type: 'toggle', index: 1 });
  assert.equal(resolveShortcutAction({ code: 'Space', key: ' ', target: { closest: (s) => s.includes('summary') } }, { samples: slots }), null);
  assert.match(samAppSrc, /if \(idx \+ 1 < ready\.length\) await new Promise/, 'batch download omits trailing delay');
}

console.log('Samplay engine checks passed.');
