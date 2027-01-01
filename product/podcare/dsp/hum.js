// @ts-check
// Mains interference is a family of sinusoids. Estimate its complex amplitude and remove
// only the coherent part. A fixed-Q notch gets wider on each overtone and removes speech.
import {
  dbToLin, dehumMarginDb, dehumMaxHarmonics, hannWindow, normalizeConfig,
  percentile, processChunked, repairMix, resampleAudio,
} from './core.js';

const RATE = 4096; // one-second FFT, bins 1 Hz apart
const HALF = RATE >>> 1;
const HOP = RATE / 8;
const WINDOW = hannWindow(RATE);
const TAU = 2 * Math.PI;
const MAX_HZ = 1800;

// Zero-alloc packed N/2=2048 complex FFT for RATE=4096 real spectra.
const BITREV = new Uint16Array(HALF);
for (let i = 0; i < HALF; i++) {
  let v = i, r = 0;
  for (let bit = 1; bit < HALF; bit <<= 1) { r = (r << 1) | (v & 1); v >>>= 1; }
  BITREV[i] = r;
}
const TW_R = new Float64Array(HALF);
const TW_I = new Float64Array(HALF);
for (let i = 0; i < HALF; i++) {
  const a = (-TAU * i) / HALF;
  TW_R[i] = Math.cos(a);
  TW_I[i] = Math.sin(a);
}
const UNPACK_R = new Float64Array((HALF >>> 1) + 1);
const UNPACK_I = new Float64Array((HALF >>> 1) + 1);
for (let k = 0; k <= (HALF >>> 1); k++) {
  const a = (-Math.PI * k) / HALF;
  UNPACK_R[k] = Math.cos(a);
  UNPACK_I[k] = Math.sin(a);
}
const specBufRe = new Float64Array(HALF);
const specBufIm = new Float64Array(HALF);
const specRe = new Float64Array(HALF + 1);
const specIm = new Float64Array(HALF + 1);
const floorScratch = new Float64Array(26);

function spectrum(x, center, frame) {
  let sum = 0;
  let weight = 0;
  const offset = center - HALF;
  for (let i = 0; i < RATE; i++) {
    const at = offset + i;
    const w = at >= 0 && at < x.length ? WINDOW[i] : 0;
    frame[i] = (x[at] || 0) * w;
    sum += frame[i];
    weight += w;
  }
  const dc = weight > 0 ? sum / weight : 0;
  for (let i = 0; i < RATE; i++) {
    if (offset + i >= 0 && offset + i < x.length) frame[i] -= dc * WINDOW[i];
  }
  for (let i = 0; i < HALF; i++) {
    const dst = BITREV[i];
    specBufRe[dst] = frame[2 * i];
    specBufIm[dst] = frame[2 * i + 1];
  }
  for (let i = 0; i < HALF; i += 2) {
    const r0 = specBufRe[i], i0 = specBufIm[i], r1 = specBufRe[i + 1], i1 = specBufIm[i + 1];
    specBufRe[i] = r0 + r1; specBufIm[i] = i0 + i1;
    specBufRe[i + 1] = r0 - r1; specBufIm[i + 1] = i0 - i1;
  }
  for (let size = 4; size <= HALF; size <<= 1) {
    const half = size >>> 1;
    const step = HALF / size;
    for (let start = 0; start < HALF; start += size) {
      for (let k = 0; k < half; k++) {
        const ti = k * step;
        const wr = TW_R[ti], wi = TW_I[ti];
        const i0 = start + k, i1 = i0 + half;
        const tr = wr * specBufRe[i1] - wi * specBufIm[i1];
        const tm = wr * specBufIm[i1] + wi * specBufRe[i1];
        specBufRe[i1] = specBufRe[i0] - tr; specBufIm[i1] = specBufIm[i0] - tm;
        specBufRe[i0] += tr; specBufIm[i0] += tm;
      }
    }
  }
  specRe[0] = specBufRe[0] + specBufIm[0];
  specIm[0] = 0;
  specRe[HALF] = specBufRe[0] - specBufIm[0];
  specIm[HALF] = 0;
  const q = HALF >>> 1;
  for (let k = 1; k < q; k++) {
    const j = HALF - k;
    const er = 0.5 * (specBufRe[k] + specBufRe[j]);
    const ei = 0.5 * (specBufIm[k] - specBufIm[j]);
    const or = 0.5 * (specBufIm[k] + specBufIm[j]);
    const oi = 0.5 * (specBufRe[j] - specBufRe[k]);
    const wr = UNPACK_R[k], wi = UNPACK_I[k];
    const tr = wr * or - wi * oi;
    const ti = wr * oi + wi * or;
    specRe[k] = er + tr;
    specIm[k] = ei + ti;
    specRe[j] = er - tr;
    specIm[j] = ti - ei;
  }
  specRe[q] = specBufRe[q];
  specIm[q] = -specBufIm[q];
  return { re: specRe, im: specIm, weight };
}

