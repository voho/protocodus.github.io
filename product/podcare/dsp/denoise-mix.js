// @ts-check
import { DENOISE_NEURAL_MAX_DB, percentile } from './core.js';

// Both 48 kHz networks return a time-aligned estimate. Decide how much
// correction to trust over several syllables, never on a single FFT bin.
const HOP = 480;
const LOOK = 80; // each side of the Studio agreement window, in 10 ms hops
const LEVEL_TARGET = 0.25;
const LEVEL_MAX_PEAK = 1.25;
const LEVEL_MAX_GAIN = 1000.0;

/** Slow adaptive leveling envelope for high-dynamic-range recordings so quiet
 * speech does not starve DeepFilterNet3 / DPDFNet8. Returns null when the track
 * is uniform enough for a single scalar gain (zero extra allocation). */
export function adaptiveLevelEnvelope(audio, sr) {
  const n = audio.length;
  const blockSamples = Math.max(1, Math.round(0.5 * sr)); // 500 ms blocks
  const nBlocks = Math.ceil(n / blockSamples);
  if (nBlocks < 8) return null; // short clip (< 4 s): scalar gain suffices

  const subHop = Math.max(1, Math.round(0.05 * sr)); // 50 ms RMS sub-blocks
  const blockRmsArr = new Float64Array(nBlocks);
  const blockPeakArr = new Float64Array(nBlocks);
  let maxActiveRms = 0.0;
  for (let b = 0; b < nBlocks; b++) {
    const start = b * blockSamples;
    const end = Math.min(n, start + blockSamples);
    let pk = 0.0;
    let bestSub = 0.0;
    for (let s = start; s < end; s += subHop) {
      const sEnd = Math.min(end, s + subHop);
      let sq = 0.0;
      for (let i = s; i < sEnd; i++) {
        const v = audio[i];
        if (!Number.isFinite(v)) continue;
        sq += v * v;
        const a = v < 0 ? -v : v;
        if (a > pk) pk = a;
      }
      const r = Math.sqrt(sq / Math.max(1, sEnd - s));
      if (r > bestSub) bestSub = r;
    }
    blockRmsArr[b] = bestSub;
    blockPeakArr[b] = pk;
    if (bestSub > maxActiveRms) maxActiveRms = bestSub;
  }
  if (maxActiveRms < 1e-6) return null;

  // Compute global scalar fallback reference (loud 99th percentile).
  const activeThreshold = Math.max(1e-6, maxActiveRms * 0.03); // ~-30 dB below loudest speech
  const targetGains = new Float64Array(nBlocks);
  const activeGains = [];
  for (let b = 0; b < nBlocks; b++) {
    if (blockRmsArr[b] >= activeThreshold) {
      const g = Math.min(
        LEVEL_TARGET / (blockRmsArr[b] + 1e-9),
        LEVEL_MAX_PEAK / (blockPeakArr[b] + 1e-9),
        LEVEL_MAX_GAIN,
      );
      targetGains[b] = g;
      activeGains.push(g);
    }
  }
  if (activeGains.length < 4) return null;
  const gLo = percentile(activeGains, 5);
  const gHi = percentile(activeGains, 95);
  if (gHi / Math.max(gLo, 1e-9) < 1.5) return null; // uniform dynamics (< 3.5 dB spread)

  // Hold nearest active gain across pauses so room tone is never pumped up.
  const fallbackG = percentile(activeGains, 50);
  let lastG = fallbackG;
  for (let b = 0; b < nBlocks; b++) {
    if (targetGains[b] > 0) lastG = targetGains[b];
    else targetGains[b] = lastG;
  }
  lastG = targetGains[nBlocks - 1];
  for (let b = nBlocks - 1; b >= 0; b--) {
    if (blockRmsArr[b] >= activeThreshold) lastG = targetGains[b];
    else targetGains[b] = 0.5 * (targetGains[b] + lastG);
  }

  // Forward-backward smooth (~1.5 s time constant) to keep syllable dynamics natural
  // and guarantee local peak headroom never exceeds LEVEL_MAX_PEAK.
  const alpha = Math.exp(-0.5 / 1.5);
  const gains = new Float32Array(nBlocks);
  let prev = targetGains[0];
  for (let b = 0; b < nBlocks; b++) {
    prev = alpha * prev + (1.0 - alpha) * targetGains[b];
    gains[b] = prev;
  }
  prev = gains[nBlocks - 1];
  for (let b = nBlocks - 1; b >= 0; b--) {
    prev = alpha * prev + (1.0 - alpha) * gains[b];
    const cap = Math.min(LEVEL_MAX_GAIN, LEVEL_MAX_PEAK / (blockPeakArr[b] + 1e-9));
    gains[b] = Math.min(prev, cap);
  }
  // Final fast lookahead peak safety cap: cap each node by its own block AND adjacent
  // blocks so linear interpolation between adjacent nodes never exceeds LEVEL_MAX_PEAK.
  const caps = new Float32Array(nBlocks);
  for (let b = 0; b < nBlocks; b++) {
    caps[b] = Math.min(LEVEL_MAX_GAIN, LEVEL_MAX_PEAK / (blockPeakArr[b] + 1e-9));
  }
  for (let b = 0; b < nBlocks; b++) {
    let c = caps[b];
    if (b > 0 && caps[b - 1] < c) c = caps[b - 1];
    if (b + 1 < nBlocks && caps[b + 1] < c) c = caps[b + 1];
    if (gains[b] > c) gains[b] = c;
  }
  return { gains, blockSamples };
}

