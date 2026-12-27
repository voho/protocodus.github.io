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

export async function encodeFormat(audio, sr, outFormat, config) {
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
    const bytes = encodeWav(audio, sr, depth);
    const qc = verify(wavChunks(bytes, depth));
    return { bytes, qc, mimeType: 'audio/wav', ext: 'wav', effectiveSr: sr };
  }
  throw new Error(`Unsupported export format: ${outFormat}`);
}
