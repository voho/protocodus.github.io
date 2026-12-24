/* The adventure map: a card for each world with its nine boards and the
   golden one on a path, and the stars earned so far. */
import { WORLDS, LEVELS_PER_WORLD, GOLDEN, TO_OPEN_NEXT, HAT_EVERY } from './journey.js';
import { THEMES } from './themes.js';

const STAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2.6 2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.4l-5.8 3.1 1.1-6.5L2.6 9.4l6.5-.9z"/></svg>';
const LOCK = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><rect x="5" y="10.5" width="14" height="10" rx="3" fill="currentColor"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/></svg>';

/* The hats a world's buddy can earn: a party hat, a top hat and a crown. */
const HATS = ['M12 3.5 18.5 20h-13z', 'M7.5 5h9v11h-9zM4 16h16v3H4z', 'm4 7 4 4.5L12 5l4 6.5L20 7l-1.5 12h-13z']
  .map((path) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`);

export function createMap({ journey, dialog, onPick, onSurprise }) {
  const list = dialog.querySelector('[data-worlds]');

  function draw(current) {
    let total = 0;
    list.innerHTML = `<button type="button" class="surprise">${WORLDS.map((world) => `<i style="background-image: url(/fun/puzzles/worlds/${world}.webp)"></i>`).join('')}`
      + `<b>Surprise me!<small>New boards with the rules of any world</small></b></button>` + WORLDS.map((world, at) => {
      const { label, accent } = THEMES[world], open = journey.worldOpen(world), stars = journey.worldStars(world);
      total += stars;
      const missing = at ? TO_OPEN_NEXT - journey.solved(WORLDS[at - 1]) : 0;
      const boards = Array.from({ length: GOLDEN + 1 }, (_, i) => {
        const count = journey.stars(world, i), here = current?.world === world && current.index === i;
        const state = !journey.isOpen(world, i) ? 'locked' : count ? 'done' : 'open';
        const golden = i === GOLDEN, name = `${label}, ${golden ? 'golden board' : `board ${i + 1}`}, ${state === 'locked' ? (golden ? 'solve the other nine first' : 'locked') : count ? `${count} of 3 stars` : 'not solved yet'}`;
        return `<button type="button" class="stop ${state}${golden ? ' golden' : ''}" data-world="${world}" data-index="${i}" aria-label="${name}"${here ? ' aria-current="true"' : ''}${state === 'locked' ? ' disabled' : ''}>`
          + `<b>${state === 'locked' && !open ? LOCK : golden ? HATS[2] : i + 1}</b><span class="stop-stars" data-stars="${count}">${STAR.repeat(3)}</span></button>`;
      }).join('');
      return `<section class="world ${open ? '' : 'closed'}" style="--accent: ${accent}; --view: url(/fun/puzzles/worlds/${world}.webp)" aria-label="${label}">`
        + `<header><h3>${label}</h3><p>${open ? `${STAR} ${stars} / ${LEVELS_PER_WORLD * 3}` : `${missing} more in ${THEMES[WORLDS[at - 1]].label}`}</p></header>`
        + (open ? `<p class="hats" role="img" aria-label="${journey.hat(world)} of 3 hats earned" title="A hat for every ${HAT_EVERY} stars">${HATS.map((hat, i) => (i < journey.hat(world) ? `<b>${hat}</b>` : hat)).join('')}</p>` : '')
        + `<div class="stops">${boards}</div></section>`;
    }).join('');
    dialog.querySelector('[data-map-total]').textContent = `${total} / ${WORLDS.length * LEVELS_PER_WORLD * 3}`;
  }

  list.addEventListener('click', (event) => {
    if (event.target.closest('.surprise')) { dialog.close(); onSurprise(); return; }
    const stop = event.target.closest('.stop');
    if (!stop || stop.disabled) return;
    dialog.close();
    onPick(stop.dataset.world, Number(stop.dataset.index));
  });
  // A tap beside the cards closes the map.
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });

  return {
    open(current) {
      draw(current);
      dialog.showModal();
      const here = list.querySelector('[aria-current]') || list.querySelector('.stop.open');
      here?.scrollIntoView({ block: 'nearest' });
      here?.focus({ preventScroll: true });
    },
  };
}
