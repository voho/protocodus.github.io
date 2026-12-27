import { DENOISE_NEURAL_MAX_DB, percentile } from './core.js';

// Both 48 kHz networks return a time-aligned estimate. Decide how much
// correction to trust over several syllables, never on a single FFT bin.
const HOP = 480;
const LOOK = 80; // each side of the Studio agreement window, in 10 ms hops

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
  }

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
    if (b >= LOOK) commit(b - LOOK);
  }, ctx);
  for (let b = Math.max(0, blocks - LOOK); b < blocks; b++) commit(b);
  return total / blocks;
}

export async function mixEstimates(dry, wet, gain, atten, studio, ctx) {
  const stats = energies(dry, wet);
  const { input, primary, delta, blocks } = stats;
  const report = { engine: studio ? 'studio' : 'neural', studioWeight: 0 };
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
