// @ts-check
// Join punctuation to its word and preserve the original spacing. There
// need not be a space (or even a whole Unicode character) per model token.
const UNSEGMENTED = /[\p{Script=Han}\p{Script=Katakana}\p{Script=Hiragana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const EAST_ASIAN = /[\p{Script=Han}\p{Script=Katakana}\p{Script=Hiragana}ー]/u;
const CLOSE = /^[\p{Pe}\p{Pf}.,!?;:…。，、！？；：؟،۔।॥]+$/u;

export function timedWords(pieces, language) {
  let text = '';
  const tokenAt = [];
  for (const piece of pieces) {
    text += piece.text;
    while (tokenAt.length < text.length) tokenAt.push(piece);
  }
  const spans = [];
  let segments;
  if (UNSEGMENTED.test(text) && typeof Intl !== 'undefined' && Intl.Segmenter) {
    try {
      segments = new Intl.Segmenter(language, { granularity: 'word' }).segment(text);
    } catch {
      segments = text.matchAll(/\P{M}\p{M}*/gu);
    }
  } else if (UNSEGMENTED.test(text)) {
    // Older engines without a word segmenter must still be able to
    // wrap long captions and seek through a paragraph without spaces.
    segments = text.matchAll(/\P{M}\p{M}*/gu);
  }
  for (const match of segments || text.matchAll(/\S+/gu)) {
    const part = /** @type {any} */ (match).segment ?? match[0];
    if (!part.trim()) continue;
    const prev = spans.at(-1);
    const end = match.index + part.length;
    if (prev && (CLOSE.test(part) || (match.index === prev.end && tokenAt[prev.end - 1] === tokenAt[match.index]))) {
      prev.end = end;
    } else {
      spans.push({ start: match.index, end });
    }
  }
  const words = [];
  for (const { start, end } of spans) {
    const word = text.slice(start, end);
    if (!word) continue;
    words.push({
      text: word, start: tokenAt[start].start, end: tokenAt[end - 1].end,
      joined: start > 0 && !/\s/u.test(text[start - 1]),
    });
  }
  return words;
}

/** CTC head trained on characters. Blank is 0, token 4 is a literal
 * space, and each frame after the waveform encoder spans 20 ms. */
export function readCharacters(scores, tokens) {
  if (!tokens?.length || !scores?.length) return [];
  let last = 0;
  const pieces = [];
  for (let at = 0; at + tokens.length <= scores.length; at += tokens.length) {
    let best = 0;
    for (let i = 1; i < tokens.length; i++) if (scores[at + i] > scores[at + best]) best = i;
    if (best >= 4) {
      const start = at / tokens.length * 0.02;
      if (best === last) pieces.at(-1).end = start + 0.02;
      else pieces.push({ text: tokens[best], start, end: start + 0.02 });
    }
    last = best;
  }
  // This CTC vocabulary often inserts training separators inside a
  // Japanese word or right before a French apostrophe. Preserve actual
  // word boundaries elsewhere, including in mixed-script dialogue.
  return timedWords(pieces.filter(({ text }, i) => {
    if (text !== ' ') return true;
    const before = pieces[i - 1]?.text || '', after = pieces[i + 1]?.text || '';
    if (EAST_ASIAN.test(before) && EAST_ASIAN.test(after)) return false;
    return !(/\p{L}/u.test(before) && /^['’]$/u.test(after) && /\p{L}/u.test(pieces[i + 2]?.text || ''));
  }));
}
