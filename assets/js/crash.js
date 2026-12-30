// iOS ends a page that uses too much memory without any event, and usually reloads it. A mark kept only while
// a tool is working and visible tells its next page load that this happened, and at which stage.
export const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
// Facebook, Messenger and Instagram open links in a browser of their own.
export const IN_APP = /FBAN|FBAV|Instagram/.test(navigator.userAgent);
export const BROWSER = IOS ? 'Safari' : 'Chrome';

function store(key, value) {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch { /* Without storage a crash only goes unnoticed. */ }
}
function read(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

/** Watches for crashes of one tool, such as 'samplay'. */
export function crashWatch(tool) {
  const KEY = `${tool}-working`;
  const LIGHT = `${tool}-light`;
  let stage = null;
  // Leaving the page or having it dropped in the background is not a crash.
  document.addEventListener('visibilitychange', () => store(KEY, document.hidden ? null : stage));
  addEventListener('pagehide', () => store(KEY, null));
  addEventListener('pageshow', () => { if (stage) store(KEY, stage); });

  return {
    /** Names the work in progress, or null when there is none. */
    working(name) {
      if (name === stage) return;
      stage = name;
      store(KEY, document.hidden ? null : stage);
    },
    /** The stage the previous page crashed at, or null. Call once, before `working`. */
    async lastCrash() {
      const crashed = read(KEY);
      // The mark is shared by all tabs, and the same tool in another tab may be the one working.
      const others = (await navigator.locks?.query().catch(() => null))?.held.some(({ name }) => name === KEY);
      navigator.locks?.request(KEY, { mode: 'shared' }, () => new Promise(() => {})).catch(() => {});
      if (!crashed || others) return null;
      store(KEY, null);
      return crashed;
    },
    /** Light mode stays on for the device once it was needed. */
    isLight: () => Boolean(read(LIGHT)),
    keepLight: () => store(LIGHT, '1'),
  };
}
