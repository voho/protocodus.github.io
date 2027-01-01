// @ts-check
// Writes one stem as a file. Podcare's encoders, off the page's thread.
import { encodeFlac16, encodeMp3, encodeWav } from '../../podcare/dsp/master-codec.js';
import { crc32 } from '../../../assets/js/audio-downloads.js';

// Extends a precomputed IEEE 802.3 CRC-32 across a short trailer without concatenating huge WAV buffers.
let crcTailTable = null;
export function crc32Parts(parts) {
  if (!Array.isArray(parts) || !parts.length) return 0;
  let crc = crc32(parts[0]);
  if (parts.length === 1) return crc;
  if (!crcTailTable) {
    crcTailTable = new Int32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      crcTailTable[i] = c | 0;
    }
  }
  let c = (crc ^ -1) | 0;
  for (let p = 1; p < parts.length; p++) {
    const bytes = parts[p];
    for (let i = 0, n = bytes.length; i < n; i++) {
      c = crcTailTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    }
  }
  return (c ^ -1) >>> 0;
}

// Podcare's encodeMp3 divides gain by LAME's internal scale (0.95 <= 160 kbps, 0.97 <= 192 kbps)
// assuming a -1 dBTP limiter already ran. Stemmer only normalizes stems to 0 dBFS, so undo that
// boost and leave safe headroom (-1.0 dB at <=160 kbps for hot EDM transients, 0.97 at <=192 kbps,
// -0.5 dB at 320 kbps) to prevent MP3 clipping.
const MP3_160_HEADROOM = 10 ** (-1 / 20);
const MP3_320_HEADROOM = 10 ** (-0.5 / 20);
export const MIX_TRUE_PEAK_CEIL = 10 ** (-0.1 / 20); // -0.1 dBTP

// 4x oversampling polyphase Kaiser-sinc FIR (12 taps/phase, beta=6.0, exact 0 dB DC gain per phase).
// Catches near-Fs/4 inter-sample peaks within <0.01 dB (Catmull-Rom underestimates them by ~1.07 dB).
const TP_TAPS = 12;
const TP_HALF = 6;
const { TP_H1, TP_H2, TP_H3, TP_INV_L1 } = (() => {
  const besselI0 = (x) => {
    let sum = 1;
    let term = 1;
    const y = x * x * 0.25;
    for (let k = 1; k < 25; k++) {
      term *= y / (k * k);
      sum += term;
      if (term < 1e-16 * sum) break;
    }
    return sum;
  };
  const beta = 6.0;
  const i0Beta = besselI0(beta);
  const phases = [];
  let maxL1 = 1;
  for (let p = 1; p <= 3; p++) {
    const frac = p / 4;
    const h = new Float64Array(TP_TAPS);
    let sum = 0;
    for (let k = 0; k < TP_TAPS; k++) {
      const t = (k - (TP_HALF - 1)) - frac;
      const u = t / TP_HALF;
      const w = Math.abs(u) <= 1 ? besselI0(beta * Math.sqrt(Math.max(0, 1 - u * u))) / i0Beta : 0;
      const sinc = t === 0 ? 1 : Math.sin(Math.PI * t) / (Math.PI * t);
      h[k] = sinc * w;
      sum += h[k];
    }
    let l1 = 0;
    for (let k = 0; k < TP_TAPS; k++) {
      h[k] /= sum;
      l1 += Math.abs(h[k]);
    }
    phases.push(h);
    if (l1 > maxL1) maxL1 = l1;
  }
  return { TP_H1: phases[0], TP_H2: phases[1], TP_H3: phases[2], TP_INV_L1: 1 / maxL1 };
})();

