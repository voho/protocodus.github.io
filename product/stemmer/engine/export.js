// Writes one stem as a file. Podcare's encoders, off the page's thread.
import { encodeFlac16, encodeMp3, encodeWav } from '../../podcare/dsp/master-codec.js';

// Podcare's encodeMp3 divides gain by LAME's internal scale (0.95 <= 160 kbps, 0.97 <= 192 kbps)
// assuming a -1 dBTP limiter already ran. Stemmer only normalizes stems to 0 dBFS, so undo that
// boost and leave safe headroom (-1.0 dB at <=160 kbps for hot EDM transients, 0.97 at <=192 kbps,
// -0.5 dB at 320 kbps) to prevent MP3 clipping.
const MP3_160_HEADROOM = 10 ** (-1 / 20);
const MP3_320_HEADROOM = 10 ** (-0.5 / 20);
export const MIX_TRUE_PEAK_CEIL = 10 ** (-0.1 / 20); // -0.1 dBTP

/** Fast 4x Catmull-Rom inter-sample true-peak estimator with per-block bound-skipping and non-finite isolation. */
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
  let thresh = peak * 0.8; // exact 1 / 1.25 Catmull-Rom bound
  const inv128 = 1 / 128;
  const inv16 = 1 / 16;
  let peak128 = peak * 128;
  let peak16 = peak * 16;
  const BLOCK = 64;
  for (let c = 0; c < channels.length; c++) {
    const ch = channels[c];
    const n = ch.length;
    if (n < 4) continue;
    const limit = n - 2;
    for (let start = 1; start < limit; start += BLOCK) {
      const end = start + BLOCK < limit ? start + BLOCK : limit;
      let hi = 0;
      let blockDirty = false;
      const jEnd = end + 2 < n ? end + 2 : n;
      for (let j = start - 1; j < jEnd; j++) {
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
        if (Number.isFinite(peak128)) {
          // Branch-free sliding window for clean blocks (exact power-of-2 inverse scaling keeps bit-exactness).
          let p0 = ch[start - 1];
          let p1 = ch[start];
          let p2 = ch[start + 1];
          let a0 = p0 < 0 ? -p0 : p0;
          let a1 = p1 < 0 ? -p1 : p1;
          let a2 = p2 < 0 ? -p2 : p2;
          for (let i = start; i < end; i++) {
            const p3 = ch[i + 2];
            const a3 = p3 < 0 ? -p3 : p3;
            if (a0 > thresh || a1 > thresh || a2 > thresh || a3 > thresh) {
              let v = -9 * p0 + 111 * p1 + 29 * p2 - 3 * p3;
              if (v < 0) v = -v;
              if (v > peak128) {
                peak = v * inv128; peak128 = peak * 128; peak16 = peak * 16; thresh = peak * 0.8;
              }
              v = -p0 + 9 * p1 + 9 * p2 - p3;
              if (v < 0) v = -v;
              if (v > peak16) {
                peak = v * inv16; peak128 = peak * 128; peak16 = peak * 16; thresh = peak * 0.8;
              }
              v = -3 * p0 + 29 * p1 + 111 * p2 - 9 * p3;
              if (v < 0) v = -v;
              if (v > peak128) {
                peak = v * inv128; peak128 = peak * 128; peak16 = peak * 16; thresh = peak * 0.8;
              }
            }
            p0 = p1; p1 = p2; p2 = p3;
            a0 = a1; a1 = a2; a2 = a3;
          }
        } else {
          // Extreme Float64 fallback (> ~1e306): pre-scale terms before summing so 111 * p1 never overflows to Infinity/NaN.
          for (let i = start; i < end; i++) {
            const p0 = ch[i - 1], p1 = ch[i], p2 = ch[i + 1], p3 = ch[i + 2];
            const q0 = p0 * inv128, q1 = p1 * inv128, q2 = p2 * inv128, q3 = p3 * inv128;
            let v = -9 * q0 + 111 * q1 + 29 * q2 - 3 * q3;
            if (v < 0) v = -v;
            if (Number.isFinite(v) && v > peak) { peak = v; thresh = peak * 0.8; }
            const r0 = p0 * inv16, r1 = p1 * inv16, r2 = p2 * inv16, r3 = p3 * inv16;
            v = -r0 + 9 * r1 + 9 * r2 - r3;
            if (v < 0) v = -v;
            if (Number.isFinite(v) && v > peak) { peak = v; thresh = peak * 0.8; }
            v = -3 * q0 + 29 * q1 + 111 * q2 - 9 * q3;
            if (v < 0) v = -v;
            if (Number.isFinite(v) && v > peak) { peak = v; thresh = peak * 0.8; }
          }
        }
      } else {
        for (let i = start; i < end; i++) {
          const p0 = ch[i - 1];
          const p1 = ch[i];
          const p2 = ch[i + 1];
          const p3 = ch[i + 2];
          if (!Number.isFinite(p0) || !Number.isFinite(p1) || !Number.isFinite(p2) || !Number.isFinite(p3)) continue;
          const a0 = p0 < 0 ? -p0 : p0;
          const a1 = p1 < 0 ? -p1 : p1;
          const a2 = p2 < 0 ? -p2 : p2;
          const a3 = p3 < 0 ? -p3 : p3;
          if (a0 <= thresh && a1 <= thresh && a2 <= thresh && a3 <= thresh) continue;
          let v = (-9 * p0 + 111 * p1 + 29 * p2 - 3 * p3) * inv128;
          if (v < 0) v = -v;
          if (v > peak) { peak = v; peak128 = peak * 128; peak16 = peak * 16; thresh = peak * 0.8; }
          v = (-p0 + 9 * p1 + 9 * p2 - p3) * inv16;
          if (v < 0) v = -v;
          if (v > peak) { peak = v; peak128 = peak * 128; peak16 = peak * 16; thresh = peak * 0.8; }
          v = (-3 * p0 + 29 * p1 + 111 * p2 - 9 * p3) * inv128;
          if (v < 0) v = -v;
          if (v > peak) { peak = v; peak128 = peak * 128; peak16 = peak * 16; thresh = peak * 0.8; }
        }
      }
    }
  }
  return peak;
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
  if (p === 0) {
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
export function prependId3v24(mp3Bytes, meta = {}) {
  if (!(mp3Bytes instanceof Uint8Array) || mp3Bytes.buffer?.detached) return mp3Bytes;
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

/** Appends a standard RIFF LIST/INFO metadata chunk after `data`, keeping offsets 0..43 untouched. */
export function appendWavInfo(wavBytes, meta = {}) {
  if (!(wavBytes instanceof Uint8Array) || wavBytes.buffer?.detached || wavBytes.byteLength < 44) return wavBytes;
  if (wavBytes[0] !== 0x52 || wavBytes[1] !== 0x49 || wavBytes[2] !== 0x46 || wavBytes[3] !== 0x46) return wavBytes; // 'RIFF'
  if (wavBytes[8] !== 0x57 || wavBytes[9] !== 0x41 || wavBytes[10] !== 0x56 || wavBytes[11] !== 0x45) return wavBytes; // 'WAVE'
  const subchunks = [];
  const title = cleanMetaText(meta?.title, 255);
  const software = cleanMetaText(meta?.software ?? 'Protocodus Stemmer', 128);
  if (title) subchunks.push(buildInfoSubchunk('INAM', title));
  if (software) subchunks.push(buildInfoSubchunk('ISFT', software));
  if (!subchunks.length) return wavBytes;

  let bodyLen = 4; // 'INFO'
  for (const sc of subchunks) bodyLen += sc.byteLength;
  const basePad = wavBytes.byteLength & 1; // RIFF chunks start on even offsets
  const totalLen = wavBytes.byteLength + basePad + 8 + bodyLen;
  if (totalLen > 0xffffffff) return wavBytes;
  const out = new Uint8Array(totalLen);
  out.set(wavBytes, 0);
  const view = new DataView(out.buffer);
  let off = wavBytes.byteLength + basePad;
  out[off] = 0x4c; out[off + 1] = 0x49; out[off + 2] = 0x53; out[off + 3] = 0x54; // 'LIST'
  view.setUint32(off + 4, bodyLen, true);
  out[off + 8] = 0x49; out[off + 9] = 0x4e; out[off + 10] = 0x46; out[off + 11] = 0x4f; // 'INFO'
  off += 12;
  for (const sc of subchunks) {
    out.set(sc, off);
    off += sc.byteLength;
  }
  view.setUint32(4, out.byteLength - 8, true);
  return out;
}

/** Inserts a minimal FLAC VORBIS_COMMENT block (type 4: TITLE + ENCODER) right after STREAMINFO. */
export function insertFlacVorbisComment(flacBytes, meta = {}) {
  if (!(flacBytes instanceof Uint8Array) || flacBytes.buffer?.detached || flacBytes.byteLength < 42) return flacBytes;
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
  const scaled = effectiveGain(format, gain);
  if (type === 'mp3') {
    const mp3 = await encodeMp3(channels, sr, Number(detail), scaled);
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
      const { channels, sr, format, gain, meta } = data;
      const bytes = await encodeStem(channels, sr, format, gain, meta);
      const out = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes : bytes.slice();
      postMessage({ bytes: out }, [out.buffer]);
    } catch (error) {
      postMessage({ error: error?.message || String(error) });
    }
  };
}
