/* Journey stars and the best price of each level, kept in this browser. */
const KEY = 'bridger-journey';
let saved = {};
try { saved = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { /* private mode or a broken save */ }

export const progressOf = (seed) => ({ stars: [false, false, false], best: null, ...saved[seed] });
/* Adds newly earned stars to the old ones. Returns which are new. A borrowed
   design has no cost of its own to keep. */
export function recordResult(seed, stars, cost) {
  const old = progressOf(seed);
  saved[seed] = { stars: stars.map((s, i) => s || old.stars[i]), best: old.best === null || cost === null ? old.best ?? cost : Math.min(old.best, cost) };
  try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* private mode */ }
  return stars.map((s, i) => s && !old.stars[i]);
}
export const starCount = (seed) => progressOf(seed).stars.filter(Boolean).length;
export const cleared = (seed) => starCount(seed) > 0;
/* Two levels past the last cleared ones stay open, so nobody gets stuck. */
export const unlocked = (levels, index) => index < levels.filter((l) => cleared(l.seed)).length + 3;
export const nextLevel = (levels) => levels.find((l, i) => !cleared(l.seed) && unlocked(levels, i)) ?? levels.at(-1);
