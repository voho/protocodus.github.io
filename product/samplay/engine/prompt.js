// Musical controls and prompt composition for Samplay.
export const SR = 44100;
export const MAX_SECONDS = 11;
export const MIN_SECONDS = 0.5;
export const DEFAULT_BPM = 120;
export const DEFAULT_SECONDS = 4;

export const PRESETS = [
  { label: 'Drum fill', prompt: 'tight acoustic drum fill with snappy snare and crisp hi-hat' },
  { label: 'Guitar solo', prompt: 'expressive electric guitar solo with warm overdrive and subtle reverb' },
  { label: 'Frog sound', prompt: 'realistic tree frog croaking by a quiet pond at night' },
  { label: 'Sound effect', prompt: 'cinematic metallic whoosh impact sound effect with deep sub tail' },
];

const NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const KEY_SHORT = {
  'C': 'c', 'C#': 'cs', 'D': 'd', 'Eb': 'eb', 'E': 'e', 'F': 'f',
  'F#': 'fs', 'G': 'g', 'Ab': 'ab', 'A': 'a', 'Bb': 'bb', 'B': 'b',
};

export const KEYS = [
  { value: '', label: 'Any', short: '' },
  ...NOTE_NAMES.flatMap((note) => [
    { value: `${note} major`, label: `${note} maj`, short: `${KEY_SHORT[note]}maj` },
    { value: `${note} minor`, label: `${note} min`, short: `${KEY_SHORT[note]}min` },
  ]),
];

export const NOTES = [
  { value: '', label: 'Any' },
  ...Array.from({ length: 5 }, (_, octIdx) => octIdx + 1)
    .flatMap((oct) => NOTE_NAMES.map((note) => ({ value: `${note}${oct}`, label: `${note}${oct}` }))),
  { value: 'C6', label: 'C6' },
];

export const BARS = [
  { value: 0.5, label: '½ bar', short: 'halfbar' },
  { value: 1, label: '1 bar', short: '1bar' },
  { value: 2, label: '2 bars', short: '2bars' },
  { value: 4, label: '4 bars', short: '4bars' },
];

export function durationForBars(bars, bpm) {
  const b = Number(bars);
  const tempo = Number(bpm);
  if (!Number.isFinite(b) || b <= 0 || !Number.isFinite(tempo) || tempo <= 0) return NaN;
  return (b * 4 * 60) / tempo;
}

export function slugify(text, limit = 36) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, limit)
    .replace(/-+$/, '') || 'sample';
}

function hasKey(lower, keyValue) {
  if (!keyValue) return false;
  const [root, mode] = keyValue.split(' ');
  const r = root.toLowerCase().replace('#', '\\#');
  const m = mode === 'minor' ? '(?:min(?:or)?|m)' : '(?:maj(?:or)?)';
  const re = new RegExp(`(?:^|[^a-z#])${r}\\s*${m}(?:$|[^a-z])`, 'i');
  return re.test(lower);
}

function hasNote(lower, noteValue) {
  if (!noteValue) return false;
  const n = noteValue.replace('#', '\\#');
  return new RegExp(`(?:^|[^a-z#])${n}(?:$|[^a-z0-9])`, 'i').test(lower);
}

/**
 * Validates musical controls and composes the conditioning prompt, exact duration,
 * target frame count at 44.1 kHz, display summary, and download filename slug.
 */
