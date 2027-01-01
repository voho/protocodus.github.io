// Rectified-flow pingpong sampler, deterministic seeded noise, and audio post-processing.
export const LATENT_CHANNELS = 64;
export const LATENT_STEPS = 256;
export const DOWNSAMPLING_RATIO = 2048;
export const SR = 44100;

/** Deterministic PRNG (mulberry32). */
export function createRng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Standard normal samples using Box-Muller transform. */
export function randn(count, rng) {
  const out = new Float32Array(count);
  for (let i = 0; i < count; i += 2) {
    let u1 = rng();
    while (u1 <= 1e-12) u1 = rng();
    const u2 = rng();
    const r = Math.sqrt(-2 * Math.log(u1));
    const theta = 2 * Math.PI * u2;
    out[i] = r * Math.cos(theta);
    if (i + 1 < count) out[i + 1] = r * Math.sin(theta);
  }
  return out;
}

const MAX_SEED = 999999999;

/**
 * Generates fresh non-zero 32-bit random seeds.
 */
export function randomSeeds(count = 4) {
  const arr = new Uint32Array(count);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < count; i++) arr[i] = (Math.random() * 0xffffffff) >>> 0;
  }
  return Array.from(arr, (n) => (n % MAX_SEED) + 1);
}

/** Validates an optional seed string (blank = random, integer 1..999999999). */
export function parseSeedInput(raw) {
  const cleaned = String(raw ?? '').trim().replace(/^#/, '');
  if (!cleaned) return { seed: null, error: '' };
  if (!/^\d+$/.test(cleaned)) return { seed: null, error: 'Seed must be a whole number (1–999999999).' };
  const n = Number(cleaned);
  if (!Number.isSafeInteger(n) || n < 1 || n > MAX_SEED) {
    return { seed: null, error: 'Seed must be between 1 and 999999999.' };
  }
  return { seed: n, error: '' };
}

/** Returns deterministic consecutive seeds when `baseSeed` is set, else fresh random seeds. */
export function resolveSeeds(count = 4, baseSeed = null) {
  if (baseSeed === null || baseSeed === undefined) return randomSeeds(count);
  return Array.from({ length: count }, (_, i) => ((baseSeed - 1 + i) % MAX_SEED) + 1);
}

/**
 * Exact LogSNRShift(rate=0, anchor=-6.2, end=2.0) schedule used by Stable Audio Open Small.
 */
export function pingpongSchedule(steps = 8) {
  if (!Number.isFinite(steps) || steps < 1) return new Float32Array(0);
  const count = Math.floor(steps);
  const tt = new Float32Array(count + 1);
  for (let i = 0; i <= count; i++) {
    const tLin = 1 - i / count;
    if (tLin <= 0) {
      tt[i] = 0;
    } else if (tLin >= 1) {
      tt[i] = 1;
    } else {
      const logsnr = 2.0 - tLin * 8.2;
      tt[i] = 1 / (1 + Math.exp(logsnr));
    }
  }
  tt[0] = 1.0;
  tt[count] = 0.0;
  return tt;
}

/** Mixes a finished latent with noise as the model expects at level `t`: 0 keeps the latent, 1 is only noise. */
export function addNoise(latent, noise, t) {
  const n = noise.length;
  const out = new Float32Array(n);
  const keep = 1 - t;
  for (let i = 0; i < n; i++) out[i] = keep * latent[i] + t * noise[i];
  return out;
}

/**
 * Single pingpong step:
 *   den = x - tCurr * v
 *   out = (1 - tNext) * den + tNext * noise   (or den when tNext == 0)
 */
export function pingpongStep(x, v, tCurr, tNext, noise) {
  const out = new Float32Array(x.length);
  const keep = 1 - tNext;
  for (let i = 0; i < x.length; i++) {
    const den = x[i] - tCurr * v[i];
    out[i] = tNext > 0 ? keep * den + tNext * noise[i] : den;
  }
  return out;
}

/** Computes how many latent frames are needed to decode `seconds` of audio cleanly. */
export function latentLengthForSeconds(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return 4;
  const needed = Math.ceil((seconds * SR) / DOWNSAMPLING_RATIO) + 2;
  return Math.max(4, Math.min(LATENT_STEPS, needed));
}

// Latent steps the decoder hears to either side of the one it renders. With 10 the pieces match an uncut render
// to 1e-6 (measured on ONNX Runtime's CPU provider, 2026-12-30); with 8 the error is -64 dB.
const DECODER_REACH = 10;

/**
 * Cuts a latent into overlapping windows of `size` steps, because the decoder's memory grows by 16 MB for every step
 * it renders at once. Each renders `start`-`end` from the window `first`, `length`.
 */
export function decodePieces(latlen, size) {
  if (!Number.isFinite(latlen) || latlen <= 0) return [];
  const total = Math.floor(latlen);
  const winSize = Number.isFinite(size) && size > 0 ? Math.max(2 * DECODER_REACH + 1, Math.floor(size)) : total;
  if (total <= winSize) return [{ first: 0, length: total, start: 0, end: total }];
  const pieces = [];
  for (let start = 0; start < total;) {
    // Every window has the same length, so the graphics card reuses one set of shaders and buffers.
    const first = Math.max(0, Math.min(total - winSize, start - DECODER_REACH));
    const end = first + winSize === total ? total : first + winSize - DECODER_REACH;
    pieces.push({ first, length: winSize, start, end });
    start = end;
  }
  return pieces;
}

/** Slices `latlen` steps from `start` out of a `[1, 64, 256]` channel-first latent. */
export function sliceLatent(latent, latlen, start = 0, channels = LATENT_CHANNELS, fullLen = LATENT_STEPS) {
  if (latlen >= fullLen) return latent;
  const out = new Float32Array(channels * latlen);
  for (let c = 0; c < channels; c++) {
    const srcOff = c * fullLen + start;
    out.set(latent.subarray(srcOff, srcOff + latlen), c * latlen);
  }
  return out;
}

/** Estimates 4x inter-sample true peak using Catmull-Rom cubic interpolation near hot peaks. */
export function estimateTruePeak(channel, knownSamplePeak) {
  const n = channel.length;
  let samplePeak = 0;
  let hasNonFinite = false;
  if (Number.isFinite(knownSamplePeak) && knownSamplePeak >= 0) {
    samplePeak = knownSamplePeak;
  } else {
    for (let i = 0; i < n; i++) {
      const a = Math.abs(channel[i]);
      if (a > samplePeak) {
        if (a === Infinity) hasNonFinite = true;
        else samplePeak = a;
      } else if (a !== a) {
        hasNonFinite = true;
      }
    }
  }
  if (n < 4 || samplePeak < 1e-5) return samplePeak;

  let truePeak = samplePeak;
  const gate = samplePeak * 0.6;
  const limit = n - 2;
  if (hasNonFinite) {
    for (let i = 1; i < limit; i++) {
      const s1 = channel[i];
      const s2 = channel[i + 1];
      if (Math.abs(s1) < gate && Math.abs(s2) < gate) continue;
      const s0 = channel[i - 1];
      const s3 = channel[i + 2];
      if (!Number.isFinite(s0) || !Number.isFinite(s1) || !Number.isFinite(s2) || !Number.isFinite(s3)) continue;
      const p25 = Math.abs((-9 * s0 + 111 * s1 + 29 * s2 - 3 * s3) * 0.0078125);
      const p50 = Math.abs((-s0 + 9 * s1 + 9 * s2 - s3) * 0.0625);
      const p75 = Math.abs((-3 * s0 + 29 * s1 + 111 * s2 - 9 * s3) * 0.0078125);
      if (p25 > truePeak && p25 !== Infinity) truePeak = p25;
      if (p50 > truePeak && p50 !== Infinity) truePeak = p50;
      if (p75 > truePeak && p75 !== Infinity) truePeak = p75;
    }
  } else {
    for (let i = 1; i < limit; i++) {
      const s1 = channel[i];
      const s2 = channel[i + 1];
      if (Math.abs(s1) < gate && Math.abs(s2) < gate) continue;
      const s0 = channel[i - 1];
      const s3 = channel[i + 2];
      const p25 = Math.abs((-9 * s0 + 111 * s1 + 29 * s2 - 3 * s3) * 0.0078125);
      const p50 = Math.abs((-s0 + 9 * s1 + 9 * s2 - s3) * 0.0625);
      const p75 = Math.abs((-3 * s0 + 29 * s1 + 111 * s2 - 9 * s3) * 0.0078125);
      if (p25 > truePeak) truePeak = p25;
      if (p50 > truePeak) truePeak = p50;
      if (p75 > truePeak) truePeak = p75;
    }
  }
  return truePeak;
}

const TARGET_PEAK = 0.944; // -0.5 dBFS
const HOT_PEAK = 0.98;
const QUIET_PEAK = 0.5;
const SILENCE_FLOOR = 1e-4;
const MAX_BOOST_GAIN = 8.0; // +18.06 dB cap prevents blowing up near-silent hiss

/** Variation starting steps for "Generate similar" (default: balanced = 5, 3 steps). */
export const SIMILAR_STRENGTHS = {
  subtle: 6,   // 2 steps (~51% noise) — closest to source
  balanced: 5, // 3 steps (~75% noise) — default
  loose: 4,    // 4 steps (~89% noise) — more variation
};

export function resolveSimilarStep(strength) {
  return SIMILAR_STRENGTHS[strength] ?? SIMILAR_STRENGTHS.balanced;
}

/** Computes an adaptive equal-power loop crossfade length (8–35 ms) scaled to duration. */
export function adaptiveLoopXfadeMs(seconds) {
  const s = Number.isFinite(seconds) && seconds > 0 ? seconds : 2;
  return Math.max(8, Math.min(35, Math.round(s * 15)));
}

/**
 * Linked per-sample peak cap for crossfade overlap regions so coherent in-phase sums
 * (up to +3 dB at theta=pi/4) never clip while preserving exact stereo L/R balance.
 */
function capOverlapPeak(channels, len, ceil = TARGET_PEAK) {
  for (let i = 0; i < len; i++) {
    let peak = 0;
    for (let c = 0; c < channels.length; c++) {
      const v = channels[c][i];
      if (!Number.isFinite(v)) { channels[c][i] = 0; continue; }
      const a = v < 0 ? -v : v;
      if (a > peak) peak = a;
    }
    if (peak > ceil) {
      const gain = ceil / peak;
      for (let c = 0; c < channels.length; c++) channels[c][i] *= gain;
    }
  }
}

/**
 * Applies an equal-power loop wrap crossfade preserving exact frame count `N`.
 * When `extraTail` (length >= xfade) is provided, blends post-bar tail over the start
 * (cos² + sin² = 1, zero downbeat shift, continuous across both wrap and crossfade end)
 * with linked peak limiting against coherent in-phase clipping.
 * Otherwise applies a smooth cosine seam bridge across the final `xfade` frames.
 */
export function makeSeamlessLoop(channels, sr = SR, { extraTail = null, xfadeMs } = {}) {
  if (!channels?.length || !channels[0]?.length) {
    return channels.map((ch) => new Float32Array(ch.length));
  }
  const n = channels[0].length;
  if (n < 2) {
    return channels.map((ch) => {
      const out = ch.slice();
      for (let i = 0; i < out.length; i++) {
        if (!Number.isFinite(out[i])) out[i] = 0;
      }
      return out;
    });
  }
  const safeSr = Number.isFinite(sr) && sr > 0 ? sr : SR;
  const effMs = Number.isFinite(xfadeMs) && xfadeMs >= 0 ? xfadeMs : adaptiveLoopXfadeMs(n / safeSr);
  const xfade = Math.min(n, Math.max(2, Math.min(Math.round((effMs / 1000) * safeSr), Math.floor(n / 4))));
  const hasTail = extraTail && extraTail.length === channels.length && extraTail.every((t) => t.length >= xfade);

  const outputs = channels.map((ch, c) => {
    const out = ch.slice();
    for (let i = 0; i < out.length; i++) {
      if (!Number.isFinite(out[i])) out[i] = 0;
    }
    if (hasTail) {
      const tail = extraTail[c];
      for (let i = 0; i < xfade; i++) {
        const theta = (Math.PI * 0.5 * i) / xfade;
        const tv = Number.isFinite(tail[i]) ? tail[i] : 0;
        out[i] = tv * Math.cos(theta) + out[i] * Math.sin(theta);
      }
    } else {
      const gap = out[out.length - 1] - out[0];
      for (let i = 0; i < xfade; i++) {
        const w = 0.5 - 0.5 * Math.cos((Math.PI * (i + 1)) / xfade);
        const v = out[out.length - xfade + i] - gap * w;
        out[out.length - xfade + i] = v > TARGET_PEAK ? TARGET_PEAK : v < -TARGET_PEAK ? -TARGET_PEAK : v;
      }
    }
    return out;
  });
  if (hasTail) capOverlapPeak(outputs, xfade, TARGET_PEAK);
  return outputs;
}

/** Computes exact-length processed audio plus a tiny optional loop crossfade patch (~3–14 KB). */
export function postprocessWithLoop(rawStereo, targetFrames, channelsMode = 'stereo', sr = SR, xfadeMs) {
  const safeSr = Number.isFinite(sr) && sr > 0 ? sr : SR;
  const frames = Number.isFinite(targetFrames) && targetFrames > 0 ? Math.floor(targetFrames) : 0;
  const base = postprocessCore(rawStereo, frames, channelsMode, safeSr);
  const channels = base.channels;
  if (frames < 2) return { channels, loopPatch: null };
  const decodedLen = Math.floor(rawStereo.length / 2);
  const effMs = Number.isFinite(xfadeMs) && xfadeMs >= 0 ? xfadeMs : adaptiveLoopXfadeMs(frames / safeSr);
  const xfade = Math.min(frames, Math.max(2, Math.min(Math.round((effMs / 1000) * safeSr), Math.floor(frames / 4))));
  if (decodedLen < frames + xfade) return { channels, loopPatch: null };

  // Process frames + xfade and align using exact peak-leveling gain ratio (works even on silent-end decays).
  // Reuse base's mono fold-down mode so a boundary L/R correlation never splices summed mono with a single channel.
  const ext = postprocessCore(rawStereo, frames + xfade, channelsMode, safeSr, base.monoMode);
  const extended = ext.channels;
  const fadeOut = base.fadeOut;
  const scale = ext.gain > 0 ? base.gain / ext.gain : 1;
  const clamp = (v) => (!Number.isFinite(v) ? 0 : v > TARGET_PEAK ? TARGET_PEAK : v < -TARGET_PEAK ? -TARGET_PEAK : v);
  const scaledTail = extended.map((ch) => {
    const out = new Float32Array(xfade);
    for (let i = 0; i < xfade; i++) out[i] = clamp(ch[frames + i] * scale);
    return out;
  });
  const unFadedEnd = extended.map((ch) => {
    const end = new Float32Array(fadeOut);
    for (let i = 0; i < fadeOut; i++) end[i] = clamp(ch[frames - fadeOut + i] * scale);
    return end;
  });
  const wrapHead = channels.map((ch, c) => {
    const head = new Float32Array(xfade);
    const tail = scaledTail[c];
    for (let i = 0; i < xfade; i++) {
      const theta = (Math.PI * 0.5 * i) / xfade;
      head[i] = tail[i] * Math.cos(theta) + ch[i] * Math.sin(theta);
    }
    return head;
  });
  capOverlapPeak(wrapHead, xfade, TARGET_PEAK);
  return { channels, loopPatch: { wrapHead, unFadedEnd } };
}

/**
 * Finds leading dead air below `thresholdDb` (relative to sample peak), preserves `preRollMs`,
 * and snaps left to the nearest zero crossing so trimmed one-shots never click.
 */
export function findLeadingSilenceEnd(channels, sr = SR, { thresholdDb = -42, preRollMs = 3, searchZeroMs = 5 } = {}) {
  if (!channels?.length || !channels[0]?.length) return 0;
  const safeSr = Number.isFinite(sr) && sr > 0 ? sr : SR;
  const safeThresholdDb = Number.isFinite(thresholdDb) ? thresholdDb : -42;
  const safePreRollMs = Number.isFinite(preRollMs) && preRollMs >= 0 ? preRollMs : 3;
  const safeSearchZeroMs = Number.isFinite(searchZeroMs) && searchZeroMs >= 0 ? searchZeroMs : 5;
  const n = channels[0].length;
  let peak = 0;
  for (const ch of channels) {
    for (let i = 0; i < n; i++) {
      const v = ch[i];
      if (!Number.isFinite(v)) continue;
      const a = v < 0 ? -v : v;
      if (a > peak) peak = a;
    }
  }
  if (peak < SILENCE_FLOOR) return 0;
  const threshold = peak * (10 ** (safeThresholdDb / 20));
  let firstHit = -1;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < channels.length; c++) {
      const v = channels[c][i];
      if (!Number.isFinite(v)) continue;
      if (Math.abs(v) >= threshold) {
        firstHit = i;
        break;
      }
    }
    if (firstHit >= 0) break;
  }
  if (firstHit <= 0) return 0;

  const preRoll = Math.round((safePreRollMs / 1000) * safeSr);
  const candidate = Math.max(0, firstHit - preRoll);
  if (candidate === 0) return 0;

  const searchMin = Math.max(0, candidate - Math.round((safeSearchZeroMs / 1000) * safeSr));
  let cut = candidate;
  const ref = channels[0];
  for (let i = candidate; i > searchMin; i--) {
    if ((ref[i] >= 0 && ref[i - 1] <= 0) || (ref[i] <= 0 && ref[i - 1] >= 0)) {
      cut = i;
      break;
    }
  }
  const minTrim = Math.round(0.002 * safeSr);
  return cut >= minTrim ? cut : 0;
}

