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

/**
 * Trims/pads decoded stereo `[1, 2, decodedLen]` to exact `targetFrames`,
 * removes sub-20 Hz DC wander, applies gentle edge fades to prevent clicks,
 * mixes to mono if requested, and safely peak-levels to avoid clipping or quiet renders.
 */
export function postprocessAudio(rawStereo, targetFrames, channelsMode = 'stereo', sr = SR) {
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

  let channels;
  if (channelsMode === 'mono') {
    const mono = new Float32Array(targetFrames);
    for (let i = 0; i < targetFrames; i++) mono[i] = 0.5 * (left[i] + right[i]);
    channels = [mono];
  } else {
    channels = [left, right];
  }

  // First-order 20 Hz DC-blocking high-pass filter so VAE DC offset never wastes headroom or clicks loops.
  const dcR = Math.exp((-2 * Math.PI * 20) / sr);
  for (const ch of channels) {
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

  // Soft 2 ms fade-in only if start has a noticeable DC step.
  const fadeIn = Math.min(Math.round(0.002 * sr), Math.floor(targetFrames / 8));
  if (fadeIn > 0 && channels.some((ch) => Math.abs(ch[0]) > 0.02)) {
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

  // Gentle peak safety / leveling to -0.5 dBFS (0.944) when too hot or quiet.
  let peak = 0;
  for (const ch of channels) {
    for (let i = 0; i < targetFrames; i++) {
      const a = Math.abs(ch[i]);
      if (a > peak) peak = a;
    }
  }
  if (peak > 1e-5 && (peak > 0.98 || peak < 0.5)) {
    const gain = 0.944 / peak;
    for (const ch of channels) {
      for (let i = 0; i < targetFrames; i++) ch[i] *= gain;
    }
  }

  return channels;
}
