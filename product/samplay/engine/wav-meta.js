// Standard RIFF/WAVE metadata chunk builders (smpl loop points & MIDI root note).

const NOTE_SEMITONES = {
  C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4,
  F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11,
};

/** Converts a note name (e.g. "C4" -> 60, "G2" -> 43, "B♭3" -> 58) to a MIDI note (0..127), or null. */
export function noteToMidi(note) {
  const s = String(note || '').trim().replace(/\u266f/g, '#').replace(/\u266d/g, 'b');
  const m = s.match(/^([A-Ga-g])([#b]?)(-?\d)$/);
  if (!m) return null;
  const key = m[1].toUpperCase() + m[2];
  if (!(key in NOTE_SEMITONES)) return null;
  const octave = Number(m[3]);
  const midi = (octave + 1) * 12 + NOTE_SEMITONES[key];
  return midi >= 0 && midi <= 127 ? midi : null;
}

/**
 * Builds a standard MMA RIFF `smpl` chunk (68 bytes with 1 forward loop, 44 bytes root-note only).
 * Returns null when neither `loop` nor a valid `midiNote` is provided.
 */
export function buildSmplChunk({ sr = 44100, frames = 0, loop = false, midiNote = null } = {}) {
  const hasLoop = Boolean(loop) && frames > 0;
  const hasNote = Number.isInteger(midiNote) && midiNote >= 0 && midiNote <= 127;
  if (!hasLoop && !hasNote) return null;

  const loopCount = hasLoop ? 1 : 0;
  const payloadLen = 36 + loopCount * 24;
  const buf = new Uint8Array(8 + payloadLen);
  const view = new DataView(buf.buffer);

  // 'smpl' chunk header
  buf[0] = 0x73; buf[1] = 0x6d; buf[2] = 0x70; buf[3] = 0x6c;
  view.setUint32(4, payloadLen, true);
  // Fixed 36-byte sampler header
  view.setUint32(8, 0, true);                                 // dwManufacturer
  view.setUint32(12, 0, true);                                // dwProduct
  view.setUint32(16, Math.round(1e9 / Math.max(1, sr)), true); // dwSamplePeriod (ns)
  view.setUint32(20, hasNote ? midiNote : 60, true);          // dwMIDIUnityNote (default C4)
  view.setUint32(24, 0, true);                                // dwMIDIPitchFraction
  view.setUint32(28, 0, true);                                // dwSMPTEFormat
  view.setUint32(32, 0, true);                                // dwSMPTEOffset
  view.setUint32(36, loopCount, true);                        // cSampleLoops
  view.setUint32(40, 0, true);                                // cbSamplerData

  if (hasLoop) {
    view.setUint32(44, 0, true);                              // dwIdentifier
    view.setUint32(48, 0, true);                              // dwType (0 = forward loop)
    view.setUint32(52, 0, true);                              // dwStart
    view.setUint32(56, Math.max(0, frames - 1), true);        // dwEnd (inclusive)
    view.setUint32(60, 0, true);                              // dwFraction
    view.setUint32(64, 0, true);                              // dwPlayCount (0 = infinite)
  }
  return buf;
}

/**
 * Builds a standard 32-byte RIFF `acid` tempo/beat chunk for DAW auto-warp & beat sync.
 * Returns null when no valid BPM (40..240) is provided.
 */
export function buildAcidChunk({ bpm = null, bars = null, seconds = 0, loop = false, midiNote = null } = {}) {
  if (!Number.isFinite(bpm) || bpm < 40 || bpm > 240) return null;
  const hasNote = Number.isInteger(midiNote) && midiNote >= 0 && midiNote <= 127;
  const flags = (loop ? 0x00 : 0x01) | (hasNote ? 0x02 : 0x00);
  const numBeats = Number.isFinite(bars) && bars > 0
    ? Math.max(1, Math.round(bars * 4))
    : Math.max(1, Math.round((Math.max(0, seconds) * bpm) / 60));

  const buf = new Uint8Array(32);
  const view = new DataView(buf.buffer);
  // 'acid' chunk header (8 + 24 bytes)
  buf[0] = 0x61; buf[1] = 0x63; buf[2] = 0x69; buf[3] = 0x64;
  view.setUint32(4, 24, true);
  view.setUint32(8, flags, true);
  view.setUint16(12, hasNote ? midiNote : 60, true);
  view.setUint16(14, 0x8000, true);
  view.setFloat32(16, 0, true);
  view.setUint32(20, numBeats, true);
  view.setUint16(24, 4, true); // meter denominator (4/4)
  view.setUint16(26, 4, true); // meter numerator (4/4)
  view.setFloat32(28, bpm, true);
  return buf;
}

/** Appends extra RIFF subchunks after `data` (even-byte padded) without shifting offsets 0..43. */
export function appendWavChunks(wavBytes, chunks) {
  const valid = (chunks || []).filter((c) => c && c.byteLength > 0);
  if (!valid.length || wavBytes.byteLength < 12) return wavBytes;
  const view = new DataView(wavBytes.buffer, wavBytes.byteOffset, wavBytes.byteLength);
  // Verify 'RIFF' ... 'WAVE'
  if (view.getUint32(0, false) !== 0x52494646 || view.getUint32(8, false) !== 0x57415645) return wavBytes;

  const basePad = wavBytes.byteLength & 1;
  let extra = basePad;
  for (const c of valid) extra += c.byteLength + (c.byteLength & 1);
  const out = new Uint8Array(wavBytes.byteLength + extra);
  out.set(wavBytes, 0);
  let pos = wavBytes.byteLength + basePad;
  for (const c of valid) {
    out.set(c, pos);
    pos += c.byteLength + (c.byteLength & 1);
  }
  new DataView(out.buffer).setUint32(4, out.byteLength - 8, true);
  return out;
}
