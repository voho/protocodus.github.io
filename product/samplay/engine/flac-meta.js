// @ts-check
// Minimal FLAC VORBIS_COMMENT (metadata block type 4) inserter.
import { cleanInfoText } from './wav-meta.js';

const UTF8 = new TextEncoder();

/**
 * Inserts a standard FLAC `VORBIS_COMMENT` metadata block (type 4) immediately after
 * `STREAMINFO`, clearing `STREAMINFO`'s last-block flag while preserving its 34-byte
 * payload (incl. MD5) and all trailing blocks / audio frames verbatim.
 *
 * Returns `flacBytes` unchanged when input is not a valid STREAMINFO-led FLAC or when
 * all metadata fields are empty.
 */
export function insertFlacVorbisComment(flacBytes, {
  title = '',
  encoder = 'Protocodus Samplay',
  description = '',
  comment = '',
  bpm = null,
  key = '',
  loopStart = null,
  loopLength = null,
  vendor = 'Protocodus Samplay',
} = {}) {
  if (!(flacBytes instanceof Uint8Array) || flacBytes.byteLength < 8) return flacBytes;
  // Verify 'fLaC' signature (0x66 0x4c 0x61 0x43) and STREAMINFO block type (0).
  if (flacBytes[0] !== 0x66 || flacBytes[1] !== 0x4c || flacBytes[2] !== 0x61 || flacBytes[3] !== 0x43) {
    return flacBytes;
  }
  if ((flacBytes[4] & 0x7f) !== 0) return flacBytes;
  const streamInfoLen = (flacBytes[5] << 16) | (flacBytes[6] << 8) | flacBytes[7];
  const insertAt = 8 + streamInfoLen;
  if (streamInfoLen !== 34 || flacBytes.byteLength < insertAt) return flacBytes;

  const hasLoop = Number.isInteger(loopStart) && loopStart >= 0 && Number.isInteger(loopLength) && loopLength > 0;
  const bpmTag = Number.isFinite(bpm) && bpm > 0 ? String(Math.round(bpm)) : '';
  const comments = [
    ['TITLE', cleanInfoText(title)],
    ['ENCODER', cleanInfoText(encoder)],
    ['DESCRIPTION', cleanInfoText(description)],
    ['COMMENT', cleanInfoText(comment)],
    ['BPM', bpmTag],
    ['INITIALKEY', cleanInfoText(key, 32)],
    ['LOOPSTART', hasLoop ? String(loopStart) : ''],
    ['LOOPLENGTH', hasLoop ? String(loopLength) : ''],
  ].filter(([, value]) => value.length > 0)
    .map(([tag, value]) => UTF8.encode(`${tag}=${value}`));
  if (!comments.length) return flacBytes;

  const vendorBytes = UTF8.encode(cleanInfoText(vendor, 128));
  let payloadLen = 4 + vendorBytes.byteLength + 4;
  for (const c of comments) payloadLen += 4 + c.byteLength;
  if (payloadLen > 0xffffff) return flacBytes;

  const block = new Uint8Array(4 + payloadLen);
  const wasLast = (flacBytes[4] & 0x80) !== 0;
  // FLAC metadata block header is big-endian; VORBIS_COMMENT integers are little-endian.
  block[0] = (wasLast ? 0x80 : 0x00) | 4;
  block[1] = (payloadLen >>> 16) & 0xff;
  block[2] = (payloadLen >>> 8) & 0xff;
  block[3] = payloadLen & 0xff;

  const dv = new DataView(block.buffer);
  let pos = 4;
  dv.setUint32(pos, vendorBytes.byteLength, true);
  pos += 4;
  block.set(vendorBytes, pos);
  pos += vendorBytes.byteLength;
  dv.setUint32(pos, comments.length, true);
  pos += 4;
  for (const c of comments) {
    dv.setUint32(pos, c.byteLength, true);
    pos += 4;
    block.set(c, pos);
    pos += c.byteLength;
  }

  const out = new Uint8Array(flacBytes.byteLength + block.byteLength);
  out.set(flacBytes.subarray(0, insertAt), 0);
  out[4] = flacBytes[4] & 0x7f; // STREAMINFO is no longer the last metadata block.
  out.set(block, insertAt);
  out.set(flacBytes.subarray(insertAt), insertAt + block.byteLength);
  return out;
}