function noiseFloor(x, k) {
  let len = 0;
  for (let d = 4; d <= 16; d++) {
    floorScratch[len++] = x[k - d];
    floorScratch[len++] = x[k + d];
  }
  // Zero-alloc 26-element insertion sort for exact median (matches percentile(..., 50)).
  for (let i = 1; i < len; i++) {
    const v = floorScratch[i];
    let j = i - 1;
    while (j >= 0 && floorScratch[j] > v) {
      floorScratch[j + 1] = floorScratch[j];
      j--;
    }
    floorScratch[j + 1] = v;
  }
  return 0.5 * (floorScratch[12] + floorScratch[13]);
}

function lineNear(db, hz, radius) {
  let k = Math.round(hz);
  for (let i = Math.ceil(hz - radius); i <= hz + radius; i++) if (db[i] > db[k]) k = i;
  const a = db[k - 1], b = db[k], c = db[k + 1];
  if (b <= a || b <= c || b < -85) return null;
  return { hz: k + 0.5 * (a - c) / (a - 2 * b + c), margin: b - noiseFloor(db, k) };
}

function findGrid(db, maxH, margin, lockedMains = 0) {
  const mains = lockedMains === 50 || lockedMains === 60 ? [lockedMains] : [50, 60];
  const base = mains.map(f => lineNear(db, f, 2)).filter(p => p && p.margin >= margin);
  if (base.length) return { f0: base.sort((a, b) => b.margin - a.margin)[0].hz, missing: false };

  // After rumble filtering there can be hum with no fundamental. A single 100/120 Hz
  // line could be a voice. Require three aligned overtones, including odd and even ones.
  for (const f of mains) {
    const rows = [];
    for (let h = 2; h <= Math.min(maxH, 8); h++) {
      const line = lineNear(db, h * f, h * 1.3);
      if (line && line.margin > margin + 4) rows.push({ h, hz: line.hz / h });
    }
    const center = percentile(rows.map(p => p.hz), 50);
    const good = rows.filter(p => Math.abs(p.hz - center) < 0.13);
    if (good.length >= 3 && good.some(p => p.h % 2) && good.some(p => !(p.h % 2))) {
      return { f0: percentile(good.map(p => p.hz), 50), missing: true };
    }
  }
  return null;
}

