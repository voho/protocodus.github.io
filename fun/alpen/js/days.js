/* Days in a row: the daily race and the trick session are a new mountain
   every day, and this counts the days somebody came back for one.

   A day counts once, when a race or a session of that day is finished. Miss
   a day and the count starts again. Kept on this device like the bests. */

const KEY = 'alpen.days';
const DAY = 86400000;

const before = (day) => new Date(Date.parse(`${day}T00:00:00Z`) - DAY).toISOString().slice(0, 10);

export function createDays(storage = null) {
  let last = '';
  let row = 0;
  try {
    const saved = JSON.parse(storage?.getItem(KEY) ?? 'null');
    if (typeof saved?.last === 'string' && saved.row > 0) ({ last, row } = saved);
  } catch { /* an unreadable count starts again */ }

  /* How many days in a row stand on `today`: still standing if the last one
     was today or yesterday. */
  const streak = (today) => (last === today || last === before(today) ? row : 0);

  /* A daily finished on `day`. Returns the count when this is the day's
     first, and nothing when the day was already counted. */
  function mark(day) {
    if (last === day) return null;
    row = last === before(day) ? row + 1 : 1;
    last = day;
    try { storage?.setItem(KEY, JSON.stringify({ last, row })); } catch { /* kept for the visit */ }
    return row;
  }

  return { streak, mark, counted: (day) => last === day };
}
