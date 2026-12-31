// Writes one stem as a file. Podcare's encoders, off the page's thread.
import { encodeFlac16, encodeMp3, encodeWav } from '../../podcare/dsp/master-codec.js';

// Podcare's encodeMp3 divides gain by LAME's internal scale (0.95 <= 160 kbps, 0.97 <= 192 kbps)
// assuming a -1 dBTP limiter already ran. Stemmer only normalizes stems to 0 dBFS, so undo that
// boost and leave safe headroom (-1.0 dB at <=160 kbps for hot EDM transients, 0.97 at <=192 kbps,
// -0.2 dB at 320 kbps) to prevent MP3 clipping.
const MP3_160_HEADROOM = 10 ** (-1 / 20);
const MP3_320_HEADROOM = 10 ** (-0.2 / 20);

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

/** Sums audible stem buffers with optional per-stem linear gains and avoids clipping on non-float formats. */
export function mixStems(stemList, format = 'wav_24') {
  if (!stemList.length) throw new Error('No audible stems to mix.');
  const len = stemList[0].channels[0].length;
  const out = [new Float32Array(len), new Float32Array(len)];
  for (const { channels, gain = 1 } of stemList) {
    if (gain === 0) continue;
    for (let c = 0; c < 2; c++) {
      const src = channels[c];
      const dst = out[c];
      if (gain === 1) {
        for (let i = 0; i < len; i++) dst[i] += src[i];
      } else {
        for (let i = 0; i < len; i++) dst[i] += src[i] * gain;
      }
    }
  }
  let peak = 1;
  if (format !== 'wav_32') {
    for (let c = 0; c < 2; c++) {
      const ch = out[c];
      for (let i = 0; i < len; i++) {
        const a = Math.abs(ch[i]);
        if (a > peak) peak = a;
      }
    }
  }
  return { channels: out, gain: peak > 1 ? 1 / peak : 1 };
}

export async function encodeStem(channels, sr, format, gain = 1) {
  const [type, detail] = format.split('_');
  const scaled = effectiveGain(format, gain);
  if (type === 'mp3') return encodeMp3(channels, sr, Number(detail), scaled);
  if (scaled !== 1) for (const channel of channels) for (let i = 0; i < channel.length; i++) channel[i] *= scaled;
  return type === 'flac' ? encodeFlac16(channels, sr) : encodeWav(channels, sr, Number(detail));
}

if (typeof postMessage === 'function') {
  onmessage = async ({ data: { channels, sr, format, gain } }) => {
    try {
      const bytes = await encodeStem(channels, sr, format, gain);
      postMessage({ bytes }, [bytes.buffer]);
    } catch (error) {
      postMessage({ error: error?.message || String(error) });
    }
  };
}
