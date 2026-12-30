// Unit tests for Samplay's prompt composer, T5 tokenizer, and pingpong sampler.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { RANDOM_PROMPTS, composePrompt, durationForBars, pickRandomPrompt } from '../../product/samplay/engine/prompt.js';
import {
  LATENT_CHANNELS,
  LATENT_STEPS,
  addNoise,
  createRng,
  decodePieces,
  latentLengthForSeconds,
  pingpongSchedule,
  pingpongStep,
  postprocessAudio,
  randn,
  sliceLatent,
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
}

console.log('Samplay engine checks passed.');