/** Non-destructively trims leading silence while preserving stereo alignment and click-free onset. */
export function trimLeadingSilence(channels, sr = SR, options) {
  const safeSr = Number.isFinite(sr) && sr > 0 ? sr : SR;
  const offset = findLeadingSilenceEnd(channels, safeSr, options);
  if (offset <= 0) return channels;
  return channels.map((ch) => {
    const out = ch.slice(offset);
    const fadeIn = Math.min(Math.round(0.0005 * safeSr), Math.floor(out.length / 8));
    if (fadeIn > 0 && Math.abs(out[0]) > 0.005) {
      for (let i = 0; i < fadeIn; i++) out[i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / fadeIn);
    }
    return out;
  });
}

/**
 * Mid/Side stereo width adjustment (0 = mono, 1 = original unity, 1.5 = wide).
 * Preserves mono inputs untouched and caps widened peaks safely under -0.5 dBFS.
 */
export function applyStereoWidth(channels, width = 1) {
  if (!channels || channels.length !== 2) return channels;
  const w = Number.isFinite(width) ? Math.max(0, Math.min(1.5, width)) : 1;
  if (Math.abs(w - 1) < 1e-6) return channels;
  const left = channels[0];
  const right = channels[1];
  const n = Math.min(left.length, right.length);
  const outL = new Float32Array(n);
  const outR = new Float32Array(n);
  let peak = 0;
  let dirty = false;
  for (let i = 0; i < n; i++) {
    const l = left[i];
    const r = right[i];
    const mid = 0.5 * (l + r);
    const side = 0.5 * (l - r) * w;
    const ol = mid + side;
    const or = mid - side;
    outL[i] = ol;
    outR[i] = or;
    const al = Math.abs(ol);
    const ar = Math.abs(or);
    const a = al > ar ? al : ar;
    if (a > peak) {
      if (a === Infinity) dirty = true;
      else peak = a;
    } else if (a !== a) {
      dirty = true;
    }
  }
  if (dirty) {
    peak = 0;
    for (let i = 0; i < n; i++) {
      const l = Number.isFinite(left[i]) ? left[i] : 0;
      const r = Number.isFinite(right[i]) ? right[i] : 0;
      const mid = 0.5 * (l + r);
      const side = 0.5 * (l - r) * w;
      const ol = mid + side;
      const or = mid - side;
      outL[i] = ol;
      outR[i] = or;
      const a = Math.max(Math.abs(ol), Math.abs(or));
      if (a > peak) peak = a;
    }
  }
  if (peak > TARGET_PEAK) {
    const gain = TARGET_PEAK / peak;
    for (let i = 0; i < n; i++) {
      outL[i] *= gain;
      outR[i] *= gain;
    }
  }
  return [outL, outR];
}

