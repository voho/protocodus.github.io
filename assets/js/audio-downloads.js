import { encodeFlac16 } from '../../product/podcare/dsp/master-codec.js';

// Sample a few FLAC blocks instead of encoding a whole recording for a label.
// Cache only the byte count, and replace estimates with measured sizes on export.
const estimates = new WeakMap();
function flacSize(audio, rate) {
  if (!estimates.has(audio)) {
    const samples = Math.min(4096, audio.length);
    const channels = Array.from({ length: audio.numberOfChannels || 1 }, (_, index) => {
      const data = audio.getChannelData ? audio.getChannelData(index) : audio;
      const excerpt = new Float32Array(samples * 3);
      for (let i = 0; i < 3; i++) {
        const start = Math.floor((data.length - samples) * (i + 0.5) / 3);
        excerpt.set(data.subarray(start, start + samples), i * samples);
      }
      return excerpt;
    });
    const bytes = encodeFlac16(channels, rate).byteLength;
    estimates.set(audio, 42 + (bytes - 42) * audio.length / channels[0].length);
  }
  return estimates.get(audio);
}

export function audioSize(format, audio, rate = audio.sampleRate) {
  const bits = Number(format.match(/\d+$/)[0]);
  if (format.startsWith('flac')) return { bytes: flacSize(audio, rate), estimated: true };
  if (format.startsWith('mp3')) return { bytes: audio.length / rate * bits * 1000 / 8, estimated: true };
  return { bytes: 44 + audio.length * (audio.numberOfChannels || 1) * bits / 8 };
}

function totalSize(sizes) {
  return { bytes: sizes.reduce((n, size) => n + size.bytes, 0), estimated: sizes.some(size => size.estimated) };
}

function fileSize({ bytes, estimated }) {
  if (!bytes) return '—';
  const unit = bytes >= 1e6 ? 'MB' : bytes >= 1000 ? 'KB' : 'B';
  const value = unit === 'MB' ? (bytes / 1e6).toFixed(1) : unit === 'KB' ? Math.round(bytes / 1000) : bytes;
  const number = document.documentElement.lang === 'en' ? value : String(value).replace('.', ',');
  return `${estimated ? '≈' : ''}${number}\u00a0${unit}`;
}

// All file buttons share the same two-line layout. A descriptive accessible
// name distinguishes individual tracks from an entire set of downloads.
export function fileButton(button, type, size, { detail = '', lossless = '', action = 'Download' } = {}) {
  button.classList.add('file-download');
  const label = document.createElement('span');
  label.className = 'format-name';
  const name = document.createElement('strong');
  name.textContent = type;
  label.append(name, detail ? ' ' + detail : '');
  const meta = document.createElement('span');
  meta.className = 'format-size num';
  meta.textContent = [fileSize(size), lossless].filter(Boolean).join(' · ');
  button.replaceChildren(label, meta);
  // Exports also work offline, when a newly inserted external SVG cannot load.
  button.insertAdjacentHTML('afterbegin', '<svg class="tool-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/></svg>');
  button.setAttribute('aria-label', [action, label.textContent, meta.textContent].join(' '));
}

export function audioButton(button, format, size, action, translate = text => text) {
  const [, type, depth] = format.match(/^(wav|mp3|flac)_?(\d+)$/);
  fileButton(button, type.toUpperCase(), size, {
    detail: translate(type === 'mp3' ? `${depth} kbps` : depth === '32' ? '32-bit float' : `${depth}-bit`),
    lossless: type === 'mp3' ? '' : translate('Lossless'),
    action,
  });
}

export const SAMPLE_FORMATS = ['wav_16', 'wav_24', 'wav_32', 'flac_16'];
export const STEM_FORMATS = [...SAMPLE_FORMATS, 'mp3_320', 'mp3_160'];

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
    if (button.dataset.size !== fileSize(size)) {
      button.dataset.size = fileSize(size);
      audioButton(button, format, size, `${group.getAttribute('aria-label')} as`);
    }
    button.disabled = saving;
  }
}
