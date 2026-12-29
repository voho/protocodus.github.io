// Encodes one generated sample as WAV or FLAC off the main thread using Podcare's encoders.
import { encodeFlac16, encodeWav } from '../../podcare/dsp/master-codec.js';

onmessage = ({ data: { id, channels, sr, format } }) => {
  try {
    const [type, detail] = format.split('_');
    const bytes = type === 'flac'
      ? encodeFlac16(channels, sr)
      : encodeWav(channels, sr, Number(detail));
    postMessage({ id, bytes }, [bytes.buffer]);
  } catch (error) {
    postMessage({ id, error: error?.message || String(error) });
  }
};
