import { monoMix } from './core.js';

// Layer III frame sizes depend on MPEG version, sample rate, padding and
// bitrate. Use the stream itself. Cover art must not turn a low-rate file
// into an apparent high-rate one, and VBR can change rate on each frame.
const MPEG1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const MPEG2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];

// Xing and Info follow the side information. VBRI always starts 32
// bytes after the four-byte header. An index can have a different rate.
function hasIndex(bytes, start, end, mpeg1, mono) {
  const x = start + 4 + (mpeg1 ? (mono ? 17 : 32) : (mono ? 9 : 17));
  const id = p => p + 4 <= end ? String.fromCharCode(bytes[p], bytes[p + 1], bytes[p + 2], bytes[p + 3]) : '';
  return (bytes[x] === 88 && id(x) === 'Xing') || (bytes[x] === 73 && id(x) === 'Info') ||
    (bytes[start + 36] === 86 && id(start + 36) === 'VBRI');
}

export function mp3Info(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let p = 0;
  if (bytes[0] === 73 && bytes[1] === 68 && bytes[2] === 51) {
    // ID3v2 uses a 28-bit synchsafe length, excluding header and footer.
    for (let i = 6; i < 10; i++) p = p * 128 + (bytes[i] & 127);
    p += bytes[3] === 4 && (bytes[5] & 16) ? 20 : 10;
  }
  const start = p;
  const header = bytes[p + 1] & 0xfe; // ignore optional CRC
  const version = (header >> 3) & 3;
  const rate = (bytes[p + 2] >> 2) & 3;
  if ((header & 0xe6) !== 0xe2 || version === 1 || rate === 3) return null;
  const sr = [44100, 48000, 32000][rate] / (version === 3 ? 1 : version === 2 ? 2 : 4);
  const rates = version === 3 ? MPEG1 : MPEG2;
  const multiplier = (version === 3 ? 144000 : 72000) / sr;
  let frames = 0, coded = 0, sum = 0, channels = 1;
  while (p + 4 <= bytes.length && bytes[p] === 255 && (bytes[p + 1] & 0xfe) === header) {
    const flags = bytes[p + 2];
    const mono = (bytes[p + 3] >> 6) === 3;
    const kbps = rates[flags >> 4];
    if (!kbps || ((flags >> 2) & 3) !== rate) break;
    const frame = p;
    p += Math.floor(kbps * multiplier) + ((flags >> 1) & 1);
    if (p > bytes.length) return null;
    if (hasIndex(bytes, frame, p, version === 3, mono)) {
      if (frames) return null; // concatenated streams with separate timing tags
    } else {
      if (!mono) channels = 2;
      sum += kbps;
      coded++;
    }
    frames++;
  }
  // Don't silently decode just a prefix if we met an unexpected frame.
  const id3v1 = p + 128 === bytes.length && bytes[p] === 84 && bytes[p + 1] === 65 && bytes[p + 2] === 71;
  if (frames < 3 || (p !== bytes.length && !id3v1)) return null;
  const capacity = frames * (version === 3 ? 1152 : 576);
  return { bytes: bytes.subarray(start, p), kbps: sum / coded, sr, channels, capacity };
}

/** Native decoders disagree on MP3 priming and end padding. Use the same
 * gapless decoder as the delivery check. With no timing tag the entire
 * stream is kept. Resampling happens once, in the processing worker. */
export async function readMp3({ bytes, sr, channels, capacity }, onProgress) {
  const { MPEGDecoder } = await import('../vendor/mpg123-decoder.min.mjs');
  const decoder = new MPEGDecoder({ enableGapless: true });
  await decoder.ready;
  try {
    const mix = monoMix(channels, capacity);
    let last = performance.now();
    async function read(invert) {
      let count = 0;
      // Keep only one mono track and a small block of stereo PCM in memory.
      const block = 16384;
      for (let at = 0; at < bytes.length; at += block) {
        const part = decoder.decode(bytes.subarray(at, at + block));
        const n = part.samplesDecoded;
        if (part.errors?.length || (n && part.sampleRate !== sr) || count + n > capacity) {
          throw new Error('Invalid MP3 stream');
        }
        if (n) {
          mix.add((i, c) => part.channelData[c][i], count, n, invert);
          count += n;
        }
        if (performance.now() - last >= 24) {
          onProgress?.(count / capacity, invert);
          await new Promise(resolve => setTimeout(resolve, 0));
          last = performance.now();
        }
      }
      // One index frame and the two 12-bit gapless fields are the
      // most padding a valid stream can ask us to remove.
      if (!count || capacity - count > 1152 + 2 * 4095) throw new Error('Incomplete MP3 stream');
      return count;
    }
    const count = await read(false);
    const { samples, note, inverted } = mix.finish(count);
    if (inverted) {
      await decoder.reset();
      if (await read(true) !== count) throw new Error('Inconsistent MP3 length');
    }
    return { audio: samples.subarray(0, count), sr, channels, note };
  } finally {
    decoder.free();
  }
}
