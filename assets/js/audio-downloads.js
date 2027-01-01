// @ts-check
import { encodeFlac16 } from '../../product/podcare/dsp/master-codec.js';

// Sample a few FLAC blocks instead of encoding a whole recording for a label.
// Short clips encode once directly for an exact byte count with no 3x copy.
// Cache only the byte count, and replace estimates with measured sizes on export.
const FLAC_BLOCK = 4096;
const MAX_CHANNELS = 32;
const estimates = new WeakMap();
function flacSize(audio, rate) {
  let byRate = estimates.get(audio);
  if (!byRate) {
    byRate = new Map();
    estimates.set(audio, byRate);
  }
  if (!byRate.has(rate)) {
    const chCount = Number.isInteger(audio.numberOfChannels) && audio.numberOfChannels > 0
      ? audio.numberOfChannels
      : 1;
    if (chCount > MAX_CHANNELS) return { bytes: 0, estimated: true };
    const sampleLen = Number.isFinite(audio.length) && audio.length > 0 ? Math.floor(audio.length) : 0;
    if (!sampleLen) return { bytes: 0, estimated: true };
    try {
      if (sampleLen <= FLAC_BLOCK * 3) {
        const channels = Array.from({ length: chCount }, (_, index) =>
          audio.getChannelData ? audio.getChannelData(index) : audio);
        byRate.set(rate, { bytes: encodeFlac16(channels, rate).byteLength });
      } else {
        const channels = Array.from({ length: chCount }, (_, index) => {
          const data = audio.getChannelData ? audio.getChannelData(index) : audio;
          if (!data?.length || data.length < FLAC_BLOCK) return new Float32Array(FLAC_BLOCK * 3);
          const excerpt = new Float32Array(FLAC_BLOCK * 3);
          for (let i = 0; i < 3; i++) {
            const start = Math.floor((data.length - FLAC_BLOCK) * (i + 0.5) / 3);
            excerpt.set(data.subarray(start, start + FLAC_BLOCK), i * FLAC_BLOCK);
          }
          return excerpt;
        });
        const bytes = encodeFlac16(channels, rate).byteLength;
        byRate.set(rate, { bytes: Math.max(42, Math.round(42 + (bytes - 42) * sampleLen / (FLAC_BLOCK * 3))), estimated: true });
      }
    } catch {
      return { bytes: 0, estimated: true };
    }
  }
  return byRate.get(rate);
}

const FORMAT_PATTERN = /^(wav|mp3|flac)_?(\d+)$/;

function isValidFormatDepth(type, bits) {
  if (!Number.isInteger(bits) || bits <= 0) return false;
  if (type === 'wav') return bits === 16 || bits === 24 || bits === 32;
  if (type === 'flac') return bits === 16 || bits === 24;
  if (type === 'mp3') return bits >= 8 && bits <= 640;
  return false;
}

function toUint8Array(data, label) {
  let bytes;
  if (data instanceof Uint8Array) bytes = data;
  else if (ArrayBuffer.isView(data)) bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  else if (data instanceof ArrayBuffer || Object.prototype.toString.call(data) === '[object ArrayBuffer]') {
    bytes = new Uint8Array(data);
  } else {
    throw new TypeError(`${label} must be an ArrayBuffer or ArrayBufferView`);
  }
  if (/** @type {{ detached?: boolean } | null | undefined} */ (bytes.buffer)?.detached) {
    throw new TypeError(`${label} uses a detached ArrayBuffer`);
  }
  return bytes;
}

export function audioSize(format, audio, rate = audio?.sampleRate) {
  const match = typeof format === 'string' && format.match(FORMAT_PATTERN);
  if (!match) return { bytes: 0, estimated: true };
  const [, type, depth] = match;
  const bits = Number(depth);
  if (!isValidFormatDepth(type, bits)) return { bytes: 0, estimated: true };
  const validRate = Number.isFinite(rate) && rate > 0 ? Math.round(rate) : 0;
  const sampleLen = Number.isFinite(audio?.length) && audio.length > 0 ? audio.length : 0;
  if (!sampleLen) {
    return type === 'wav' ? { bytes: 0 } : { bytes: 0, estimated: true };
  }
  if (type === 'flac') {
    return validRate ? { ...flacSize(audio, validRate) } : { bytes: 0, estimated: true };
  }
  if (type === 'mp3') {
    const bytes = validRate ? Math.round(sampleLen / validRate * bits * 1000 / 8) : 0;
    return { bytes: Number.isFinite(bytes) && bytes >= 0 ? bytes : 0, estimated: true };
  }
  const chCount = Number.isInteger(audio?.numberOfChannels) && audio.numberOfChannels > 0 ? audio.numberOfChannels : 1;
  if (chCount > MAX_CHANNELS) return { bytes: 0, estimated: true };
  const bytes = 44 + sampleLen * chCount * bits / 8;
  return Number.isFinite(bytes) ? { bytes } : { bytes: 0, estimated: true };
}

