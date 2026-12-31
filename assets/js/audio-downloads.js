import { encodeFlac16 } from '../../product/podcare/dsp/master-codec.js';

// Sample a few FLAC blocks instead of encoding a whole recording for a label.
// Short clips encode once directly for an exact byte count with no 3x copy.
// Cache only the byte count, and replace estimates with measured sizes on export.
const FLAC_BLOCK = 4096;
const estimates = new WeakMap();
function flacSize(audio, rate) {
  if (!estimates.has(audio)) {
    const chCount = audio.numberOfChannels || 1;
    const sampleLen = audio.length;
    if (sampleLen <= FLAC_BLOCK * 3) {
      const channels = Array.from({ length: chCount }, (_, index) =>
        audio.getChannelData ? audio.getChannelData(index) : audio);
      estimates.set(audio, { bytes: encodeFlac16(channels, rate).byteLength });
    } else {
      const channels = Array.from({ length: chCount }, (_, index) => {
        const data = audio.getChannelData ? audio.getChannelData(index) : audio;
        const excerpt = new Float32Array(FLAC_BLOCK * 3);
        for (let i = 0; i < 3; i++) {
          const start = Math.floor((data.length - FLAC_BLOCK) * (i + 0.5) / 3);
          excerpt.set(data.subarray(start, start + FLAC_BLOCK), i * FLAC_BLOCK);
        }
        return excerpt;
      });
      const bytes = encodeFlac16(channels, rate).byteLength;
      estimates.set(audio, { bytes: Math.round(42 + (bytes - 42) * sampleLen / (FLAC_BLOCK * 3)), estimated: true });
    }
  }
  return estimates.get(audio);
}

const FORMAT_PATTERN = /^(wav|mp3|flac)_?(\d+)$/;

function toUint8Array(data, label) {
  if (data instanceof Uint8Array) return data;
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (data instanceof ArrayBuffer || Object.prototype.toString.call(data) === '[object ArrayBuffer]') {
    return new Uint8Array(data);
  }
  throw new TypeError(`${label} must be an ArrayBuffer or ArrayBufferView`);
}

export function audioSize(format, audio, rate = audio?.sampleRate) {
  const match = typeof format === 'string' && format.match(FORMAT_PATTERN);
  if (!match) return { bytes: 0, estimated: true };
  const [, type, depth] = match;
  const bits = Number(depth);
  const validRate = Number.isFinite(rate) && rate > 0 ? Math.round(rate) : 0;
  if (!audio?.length) {
    return type === 'wav' ? { bytes: 0 } : { bytes: 0, estimated: true };
  }
  if (type === 'flac') {
    return validRate ? { ...flacSize(audio, validRate) } : { bytes: 0, estimated: true };
  }
  if (type === 'mp3') {
    return { bytes: validRate ? Math.round(audio.length / validRate * bits * 1000 / 8) : 0, estimated: true };
  }
  return { bytes: 44 + audio.length * (audio.numberOfChannels || 1) * bits / 8 };
}

function totalSize(sizes) {
  return { bytes: sizes.reduce((n, size) => n + size.bytes, 0), estimated: sizes.some(size => size.estimated) };
}

function fileSize({ bytes, estimated } = {}) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  const rounded = Math.round(bytes);
  if (rounded <= 0) return '—';
  const unit = rounded >= 1e6 ? 'MB' : rounded >= 1000 ? 'KB' : 'B';
  const value = unit === 'MB' ? (rounded / 1e6).toFixed(1) : unit === 'KB' ? Math.round(rounded / 1000) : rounded;
  const lang = document.documentElement.lang || 'en';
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

export function triggerDownload(data, filename, type = 'application/octet-stream') {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.hidden = true;
  // Keep private download names out of document-level analytics click handlers.
  link.setAttribute('data-analytics-ignore', '');
  const host = document.body || document.documentElement;
  host.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    const delay = revokeDelayForBytes(blob.size);
    setTimeout(() => URL.revokeObjectURL(url), delay);
  }
}

// Pure-JS STORE (uncompressed) ZIP32 builder with UTF-8 filenames.
// Appends chunk references directly to Blob parts to avoid doubling peak RAM on mobile.
const ZIP_LIMIT = 0xffffffff;
const ZIP_MAX_ENTRIES = 0xffff;
const UTF8_FLAG = 0x0800;
let crcTable;
function getCrcTable() {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      crcTable[i] = c >>> 0;
    }
  }
  return crcTable;
}