function scanChannelTruePeak(ch, evalStart, evalEnd, initialPeak, scanSamples) {
  const n = ch.length;
  let peak = initialPeak;
  if (evalEnd <= evalStart || n === 0) return peak;
  if (scanSamples) {
    for (let i = evalStart; i < evalEnd; i++) {
      const v = ch[i];
      const a = v < 0 ? -v : v;
      if (a > peak && a !== Infinity) peak = a;
    }
  }
  if (!peak || n < 2) return peak;
  let thresh = peak * TP_INV_L1;
  const h1 = TP_H1;
  const h2 = TP_H2;
  const h3 = TP_H3;
  const BLOCK = 64;
  for (let start = evalStart; start < evalEnd; start += BLOCK) {
    const end = start + BLOCK < evalEnd ? start + BLOCK : evalEnd;
    let hi = 0;
    let blockDirty = false;
    const jStart = start - (TP_HALF - 1) > 0 ? start - (TP_HALF - 1) : 0;
    const jEnd = end + TP_HALF < n ? end + TP_HALF : n;
    for (let j = jStart; j < jEnd; j++) {
      const v = ch[j];
      const a = v < 0 ? -v : v;
      if (a > hi) {
        if (a === Infinity) blockDirty = true;
        else hi = a;
      } else if (v !== v) {
        blockDirty = true;
      }
    }
    if (!blockDirty && hi <= thresh) continue;
    if (!blockDirty) {
      const fastStart = start > TP_HALF - 1 ? start : TP_HALF - 1;
      const fastEnd = end < n - TP_HALF ? end : n - TP_HALF;
      // Edge samples (clamped extension keeps exact DC gain on short buffers).
      for (let i = start; i < fastStart && i < end; i++) {
        const base = i - (TP_HALF - 1);
        let a = 0, b = 0, d = 0;
        for (let k = 0; k < TP_TAPS; k++) {
          const idx = base + k;
          const s = ch[idx < 0 ? 0 : idx >= n ? n - 1 : idx];
          a += h1[k] * s;
          b += h2[k] * s;
          d += h3[k] * s;
        }
        if (a < 0) a = -a;
        if (b < 0) b = -b;
        if (d < 0) d = -d;
        const m = a > b ? (a > d ? a : d) : (b > d ? b : d);
        if (Number.isFinite(m) && m > peak) { peak = m; thresh = peak * TP_INV_L1; }
      }
      // Interior symmetric 6-tap loop (h2 is symmetric, h3 is exact reverse of h1).
      for (let i = fastStart; i < fastEnd; i++) {
        const base = i - (TP_HALF - 1);
        const last = base + TP_TAPS - 1;
        let a = 0, b = 0, d = 0;
        for (let j = 0; j < TP_HALF; j++) {
          const sL = ch[base + j];
          const sR = ch[last - j];
          const w1 = h1[j];
          const w3 = h3[j];
          a += w1 * sL + w3 * sR;
          b += h2[j] * (sL + sR);
          d += w3 * sL + w1 * sR;
        }
        if (a < 0) a = -a;
        if (b < 0) b = -b;
        if (d < 0) d = -d;
        const m = a > b ? (a > d ? a : d) : (b > d ? b : d);
        if (Number.isFinite(m) && m > peak) { peak = m; thresh = peak * TP_INV_L1; }
      }
      for (let i = fastEnd > start ? fastEnd : start; i < end; i++) {
        const base = i - (TP_HALF - 1);
        let a = 0, b = 0, d = 0;
        for (let k = 0; k < TP_TAPS; k++) {
          const idx = base + k;
          const s = ch[idx < 0 ? 0 : idx >= n ? n - 1 : idx];
          a += h1[k] * s;
          b += h2[k] * s;
          d += h3[k] * s;
        }
        if (a < 0) a = -a;
        if (b < 0) b = -b;
        if (d < 0) d = -d;
        const m = a > b ? (a > d ? a : d) : (b > d ? b : d);
        if (Number.isFinite(m) && m > peak) { peak = m; thresh = peak * TP_INV_L1; }
      }
    } else {
      for (let i = start; i < end; i++) {
        const base = i - (TP_HALF - 1);
        let a = 0, b = 0, d = 0;
        let clean = true;
        for (let k = 0; k < TP_TAPS; k++) {
          const idx = base + k;
          const s = ch[idx < 0 ? 0 : idx >= n ? n - 1 : idx];
          if (!Number.isFinite(s)) { clean = false; break; }
          a += h1[k] * s;
          b += h2[k] * s;
          d += h3[k] * s;
        }
        if (!clean) continue;
        if (a < 0) a = -a;
        if (b < 0) b = -b;
        if (d < 0) d = -d;
        const m = a > b ? (a > d ? a : d) : (b > d ? b : d);
        if (Number.isFinite(m) && m > peak) { peak = m; thresh = peak * TP_INV_L1; }
      }
    }
  }
  return peak;
}

/** Fast 4x polyphase Kaiser-sinc inter-sample true-peak estimator with L1-norm block-skipping and non-finite isolation. */
export function estimateTruePeak(channels, initialPeak = -1) {
  let peak = initialPeak;
  if (peak < 0) {
    peak = 0;
    for (let c = 0; c < channels.length; c++) {
      const ch = channels[c];
      for (let i = 0, n = ch.length; i < n; i++) {
        const v = ch[i];
        const a = v < 0 ? -v : v;
        if (a > peak && a !== Infinity) peak = a;
      }
    }
  }
  if (!peak) return 0;
  for (let c = 0; c < channels.length; c++) {
    const ch = channels[c];
    peak = scanChannelTruePeak(ch, 0, ch.length, peak, false);
  }
  return peak;
}