// Bound the probe irrespective of episode length. Quiet percentiles reveal lines under
// vowels, and the upper percentile catches appliances which cycle on and off.
function detect(audio, sr, maxH, margin, lockedMains = 0, preX = null) {
  const frame = new Float64Array(RATE);
  const bins = Math.ceil(Math.min(8, maxH) * 62) + 18;
  const count = Math.min(120, Math.max(1, Math.floor(2 * audio.length / sr) - 1));
  const powers = Array.from({ length: bins }, () => new Float64Array(count));
  // Resample continuously once when bounded (<= 120 s) so overlapping 1 s probes do not
  // redundantly resample the same audio multiple times.
  const probeSrc = preX || (audio.length <= 120 * sr ? resampleAudio(audio, sr, RATE, true) : null);
  for (let j = 0; j < count; j++) {
    let probe;
    if (probeSrc) {
      const start = Math.round(Math.max(0, probeSrc.length - RATE) * j / Math.max(1, count - 1));
      probe = probeSrc.subarray(start, start + RATE);
    } else {
      const start = Math.round(Math.max(0, audio.length - sr) * j / Math.max(1, count - 1));
      probe = resampleAudio(audio.subarray(start, start + sr), sr, RATE, true);
    }
    const { re, im, weight } = spectrum(probe, Math.floor(probe.length / 2), frame);
    for (let k = 0; k < bins; k++) powers[k][j] = (re[k] ** 2 + im[k] ** 2) * 4 / weight ** 2;
  }
  for (const p of [15, 50, 85]) {
    const db = powers.map(v => 10 * Math.log10(percentile(v, p) + 1e-20));
    const grid = findGrid(db, maxH, margin + (p === 85 ? 3 : 0), lockedMains);
    if (grid) return grid;
  }
  return null;
}

function analyseLine(hz, count) {
  const omega = TAU * hz / RATE;
  const cos = new Float64Array(RATE);
  const sin = new Float64Array(RATE);
  for (let i = 0; i < RATE; i++) {
    cos[i] = Math.cos(omega * (i - RATE / 2));
    sin[i] = Math.sin(omega * (i - RATE / 2));
  }
  const re = new Float64Array(count);
  const im = new Float64Array(count);
  const magnitude = new Float64Array(count);
  const valid = new Uint8Array(count);
  const floor = new Float64Array(count);
  // Heterodyne each frame to baseband so adjacent fits have the same phase even between bins.
  function observe(j, frame, power, scale) {
    let a = 0, b = 0;
    for (let i = 0; i < RATE; i++) {
      a += frame[i] * cos[i];
      b += frame[i] * sin[i];
    }
    const phase = omega * j * HOP;
    const c = Math.cos(phase) * scale, s = Math.sin(phase) * scale;
    re[j] = a * c - b * s;
    im[j] = -b * c - a * s;
    magnitude[j] = Math.hypot(re[j], im[j]);
    floor[j] = Math.sqrt(noiseFloor(power, Math.round(hz))) * scale;
  }
  return { hz, observe, re, im, valid, magnitude, floor };
}

