/* Worlds for the puzzle tables, shared by Zipper and Patcher: each one a
   palette, a sky, a light and a weather. The pick is kept in the browser
   and both puzzles follow it.

   `world` names the scenery (scenery.js) and `plinth` colours the tray the
   board sits in. `tileA` and `tileB` shade the board from one corner to the other; `clue`
   is the ink of a clue on an empty tile, dark ink goes on placed patches.
   `dusk` is the page behind the canvas and the browser's bars.
   `ambient` is the weather: clouds of drifting dots (`rise` per second,
   `sway` sideways, `twinkle` as a blink rate) or showers of sparks now
   and then. */
export const THEMES = {
  jungle: {
    world: 'jungle', label: 'Jungle',
    accent: '#c9f04d', secondary: '#ffb347', clue: '#ffffff',
    dusk: '#030704',
    light: { key: '#fff3cf', sky: '#a8d8a0', ground: '#06100a' },
    plinth: '#a9682f', tileA: '#2a7840', tileB: '#1c7362', wall: '#ffcf4a',
    palette: ['#8fe36b', '#ffd23f', '#ff8c42', '#5fd3bf', '#f06292', '#c6e85d', '#ffb6a3', '#7fc8ff', '#ffa726', '#b39ddb', '#aaf0d1', '#ffe082'],
    // Fireflies: slow, wandering, blinking.
    ambient: [{ count: 60, colours: ['#e4ff7a', '#fff3a0', '#b6ff5c'], size: 0.22, floor: 0.3, ceiling: 3.5, rise: 0.04, sway: 0.35, twinkle: 2.4 }],
  },
  ocean: {
    world: 'ocean', label: 'Ocean',
    accent: '#5fd8ff', secondary: '#ff8a80', clue: '#ffffff',
    dusk: '#02070c',
    light: { key: '#eaf6ff', sky: '#9fc3d8', ground: '#0a0d12' },
    plinth: '#f0a878', tileA: '#1070a0', tileB: '#3b57bd', wall: '#ffd166',
    palette: ['#5fd8ff', '#ff8a80', '#ffe08a', '#7ee8c7', '#9fb8ff', '#ffb870', '#6be0e0', '#f7a1d6', '#b5f0a0', '#8fd3ff', '#ffd59e', '#c9a8ff'],
    // Bubbles rising towards the surface.
    ambient: [{ count: 80, colours: ['#bfefff', '#ffffff'], size: 0.16, floor: -3, ceiling: 4, rise: 0.35, sway: 0.3, twinkle: 0.4 }],
  },
  arctic: {
    world: 'arctic', label: 'Arctic',
    accent: '#bfe9ff', secondary: '#c9b8ff', clue: '#ffffff',
    dusk: '#05080f',
    light: { key: '#f4fbff', sky: '#dfeeff', ground: '#0c1220' },
    plinth: '#b9def5', tileA: '#2c6ca6', tileB: '#5560b5', wall: '#ffffff',
    palette: ['#8fdcff', '#ffffff', '#c9aeff', '#ff9fbe', '#8ff0d4', '#ffe08a', '#8bb8ff', '#ffb796', '#d2f294', '#f3b0ff', '#a5f0ff', '#ffd3e2'],
    // Snow, falling slowly and swaying.
    ambient: [{ count: 180, colours: ['#ffffff', '#dff3ff'], size: 0.14, extent: 9, floor: -4, ceiling: 5, rise: -0.3, sway: 0.45, twinkle: 0.6 }],
  },
  industrial: {
    world: 'industrial', label: 'Industrial',
    accent: '#ffb000', secondary: '#8fb3c9', clue: '#ffffff',
    dusk: '#07080a',
    light: { key: '#ffe6c8', sky: '#aab4bf', ground: '#0b0c0e' },
    plinth: '#f2a51f', tileA: '#4d5f85', tileB: '#5f5590', wall: '#ff9d3c',
    palette: ['#ffb000', '#8fb3c9', '#e07a5f', '#c0c4c8', '#ffd166', '#7fb6a4', '#ff7a1a', '#a5a8ff', '#d9a066', '#9fd3e8', '#ffe8a3', '#b87333'],
    // Showers of sparks from round the table, and grey motes in the air.
    ambient: [
      { kind: 'sparks', colours: ['#ffd27a', '#ff9d3c', '#ffffff'], every: [0.7, 2] },
      { count: 50, colours: ['#aab4bf'], size: 0.12, floor: 0, ceiling: 4, rise: 0.06, sway: 0.12, twinkle: 0.3 },
    ],
  },
  volcano: {
    world: 'volcano', label: 'Volcano',
    accent: '#ff6b35', secondary: '#ffd166', clue: '#ffffff',
    dusk: '#060202',
    light: { key: '#ffd3b0', sky: '#ff9a6a', ground: '#1a0604' },
    plinth: '#4b2333', tileA: '#a53a2c', tileB: '#8b3a60', wall: '#ff3d1f',
    palette: ['#ff6b35', '#ffd166', '#ff8c6b', '#b0bec5', '#f25c54', '#ffe29a', '#ff9f1c', '#9aa5ff', '#ff7f50', '#ffcc80', '#e8a090', '#ffd9a0'],
    // Embers rising, flickering.
    ambient: [{ count: 110, colours: ['#ff7a2a', '#ffb347', '#ff3d1f'], size: 0.18, floor: -1, ceiling: 5, rise: 0.35, sway: 0.3, twinkle: 3 }],
  },
  moon: {
    world: 'moon', label: 'Moon',
    accent: '#dfe6ff', secondary: '#ffe9a8', clue: '#ffffff',
    dusk: '#020308',
    light: { key: '#e6ecff', sky: '#aab4d8', ground: '#06070c' },
    plinth: '#cfcaf5', tileA: '#4b4794', tileB: '#6b4699', wall: '#e8f0ff',
    palette: ['#ffb3e6', '#9fe8ff', '#ffe680', '#b9a5ff', '#96f2c4', '#ffb99a', '#e4e9ff', '#ff9ab0', '#a8c4ff', '#d9f58c', '#e6b0ff', '#fff3c4'],
    // A still starfield far below the table, twinkling.
    ambient: [{ count: 240, colours: ['#ffffff', '#cfd8ff', '#fff0c8'], size: 0.1, extent: 16, floor: -10, ceiling: -5, rise: 0, sway: 0.015, twinkle: 1.2 }],
  },
  candy: {
    world: 'candy', label: 'Candy',
    accent: '#ff9ed2', secondary: '#8fe8ff', clue: '#ffffff',
    dusk: '#0b040a',
    light: { key: '#fff1e2', sky: '#ffd0e6', ground: '#1a0a12' },
    plinth: '#8a4a30', tileA: '#a92f6c', tileB: '#7a3fa8', wall: '#fff3c4',
    palette: ['#ff8fc4', '#8fe8ff', '#ffe066', '#a5f0a0', '#c9a2ff', '#ffb08a', '#ffffff', '#ff7a8a', '#9fb8ff', '#ffd1e8', '#7fe0c4', '#ffc94d'],
    // Sugar, drifting down and glinting.
    ambient: [{ count: 120, colours: ['#ffffff', '#ffd6ee', '#fff3b8', '#c8f4ff'], size: 0.12, extent: 9, floor: -2, ceiling: 5, rise: -0.14, sway: 0.4, twinkle: 1.6 }],
  },
  spooky: {
    world: 'spooky', label: 'Spooky',
    accent: '#8dffb8', secondary: '#ff9a3c', clue: '#ffffff',
    dusk: '#040308',
    light: { key: '#dcd8ff', sky: '#8f86c8', ground: '#0a0812' },
    plinth: '#6a4a78', tileA: '#2b6468', tileB: '#4c3f86', wall: '#ffb04a',
    palette: ['#ffa64d', '#8dffb8', '#c9a2ff', '#ffe08a', '#7fd6e8', '#ff8fa8', '#e8e4ff', '#a8e07a', '#ff7f50', '#9fa8ff', '#f3c4ff', '#d8c08a'],
    // Little lights of nobody in particular.
    ambient: [{ count: 70, colours: ['#9dffc4', '#ffc27a', '#c9b0ff'], size: 0.2, floor: 0.2, ceiling: 3.5, rise: 0.06, sway: 0.4, twinkle: 1.8 }],
  },
};