/** Apply envelope gain or its exact inverse to a Float32Array. */
export function applyLevelEnvelope(audio, env, inverse = false) {
  const { gains, blockSamples } = env;
  const nBlocks = gains.length;
  const n = audio.length;
  const out = inverse ? audio : new Float32Array(n);
  if (nBlocks === 0) return out;
  if (nBlocks === 1) {
    const g = gains[0];
    const scale = inverse ? (g > 1e-12 ? 1 / g : 1) : g;
    for (let i = 0; i < n; i++) out[i] = audio[i] * scale;
    return out;
  }
  const invBlock = 1.0 / blockSamples;
  for (let i = 0; i < n; i++) {
    const pos = Math.max(0.0, Math.min(nBlocks - 1, (i + 0.5) * invBlock - 0.5));
    const k = Math.min(nBlocks - 2, Math.floor(pos));
    const g = gains[k] + (gains[k + 1] - gains[k]) * (pos - k);
    out[i] = inverse ? (g > 1e-12 ? audio[i] / g : audio[i]) : audio[i] * g;
  }
  return out;
}

function ramp(t) {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
}

function ratioDb(a, b) {
  return 10 * Math.log10(Math.max(a, 1e-18) / Math.max(b, 1e-18));
}

// A sustained vowel can disappear when a speech model interprets it as
// machinery. Check for a repeating, non-sinusoidal waveform at a plausible
// voice period. Shared by the 48 kHz denoiser and the expander.
export function voicePeriodicity(dry, centerSample, frame, sr = 48000) {
  const stride = Math.max(1, Math.round(sr / 6000));
  const rate = sr / stride;
  const start = centerSample - (stride * frame.length >> 1);
  if (start < 0 || start + stride * frame.length > dry.length) return 0;
  let previous = 0;
  for (let k = 0; k < frame.length; k++) {
    let sum = 0;
    for (let i = 0; i < stride; i++) sum += dry[start + stride * k + i];
    frame[k] = sum - 0.8 * previous;
    previous = sum;
  }
  let best = 0, worst = 0;
  const reach = Math.floor(rate / 70);
  const shortest = Math.ceil(rate / 450);
  for (let lag = Math.max(1, Math.round(rate / 1000)); lag <= reach; lag++) {
    let xy = 0, energy = 0;
    for (let j = reach + 1; j < frame.length; j++) {
      const a = frame[j], b = frame[j - lag];
      xy += a * b;
      energy += a * a + b * b;
    }
    const r = 2 * xy / (energy + 1e-20);
    if (lag >= shortest) best = Math.max(best, r);
    worst = Math.min(worst, r);
  }
  return ramp((best - 0.68) / 0.22) * ramp((worst + 0.96) / 0.22);
}