function totalSize(sizes) {
  return { bytes: sizes.reduce((n, size) => n + size.bytes, 0), estimated: sizes.some(size => size.estimated) };
}

/** @param {{ bytes?: number, estimated?: boolean }} [size] */
function fileSize({ bytes, estimated } = {}) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  const rounded = Math.round(bytes);
  if (rounded <= 0) return '—';
  const unit = rounded >= 999_500 ? 'MB' : rounded >= 1000 ? 'KB' : 'B';
  const value = unit === 'MB' ? (rounded / 1e6).toFixed(1) : unit === 'KB' ? Math.round(rounded / 1000) : rounded;
  const lang = globalThis.document?.documentElement?.lang || 'en';
  const number = lang.startsWith('en') ? value : String(value).replace('.', ',');
  return `${estimated ? '≈' : ''}${number}\u00a0${unit}`;
}

// All file buttons share the same two-line layout. A descriptive accessible
// name distinguishes individual tracks from an entire set of downloads.
export function fileButton(button, type, size, { detail = '', action = 'Download' } = {}) {
  button.classList.add('file-download');
  const label = document.createElement('span');
  label.className = 'format-name';
  const name = document.createElement('strong');
  name.textContent = type;
  label.append(name, detail ? ' ' + detail : '');
  const meta = document.createElement('span');
  meta.className = 'format-size num';
  const sizeText = fileSize(size);
  meta.textContent = sizeText;
  button.replaceChildren(label, meta);
  // Exports also work offline, when a newly inserted external SVG cannot load.
  button.insertAdjacentHTML('afterbegin', '<svg class="tool-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/></svg>');
  button.setAttribute('aria-label', (sizeText === '—' ? [action, label.textContent] : [action, label.textContent, sizeText]).join(' '));
}

export function audioButton(button, format, size, action, translate = text => text) {
  const match = typeof format === 'string' && format.match(FORMAT_PATTERN);
  if (!match) {
    fileButton(button, String(format || '').toUpperCase() || 'AUDIO', size, { action });
    return;
  }
  const [, type, depth] = match;
  fileButton(button, type.toUpperCase(), size, {
    detail: translate(type === 'mp3' ? `${depth} kbps` : depth === '32' ? '32-bit float' : `${depth}-bit`),
    action,
  });
}

export const SAMPLE_FORMATS = ['wav_16', 'wav_24', 'wav_32', 'flac_16'];
export const STEM_FORMATS = [...SAMPLE_FORMATS, 'mp3_320', 'mp3_160'];

// iOS Safari drops sequential Blob downloads triggered less than ~300–400 ms apart
// and can fail large reads with WebkitBlobResource error 1 if revoked too early.
export const BATCH_DOWNLOAD_DELAY_MS = 400;
const MIN_REVOKE_MS = 60_000;
const MAX_REVOKE_MS = 300_000;
const REVOKE_BYTES_PER_MS = 4000; // ~4 MB/s worst-case mobile storage drain

export function revokeDelayForBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return MIN_REVOKE_MS;
  return Math.min(MAX_REVOKE_MS, Math.max(MIN_REVOKE_MS, Math.ceil(bytes / REVOKE_BYTES_PER_MS)));
}

const WINDOWS_RESERVED_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9]) *(\.|$)/i;
const MAX_FILENAME_BYTES = 255;

function utf8Len(str) {
  let bytes = 0;
  for (const ch of str) {
    const cp = ch.codePointAt(0);
    bytes += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
  }
  return bytes;
}

function truncateUtf8Bytes(str, maxBytes) {
  if (maxBytes <= 0) return '';
  let out = '';
  let used = 0;
  for (const ch of str) {
    const cp = ch.codePointAt(0);
    const n = cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
    if (used + n > maxBytes) break;
    out += ch;
    used += n;
  }
  return out;
}

