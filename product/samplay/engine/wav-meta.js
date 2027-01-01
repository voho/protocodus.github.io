// @ts-check
// Standard RIFF/WAVE metadata chunk builders (smpl loop points, acid tempo/beat, LIST/INFO text).

const NOTE_SEMITONES = {
  Cb: -1, C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, Fb: 4,
  'E#': 5, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11, 'B#': 12,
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

const MIDI_NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

/** Converts a MIDI note (0..127) to a note name (e.g. 60 -> "C4", 43 -> "G2"), or "" if invalid. */
export function midiToNoteName(midiNote) {
  if (!Number.isInteger(midiNote) || midiNote < 0 || midiNote > 127) return '';
  return `${MIDI_NOTE_NAMES[midiNote % 12]}${Math.floor(midiNote / 12) - 1}`;
}

/** Shifts a MIDI note by `semitones`, returning null when missing or out of 0..127 range. */
export function shiftMidiNote(midiNote, semitones = 0) {
  if (!Number.isInteger(midiNote) || midiNote < 0 || midiNote > 127) return null;
  const st = Number.isFinite(semitones) ? Math.round(semitones) : 0;
  const shifted = midiNote + st;
  return shifted >= 0 && shifted <= 127 ? shifted : null;
}

/** Transposes a key string (e.g. "G minor" + -2 -> "F minor") cleanly modulo 12 semitones. */
export function shiftKeyName(key, semitones = 0) {
  const s = String(key || '').trim().replace(/\u266f/g, '#').replace(/\u266d/g, 'b');
  if (!s) return '';
  const st = Number.isFinite(semitones) ? Math.round(semitones) : 0;
  if (st === 0) return s;
  const m = s.match(/^([A-Ga-g])([#b]?)\s*(major|minor|maj|min)$/i);
  if (!m) return s;
  const root = m[1].toUpperCase() + m[2];
  if (!(root in NOTE_SEMITONES)) return s;
  const nextRoot = MIDI_NOTE_NAMES[((NOTE_SEMITONES[root] + st) % 12 + 12) % 12];
  const mode = m[3].toLowerCase().startsWith('min') ? 'minor' : 'major';
  return `${nextRoot} ${mode}`;
}

/**
 * Builds a standard MMA RIFF `smpl` chunk (68 bytes with 1 forward loop, 44 bytes root-note only).
 * Returns null when neither `loop` nor a valid `midiNote` is provided.
 */
export function buildSmplChunk({ sr = 44100, frames = 0, loop = false, midiNote = null } = {}) {
  const safeFrames = Number.isFinite(frames) && frames > 0 ? Math.floor(frames) : 0;
  const hasLoop = Boolean(loop) && safeFrames > 0;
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
  const safeSr = Number.isFinite(sr) && sr > 0 ? sr : 44100;
  const periodNs = Math.max(1, Math.min(0xffffffff, Math.round(1e9 / safeSr)));
  view.setUint32(16, periodNs, true);                         // dwSamplePeriod (ns)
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
    view.setUint32(56, Math.max(0, safeFrames - 1), true);    // dwEnd (inclusive)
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
  const safeSeconds = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const rawBeats = Number.isFinite(bars) && bars > 0
    ? Math.round(bars * 4)
    : Math.round((safeSeconds * bpm) / 60);
  const numBeats = Math.max(1, Math.min(0xffffffff, Number.isFinite(rawBeats) ? rawBeats : 1));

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
  const valid = (chunks || []).filter((c) => c instanceof Uint8Array && c.byteLength > 0);
  if (!(wavBytes instanceof Uint8Array) || !valid.length || wavBytes.byteLength < 12) return wavBytes;
  const view = new DataView(wavBytes.buffer, wavBytes.byteOffset, wavBytes.byteLength);
  // Verify 'RIFF' ... 'WAVE'
  if (view.getUint32(0, false) !== 0x52494646 || view.getUint32(8, false) !== 0x57415645) return wavBytes;

  const basePad = wavBytes.byteLength & 1;
  let extra = basePad;
  for (const c of valid) extra += c.byteLength + (c.byteLength & 1);
  if (wavBytes.byteLength + extra > 0xffffffff) return wavBytes;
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

const INFO_ENCODER = new TextEncoder();

function utf8ByteLength(str) {
  let bytes = 0;
  for (const ch of str) {
    const cp = ch.codePointAt(0);
    bytes += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
  }
  return bytes;
}

export function cleanInfoText(value, maxBytes = 255) {
  const cap = Number.isFinite(maxBytes) ? Math.max(0, Math.floor(maxBytes)) : 255;
  if (cap === 0) return '';
  const s = String(value ?? '').replace(/[\x00-\x1f\x7f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  if (utf8ByteLength(s) <= cap) return s;
  let out = '';
  let used = 0;
  for (const ch of s) {
    const cp = ch.codePointAt(0);
    const n = cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
    if (used + n > cap) break;
    out += ch;
    used += n;
  }
  return out.trimEnd();
}

/** Formats a concise `ICMT` summary (seed, BPM, key, note, pitch) omitting absent parts. */
export function formatWavComment({ seed = null, bpm = null, key = '', note = '', semitones = 0 } = {}) {
  const parts = [];
  if (Number.isInteger(seed) && seed > 0) parts.push(`Seed #${seed}`);
  if (Number.isFinite(bpm) && bpm > 0) parts.push(`${Math.round(bpm)} BPM`);
  const cleanKey = key ? cleanInfoText(key, 32) : '';
  if (cleanKey) parts.push(cleanKey);
  const cleanNote = note ? cleanInfoText(note, 16) : '';
  if (cleanNote) parts.push(cleanNote);
  const st = Number.isFinite(semitones) ? Math.round(semitones) : 0;
  if (st !== 0) parts.push(`${st > 0 ? '+' : ''}${st} st`);
  return parts.join(' · ');
}

/**
 * Builds a standard even-aligned RIFF `LIST/INFO` metadata chunk with any non-empty
 * `INAM` (title/prompt), `ISFT` (software), and `ICMT` (comment) subchunks.
 * Returns null when no non-empty fields are present.
 */
export function buildListInfoChunk({ title = '', software = 'Protocodus Samplay', comment = '' } = {}) {
  const pairs = [
    ['INAM', cleanInfoText(title)],
    ['ISFT', cleanInfoText(software)],
    ['ICMT', cleanInfoText(comment)],
  ].filter(([, val]) => val.length > 0);
  if (!pairs.length) return null;

  const encoded = pairs.map(([id, val]) => {
    const raw = INFO_ENCODER.encode(val);
    const dataLen = raw.byteLength + 1; // NUL-terminated
    return { id, raw, dataLen, paddedLen: dataLen + (dataLen & 1) };
  });
  let payloadLen = 4; // 'INFO'
  for (const entry of encoded) payloadLen += 8 + entry.paddedLen;

  const buf = new Uint8Array(8 + payloadLen);
  const view = new DataView(buf.buffer);
  buf[0] = 0x4c; buf[1] = 0x49; buf[2] = 0x53; buf[3] = 0x54; // 'LIST'
  view.setUint32(4, payloadLen, true);
  buf[8] = 0x49; buf[9] = 0x4e; buf[10] = 0x46; buf[11] = 0x4f; // 'INFO'

  let pos = 12;
  for (const { id, raw, dataLen, paddedLen } of encoded) {
    for (let i = 0; i < 4; i++) buf[pos + i] = id.charCodeAt(i);
    view.setUint32(pos + 4, dataLen, true);
    buf.set(raw, pos + 8);
    pos += 8 + paddedLen;
  }
  return buf;
}
