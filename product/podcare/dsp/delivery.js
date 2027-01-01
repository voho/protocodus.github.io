// @ts-check
/**
 * Verify the actual delivered samples. MP3 may change the peaks after the
 * last limiter. Lossless formats are metered after bit-depth conversion.
 * Runs only on the export worker, with bounded scratch space for decoding.
 */
import { normalizeConfig, resampleAudio, dbToLin } from './core.js';
import {
  encodeWav, encodeFlac16, encodeMp3, effectiveMp3SampleRate, verifyChunks, verifyDelivery,
} from './master-codec.js';

export function loadMp3Decoder() {
  return import('../vendor/mpg123-decoder.min.mjs');
}

function* decodeMp3(decoder, bytes, sr) {
  for (let i = 0; i < bytes.length; i += 65536) {
    const part = decoder.decode(bytes.subarray(i, i + 65536));
    if (part.errors?.length || (part.samplesDecoded && part.sampleRate !== sr)) {
      throw new Error('MP3 verification failed. Try a WAV download.');
    }
    if (part.samplesDecoded) yield part.channelData[0];
  }
}

async function deliverMp3(audio, sr, bitrate, cfg) {
  const effectiveSr = effectiveMp3SampleRate(sr, bitrate);
  const source = effectiveSr === sr ? audio : resampleAudio(audio, sr, effectiveSr);
  const info = { effectiveSr, ext: 'mp3', mimeType: 'audio/mpeg' };
  let decoder;
  try {
    const { MPEGDecoder } = await loadMp3Decoder();
    decoder = new MPEGDecoder();
    await decoder.ready;
  } catch {
    try { decoder?.free?.(); } catch {}
    // A cached encoder may still be available after going offline.
    const qc = verifyDelivery(source, effectiveSr, cfg);
    qc.warnings.push('MP3 verification is unavailable. Measurements are for the uncompressed audio.');
    return { ...info, bytes: await encodeMp3(source, effectiveSr, bitrate), qc: { ...qc, ok: false, verified: false } };
  }
  try {
    let adjustmentDb = 0;
    for (let pass = 0; ; pass++) {
      if (pass) await decoder.reset();
      const bytes = await encodeMp3(source, effectiveSr, bitrate, dbToLin(adjustmentDb));
      const qc = verifyChunks(decodeMp3(decoder, bytes, effectiveSr), effectiveSr, cfg, source.length);
      const over = qc.truePeakDb - cfg.truePeakDb;
      if (!cfg.master || !qc.finite || over <= 0 || pass === 2) {
        return { ...info, bytes, qc: { ...qc, adjustmentDb, verified: true } };
      }
      // Always re-encode the original float samples. Encoded peaks vary
      // slightly with gain, so allow a small guard on the second attempt.
      adjustmentDb -= over + (pass ? 0.3 : 0.12);
    }
  } finally {
    decoder.free();
  }
}

function* pcm16Chunks(pcm) {
  const scratch = new Float32Array(65536);
  for (let pos = 0; pos < pcm.length; pos += scratch.length) {
    const count = Math.min(scratch.length, pcm.length - pos);
    for (let i = 0; i < count; i++) scratch[i] = pcm[pos + i] / 32768;
    yield scratch.subarray(0, count);
  }
}

function* wavChunks(bytes, depth) {
  const step = depth / 8;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const scratch = new Float32Array(65536);
  for (let offset = 44; offset + step <= bytes.length;) {
    let count = 0;
    for (; count < scratch.length && offset + step <= bytes.length; offset += step) {
      if (depth === 16) scratch[count++] = view.getInt16(offset, true) / 32768;
      if (depth === 24) scratch[count++] = ((view.getInt8(offset + 2) << 16) | view.getUint16(offset, true)) / 8388608;
      if (depth === 32) scratch[count++] = view.getFloat32(offset, true);
    }
    yield scratch.subarray(0, count);
  }
}

const utf8 = new TextEncoder();

function cleanInfoText(value, maxBytes = 255) {
  const clean = String(value ?? '').replace(/[\x00-\x1f\x7f]+/g, ' ').trim();
  if (!clean) return new Uint8Array(0);
  const encoded = utf8.encode(clean);
  if (encoded.byteLength <= maxBytes) return encoded;
  // Walk back past UTF-8 continuation bytes so we never split a multi-byte code point.
  let end = maxBytes;
  while (end > 0 && (encoded[end] & 0xc0) === 0x80) end--;
  return encoded.subarray(0, end);
}

