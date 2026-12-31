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

export function audioSize(format, audio, rate = audio?.sampleRate) {
  const bits = Number(format.match(/\d+$/)[0]);
  const validRate = Number.isFinite(rate) && rate > 0 ? Math.round(rate) : 0;
  if (!audio?.length) {
    return format.startsWith('wav') ? { bytes: 0 } : { bytes: 0, estimated: true };
  }
  if (format.startsWith('flac')) {
    return validRate ? { ...flacSize(audio, validRate) } : { bytes: 0, estimated: true };
  }
  if (format.startsWith('mp3')) {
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
  const [, type, depth] = format.match(/^(wav|mp3|flac)_?(\d+)$/);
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
