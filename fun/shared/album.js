/* The sticker album, shared by the puzzles. Most stickers are read off
   what the puzzles already keep; only what leaves no other trace is noted
   when it happens. A sticker once earned stays. */
import { WORLDS, LEVELS_PER_WORLD, createJourney } from './journey.js';
import { THEMES } from './themes.js';

const KEY = 'puzzle-stickers';
export const GAMES = ['zipper', 'patcher', 'nester', 'slider'];
const NAMES = {
  jungle: ['Butterfly', 'Mushroom', 'Palm tree', 'Frog'],
  ocean: ['Fish', 'Coral', 'Treasure chest', 'Octopus'],
  arctic: ['Penguin chick', 'Snowman', 'Igloo', 'Penguin'],
  industrial: ['Present', 'Cogwheel', 'Barrels', 'Robot'],
  volcano: ['Firebird', 'Ember', 'Little volcano', 'Dragon'],
  moon: ['Flying saucer', 'Crystal', 'Rocket', 'Alien'],
  candy: ['Gummy bear', 'Lollipop', 'Gingerbread house', 'Unicorn'],
  spooky: ['Ghost', 'Pumpkin', 'Haunted house', 'Black cat'],
};
/* In the order of the pictures in stickers.webp, six to a row. */
export const STICKERS = [
  ...WORLDS.flatMap((world) => {
    const [creature, first, second, buddy] = NAMES[world];
    return [
      { id: `${world}-creature`, world, name: creature, how: 'Tap one as it passes by' },
      { id: `${world}-3`, world, name: first, how: 'Solve 3 boards here', test: (all) => all.some(({ journey }) => journey.solved(world) >= 3) },
      { id: `${world}-9`, world, name: second, how: 'Solve all 9 boards here', test: (all) => all.some(({ journey }) => journey.solved(world) === LEVELS_PER_WORLD) },
      { id: `${world}-27`, world, name: buddy, how: 'Earn all 27 stars here', test: (all) => all.some(({ journey }) => journey.worldStars(world) === LEVELS_PER_WORLD * 3) },
    ];
  }),
  { id: 'daily', name: 'Flower', how: 'Solve a daily puzzle', test: (all) => all.some(({ run }) => run >= 1) },
  { id: 'all-three', name: 'Party hat', how: 'Solve a board in three puzzles', test: (all) => all.filter(({ journey }) => WORLDS.some((world) => journey.solved(world))).length >= 3 },
  { id: 'streak', name: 'Top hat', how: 'Solve the daily puzzle 3 days in a row', test: (all) => all.some(({ run }) => run >= 3) },
  { id: 'hard', name: 'Crown', how: 'Solve a three-star free board without a hint', test: (all) => all.some(({ hard }) => hard) },
  { id: 'rush-5', name: 'Ringed planet', how: 'Solve 5 boards in one rush', test: (all) => all.some(({ rush }) => rush >= 5) },
  { id: 'rush-10', name: 'Moon base', how: 'Solve 10 boards in one rush', test: (all) => all.some(({ rush }) => rush >= 10) },
  { id: 'built', name: 'Racing cart', how: 'Build a board and solve it', test: (all) => all.some(({ built }) => built) },
  { id: 'daily-four', name: 'Trophy', how: 'Solve all four daily puzzles on one day', test: (all) => all.every(({ day }) => day && day === all[0].day) },
  { id: 'golden', name: 'Medal', how: 'Solve a golden board', test: (all) => all.some(({ journey }) => journey.golden) },
  { id: 'golden-8', name: 'Golden frog', how: 'Solve all eight golden boards of a puzzle', test: (all) => all.some(({ journey }) => journey.golden === WORLDS.length) },
];
/* Where a sticker's picture is on the sheet. */
export const picture = (sticker) => { const at = STICKERS.indexOf(sticker); return `--x: ${at % 6}; --y: ${Math.floor(at / 6)}`; };

export function createAlbum({ dialog, storage = globalThis.localStorage }) {
  const read = (key) => { try { return storage.getItem(key); } catch { return null; } };
  const parsed = (key) => { try { return JSON.parse(read(key)); } catch { return null; } };
  const earned = new Set(parsed(KEY) || []);

  const album = {
    get count() { return earned.size; },
    has: (id) => earned.has(id),
    /* Look for stickers earned since the last time, `met` among them, and return them. */
    collect(met) {
      const all = GAMES.map((game) => ({
        journey: createJourney(game, storage), run: parsed(`${game}-daily`)?.run || 0, day: parsed(`${game}-daily`)?.day,
        hard: Boolean(read(`${game}-best-hard`)), rush: Number(read(`${game}-rush-best`)) || 0, built: Boolean(read(`${game}-built`)),
      }));
      const fresh = STICKERS.filter((sticker) => !earned.has(sticker.id) && (sticker.id === met || sticker.test?.(all)));
      for (const { id } of fresh) earned.add(id);
      if (fresh.length) try { storage.setItem(KEY, JSON.stringify([...earned])); } catch { /* private mode */ }
      return fresh;
    },
    open() {
      const page = (world, label, accent) => `<section style="--accent: ${accent}"><h3>${label}</h3><ul>${
        STICKERS.filter((sticker) => sticker.world === world).map((sticker) => {
          const { id, name, how } = sticker, got = earned.has(id);
          return `<li class="${got ? 'got' : ''}"><i class="sticker" style="${picture(sticker)}"></i><b>${got ? name : '?'}</b><span>${how}</span></li>`;
        }).join('')}</ul></section>`;
      dialog.querySelector('[data-pages]').innerHTML = WORLDS.map((world) => page(world, THEMES[world].label, THEMES[world].accent)).join('') + page(undefined, 'Special', '#ffd54a');
      dialog.querySelector('[data-sticker-count]').textContent = `${earned.size} / ${STICKERS.length}`;
      dialog.showModal();
    },
  };
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
  return album;
}