/* What falls: `velocity` and `length` in table units, `flight` how many
   seconds a streak lasts and `every` how many until it comes again. */
const RAIN = { kind: 'rain', count: 340, colours: ['#cfe8ff', '#ffffff'], velocity: [-1.6, -11, 0.8], length: 0.9, width: 0.05, top: 5, flight: 0.48, every: 0.6, opacity: 0.8, rings: 90 };
const STARS = { kind: 'stars', count: 5, colours: ['#ffffff', '#bfe0ff', '#ffe9b8'], velocity: [-7, -0.6, 4.5], length: 2.6, width: 0.12, top: 2.4, flight: 1.1, every: 9, opacity: 1 };
const FALLS = {
  jungle: { 1: RAIN },
  arctic: { 2: STARS },
  industrial: { 1: RAIN },
  volcano: { 2: { ...STARS, colours: ['#ffb347', '#ff7a3c', '#fff0c0'], every: 6 } },
  moon: { 1: STARS, 2: { ...STARS, count: 9 } },
  candy: { 2: { ...STARS, colours: ['#ff9ed2', '#8fe8ff', '#ffe066'] } },
  spooky: { 1: RAIN },
};
/* What falls from the sky of a world at an hour, if anything (weather.js). */
export const fallAt = (world, hour) => FALLS[world]?.[hour];