const SINC_CACHE_MAX = 4;
const sincCache = new Map();

function getSincTable(phases, halfSupport, cutoff) {
  const key = `${phases}:${halfSupport}:${cutoff.toFixed(6)}`;
  const cached = sincCache.get(key);
  if (cached) {
    sincCache.delete(key);
    sincCache.set(key, cached);
    return cached;
  }
  const taps = halfSupport * 2 + 1;
  const table = new Float32Array(phases * taps);
  for (let p = 0; p < phases; p++) {
    const frac = p / phases;
    const rowOff = p * taps;
    let sum = 0;
    for (let k = -halfSupport; k <= halfSupport; k++) {
      const t = k - frac;
      const u = t / halfSupport;
      let w = 0;
      if (Math.abs(u) < 1) {
        const win = 0.42 + 0.5 * Math.cos(Math.PI * u) + 0.08 * Math.cos(2 * Math.PI * u);
        const x = Math.PI * cutoff * t;
        const sinc = Math.abs(x) < 1e-7 ? cutoff : Math.sin(x) / (Math.PI * t);
        w = sinc * win;
      }
      table[rowOff + k + halfSupport] = w;
      sum += w;
    }
    const inv = sum !== 0 ? 1 / sum : 1;
    for (let j = 0; j < taps; j++) table[rowOff + j] *= inv;
  }
  if (sincCache.size >= SINC_CACHE_MAX) {
    sincCache.delete(sincCache.keys().next().value);
  }
  sincCache.set(key, table);
  return table;
}

