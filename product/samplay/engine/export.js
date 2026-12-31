// Encodes one generated sample as WAV or FLAC off the main thread using Podcare's encoders.
import { encodeFlac16, encodeWav } from '../../podcare/dsp/master-codec.js';
import { appendWavChunks, buildAcidChunk, buildSmplChunk, noteToMidi } from './wav-meta.js';

onmessage = ({ data: { id, channels, sr, format, meta } }) => {
  try {
    const [type, detail] = format.split('_');
    let bytes;
    if (type === 'flac') {
      bytes = encodeFlac16(channels, sr);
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
        bytes = appendWavChunks(bytes, [smpl, acid]);
      }
    }
    postMessage({ id, bytes }, [bytes.buffer]);
  } catch (error) {
    postMessage({ id, error: error?.message || String(error) });
  }
};
