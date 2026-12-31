// Writes one stem as a file. Podcare's encoders, off the page's thread.
import { encodeFlac16, encodeMp3, encodeWav } from '../../podcare/dsp/master-codec.js';

// Podcare's encodeMp3 divides gain by LAME's internal scale (0.95 <= 160 kbps, 0.97 <= 192 kbps)
// assuming a -1 dBTP limiter already ran. Stemmer only normalizes stems to 0 dBFS, so undo that
// boost and leave safe headroom (-1.0 dB at <=160 kbps for hot EDM transients, 0.97 at <=192 kbps,
// -0.5 dB at 320 kbps) to prevent MP3 clipping.
const MP3_160_HEADROOM = 10 ** (-1 / 20);
const MP3_320_HEADROOM = 10 ** (-0.5 / 20);
export const MIX_TRUE_PEAK_CEIL = 10 ** (-0.1 / 20); // -0.1 dBTP

/** Fast 4x Catmull-Rom inter-sample true-peak estimator with block bound-skipping. */
export function estimateTruePeak(channels) {
  let peak = 0;
  let hasNonFinite = false;
  for (const ch of channels) {
    const n = ch.length;
    for (let i = 0; i < n; i++) {
      const v = ch[i];
      const a = v < 0 ? -v : v;
      if (a > peak) {
        if (a === Infinity) hasNonFinite = true;
        else peak = a;
      } else if (v !== v) {
        hasNonFinite = true;
      }
    }
  }
  if (!peak) return 0;
  const thresh = peak / 1.25;
  const BLOCK = 64;
  for (const ch of channels) {
    const n = ch.length;
    if (n < 4) continue;
    for (let start = 1; start < n - 2; start += BLOCK) {
      const end = start + BLOCK < n - 2 ? start + BLOCK : n - 2;
      if (!hasNonFinite) {
        let hi = 0;
        const jEnd = end + 2 < n ? end + 2 : n;
        for (let j = start - 1; j < jEnd; j++) {
          const v = ch[j];
          const a = v < 0 ? -v : v;
          if (a > hi) hi = a;
        }
        if (hi <= thresh) continue;
      }
      for (let i = start; i < end; i++) {
        const p0 = ch[i - 1];
        const p1 = ch[i];
        const p2 = ch[i + 1];
        const p3 = ch[i + 2];
        if (hasNonFinite && (!Number.isFinite(p0) || !Number.isFinite(p1) || !Number.isFinite(p2) || !Number.isFinite(p3))) continue;
        // Cubic Catmull-Rom cannot exceed 1.25x the local 4-sample max magnitude.
        const a0 = p0 < 0 ? -p0 : p0;
        const a1 = p1 < 0 ? -p1 : p1;
        const a2 = p2 < 0 ? -p2 : p2;
        const a3 = p3 < 0 ? -p3 : p3;
        if (a0 <= thresh && a1 <= thresh && a2 <= thresh && a3 <= thresh) continue;
        const c0 = 2 * p1;
        const c1 = -p0 + p2;
        const c2 = 2 * p0 - 5 * p1 + 4 * p2 - p3;
        const c3 = -p0 + 3 * p1 - 3 * p2 + p3;
        // Evaluate t = 0.25, 0.5, 0.75
        let v = 0.5 * (c0 + c1 * 0.25 + c2 * 0.0625 + c3 * 0.015625);
        if (v < 0) v = -v;
        if (v > peak) peak = v;
        v = 0.5 * (c0 + c1 * 0.5 + c2 * 0.25 + c3 * 0.125);
        if (v < 0) v = -v;
        if (v > peak) peak = v;
        v = 0.5 * (c0 + c1 * 0.75 + c2 * 0.5625 + c3 * 0.421875);
        if (v < 0) v = -v;
        if (v > peak) peak = v;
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
  const srcLen = channels[0]?.length || 0;
  if (!srcLen || !(sr > 0)) return channels.map(() => new Float32Array(0));
  const i0 = Number.isFinite(startS) ? Math.max(0, Math.min(srcLen, Math.floor(startS * sr))) : 0;
  const i1 = Number.isFinite(endS) ? Math.max(i0, Math.min(srcLen, Math.ceil(endS * sr))) : srcLen;
  const outLen = i1 - i0;
  const fadeLen = Math.min(Math.floor((sr * Math.max(0, fadeMs)) / 1000), outLen >> 2);
  const scale = fadeLen > 1 ? Math.PI / (fadeLen - 1) : 0;
  return channels.map((src) => {
    const out = src.slice(i0, i1);
    if (fadeLen > 1) {
      for (let i = 0; i < fadeLen; i++) {
        const w = 0.5 * (1 - Math.cos(i * scale));
        out[i] *= w;
        out[outLen - 1 - i] *= w;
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
  const [type, detail] = format.split('_');
  return type === 'mp3' ? gain * mp3ScaleForBitrate(detail) : gain;
}

/** Sums audible stem buffers with optional per-stem linear gains and WebAudio constant-power pan. */
export function mixStems(stemList, format = 'wav_24') {
  if (!stemList.length) throw new Error('No audible stems to mix.');
  const len = stemList[0].channels[0].length;
  const out = [new Float32Array(len), new Float32Array(len)];
  for (const { channels, gain = 1, pan = 0 } of stemList) {
    if (!Number.isFinite(gain) || gain === 0) continue;
    const p = Number.isFinite(pan) ? Math.max(-1, Math.min(1, pan)) : 0;
    if (p === 0) {
      for (let c = 0; c < 2; c++) {
        const src = channels[c];
        const dst = out[c];
        if (gain === 1) {
          for (let i = 0; i < len; i++) {
            const s = src[i];
            if (Number.isFinite(s)) dst[i] += s;
          }
        } else {
          for (let i = 0; i < len; i++) {
            const s = src[i];
            if (Number.isFinite(s)) dst[i] += s * gain;
          }
        }
      }
    } else {
      // Exact W3C Web Audio StereoPannerNode stereo-to-stereo equal-power pan law.
      const x = (p <= 0 ? p + 1 : p) * (Math.PI / 2);
      const cosX = Math.cos(x);
      const sinX = Math.sin(x);
      const srcL = channels[0];
      const srcR = channels[1];
      const dstL = out[0];
      const dstR = out[1];
      if (p <= 0) {
        for (let i = 0; i < len; i++) {
          const l = Number.isFinite(srcL[i]) ? srcL[i] * gain : 0;
          const r = Number.isFinite(srcR[i]) ? srcR[i] * gain : 0;
          dstL[i] += l + r * cosX;
          dstR[i] += r * sinX;
        }
      } else {
        for (let i = 0; i < len; i++) {
          const l = Number.isFinite(srcL[i]) ? srcL[i] * gain : 0;
          const r = Number.isFinite(srcR[i]) ? srcR[i] * gain : 0;
          dstL[i] += l * cosX;
          dstR[i] += r + l * sinX;
        }
      }
    }
  }
  if (format !== 'wav_32') {
    const tp = estimateTruePeak(out);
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
    const len = utf8.encode(ch).byteLength;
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
  const frames = [];
  const title = cleanMetaText(meta?.title, 255);
  const software = cleanMetaText(meta?.software ?? 'Protocodus Stemmer', 128);
  if (title) frames.push(buildId3TextFrame('TIT2', title));
  if (software) frames.push(buildId3TextFrame('TSSE', software));
  if (!frames.length) return mp3Bytes;

  let bodyLen = 0;
  for (const f of frames) bodyLen += f.byteLength;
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
  const subchunks = [];
  const title = cleanMetaText(meta?.title, 255);
  const software = cleanMetaText(meta?.software ?? 'Protocodus Stemmer', 128);
  if (title) subchunks.push(buildInfoSubchunk('INAM', title));
  if (software) subchunks.push(buildInfoSubchunk('ISFT', software));
  if (!subchunks.length || wavBytes.byteLength < 44) return wavBytes;

  let bodyLen = 4; // 'INFO'
  for (const sc of subchunks) bodyLen += sc.byteLength;
  const basePad = wavBytes.byteLength & 1; // RIFF chunks start on even offsets
  const out = new Uint8Array(wavBytes.byteLength + basePad + 8 + bodyLen);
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
  if (flacBytes.byteLength < 42) return flacBytes;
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
  const [type, detail] = format.split('_');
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
  onmessage = async ({ data: { channels, sr, format, gain, meta } }) => {
    try {
      const bytes = await encodeStem(channels, sr, format, gain, meta);
      postMessage({ bytes }, [bytes.buffer]);
    } catch (error) {
      postMessage({ error: error?.message || String(error) });
    }
  };
}
