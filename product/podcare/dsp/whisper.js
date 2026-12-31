// Multilingual Whisper base. One 30 s encoder window per piece and a
// cached greedy decoder. Everything, including word alignment, runs here.
import { realTransform } from './core.js';
import { melBands } from './speech-mel.js';
import { timedWords } from './timed-text.js';
import { disposeOutputs, disposeTensor, ort } from './ort-session.js';

const FFT = 400;
const FRAMES = 3000;
const STEPS = FRAMES / 2;
const HOP = 160;
const bands = melBands(FFT);
const taper = Float64Array.from({ length: FFT }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / FFT));

export function whisperFeatures(audio) {
  // Reflect the head, pad the end with silence. A periodic Hann window,
  // no pre-emphasis and a single 80 dB log-power range for all bands.
  const fft = realTransform(FFT);
  const x = new Float64Array(FFT), spectrum = new Float64Array(FFT + 2);
  const power = new Float64Array(FFT / 2 + 1);
  const out = new Float32Array(FRAMES * bands.length).fill(-10);
  let peak = -10;
  for (let t = 0; t < FRAMES && t * HOP - FFT / 2 < audio.length; t++) {
    for (let i = 0; i < FFT; i++) {
      const index = Math.abs(t * HOP + i - FFT / 2);
      x[i] = index < audio.length ? taper[i] * audio[index] : 0;
    }
    fft.forward(x, spectrum);
    for (let k = 0; k < power.length; k++) power[k] = spectrum[2 * k] ** 2 + spectrum[2 * k + 1] ** 2;
    for (let b = 0; b < bands.length; b++) {
      const { first, weights } = bands[b];
      let sum = 0;
      for (let j = 0; j < weights.length; j++) sum += weights[j] * power[first + j];
      const value = Math.log10(Math.max(1e-10, sum));
      peak = Math.max(peak, value);
      out[b * FRAMES + t] = value;
    }
  }
  for (let i = 0; i < out.length; i++) out[i] = (Math.max(peak - 8, out[i]) + 4) / 4;
  return out;
}

export function readVocabulary(buffer) {
  const tokens = [];
  for (let p = 0; p < buffer.length;) {
    const size = buffer[p++];
    tokens.push(buffer.subarray(p, p + size));
    p += size;
  }
  if (tokens.length !== 50257) throw new Error('Invalid vocabulary');
  return tokens;
}

function maximum(row, start, end) {
  let best = start;
  for (let i = start + 1; i < end; i++) if (row[i] > row[best]) best = i;
  return best;
}

function logProbability(row, index) {
  const peak = row[maximum(row, 0, row.length)];
  let sum = 0;
  for (let i = 0; i < row.length; i++) sum += Math.exp(row[i] - peak);
  return row[index] - peak - Math.log(sum);
}

// Suppress runaway loops on music or noise, without dropping ordinary
// repetitions and stutters. Keep one copy of a repeated long phrase.
function loopSize(ids) {
  for (let n = 1; n <= 24; n++) {
    const reach = Math.max(n * 2, 8);
    if (ids.length < n + reach) continue;
    let i = ids.length - 1;
    while (i >= ids.length - reach && ids[i] === ids[i - n]) i--;
    if (i < ids.length - reach) return reach;
  }
  return 0;
}

// Cross-attention distributions come from the same decoding pass as
// the words. Keep only the trained alignment heads and the actual audio.
function attention(out, heads, length) {
  return heads.map(([layer, head]) => {
    const tensor = out['cross_attentions.' + layer];
    const offset = ((head + 1) * tensor.dims[2] - 1) * STEPS;
    return tensor.data.slice(offset, offset + length);
  });
}

/** Normalize across tokens for each head, remove isolated peaks with
 * a 7-frame median and find the monotone path by dynamic time warping. */
export function alignTokens(rows) {
  const n = rows.length, heads = rows[0].length, m = rows[0][0].length;
  const scores = new Float32Array(n * m);
  const window = new Float32Array(7);
  for (let h = 0; h < heads; h++) {
    for (let j = 0; j < m; j++) {
      let sum = 0, squares = 0;
      for (let i = 0; i < n; i++) {
        const a = rows[i][h][j];
        sum += a;
        squares += a * a;
      }
      const mean = sum / n;
      const scale = 1 / Math.sqrt(Math.max(1e-14, squares / n - mean * mean));
      for (let i = 0; i < n; i++) rows[i][h][j] = (rows[i][h][j] - mean) * scale;
    }
    for (let i = 0; i < n; i++) {
      const data = rows[i][h];
      for (let j = 0; j < m; j++) {
        for (let k = 0; k < 7; k++) window[k] = data[Math.max(0, Math.min(m - 1, j + k - 3))];
        scores[i * m + j] += window.sort()[3];
      }
    }
  }
  const path = new Uint8Array(scores.length);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < m; j++) {
      if (!i && !j) continue;
      const k = i * m + j;
      const left = j ? scores[k - 1] : -Infinity;
      const up = i ? scores[k - m] : -Infinity;
      const diag = i && j ? scores[k - m - 1] : -Infinity;
      const best = Math.max(left, up, diag);
      scores[k] += best;
      path[k] = diag === best ? 3 : left === best ? 1 : 2;
    }
  }
  const times = new Float64Array(n);
  for (let i = n - 1, j = m - 1; i || j;) {
    const step = path[i * m + j];
    if (step & 2) times[i--] = j * 0.02;
    if (step & 1) j--;
  }
  return times;
}