/** Downmixes multichannel audio (>2ch, e.g. 5.1/7.1/quad/LRC) to stereo preserving center/LFE/surround. */
export function downmixToStereo(channels) {
  if (!Array.isArray(channels) || !channels.length) return [new Float32Array(0)];
  if (channels.length === 1) return [channels[0].slice()];
  if (channels.length === 2) return [channels[0].slice(), channels[1].slice()];
  const count = channels.length;
  let len = 0;
  for (let c = 0; c < count; c++) {
    const l = channels[c]?.length || 0;
    if (l > len) len = l;
  }
  const outL = new Float32Array(len);
  const outR = new Float32Array(len);
  const sq = Math.SQRT1_2;
  const add = (dst, src, g) => {
    if (!src || !g) return;
    for (let i = 0, n = Math.min(len, src.length); i < n; i++) {
      const s = src[i];
      if (Number.isFinite(s)) dst[i] += s * g;
    }
  };
  if (count === 3) {
    // L, R, C
    add(outL, channels[0], 1); add(outL, channels[2], sq);
    add(outR, channels[1], 1); add(outR, channels[2], sq);
  } else if (count === 4) {
    // Quad: FL, FR, SL, SR
    add(outL, channels[0], 1); add(outL, channels[2], sq);
    add(outR, channels[1], 1); add(outR, channels[3], sq);
  } else if (count === 5) {
    // 5.0: FL, FR, C, SL, SR
    add(outL, channels[0], 1); add(outL, channels[2], sq); add(outL, channels[3], sq);
    add(outR, channels[1], 1); add(outR, channels[2], sq); add(outR, channels[4], sq);
  } else if (count === 6) {
    // 5.1: FL, FR, C, LFE, SL, SR (Web Audio speaker order)
    add(outL, channels[0], 1); add(outL, channels[2], sq); add(outL, channels[3], 0.5); add(outL, channels[4], sq);
    add(outR, channels[1], 1); add(outR, channels[2], sq); add(outR, channels[3], 0.5); add(outR, channels[5], sq);
  } else if (count === 7) {
    // 6.1: FL, FR, C, LFE, BC, SL, SR
    add(outL, channels[0], 1); add(outL, channels[2], sq); add(outL, channels[3], 0.5); add(outL, channels[4], sq); add(outL, channels[5], sq);
    add(outR, channels[1], 1); add(outR, channels[2], sq); add(outR, channels[3], 0.5); add(outR, channels[4], sq); add(outR, channels[6], sq);
  } else if (count === 8) {
    // 7.1: FL, FR, C, LFE, BL, BR, SL, SR
    add(outL, channels[0], 1); add(outL, channels[2], sq); add(outL, channels[3], 0.5); add(outL, channels[4], sq); add(outL, channels[6], sq);
    add(outR, channels[1], 1); add(outR, channels[2], sq); add(outR, channels[3], 0.5); add(outR, channels[5], sq); add(outR, channels[7], sq);
  } else {
    add(outL, channels[0], 1);
    add(outR, channels[1], 1);
    for (let c = 2; c < count; c++) {
      if (c === count - 1 && (count & 1)) {
        add(outL, channels[c], sq);
        add(outR, channels[c], sq);
      } else if ((c & 1) === 0) {
        add(outL, channels[c], sq);
      } else {
        add(outR, channels[c], sq);
      }
    }
  }
  let peak = 0;
  for (let i = 0; i < len; i++) {
    if (!Number.isFinite(outL[i])) outL[i] = 0;
    if (!Number.isFinite(outR[i])) outR[i] = 0;
    const aL = Math.abs(outL[i]);
    const aR = Math.abs(outR[i]);
    if (aL > peak) peak = aL;
    if (aR > peak) peak = aR;
  }
  if (peak > 1) {
    const s = 1 / peak;
    for (let i = 0; i < len; i++) {
      outL[i] *= s;
      outR[i] *= s;
    }
  }
  return [outL, outR];
}

/** Shared -0.1 dBTP gain across stems so individual/batch/ZIP exports never inter-sample clip while staying sum-coherent. */
export function stemsTruePeakGain(stemChannelsList, format = 'wav_24') {
  if (format === 'wav_32' || !stemChannelsList?.length) return 1;
  let maxTp = 0;
  for (const channels of stemChannelsList) {
    const tp = estimateTruePeak(channels);
    if (Number.isFinite(tp) && tp > maxTp) maxTp = tp;
  }
  return maxTp > MIX_TRUE_PEAK_CEIL ? MIX_TRUE_PEAK_CEIL / maxTp : 1;
}

/** Yielding, abortable 4x polyphase true-peak scan (bit-exact with stemsTruePeakGain).
 * Reads AudioBuffer slices via copyFromChannel() into one reusable scratch buffer so Firefox
 * detaching getChannelData() views during playback/seek can never interrupt or corrupt the scan.
 * @param {any[]} sources
 * @param {string} [format]
 * @param {{ isAborted?: () => boolean, sliceSamples?: number, yieldFn?: () => Promise<unknown>, range?: any }} [opts]
 */