export function composePrompt({
  prompt = '',
  bpm = '',
  key = '',
  note = '',
  durationMode = 'seconds',
  bars = 1,
  seconds = DEFAULT_SECONDS,
  channels = 'stereo',
} = {}) {
  const raw = String(prompt).trim().replace(/\s+/g, ' ');
  const bpmNum = bpm === '' || bpm === null || bpm === undefined ? null : Number(bpm);
  const channelsMode = channels === 'mono' ? 'mono' : 'stereo';

  if (bpmNum !== null && (!Number.isFinite(bpmNum) || bpmNum < 40 || bpmNum > 240)) {
    return { error: 'Tempo must be between 40 and 240 BPM.' };
  }

  let effectiveSeconds;
  let barInfo = null;
  if (durationMode === 'bars') {
    const tempo = bpmNum ?? DEFAULT_BPM;
    const barCount = Number(bars);
    if (!Number.isFinite(barCount) || barCount <= 0) {
      return { error: 'Choose a valid bar length.' };
    }
    effectiveSeconds = durationForBars(barCount, tempo);
    barInfo = BARS.find((item) => item.value === barCount) || { value: barCount, label: `${barCount} bars`, short: `${barCount}bars` };
    if (effectiveSeconds > MAX_SECONDS) {
      const minBpm = Math.ceil((barCount * 4 * 60) / MAX_SECONDS);
      return {
        error: `${barInfo.label} at ${tempo} BPM is ${effectiveSeconds.toFixed(2)} s (max ${MAX_SECONDS} s). Raise tempo to at least ${minBpm} BPM or pick fewer bars.`,
      };
    }
    if (effectiveSeconds < MIN_SECONDS) {
      return { error: `${barInfo.label} at ${tempo} BPM is shorter than ${MIN_SECONDS} s.` };
    }
  } else {
    effectiveSeconds = Number(seconds);
    if (!Number.isFinite(effectiveSeconds) || effectiveSeconds < MIN_SECONDS || effectiveSeconds > MAX_SECONDS) {
      return { error: `Duration must be between ${MIN_SECONDS} and ${MAX_SECONDS} seconds.` };
    }
  }

  const lower = raw.toLowerCase();
  const additions = [];
  const tempoForTag = bpmNum ?? (durationMode === 'bars' ? DEFAULT_BPM : null);
  if (tempoForTag !== null && !/\b\d+(?:\.\d+)?\s*bpm\b/i.test(lower)) {
    additions.push(`${Math.round(tempoForTag)} BPM`);
  }
  if (key && !hasKey(lower, key)) additions.push(key);
  if (note && !hasNote(lower, note)) additions.push(`note ${note}`);

  const text = raw ? (additions.length ? `${raw}, ${additions.join(', ')}` : raw) : '';
  const targetFrames = Math.round(effectiveSeconds * SR);
  const keyEntry = KEYS.find((item) => item.value === key);

  const summaryParts = [];
  if (barInfo) {
    summaryParts.push(`${barInfo.label} at ${Math.round(tempoForTag)} BPM (${effectiveSeconds.toFixed(2)} s)`);
  } else {
    summaryParts.push(`${effectiveSeconds.toFixed(effectiveSeconds % 1 === 0 ? 0 : 2)} s`);
    if (tempoForTag !== null) summaryParts.push(`${Math.round(tempoForTag)} BPM`);
  }
  if (keyEntry?.value) summaryParts.push(keyEntry.label);
  if (note) summaryParts.push(`note ${note}`);
  summaryParts.push(channelsMode === 'mono' ? 'mono' : 'stereo');

  const slugParts = [slugify(raw, 32)];
  if (tempoForTag !== null) slugParts.push(`${Math.round(tempoForTag)}bpm`);
  if (keyEntry?.short) slugParts.push(keyEntry.short);
  if (note) slugParts.push(note.toLowerCase().replace('#', 's'));
  if (barInfo) slugParts.push(barInfo.short);
  else slugParts.push(`${effectiveSeconds.toFixed(effectiveSeconds % 1 === 0 ? 0 : 1).replace('.', 'p')}s`);
  slugParts.push(channelsMode);

  return {
    text,
    seconds: effectiveSeconds,
    targetFrames,
    bpm: tempoForTag !== null ? Math.round(tempoForTag) : null,
    key,
    note,
    channelsMode,
    bars: barInfo ? barInfo.value : null,
    summary: summaryParts.join(' · '),
    slug: slugParts.join('-'),
    error: '',
  };
}
