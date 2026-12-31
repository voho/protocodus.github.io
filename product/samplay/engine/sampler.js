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

/**
 * Generates four fresh non-zero 32-bit random seeds.
 */
export function randomSeeds(count = 4) {
  const arr = new Uint32Array(count);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < count; i++) arr[i] = (Math.random() * 0xffffffff) >>> 0;
  }
  return Array.from(arr, (n) => (n % 999999999) + 1);
}

/**
 * Exact LogSNRShift(rate=0, anchor=-6.2, end=2.0) schedule used by Stable Audio Open Small.
 */
export function pingpongSchedule(steps = 8) {
  const tt = new Float32Array(steps + 1);
  for (let i = 0; i <= steps; i++) {
    const tLin = 1 - i / steps;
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
  tt[steps] = 0.0;
  return tt;
}

/** Mixes a finished latent with noise as the model expects at level `t`: 0 keeps the latent, 1 is only noise. */
export function addNoise(latent, noise, t) {
  return noise.map((n, i) => (1 - t) * latent[i] + t * n);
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
  const needed = Math.ceil((seconds * SR) / DOWNSAMPLING_RATIO) + 2;
  return Math.max(4, Math.min(LATENT_STEPS, needed));
}

/** Slices a `[1, 64, 256]` channel-first latent to `[1, 64, latlen]`. */
export function sliceLatent(latent, latlen, channels = LATENT_CHANNELS, fullLen = LATENT_STEPS) {
  if (latlen >= fullLen) return latent;
  const out = new Float32Array(channels * latlen);
  for (let c = 0; c < channels; c++) {
    const srcOff = c * fullLen;
    out.set(latent.subarray(srcOff, srcOff + latlen), c * latlen);
  }
  return out;
}

/** Estimates 4x inter-sample true peak using Catmull-Rom cubic interpolation near hot peaks. */
export function estimateTruePeak(channel) {
  const n = channel.length;
  let samplePeak = 0;
  for (let i = 0; i < n; i++) {
    const a = Math.abs(channel[i]);
    if (a > samplePeak) samplePeak = a;
  }
  if (n < 4 || samplePeak < 1e-5) return samplePeak;

  let truePeak = samplePeak;
  const gate = samplePeak * 0.6;
  for (let i = 1; i < n - 2; i++) {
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
  return truePeak;
}

const TARGET_PEAK = 0.944; // -0.5 dBFS
const HOT_PEAK = 0.98;
const QUIET_PEAK = 0.5;
const SILENCE_FLOOR = 1e-4;
const MAX_BOOST_GAIN = 8.0; // +18.06 dB cap prevents blowing up near-silent hiss

/**
 * Trims/pads decoded stereo `[1, 2, decodedLen]` to exact `targetFrames`,
 * removes DC offset & sub-20 Hz wander without start-sample impulse ringing,
 * applies phase-safe mono fold-down when requested, applies gentle edge fades
 * to prevent clicks, and safely peak-levels with a max-boost cap and 4x ISP guard.
 */
export function postprocessAudio(rawStereo, targetFrames, channelsMode = 'stereo', sr = SR) {
  if (targetFrames <= 0) {
    return channelsMode === 'mono' ? [new Float32Array(0)] : [new Float32Array(0), new Float32Array(0)];
  }
  const decodedLen = Math.floor(rawStereo.length / 2);
  const copyLen = Math.min(decodedLen, targetFrames);

  const left = new Float32Array(targetFrames);
  const right = new Float32Array(targetFrames);
  for (let i = 0; i < copyLen; i++) {
    const l = rawStereo[i];
    const r = rawStereo[decodedLen + i];
    left[i] = Number.isFinite(l) ? l : 0;
    right[i] = Number.isFinite(r) ? r : 0;
  }

  // Remove global DC mean first (prevents initial HPF impulse ringing on DC-biased renders),
  // then run a first-order 20 Hz DC-blocking high-pass for slow sub-20 Hz drift.
  const dcR = Math.exp((-2 * Math.PI * 20) / sr);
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
    for (let i = 0; i < targetFrames; i++) {
      const x = ch[i];
      const y = x - prevX + dcR * prevY;
      prevX = x;
      prevY = y;
      ch[i] = y;
    }
  }

  let channels;
  if (channelsMode === 'mono') {
    // Phase-safe fold-down: if L/R are strongly out of phase, summing cancels the signal.
    let eL = 0;
    let eR = 0;
    let eLR = 0;
    let midE = 0;
    for (let i = 0; i < targetFrames; i++) {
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
      channels = [eL >= eR ? left : right];
    } else {
      const mono = new Float32Array(targetFrames);
      for (let i = 0; i < targetFrames; i++) mono[i] = 0.5 * (left[i] + right[i]);
      channels = [mono];
    }
  } else {
    channels = [left, right];
  }

  // Short 1 ms cosine fade-in only if start has a non-zero step (preserves drum transients).
  const fadeIn = Math.min(Math.round(0.001 * sr), Math.floor(targetFrames / 8));
  if (fadeIn > 0 && channels.some((ch) => Math.abs(ch[0]) > 0.01)) {
    for (const ch of channels) {
      for (let i = 0; i < fadeIn; i++) {
        ch[i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / fadeIn);
      }
    }
  }

  // Gentle 5 ms cosine fade-out so exact bar trims never click.
  const fadeOut = Math.min(Math.round(0.005 * sr), Math.floor(targetFrames / 4));
  if (fadeOut > 0) {
    for (const ch of channels) {
      for (let i = 0; i < fadeOut; i++) {
        const idx = targetFrames - fadeOut + i;
        ch[idx] *= 0.5 + 0.5 * Math.cos((Math.PI * (i + 1)) / fadeOut);
      }
    }
  }

  // Peak safety / leveling with 4x inter-sample true-peak guard and max boost cap.
  let samplePeak = 0;
  let truePeak = 0;
  for (const ch of channels) {
    for (let i = 0; i < targetFrames; i++) {
      const a = Math.abs(ch[i]);
      if (a > samplePeak) samplePeak = a;
    }
    const tp = estimateTruePeak(ch);
    if (tp > truePeak) truePeak = tp;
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
      for (let i = 0; i < targetFrames; i++) ch[i] *= gain;
    }
  }

  return channels;
}