export async function stemsTruePeakGainAsync(sources, format = 'wav_24', {
  isAborted = () => false,
  sliceSamples = 44100 * 4,
  yieldFn = () => new Promise((resolve) => setTimeout(resolve, 0)),
  range = null,
} = {}) {
  if (format === 'wav_32' || !sources?.length) return 1;
  const pad = TP_HALF;
  const step = Math.max(256, Math.floor(sliceSamples) || 44100 * 4);
  let maxTp = 0;
  let scratch = null;
  for (const src of sources) {
    if (!src) continue;
    const isAudioBuffer = typeof src.copyFromChannel === 'function';
    const chCount = isAudioBuffer ? (src.numberOfChannels || 0) : (src.length || 0);
    for (let c = 0; c < chCount; c++) {
      const totalLen = isAudioBuffer ? (src.length || 0) : (src[c]?.length || 0);
      if (!totalLen) continue;
      const rStart = range && Number.isFinite(range.startSample)
        ? Math.max(0, Math.min(totalLen, Math.floor(range.startSample)))
        : 0;
      const rEnd = range && Number.isFinite(range.endSample)
        ? Math.max(rStart, Math.min(totalLen, Math.ceil(range.endSample)))
        : totalLen;
      const spanLen = rEnd - rStart;
      if (!spanLen) continue;
      const ch = isAudioBuffer ? null : src[c];
      for (let off = 0; off < spanLen; off += step) {
        if (isAborted()) throw new DOMException('Export cancelled', 'AbortError');
        const end = Math.min(spanLen, off + step);
        const winStart = Math.max(0, off - pad);
        const winEnd = Math.min(spanLen, end + pad);
        const winLen = winEnd - winStart;
        let view;
        if (isAudioBuffer) {
          if (!scratch || scratch.length < winLen) scratch = new Float32Array(Math.min(spanLen, step + 2 * pad));
          view = winLen === scratch.length ? scratch : scratch.subarray(0, winLen);
          src.copyFromChannel(view, c, rStart + winStart);
        } else {
          view = winStart === 0 && winEnd === totalLen
            ? ch
            : ch.subarray(rStart + winStart, rStart + winEnd);
        }
        const tp = scanChannelTruePeak(view, off - winStart, end - winStart, maxTp, true);
        if (Number.isFinite(tp) && tp > maxTp) maxTp = tp;
        if (end < spanLen) await yieldFn();
      }
      if (isAborted()) throw new DOMException('Export cancelled', 'AbortError');
      await yieldFn();
    }
  }
  return maxTp > MIX_TRUE_PEAK_CEIL ? MIX_TRUE_PEAK_CEIL / maxTp : 1;
}

/** Slices [startS, endS] into fresh buffers with click-free raised-cosine (Hann) micro-fades at both edges. */
export function sliceWithFades(channels, sr, startS, endS, fadeMs = 5) {
  let srcLen = 0;
  for (let c = 0; c < channels.length; c++) {
    const l = channels[c]?.length || 0;
    if (l > srcLen) srcLen = l;
  }
  if (!srcLen || !(sr > 0)) return channels.map(() => new Float32Array(0));
  const i0 = Number.isFinite(startS) ? Math.max(0, Math.min(srcLen, Math.floor(startS * sr))) : 0;
  const i1 = Number.isFinite(endS) ? Math.max(i0, Math.min(srcLen, Math.ceil(endS * sr))) : srcLen;
  const outLen = i1 - i0;
  const safeFadeMs = Number.isFinite(fadeMs) ? Math.max(0, fadeMs) : 0;
  const fadeLen = Math.min(Math.floor((sr * safeFadeMs) / 1000), outLen >> 2);
  const scale = fadeLen > 1 ? Math.PI / (fadeLen - 1) : 0;
  return channels.map((src) => {
    const out = src.slice(i0, i1);
    const chLen = out.length;
    const chFade = Math.min(fadeLen, chLen >> 2);
    if (chFade > 1) {
      const chScale = chFade === fadeLen ? scale : Math.PI / (chFade - 1);
      for (let i = 0; i < chFade; i++) {
        const w = 0.5 * (1 - Math.cos(i * chScale));
        out[i] *= w;
        out[chLen - 1 - i] *= w;
      }
    }
    return out;
  });
}

export function mp3ScaleForBitrate(bitrateKbps) {
  const br = Math.round(Number(bitrateKbps) || 320);
  if (br <= 160) return MP3_160_HEADROOM;
  if (br <= 192) return 0.97;
  return MP3_320_HEADROOM;
}

export function effectiveGain(format, gain = 1) {
  const safeGain = Number.isFinite(gain) && gain >= 0 ? gain : 1;
  const [type, detail] = format.split('_');
  return type === 'mp3' ? safeGain * mp3ScaleForBitrate(detail) : safeGain;
}

