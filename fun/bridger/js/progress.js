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

/* Days in a row with the river of the day crossed. The streak stays alive
   until a whole day passes without one. */
const DAILY = 'bridger-daily';
const readDaily = () => { try { return JSON.parse(localStorage.getItem(DAILY)) || {}; } catch { return {}; } };
export function dailyStreak(today, yesterday) {
  const { seed, days = 0 } = readDaily();
  return { done: seed === today, days: seed === today || seed === yesterday ? days : 0 };
}
export function recordDaily(today, yesterday) {
  const { done, days } = dailyStreak(today, yesterday);
  if (done) return days;
  try { localStorage.setItem(DAILY, JSON.stringify({ seed: today, days: days + 1 })); } catch { /* private mode */ }
  return days + 1;
}

export const starCount = (seed) => progressOf(seed).stars.filter(Boolean).length;
export const cleared = (seed) => starCount(seed) > 0;
/* Two levels past the last cleared ones stay open, so nobody gets stuck.
   A link can lead further, and a river crossed that way stays open too. */
export const unlocked = (levels, index) => cleared(levels[index].seed) || index < levels.filter((l) => cleared(l.seed)).length + 3;
export const nextLevel = (levels) => levels.find((l, i) => !cleared(l.seed) && unlocked(levels, i)) ?? levels.at(-1);
