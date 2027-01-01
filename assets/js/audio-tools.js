// Shared controls for Stemmer and Samplay. Icon names are fixed by the UI.
export function addIcon(button, name) {
  button.insertAdjacentHTML('afterbegin', `<svg class="tool-icon" aria-hidden="true"><use href="/assets/images/audio-tools.svg#${name}"/></svg>`);
}

// The scale illustrates the duration in the summary, including fractional bars.
export function durationScale(max, unit) {
  const scale = document.getElementById('duration-scale');
  if (!scale) return () => {};
  if (!Number.isFinite(max) || max <= 0 || max > 1000) {
    scale.hidden = true;
    return () => {};
  }
  const frag = document.createDocumentFragment();
  for (let i = 0; i <= max; i++) {
    const tick = document.createElement('span');
    tick.dataset.label = i === max ? `${i} ${unit}` : i;
    frag.append(tick);
  }
  scale.replaceChildren(frag);
  let lastHidden;
  let lastExtent;
  return value => {
    const valid = value != null && Number.isFinite(value);
    const hidden = !valid;
    if (lastHidden !== hidden) {
      lastHidden = hidden;
      scale.hidden = hidden;
    }
    if (valid) {
      const extent = `${Math.max(0, Math.min(100, (100 * value) / max))}%`;
      if (lastExtent !== extent) {
        lastExtent = extent;
        scale.style.setProperty('--extent', extent);
      }
    }
  };
}

export function showModel(name, title, note, percent) {
  const panel = document.getElementById('model');
  if (!panel) return;
  const status = document.getElementById('model-title');
  const noteEl = document.getElementById('model-note');
  const percentEl = document.getElementById('model-percent');
  const bar = document.getElementById('model-bar');
  const loadEl = document.getElementById('model-load');
  const actionEl = document.getElementById('model-action');
  const pct = Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : 0;
  const whole = Math.floor(pct);
  const wholeStr = String(whole);
  const busy = String(name === 'downloading' || name === 'preparing');
  if (panel.dataset.state !== name) panel.dataset.state = name;
  if (panel.getAttribute('aria-busy') !== busy) panel.setAttribute('aria-busy', busy);
  const titleText = title ?? '';
  if (status && status.textContent !== titleText) status.textContent = titleText;
  const noteText = note ?? '';
  if (noteEl && noteEl.textContent !== noteText) noteEl.textContent = noteText;
  const pctText = name === 'downloading' ? `${whole}%` : '';
  if (percentEl && percentEl.textContent !== pctText) percentEl.textContent = pctText;
  const widthStr = `${pct}%`;
  const fill = bar?.firstElementChild;
  if (fill && fill.style.width !== widthStr) fill.style.width = widthStr;
  if (bar && bar.getAttribute('aria-valuenow') !== wholeStr) bar.setAttribute('aria-valuenow', wholeStr);
  const valueText = name === 'downloading' ? `${whole}%` : titleText;
  if (bar) {
    if (valueText) {
      if (bar.getAttribute('aria-valuetext') !== valueText) bar.setAttribute('aria-valuetext', valueText);
    } else if (bar.getAttribute('aria-valuetext') != null) {
      bar.removeAttribute?.('aria-valuetext');
    }
  }
  const hideLoad = name !== 'waiting' && name !== 'failed';
  if (loadEl && loadEl.hidden !== hideLoad) loadEl.hidden = hideLoad;
  const actionText = name === 'failed' ? 'Try again' : 'Load model';
  if (actionEl && actionEl.textContent !== actionText) actionEl.textContent = actionText;
}

// Shared WebAudio unlock & iOS Safari interruption recovery helpers.
export function createAudioContext(options) {
  const Ctor = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!Ctor) return null;
  return options ? new Ctor(options) : new Ctor();
}

function setPlaybackAudioSession() {
  try {
    if (globalThis.navigator?.audioSession && navigator.audioSession.type !== 'playback') {
      navigator.audioSession.type = 'playback';
    }
  } catch { /* Non-standard API; ignore if read-only or blocked. */ }
}

