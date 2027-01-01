// @ts-check
// Musical controls and prompt composition for Samplay.
export const SR = 44100;
export const MAX_SECONDS = 11;
export const MIN_SECONDS = 0.5;
export const DEFAULT_BPM = 120;
export const DEFAULT_SECONDS = 4;
export const MAX_PROMPT_TOKENS = 64;

export const PRESETS = [
  { label: 'Drum fill', icon: 'drum', prompt: 'tight acoustic drum fill with snappy snare and crisp hi-hat' },
  { label: 'Guitar solo', icon: 'music', prompt: 'expressive electric guitar solo with warm overdrive and subtle reverb' },
  { label: 'Frog sound', icon: 'frog', prompt: 'realistic tree frog croaking by a quiet pond at night' },
  { label: 'Sound effect', icon: 'wave', prompt: 'cinematic metallic whoosh impact sound effect with deep sub tail' },
];

export const MODIFIERS = [
  { id: 'dry', label: 'Dry', phrase: 'dry close-miked', words: ['dry', 'close-miked'] },
  { id: 'wide', label: 'Wide stereo', phrase: 'wide stereo image', words: ['wide', 'stereo'], fallback: ['wide'] },
  { id: 'warm', label: 'Warm analog', phrase: 'warm analog saturation', words: ['warm', 'analog', 'saturation'] },
  { id: 'tight', label: 'Tight tail', phrase: 'tight punchy decay', words: ['tight', 'punchy', 'decay'] },
];

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasStandaloneWord(text, word) {
  const re = new RegExp(`(?:^|[^a-z0-9-])${escapeRegExp(word)}(?:$|[^a-z0-9-])`, 'i');
  return re.test(String(text || ''));
}