function accumulateStem(out, channels, gain, p, maxLen, sanitize) {
  if (!channels?.[0]) return;
  const isMono = !channels[1];
  const srcL = channels[0];
  const srcR = isMono ? srcL : channels[1];
  const len = Math.min(maxLen, srcL.length, srcR.length);
  const dstL = out[0];
  const dstR = out[1];
  const tail = () => {
    if (isMono || srcL.length === srcR.length) return;
    const lEnd = Math.min(maxLen, srcL.length);
    const rEnd = Math.min(maxLen, srcR.length);
    if (p === 0) {
      for (let i = len; i < lEnd; i++) {
        const l = srcL[i];
        if (!sanitize || Number.isFinite(l)) dstL[i] += l * gain;
      }
      for (let i = len; i < rEnd; i++) {
        const r = srcR[i];
        if (!sanitize || Number.isFinite(r)) dstR[i] += r * gain;
      }
    } else {
      const x = (p <= 0 ? p + 1 : p) * (Math.PI / 2);
      const cosX = Math.cos(x) * gain;
      const sinX = Math.sin(x) * gain;
      if (p <= 0) {
        for (let i = len; i < lEnd; i++) {
          const l = srcL[i];
          if (!sanitize || Number.isFinite(l)) dstL[i] += l * gain;
        }
        for (let i = len; i < rEnd; i++) {
          const r = srcR[i];
          if (!sanitize || Number.isFinite(r)) {
            dstL[i] += r * cosX;
            dstR[i] += r * sinX;
          }
        }
      } else {
        for (let i = len; i < lEnd; i++) {
          const l = srcL[i];
          if (!sanitize || Number.isFinite(l)) {
            dstL[i] += l * cosX;
            dstR[i] += l * sinX;
          }
        }
        for (let i = len; i < rEnd; i++) {
          const r = srcR[i];
          if (!sanitize || Number.isFinite(r)) dstR[i] += r * gain;
        }
      }
    }
  };
  if (p === 0 && !isMono) {
    if (sanitize) {
      if (gain === 1) {
        for (let i = 0; i < len; i++) {
          const l = srcL[i]; const r = srcR[i];
          if (Number.isFinite(l)) dstL[i] += l;
          if (Number.isFinite(r)) dstR[i] += r;
        }
      } else {
        for (let i = 0; i < len; i++) {
          const l = srcL[i]; const r = srcR[i];
          if (Number.isFinite(l)) dstL[i] += l * gain;
          if (Number.isFinite(r)) dstR[i] += r * gain;
        }
      }
    } else if (gain === 1) {
      for (let i = 0; i < len; i++) {
        dstL[i] += srcL[i];
        dstR[i] += srcR[i];
      }
    } else {
      for (let i = 0; i < len; i++) {
        dstL[i] += srcL[i] * gain;
        dstR[i] += srcR[i] * gain;
      }
    }
    tail();
    return;
  }
  if (isMono) {
    // Exact W3C Web Audio StereoPannerNode mono-to-stereo equal-power pan law (no +6 dB hard-pan boost).
    const x = (p + 1) * (Math.PI / 4);
    const gL = Math.cos(x) * gain;
    const gR = Math.sin(x) * gain;
    if (sanitize) {
      for (let i = 0; i < len; i++) {
        const s = srcL[i];
        if (!Number.isFinite(s)) continue;
        dstL[i] += s * gL;
        dstR[i] += s * gR;
      }
    } else {
      for (let i = 0; i < len; i++) {
        const s = srcL[i];
        dstL[i] += s * gL;
        dstR[i] += s * gR;
      }
    }
    return;
  }
  // Exact W3C Web Audio StereoPannerNode stereo-to-stereo equal-power pan law with gain pre-multiplied.
  const x = (p <= 0 ? p + 1 : p) * (Math.PI / 2);
  const cosX = Math.cos(x) * gain;
  const sinX = Math.sin(x) * gain;
  if (p <= 0) {
    if (sanitize) {
      for (let i = 0; i < len; i++) {
        const l = Number.isFinite(srcL[i]) ? srcL[i] * gain : 0;
        const r = Number.isFinite(srcR[i]) ? srcR[i] : 0;
        dstL[i] += l + r * cosX;
        dstR[i] += r * sinX;
      }
    } else {
      for (let i = 0; i < len; i++) {
        const l = srcL[i] * gain;
        const r = srcR[i];
        dstL[i] += l + r * cosX;
        dstR[i] += r * sinX;
      }
    }
  } else if (sanitize) {
    for (let i = 0; i < len; i++) {
      const l = Number.isFinite(srcL[i]) ? srcL[i] : 0;
      const r = Number.isFinite(srcR[i]) ? srcR[i] * gain : 0;
      dstL[i] += l * cosX;
      dstR[i] += r + l * sinX;
    }
  } else {
    for (let i = 0; i < len; i++) {
      const l = srcL[i];
      const r = srcR[i] * gain;
      dstL[i] += l * cosX;
      dstR[i] += r + l * sinX;
    }
  }
  tail();
}