export function resumeAudioContext(ctx, { timeoutMs = 0 } = {}) {
  setPlaybackAudioSession();
  if (!ctx || ctx.state === 'closed') return Promise.resolve(false);
  if (ctx.state === 'running') return Promise.resolve(true);

  let base;
  try {
    // Always issue a fresh ctx.resume(): a non-gesture call (e.g. visibilitychange)
    // can stay pending forever on iOS Safari/Chrome and must never block a later
    // user-gesture tap from calling resume() again.
    base = Promise.resolve(ctx.resume()).then(() => ctx.state === 'running', () => false);
  } catch {
    return Promise.resolve(false);
  }

  if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
    let timer;
    const timeout = new Promise(resolve => {
      timer = setTimeout(() => resolve(ctx.state === 'running'), timeoutMs);
    });
    return Promise.race([base, timeout]).finally(() => clearTimeout(timer));
  }
  return base;
}

// Kick iOS Safari WebKit audio hardware inside a user gesture without allocating real audio.
export function unlockAudioContext(ctx, options) {
  setPlaybackAudioSession();
  if (!ctx || ctx.state === 'closed') return Promise.resolve(false);
  try {
    if (ctx.state !== 'running' && typeof ctx.createBuffer === 'function' && typeof ctx.createBufferSource === 'function' && ctx.destination) {
      const src = ctx.createBufferSource();
      src.buffer = ctx.createBuffer(1, 1, 22050);
      src.onended = () => {
        try { src.disconnect?.(); } catch { /* Ignore disconnect errors after stop. */ }
      };
      src.connect(ctx.destination);
      src.start(0);
    }
  } catch { /* Ignore hardware-unlock errors on restricted contexts. */ }
  return resumeAudioContext(ctx, options);
}

export function disposeAudioNode(node, { stop = false } = {}) {
  if (!node) return;
  try { if ('onended' in node) node.onended = null; } catch { /* ignore */ }
  if (stop && typeof node.stop === 'function') {
    try { node.stop(0); } catch { /* already stopped or unstarted */ }
  }
  try { node.disconnect?.(); } catch { /* already disconnected */ }
  try { if ('buffer' in node) node.buffer = null; } catch { /* ignore immutable buffer */ }
}

export function bindAudioRecovery(ctx, { onStateChange, onInterrupted, shouldResume } = {}) {
  if (!ctx || ctx.state === 'closed') return () => {};
  let disposed = false;
  const canResume = shouldResume || (() => ctx.state === 'interrupted');
  const tryResume = () => {
    if (!disposed && ctx.state !== 'closed' && canResume(ctx.state)) resumeAudioContext(ctx);
  };
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    ctx.removeEventListener?.('statechange', handleState);
    globalThis.document?.removeEventListener?.('visibilitychange', handleVisible);
    globalThis.removeEventListener?.('pageshow', handlePageShow);
  };
  const handleState = () => {
    if (disposed) return;
    const { state } = ctx;
    onStateChange?.(state);
    if (disposed) return;
    if (state === 'interrupted') onInterrupted?.(state);
    else if (state === 'closed') dispose();
  };
  const handleVisible = () => {
    if (globalThis.document?.visibilityState === 'visible') tryResume();
  };
  const handlePageShow = () => {
    if (globalThis.document?.visibilityState !== 'hidden') tryResume();
  };
  ctx.addEventListener?.('statechange', handleState);
  globalThis.document?.addEventListener?.('visibilitychange', handleVisible);
  globalThis.addEventListener?.('pageshow', handlePageShow);
  return dispose;
}

export function track(event, params) {
  try { globalThis.window?.protocodusAnalytics?.track(event, params); }
  catch { /* A blocked tag must never interrupt audio or downloads. */ }
}

// Both editors opt out of generic link tracking inside main. Only authored
// control IDs are safe to count here, never labels, file names or input values.
export function countToolControls(tool) {
  const main = document.getElementById('main');
  if (!main) return () => {};
  function count(event, selector, action) {
    const target = event.target?.closest ? event.target : event.target?.parentElement;
    const control = target?.closest?.(selector);
    if (!control || control.disabled || control.getAttribute?.('aria-disabled') === 'true') return;
    const name = control.id || control.dataset?.cta;
    if (name) track('ui_action', { cta_id: `${tool}_${name.replaceAll('-', '_')}`, cta_location: 'tool', action });
  }
  const onClick = event => count(event, 'button, [role="slider"]', 'click');
  const onChange = event => count(event, 'select, input[type="number"]', 'change');
  main.addEventListener('click', onClick, true);
  main.addEventListener('change', onChange, true);
  return () => {
    main.removeEventListener('click', onClick, true);
    main.removeEventListener('change', onChange, true);
  };
}