/**
 * Band-limited Blackman-windowed sinc pitch resampler (-12..+12 semitones).
 * Preserves identity at 0 st, attenuates frequencies above the new Nyquist when
 * pitching up (preventing harsh aliasing), preserves stereo L/R balance, and
 * guards output peaks under -0.5 dBFS against sinc overshoot clipping.
 */
export function resamplePitch(channels, semitones = 0, { maxPeak = TARGET_PEAK, loop = false } = {}) {
  if (!channels?.length || !channels[0]?.length) return channels;
  const st = Number.isFinite(semitones) ? Math.max(-12, Math.min(12, semitones)) : 0;
  if (Math.abs(st) < 1e-6) return channels;

  const safeMaxPeak = Number.isFinite(maxPeak) && maxPeak > 0 ? maxPeak : TARGET_PEAK;
  const rate = 2 ** (st / 12);
  const inLen = channels[0].length;
  const outLen = Math.max(1, Math.round(inLen / rate));
  const halfLobes = 12;
  const cutoff = rate > 1 ? 0.92 / rate : 1.0;
  const halfSupport = Math.min(64, Math.ceil(halfLobes / cutoff));
  const taps = halfSupport * 2 + 1;
  const taps4 = taps - (taps & 3);
  const phases = 256;
  const table = getSincTable(phases, halfSupport, cutoff);

  let peak = 0;
  const outputs = channels.map((rawInput) => {
    const n = rawInput?.length || 0;
    if (n === 0) return new Float32Array(outLen);
    // Sanitize only if any non-finite sample is present so the hot loop stays branch-free.
    let input = rawInput;
    for (let i = 0; i < n; i++) {
      if (!Number.isFinite(rawInput[i])) {
        input = new Float32Array(n);
        for (let j = 0; j < n; j++) input[j] = Number.isFinite(rawInput[j]) ? rawInput[j] : 0;
        break;
      }
    }
    const out = new Float32Array(outLen);
    const maxInteriorIdx = n - 1 - halfSupport;
    for (let i = 0; i < outLen; i++) {
      const pos = i * rate;
      let idx = pos | 0;
      let phase = ((pos - idx) * phases + 0.5) | 0;
      if (phase === phases) {
        idx += 1;
        phase = 0;
      }
      const rowOff = phase * taps;
      let acc = 0;
      if (idx >= halfSupport && idx <= maxInteriorIdx) {
        // Interior fast path: 4-way unrolled dot product breaks the FP accumulator dependency chain.
        const si = idx - halfSupport;
        let a0 = 0;
        let a1 = 0;
        let a2 = 0;
        let a3 = 0;
        let k = 0;
        for (; k < taps4; k += 4) {
          a0 += input[si + k] * table[rowOff + k];
          a1 += input[si + k + 1] * table[rowOff + k + 1];
          a2 += input[si + k + 2] * table[rowOff + k + 2];
          a3 += input[si + k + 3] * table[rowOff + k + 3];
        }
        acc = (a0 + a1) + (a2 + a3);
        for (; k < taps; k++) acc += input[si + k] * table[rowOff + k];
      } else if (loop) {
        for (let k = -halfSupport; k <= halfSupport; k++) {
          let sIdx = idx + k;
          if (sIdx < 0 || sIdx >= n) sIdx = ((sIdx % n) + n) % n;
          acc += input[sIdx] * table[rowOff + k + halfSupport];
        }
      } else {
        const kMin = Math.max(-halfSupport, -idx);
        const kMax = Math.min(halfSupport, n - 1 - idx);
        for (let k = kMin; k <= kMax; k++) {
          acc += input[idx + k] * table[rowOff + k + halfSupport];
        }
      }
      out[i] = acc;
      const a = Math.abs(acc);
      if (a > peak) peak = a;
    }
    return out;
  });

  if (peak > safeMaxPeak) {
    const gain = safeMaxPeak / peak;
    for (const out of outputs) {
      for (let i = 0; i < outLen; i++) out[i] *= gain;
    }
  }
  return outputs;
}

