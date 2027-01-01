// Shared DSP invariant and parser mutation-fuzzing helpers for Podcare, Stemmer, and Samplay.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';

/**
 * Deterministic Mulberry32 PRNG returning floats in [0, 1).
 * @param {number} [seed]
 * @returns {() => number}
 */
export function makeSeededRng(seed = 0x5eed1234) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Extracts planar Float32Array channels from either an array of typed arrays,
 * a single Float32Array, or an AudioBuffer-like object. Throws if an unsupported
 * output shape or non-Float32Array channel entry would be silently ignored.
 * @param {any} output
 * @param {string} ctxLabel
 * @param {boolean} allowEmpty
 * @returns {Float32Array[]}
 */
function extractChannels(output, ctxLabel, allowEmpty) {
  if (output == null) {
    assert.ok(allowEmpty, `${ctxLabel}: returned ${String(output)} (expected channel data)`);
    return [];
  }
  if (output instanceof Float32Array) return [output];
  if (Array.isArray(output)) {
    for (let i = 0; i < output.length; i++) {
      assert.ok(output[i] instanceof Float32Array, `${ctxLabel}: output[${i}] must be a Float32Array`);
    }
    assert.ok(allowEmpty || output.length > 0, `${ctxLabel}: returned empty channel array`);
    return output;
  }
  if (Array.isArray(output.channels)) {
    for (let i = 0; i < output.channels.length; i++) {
      assert.ok(output.channels[i] instanceof Float32Array, `${ctxLabel}: output.channels[${i}] must be a Float32Array`);
    }
    assert.ok(allowEmpty || output.channels.length > 0, `${ctxLabel}: returned empty output.channels`);
    return output.channels;
  }
  if (typeof output.numberOfChannels === 'number' && typeof output.getChannelData === 'function') {
    assert.ok(allowEmpty || output.numberOfChannels > 0, `${ctxLabel}: returned 0 channels`);
    return Array.from({ length: output.numberOfChannels }, (_, i) => output.getChannelData(i));
  }
  assert.fail(`${ctxLabel}: unsupported audio output shape (${typeof output})`);
}

/**
 * Verifies core audio invariants across sample rates, channel layouts, and edge buffers.
 * `runFn({ channels, sr, length, label })` must return channel arrays, a Float32Array,
 * or an AudioBuffer-like object.
 *
 * @param {string} name
 * @param {(input: { channels: Float32Array[], sr: number, length: number, label: string }) => any} runFn
 * @param {{
 *   sampleRates?: number[],
 *   channels?: number[],
 *   maxAbs?: number,
 *   checkBypass?: (input: { channels: Float32Array[], sr: number, length: number }) => any,
 *   allowNaNInput?: boolean,
 *   requireFiniteOnPoison?: boolean,
 * }} [options]
 */
export function checkAudioInvariants(name, runFn, {
  sampleRates = [16000, 44100, 48000, 96000],
  channels = [1, 2],
  maxAbs = 1e4,
  checkBypass,
  allowNaNInput = true,
  requireFiniteOnPoison = false,
} = {}) {
  const rng = makeSeededRng(0x5eed1234);
  const makeTone = (chCount, length, sr) => Array.from({ length: chCount }, (_, c) => {
    const buf = new Float32Array(length);
    const freq = 220 * (c + 1);
    for (let i = 0; i < length; i++) {
      buf[i] = 0.25 * Math.sin((2 * Math.PI * freq * i) / sr) + 0.05 * (rng() * 2 - 1);
    }
    return buf;
  });

  const assertFiniteBounded = (output, ctxLabel, allowEmpty = false) => {
    const outChannels = extractChannels(output, `${name} [${ctxLabel}]`, allowEmpty);
    for (let c = 0; c < outChannels.length; c++) {
      const ch = outChannels[c];
      for (let i = 0; i < ch.length; i++) {
        const v = ch[i];
        assert.ok(Number.isFinite(v), `${name} [${ctxLabel}] ch${c}[${i}] must be finite (got ${v})`);
        assert.ok(Math.abs(v) <= maxAbs, `${name} [${ctxLabel}] ch${c}[${i}] exceeds ${maxAbs} (got ${v})`);
      }
    }
  };

  for (const sr of sampleRates) {
    for (const chCount of channels) {
      const cases = [
        ['sine', makeTone(chCount, Math.min(2048, Math.max(256, Math.round(sr * 0.04))), sr)],
        ['silence', Array.from({ length: chCount }, () => new Float32Array(512))],
        ['short-64', makeTone(chCount, 64, sr)],
        ['sample-1', makeTone(chCount, 1, sr)],
        ['empty-0', Array.from({ length: chCount }, () => new Float32Array(0))],
      ];
      for (const [label, inputChannels] of cases) {
        const input = {
          channels: inputChannels.map((ch) => ch.slice()),
          sr,
          length: inputChannels[0]?.length ?? 0,
          label,
        };
        const out = runFn(input);
        assertFiniteBounded(out, `${sr}Hz/${chCount}ch/${label}`, label === 'empty-0');
      }
    }
  }

  if (allowNaNInput) {
    const poisoned = [Float32Array.of(0, NaN, Infinity, -Infinity, 0.25, -0.25, 0, 0)];
    const poisonOut = runFn({ channels: poisoned, sr: 48000, length: poisoned[0].length, label: 'non-finite' });
    if (requireFiniteOnPoison) {
      assertFiniteBounded(poisonOut, '48000Hz/1ch/non-finite', false);
    }
  }

  if (typeof checkBypass === 'function') {
    const srcChannels = makeTone(Math.max(1, channels[0]), 1024, sampleRates[0]);
    const refChannels = srcChannels.map((ch) => ch.slice());
    const out = checkBypass({ channels: srcChannels.map((ch) => ch.slice()), sr: sampleRates[0], length: 1024 });
    const outChannels = extractChannels(out, `${name} [bypass]`, false);
    assert.equal(outChannels.length, refChannels.length, `${name} [bypass] channel count mismatch`);
    for (let c = 0; c < refChannels.length; c++) {
      assert.equal(outChannels[c].length, refChannels[c].length, `${name} [bypass] ch${c} length mismatch`);
      for (let i = 0; i < refChannels[c].length; i++) {
        assert.equal(outChannels[c][i], refChannels[c][i], `${name} [bypass] ch${c}[${i}] must be bit-transparent`);
      }
    }
  }
}