// A phase-only periodogram refines a constant frequency across masked speech. Use this much
// stronger estimate only if observations agree throughout the chunk and no mute is evident.
function fitSteady({ re, im, magnitude, floor }, good) {
  const n = re.length;
  if (n < 20 || good.length < Math.max(6, n / 16) || good.at(-1) - good[0] < 0.6 * n) return null;
  const gLen = good.length;
  const ur = new Float64Array(gLen);
  const ui = new Float64Array(gLen);
  for (let i = 0; i < gLen; i++) {
    const j = good[i];
    const inv = 1.0 / (magnitude[j] || 1e-20);
    ur[i] = re[j] * inv;
    ui[i] = im[j] * inv;
  }
  const score = (delta) => {
    // Advance unit phasor via recurrence on contiguous indices (resync every 64 steps or on gaps).
    const stepC = Math.cos(delta), stepS = Math.sin(delta);
    let x = 0.0, y = 0.0;
    let c = 0.0, s = 0.0, prevJ = -2, run = 0;
    for (let i = 0; i < gLen; i++) {
      const j = good[i];
      if (j === prevJ + 1 && run < 64) {
        const nc = c * stepC - s * stepS;
        s = c * stepS + s * stepC;
        c = nc;
        run++;
      } else {
        const ang = delta * j;
        c = Math.cos(ang);
        s = Math.sin(ang);
        run = 0;
      }
      prevJ = j;
      x += ur[i] * c + ui[i] * s;
      y += ui[i] * c - ur[i] * s;
    }
    return x * x + y * y;
  };
  const step = TAU / (16 * n);
  let best = 0.0, rate = 0.0;
  for (let bin = -n; bin <= n; bin++) {
    const delta = bin * step;
    const power = score(delta);
    if (power > best) { rate = delta; best = power; }
  }
  // Golden-section sub-bin refinement prevents phase drift across 30 s chunks.
  const phi = 0.6180339887498949;
  let lo = rate - step;
  let hi = rate + step;
  let x1 = hi - phi * (hi - lo);
  let x2 = lo + phi * (hi - lo);
  let f1 = score(x1);
  let f2 = score(x2);
  for (let iter = 0; iter < 14; iter++) {
    if (f1 > f2) {
      hi = x2;
      x2 = x1;
      f2 = f1;
      x1 = hi - phi * (hi - lo);
      f1 = score(x1);
    } else {
      lo = x1;
      x1 = x2;
      f1 = f2;
      x2 = lo + phi * (hi - lo);
      f2 = score(x2);
    }
  }
  if (f1 > best) { best = f1; rate = x1; }
  if (f2 > best) { best = f2; rate = x2; }
  if (best < (0.76 * gLen) ** 2) return null;
  const x = percentile(good.map(j => re[j] * Math.cos(rate * j) + im[j] * Math.sin(rate * j)), 50);
  const y = percentile(good.map(j => im[j] * Math.cos(rate * j) - re[j] * Math.sin(rate * j)), 50);
  const a = Math.hypot(x, y);
  const real = new Float64Array(n), imag = new Float64Array(n);
  let count = 0, quiet = false;
  for (let j = 0; j < n; j++) {
    const c = Math.cos(rate * j), s = Math.sin(rate * j);
    real[j] = x * c - y * s;
    imag[j] = x * s + y * c;
    if (Math.hypot(re[j] - real[j], im[j] - imag[j]) < 0.6 * a) count++;
    const below = magnitude[j] + 2 * floor[j] < 0.32 * a;
    if (below && quiet) return null;
    quiet = below;
  }
  // A small periodic frequency change can still pass a phase coherence test. In that case
  // preserve the local phase trajectory for the whole harmonic family.
  const residual = good.map(j => Math.hypot(re[j] - real[j], im[j] - imag[j]));
  return count >= Math.max(0.75 * good.length, 0.15 * n) && percentile(residual, 50) < 0.26 * a
    ? [real, imag] : null;
}

// A motor or dimmer may drift. Its kth harmonic turns through k times the fundamental's
// phase. Fit that relationship only where the partial is clear, and require consensus
// before using the fundamental to predict it under a louder voice.
function fitHarmonic(line, good, base, order) {
  const [cos, sin] = base;
  const n = cos.length;
  const a = new Float64Array(n), b = new Float64Array(n);
  const x = [], y = [];
  for (let j = 0; j < n; j++) {
    const level = Math.hypot(cos[j], sin[j]);
    if (level < 1e-5) continue;
    const phase = order * Math.atan2(sin[j], cos[j]);
    a[j] = Math.cos(phase) * level;
    b[j] = Math.sin(phase) * level;
  }
  for (const j of good) {
    const power = a[j] ** 2 + b[j] ** 2;
    if (!power) continue;
    x.push((line.re[j] * a[j] + line.im[j] * b[j]) / power);
    y.push((line.im[j] * a[j] - line.re[j] * b[j]) / power);
  }
  const u = percentile(x, 50), v = percentile(y, 50);
  const tolerance = 0.45 * Math.hypot(u, v);
  const agree = x.filter((p, i) => Math.hypot(p - u, y[i] - v) < tolerance).length;
  if (agree < Math.max(5, 0.7 * good.length)) return null;
  const re = a.map((p, i) => u * p - v * b[i]);
  const im = b.map((p, i) => u * p + v * a[i]);
  return [re, im];
}

