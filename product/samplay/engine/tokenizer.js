// @ts-check
// Pure-JS SentencePiece Unigram tokenizer matching google-t5/t5-base tokenizer.json.
// Builds a compact Trie once and runs exact Viterbi DP per prompt.
const MAX_LENGTH = 64;
const SPACE = '\u2581'; // ▁

function makeTrieNode() {
  return { next: new Map(), id: -1, score: -Infinity };
}

export function createTokenizer(json) {
  const vocab = json.model.vocab;
  const unkId = json.model.unk_id ?? 2;
  const eosId = 1;
  const padId = 0;

  // Build Trie over character code points (using UTF-16 code units — all SentencePiece
  // pieces match deterministically over JS strings as well as surrogate pairs).
  const root = makeTrieNode();
  let minScore = Infinity;
  for (let id = 0; id < vocab.length; id++) {
    const [piece, score] = vocab[id];
    if (id < 3) continue; // skip <pad>, </s>, <unk> special tokens from matching literal text
    if (score < minScore) minScore = score;
    let node = root;
    for (let i = 0; i < piece.length; i++) {
      const ch = piece.charCodeAt(i);
      let child = node.next.get(ch);
      if (!child) {
        child = makeTrieNode();
        node.next.set(ch, child);
      }
      node = child;
    }
    node.id = id;
    node.score = score;
  }
  const unkScore = (Number.isFinite(minScore) ? minScore : -15) - 10;

  // SentencePiece-compatible Viterbi decode over a single metaspace-prefixed word.
  function encodeSegment(segment, out) {
    const chars = Array.from(segment);
    const n = chars.length;
    if (n === 0) return;

    const bestScore = new Float64Array(n + 1);
    const bestId = new Int32Array(n + 1);
    const bestPrev = new Int32Array(n + 1);
    bestScore.fill(-Infinity);
    bestScore[0] = 0;

    for (let i = 0; i < n; i++) {
      const base = bestScore[i];
      if (!Number.isFinite(base)) continue;

      let node = root;
      let hasSingleMatch = false;
      for (let j = i; j < n; j++) {
        const ch = chars[j];
        for (let k = 0; k < ch.length; k++) {
          node = node.next.get(ch.charCodeAt(k));
          if (!node) break;
        }
        if (!node) break;
        if (node.id >= 0) {
          if (j === i) hasSingleMatch = true;
          const cand = base + node.score;
          if (cand > bestScore[j + 1]) {
            bestScore[j + 1] = cand;
            bestId[j + 1] = node.id;
            bestPrev[j + 1] = i;
          }
        }
      }
      if (!hasSingleMatch) {
        const cand = base + unkScore;
        if (cand > bestScore[i + 1]) {
          bestScore[i + 1] = cand;
          bestId[i + 1] = unkId;
          bestPrev[i + 1] = i;
        }
      }
    }

    const rev = [];
    for (let cur = n; cur > 0; cur = bestPrev[cur]) rev.push(bestId[cur]);
    for (let i = rev.length - 1; i >= 0; i--) {
      const id = rev[i];
      // SentencePiece merges consecutive <unk> tokens into one.
      if (id === unkId && out.length > 0 && out[out.length - 1] === unkId) continue;
      out.push(id);
    }
  }

  function encodeIds(text) {
    const normalized = String(text ?? '')
      .normalize('NFKC')
      .replace(/\s+/g, ' ')
      .trim();

    const ids = [];
    if (normalized.length > 0) {
      // Matches T5 pre_tokenizer: WhitespaceSplit followed by Metaspace(add_prefix_space=true).
      const words = normalized.split(' ');
      for (const word of words) {
        if (!word) continue;
        encodeSegment(SPACE + word, ids);
      }
    }
    return ids;
  }

  function packIds(rawIds, maxLength = MAX_LENGTH) {
    const cap = Number.isFinite(maxLength) && maxLength >= 1 ? Math.floor(maxLength) : MAX_LENGTH;
    const truncated = rawIds.length >= cap;
    const ids = truncated ? rawIds.slice(0, cap - 1) : rawIds.slice();
    ids.push(eosId);

    const inputIds = new BigInt64Array(cap);
    const attentionMask = new BigInt64Array(cap);
    for (let i = 0; i < cap; i++) {
      if (i < ids.length) {
        inputIds[i] = BigInt(ids[i]);
        attentionMask[i] = 1n;
      } else {
        inputIds[i] = BigInt(padId);
        attentionMask[i] = 0n;
      }
    }
    return { inputIds, attentionMask, truncated, tokenCount: ids.length };
  }

  function tokenize(text, maxLength = MAX_LENGTH) {
    const { inputIds, attentionMask } = packIds(encodeIds(text), maxLength);
    return { inputIds, attentionMask };
  }

  /**
   * Tokenizes `baseText` + optional musical `tagsText` (e.g. "120 BPM, G minor, note G2").
   * When the combined prompt exceeds `maxLength - 1` tokens, trims trailing words from
   * `baseText` via binary search so the musical conditioning tags are never silently dropped.
   */
  tokenize.withTags = function tokenizeWithTags(baseText, tagsText = '', maxLength = MAX_LENGTH) {
    const cap = Number.isFinite(maxLength) && maxLength >= 1 ? Math.floor(maxLength) : MAX_LENGTH;
    const base = String(baseText ?? '').trim().replace(/\s+/g, ' ');
    const tags = String(tagsText ?? '').trim().replace(/\s+/g, ' ');
    const baseNoTrail = base.replace(/[,;\s]+$/, '');
    const full = base ? (tags ? (baseNoTrail ? `${baseNoTrail}, ${tags}` : tags) : base) : tags;
    const fullIds = encodeIds(full);
    if (fullIds.length < cap || !tags || !base) {
      return packIds(fullIds, cap);
    }

    const words = base.split(' ');
    let lo = 0;
    let hi = words.length - 1;
    let bestIds = encodeIds(tags);
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const prefix = words.slice(0, mid).join(' ').replace(/[,;\s]+$/, '');
      const candidate = prefix ? `${prefix}, ${tags}` : tags;
      const candIds = encodeIds(candidate);
      if (candIds.length < cap) {
        bestIds = candIds;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    const packed = packIds(bestIds, cap);
    return { ...packed, truncated: true };
  };

  return tokenize;
}
