/* The trick session: two minutes on the day's mountain for the most points.

   The daily race asks how fast; this asks how well. It is freeride with a
   clock on it: the same hill as that day's race, everything on it that pays,
   and the score when the clock runs out is the result. Like the race, the
   day is the seed and the best is kept on this device. */

import { dayName } from './race.js';

export const SESSION = {
  seconds: 120,
  // Points, the best first
  medals: [['Gold', 60000], ['Silver', 30000], ['Bronze', 12000]],
};
const KEY = 'alpen.session';
const fmt = new Intl.NumberFormat('en-US');

export const sessionMedal = (score) => SESSION.medals.find(([, par]) => score >= par)?.[0] ?? null;

/* What a rider part of the way through is riding for: the nearest of the
   medals and the day's best still above them, and what they hold when there
   is nothing left above. */
export function sessionTarget(score, best) {
  const marks = SESSION.medals.map(([name, par]) => [name, par]);
  if (best) marks.push(['Your best', best + 1]);
  const above = marks.filter(([, par]) => par > score).sort((a, b) => a[1] - b[1])[0];
  if (above) return `${above[0]} in ${fmt.format(Math.ceil(above[1] - score))}`;
  return best ? 'Gold · your best yet' : 'Gold';
}

/* "1:05", counted down so that 0:00 is shown only when it is over. */
export function countdownText(seconds) {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/* One attempt after another at one day's session. No drawing in here. */
export function createSession(storage, day) {
  let best = 0;
  // The score of the best attempt at the end of each of its seconds
  let bestTrace = null;
  try {
    const saved = JSON.parse(storage?.getItem(KEY) ?? 'null');
    if (saved?.day === day && saved.best > 0) {
      best = saved.best;
      if (Array.isArray(saved.trace) && saved.trace.every(Number.isFinite)) bestTrace = saved.trace;
    }
  } catch { /* an unreadable record is no record */ }
  let trace = [];

  const session = {
    day, left: SESSION.seconds, over: false, result: null,
    get best() { return best; },
  };

  function reset() {
    session.left = SESSION.seconds;
    session.over = false;
    session.result = null;
    trace = [];
  }

  /* How far in front of the best attempt this one is at the same moment, in
     points, or null when there is none to compare with. */
  function pace(score) {
    if (!bestTrace?.length) return null;
    const second = Math.floor(SESSION.seconds - session.left);
    return Math.floor(score) - (second > 0 ? bestTrace[Math.min(second, bestTrace.length) - 1] : 0);
  }

  /* Returns the result on the step the clock runs out, and nothing otherwise. */
  function update(dt, score) {
    if (session.over) return null;
    session.left -= dt;
    const seconds = Math.min(SESSION.seconds, Math.floor(SESSION.seconds - session.left));
    while (trace.length < seconds) trace.push(Math.floor(score));
    if (session.left > 0) return null;
    session.left = 0;
    session.over = true;
    const points = Math.floor(score);
    const previous = best;
    const record = points > best;
    if (record) {
      best = points;
      bestTrace = trace;
      try { storage?.setItem(KEY, JSON.stringify({ day, best, trace })); } catch { /* kept for the visit */ }
    }
    session.result = { score: points, medal: sessionMedal(points), record, previous };
    return session.result;
  }

  // For the menu: how the day stands
  function status() {
    if (session.result) {
      const { score, medal, record, previous } = session.result;
      return `${fmt.format(score)} points${medal ? ` · ${medal}` : ''}.${
        record && previous ? ' Your best yet.' : !record ? ` Your best is ${fmt.format(best)}.` : ''}`;
    }
    const next = SESSION.medals.slice().reverse().find(([, par]) => par > best);
    return best ? `Your best is ${fmt.format(best)}${sessionMedal(best) ? ` · ${sessionMedal(best)}` : ''}.`
      : `Two minutes for the most points. Bronze from ${fmt.format(next[1])}.`;
  }

  const share = (url) => `Alpen, trick session of ${dayName(day)}: ${fmt.format(best)} points${
    sessionMedal(best) ? ` (${sessionMedal(best)})` : ''} ${url}`;

  return Object.assign(session, { reset, update, status, share, pace });
}
