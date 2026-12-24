/* The calendar of daily boards: every day has one for each puzzle, today's
   and all the days before, with a dot for each that has been solved. */
import { dailySeed } from './themes.js';
import { GAMES } from './album.js';

const NAMES = { zipper: 'Zipper', patcher: 'Patcher', nester: 'Nester', slider: 'Slider' };
const WEEK = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

/* The date a daily seed stands for, or null for other seeds and days to come. */
export function dayOf(seed) {
  const match = /^day(\d{4})(\d\d)(\d\d)$/.exec(seed);
  if (!match) return null;
  const date = new Date(match[1], match[2] - 1, match[3]);
  return dailySeed(date) === seed && date <= new Date() ? date : null;
}

/* The daily boards of a puzzle that have been solved, by seed. */
export function solvedDays(game, storage = globalThis.localStorage) {
  const parsed = (key) => { try { return JSON.parse(storage.getItem(key)); } catch { return null; } };
  const days = parsed(`${game}-days`), last = parsed(`${game}-daily`)?.day;
  return new Set([...(Array.isArray(days) ? days : []), ...(last ? [last] : [])]);
}
export function recordDay(game, seed, storage = globalThis.localStorage) {
  try { storage.setItem(`${game}-days`, JSON.stringify([...solvedDays(game, storage).add(seed)])); } catch { /* private mode */ }
}

export function createCalendar({ dialog, onPick }) {
  const $ = (selector) => dialog.querySelector(selector);
  const grid = $('[data-days]'), later = $('[data-month="1"]');
  let month = new Date();

  function draw() {
    const today = new Date(), first = new Date(month.getFullYear(), month.getMonth(), 1), solved = GAMES.map((game) => solvedDays(game));
    const count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    $('h2').textContent = month.toLocaleDateString('en', { month: 'long', year: 'numeric' });
    later.disabled = first.getFullYear() === today.getFullYear() && first.getMonth() === today.getMonth();
    grid.innerHTML = WEEK.map((day) => `<span class="weekday" aria-hidden="true">${day}</span>`).join('') + Array.from({ length: count }, (_, i) => {
      const date = new Date(first.getFullYear(), first.getMonth(), i + 1), seed = dailySeed(date);
      const done = GAMES.filter((_, at) => solved[at].has(seed)), name = date.toLocaleDateString('en', { day: 'numeric', month: 'long' });
      const label = `${name}, ${done.length ? `solved: ${done.map((game) => NAMES[game]).join(', ')}` : 'not solved yet'}`;
      return `<button type="button" class="day${done.length === GAMES.length ? ' full' : ''}" data-day="${seed}" aria-label="${label}"${i ? '' : ` style="grid-column: ${(first.getDay() + 6) % 7 + 1}"`}`
        + `${seed === dailySeed(today) ? ' aria-current="date"' : ''}${date > today ? ' disabled' : ''}><b>${i + 1}</b>`
        + `<span class="day-dots">${GAMES.map((game) => `<i class="${game}${done.includes(game) ? ' on' : ''}"></i>`).join('')}</span></button>`;
    }).join('');
  }
  const pick = (seed) => { dialog.close(); onPick(seed); };
  grid.addEventListener('click', (event) => {
    const day = event.target.closest('.day');
    if (day && !day.disabled) pick(day.dataset.day);
  });
  $('[data-today]').addEventListener('click', () => pick(dailySeed()));
  for (const button of [$('[data-month="-1"]'), later]) button.addEventListener('click', () => {
    month = new Date(month.getFullYear(), month.getMonth() + Number(button.dataset.month), 1);
    draw();
  });
  // A tap beside the card closes it.
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });

  return {
    open() {
      month = new Date();
      draw();
      dialog.showModal();
      $('[data-today]').focus({ preventScroll: true });
    },
  };
}