/** Splices a compact loopPatch onto a one-shot channel array, keeping exact frame count `N`. */
export function applyLoopPatch(channels, loopPatch) {
  if (!loopPatch?.wrapHead || !loopPatch?.unFadedEnd) return makeSeamlessLoop(channels);
  return channels.map((ch, c) => {
    const out = ch.slice();
    const head = loopPatch.wrapHead[c];
    const end = loopPatch.unFadedEnd[c];
    if (head && head.length <= out.length) out.set(head, 0);
    if (end && end.length <= out.length) out.set(end, out.length - end.length);
    return out;
  });
}

/**
 * Trims/pads decoded stereo `[1, 2, decodedLen]` to exact `targetFrames`,
 * removes DC offset & sub-20 Hz wander without start-sample impulse ringing,
 * applies phase-safe mono fold-down when requested, applies gentle edge fades
 * to prevent clicks, and safely peak-levels with a max-boost cap and 4x ISP guard.
 */
export function postprocessAudio(rawStereo, targetFrames, channelsMode = 'stereo', sr = SR) {
  return postprocessCore(rawStereo, targetFrames, channelsMode, sr).channels;
}

function postprocessCore(rawStereo, targetFrames, channelsMode = 'stereo', sr = SR, forcedMonoMode = null) {
  const frames = Number.isFinite(targetFrames) && targetFrames > 0 ? Math.floor(targetFrames) : 0;
  if (frames <= 0) {
    return {
      channels: channelsMode === 'mono' ? [new Float32Array(0)] : [new Float32Array(0), new Float32Array(0)],
      gain: 1,
      fadeOut: 0,
      monoMode: null,
    };
  }
  const decodedLen = Math.floor((rawStereo?.length || 0) / 2);
  const copyLen = Math.min(decodedLen, frames);

  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  for (let i = 0; i < copyLen; i++) {
    const l = rawStereo[i];
    const r = rawStereo[decodedLen + i];
    left[i] = Number.isFinite(l) ? l : 0;
    right[i] = Number.isFinite(r) ? r : 0;
  }

  // Remove global DC mean first (prevents initial HPF impulse ringing on DC-biased renders),
  // then run a first-order 5 Hz DC-blocking high-pass to clear slow drift without thinning 30-60 Hz sub-bass.
  const safeSr = Number.isFinite(sr) && sr > 0 ? sr : SR;
  const dcR = Math.exp((-2 * Math.PI * 5) / safeSr);
  for (const ch of [left, right]) {
    if (copyLen > 0) {
      let sum = 0;
      for (let i = 0; i < copyLen; i++) sum += ch[i];
      const mean = sum / copyLen;
      if (Math.abs(mean) > 1e-6) {
        for (let i = 0; i < copyLen; i++) ch[i] -= mean;
      }
    }
    let prevX = 0;
    let prevY = 0;
    for (let i = 0; i < frames; i++) {
      const x = ch[i];
      const y = x - prevX + dcR * prevY;
      prevX = x;
      prevY = y;
      ch[i] = y;
    }
  }

  let channels;
  let monoMode = null;
  if (channelsMode === 'mono') {
    if (forcedMonoMode === 'left') {
      monoMode = 'left';
      channels = [left];
    } else if (forcedMonoMode === 'right') {
      monoMode = 'right';
      channels = [right];
    } else if (forcedMonoMode === 'sum') {
      monoMode = 'sum';
      const mono = new Float32Array(frames);
      for (let i = 0; i < frames; i++) mono[i] = 0.5 * (left[i] + right[i]);
      channels = [mono];
    } else {
      // Phase-safe fold-down: if L/R are strongly out of phase, summing cancels the signal.
      let eL = 0;
      let eR = 0;
      let eLR = 0;
      let midE = 0;
      for (let i = 0; i < frames; i++) {
        const l = left[i];
        const r = right[i];
        eL += l * l;
        eR += r * r;
        eLR += l * r;
        const m = 0.5 * (l + r);
        midE += m * m;
      }
      const avgE = 0.5 * (eL + eR);
      const corr = eL > 0 && eR > 0 ? eLR / Math.sqrt(eL * eR) : 0;
      if (eL > 0 && eR > 0 && (corr < -0.25 || midE < 0.25 * avgE)) {
        monoMode = eL >= eR ? 'left' : 'right';
        channels = [monoMode === 'left' ? left : right];
      } else {
        monoMode = 'sum';
        const mono = new Float32Array(frames);
        for (let i = 0; i < frames; i++) mono[i] = 0.5 * (left[i] + right[i]);
        channels = [mono];
      }
    }
  } else {
    channels = [left, right];
  }

  // Short 1 ms cosine fade-in only if start has a non-zero step (preserves drum transients).
  const fadeIn = Math.min(Math.round(0.001 * safeSr), Math.floor(frames / 8));
  if (fadeIn > 0 && channels.some((ch) => Math.abs(ch[0]) > 0.01)) {
    for (const ch of channels) {
      for (let i = 0; i < fadeIn; i++) {
        ch[i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / fadeIn);
      }
    }
  }

  // Gentle 5 ms cosine fade-out so exact bar trims never click.
  const fadeOut = Math.min(Math.round(0.005 * safeSr), Math.floor(frames / 4));
  if (fadeOut > 0) {
    for (const ch of channels) {
      for (let i = 0; i < fadeOut; i++) {
        const idx = frames - fadeOut + i;
        ch[idx] *= 0.5 + 0.5 * Math.cos((Math.PI * (i + 1)) / fadeOut);
      }
    }
  }

  // Peak safety / leveling with 4x inter-sample true-peak guard and max boost cap.
  // Re-check for non-finite values in case extreme finite inputs (e.g. 1e38) overflowed the HPF.
  let samplePeak = 0;
  let truePeak = 0;
  for (const ch of channels) {
    let chPeak = 0;
    let chDirty = false;
    for (let i = 0; i < frames; i++) {
      const a = Math.abs(ch[i]);
      if (a > chPeak) {
        if (a === Infinity) chDirty = true;
        else chPeak = a;
      } else if (a !== a) {
        chDirty = true;
      }
    }
    if (chDirty) {
      chPeak = 0;
      for (let i = 0; i < frames; i++) {
        const v = ch[i];
        if (!Number.isFinite(v)) {
          ch[i] = 0;
          continue;
        }
        const a = Math.abs(v);
        if (a > chPeak) chPeak = a;
      }
    }
    if (chPeak > samplePeak) samplePeak = chPeak;
    const tp = estimateTruePeak(ch, chPeak);
    if (tp > truePeak && tp !== Infinity) truePeak = tp;
  }
  const effectivePeak = Math.max(samplePeak, truePeak);
  let gain = 1;
  if (effectivePeak > HOT_PEAK) {
    gain = TARGET_PEAK / effectivePeak;
  } else if (samplePeak > SILENCE_FLOOR && samplePeak < QUIET_PEAK) {
    gain = Math.min(MAX_BOOST_GAIN, TARGET_PEAK / effectivePeak);
  }
  if (gain !== 1) {
    for (const ch of channels) {
      for (let i = 0; i < frames; i++) ch[i] *= gain;
    }
  }

  return { channels, gain, fadeOut, monoMode };
}