function buildWavInfoTrailer(wavBytes, info) {
  if (!info || typeof info !== 'object' || !(wavBytes instanceof Uint8Array) || wavBytes.byteLength < 44) {
    return null;
  }
  if (
    wavBytes[0] !== 0x52 || wavBytes[1] !== 0x49 || wavBytes[2] !== 0x46 || wavBytes[3] !== 0x46 ||
    wavBytes[8] !== 0x57 || wavBytes[9] !== 0x41 || wavBytes[10] !== 0x56 || wavBytes[11] !== 0x45
  ) {
    return null;
  }
  const subchunks = [];
  const entries = [
    ['INAM', info.title],
    ['ISFT', info.software ?? 'Protocodus Podcare'],
  ];
  let subSize = 0;
  for (const [id, raw] of entries) {
    const text = cleanInfoText(raw);
    if (!text.length) continue;
    const payloadLen = text.length + 1; // NUL-terminated
    const paddedLen = payloadLen + (payloadLen & 1);
    const chunk = new Uint8Array(8 + paddedLen);
    for (let i = 0; i < 4; i++) chunk[i] = id.charCodeAt(i);
    new DataView(chunk.buffer).setUint32(4, payloadLen, true);
    chunk.set(text, 8);
    subchunks.push(chunk);
    subSize += chunk.length;
  }
  if (!subchunks.length) return null;

  const basePad = wavBytes.byteLength & 1;
  const listBodyLen = 4 + subSize; // 'INFO' + subchunks
  const totalLen = wavBytes.byteLength + basePad + 8 + listBodyLen;
  if (totalLen - 8 > 0xffffffff) return null;

  const trailer = new Uint8Array(basePad + 8 + listBodyLen);
  let off = basePad;
  trailer[off++] = 0x4c; // 'L'
  trailer[off++] = 0x49; // 'I'
  trailer[off++] = 0x53; // 'S'
  trailer[off++] = 0x54; // 'T'
  new DataView(trailer.buffer).setUint32(off, listBodyLen, true);
  off += 4;
  trailer[off++] = 0x49; // 'I'
  trailer[off++] = 0x4e; // 'N'
  trailer[off++] = 0x46; // 'F'
  trailer[off++] = 0x4f; // 'O'
  for (const chunk of subchunks) {
    trailer.set(chunk, off);
    off += chunk.length;
  }
  return trailer;
}

/** Zero-copy RIFF LIST/INFO helper: patches RIFF size in place on `wavBytes` and returns `[wavBytes, trailer]`. */
export function appendWavInfoParts(wavBytes, info) {
  const trailer = buildWavInfoTrailer(wavBytes, info);
  if (!trailer) return [wavBytes];
  new DataView(wavBytes.buffer, wavBytes.byteOffset, wavBytes.byteLength)
    .setUint32(4, wavBytes.byteLength + trailer.byteLength - 8, true);
  return [wavBytes, trailer];
}

/** Append an even-aligned RIFF LIST/INFO chunk (INAM/ISFT) after PCM data, keeping offsets 0..43 intact. */
export function appendWavInfo(wavBytes, info) {
  const trailer = buildWavInfoTrailer(wavBytes, info);
  if (!trailer) return wavBytes;
  const out = new Uint8Array(wavBytes.byteLength + trailer.byteLength);
  out.set(wavBytes, 0);
  out.set(trailer, wavBytes.byteLength);
  // Update RIFF chunk size at offset 4 while leaving offsets 0..3 and 8..43 untouched.
  new DataView(out.buffer).setUint32(4, out.byteLength - 8, true);
  return out;
}

function writeSynchsafe(out, offset, value) {
  out[offset] = (value >>> 21) & 0x7f;
  out[offset + 1] = (value >>> 14) & 0x7f;
  out[offset + 2] = (value >>> 7) & 0x7f;
  out[offset + 3] = value & 0x7f;
}

/** Prepend a minimal UTF-8 ID3v2.4 tag (TIT2/TSSE) with synchsafe sizes before raw MP3 frames. */
export function prependId3v2(mp3Bytes, info) {
  if (!info || typeof info !== 'object') return mp3Bytes;
  const frames = [];
  const entries = [
    ['TIT2', info.title],
    ['TSSE', info.software ?? 'Protocodus Podcare'],
  ];
  let framesSize = 0;
  for (const [id, raw] of entries) {
    const text = cleanInfoText(raw);
    if (!text.length) continue;
    const bodyLen = 1 + text.length; // 0x03 UTF-8 encoding byte + text
    const frame = new Uint8Array(10 + bodyLen);
    for (let i = 0; i < 4; i++) frame[i] = id.charCodeAt(i);
    writeSynchsafe(frame, 4, bodyLen);
    frame[10] = 0x03; // UTF-8
    frame.set(text, 11);
    frames.push(frame);
    framesSize += frame.length;
  }
  if (!frames.length) return mp3Bytes;

  const out = new Uint8Array(10 + framesSize + mp3Bytes.byteLength);
  out[0] = 0x49; // 'I'
  out[1] = 0x44; // 'D'
  out[2] = 0x33; // '3'
  out[3] = 0x04; // ID3v2.4
  out[4] = 0x00;
  out[5] = 0x00;
  writeSynchsafe(out, 6, framesSize);
  let off = 10;
  for (const frame of frames) {
    out.set(frame, off);
    off += frame.length;
  }
  out.set(mp3Bytes, off);
  return out;
}

