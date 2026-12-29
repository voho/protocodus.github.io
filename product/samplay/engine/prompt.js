// Musical controls and prompt composition for Samplay.
export const SR = 44100;
export const MAX_SECONDS = 11;
export const MIN_SECONDS = 0.5;
export const DEFAULT_BPM = 120;
export const DEFAULT_SECONDS = 4;

export const PRESETS = [
  { label: 'Drum fill', icon: 'drum', prompt: 'tight acoustic drum fill with snappy snare and crisp hi-hat' },
  { label: 'Guitar solo', icon: 'music', prompt: 'expressive electric guitar solo with warm overdrive and subtle reverb' },
  { label: 'Frog sound', icon: 'frog', prompt: 'realistic tree frog croaking by a quiet pond at night' },
  { label: 'Sound effect', icon: 'wave', prompt: 'cinematic metallic whoosh impact sound effect with deep sub tail' },
];

export const RANDOM_PROMPTS = [
  { prompt: 'tight acoustic drum fill with snappy snare and crisp hi-hat', durationMode: 'bars', bars: 1, bpm: 120, key: '', note: '', channels: 'stereo' },
  { prompt: 'expressive electric guitar solo with warm overdrive and subtle reverb', durationMode: 'bars', bars: 2, bpm: 120, key: 'G minor', note: '', channels: 'stereo' },
  { prompt: 'realistic tree frog croaking by a quiet pond at night', durationMode: 'seconds', seconds: 4, bpm: '', key: '', note: '', channels: 'stereo' },
  { prompt: 'cinematic metallic whoosh impact sound effect with deep sub tail', durationMode: 'seconds', seconds: 3.5, bpm: '', key: '', note: '', channels: 'stereo' },
  { prompt: 'punchy analog synth bassline with resonant filter sweep', durationMode: 'bars', bars: 2, bpm: 124, key: 'F minor', note: '', channels: 'mono' },
  { prompt: 'warm Rhodes electric piano chord progression with gentle tape wobble', durationMode: 'bars', bars: 2, bpm: 92, key: 'D minor', note: '', channels: 'stereo' },
  { prompt: 'crisp vinyl boom-bap drum break with dusty room tone', durationMode: 'bars', bars: 2, bpm: 90, key: '', note: '', channels: 'stereo' },
  { prompt: 'plucked acoustic guitar fingerpicking melody close-miked', durationMode: 'bars', bars: 2, bpm: 108, key: 'C major', note: '', channels: 'stereo' },
  { prompt: 'deep 808 sub bass hit with subtle saturation and clean tail', durationMode: 'seconds', seconds: 2, bpm: '', key: '', note: 'G1', channels: 'mono' },
  { prompt: 'bright brass horn stab hit with tight studio reverb', durationMode: 'seconds', seconds: 1.5, bpm: '', key: 'A minor', note: '', channels: 'stereo' },
  { prompt: 'heavy rain pattering on a tin roof with distant soft thunder', durationMode: 'seconds', seconds: 6, bpm: '', key: '', note: '', channels: 'stereo' },
  { prompt: 'sci-fi glass chime UI notification sound with airy shimmer', durationMode: 'seconds', seconds: 1.5, bpm: '', key: 'E major', note: '', channels: 'stereo' },
  { prompt: 'funky clavinet riff with wah pedal and tight mute notes', durationMode: 'bars', bars: 1, bpm: 112, key: 'E minor', note: '', channels: 'mono' },
  { prompt: 'shimmering ambient synthesizer pad swelling slowly in stereo', durationMode: 'seconds', seconds: 6, bpm: '', key: 'A minor', note: '', channels: 'stereo' },
  { prompt: 'wooden door creaking open slowly followed by a soft latch click', durationMode: 'seconds', seconds: 3.5, bpm: '', key: '', note: '', channels: 'mono' },
  { prompt: 'fast breakbeat jungle drum loop with chopped amen snares', durationMode: 'bars', bars: 2, bpm: 170, key: '', note: '', channels: 'stereo' },
  { prompt: 'solo muted trumpet jazz lick in a cozy intimate club', durationMode: 'bars', bars: 2, bpm: 100, key: 'Bb major', note: '', channels: 'stereo' },
  { prompt: 'crackling campfire embers with gentle night crickets', durationMode: 'seconds', seconds: 5, bpm: '', key: '', note: '', channels: 'stereo' },
];

export function pickRandomPrompt(excludePrompt = '') {
  const excluded = String(excludePrompt || '').trim().toLowerCase();
  const pool = RANDOM_PROMPTS.filter((item) => item.prompt.toLowerCase() !== excluded);
  const choices = pool.length ? pool : RANDOM_PROMPTS;
  return choices[Math.floor(Math.random() * choices.length)];
}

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