/** Sums audible stem buffers with optional per-stem linear gains and WebAudio constant-power pan. */
export function mixStems(stemList, format = 'wav_24') {
  if (!stemList.length) throw new Error('No audible stems to mix.');
  let len = 0;
  for (let i = 0; i < stemList.length; i++) {
    const ch = stemList[i].channels;
    const l0 = ch[0]?.length || 0;
    const l1 = ch[1]?.length || 0;
    if (l0 > len) len = l0;
    if (l1 > len) len = l1;
  }
  const out = [new Float32Array(len), new Float32Array(len)];
  // Optimistic branch-free pass; falls back to per-sample finite sanitization only if non-finite data appears.
  for (const { channels, gain = 1, pan = 0 } of stemList) {
    if (!Number.isFinite(gain) || gain === 0) continue;
    const p = Number.isFinite(pan) ? Math.max(-1, Math.min(1, pan)) : 0;
    accumulateStem(out, channels, gain, p, len, false);
  }
  // Fuse non-finite check and sample-peak scan into a single pass over `out`.
  let dirty = false;
  let samplePeak = 0;
  for (let c = 0; c < 2 && !dirty; c++) {
    const ch = out[c];
    for (let i = 0; i < len; i++) {
      const v = ch[i];
      const a = v < 0 ? -v : v;
      if (a > samplePeak) {
        if (a === Infinity) { dirty = true; break; }
        samplePeak = a;
      } else if (v !== v) {
        dirty = true;
        break;
      }
    }
  }
  if (dirty) {
    out[0].fill(0);
    out[1].fill(0);
    for (const { channels, gain = 1, pan = 0 } of stemList) {
      if (!Number.isFinite(gain) || gain === 0) continue;
      const p = Number.isFinite(pan) ? Math.max(-1, Math.min(1, pan)) : 0;
      accumulateStem(out, channels, gain, p, len, true);
    }
    // Scrub sums of large finite inputs that overflow Float32Array to +/-Infinity.
    for (let c = 0; c < 2; c++) {
      const ch = out[c];
      for (let i = 0; i < len; i++) {
        if (!Number.isFinite(ch[i])) ch[i] = 0;
      }
    }
    samplePeak = -1;
  }
  if (format !== 'wav_32') {
    const tp = estimateTruePeak(out, samplePeak);
    if (Number.isFinite(tp) && tp > MIX_TRUE_PEAK_CEIL) {
      return { channels: out, gain: MIX_TRUE_PEAK_CEIL / tp };
    }
  }
  return { channels: out, gain: 1 };
}

const utf8 = new TextEncoder();

function cleanMetaText(text, maxBytes = 255) {
  if (typeof text !== 'string') return '';
  const cleaned = text.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  let out = '';
  let bytes = 0;
  for (const ch of cleaned) {
    const cp = ch.codePointAt(0);
    const len = cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
    if (bytes + len > maxBytes) break;
    out += ch;
    bytes += len;
  }
  return out.trim();
}

function writeSynchsafe(view, off, value) {
  view.setUint8(off, (value >>> 21) & 0x7f);
  view.setUint8(off + 1, (value >>> 14) & 0x7f);
  view.setUint8(off + 2, (value >>> 7) & 0x7f);
  view.setUint8(off + 3, value & 0x7f);
}

function buildId3TextFrame(id, text) {
  const raw = utf8.encode(text);
  const payloadLen = 1 + raw.byteLength; // encoding byte (0x03 UTF-8) + text
  const frame = new Uint8Array(10 + payloadLen);
  for (let i = 0; i < 4; i++) frame[i] = id.charCodeAt(i);
  writeSynchsafe(new DataView(frame.buffer), 4, payloadLen);
  frame[10] = 0x03; // UTF-8
  frame.set(raw, 11);
  return frame;
}

/** Prepends a minimal UTF-8 ID3v2.4 header (TIT2 + TSSE, synchsafe sizes) to MP3 bytes. */
/** @param {Uint8Array} mp3Bytes */
export function prependId3v24(mp3Bytes, meta = {}) {
  if (!(mp3Bytes instanceof Uint8Array) || /** @type {ArrayBuffer} */ (mp3Bytes.buffer)?.detached) return mp3Bytes;
  const frames = [];
  const title = cleanMetaText(meta?.title, 255);
  const software = cleanMetaText(meta?.software ?? 'Protocodus Stemmer', 128);
  if (title) frames.push(buildId3TextFrame('TIT2', title));
  if (software) frames.push(buildId3TextFrame('TSSE', software));
  if (!frames.length) return mp3Bytes;

  let bodyLen = 0;
  for (const f of frames) bodyLen += f.byteLength;
  if (bodyLen > 0x0fffffff) return mp3Bytes;
  const out = new Uint8Array(10 + bodyLen + mp3Bytes.byteLength);
  out[0] = 0x49; out[1] = 0x44; out[2] = 0x33; // 'ID3'
  out[3] = 0x04; out[4] = 0x00; out[5] = 0x00; // v2.4.0, no flags
  writeSynchsafe(new DataView(out.buffer), 6, bodyLen);
  let off = 10;
  for (const f of frames) {
    out.set(f, off);
    off += f.byteLength;
  }
  out.set(mp3Bytes, off);
  return out;
}

