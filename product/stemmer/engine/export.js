// Writes one stem as a file. Podcare's encoders, off the page's thread.
import { encodeFlac16, encodeMp3, encodeWav } from '../../podcare/dsp/master-codec.js';

// Podcare's encodeMp3 divides gain by LAME's internal scale (0.95 <= 160 kbps, 0.97 <= 192 kbps)
// assuming a -1 dBTP limiter already ran. Stemmer only normalizes stems to 0 dBFS, so undo that
// boost and leave safe headroom (-1.0 dB at <=160 kbps for hot EDM transients, 0.97 at <=192 kbps,
// -0.5 dB at 320 kbps) to prevent MP3 clipping.
const MP3_160_HEADROOM = 10 ** (-1 / 20);
const MP3_320_HEADROOM = 10 ** (-0.5 / 20);
export const MIX_TRUE_PEAK_CEIL = 10 ** (-0.1 / 20); // -0.1 dBTP

/** Fast 4x Catmull-Rom inter-sample true-peak estimator with bound-skipping for quiet samples. */
export function estimateTruePeak(channels) {
  let peak = 0;
  for (const ch of channels) {
    const n = ch.length;
    for (let i = 0; i < n; i++) {
      const a = Math.abs(ch[i]);
      if (Number.isFinite(a) && a > peak) peak = a;
    }
  }
  const thresh = peak / 1.25;
  for (const ch of channels) {
    const n = ch.length;
    for (let i = 1; i < n - 2; i++) {
      const p0 = ch[i - 1];
      const p1 = ch[i];
      const p2 = ch[i + 1];
      const p3 = ch[i + 2];
      if (!Number.isFinite(p0) || !Number.isFinite(p1) || !Number.isFinite(p2) || !Number.isFinite(p3)) continue;
      // Cubic Catmull-Rom cannot exceed 1.25x the local 4-sample max magnitude.
      if (Math.abs(p0) <= thresh && Math.abs(p1) <= thresh && Math.abs(p2) <= thresh && Math.abs(p3) <= thresh) continue;
      const c0 = 2 * p1;
      const c1 = -p0 + p2;
      const c2 = 2 * p0 - 5 * p1 + 4 * p2 - p3;
      const c3 = -p0 + 3 * p1 - 3 * p2 + p3;
      // Evaluate t = 0.25, 0.5, 0.75
      const v25 = Math.abs(0.5 * (c0 + c1 * 0.25 + c2 * 0.0625 + c3 * 0.015625));
      if (v25 > peak) peak = v25;
      const v50 = Math.abs(0.5 * (c0 + c1 * 0.5 + c2 * 0.25 + c3 * 0.125));
      if (v50 > peak) peak = v50;
      const v75 = Math.abs(0.5 * (c0 + c1 * 0.75 + c2 * 0.5625 + c3 * 0.421875));
      if (v75 > peak) peak = v75;
    }
  }
  return peak;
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

export async function encodeStem(channels, sr, format, gain = 1, meta = null) {
  const [type, detail] = format.split('_');
  const scaled = effectiveGain(format, gain);
  if (type === 'mp3') {
    const mp3 = await encodeMp3(channels, sr, Number(detail), scaled);
    return meta ? prependId3v24(mp3, meta) : mp3;
  }
  if (scaled !== 1) for (const channel of channels) for (let i = 0; i < channel.length; i++) channel[i] *= scaled;
  if (type === 'flac') return encodeFlac16(channels, sr);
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
