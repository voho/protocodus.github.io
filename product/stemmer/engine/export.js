// Writes one stem as a file. Podcare's encoders, off the page's thread.
import { encodeFlac16, encodeMp3, encodeWav } from '../../podcare/dsp/master-codec.js';

onmessage = async ({ data: { channels, sr, format, gain } }) => {
  try {
    const [type, detail] = format.split('_');
    if (gain !== 1) for (const channel of channels) for (let i = 0; i < channel.length; i++) channel[i] *= gain;
    const bytes = type === 'mp3' ? await encodeMp3(channels, sr, Number(detail))
      : type === 'flac' ? encodeFlac16(channels, sr) : encodeWav(channels, sr, Number(detail));
    postMessage({ bytes }, [bytes.buffer]);
  } catch (error) {
    postMessage({ error: error?.message || String(error) });
  }
};