function estimate(line, base, order) {
  const { re, im, valid, magnitude } = line;
  let good = [];
  for (let j = 0; j < re.length; j++) if (valid[j]) good.push(j);
  if (good.length < 3) return null;
  // A strong vowel can briefly coincide with a quiet electrical partial. Its magnitude
  // is an outlier even if it happens to be in phase. Do not follow it into the voice.
  const normal = percentile(good.map(j => magnitude[j]), 35);
  good = good.filter(j => magnitude[j] <= normal * 2.2);
  if (good.length < 3) return null;
  const steady = fitSteady(line, good);
  if (steady) return steady;
  if (base) {
    const coupled = fitHarmonic(line, good, base, order);
    if (coupled) return coupled;
  }
  const real = new Float64Array(re.length), imag = new Float64Array(re.length);
  for (const [i, j] of good.entries()) {
    real[j] = re[j];
    imag[j] = im[j];
    const a = good[i - 1];
    if (!i || j - a <= 1 || j - a > 16) continue;
    // Bridge only if both ends predict the same line and it never actually went quiet.
    const smaller = Math.min(magnitude[a], magnitude[j]);
    if (Math.hypot(re[j] - re[a], im[j] - im[a]) > 1.2 * smaller) continue;
    if (magnitude.subarray(a, j).some(v => v < smaller * 0.3)) continue;
    // Bridge in polar coordinates (linear magnitude + unwrapped phase) to avoid
    // Cartesian chord dips when phase rotates across a masked gap.
    const magA = magnitude[a];
    const magJ = magnitude[j];
    const phA = Math.atan2(im[a], re[a]);
    const phJ = Math.atan2(im[j], re[j]);
    let dPh = phJ - phA;
    while (dPh > Math.PI) dPh -= TAU;
    while (dPh < -Math.PI) dPh += TAU;
    for (let k = a + 1; k < j; k++) {
      const t = (k - a) / (j - a);
      const m = magA + (magJ - magA) * t;
      const ph = phA + dPh * t;
      real[k] = m * Math.cos(ph);
      imag[k] = m * Math.sin(ph);
    }
  }
  return [real, imag];
}

function subtract(audio, sr, grid, count, margin, found, mix, preX = null) {
  const x = preX || resampleAudio(audio, sr, RATE, true);
  const n = Math.floor(x.length / HOP) + 1;
  const lines = Array.from({ length: count }, (_, i) => analyseLine(grid.f0 * (i + 1), n));
  const frame = new Float64Array(RATE);
  const power = new Float64Array(MAX_HZ + 18);
  for (let j = 0; j < n; j++) {
    const { re, im, weight } = spectrum(x, j * HOP, frame);
    for (let k = 0; k < power.length; k++) power[k] = re[k] ** 2 + im[k] ** 2;
    for (const line of lines) line.observe(j, frame, power, 2 / weight);
  }

  for (const { re, im, magnitude, floor, valid } of lines) {
    // A passing voice can be louder than a line, but its phase rotates quickly. Require
    // adjacent phase-consistent estimates over at least three consecutive observations.
    let run = 0;
    for (let j = 0; j < n; j++) {
      const k = j ? j - 1 : 1;
      const dot = re[j] * re[k] + im[j] * im[k];
      const strong = magnitude[j] > Math.max(1e-5, floor[j] * dbToLin(margin + 3));
      run = strong && dot > 0.66 * magnitude[j] * magnitude[k] ? run + 1 : 0;
      if (run >= 3) valid.fill(1, j - 2, j + 1);
    }
  }
  for (let j = 0; j < n; j++) {
    if (grid.missing) lines[0].valid[j] = 0;
    const active = grid.missing ? lines.reduce((s, l) => s + l.valid[j], 0) >= 2 : lines[0].valid[j];
    for (const line of lines) {
      if (!active || (!grid.missing && line.magnitude[j] > 6 * lines[0].magnitude[j])) line.valid[j] = 0;
    }
  }
  let out = audio, base = null;
  for (const [k, line] of lines.entries()) {
    const envelope = estimate(line, base, k + 1);
    if (!k) base = envelope;
    if (!envelope) continue;
    found.add(line.hz);
    if (out === audio) out = audio.slice();
    const [re, im] = envelope;
    // Synthesize the correction at the original rate. The voice never makes a resampling trip.
    const omega = TAU * line.hz / sr;
    const c = Math.cos(omega), s = Math.sin(omega);
    let cr = 1, ci = 0;
    for (let i = 0; i < audio.length; i++) {
      const t = Math.min(i * 8 / sr, n - 1);
      const j = Math.min(Math.floor(t), n - 2);
      const a = re[j] + (re[j + 1] - re[j]) * (t - j);
      const b = im[j] + (im[j + 1] - im[j]) * (t - j);
      out[i] -= mix * (a * cr - b * ci);
      const next = cr * c - ci * s;
      ci = cr * s + ci * c;
      cr = next;
    }
  }
  return out;
}

