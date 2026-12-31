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
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const scratch = new Float32Array(65536);
  for (let offset = 44; offset < bytes.length;) {
    let count = 0;
    for (; count < scratch.length && offset < bytes.length; offset += depth / 8) {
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
  if (!clean) return '';
  // Cap by UTF-8 bytes without splitting a multi-byte code point.
  const bytes = [];
  for (const ch of clean) {
    const encoded = utf8.encode(ch);
    if (bytes.length + encoded.length > maxBytes) break;
    bytes.push(...encoded);
  }
  return new Uint8Array(bytes);
}

/** Append an even-aligned RIFF LIST/INFO chunk (INAM/ISFT) after PCM data, keeping offsets 0..43 intact. */
export function appendWavInfo(wavBytes, info) {
  if (!info || typeof info !== 'object') return wavBytes;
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
  if (!subchunks.length) return wavBytes;

  const basePad = wavBytes.byteLength & 1;
  const listBodyLen = 4 + subSize; // 'INFO' + subchunks
  const out = new Uint8Array(wavBytes.byteLength + basePad + 8 + listBodyLen);
  out.set(wavBytes, 0);
  let off = wavBytes.byteLength + basePad;
  out[off++] = 0x4c; // 'L'
  out[off++] = 0x49; // 'I'
  out[off++] = 0x53; // 'S'
  out[off++] = 0x54; // 'T'
  const dv = new DataView(out.buffer);
  dv.setUint32(off, listBodyLen, true);
  off += 4;
  out[off++] = 0x49; // 'I'
  out[off++] = 0x4e; // 'N'
  out[off++] = 0x46; // 'F'
  out[off++] = 0x4f; // 'O'
  for (const chunk of subchunks) {
    out.set(chunk, off);
    off += chunk.length;
  }
  // Update RIFF chunk size at offset 4 while leaving offsets 0..3 and 8..43 untouched.
  dv.setUint32(4, out.byteLength - 8, true);
  return out;
}

export async function encodeFormat(audio, sr, outFormat, config, metadata = null) {
  const fmt = String(outFormat || 'wav16').trim().toLowerCase().replace(/[-_]/g, '');
  const cfg = normalizeConfig(config);
  if (['mp3160', 'mp3320', 'mp3'].includes(fmt)) {
    return deliverMp3(audio, sr, fmt === 'mp3160' ? 160 : 320, cfg);
  }
  const verify = (chunks) => ({ ...verifyChunks(chunks, sr, cfg, audio.length), verified: true });
  if (fmt === 'flac16' || fmt === 'flac') {
    let qc;
    const bytes = encodeFlac16(audio, sr, (pcm) => { qc = verify(pcm16Chunks(pcm)); });
    return { bytes, qc, mimeType: 'audio/flac', ext: 'flac', effectiveSr: sr };
  }
  const wav = /^wav(16|24|32f?)?$/.exec(fmt);
  if (wav) {
    const depth = parseInt(wav[1] || '16', 10);
    const raw = encodeWav(audio, sr, depth);
    const qc = verify(wavChunks(raw, depth));
    const bytes = metadata ? appendWavInfo(raw, metadata) : raw;
    return { bytes, qc, mimeType: 'audio/wav', ext: 'wav', effectiveSr: sr };
  }
  throw new Error(`Unsupported export format: ${outFormat}`);
}
