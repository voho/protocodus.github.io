// @ts-check
// iOS ends a page that uses too much memory without any event, and usually reloads it. A mark kept only while
// a tool is working and visible tells its next page load that this happened, and at which stage.
export function detectEnvironment(nav = safeNavigator()) {
  let ua = '';
  let platform = '';
  let maxTouchPoints = 0;
  try { ua = String(nav?.userAgent || ''); } catch { ua = ''; }
  try { platform = String(nav?.platform || ''); } catch { platform = ''; }
  try { maxTouchPoints = Number(nav?.maxTouchPoints) || 0; } catch { maxTouchPoints = 0; }
  // iPadOS 13+ reports a Macintosh UA with maxTouchPoints > 1.
  const ios = /iPhone|iPad|iPod/.test(ua) || ((/Mac/.test(platform) || /Macintosh/.test(ua)) && maxTouchPoints > 1);
  // Facebook, Messenger, Instagram, TikTok and Snapchat open links in an in-app browser.
  const inApp = /FBAN|FBAV|FB_IAB|Instagram|TikTok|BytedanceWebview|Snapchat/.test(ua);
  return { ios, inApp, browser: ios ? 'Safari' : 'Chrome' };
}

function safeNavigator() {
  try { return globalThis.navigator; } catch { return undefined; }
}

const env = detectEnvironment();
export const IOS = env.ios;
export const IN_APP = env.inApp;
export const BROWSER = env.browser;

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
  let lockRequested = false;
  let disposed = false;
  let releaseLock = null;
  const doc = globalThis.document;
  // Leaving the page or having it dropped in the background is not a crash.
  // Only touch the shared mark when this tab actually owns the stored stage so
  // an idle or overwritten tab cannot clear another tab's crash mark.
  const clearOwn = () => { if (stage && read(KEY) === stage) store(KEY, null); };
  const onVisibility = () => {
    if (disposed || !stage) return;
    if (doc?.hidden) clearOwn();
    else store(KEY, stage);
  };
  const onPageHide = () => { if (!disposed) clearOwn(); };
  const onPageShow = () => { if (!disposed && stage && !doc?.hidden) store(KEY, stage); };
  doc?.addEventListener?.('visibilitychange', onVisibility);
  globalThis.addEventListener?.('pagehide', onPageHide);
  globalThis.addEventListener?.('pageshow', onPageShow);

  return {
    /** Names the work in progress, or null when there is none. */
    working(name) {
      if (disposed || name === stage) return;
      const prev = stage;
      stage = name;
      if (!stage || doc?.hidden) {
        if (prev && read(KEY) === prev) store(KEY, null);
      } else {
        store(KEY, stage);
      }
    },
    /** The stage the previous page crashed at, or null. Call once, before `working`. */
    async lastCrash() {
      const crashed = read(KEY);
      // The mark is shared by all tabs, and the same tool in another tab may be the one working.
      let locks;
      try { locks = globalThis.navigator?.locks; } catch { locks = undefined; }
      const shouldRequestLock = !lockRequested && !disposed && typeof locks?.request === 'function';
      if (shouldRequestLock) lockRequested = true;
      let snapshot = null;
      if (typeof locks?.query === 'function') {
        try {
          snapshot = await Promise.resolve(locks.query());
        } catch {
          snapshot = null;
        }
      }
      const others = Boolean(snapshot?.held?.some(({ name }) => name === KEY));
      if (shouldRequestLock && !disposed) {
        try {
          Promise.resolve(locks.request(KEY, { mode: 'shared' }, () => (
            disposed ? Promise.resolve() : new Promise(resolve => { releaseLock = resolve; })
          ))).catch(() => {});
        } catch { /* Restricted WebView or sandboxed iframe without Web Locks. */ }
      }
      if (disposed || !crashed || others || stage !== null) return null;
      // Only clear if the mark still matches what we observed (avoid wiping a newer tab's stage).
      if (read(KEY) === crashed) store(KEY, null);
      return crashed;
    },
    /** Light mode stays on for the device once it was needed. */
    isLight: () => Boolean(read(LIGHT)),
    keepLight: () => store(LIGHT, '1'),
    dispose() {
      disposed = true;
      if (stage) {
        clearOwn();
        stage = null;
      }
      releaseLock?.();
      releaseLock = null;
      doc?.removeEventListener?.('visibilitychange', onVisibility);
      globalThis.removeEventListener?.('pagehide', onPageHide);
      globalThis.removeEventListener?.('pageshow', onPageShow);
    },
  };
}
