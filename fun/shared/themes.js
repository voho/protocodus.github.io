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
    palette: ['#bfe9ff', '#ffffff', '#c9b8ff', '#9ed0ff', '#ffd6e0', '#a8efe3', '#e2e6ff', '#ffefb8', '#8ec8ff', '#eadcff', '#b3f3ff', '#d4f7c7'],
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
    palette: ['#d9dde3', '#aab4c3', '#f0e6c8', '#c9c2ff', '#bfe3ff', '#e8d5ff', '#fff5d6', '#9fb3ff', '#cfd8dc', '#ffe9a8', '#b8c4d8', '#e0f7fa'],
    // A still starfield far below the table, twinkling.
    ambient: [{ count: 240, colours: ['#ffffff', '#cfd8ff', '#fff0c8'], size: 0.1, extent: 16, floor: -10, ceiling: -5, rise: 0, sway: 0.015, twinkle: 1.2 }],
  },
};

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
export function createThemeSwitch({ fallback, onChange, onPick }) {
  const names = Object.keys(THEMES);
  const read = () => { try { return localStorage.getItem(STORAGE_KEY); } catch { return null; } };
  const store = (value) => { try { localStorage.setItem(STORAGE_KEY, value); } catch { /* private mode */ } };
  // An adventure board is named after its world and is dressed in it at once.
  const linked = /^#([a-z]+)-[1-9]$/.exec(location.hash)?.[1];
  let name = [linked, read()].find((key) => names.includes(key)) || fallback;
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
  function apply(key) {
    if (!THEMES[key] || key === name) return;
    name = key;
    store(key);
    dress(THEMES[key]);
    onChange?.(THEMES[key]);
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
    get current() { return THEMES[name]; },
    get name() { return name; },
    /* Stay in one world, for an adventure board; null lets them drift again. */
    pin(key) { pinned = Boolean(key); if (key) apply(key); else changedAt = performance.now(); },
  };
}
