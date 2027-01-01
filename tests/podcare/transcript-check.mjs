// Static checks for the local transcript models and language-dependent
// behavior. Browser tests separately run real inference and downloads.
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { realTransform, rfft } from '../../product/podcare/dsp/core.js';
import { melBands } from '../../product/podcare/dsp/speech-mel.js';
import { LANGUAGES, MODELS, downloadBytes, recognizer, RUNTIME_SIZE } from '../../product/podcare/dsp/languages.js';
import { features as parakeetFeatures, listen, omnilingual, openWhisperSessions, quietCut, readWords, recognitionWindow, transcribe, transcribePiece, transcriptQueue } from '../../product/podcare/dsp/transcribe-worker.js';
import { readCharacters, timedWords } from '../../product/podcare/dsp/timed-text.js';
import { alignTokens, decodeWords, readVocabulary, recognizeWhisper, whisperFeatures } from '../../product/podcare/dsp/whisper.js';
import { openTinyasr } from '../../product/podcare/dsp/tinyasr.js';
import { ort } from '../../product/podcare/dsp/ort-session.js';
import { Transcript, searchable, subtitleCues, subtitles, webvtt } from '../../product/podcare/transcript.js';

const asset = path => new URL('../../product/podcare/vendor/transcript/' + path, import.meta.url);

async function checkModels() {
  const part = 20 * 1024 * 1024 - 1;
  const bytes = async path => (await stat(asset(path))).size;
  assert.equal(await bytes('ort-wasm-simd-threaded.wasm'), RUNTIME_SIZE);
  for (const language of ['auto', 'en', 'omni', 'hi', 'cs', 'de', 'es', 'uk']) {
    let count = MODELS[recognizer(language)].runtime ? 0 : RUNTIME_SIZE;
    for (const { path, size, packed } of Object.values(MODELS[recognizer(language)])) {
      if (!packed) {
        assert.equal(await bytes(path), size);
        count += size;
        continue;
      }
      for (let at = 0, i = 1; at < packed; at += part, i++) {
        const pathPart = path + '.gz.' + i;
        const actual = await bytes(pathPart);
        assert.equal(actual, Math.min(part, packed - at), pathPart);
        count += actual;
      }
    }
    assert.equal(downloadBytes(language), count);
  }
  assert.equal(recognizer('auto'), 'whisper');
  assert.equal(recognizer('en'), 'english');
  for (const language of ['hi', 'mr', 'sw', 'cy', 'yo']) assert.equal(recognizer(language), 'omni');
  for (const language of ['cs', 'sk', 'pl']) assert.equal(recognizer(language), 'pl-cs-sk');
  for (const language of ['de', 'fr']) assert.equal(recognizer(language), 'fr-de');
  assert.equal(recognizer('es'), 'en-es-it-pt');
  assert.equal(recognizer('uk'), 'en-ru-uk');
  assert.equal(recognizer('ur'), 'whisper');
  assert.equal(recognizer('omni'), 'omni');
  assert.equal(new Set(LANGUAGES).size, 99);
  const c = JSON.parse(await readFile(asset(MODELS.whisper.config.path), 'utf8'));
  assert.equal(Object.keys(c.lang_to_id).length, LANGUAGES.length);
  for (const [i, language] of LANGUAGES.entries()) {
    assert.equal(c.lang_to_id['<|' + language + '|>'], c.decoder_start_token_id + 1 + i);
  }
  const vocab = gunzipSync(await readFile(asset('whisper/vocabulary.gz.1')));
  assert.equal(vocab.length, MODELS.whisper.tokens.size);
  assert.equal(readVocabulary(vocab).length, c.eos_token_id);
}

async function checkPartialLoad() {
  const calls = [], replies = [];
  let live = 0;
  const open = async file => {
    if (file === MODELS.whisper.decoder) throw new Error('Missing decoder');
    assert.equal(file, MODELS.whisper.encoder);
    assert.equal(live, 0, 'previous encoder must be freed before a retry');
    live++;
    calls.push('open');
    return { release: async () => {
      await Promise.resolve();
      live--;
      calls.push('release');
    } };
  };
  const send = transcriptQueue(reply => replies.push(reply), async language => {
    if (language === 'en') return { type: 'english', session: {} };
    return { type: 'whisper', ...await openWhisperSessions(open) };
  });
  for (let id = 1; id <= 3; id++) {
    await send({ data: { id, type: 'load', language: 'auto' } });
    assert.deepEqual(replies.at(-1), { id, error: 'Missing decoder' });
    assert.equal(live, 0);
  }
  await send({ data: { id: 4, type: 'load', language: 'en' } });
  assert.deepEqual(replies.at(-1), { id: 4 }, 'a different cached model still works');
  assert.deepEqual(calls, ['open', 'release', 'open', 'release', 'open', 'release']);

  const released = [];
  const switchModel = transcriptQueue(() => {}, async () => ({
    type: 'whisper',
    encoder: { release: async () => { released.push('encoder'); throw new Error('Already closed'); } },
    decoder: { release: async () => { released.push('decoder'); } },
  }));
  await switchModel({ data: { id: 1, type: 'load', language: 'auto' } });
  await switchModel({ data: { id: 2, type: 'load', language: 'en' } });
  assert.deepEqual(released, ['encoder', 'decoder'], 'attempt to free both sessions even if one release fails');
}