/**
 * Sanitizes a download filename across macOS, Linux, and Windows while preserving
 * Unicode letters/diacritics. Strips control/bidi chars, replaces path/shell-unsafe chars,
 * avoids leading/trailing dots/spaces, path traversal segments, Windows reserved
 * device names, and enforces the 255-byte UTF-8 filesystem limit while keeping extensions.
 *
 * When `options.suffix` is provided (e.g. `{ suffix: ' - Vocals.wav' }`), truncates the base
 * name so `base + suffix` fits within 255 UTF-8 bytes without chopping off the suffix.
 */
export function sanitizeFilename(filename, fallback = 'download', { suffix = '' } = {}) {
  let raw;
  try {
    raw = String(filename ?? '');
  } catch {
    return fallback;
  }
  let safeSuffix = '';
  if (suffix !== '' && suffix != null) {
    try {
      safeSuffix = String(suffix)
        .replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g, '')
        .normalize('NFC')
        .replace(/[<>:"/\\|?*]+/g, '-')
        .replace(/[. ]+$/, '');
    } catch {
      safeSuffix = '';
    }
  }
  let clean = raw
    .replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g, '')
    .normalize('NFC')
    .replace(/[<>:"/\\|?*]+/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/^[. ]+/, '')
    .replace(/[. ]+$/, '');
  if (safeSuffix) {
    const suffixBytes = utf8Len(safeSuffix);
    const budget = Math.max(0, MAX_FILENAME_BYTES - suffixBytes);
    if (clean.length * 3 > budget && utf8Len(clean) > budget) {
      clean = truncateUtf8Bytes(clean, budget).replace(/[. ]+$/, '');
    }
    if (!clean) clean = truncateUtf8Bytes(fallback, budget).replace(/[. ]+$/, '');
    clean = (clean + safeSuffix).replace(/^[. ]+/, '').replace(/[. ]+$/, '');
    if (utf8Len(clean) > MAX_FILENAME_BYTES) {
      const dot = clean.lastIndexOf('.');
      const hasExt = dot > 0 && clean.length - dot <= 12 && utf8Len(clean.slice(dot)) <= 24;
      const ext = hasExt ? clean.slice(dot) : '';
      const stem = hasExt ? clean.slice(0, dot) : clean;
      clean = truncateUtf8Bytes(stem, MAX_FILENAME_BYTES - utf8Len(ext)).replace(/[. ]+$/, '') + ext;
    }
  } else if (clean.length * 3 > MAX_FILENAME_BYTES && utf8Len(clean) > MAX_FILENAME_BYTES) {
    // A JS string of <= 85 UTF-16 code units can never exceed 255 UTF-8 bytes.
    const dot = clean.lastIndexOf('.');
    const hasExt = dot > 0 && clean.length - dot <= 12 && utf8Len(clean.slice(dot)) <= 24;
    const ext = hasExt ? clean.slice(dot) : '';
    const stem = hasExt ? clean.slice(0, dot) : clean;
    const capped = truncateUtf8Bytes(stem, MAX_FILENAME_BYTES - utf8Len(ext)).replace(/[. ]+$/, '');
    clean = (capped || truncateUtf8Bytes(fallback, MAX_FILENAME_BYTES - utf8Len(ext))) + ext;
    clean = clean.replace(/^[. ]+/, '').replace(/[. ]+$/, '');
  }
  if (!clean) return fallback;
  if (WINDOWS_RESERVED_NAME.test(clean)) {
    const prefixed = `_${clean}`;
    if (utf8Len(prefixed) > MAX_FILENAME_BYTES) {
      const dot = clean.lastIndexOf('.');
      const hasExt = dot > 0 && clean.length - dot <= 12 && utf8Len(clean.slice(dot)) <= 24;
      const ext = hasExt ? clean.slice(dot) : '';
      const stem = hasExt ? clean.slice(0, dot) : clean;
      clean = `_${truncateUtf8Bytes(stem, MAX_FILENAME_BYTES - 1 - utf8Len(ext)).replace(/[. ]+$/, '')}${ext}`;
    } else {
      clean = prefixed;
    }
  }
  return clean;
}

export function triggerDownload(data, filename, type = 'application/octet-stream') {
  const doc = globalThis.document;
  const host = doc?.body || doc?.documentElement;
  if (!host) throw new Error('No document root available for download');
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const url = URL.createObjectURL(blob);
  const link = doc.createElement('a');
  link.href = url;
  link.download = sanitizeFilename(filename);
  link.rel = 'noopener';
  link.hidden = true;
  link.tabIndex = -1;
  link.setAttribute('aria-hidden', 'true');
  // Keep private download names out of document-level analytics click handlers.
  link.setAttribute('data-analytics-ignore', '');
  let clicked = false;
  try {
    host.appendChild(link);
    link.click();
    clicked = true;
  } finally {
    link.remove();
    if (clicked) {
      const delay = revokeDelayForBytes(blob.size);
      const timer = setTimeout(() => URL.revokeObjectURL(url), delay);
      /** @type {{ unref?: () => void }} */ (/** @type {unknown} */ (timer))?.unref?.();
    } else {
      URL.revokeObjectURL(url);
    }
  }
}

// Pure-JS STORE (uncompressed) ZIP32 builder with UTF-8 filenames.
// Uses slice-by-16 CRC-32 (byte-at-a-time for < 32 B) and fused local-header+name slabs
// to cut CPU time, Blob parts (-33%), and GC/RAM churn on mobile.
const ZIP_LIMIT = 0xffffffff;
const ZIP_MAX_ENTRIES = 0xffff;
const UTF8_FLAG = 0x0800;
const IS_LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
let textEncoder;
let crcReady = false;
let t0, t1, t2, t3, t4, t5, t6, t7, t8, t9, t10, t11, t12, t13, t14, t15;
function initCrcTables() {
  // Store signed Int32 entries so V8 TurboFan keeps the hot loop in 32-bit registers
  // without boxing unsigned values >= 0x80000000 into heap doubles.
  const tables = [];
  const base = new Int32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    base[i] = c | 0;
  }
  tables.push(base);
  for (let s = 1; s < 16; s++) {
    const prev = tables[s - 1];
    const curr = new Int32Array(256);
    for (let i = 0; i < 256; i++) curr[i] = (prev[i] >>> 8) ^ base[prev[i] & 0xff];
    tables.push(curr);
  }
  [t0, t1, t2, t3, t4, t5, t6, t7, t8, t9, t10, t11, t12, t13, t14, t15] = tables;
  crcReady = true;
}

function crc32Bytes(bytes) {
  if (!crcReady) initCrcTables();
  const len = bytes.length;
  let c = -1;
  let i = 0;

  if (IS_LITTLE_ENDIAN && len >= 32) {
    // Advance to a 4-byte boundary relative to the underlying ArrayBuffer.
    const headEnd = Math.min(len, (4 - (bytes.byteOffset & 3)) & 3);
    while (i < headEnd) c = t0[(c ^ bytes[i++]) & 0xff] ^ (c >>> 8);

    const wordCount = (len - i) >>> 2;
    const words = new Int32Array(bytes.buffer, bytes.byteOffset + i, wordCount);
    const bulk16 = wordCount & ~3;
    for (let w = 0; w < bulk16; w += 4) {
      const w0 = c ^ words[w];
      const w1 = words[w + 1];
      const w2 = words[w + 2];
      const w3 = words[w + 3];
      c = t15[w0 & 0xff]
        ^ t14[(w0 >>> 8) & 0xff]
        ^ t13[(w0 >>> 16) & 0xff]
        ^ t12[w0 >>> 24]
        ^ t11[w1 & 0xff]
        ^ t10[(w1 >>> 8) & 0xff]
        ^ t9[(w1 >>> 16) & 0xff]
        ^ t8[w1 >>> 24]
        ^ t7[w2 & 0xff]
        ^ t6[(w2 >>> 8) & 0xff]
        ^ t5[(w2 >>> 16) & 0xff]
        ^ t4[w2 >>> 24]
        ^ t3[w3 & 0xff]
        ^ t2[(w3 >>> 8) & 0xff]
        ^ t1[(w3 >>> 16) & 0xff]
        ^ t0[w3 >>> 24];
    }
    i += bulk16 << 2;
  }

  while (i < len) c = t0[(c ^ bytes[i++]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

export function crc32(input) {
  return crc32Bytes(toUint8Array(input, 'crc32 input'));
}

function dosDateTime(date = new Date()) {
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  const year = Math.max(1980, Math.min(2107, d.getFullYear()));
  return {
    time: ((d.getHours() & 0x1f) << 11) | ((d.getMinutes() & 0x3f) << 5) | ((d.getSeconds() >> 1) & 0x1f),
    date: (((year - 1980) & 0x7f) << 9) | (((d.getMonth() + 1) & 0x0f) << 5) | (d.getDate() & 0x1f),
  };
}

export function createZipBlob(entries, now = new Date()) {
  if (!Array.isArray(entries)) throw new TypeError('ZIP entries must be an array');
  const count = entries.length;
  if (count > ZIP_MAX_ENTRIES) throw new RangeError('ZIP archive exceeds 65,535 entries');
  textEncoder ??= new TextEncoder();
  const stamp = dosDateTime(now);

  // Pass 1: validate entries, measure exact slab sizes (zero-alloc ASCII fast path).
  const prepared = new Array(count);
  let offset = 0;
  let cdSize = 0;
  let localSlabSize = 0;
  for (let i = 0; i < count; i++) {
    const entry = entries[i];
    let name = '';
    if (typeof entry?.name === 'string') {
      name = entry.name;
    } else if (entry?.name != null) {
      try { name = String(entry.name); }
      catch { throw new TypeError('ZIP entry requires a name'); }
    }
    if (!name) throw new TypeError('ZIP entry requires a name');
    if (name.includes('\0')) throw new TypeError('ZIP entry name must not contain NUL bytes');
    let isAscii = true;
    for (let j = 0; j < name.length; j++) {
      if (name.charCodeAt(j) > 127) {
        isAscii = false;
        break;
      }
    }
    const nameBytes = isAscii ? null : textEncoder.encode(name);
    const nameLen = isAscii ? name.length : nameBytes.length;
    if (nameLen === 0) throw new TypeError('ZIP entry requires a name');
    if (nameLen > ZIP_MAX_ENTRIES) throw new RangeError('ZIP entry name exceeds 65,535 bytes');
    const isBlobEntry = entry?.blob !== undefined;
    let payload;
    let size;
    let preCrc = -1;
    if (isBlobEntry) {
      if (!(entry.blob instanceof Blob)) throw new TypeError('ZIP entry blob must be a Blob');
      size = entry.size ?? entry.blob.size;
      if (!Number.isSafeInteger(size) || size < 0 || size !== entry.blob.size) {
        throw new RangeError('ZIP entry size must match Blob byte size');
      }
      if (!Number.isInteger(entry.crc) || entry.crc < 0 || entry.crc > ZIP_LIMIT) {
        throw new TypeError('ZIP entry crc must be a uint32');
      }
      if (size > ZIP_LIMIT) throw new RangeError('ZIP entry exceeds 4 GB limit');
      payload = entry.blob;
      preCrc = entry.crc >>> 0;
    } else {
      payload = toUint8Array(entry.data, 'ZIP entry data');
      size = payload.byteLength;
      if (size > ZIP_LIMIT) throw new RangeError('ZIP entry exceeds 4 GB limit');
    }
    const hdrLen = 30 + nameLen;
    const localLen = hdrLen + size;
    const entryCdLen = 46 + nameLen;
    if (offset + localLen > ZIP_LIMIT || offset + localLen + cdSize + entryCdLen + 22 > ZIP_LIMIT) {
      throw new RangeError('ZIP archive exceeds 4 GB limit');
    }
    prepared[i] = { name, nameBytes, nameLen, payload, size, preCrc, offset };
    localSlabSize += hdrLen;
    offset += localLen;
    cdSize += entryCdLen;
  }

  // Pass 2: fuse local header + filename into one slab (2*count+1 Blob parts) plus one CD+EOCD slab.
  const localSlab = new Uint8Array(localSlabSize);
  const localView = new DataView(localSlab.buffer);
  const tailSlab = new Uint8Array(cdSize + 22);
  const tailView = new DataView(tailSlab.buffer);
  const parts = new Array(count * 2 + 1);
  let partIdx = 0;
  let localPos = 0;
  let cdPos = 0;

  for (let i = 0; i < count; i++) {
    const { name, nameBytes, nameLen, payload, size, preCrc, offset: entryOffset } = prepared[i];
    const checksum = preCrc >= 0 ? preCrc : crc32Bytes(payload);
    localView.setUint32(localPos, 0x04034b50, true);
    localView.setUint16(localPos + 4, 20, true);
    localView.setUint16(localPos + 6, UTF8_FLAG, true);
    localView.setUint16(localPos + 8, 0, true);
    localView.setUint16(localPos + 10, stamp.time, true);
    localView.setUint16(localPos + 12, stamp.date, true);
    localView.setUint32(localPos + 14, checksum, true);
    localView.setUint32(localPos + 18, size, true);
    localView.setUint32(localPos + 22, size, true);
    localView.setUint16(localPos + 26, nameLen, true);
    localView.setUint16(localPos + 28, 0, true);
    const nameOff = localPos + 30;
    if (nameBytes) {
      localSlab.set(nameBytes, nameOff);
      tailSlab.set(nameBytes, cdPos + 46);
    } else {
      for (let j = 0; j < nameLen; j++) {
        const ch = name.charCodeAt(j);
        localSlab[nameOff + j] = ch;
        tailSlab[cdPos + 46 + j] = ch;
      }
    }
    const hdrEnd = nameOff + nameLen;
    parts[partIdx++] = localSlab.subarray(localPos, hdrEnd);
    parts[partIdx++] = payload;
    localPos = hdrEnd;

    tailView.setUint32(cdPos, 0x02014b50, true);
    tailView.setUint16(cdPos + 4, 20, true);
    tailView.setUint16(cdPos + 6, 20, true);
    tailView.setUint16(cdPos + 8, UTF8_FLAG, true);
    tailView.setUint16(cdPos + 10, 0, true);
    tailView.setUint16(cdPos + 12, stamp.time, true);
    tailView.setUint16(cdPos + 14, stamp.date, true);
    tailView.setUint32(cdPos + 16, checksum, true);
    tailView.setUint32(cdPos + 20, size, true);
    tailView.setUint32(cdPos + 24, size, true);
    tailView.setUint16(cdPos + 28, nameLen, true);
    tailView.setUint16(cdPos + 30, 0, true);
    tailView.setUint16(cdPos + 32, 0, true);
    tailView.setUint16(cdPos + 34, 0, true);
    tailView.setUint16(cdPos + 36, 0, true);
    tailView.setUint32(cdPos + 38, 0, true);
    tailView.setUint32(cdPos + 42, entryOffset, true);
    cdPos += 46 + nameLen;
  }

  tailView.setUint32(cdPos, 0x06054b50, true);
  tailView.setUint16(cdPos + 4, 0, true);
  tailView.setUint16(cdPos + 6, 0, true);
  tailView.setUint16(cdPos + 8, count, true);
  tailView.setUint16(cdPos + 10, count, true);
  tailView.setUint32(cdPos + 12, cdSize, true);
  tailView.setUint32(cdPos + 16, offset, true);
  tailView.setUint16(cdPos + 20, 0, true);
  parts[partIdx] = tailSlab;

  return new Blob(parts, { type: 'application/zip' });
}

// Keep the same buttons when a download finishes so keyboard focus stays put.
export function downloadGroup(formats, label, cta, save) {
  const group = document.createElement('div');
  group.className = 'formats';
  group.hidden = true;
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', `Download ${label}`);
  for (const format of formats) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.format = format;
    button.dataset.cta = `${cta}_${format}`;
    button.addEventListener('click', () => save(format));
    group.append(button);
  }
  return group;
}

const lastFocusedByGroup = new WeakMap();
const wasSavingByGroup = new WeakMap();

export function updateDownloads(group, tracks, saving) {
  const isSaving = Boolean(saving);
  const wasSaving = wasSavingByGroup.get(group) === true;
  const doc = globalThis.document;
  if (!wasSaving && isSaving) {
    const active = doc?.activeElement;
    if (active && typeof group.contains === 'function' && group.contains(active)) {
      lastFocusedByGroup.set(group, active);
    } else {
      lastFocusedByGroup.delete(group);
    }
  }
  wasSavingByGroup.set(group, isSaving);
  group.hidden = false;
  const action = `${group.getAttribute('aria-label') || 'Download'} as`;
  for (const button of group.children) {
    const { format } = button.dataset;
    const sizes = tracks.map(track => (
      track?.sizes && track.buffer?.length
        ? (track.sizes[format] ??= audioSize(format, track.buffer))
        : audioSize(format, track?.buffer)
    ));
    const size = totalSize(sizes);
    const text = fileSize(size);
    if (button.dataset.size !== text || button.dataset.action !== action) {
      button.dataset.size = text;
      button.dataset.action = action;
      audioButton(button, format, size, action);
    }
    button.disabled = isSaving;
  }
  if (wasSaving && !isSaving) {
    const prev = lastFocusedByGroup.get(group);
    lastFocusedByGroup.delete(group);
    if (
      prev
      && doc?.body
      && doc.activeElement === doc.body
      && prev.isConnected
      && !prev.disabled
      && typeof prev.focus === 'function'
    ) {
      prev.focus({ preventScroll: true });
    }
  }
}