function buildInfoSubchunk(id, text) {
  const raw = utf8.encode(text);
  const payloadLen = raw.byteLength + 1; // null-terminated
  const paddedLen = payloadLen + (payloadLen & 1);
  const chunk = new Uint8Array(8 + paddedLen);
  for (let i = 0; i < 4; i++) chunk[i] = id.charCodeAt(i);
  new DataView(chunk.buffer).setUint32(4, payloadLen, true);
  chunk.set(raw, 8);
  return chunk;
}

/** Builds just the optional even-pad byte + RIFF LIST/INFO trailer so callers can avoid copying huge WAV buffers. */
export function buildWavInfoTrailer(wavByteLength, meta = {}) {
  if (!Number.isInteger(wavByteLength) || wavByteLength < 44) return null;
  const subchunks = [];
  const title = cleanMetaText(meta?.title, 255);
  const software = cleanMetaText(meta?.software ?? 'Protocodus Stemmer', 128);
  if (title) subchunks.push(buildInfoSubchunk('INAM', title));
  if (software) subchunks.push(buildInfoSubchunk('ISFT', software));
  if (!subchunks.length) return null;

  let bodyLen = 4; // 'INFO'
  for (const sc of subchunks) bodyLen += sc.byteLength;
  const basePad = wavByteLength & 1; // RIFF chunks start on even offsets
  const totalLen = wavByteLength + basePad + 8 + bodyLen;
  if (totalLen > 0xffffffff) return null;
  const trailer = new Uint8Array(basePad + 8 + bodyLen);
  const view = new DataView(trailer.buffer);
  let off = basePad;
  trailer[off] = 0x4c; trailer[off + 1] = 0x49; trailer[off + 2] = 0x53; trailer[off + 3] = 0x54; // 'LIST'
  view.setUint32(off + 4, bodyLen, true);
  trailer[off + 8] = 0x49; trailer[off + 9] = 0x4e; trailer[off + 10] = 0x46; trailer[off + 11] = 0x4f; // 'INFO'
  off += 12;
  for (const sc of subchunks) {
    trailer.set(sc, off);
    off += sc.byteLength;
  }
  return { riffSize: totalLen - 8, trailer };
}

/** Appends a standard RIFF LIST/INFO metadata chunk after `data`, keeping offsets 0..43 untouched. */
/** @param {Uint8Array} wavBytes */
export function appendWavInfo(wavBytes, meta = {}) {
  if (!(wavBytes instanceof Uint8Array) || /** @type {ArrayBuffer} */ (wavBytes.buffer)?.detached || wavBytes.byteLength < 44) return wavBytes;
  if (wavBytes[0] !== 0x52 || wavBytes[1] !== 0x49 || wavBytes[2] !== 0x46 || wavBytes[3] !== 0x46) return wavBytes; // 'RIFF'
  if (wavBytes[8] !== 0x57 || wavBytes[9] !== 0x41 || wavBytes[10] !== 0x56 || wavBytes[11] !== 0x45) return wavBytes; // 'WAVE'
  const built = buildWavInfoTrailer(wavBytes.byteLength, meta);
  if (!built) return wavBytes;
  const out = new Uint8Array(wavBytes.byteLength + built.trailer.byteLength);
  out.set(wavBytes, 0);
  out.set(built.trailer, wavBytes.byteLength);
  new DataView(out.buffer).setUint32(4, built.riffSize, true);
  return out;
}

/** Inserts a minimal FLAC VORBIS_COMMENT block (type 4: TITLE + ENCODER) right after STREAMINFO. */
/** @param {Uint8Array} flacBytes */
export function insertFlacVorbisComment(flacBytes, meta = {}) {
  if (!(flacBytes instanceof Uint8Array) || /** @type {ArrayBuffer} */ (flacBytes.buffer)?.detached || flacBytes.byteLength < 42) return flacBytes;
  if (flacBytes[0] !== 0x66 || flacBytes[1] !== 0x4c || flacBytes[2] !== 0x61 || flacBytes[3] !== 0x43) return flacBytes; // 'fLaC'
  if ((flacBytes[4] & 0x7f) !== 0) return flacBytes; // STREAMINFO must be first
  const streamInfoLen = (flacBytes[5] << 16) | (flacBytes[6] << 8) | flacBytes[7];
  if (streamInfoLen !== 34) return flacBytes;

  const title = cleanMetaText(meta?.title, 255);
  const software = cleanMetaText(meta?.software ?? 'Protocodus Stemmer', 128);
  const comments = [];
  if (title) comments.push(utf8.encode(`TITLE=${title}`));
  if (software) comments.push(utf8.encode(`ENCODER=${software}`));
  if (!comments.length) return flacBytes;

  const vendorBytes = utf8.encode(software || 'Protocodus Stemmer');
  let bodyLen = 4 + vendorBytes.byteLength + 4;
  for (const c of comments) bodyLen += 4 + c.byteLength;
  if (bodyLen > 0xffffff) return flacBytes;

  const wasLast = (flacBytes[4] & 0x80) !== 0;
  const out = new Uint8Array(flacBytes.byteLength + 4 + bodyLen);
  out.set(flacBytes.subarray(0, 42), 0);
  out[4] = flacBytes[4] & 0x7f; // clear STREAMINFO last-block bit

  let off = 42;
  out[off] = (wasLast ? 0x80 : 0) | 4; // VORBIS_COMMENT (type 4)
  out[off + 1] = (bodyLen >>> 16) & 0xff;
  out[off + 2] = (bodyLen >>> 8) & 0xff;
  out[off + 3] = bodyLen & 0xff;
  off += 4;
  const dv = new DataView(out.buffer);
  dv.setUint32(off, vendorBytes.byteLength, true);
  off += 4;
  out.set(vendorBytes, off);
  off += vendorBytes.byteLength;
  dv.setUint32(off, comments.length, true);
  off += 4;
  for (const c of comments) {
    dv.setUint32(off, c.byteLength, true);
    off += 4;
    out.set(c, off);
    off += c.byteLength;
  }
  out.set(flacBytes.subarray(42), off);
  return out;
}