/* Local calendar dates make the daily board change at the player's midnight. */
export function dailySeed(date = new Date()) {
  return `day${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`;
}

const STORAGE_KEY = 'puzzle-theme';

/* The worlds drift: every couple of minutes the table eases into the next
   one, so nobody has to find a switch. The change waits for a pause in
   play (a world change rebuilds the board and would cut a drag short) and
   hides behind a slow fade of the table. T still skips to the next world.
   `onChange` runs on each change, with the theme; the first theme is
   read, not announced. `onPick` follows when the player asked for it. */
const DRIFT_MS = 120000;
const QUIET_MS = 5000;
const FADE_MS = 1600;
/* The boards of a world go from the morning through the evening into the night; the
   golden board has an hour of its own. */
export const hourOf = (index) => Math.floor(index / 3);
export function createThemeSwitch({ fallback, onChange, onPick }) {
  const names = Object.keys(THEMES);
  // Kept as the world and the hour, `jungle 2`.
  const read = () => { try { return localStorage.getItem(STORAGE_KEY)?.split(' ') || []; } catch { return []; } };
  const store = (value) => { try { localStorage.setItem(STORAGE_KEY, value); } catch { /* private mode */ } };
  // An adventure board is named after its world and is dressed in it at once.
  const linked = /^#([a-z]+)-([1-9]|10)$/.exec(location.hash), last = read();
  let [name, hour] = [linked && [linked[1], hourOf(linked[2] - 1)], [last[0], Number(last[1]) || 0]].find((pick) => names.includes(pick?.[0])) || [fallback, 0];
  let current = { ...THEMES[name], hour };
  let pinned = false;
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  function dress(theme) {
    document.documentElement.style.setProperty('--accent', theme.accent);
    document.documentElement.style.setProperty('--secondary', theme.secondary);
    document.body.style.background = theme.dusk;
    document.body.dataset.world = name;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme.dusk);
    const chip = document.querySelector('[data-world-name]');
    if (chip) chip.textContent = theme.label;
  }
  function apply(key, at = 0) {
    if (!THEMES[key] || (key === name && at === hour)) return;
    name = key;
    hour = at;
    current = { ...THEMES[key], hour };
    store(`${key} ${hour}`);
    dress(current);
    onChange?.(current);
  }
  const next = () => names[(names.indexOf(name) + 1) % names.length];

  let changedAt = performance.now(), inputAt = 0, pressed = 0, fading = false;
  const touched = () => { inputAt = performance.now(); };
  document.addEventListener('pointerdown', () => { pressed++; touched(); }, true);
  for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, () => { pressed = Math.max(0, pressed - 1); touched(); }, true);
  document.addEventListener('keydown', touched, true);
  function drift() {
    fading = true;
    document.body.classList.add('world-fading');
    setTimeout(() => {
      // A finger that landed during the fade keeps its board; try again later.
      if (!pressed && !pinned) apply(next());
      changedAt = performance.now();
      document.body.classList.remove('world-fading');
      fading = false;
    }, FADE_MS);
  }
  // Reduced motion keeps the world the player starts in.
  if (!reduced) setInterval(() => {
    const now = performance.now();
    if (pinned || fading || document.hidden || pressed || document.querySelector('dialog[open]')) return;
    if (now - changedAt >= DRIFT_MS && now - inputAt >= QUIET_MS) drift();
  }, 1000);

  document.addEventListener('keydown', (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (document.querySelector('dialog[open]')) return;
    const tag = event.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || event.target?.isContentEditable) return;
    if (event.key.toLowerCase() !== 't') return;
    apply(next());
    changedAt = performance.now();
    onPick?.(THEMES[name]);
    event.preventDefault();
  });
  dress(THEMES[name]);

  return {
    get current() { return current; },
    get name() { return name; },
    /* Stay in one world, for an adventure board and its hour; without a
       world they drift again. */
    pin(key, level) { pinned = Boolean(key); if (key) apply(key, level ? hourOf(level.index) : 0); else changedAt = performance.now(); },
  };
}
