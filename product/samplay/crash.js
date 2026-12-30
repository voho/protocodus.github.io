// iOS ends a page that uses too much memory without any event, and usually reloads it. A mark kept only while
// Samplay is working and visible tells the next page load that this happened, and at which stage.
const KEY = 'samplay-working';
const LIGHT = 'samplay-light';
let stage = null;

function store(key, value) {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch { /* Without storage a crash only goes unnoticed. */ }
}
function read(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

/** Names the work in progress, or null when there is none. */
export function working(name) {
  if (name === stage) return;
  stage = name;
  store(KEY, document.hidden ? null : stage);
}
// Leaving the page or having it dropped in the background is not a crash.
document.addEventListener('visibilitychange', () => store(KEY, document.hidden ? null : stage));
addEventListener('pagehide', () => store(KEY, null));
addEventListener('pageshow', () => { if (stage) store(KEY, stage); });

/** The stage the previous page crashed at, or null. Call once, before `working`. */
export async function lastCrash() {
  const crashed = read(KEY);
  // The mark is shared by all tabs, and another open Samplay may be the one working.
  const others = (await navigator.locks?.query().catch(() => null))?.held.some(({ name }) => name === KEY);
  navigator.locks?.request(KEY, { mode: 'shared' }, () => new Promise(() => {})).catch(() => {});
  if (!crashed || others) return null;
  store(KEY, null);
  return crashed;
}

/** Light mode stays on for the device once it was needed. */
export const isLight = () => Boolean(read(LIGHT));
export const keepLight = () => store(LIGHT, '1');