export function dehumTrack(track, cfg, ctx = {}) {
  const c = normalizeConfig(cfg);
  const maxH = Math.min(20, dehumMaxHarmonics(c));
  const margin = dehumMarginDb(c);
  const rawMains = c.stageOverrides?.dehum?.mainsHz;
  const lockedMains = rawMains === 50 || rawMains === 60 ? rawMains : 0;
  const empty = { audio: track.audio, log: `dehum: ${track.name} — no mains hum detected`, metrics: { f0: null, harmonics: [] } };
  if (!maxH || track.audio.length < 0.7 * c.sr) return empty;
  ctx.checkAbort?.();
  const singleChunk = track.audio.length <= Math.trunc(30 * c.sr) + Math.trunc(1.5 * c.sr);
  const preX = singleChunk ? resampleAudio(track.audio, c.sr, RATE, true) : null;
  const grid = detect(track.audio, c.sr, maxH, margin, lockedMains, preX);
  if (!grid) return empty;
  const count = Math.min(maxH, Math.floor(MAX_HZ / grid.f0));
  const found = new Set();
  const mix = repairMix(c, 'dehum');
  const audio = processChunked(
    track.audio,
    c.sr,
    x => subtract(x, c.sr, grid, count, margin, found, mix, x === track.audio ? preX : null),
    {
      chunkS: 30, overlapS: 1.5, checkAbort: ctx.checkAbort,
      onProgress: (done, total) => ctx.onProgress?.(done / total),
    },
  );
  if (!found.size) return empty;
  // Never inject estimated sinusoids into muted digital-silence gaps (>= 5 ms of exact zeros).
  const muteMin = Math.max(1, Math.round(0.005 * c.sr));
  for (let i = 0; i < track.audio.length; ) {
    if (track.audio[i] !== 0) { i++; continue; }
    let j = i + 1;
    while (j < track.audio.length && track.audio[j] === 0) j++;
    if (j - i >= muteMin) audio.fill(0, i, j);
    i = j;
  }
  // A faint line can be detectable well below the speech. Ignore it on
  // clean takes unless it reaches an audible level relative to the voice.
  if (track.clear) {
    let peak = 0, removal = 0;
    for (let i = 0; i < audio.length; i++) {
      peak = Math.max(peak, Math.abs(track.audio[i]));
      removal = Math.max(removal, Math.abs(audio[i] - track.audio[i]));
    }
    if (!mix || removal < 0.005 * mix * peak) return empty;
  }
  const harmonics = [...found].sort((a, b) => a - b);
  return {
    audio,
    log: `dehum: ${track.name} — ${grid.f0.toFixed(2)} Hz mains, tracked ${harmonics.length} line(s)`,
    metrics: { f0: grid.f0, harmonics, missingFundamental: grid.missing },
  };
}