/**
 * Deterministically mutates a corpus of Uint8Array or string inputs and runs `parseFn`
 * to verify parsers never hang or throw non-Error exceptions.
 *
 * @param {string} name
 * @param {(input: any) => any} parseFn
 * @param {Array<Uint8Array | string>} corpus
 * @param {{ iterations?: number, seed?: number, allowThrow?: boolean, maxMs?: number }} [options]
 */
export function fuzzParser(name, parseFn, corpus, {
  iterations = 128,
  seed = 0x12345678,
  allowThrow = true,
  maxMs = 5000,
} = {}) {
  assert.ok(Array.isArray(corpus) && corpus.length > 0, `${name}: corpus must be non-empty`);
  const rng = makeSeededRng(seed);
  const start = performance.now();
  const extremeBytes = [0x00, 0x01, 0x7f, 0x80, 0xfe, 0xff];

  const mutateBytes = (src, step) => {
    const copy = Uint8Array.from(src);
    const mode = step % 5;
    if (mode === 0 && copy.length > 0) {
      // Bit flip
      const idx = Math.floor(rng() * copy.length);
      copy[idx] ^= 1 << Math.floor(rng() * 8);
      return copy;
    }
    if (mode === 1 && copy.length > 0) {
      // Truncate
      const len = Math.floor(rng() * copy.length);
      return copy.subarray(0, len);
    }
    if (mode === 2 && copy.length > 0) {
      // Extreme header byte
      const idx = Math.floor(rng() * Math.min(copy.length, 64));
      copy[idx] = extremeBytes[Math.floor(rng() * extremeBytes.length)];
      return copy;
    }
    if (mode === 3) {
      // Zero-fill slice
      if (copy.length === 0) return copy;
      const from = Math.floor(rng() * copy.length);
      const to = Math.min(copy.length, from + 1 + Math.floor(rng() * 16));
      copy.fill(0, from, to);
      return copy;
    }
    // Random splice / extension
    const extra = new Uint8Array(Math.floor(rng() * 16));
    for (let i = 0; i < extra.length; i++) extra[i] = Math.floor(rng() * 256);
    const out = new Uint8Array(copy.length + extra.length);
    const cut = copy.length ? Math.floor(rng() * copy.length) : 0;
    out.set(copy.subarray(0, cut), 0);
    out.set(extra, cut);
    out.set(copy.subarray(cut), cut + extra.length);
    return out;
  };

  const mutateString = (src, step) => {
    const mode = step % 5;
    if (mode === 0 && src.length > 0) {
      const idx = Math.floor(rng() * src.length);
      return src.slice(0, idx) + String.fromCharCode(Math.floor(rng() * 128)) + src.slice(idx + 1);
    }
    if (mode === 1) {
      return src.slice(0, Math.floor(rng() * (src.length + 1)));
    }
    if (mode === 2) {
      return `${src}${'\0\u202E\uD800'.charAt(Math.floor(rng() * 3))}`;
    }
    if (mode === 3) {
      return src.repeat(Math.min(8, 1 + Math.floor(rng() * 4)));
    }
    return ` ${src.trim()} `;
  };

  for (let i = 0; i < iterations; i++) {
    assert.ok(performance.now() - start < maxMs, `${name}: fuzzer exceeded ${maxMs} ms budget at iter ${i}`);
    const base = corpus[i % corpus.length];
    const modeStep = Math.floor(i / corpus.length);
    const sample = base instanceof Uint8Array ? mutateBytes(base, modeStep) : mutateString(String(base), modeStep);
    try {
      parseFn(sample);
    } catch (err) {
      if (!allowThrow) {
        assert.fail(`${name}: threw unexpectedly at iter ${i}: ${err?.message || err}`);
      }
      assert.ok(err instanceof Error, `${name}: threw non-Error value at iter ${i}: ${String(err)}`);
    }
    assert.ok(performance.now() - start < maxMs, `${name}: fuzzer exceeded ${maxMs} ms budget after iter ${i}`);
  }
}