export async function encodeStem(channels, sr, format, gain = 1, meta = null) {
  if (!Array.isArray(channels) || !channels.length || !Number.isFinite(sr) || sr <= 0 || typeof format !== 'string') {
    throw new Error('Invalid export arguments.');
  }
  const [type, detail] = format.split('_');
  if (type !== 'wav' && type !== 'flac' && type !== 'mp3') {
    throw new Error(`Unsupported export format: ${format}`);
  }
  if (type === 'flac' && detail !== '16') {
    throw new Error(`Unsupported FLAC bit depth: ${detail || format}`);
  }
  const scaled = effectiveGain(format, gain);
  if (type === 'mp3') {
    const mp3Channels = channels.length > 2 ? downmixToStereo(channels) : channels;
    const mp3 = await encodeMp3(mp3Channels, sr, Number(detail), scaled);
    return meta ? prependId3v24(mp3, meta) : mp3;
  }
  if (scaled !== 1) for (const channel of channels) for (let i = 0; i < channel.length; i++) channel[i] *= scaled;
  if (type === 'flac') {
    const flac = encodeFlac16(channels, sr);
    return meta ? insertFlacVorbisComment(flac, meta) : flac;
  }
  const wav = encodeWav(channels, sr, Number(detail));
  return appendWavInfo(wav, meta || {});
}

if (typeof postMessage === 'function') {
  onmessage = async ({ data }) => {
    try {
      if (!data || typeof data !== 'object' || !Array.isArray(data.channels) || typeof data.format !== 'string') {
        throw new Error('Invalid export request.');
      }
      const { channels, sr, format, gain, meta, asParts, withCrc } = data;
      // Zero-copy WAV path: patch RIFF size in place and transfer [wav, trailer] without duplicating hundreds of MB.
      if (asParts && format.startsWith('wav_')) {
        if (!channels.length || !Number.isFinite(sr) || sr <= 0) throw new Error('Invalid export arguments.');
        const detail = Number(format.split('_')[1]);
        if (detail !== 16 && detail !== 24 && detail !== 32) {
          throw new Error(`Unsupported export format: ${format}`);
        }
        const scaled = effectiveGain(format, gain);
        if (scaled !== 1) for (const channel of channels) for (let i = 0; i < channel.length; i++) channel[i] *= scaled;
        const wav = encodeWav(channels, sr, detail);
        const built = buildWavInfoTrailer(wav.byteLength, meta || {});
        if (built && wav.byteLength >= 44 && wav[0] === 0x52 && wav[1] === 0x49 && wav[2] === 0x46 && wav[3] === 0x46) {
          new DataView(wav.buffer, wav.byteOffset, wav.byteLength).setUint32(4, built.riffSize, true);
          const head = wav.byteOffset === 0 && wav.byteLength === wav.buffer.byteLength ? wav : wav.slice();
          const tail = built.trailer;
          const parts = [head, tail];
          const msg = { parts, byteLength: head.byteLength + tail.byteLength };
          if (withCrc) msg.crc = crc32Parts(parts);
          postMessage(msg, { transfer: [head.buffer, tail.buffer] });
          return;
        }
        const out = wav.byteOffset === 0 && wav.byteLength === wav.buffer.byteLength ? wav : wav.slice();
        const msg = { parts: [out], byteLength: out.byteLength };
        if (withCrc) msg.crc = crc32(out);
        postMessage(msg, { transfer: [out.buffer] });
        return;
      }
      const bytes = await encodeStem(channels, sr, format, gain, meta);
      const out = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes : bytes.slice();
      if (asParts) {
        const msg = { parts: [out], byteLength: out.byteLength };
        if (withCrc) msg.crc = crc32(out);
        postMessage(msg, { transfer: [out.buffer] });
      } else {
        const msg = { bytes: out };
        if (withCrc) msg.crc = crc32(out);
        postMessage(msg, { transfer: [out.buffer] });
      }
    } catch (error) {
      postMessage({ error: error?.message || String(error) });
    }
  };
}