// Prefix energies permit centered confidence measurements up to three
// seconds wide. No full-size difference, gain or extra model track.
function energies(dry, wet) {
  const blocks = Math.ceil(dry.length / HOP);
  const input = new Float64Array(blocks + 1);
  const primary = new Float64Array(blocks + 1);
  const delta = new Float64Array(blocks + 1);
  for (let b = 0; b < blocks; b++) {
    let a = 0, e = 0, d = 0;
    const end = Math.min(dry.length, (b + 1) * HOP);
    for (let j = b * HOP; j < end; j++) {
      a += dry[j] * dry[j];
      e += wet[j] * wet[j];
      d += (dry[j] - wet[j]) ** 2;
    }
    input[b + 1] = input[b] + a;
    primary[b + 1] = primary[b] + e;
    delta[b + 1] = delta[b] + d;
  }
  if (!(primary[blocks] <= 4 * input[blocks])) throw new Error('Invalid noise model level');
  return { input, primary, delta, blocks };
}

/** Fuse in place, delaying writes until the next 800 ms are known. A
 * model which leaves extra room tail or strongly disagrees with DFN3
 * contributes less. The ring stores just 810 ms even for an hour-long show. */
async function studioMix(dry, wet, gain, { primary, blocks }, ctx) {
  const { estimate } = await import('./dpdfnet.js');
  const diff = new Float32Array((LOOK + 1) * HOP);
  const other = new Float64Array(blocks + 1);
  const disagreement = new Float64Array(blocks + 1);
  let previous, total = 0;
  let lastCommitted = -1;
  let lastReceived = -1;

  function commit(b) {
    const lo = Math.max(0, b - LOOK);
    const hi = Math.min(blocks, b + LOOK + 1);
    const ref = primary[hi] - primary[lo];
    const excess = ratioDb(other[hi] - other[lo], ref);
    const shared = ratioDb(ref, disagreement[hi] - disagreement[lo]);
    const weight = 0.75 * ramp((1.1 - excess) / 0.8) * ramp((shared - 9) / 7);
    previous ??= weight;
    const from = b * HOP;
    const n = Math.min(HOP, wet.length - from);
    const ring = from % diff.length;
    for (let i = 0; i < n; i++) {
      wet[from + i] += (previous + (weight - previous) * (i + 1) / n) * diff[ring + i];
    }
    previous = weight;
    total += weight;
    lastCommitted = b;
  }

  try {
    await estimate(dry, gain, (from, samples) => {
      const b = from / HOP;
      const n = Math.min(HOP, wet.length - from);
      const ring = from % diff.length;
      let e = 0, d = 0;
      for (let i = 0; i < n; i++) {
        const change = samples[i] - wet[from + i];
        diff[ring + i] = change;
        e += samples[i] ** 2;
        d += change ** 2;
      }
      other[b + 1] = other[b] + e;
      disagreement[b + 1] = disagreement[b] + d;
      lastReceived = b;
      if (b >= LOOK) commit(b - LOOK);
    }, ctx);
  } catch (err) {
    // Fade out any already-committed blend over the buffered diff ring so a
    // mid-stream fallback leaves no hard seam into the untouched suffix.
    const prev = previous ?? 0;
    if (!err?.__podcareAbort && prev > 0 && lastCommitted >= 0 && lastReceived > lastCommitted) {
      const tail = lastReceived - lastCommitted;
      for (let k = 1; k <= tail; k++) {
        const b = lastCommitted + k;
        const w0 = prev * (1 - (k - 1) / tail);
        const w1 = prev * (1 - k / tail);
        const from = b * HOP;
        const n = Math.min(HOP, wet.length - from);
        const ring = from % diff.length;
        for (let i = 0; i < n; i++) {
          wet[from + i] += (w0 + (w1 - w0) * (i + 1) / n) * diff[ring + i];
        }
      }
    }
    throw err;
  }
  for (let b = Math.max(0, blocks - LOOK); b < blocks; b++) commit(b);
  return total / blocks;
}