export function crc32(input) {
  const bytes = toUint8Array(input, 'crc32 input');
  const table = getCrcTable();
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = table[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosDateTime(date = new Date()) {
  const year = Math.max(1980, Math.min(2107, date.getFullYear()));
  return {
    time: ((date.getHours() & 0x1f) << 11) | ((date.getMinutes() & 0x3f) << 5) | ((date.getSeconds() >> 1) & 0x1f),
    date: (((year - 1980) & 0x7f) << 9) | (((date.getMonth() + 1) & 0x0f) << 5) | (date.getDate() & 0x1f),
  };
}

export function createZipBlob(entries, now = new Date()) {
  if (!Array.isArray(entries)) throw new TypeError('ZIP entries must be an array');
  if (entries.length > ZIP_MAX_ENTRIES) throw new RangeError('ZIP archive exceeds 65,535 entries');
  const encoder = new TextEncoder();
  const stamp = dosDateTime(now);
  const parts = [];
  const central = [];
  let offset = 0;
  let cdSize = 0;

  for (const entry of entries) {
    if (!entry?.name) throw new TypeError('ZIP entry requires a name');
    const nameBytes = encoder.encode(String(entry.name));
    if (nameBytes.length > ZIP_MAX_ENTRIES) throw new RangeError('ZIP entry name exceeds 65,535 bytes');
    const data = toUint8Array(entry.data, 'ZIP entry data');
    if (data.byteLength > ZIP_LIMIT) throw new RangeError('ZIP entry exceeds 4 GB limit');
    const localLen = 30 + nameBytes.length + data.byteLength;
    if (offset + localLen > ZIP_LIMIT) throw new RangeError('ZIP archive exceeds 4 GB limit');

    const checksum = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, UTF8_FLAG, true);
    local.setUint16(8, 0, true);
    local.setUint16(10, stamp.time, true);
    local.setUint16(12, stamp.date, true);
    local.setUint32(14, checksum, true);
    local.setUint32(18, data.byteLength, true);
    local.setUint32(22, data.byteLength, true);
    local.setUint16(26, nameBytes.length, true);
    local.setUint16(28, 0, true);
    parts.push(local.buffer, nameBytes, data);

    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 20, true);
    cd.setUint16(6, 20, true);
    cd.setUint16(8, UTF8_FLAG, true);
    cd.setUint16(10, 0, true);
    cd.setUint16(12, stamp.time, true);
    cd.setUint16(14, stamp.date, true);
    cd.setUint32(16, checksum, true);
    cd.setUint32(20, data.byteLength, true);
    cd.setUint32(24, data.byteLength, true);
    cd.setUint16(28, nameBytes.length, true);
    cd.setUint16(30, 0, true);
    cd.setUint16(32, 0, true);
    cd.setUint16(34, 0, true);
    cd.setUint16(36, 0, true);
    cd.setUint32(38, 0, true);
    cd.setUint32(42, offset, true);
    central.push(cd.buffer, nameBytes);

    offset += localLen;
    cdSize += 46 + nameBytes.length;
    if (offset + cdSize + 22 > ZIP_LIMIT) throw new RangeError('ZIP archive exceeds 4 GB limit');
  }

  const eocd = new DataView(new ArrayBuffer(22));
  eocd.setUint32(0, 0x06054b50, true);
  eocd.setUint16(4, 0, true);
  eocd.setUint16(6, 0, true);
  eocd.setUint16(8, entries.length, true);
  eocd.setUint16(10, entries.length, true);
  eocd.setUint32(12, cdSize, true);
  eocd.setUint32(16, offset, true);
  eocd.setUint16(20, 0, true);

  return new Blob([...parts, ...central, eocd.buffer], { type: 'application/zip' });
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

export function updateDownloads(group, tracks, saving) {
  group.hidden = false;
  for (const button of group.children) {
    const { format } = button.dataset;
    const sizes = tracks.map(track => track.sizes[format] ??= audioSize(format, track.buffer));
    const size = totalSize(sizes);
    const text = fileSize(size);
    if (button.dataset.size !== text) {
      button.dataset.size = text;
      audioButton(button, format, size, `${group.getAttribute('aria-label')} as`);
    }
    button.disabled = saving;
  }
}