async function checkOfflineRetry() {
  for (const language of ['nl', 'en']) {
    const calls = [], replies = [];
    let finish;
    const send = transcriptQueue(reply => replies.push(reply), async (choice, progress) => {
      calls.push(choice);
      if (choice === 'auto') await new Promise(resolve => { finish = resolve; });
      progress(1);
      return { type: recognizer(choice), session: { release: async () => calls.push('release') } };
    });
    const load = (id, language) => send({ data: { id, language, type: 'load' } });
    const pending = load(1, 'auto');
    await Promise.resolve();
    const superseded = load(2, 'omni');
    const retry = load(3, language);
    await Promise.resolve();
    assert.deepEqual(calls, ['auto'], 'never allocate two models during offline cancellation');
    finish();
    await Promise.all([pending, superseded, retry]);
    assert.deepEqual(calls, language === 'en' ? ['auto', 'release', 'en'] : ['auto']);
    assert.deepEqual(replies, [{ id: 3, progress: 1 }, { id: 3 }], 'only the active retry can answer');
    await load(4, language);
    assert.equal(calls.length, language === 'en' ? 3 : 1, 'keep the chosen model ready offline');
  }
}

async function checkTensorDisposal() {
  const counts = new Map();
  const track = (tensor, label) => {
    if (!tensor || counts.has(tensor)) return tensor;
    counts.set(tensor, { label, n: 0 });
    const orig = tensor.dispose?.bind(tensor);
    tensor.dispose = () => {
      const entry = counts.get(tensor);
      entry.n++;
      assert.equal(entry.n, 1, `tensor ${label} disposed ${entry.n} times`);
      orig?.();
    };
    return tensor;
  };
  const assertLive = (feed, ctx) => {
    for (const [k, t] of Object.entries(feed)) {
      track(t, `${ctx}:${k}`);
      assert.equal(counts.get(t).n, 0, `tensor ${ctx}:${k} was already disposed before session.run`);
    }
  };
  const assertAllDisposed = (ctx) => {
    assert.ok(counts.size > 0, `${ctx}: expected tracked tensors`);
    for (const { label, n } of counts.values()) {
      assert.equal(n, 1, `${ctx}: tensor ${label} dispose count=${n}`);
    }
  };

  // Parakeet listen() normal + error paths
  for (const shouldThrow of [false, true]) {
    counts.clear();
    const tokens = ['a', '▁hi', '<blk>'];
    const session = {
      async run(feed) {
        assertLive(feed, 'listen');
        if (shouldThrow) throw new Error('boom');
        const frames = Number(feed.length.data[0]);
        const data = new Float32Array(frames * tokens.length);
        data[1] = 1; // frame 0 emits '▁hi'
        for (let f = 1; f < frames; f++) data[f * tokens.length + 2] = 1; // blank
        return { logprobs: track(new ort.Tensor('float32', data, [1, tokens.length, frames]), 'listen:logprobs') };
      },
    };
    if (shouldThrow) {
      await assert.rejects(() => listen({ session, tokens }, new Float32Array(1600)), /boom/);
    } else {
      const words = await listen({ session, tokens }, new Float32Array(1600));
      assert.deepEqual(words.map(w => w.text), ['hi']);
    }
    assertAllDisposed(shouldThrow ? 'listen:error' : 'listen');
  }

  // Omnilingual normal + error paths
  for (const shouldThrow of [false, true]) {
    counts.clear();
    const tokens = ['', '', '', '', ' ', 'a'];
    const session = {
      async run(feed) {
        assertLive(feed, 'omni');
        if (shouldThrow) throw new Error('boom');
        const data = new Float32Array(tokens.length * 2);
        data[5] = 1;
        return { logits: track(new ort.Tensor('float32', data, [1, 2, tokens.length]), 'omni:logits') };
      },
    };
    if (shouldThrow) {
      await assert.rejects(() => omnilingual({ session, tokens }, new Float32Array(800)), /boom/);
    } else {
      const words = await omnilingual({ session, tokens }, new Float32Array(800));
      assert.deepEqual(words.map(w => w.text), ['a']);
    }
    assertAllDisposed(shouldThrow ? 'omni:error' : 'omni');
  }

  // Whisper encoder + cached decoder normal + mid-decode error paths
  const vocabSize = 8;
  const config = {
    decoder_start_token_id: 0,
    lang_to_id: { '<|en|>': 1 },
    task_to_id: { transcribe: 2 },
    no_timestamps_token_id: 3,
    eos_token_id: 5,
    max_length: 12,
    alignment_heads: [[0, 0]],
    suppress_tokens: [],
    begin_suppress_tokens: [],
  };
  const whisperTokens = Array.from({ length: vocabSize }, (_, i) =>
    new TextEncoder().encode(i === 4 ? ' ok' : ''));
  for (const failAt of [0, 3]) {
    counts.clear();
    let step = 0;
    const encoder = {
      async run(feed) {
        assertLive(feed, 'whisper:enc');
        return {
          last_hidden_state: track(new ort.Tensor('float32', new Float32Array(4), [1, 1, 4]), 'enc:hidden'),
          unused_enc: track(new ort.Tensor('float32', new Float32Array(2), [1, 2]), 'enc:unused'),
        };
      },
    };
    const decoder = {
      inputNames: ['input_ids', 'encoder_hidden_states', 'use_cache_branch', 'past_key_values.0.decoder.key', 'past_key_values.0.encoder.key'],
      async run(feed) {
        step++;
        assertLive(feed, `whisper:dec:${step}`);
        if (failAt && step === failAt) throw new Error('mid-decode boom');
        const seqLen = feed.input_ids.dims[1];
        const logits = new Float32Array(seqLen * vocabSize);
        // Step 1: lang prompt; step 2: emit token 4 (' ok'); step 3+: emit EOS (5)
        const emit = step === 2 ? 4 : 5;
        logits[(seqLen - 1) * vocabSize + emit] = 10;
        const ca = new Float32Array(1500);
        ca[0] = 1;
        return {
          logits: track(new ort.Tensor('float32', logits, [1, seqLen, vocabSize]), `dec:${step}:logits`),
          'cross_attentions.0': track(new ort.Tensor('float32', ca, [1, 1, 1, 1500]), `dec:${step}:ca`),
          'present.0.decoder.key': track(new ort.Tensor('float32', new Float32Array(2), [1, 2]), `dec:${step}:dec_kv`),
          'present.0.encoder.key': track(new ort.Tensor('float32', new Float32Array(2), [1, 2]), `dec:${step}:enc_kv`),
        };
      },
    };
    const model = { encoder, decoder, config, tokens: whisperTokens };
    if (failAt) {
      await assert.rejects(() => recognizeWhisper(model, new Float32Array(3200), 'en'), /mid-decode boom/);
    } else {
      const res = await recognizeWhisper(model, new Float32Array(3200), 'auto');
      assert.equal(res.language, 'en');
      assert.deepEqual(res.words.map(w => w.text), ['ok']);
    }
    assertAllDisposed(failAt ? 'whisper:error' : 'whisper');
  }
}