export async function mixEstimates(dry, wet, gain, atten, studio, ctx) {
  const stats = energies(dry, wet);
  let { input, primary, delta, blocks } = stats;
  const report = { engine: studio ? 'studio' : 'neural', studioWeight: 0 };
  if (!blocks) {
    ctx.onProgress?.(1);
    report.cleanProtection = 1;
    return report;
  }
  // No second download for clean speech, empty mics or a steady noise floor.
  if (studio && primary[blocks] > 0.02 * input[blocks] && delta[blocks] > 0.006 * input[blocks]) {
    try {
      // The second model expects a more moderate input level.
      report.studioWeight = await studioMix(dry, wet, 0.78 * gain, stats, ctx);
      report.secondPass = true;
    } catch (error) {
      if (error?.__podcareAbort) throw error;
      ctx.onStatus?.('');
      report.engine = 'neural';
      report.studioFallback = true;
      report.fallbackReason = String(error.message || error);
    }
  }

  if (report.secondPass) ({ primary, delta } = energies(dry, wet));
  // Agreement with the original fades to dry on clean recordings. Where
  // little remains, keep some room sound rather than gating between words.
  const scratch = new Float32Array(240);
  const reference = percentile(Float32Array.from({ length: blocks }, (_, i) => input[i + 1] - input[i]), 95);
  let previous, protectedBlocks = 0;
  for (let b = 0; b < blocks; b++) {
    const l = Math.max(0, b - 100), h = Math.min(blocks, b + 101);
    const lo = Math.max(0, b - 150), hi = Math.min(blocks, b + 151);
    const agreement = ratioDb(input[h] - input[l], delta[h] - delta[l]);
    const retained = ratioDb(primary[hi] - primary[lo], input[hi] - input[lo]);
    const a = Math.max(0, b - 400), z = Math.min(blocks, b + 401);
    const surrounding = ratioDb(input[z] - input[a], delta[z] - delta[a]);
    const clean = ramp((agreement - 18) / 10) * ramp((surrounding - 22) / 6);
    const confidence = ramp((retained + 16) / 12) * ramp((30 - agreement) / 15);
    // Scale the available reduction in each passage. A fixed cap used to
    // make higher strengths identical in the very gaps people audition.
    const safeDb = DENOISE_NEURAL_MAX_DB * (0.5 + 0.5 * confidence);
    const dryDb = ctx.automatic ? atten * safeDb / DENOISE_NEURAL_MAX_DB : Math.min(atten, safeDb);
    let amount = (1 - 10 ** (-dryDb / 20)) * (1 - clean);
    const left = Math.max(0, b - 3), right = Math.min(blocks, b + 4);
    const local = input[right] - input[left];
    const lossDb = ratioDb(local, primary[right] - primary[left]);
    const foreground = ratioDb(local / (right - left), reference);
    if (lossDb > 4 && foreground > -18) {
      const lost = ramp((lossDb - 4) / 8) * ramp((foreground + 18) / 10) * voicePeriodicity(dry, b * HOP, scratch);
      amount *= 1 - 0.85 * lost;
    }
    previous ??= amount;
    protectedBlocks += clean;
    const from = b * HOP;
    const n = Math.min(HOP, wet.length - from);
    for (let j = 0; j < n; j++) {
      const i = from + j;
      const mix = previous + (amount - previous) * (j + 1) / n;
      wet[i] = dry[i] + mix * (wet[i] - dry[i]);
    }
    previous = amount;
  }
  ctx.onProgress?.(1);
  report.cleanProtection = protectedBlocks / blocks;
  return report;
}