export function decodeWords(tokens, ids, times, language) {
  const decoder = new TextDecoder();
  const pieces = [];
  let from = 0;
  for (let i = 0; i < ids.length; i++) {
    // A length limit or loop guard may stop between two bytes of a
    // character. Discard an unfinished suffix instead of emitting U+FFFD.
    const text = decoder.decode(tokens[ids[i]], { stream: true });
    if (!text) continue;
    pieces.push({ text, start: times[from], end: times[i + 1] });
    from = i + 1;
  }
  return timedWords(pieces, language);
}

export async function recognizeWhisper(model, audio, requested) {
  const { encoder, decoder, config, tokens } = model;
  const frames = Math.min(STEPS, Math.ceil(audio.length / (HOP * 2)));
  const input = new ort.Tensor('float32', whisperFeatures(audio), [1, bands.length, FRAMES]);
  let encOut;
  try {
    encOut = await encoder.run({ input_features: input });
  } finally {
    disposeTensor(input);
  }
  const { last_hidden_state } = encOut;
  disposeOutputs(encOut, [last_hidden_state]);
  const feed = { encoder_hidden_states: last_hidden_state, use_cache_branch: new ort.Tensor('bool', Uint8Array.of(0), [1]) };
  const keys = decoder.inputNames.filter(k => k.startsWith('past_key_values.'));
  try {
    for (const key of keys) feed[key] = new ort.Tensor('float32', new Float32Array(0), [1, 8, 0, 64]);

    // On subsequent calls use the original encoder keys and update only
    // the decoder cache. Each call then has just one new token to process.
    async function next(sequence) {
      const inputIds = new ort.Tensor('int64', BigInt64Array.from(sequence, BigInt), [1, sequence.length]);
      feed.input_ids = inputIds;
      let out;
      try {
        out = await decoder.run(feed);
      } finally {
        delete feed.input_ids;
        disposeTensor(inputIds);
      }
      const isCached = Boolean(feed.use_cache_branch.data[0]);
      const stale = new Set();
      for (const key of keys) {
        if (!isCached || key.includes('.decoder.')) {
          const prev = feed[key];
          const present = out[key.replace('past_key_values.', 'present.')];
          feed[key] = present;
          if (prev && prev !== present) stale.add(prev);
        }
      }
      for (const live of Object.values(feed)) stale.delete(live);
      for (const tensor of stale) disposeTensor(tensor);
      feed.use_cache_branch.data[0] = 1;
      return out;
    }

    const firstOut = await next([config.decoder_start_token_id]);
    let languageId, language, silence;
    const languages = config.lang_to_id;
    try {
      const first = firstOut.logits.data;
      languageId = requested === 'auto'
        ? maximum(first, config.decoder_start_token_id + 1, config.decoder_start_token_id + 1 + Object.keys(languages).length)
        : languages['<|' + requested + '|>'];
      if (!languageId) throw new Error('Unknown language');
      language = Object.keys(languages).find(k => languages[k] === languageId).slice(2, -2);
      silence = Math.exp(logProbability(first, config.no_timestamps_token_id - 1));
    } finally {
      disposeOutputs(firstOut, Object.values(feed));
    }
    let prompt = [languageId, config.task_to_id.transcribe, config.no_timestamps_token_id];
    const ids = [], rows = [];
    let confidence = 0;
    const limit = Math.min(config.max_length - 5, Math.ceil(12 + audio.length / 800));
    for (let i = 0; i <= limit; i++) {
      const out = await next(prompt);
      let token;
      try {
        rows.push(attention(out, config.alignment_heads, frames));
        const logits = out.logits.data.subarray((prompt.length - 1) * out.logits.dims[2], prompt.length * out.logits.dims[2])
          .subarray(0, config.eos_token_id + 1);
        for (const id of config.suppress_tokens) if (id < logits.length) logits[id] = -Infinity;
        if (!i) for (const id of config.begin_suppress_tokens) logits[id] = -Infinity;
        token = maximum(logits, 0, logits.length);
        if (token === config.eos_token_id || i === limit) break;
        ids.push(token);
        confidence += logProbability(logits, token);
      } finally {
        disposeOutputs(out, Object.values(feed));
      }
      const loop = loopSize(ids);
      if (loop) {
        ids.length -= loop;
        rows.length = ids.length + 1;
        break;
      }
      prompt = [token];
    }
    if (!ids.length || (silence > 0.6 && confidence / ids.length < -1)) return { language, words: [] };
    return { language, words: decodeWords(tokens, ids, alignTokens(rows), language) };
  } finally {
    disposeOutputs(feed);
  }
}