function stripPhrase(text, phrase) {
  const esc = escapeRegExp(phrase);
  return String(text || '')
    .replace(new RegExp(`\\s*\\(\\s*${esc}\\s*\\)`, 'gi'), '')
    .replace(new RegExp(`\\s*,\\s*${esc}\\s*(?=;)`, 'gi'), '')
    .replace(new RegExp(`\\s*,\\s*${esc}\\s*,`, 'gi'), ', ')
    .replace(new RegExp(`(?:\\s*,\\s*|\\s+[—–-]\\s*|\\s*[—–]\\s*)${esc}(?=$|[^a-z0-9-])`, 'gi'), '')
    .replace(new RegExp(`^\\s*${esc}\\s*[,;]\\s*`, 'gi'), '')
    .replace(new RegExp(`(?:^|(?<=[^a-z0-9-]))${esc}(?=$|[^a-z0-9-])`, 'gi'), '')
    .replace(/\(\s*,\s*/g, '(')
    .replace(/;\s*,\s*/g, '; ')
    .replace(/\s*,\s*(?:,\s*)+/g, ', ')
    .replace(/\s+([,;:!?]|\.(?!\d))/g, '$1')
    .replace(/^[,\s;]+|[,\s;]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function dedupePhrase(prompt, phrase) {
  const mod = MODIFIERS.find((m) => m.phrase.toLowerCase() === String(phrase || '').toLowerCase());
  if (!mod) return phrase;
  const missing = mod.words.filter((word) => !hasStandaloneWord(prompt, word));
  if (missing.length === mod.words.length) return mod.phrase;
  if (missing.length === 0) return '';
  if (mod.id === 'wide' && missing.length === 1 && missing[0] === 'wide') return 'wide';
  return missing.join(' ');
}

/** Returns true if `phrase` (or all of its modifier descriptors) is already present in `prompt`. */
export function hasModifier(prompt, phrase) {
  if (!phrase) return false;
  const s = String(prompt || '');
  const re = new RegExp(`(?:^|[^a-z0-9-])${escapeRegExp(phrase)}(?:$|[^a-z0-9-])`, 'i');
  if (re.test(s)) return true;
  const mod = MODIFIERS.find((m) => m.phrase.toLowerCase() === String(phrase).toLowerCase());
  return Boolean(mod && mod.words.every((w) => hasStandaloneWord(s, w)));
}

/** Toggles a production modifier phrase in `prompt` without duplicating keywords or leaving orphan commas. */
export function toggleModifier(prompt, phrase) {
  const current = String(prompt || '').trim();
  if (!phrase) return current;
  const re = new RegExp(`(?:^|[^a-z0-9-])${escapeRegExp(phrase)}(?:$|[^a-z0-9-])`, 'i');
  if (re.test(current)) {
    return stripPhrase(current, phrase);
  }
  const mod = MODIFIERS.find((m) => m.phrase.toLowerCase() === String(phrase).toLowerCase());
  if (mod && mod.words.every((w) => hasStandaloneWord(current, w))) {
    // Remove a trailing comma-appended deduped suffix cleanly without stripping user prose.
    const candidates = [mod.phrase, ...mod.words.map((_, i) => mod.words.slice(i).join(' '))];
    for (let i = 1; i < mod.words.length; i++) {
      candidates.push(mod.words.filter((__, j) => j !== i).join(' '));
    }
    candidates.push(...mod.words, 'punchy decay', 'warm analog', 'warm saturation', 'analog saturation');
    let best = null;
    for (const tail of candidates) {
      const tailRe = new RegExp(`,\\s*${escapeRegExp(tail)}(?=\\s*(?:[,.;!?]|$))`, 'gi');
      for (const m of current.matchAll(tailRe)) {
        const rest = (current.slice(0, m.index) + current.slice(m.index + m[0].length))
          .replace(/\s*,\s*(?:,\s*)+/g, ', ')
          .replace(/^[,\s]+|[,\s]+$/g, '')
          .trim();
        if (hasModifier(rest, phrase)) continue;
        if (!best || m.index > best.index || (m.index === best.index && m[0].length > best.len)) {
          best = { index: m.index, len: m[0].length, rest };
        }
      }
    }
    if (best) return best.rest;
    return current;
  }
  const addition = dedupePhrase(current, phrase);
  if (!addition) return current;
  const clean = current.replace(/[,\s]+$/, '');
  return clean ? `${clean}, ${addition}` : addition;
}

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

function normalizeAccidentals(text) {
  return String(text || '').replace(/\u266f/g, '#').replace(/\u266d/g, 'b');
}

function hasKey(raw, keyValue) {
  if (!keyValue) return false;
  const norm = normalizeAccidentals(raw);
  const [root, mode] = keyValue.split(' ');
  const r = root.replace('#', '\\#');
  if (mode === 'minor') {
    const full = new RegExp(`(?:^|[^a-zA-Z#])${r}\\s*[-–—]?\\s*min(?:or)?(?:$|[^a-zA-Z])`, 'i');
    if (full.test(norm)) return true;
    // Match compact minor notation cleanly:
    // - Sharp roots (e.g. "f#m", "c#m") never collide with prose/units/genres (unlike "ebm"), so keep case-insensitive.
    // - Other roots require uppercase root + lowercase 'm' (or explicit "in <root>m"), and
    //   "in fm" / "in am" / "in cm" only match at end-of-phrase / before punctuation so "in fm pads" / "in am radio" / "in cm" units never drop the key.
    const rLower = root.toLowerCase().replace('#', '\\#');
    let compact;
    if (root.includes('#')) {
      compact = new RegExp(`(?:^|[^a-zA-Z#])${r}m(?:$|[^a-zA-Z])`, 'i');
    } else if (root === 'F' || root === 'A' || root === 'C') {
      compact = new RegExp(`(?:(?:^|[^a-zA-Z#])${r}m(?:$|[^a-zA-Z])|(?:\\bin\\s+)${rLower}m(?=$|[,.;:!?]))`);
    } else {
      compact = new RegExp(`(?:(?:^|[^a-zA-Z#])${r}m|(?:\\bin\\s+)${rLower}m)(?:$|[^a-zA-Z])`);
    }
    return compact.test(norm);
  }
  const re = new RegExp(`(?:^|[^a-zA-Z#])${r}\\s*[-–—]?\\s*maj(?:or)?(?:$|[^a-zA-Z])`, 'i');
  return re.test(norm);
}

const F1_AUTOMOTIVE_RE = /^[\s\u2011\u2013\u2014-]*(?:race|racing|car|cars|engine|engines|grand\s*prix|track|pit|sound|sfx)\b/i;
const NOTE_PREFIX_RE = /(?:note|pitch|pitched|tuned\s+to)\s*$/i;

function hasNote(raw, noteValue) {
  if (!noteValue) return false;
  const norm = normalizeAccidentals(raw);
  const n = noteValue.replace('#', '\\#');
  const re = new RegExp(`(?:^|[^a-zA-Z#])(${n})(?:$|[^a-zA-Z0-9])`, 'gi');
  let match;
  while ((match = re.exec(norm)) !== null) {
    const tokenStart = match.index + match[0].indexOf(match[1]);
    const before = norm.slice(0, tokenStart);
    const after = norm.slice(tokenStart + match[1].length).trimStart();
    if (noteValue === 'F1' && F1_AUTOMOTIVE_RE.test(after) && !NOTE_PREFIX_RE.test(before)) {
      continue;
    }
    return true;
  }
  return false;
}

/** Fast pre-model estimate of T5 SentencePiece tokens (includes EOS). */
export function estimatePromptTokens(text) {
  const s = String(text || '').trim();
  if (!s) return 1;
  const parts = s.match(/[a-zA-Z]+|\d+|[^\s\w]/g) || [];
  let count = 1; // </s>
  for (const part of parts) {
    if (/^\d+$/.test(part)) count += Math.ceil(part.length / 2);
    else if (/^[a-zA-Z]+$/.test(part)) count += part.length > 7 ? Math.ceil(part.length / 5) : 1;
    else count += 1;
  }
  return count;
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
  const raw = String(prompt ?? '').trim().replace(/\s+/g, ' ');
  const bpmClean = typeof bpm === 'string' ? bpm.trim() : bpm;
  const bpmNum = bpmClean === '' || bpmClean === null || bpmClean === undefined ? null : Number(bpmClean);
  const channelsMode = channels === 'mono' ? 'mono' : 'stereo';

  if (bpmNum !== null && (!Number.isFinite(bpmNum) || bpmNum < 40 || bpmNum > 240)) {
    return { error: 'Tempo must be between 40 and 240 BPM.' };
  }
  const bpmInt = bpmNum !== null ? Math.round(bpmNum) : null;

  let effectiveSeconds;
  let barInfo = null;
  if (durationMode === 'bars') {
    const tempo = bpmInt ?? DEFAULT_BPM;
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

  const additions = [];
  const tempoForTag = bpmInt ?? (durationMode === 'bars' ? DEFAULT_BPM : null);
  if (tempoForTag !== null) {
    const targetBpm = Math.round(tempoForTag);
    const hasSameBpm = Array.from(raw.matchAll(/\b(\d+(?:\.\d+)?)[\s\u2011\u2013\u2014-]*bpm\b/gi))
      .some((m) => Math.round(Number(m[1])) === targetBpm);
    if (!hasSameBpm) additions.push(`${targetBpm} BPM`);
  }
  if (key && !hasKey(raw, key)) additions.push(key);
  if (note && !hasNote(raw, note)) additions.push(`note ${note}`);

  const tagsText = additions.join(', ');
  const baseNoTrail = raw.replace(/[,;\s]+$/, '');
  const text = raw ? (tagsText ? (baseNoTrail ? `${baseNoTrail}, ${tagsText}` : tagsText) : raw) : '';
  const approxTokens = estimatePromptTokens(text);
  const likelyTruncated = Boolean(text) && approxTokens > MAX_PROMPT_TOKENS;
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
    baseText: raw,
    tagsText,
    approxTokens,
    likelyTruncated,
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