/** Insert a FLAC VORBIS_COMMENT block (type 4: TITLE/ENCODER) right after STREAMINFO, keeping MD5 and audio frames intact. */
export function insertFlacVorbisComment(flacBytes, info) {
  if (!info || typeof info !== 'object' || flacBytes.byteLength < 42) return flacBytes;
  if (
    flacBytes[0] !== 0x66 || flacBytes[1] !== 0x4c ||
    flacBytes[2] !== 0x61 || flacBytes[3] !== 0x43 ||
    (flacBytes[4] & 0x7f) !== 0
  ) {
    return flacBytes;
  }
  const siLen = (flacBytes[5] << 16) | (flacBytes[6] << 8) | flacBytes[7];
  if (siLen !== 34) return flacBytes;

  const vendorText = cleanInfoText(info.software ?? 'Protocodus Podcare');
  const vendor = vendorText instanceof Uint8Array ? vendorText : new Uint8Array(0);
  const comments = [];
  const entries = [
    ['TITLE', info.title],
    ['ENCODER', info.software ?? 'Protocodus Podcare'],
  ];
  let bodyLen = 4 + vendor.length + 4;
  for (const [key, raw] of entries) {
    const val = cleanInfoText(raw);
    if (!val.length) continue;
    const prefix = utf8.encode(`${key}=`);
    const entry = new Uint8Array(prefix.length + val.length);
    entry.set(prefix, 0);
    entry.set(val, prefix.length);
    comments.push(entry);
    bodyLen += 4 + entry.length;
  }
  if (!comments.length || bodyLen > 0xffffff) return flacBytes;

  const streamInfoEnd = 4 + 4 + siLen; // 42
  const siWasLast = (flacBytes[4] & 0x80) !== 0;
  const blockLen = 4 + bodyLen;
  const out = new Uint8Array(flacBytes.byteLength + blockLen);
  out.set(flacBytes.subarray(0, streamInfoEnd), 0);
  out[4] &= 0x7f; // STREAMINFO is no longer the last metadata block

  let off = streamInfoEnd;
  out[off++] = (siWasLast ? 0x80 : 0x00) | 0x04; // VORBIS_COMMENT (type 4)
  out[off++] = (bodyLen >>> 16) & 0xff;
  out[off++] = (bodyLen >>> 8) & 0xff;
  out[off++] = bodyLen & 0xff;
  const dv = new DataView(out.buffer);
  dv.setUint32(off, vendor.length, true);
  off += 4;
  out.set(vendor, off);
  off += vendor.length;
  dv.setUint32(off, comments.length, true);
  off += 4;
  for (const entry of comments) {
    dv.setUint32(off, entry.length, true);
    off += 4;
    out.set(entry, off);
    off += entry.length;
  }
  out.set(flacBytes.subarray(streamInfoEnd), off);
  return out;
}

export async function encodeFormat(audio, sr, outFormat, config, metadata = null, { asParts = false } = {}) {
  const fmt = String(outFormat || 'wav16').trim().toLowerCase().replace(/[-_]/g, '');
  const cfg = normalizeConfig(config);
  if (['mp3160', 'mp3320', 'mp3'].includes(fmt)) {
    const result = await deliverMp3(audio, sr, fmt === 'mp3160' ? 160 : 320, cfg);
    return metadata ? { ...result, bytes: prependId3v2(result.bytes, metadata) } : result;
  }
  const verify = (chunks) => ({ ...verifyChunks(chunks, sr, cfg, audio.length), verified: true });
  if (fmt === 'flac16' || fmt === 'flac') {
    let qc;
    const raw = encodeFlac16(audio, sr, (pcm) => { qc = verify(pcm16Chunks(pcm)); });
    const bytes = metadata ? insertFlacVorbisComment(raw, metadata) : raw;
    return { bytes, qc, mimeType: 'audio/flac', ext: 'flac', effectiveSr: sr };
  }
  const wav = /^wav(16|24|32f?)?$/.exec(fmt);
  if (wav) {
    const depth = parseInt(wav[1] || '16', 10);
    const raw = encodeWav(audio, sr, depth);
    const qc = verify(wavChunks(raw, depth));
    if (asParts && metadata) {
      const [bytes, trailer] = appendWavInfoParts(raw, metadata);
      return { bytes, trailer: trailer || null, qc, mimeType: 'audio/wav', ext: 'wav', effectiveSr: sr };
    }
    const bytes = metadata ? appendWavInfo(raw, metadata) : raw;
    return { bytes, qc, mimeType: 'audio/wav', ext: 'wav', effectiveSr: sr };
  }
  throw new Error(`Unsupported export format: ${outFormat}`);
}