export async function checkTranscript() {
  await checkModels();
  await checkPartialLoad();
  await checkOfflineRetry();
  await checkTensorDisposal();
  // Invented words during long periods of quiet should never reach the decoder.
  const sr = 16000;
  for (const x of [new Float32Array(sr), Float32Array.from({ length: sr }, (_, i) => 0.1 * Math.sin(i / 10))]) {
    for (const type of ['english', 'omni', 'whisper', 'pl-cs-sk']) {
      assert.deepEqual((await transcribePiece({ type }, x, 'auto')).words, []);
    }
  }
  const signal = new Float32Array(28 * sr).fill(0.1);
  signal.fill(0, 27 * sr);
  signal.fill(0.001, 22 * sr, 23 * sr);
  const end = quietCut(signal, 19, 28.1) / sr;
  assert.ok(end > 22 && end < 23, 'avoid orphaning the last word');
  assert.ok(quietCut(signal, 19) > 27 * sr);

  // A sentence the first pass lost is played again on its own, greedily.
  const spoken = Float32Array.from({ length: 8 * sr }, (_, i) => (i % sr < sr * 0.8 ? 0.1 : 0) * Math.sin(i / 10));
  const passes = [];
  const listen = (audio, language, beam) => {
    passes.push([language, beam]);
    return beam === 1 ? [{ text: 'znovu', start: 0.5, end: 1 }] : [{ text: 'První', start: 0, end: 2 }, { text: 'konec', start: 6, end: 8 }];
  };
  const recovered = await transcribePiece({ type: 'pl-cs-sk', session: { listen } }, spoken, 'cs');
  assert.deepEqual(passes, [['cs', 4], ['cs', 1]]);
  assert.equal(recovered.language, 'cs');
  assert.deepEqual(recovered.words.map(w => w.text), ['První', 'znovu', 'konec']);

  // Two speakers, two languages, one final window. Keep the next speaker
  // intact after a long gap, with times on the original timeline.
  const split = new Float32Array(26 * sr).fill(0.1);
  split.fill(0, 7 * sr, 17 * sr);
  const window = (start, language = 'auto') => recognitionWindow(split.subarray(start), recognizer(language),
    language, true, (split.length - start) / sr);
  assert.deepEqual(window(0), { end: 7.3 * sr, skip: false });
  assert.deepEqual(window(0, 'de'), { end: split.length, skip: false }, 'preserve named-language context');
  for (const language of ['auto', 'cs', 'en']) {
    const gap = window(7.3 * sr, language);
    const next = 7.3 * sr + gap.end;
    assert.ok(gap.skip && next === 16.7 * sr, 'restart just before the new speech');
    assert.deepEqual(window(next, language), { end: split.length - next, skip: false });
  }
  split.fill(0);
  assert.deepEqual(window(0), { end: split.length, skip: true });
  split.fill(1 / 32768);
  assert.deepEqual(window(0), { end: split.length, skip: false }, 'retain very quiet recordings');
  split.fill(0, 7 * sr, 8 * sr);
  assert.equal(window(0).end, split.length, 'ordinary pauses keep their context');
  const features = whisperFeatures(new Float32Array(100));
  assert.equal(features.length, 80 * 3000);
  assert.ok(features.every(v => v === -1.5));
  const rows = [4, 17, 29].map(center => [Float32Array.from({ length: 34 }, (_, j) => Math.exp(-((j - center) ** 2) / 18))]);
  const times = alignTokens(rows);
  assert.ok(times[0] === 0 && times[1] > 0.1 && times[1] < times[2] && times[2] < 0.68);

  // The byte tokens below split multibyte characters at arbitrary offsets.
  const bytes = new TextEncoder().encode(' Příliš žluťoučký kůň');
  const tokens = Array.from(bytes, b => Uint8Array.of(b));
  const words = decodeWords(tokens, tokens.map((_, i) => i), Array.from({ length: tokens.length + 1 }, (_, i) => i / 10), 'cs');
  assert.deepEqual(words.map(w => w.text), ['Příliš', 'žluťoučký', 'kůň']);
  assert.ok(words[0].end <= words[1].start && words[1].end < words[2].end);
  assert.equal(searchable('Příliš žluťoučký kůň'), 'prilis zlutoucky kun');
  assert.equal(searchable('مَرْحَبًا'), searchable('مرحبا'));
  assert.notEqual(searchable('कि'), searchable('की'));
  assert.equal(searchable('你好，世界！'), '你好世界');
  assert.equal(searchable('コーヒー、音声'), searchable('コーヒー,音声'));

  const vocab = ['', '', '', '', ' ', '你', '好', '！', 'l', "'", 'a'];
  const logits = (...ids) => Float32Array.from(ids.flatMap(i => vocab.map((_, j) => Number(i === j))));
  const cjk = readCharacters(logits(0, 5, 5, 4, 6, 0, 6, 7, 0), vocab);
  const format = group => group.map(w => (w.joined ? '' : ' ') + w.text).join('').trim();
  assert.equal(format(cjk), '你好好！', 'collapse duplicate frames and keep repeated characters after blank');
  assert.equal(format(readCharacters(logits(8, 4, 9, 10), vocab)), "l'a");
  const sentence = 'こんにちは、世界。今日はとてもいい天気です。';
  const timed = timedWords(Array.from(sentence, (text, i) => ({ text, start: i * 0.2, end: (i + 1) * 0.2 })), 'ja');
  assert.equal(format(timed), sentence);
  const srt = subtitles(timed, 5);
  assert.match(srt, /こんにちは、世界。\n\n2\n/);
  assert.ok(srt.includes('今日はとてもいい天気です。'));
  assert.ok(!srt.includes('\ufffd'));
  const kana = 'コーヒーを飲みながら朝のニュースを聞きました';
  const wide = subtitles(Array.from(kana, (text, i) => ({
    text, start: i * 0.1, end: (i + 1) * 0.1, joined: i > 0,
  })), 3).trim().split('\n').slice(2);
  assert.equal(wide.join(''), kana);
  assert.deepEqual(wide.map(line => line.length), [21, 1], 'count long vowel marks in Japanese captions');
  const mixed = subtitles([
    { language: 'en', text: 'Hello', start: 0, end: 0.85 },
    { language: 'ar', text: 'مرحبا', start: 1, end: 2 },
  ], 2);
  assert.match(mixed, /Hello\n\n2\n00:00:01,000 --> 00:00:02,000\nمرحبا/u);

  // Empty inputs return '' for SRT and header-only WEBVTT for VTT.
  assert.equal(subtitles([], 5), '');
  assert.equal(webvtt([], 5), 'WEBVTT\n');

  // Rounded timestamp collision between cues must never silently drop a cue.
  const collision = subtitleCues([
    { language: 'en', text: 'Hi', start: 1.0, end: 1.0 },
    { language: 'fr', text: 'Bonjour', start: 1.0, end: 2.0 },
  ], 3);
  assert.equal(collision.length, 2, 'colliding rounded cues must both survive');
  assert.ok(collision[0].endMs > collision[0].startMs);
  assert.ok(collision[1].startMs >= collision[0].endMs && collision[1].endMs > collision[1].startMs);

  // WebVTT uses dot milliseconds and escapes HTML-significant characters.
  const vtt = webvtt([
    { language: 'en', text: 'A & <B> > C', start: 0, end: 1.2 },
  ], 2);
  assert.ok(vtt.startsWith('WEBVTT\n\n00:00:00.000 --> '));
  assert.ok(vtt.includes('A &amp; &lt;B&gt; &gt; C'));

  // Long recordings (>=24 h) must not wrap back to 00:00:00, and non-finite/negative times stay safe.
  const longSrt = subtitles([{ language: 'en', text: 'Marathon', start: 86400, end: 86401.25 }], 90000);
  assert.ok(longSrt.includes('24:00:00,000 --> 24:00:01,400'), `expected >=24h SRT stamp, got: ${longSrt}`);
  const longVtt = webvtt([{ language: 'en', text: 'Day2', start: 90001.25, end: 90002 }], 90005);
  assert.ok(longVtt.includes('25:00:01.250 --> 25:00:02.150'), `expected >=25h VTT stamp, got: ${longVtt}`);
  const safeBad = webvtt([
    { language: 'en', text: 'Neg', start: -5, end: -1 },
    { language: 'en', text: 'Bad', start: NaN, end: Infinity },
  ], 5);
  assert.ok(safeBad.startsWith('WEBVTT\n\n00:00:00.000 --> '), `negative/NaN stamps must clamp safely, got: ${safeBad}`);

  // Space-separated 2-line captions balance line lengths instead of leaving a 1-word orphan line.
  const orphan = 'We talked about how microphones capture a lot.';
  const orphanWords = orphan.split(' ').map((text, i) => ({ language: 'en', text, start: i * 0.25, end: (i + 1) * 0.25 }));
  const [balanced] = subtitleCues(orphanWords, 4);
  const balancedLines = balanced.text.split('\n');
  assert.equal(balancedLines.length, 2);
  assert.equal(balancedLines.join(' '), orphan, 'balancing must preserve exact words');
  assert.ok(balancedLines.every((line) => line.length <= 42), 'both balanced lines stay <=42 chars');
  assert.ok(Math.abs(balancedLines[0].length - balancedLines[1].length) < 12,
    `expected balanced 2-line caption, got: ${JSON.stringify(balancedLines)}`);
  assert.deepEqual(balancedLines, ['We talked about how', 'microphones capture a lot.']);

  // features(): empty/1-frame audio must never emit NaN, and multi-tone output matches reference rfft().
  const fEmpty = parakeetFeatures(new Float32Array(0));
  assert.equal(fEmpty.frames, 1);
  assert.ok(fEmpty.data.every(v => v === 0), 'empty audio produces zero features, not NaN');
  const fShort = parakeetFeatures(new Float32Array(100).fill(0.05));
  assert.equal(fShort.frames, 1);
  assert.ok(fShort.data.every(Number.isFinite), '1-frame audio produces finite features');
  const probe = new Float32Array(2 * sr);
  for (let i = 0; i < probe.length; i++) {
    probe[i] = 0.2 * Math.sin(2 * Math.PI * 310 * i / sr) + 0.1 * Math.sin(2 * Math.PI * 1450 * i / sr) + 0.03 * Math.cos(2 * Math.PI * 3700 * i / sr);
  }
  const fFast = parakeetFeatures(probe);
  {
    const win512 = Float64Array.from({ length: 400 }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / 399));
    const b512 = melBands(512);
    const fr = new Float64Array(512);
    const ref = new Float32Array(80 * fFast.frames);
    for (let t = 0; t < fFast.frames; t++) {
      fr.fill(0);
      for (let i = 0; i < 400; i++) {
        const at = t * 160 - 256 + 56 + i;
        const em = at >= 0 && at < probe.length ? probe[at] - (at ? 0.97 * probe[at - 1] : 0) : 0;
        fr[56 + i] = em * win512[i];
      }
      const { re, im } = rfft(fr, 512);
      for (let b = 0; b < 80; b++) {
        const { first, weights } = b512[b];
        let sum = 0;
        for (let i = 0; i < weights.length; i++) sum += weights[i] * (re[first + i] ** 2 + im[first + i] ** 2);
        ref[b * fFast.frames + t] = Math.log(sum + 2 ** -24);
      }
    }
    for (let b = 0; b < 80; b++) {
      const row = ref.subarray(b * fFast.frames, (b + 1) * fFast.frames);
      const mean = row.reduce((a, v) => a + v, 0) / fFast.frames;
      const dev = Math.sqrt(row.reduce((a, v) => a + (v - mean) ** 2, 0) / (fFast.frames - 1)) + 1e-5;
      for (let t = 0; t < fFast.frames; t++) row[t] = (row[t] - mean) / dev;
    }
    let maxDiff = 0;
    for (let i = 0; i < ref.length; i++) maxDiff = Math.max(maxDiff, Math.abs(fFast.data[i] - ref[i]));
    assert.ok(maxDiff < 1e-4, `features() mismatch vs rfft reference: ${maxDiff}`);
  }

  // whisperFeatures(): mixed-radix 400-pt FFT matches reference Bluestein realTransform(400).
  const wFast = whisperFeatures(probe);
  {
    const fft400 = realTransform(400);
    const b400 = melBands(400);
    const taper400 = Float64Array.from({ length: 400 }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / 400));
    const x400 = new Float64Array(400), spec = new Float64Array(402), pwr = new Float64Array(201);
    const ref = new Float32Array(80 * 3000).fill(-10);
    let peak = -10;
    for (let t = 0; t < 3000 && t * 160 - 200 < probe.length; t++) {
      for (let i = 0; i < 400; i++) {
        const idx = Math.abs(t * 160 + i - 200);
        x400[i] = idx < probe.length ? taper400[i] * probe[idx] : 0;
      }
      fft400.forward(x400, spec);
      for (let k = 0; k < 201; k++) pwr[k] = spec[2 * k] ** 2 + spec[2 * k + 1] ** 2;
      for (let b = 0; b < 80; b++) {
        const { first, weights } = b400[b];
        let sum = 0;
        for (let j = 0; j < weights.length; j++) sum += weights[j] * pwr[first + j];
        const v = Math.log10(Math.max(1e-10, sum));
        peak = Math.max(peak, v);
        ref[b * 3000 + t] = v;
      }
    }
    for (let i = 0; i < ref.length; i++) ref[i] = (Math.max(peak - 8, ref[i]) + 4) / 4;
    let maxDiff = 0;
    for (let i = 0; i < ref.length; i++) maxDiff = Math.max(maxDiff, Math.abs(wFast[i] - ref[i]));
    assert.ok(maxDiff < 1e-5, `whisperFeatures() mismatch vs Bluestein reference: ${maxDiff}`);
  }
  assert.ok(whisperFeatures(new Float32Array(0)).every(v => v === -1.5), 'empty whisperFeatures() stays flat -1.5');

  // alignTokens(): empty guard, constant-attention stability, low-amplitude diagonal signal, non-mutation of input rows.
  assert.equal(alignTokens([]).length, 0);
  const constantRows = Array.from({ length: 4 }, () => [new Float32Array(20).fill(0.25)]);
  const constantTimes = alignTokens(constantRows);
  assert.ok(constantTimes.every(Number.isFinite));
  assert.ok(constantRows.every(r => r[0].every(v => v === 0.25)), 'alignTokens must not mutate input rows');
  const lowAmpRows = [4, 17, 29].map(center => [Float32Array.from({ length: 34 }, (_, j) => 5e-7 * Math.exp(-((j - center) ** 2) / 18))]);
  const lowAmpTimes = alignTokens(lowAmpRows);
  assert.ok(lowAmpTimes[0] === 0 && lowAmpTimes[1] > 0.1 && lowAmpTimes[1] < lowAmpTimes[2] && lowAmpTimes[2] < 0.68,
    `low-amplitude softmax columns must retain DTW signal, got: ${lowAmpTimes}`);
  const savedRows = rows.map(r => r.map(h => h.slice()));
  const aligned2 = alignTokens(rows);
  assert.deepEqual(aligned2, times);
  assert.deepEqual(rows, savedRows, 'alignTokens preserves caller attention buffers');

  // quietCut(): fractional minSeconds never yields NaN or invalid index.
  const qFrac = quietCut(signal, 19.123, 28.1);
  assert.ok(Number.isInteger(qFrac) && qFrac >= 19 * sr && qFrac <= signal.length);

  // readWords() / readCharacters(): ignore truncated trailing frame and split interior '▁'.
  const rw = readWords(Float32Array.from([0, 10, 0, 0, 0, 10, 10]), ['a', '▁hi', '<blk>']);
  assert.deepEqual(rw.map(w => w.text), ['hi']);
  const rwDup = readWords(Float32Array.from([0, 10, 0, 0, 0, 10]), ['a', '▁foo▁bar', '<blk>']);
  assert.deepEqual(rwDup.map(w => w.text), ['foo', 'bar']);
  // Bare '▁' token preserves word boundary between neighbors, and trailing bare '▁' drops cleanly.
  const rwBare = readWords(
    Float32Array.from([10, 0, 0, 0,   0, 10, 0, 0,   0, 0, 10, 0,   0, 10, 0, 0]),
    ['▁foo', '▁', 'bar', '<blk>']
  );
  assert.deepEqual(rwBare.map(w => w.text), ['foo', 'bar']);
  const rcScores = new Float32Array(vocab.length + 3);
  rcScores[5] = 1;
  rcScores[vocab.length + 1] = 1;
  assert.deepEqual(readCharacters(rcScores, vocab).map(w => w.text), ['你']);

  // openTinyasr(): failed load frees temp buffers without masking the primary WASM load error.
  {
    const wasmBytes = await readFile(asset('tinyasr/tinyasr.wasm'));
    const compiled = await WebAssembly.compile(wasmBytes);
    assert.throws(
      () => openTinyasr(compiled, new Uint8Array([1, 2, 3]), new Uint8Array([4, 5, 6])),
      err => err instanceof Error && !(err instanceof TypeError) && err.message.length > 0
    );
  }

  // omnilingual(): empty audio returns [] without NaN.
  assert.deepEqual(await omnilingual({ session: { async run() { throw new Error('should not run'); } }, tokens: vocab }, new Float32Array(0)), []);

  // transcriptQueue(): piece before load errors cleanly instead of TypeError.
  {
    const replies = [];
    const send = transcriptQueue(r => replies.push(r), async () => { throw new Error('load failed'); });
    await send({ data: { id: 1, type: 'load', language: 'en' } });
    await send({ data: { id: 2, type: 'piece', audio: new Float32Array(1600), sr: 16000, isLast: true, remaining: 0.1 } });
    assert.deepEqual(replies[0], { id: 1, error: 'load failed' });
    assert.deepEqual(replies[1], { id: 2, error: 'Model is not loaded' });
  }

  // transcribePiece(): overlapping, negative, past-end, and NaN timestamps stay finite and ordered.
  {
    const noisySpeech = Float32Array.from({ length: 4 * sr }, (_, i) => (i % sr < sr * 0.8 ? 0.1 : 0) * Math.sin(i / 10));
    const messy = await transcribePiece({
      type: 'pl-cs-sk',
      session: {
        listen: () => [
          { text: 'a', start: -2, end: 1.5 },
          { text: 'b', start: 0.5, end: 1.0 },
          { text: 'c', start: NaN, end: Infinity },
          { text: 'd', start: 99, end: 120 },
        ],
      },
    }, noisySpeech, 'cs');
    for (let i = 0; i < messy.words.length; i++) {
      const w = messy.words[i];
      assert.ok(Number.isFinite(w.start) && Number.isFinite(w.end) && w.start >= 0 && w.end <= 4 && w.end >= w.start);
      if (i > 0) {
        assert.ok(w.start >= messy.words[i - 1].end && w.start > messy.words[i - 1].start,
          `words must be ordered and non-overlapping: ${JSON.stringify(messy.words)}`);
      }
    }
  }

  // Transcript search index preserves boundary across non-joined punctuation followed by joined word.
  {
    const fake = {
      words: [
        { text: 'foo', joined: false },
        { text: '「', joined: false },
        { text: 'bar', joined: true },
        { text: '—', joined: false },
        { text: 'baz', joined: false },
      ],
      flat: '',
      offsets: [],
      _pendingSpace: false,
      _indexWord: Transcript.prototype._indexWord,
    };
    Transcript.prototype._rebuildSearchIndex.call(fake);
    assert.equal(fake.flat, 'foo bar baz');
    assert.deepEqual(fake.offsets, [0, 3, 4, 7, 8]);
  }

  // subtitleCues(): unknown/zero duration must not collapse cues to 1 ms; blank words are skipped.
  {
    const noDur = subtitleCues([
      { language: 'en', text: '   ', start: 0, end: 0.1 },
      { language: 'en', text: 'Hello', start: 1.0, end: 1.4 },
      { language: 'en', text: 'world.', start: 1.5, end: 1.9 },
      { language: 'en', text: 'Next.', start: 3.0, end: 3.4 },
    ], 0);
    assert.equal(noDur.length, 2);
    assert.ok(noDur[0].endMs - noDur[0].startMs >= 800, `zero-duration cue collapsed: ${JSON.stringify(noDur[0])}`);
    assert.ok(noDur[1].endMs - noDur[1].startMs >= 500, `trailing zero-duration cue collapsed: ${JSON.stringify(noDur[1])}`);
    assert.equal(noDur[0].text, 'Hello world.');
  }

  // transcribe() clamps out-of-bounds timestamps in moveToSound() and transcriptQueue() ignores null messages.
  {
    const mockModel = {
      type: 'english',
      session: {
        listen: async () => [
          { text: 'hello', start: 0.9, end: 1.0 },
          { text: 'world', start: 99.0, end: 120.0 },
        ],
      },
    };
    const words = await transcribe(mockModel, new Float32Array(16000), new Array(50).fill(false).fill(true, 45, 50), 'en');
    for (const w of words) {
      assert.ok(w.start >= 0 && w.start <= 1.0, `word.start out of bounds: ${w.start}`);
      assert.ok(w.end >= w.start && w.end <= 1.0, `word.end out of bounds: ${w.end}`);
    }
    const sent = [];
    const queue = transcriptQueue((msg) => sent.push(msg), async () => mockModel);
    await queue({ data: null });
    assert.equal(sent.length, 0);
  }

  // Offline cancel terminates both worker & replacement, dispose() clears state, and sync postMessage throw clears waiting.
  {
    const origOnLine = Object.getOwnPropertyDescriptor(globalThis.navigator, 'onLine');
    Object.defineProperty(globalThis.navigator, 'onLine', { configurable: true, value: false });
    try {
      let termMain = 0;
      let termRepl = 0;
      let rejected = false;
      const fake = {
        job: {},
        waiting: { id: 1, reject: () => { rejected = true; } },
        worker: { terminate: () => { termMain++; } },
        replacement: { terminate: () => { termRepl++; } },
        activeEditor: {},
      };
      Transcript.prototype._rest.call(fake, true);
      assert.equal(rejected, true);
      assert.equal(termMain, 1, 'offline cancel must terminate main transcript worker');
      assert.equal(termRepl, 1, 'offline cancel must terminate replacement transcript worker');
      assert.equal(fake.worker, null);
      assert.equal(fake.replacement, null);

      const fakeDisp = {
        job: {},
        waiting: { id: 2, reject: () => {} },
        worker: { terminate: () => { termMain++; } },
        replacement: { terminate: () => { termRepl++; } },
        activeEditor: {},
      };
      Transcript.prototype.dispose.call(fakeDisp);
      assert.equal(termMain, 2);
      assert.equal(termRepl, 2);
      assert.equal(fakeDisp.job, null);
      assert.equal(fakeDisp.waiting, null);
      assert.equal(fakeDisp.activeEditor, null);

      const fakeAsk = {
        requests: 0,
        waiting: null,
        replacement: null,
        worker: { postMessage: () => { throw new Error('DataCloneError'); } },
        _hire: () => { throw new Error('should not hire'); },
      };
      await assert.rejects(() => Transcript.prototype._ask.call(fakeAsk, { type: 'piece' }, () => {}), /DataCloneError/);
      assert.equal(fakeAsk.waiting, null, 'sync postMessage throw must clear waiting');

      // wave6: _rest(false) terminates stale replacement before hiring a new one
      Object.defineProperty(globalThis.navigator, 'onLine', { value: true, configurable: true });
      let staleReplTerminated = 0;
      let pinged = 0;
      const fakeRestOnline = {
        job: {},
        waiting: null,
        worker: { terminate() {} },
        replacement: { terminate() { staleReplTerminated++; } },
        _hire: () => ({ postMessage(msg) { if (msg.type === 'ping') pinged++; }, terminate() {} }),
      };
      Transcript.prototype._rest.call(fakeRestOnline, false);
      assert.equal(staleReplTerminated, 1, '_rest(false) must terminate stale replacement');
      assert.equal(pinged, 1);

      // wave6: _hire() ignores null message, terminates worker on error & messageerror
      const origWorker = globalThis.Worker;
      const listenersByWorker = [];
      globalThis.Worker = class FakeWorker {
        constructor() {
          this.listeners = new Map();
          this.terminated = 0;
          listenersByWorker.push(this);
        }
        addEventListener(type, fn) {
          if (!this.listeners.has(type)) this.listeners.set(type, []);
          this.listeners.get(type).push(fn);
        }
        emit(type, ev) {
          for (const fn of this.listeners.get(type) || []) fn(ev);
        }
        terminate() { this.terminated++; }
      };
      try {
        const fakeCtx = { worker: null, replacement: null, waiting: null };
        const w1 = Transcript.prototype._hire.call(fakeCtx);
        fakeCtx.worker = w1;
        let rejErr = null;
        fakeCtx.waiting = { id: 1, reject: (e) => { rejErr = e; }, resolve() {}, onProgress() {} };
        w1.emit('message', { data: null });
        w1.emit('message', { data: 'bad' });
        assert.equal(rejErr, null, 'null/non-object messages must be ignored');
        w1.emit('messageerror', { preventDefault() {} });
        assert.ok(rejErr instanceof Error && /could not be read/i.test(rejErr.message));
        assert.equal(w1.terminated, 1, 'messageerror must terminate worker');
        assert.equal(fakeCtx.worker, null);

        const w2 = Transcript.prototype._hire.call(fakeCtx);
        fakeCtx.worker = w2;
        let rejErr2 = null;
        fakeCtx.waiting = { id: 2, reject: (e) => { rejErr2 = e; }, resolve() {}, onProgress() {} };
        w2.emit('error', { message: 'boom', preventDefault() {} });
        assert.ok(rejErr2 instanceof Error && /boom/.test(rejErr2.message));
        assert.equal(w2.terminated, 1, 'error must terminate worker');
        assert.equal(fakeCtx.worker, null);
      } finally {
        globalThis.Worker = origWorker;
      }
    } finally {
      if (origOnLine) Object.defineProperty(globalThis.navigator, 'onLine', origOnLine);
      else delete globalThis.navigator.onLine;
    }
  }

  // Round 2 regression: colliding rounded-ms cue boundaries must never exceed duration.
  {
    const cues = subtitleCues([
      { text: 'A.', start: 0.1, end: 0.1004, language: 'en' },
      { text: 'B.', start: 0.1004, end: 0.1008, language: 'en' },
      { text: 'C.', start: 0.1008, end: 0.2, language: 'en' },
    ], 0.2);
    assert.equal(cues.length, 3);
    assert.equal(cues[0].startMs, 100);
    assert.equal(cues[0].endMs, 101);
    assert.equal(cues[1].startMs, 101);
    assert.equal(cues[1].endMs, 102);
    assert.equal(cues[2].startMs, 102);
    assert.equal(cues[2].endMs, 200);
    for (let i = 0; i < cues.length; i++) {
      assert.ok(cues[i].endMs <= 200, `cue ${i} endMs ${cues[i].endMs} exceeded 200 ms`);
      assert.ok(cues[i].endMs > cues[i].startMs);
      if (i > 0) assert.ok(cues[i].startMs >= cues[i - 1].endMs);
    }

    // Extreme collision right at EOF (many cues packed inside 2 ms) still stays <= maxEnd.
    const packed = subtitleCues(Array.from({ length: 10 }, (_, k) => ({
      text: `W${k}.`, start: 0.199, end: 0.2, language: 'en',
    })), 0.2);
    for (const cue of packed) assert.ok(cue.endMs <= 200 && cue.endMs > cue.startMs);

    // Sub-millisecond positive duration must not disable the EOF cap (was endMs: 800).
    const tiny = subtitleCues([{ text: 'Hi.', start: 0, end: 0.0004, language: 'en' }], 0.0004);
    assert.deepEqual(tiny, [{ startMs: 0, endMs: 1, text: 'Hi.' }]);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await checkTranscript();
  console.log('transcript-check: all passed');
}
