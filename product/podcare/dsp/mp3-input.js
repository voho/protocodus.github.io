// @ts-check
import { monoMix } from './core.js';

// Layer III frame sizes depend on MPEG version, sample rate, padding and
// bitrate. Use the stream itself. Cover art must not turn a low-rate file
// into an apparent high-rate one, and VBR can change rate on each frame.
const MPEG1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const MPEG2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];

// Xing and Info follow the side information. VBRI always starts 32
// bytes after the four-byte header. An index can have a different rate.
function hasIndex(bytes, start, end, mpeg1, mono) {
  const base = start + 4 + (mpeg1 ? (mono ? 17 : 32) : (mono ? 9 : 17));
  const id = p => p >= start && p + 4 <= end ? String.fromCharCode(bytes[p], bytes[p + 1], bytes[p + 2], bytes[p + 3]) : '';
  const isTag = x => x >= start && x + 4 <= end && ((bytes[x] === 88 && id(x) === 'Xing') || (bytes[x] === 73 && id(x) === 'Info'));
  // Check the unshifted offset first (LAME omits CRC bytes from VBR tag offset) and +2 for strict CRC frames.
  const hasCrc = (bytes[start + 1] & 1) === 0;
  return isTag(base) || (hasCrc && isTag(base + 2)) ||
    (start + 40 <= end && bytes[start + 36] === 86 && id(start + 36) === 'VBRI');
}

// Return the offset where a trailing ID3v1 and/or APEv2/APEv1 tag starts, or bytes.length.
function trailingTagStart(bytes) {
  let end = bytes.length;
  if (end >= 128 && bytes[end - 128] === 84 && bytes[end - 127] === 65 && bytes[end - 126] === 71) {
    end -= 128;
  }
  if (end >= 32) {
    const f = end - 32;
    const isApe = bytes[f] === 65 && bytes[f + 1] === 80 && bytes[f + 2] === 69 && bytes[f + 3] === 84
      && bytes[f + 4] === 65 && bytes[f + 5] === 71 && bytes[f + 6] === 69 && bytes[f + 7] === 88;
    if (isApe) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const version = view.getUint32(f + 8, true);
      const size = view.getUint32(f + 12, true);
      const flags = view.getUint32(f + 20, true);
      // APEv2 flag bit 31 indicates a 32-byte header precedes the tag items (excluded from size).
      const hasHeader = version >= 2000 && (flags & 0x80000000) !== 0;
      const headerSize = hasHeader ? 32 : 0;
      const tagStart = end - size - headerSize;
      if ((version === 1000 || version === 2000) && size >= 32 && size <= end - headerSize && tagStart >= 0) {
        end = tagStart;
      }
    }
  }
  return end;
}

export function mp3Info(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let p = 0;
  // Skip one or more leading ID3v2 tags (28-bit synchsafe size, excluding header and optional footer).
  while (p + 10 <= bytes.length && bytes[p] === 73 && bytes[p + 1] === 68 && bytes[p + 2] === 51) {
    if ((bytes[p + 6] | bytes[p + 7] | bytes[p + 8] | bytes[p + 9]) & 0x80) return null;
    let size = 0;
    for (let i = 6; i < 10; i++) size = size * 128 + (bytes[p + i] & 127);
    const hasFooter = bytes[p + 3] === 4 && (bytes[p + 5] & 16);
    p += size + (hasFooter ? 20 : 10);
    if (p > bytes.length) return null;
  }
  // Skip bounded zero padding between ID3v2 and the first MPEG sync word.
  const padLimit = Math.min(bytes.length, p + 4096);
  while (p < padLimit && bytes[p] === 0) p++;
  if (p + 4 > bytes.length) return null;
  const start = p;
  const audioEnd = trailingTagStart(bytes);
  const header = bytes[p + 1] & 0xfe; // ignore optional CRC
  const version = (header >> 3) & 3;
  const rate = (bytes[p + 2] >> 2) & 3;
  if ((header & 0xe6) !== 0xe2 || version === 1 || rate === 3) return null;
  const sr = [44100, 48000, 32000][rate] / (version === 3 ? 1 : version === 2 ? 2 : 4);
  const rates = version === 3 ? MPEG1 : MPEG2;
  const multiplier = (version === 3 ? 144000 : 72000) / sr;
  let frames = 0, coded = 0, sum = 0, channels = 1;
  while (p + 4 <= audioEnd && bytes[p] === 255 && (bytes[p + 1] & 0xfe) === header) {
    const flags = bytes[p + 2];
    const mono = (bytes[p + 3] >> 6) === 3;
    const kbps = rates[flags >> 4];
    if (!kbps || ((flags >> 2) & 3) !== rate) break;
    const frame = p;
    p += Math.floor(kbps * multiplier) + ((flags >> 1) & 1);
    if (p > audioEnd) return null;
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
  if (!coded || frames < 3 || (p !== audioEnd && p !== bytes.length && !id3v1)) return null;
  const capacity = frames * (version === 3 ? 1152 : 576);
  return { bytes: bytes.subarray(start, p), kbps: sum / coded, sr, channels, capacity };
}

/** Native decoders disagree on MP3 priming and end padding. Use the same
 * gapless decoder as the delivery check. With no timing tag the entire
 * stream is kept. Resampling happens once, in the processing worker. */
export async function readMp3({ bytes, sr, channels, capacity }, onProgress) {
  if (!bytes?.length || !(sr > 0) || !(capacity > 0)) throw new Error('Invalid MP3 stream');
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
