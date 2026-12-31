// Encodes one generated sample as WAV or FLAC off the main thread using Podcare's encoders.
import { encodeFlac16, encodeWav } from '../../podcare/dsp/master-codec.js';
import { insertFlacVorbisComment } from './flac-meta.js';
import { appendWavChunks, buildAcidChunk, buildListInfoChunk, buildSmplChunk, formatWavComment, noteToMidi } from './wav-meta.js';

onmessage = ({ data: { id, channels, sr, format, meta } }) => {
  try {
    const [type, detail] = format.split('_');
    let bytes;
    if (type === 'flac') {
      bytes = encodeFlac16(channels, sr);
      if (meta) {
        bytes = insertFlacVorbisComment(bytes, {
          title: meta.title || '',
          encoder: 'Protocodus Samplay',
          description: formatWavComment({
            seed: meta.seed,
            bpm: meta.bpm,
            key: meta.key,
            note: meta.note,
          }),
        });
      }
    } else {
      bytes = encodeWav(channels, sr, Number(detail));
      if (meta) {
        const frames = channels[0]?.length || 0;
        const midiNote = noteToMidi(meta.note);
        const loop = Boolean(meta.loop);
        const smpl = buildSmplChunk({ sr, frames, loop, midiNote });
        const acid = buildAcidChunk({
          bpm: meta.bpm,
          bars: meta.bars,
          seconds: frames / Math.max(1, sr),
          loop,
          midiNote,
        });
        const info = buildListInfoChunk({
          title: meta.title || '',
          software: 'Protocodus Samplay',
          comment: formatWavComment({
            seed: meta.seed,
            bpm: meta.bpm,
            key: meta.key,
            note: meta.note,
          }),
        });
        bytes = appendWavChunks(bytes, [smpl, acid, info]);
      }
    }
    postMessage({ id, bytes }, [bytes.buffer]);
  } catch (error) {
    postMessage({ id, error: error?.message || String(error) });
  }
};