/**
 * Formats seconds as a clock label (`m:ss`, `h:mm:ss`, or `m:ss.d`).
 * Handles NaN, Infinity, negative values, and decimal carry (e.g. 59.96 -> `1:00.0`).
 */
export function formatClock(seconds, { decimals = 0, showHours = false } = {}) {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const d = Number.isInteger(decimals) && decimals > 0 ? Math.min(3, decimals) : 0;
  const factor = 10 ** d;
  const scaled = d > 0 ? Math.round(safe * factor) : Math.floor(safe);
  if (!Number.isFinite(scaled) || scaled > Number.MAX_SAFE_INTEGER) return '0:00';
  const whole = Math.floor(scaled / factor);
  const frac = d > 0 ? `.${String(scaled % factor).padStart(d, '0')}` : '';
  const ss = String(whole % 60).padStart(2, '0');
  if (showHours && whole >= 3600) {
    const h = Math.floor(whole / 3600);
    const mm = String(Math.floor((whole % 3600) / 60)).padStart(2, '0');
    return `${h}:${mm}:${ss}${frac}`;
  }
  const mm = Math.floor(whole / 60);
  return `${mm}:${ss}${frac}`;
}

/**
 * Binds open/close/backdrop/focus-restoration behavior for a modal shortcuts `<dialog>`,
 * with a clean attribute fallback when `showModal()`/`close()` are unavailable.
 */
export function bindShortcutsDialog(dialog, { trigger = null, closeButton = null } = {}) {
  if (!dialog) {
    return { open() {}, close() {}, isOpen: () => false, dispose() {} };
  }
  let disposed = false;
  let returnFocus = null;
  const isOpen = () => !disposed && Boolean(dialog.open || dialog.hasAttribute?.('open'));
  const canFocus = (el) => Boolean(el && el.isConnected && !el.disabled && !el.hidden && typeof el.focus === 'function');
  const restoreFocus = () => {
    const target = returnFocus;
    returnFocus = null;
    if (canFocus(target)) target.focus();
    else if (canFocus(trigger)) trigger.focus();
  };
  const close = () => {
    if (disposed) return;
    if (typeof dialog.close === 'function') {
      if (dialog.open) dialog.close();
    } else if (dialog.hasAttribute?.('open')) {
      dialog.removeAttribute('open');
      restoreFocus();
    }
  };
  const open = (opener = trigger) => {
    if (disposed) return;
    if (isOpen()) {
      close();
      return;
    }
    const active = globalThis.document?.activeElement;
    returnFocus = opener?.isConnected ? opener : (active?.isConnected ? active : null);
    try {
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute?.('open', '');
    } catch {
      returnFocus = null;
    }
  };
  const onTrigger = () => open(trigger);
  const onCloseBtn = () => close();
  const onBackdrop = (event) => {
    if (disposed || event.target !== dialog) return;
    if (event.detail > 0 && typeof dialog.getBoundingClientRect === 'function') {
      const rect = dialog.getBoundingClientRect();
      if (
        Number.isFinite(event.clientX)
        && Number.isFinite(event.clientY)
        && event.clientX >= rect.left
        && event.clientX <= rect.right
        && event.clientY >= rect.top
        && event.clientY <= rect.bottom
      ) {
        return;
      }
    }
    close();
  };
  const onClose = () => { if (!disposed) restoreFocus(); };
  trigger?.addEventListener?.('click', onTrigger);
  closeButton?.addEventListener?.('click', onCloseBtn);
  dialog.addEventListener?.('click', onBackdrop);
  dialog.addEventListener?.('close', onClose);
  return {
    open,
    close,
    isOpen,
    dispose() {
      if (disposed) return;
      disposed = true;
      trigger?.removeEventListener?.('click', onTrigger);
      closeButton?.removeEventListener?.('click', onCloseBtn);
      dialog.removeEventListener?.('click', onBackdrop);
      dialog.removeEventListener?.('close', onClose);
      returnFocus = null;
    },
  };
}
