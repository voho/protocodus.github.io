// Static checks for the local transcript models and language-dependent
// behavior. Browser tests separately run real inference and downloads.
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { LANGUAGES, MODELS, downloadBytes, recognizer, RUNTIME_SIZE } from '../../product/podcare/dsp/languages.js';
import { openWhisperSessions, quietCut, recognitionWindow, transcribePiece, transcriptQueue } from '../../product/podcare/dsp/transcribe-worker.js';
import { readCharacters, timedWords } from '../../product/podcare/dsp/timed-text.js';
import { alignTokens, decodeWords, readVocabulary, whisperFeatures } from '../../product/podcare/dsp/whisper.js';
import { searchable, subtitles } from '../../product/podcare/transcript.js';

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

export async function checkTranscript() {
  await checkModels();
  await checkPartialLoad();
  await checkOfflineRetry();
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
}
