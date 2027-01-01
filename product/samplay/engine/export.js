// @ts-check
// Encodes one generated sample as WAV or FLAC off the main thread using Podcare's encoders.
import { encodeFlac16, encodeWav } from '../../podcare/dsp/master-codec.js';
import { insertFlacVorbisComment } from './flac-meta.js';
import { resamplePitch } from './sampler.js';
import { appendWavChunks, buildAcidChunk, buildListInfoChunk, buildSmplChunk, formatWavComment, midiToNoteName, noteToMidi, shiftKeyName, shiftMidiNote } from './wav-meta.js';

const VALID_FORMATS = new Set(['wav_16', 'wav_24', 'wav_32', 'flac_16']);

export function encodeSampleBytes(channels, sr, format, meta = null) {
  if (!Array.isArray(channels) || !channels.length || !channels[0]?.length) {
    throw new Error('Sample audio is empty.');
  }
  if (!Number.isFinite(sr) || sr <= 0) {
    throw new Error('Invalid sample rate.');
  }
  if (typeof format !== 'string' || !VALID_FORMATS.has(format)) {
    throw new Error('Invalid export format.');
  }
  const expectedLen = channels[0].length;
  for (let c = 1; c < channels.length; c++) {
    if (!channels[c] || channels[c].length !== expectedLen) {
      throw new Error('Sample channels have mismatched lengths.');
    }
  }
  const [type, detail] = format.split('_');
  const loop = Boolean(meta?.loop);
  const semitones = Number.isFinite(meta?.semitones) ? Math.max(-12, Math.min(12, Math.round(meta.semitones))) : 0;
  const rate = semitones !== 0 ? 2 ** (semitones / 12) : 1;
  const outChannels = semitones !== 0 ? resamplePitch(channels, semitones, { loop }) : channels;
  const frames = outChannels[0]?.length || 0;
  const midiNote = shiftMidiNote(noteToMidi(meta?.note), semitones);
  const displayNote = semitones !== 0 ? midiToNoteName(midiNote) : (meta?.note || '');
  const displayKey = shiftKeyName(meta?.key || '', semitones);
  const scaledBpm = Number.isFinite(meta?.bpm) && meta.bpm > 0 ? meta.bpm * rate : null;
  const validBpm = scaledBpm !== null && scaledBpm >= 40 && scaledBpm <= 240 ? scaledBpm : null;
  const comment = meta ? formatWavComment({
    seed: meta.seed,
    bpm: validBpm,
    key: displayKey,
    note: displayNote,
    semitones,
  }) : '';

  let bytes;
  if (type === 'flac') {
    bytes = encodeFlac16(outChannels, sr);
    if (meta) {
      bytes = insertFlacVorbisComment(bytes, {
        title: meta.title || '',
        encoder: 'Protocodus Samplay',
        description: comment,
        comment,
        bpm: validBpm,
        key: displayKey,
        loopStart: loop && frames > 0 ? 0 : null,
        loopLength: loop && frames > 0 ? frames : null,
      });
    }
  } else {
    bytes = encodeWav(outChannels, sr, Number(detail));
    if (meta) {
      const smpl = buildSmplChunk({ sr, frames, loop, midiNote });
      const acid = buildAcidChunk({
        bpm: validBpm,
        bars: validBpm !== null ? meta.bars : null,
        seconds: frames / Math.max(1, sr),
        loop,
        midiNote,
      });
      const info = buildListInfoChunk({
        title: meta.title || '',
        software: 'Protocodus Samplay',
        comment,
      });
      bytes = appendWavChunks(bytes, [smpl, acid, info]);
    }
  }
  return bytes;
}

if (typeof postMessage === 'function') {
  onmessage = (event) => {
    const data = event?.data;
    if (!data || typeof data !== 'object') return;
    const { id, channels, sr, format, meta } = data;
    try {
      const bytes = encodeSampleBytes(channels, sr, format, meta);
      const out = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes : bytes.slice();
      /** @type {any} */ (postMessage)({ id, bytes: out }, [out.buffer]);
    } catch (error) {
      postMessage({ id, error: error?.message || String(error) });
    }
  };
}
