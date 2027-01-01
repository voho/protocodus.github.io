// @ts-check
// Shared controls for Podcare, Stemmer and Samplay. Icon names are fixed by the UI.
/**
 * @param {Element} button
 * @param {string} name
 */
export function addIcon(button, name) {
  button.insertAdjacentHTML('afterbegin', `<svg class="tool-icon" aria-hidden="true"><use href="/assets/images/audio-tools.svg#${name}"/></svg>`);
}

// The scale illustrates the duration in the summary, including fractional bars.
/**
 * @param {number} max
 * @param {string} unit
 * @returns {(value: number | null | undefined) => void}
 */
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
    tick.dataset.label = i === max ? `${i} ${unit}` : String(i);
    frag.append(tick);
  }
  scale.replaceChildren(frag);
  /** @type {boolean | undefined} */
  let lastHidden;
  /** @type {string | undefined} */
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

/**
 * @param {string} name
 * @param {string} [title]
 * @param {string} [note]
 * @param {number} [percent]
 */
export function showModel(name, title, note, percent) {
  const panel = document.getElementById('model');
  if (!panel) return;
  const status = document.getElementById('model-title');
  const noteEl = document.getElementById('model-note');
  const percentEl = document.getElementById('model-percent');
  const bar = document.getElementById('model-bar');
  const loadEl = document.getElementById('model-load');
  const actionEl = document.getElementById('model-action');
  const pct = Number.isFinite(percent) ? Math.max(0, Math.min(100, /** @type {number} */ (percent))) : 0;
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
  const fill = /** @type {HTMLElement | null | undefined} */ (bar?.firstElementChild);
  if (fill?.style && fill.style.width !== widthStr) fill.style.width = widthStr;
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
/**
 * @param {AudioContextOptions} [options]
 * @returns {AudioContext | null}
 */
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

/**
 * @param {AudioContext | null | undefined} ctx
 * @param {{ timeoutMs?: number }} [options]
 * @returns {Promise<boolean>}
 */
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
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    const timeout = new Promise(resolve => {
      timer = setTimeout(() => resolve(ctx.state === 'running'), timeoutMs);
    });
    return Promise.race([base, timeout]).finally(() => clearTimeout(timer));
  }
  return base;
}

// Kick iOS Safari WebKit audio hardware inside a user gesture without allocating real audio.
/**
 * @param {AudioContext | null | undefined} ctx
 * @param {{ timeoutMs?: number }} [options]
 * @returns {Promise<boolean>}
 */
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

/**
 * @param {any} node
 * @param {{ stop?: boolean }} [options]
 */
export function disposeAudioNode(node, { stop = false } = {}) {
  if (!node) return;
  try { if ('onended' in node) node.onended = null; } catch { /* ignore */ }
  if (stop && typeof node.stop === 'function') {
    try { node.stop(0); } catch { /* already stopped or unstarted */ }
  }
  try { node.disconnect?.(); } catch { /* already disconnected */ }
  try { if ('buffer' in node) node.buffer = null; } catch { /* ignore immutable buffer */ }
}

/**
 * @param {AudioContext | null | undefined} ctx
 * @param {{
 *   onStateChange?: (state: AudioContextState | 'interrupted') => void,
 *   onInterrupted?: (state: AudioContextState | 'interrupted') => void,
 *   shouldResume?: (state: AudioContextState | 'interrupted') => boolean,
 * }} [options]
 * @returns {() => void}
 */
export function bindAudioRecovery(ctx, { onStateChange, onInterrupted, shouldResume } = {}) {
  if (!ctx || ctx.state === 'closed') return () => {};
  let disposed = false;
  /** @returns {AudioContextState | 'interrupted'} */
  const currentState = () => /** @type {AudioContextState | 'interrupted'} */ (ctx.state);
  const canResume = shouldResume || (() => currentState() === 'interrupted');
  const tryResume = () => {
    const state = currentState();
    if (!disposed && state !== 'closed' && canResume(state)) resumeAudioContext(ctx);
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
    const state = currentState();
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

/**
 * @param {string} event
 * @param {Record<string, unknown>} [params]
 */
export function track(event, params) {
  try { globalThis.window?.protocodusAnalytics?.track(event, params); }
  catch { /* A blocked tag must never interrupt audio or downloads. */ }
}

// Both editors opt out of generic link tracking inside main. Only authored
// control IDs are safe to count here, never labels, file names or input values.
/**
 * @param {string} tool
 * @returns {() => void}
 */
export function countToolControls(tool) {
  const main = document.getElementById('main');
  if (!main) return () => {};
  /**
   * @param {Event} event
   * @param {string} selector
   * @param {string} action
   */
  function count(event, selector, action) {
    const rawTarget = /** @type {any} */ (event.target);
    const target = rawTarget?.closest ? rawTarget : rawTarget?.parentElement;
    const control = target?.closest?.(selector);
    if (!control || control.disabled || control.getAttribute?.('aria-disabled') === 'true') return;
    const name = control.id || control.dataset?.cta;
    if (name) track('ui_action', { cta_id: `${tool}_${name.replaceAll('-', '_')}`, cta_location: 'tool', action });
  }
  /** @param {Event} event */
  const onClick = event => count(event, 'button, [role="slider"]', 'click');
  /** @param {Event} event */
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
 * @param {number} seconds
 * @param {{ decimals?: number, showHours?: boolean }} [options]
 * @returns {string}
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
 * @param {any} dialog
 * @param {{ trigger?: any, closeButton?: any }} [options]
 */
export function bindShortcutsDialog(dialog, { trigger = null, closeButton = null } = {}) {
  if (!dialog) {
    return { open() {}, close() {}, isOpen: () => false, dispose() {} };
  }
  let disposed = false;
  /** @type {any} */
  let returnFocus = null;
  const isOpen = () => !disposed && Boolean(dialog.open || dialog.hasAttribute?.('open'));
  /** @param {any} el */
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
  /** @param {MouseEvent} event */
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

// Shared keyboard guards across Podcare, Stemmer, and Samplay.
const EDITABLE_SELECTOR = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
const EDITABLE_INTERACTIVE_SELECTOR = 'input, textarea, select, a, summary, [contenteditable]:not([contenteditable="false"])';

/**
 * Returns true while an IME composition is active (including legacy keyCode 229).
 * @param {{ isComposing?: boolean, keyCode?: number } | null | undefined} event
 * @returns {boolean}
 */
export function isComposingKey(event) {
  return Boolean(!event || event.isComposing || event.keyCode === 229);
}

/**
 * Returns true when browser/system shortcut modifiers are held.
 * @param {{ metaKey?: boolean, ctrlKey?: boolean, altKey?: boolean } | null | undefined} event
 * @param {{ allowAlt?: boolean }} [options]
 * @returns {boolean}
 */
export function hasShortcutModifier(event, { allowAlt = false } = {}) {
  return Boolean(event && (event.metaKey || event.ctrlKey || (!allowAlt && event.altKey)));
}

/**
 * Returns true when focus is inside an editable form control (or optionally a link/summary).
 * Handles text-node event targets via parentElement fallback.
 * @param {any} target
 * @param {{ includeInteractive?: boolean }} [options]
 * @returns {boolean}
 */
export function isEditableTarget(target, { includeInteractive = false } = {}) {
  const el = target?.closest ? target : target?.parentElement;
  const selector = includeInteractive ? EDITABLE_INTERACTIVE_SELECTOR : EDITABLE_SELECTOR;
  return Boolean(el?.closest?.(selector));
}

/**
 * Binds pointer scrubbing on a waveform element with pointer-capture hardening,
 * orphan mouse-button release detection (preserving synthetic `buttons: 0` drags),
 * touch vertical-scroll passthrough, click suppression after drag, and rAF coalescing.
 * @param {any} paper
 * @param {{
 *   slopPx?: number,
 *   immediateMouse?: boolean,
 *   captureMouseOnDown?: boolean,
 *   activeClass?: string,
 *   canStart?: (event: any) => boolean,
 *   isBlocked?: () => boolean,
 *   onPress?: (x: number, event: any) => void,
 *   onStart?: (x: number, event: any) => void,
 *   onMove?: (x: number, event: any) => void,
 *   onEnd?: (cancelled: boolean, event?: any) => void,
 *   onClick?: (x: number, event: any) => void,
 * }} [options]
 * @returns {{ cancel: () => void, abort: () => void, dispose: () => void }}
 */
export function bindWaveformScrub(paper, {
  slopPx = 8,
  immediateMouse = false,
  captureMouseOnDown = false,
  activeClass = '',
  canStart = () => true,
  isBlocked = () => false,
  onPress,
  onStart,
  onMove,
  onEnd,
  onClick,
} = {}) {
  if (!paper) return { cancel() {}, abort() {}, dispose() {} };
  /** @param {any} event */
  const at = (event) => {
    const box = paper.getBoundingClientRect?.();
    if (!box || !(box.width > 0)) return null;
    return Math.max(0, Math.min(1, (event.clientX - box.left) / box.width));
  };
  /** @param {number} id */
  const capture = (id) => {
    try { paper.setPointerCapture?.(id); return true; }
    catch { return false; }
  };
  /** @param {number} id */
  const release = (id) => {
    if (typeof paper.hasPointerCapture === 'function') {
      if (paper.hasPointerCapture(id)) {
        try { paper.releasePointerCapture?.(id); } catch { /* ignore */ }
      }
      return;
    }
    try { paper.releasePointerCapture?.(id); } catch { /* ignore */ }
  };
  const setActiveClass = (on) => {
    if (!activeClass) return;
    if (on) paper.classList?.add?.(activeClass);
    else paper.classList?.remove?.(activeClass);
  };

  /** @type {{ id: number, type: string, startX: number, startY: number, active: boolean, cancelled: boolean, captured: boolean } | null} */
  let session = null;
  let sawButtons = false;
  let suppressClick = false;
  /** @type {number | null} */
  let rafId = null;
  /** @type {number | null} */
  let pendingX = null;
  /** @type {any} */
  let pendingEvent = null;

  const cancelRaf = () => {
    if (rafId !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
    rafId = null;
    pendingX = null;
    pendingEvent = null;
  };
  const flushRaf = () => {
    if (rafId === null) return;
    if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
    rafId = null;
    const x = pendingX;
    const ev = pendingEvent;
    pendingX = null;
    pendingEvent = null;
    if (x !== null && !isBlocked()) onMove?.(x, ev);
  };
  /**
   * @param {number} x
   * @param {any} event
   */
  const scheduleMove = (x, event) => {
    if (typeof requestAnimationFrame !== 'function') {
      onMove?.(x, event);
      return;
    }
    pendingX = x;
    pendingEvent = event;
    if (rafId !== null) return;
    rafId = requestAnimationFrame(() => {
      rafId = null;
      const nextX = pendingX;
      const nextEv = pendingEvent;
      pendingX = null;
      pendingEvent = null;
      if (nextX !== null && session?.active && !isBlocked()) onMove?.(nextX, nextEv);
    });
  };
  /**
   * @param {any} event
   * @param {boolean} releasePointer
   */
  const abortSession = (event, releasePointer = true) => {
    const prev = session;
    session = null;
    sawButtons = false;
    cancelRaf();
    if (prev) {
      if (prev.active) setActiveClass(false);
      if (releasePointer && (prev.captured || (immediateMouse && prev.type === 'mouse'))) {
        release(prev.id);
      }
      if (prev.active) onEnd?.(true, event);
    }
  };

  /** @param {any} event */
  const onPointerDown = (event) => {
    suppressClick = false;
    if (isBlocked() || (event.button ?? 0) !== 0 || (event.isTrusted === true && event.isPrimary === false) || !canStart(event)) return;
    const isMouse = event.pointerType === 'mouse';
    if (immediateMouse && isMouse) {
      if (session) abortSession(event, true);
      else cancelRaf();
      sawButtons = Boolean(event.buttons);
      const captured = capture(event.pointerId);
      session = {
        id: event.pointerId,
        type: 'mouse',
        startX: event.clientX,
        startY: event.clientY,
        active: true,
        cancelled: false,
        captured,
      };
      setActiveClass(true);
      const startX = at(event) ?? 0;
      onPress?.(startX, event);
      if (session) onStart?.(startX, event);
      return;
    }
    if (session) abortSession(event, true);
    sawButtons = isMouse ? Boolean(event.buttons) : false;
    session = {
      id: event.pointerId,
      type: event.pointerType,
      startX: event.clientX,
      startY: event.clientY,
      active: false,
      cancelled: false,
      captured: false,
    };
    if (captureMouseOnDown && isMouse) {
      session.captured = capture(event.pointerId);
    }
    onPress?.(at(event) ?? 0, event);
  };

  /** @param {any} event */
  const onPointerMove = (event) => {
    if (isBlocked()) {
      if (session) abortSession(event, true);
      return;
    }
    const isMouse = event.pointerType === 'mouse';
    if (immediateMouse && isMouse) {
      if (!session || event.pointerId !== session.id) return;
      if (session.captured && typeof paper.hasPointerCapture === 'function' && !paper.hasPointerCapture(event.pointerId)) return;
      if (event.buttons) sawButtons = true;
      else if (sawButtons && event.buttons === 0) {
        abortSession(event, true);
        return;
      }
      const x = at(event);
      if (x !== null) scheduleMove(x, event);
      return;
    }
    if (!session || event.pointerId !== session.id || session.cancelled) return;
    if (isMouse) {
      if (event.buttons) sawButtons = true;
      else if (sawButtons && event.buttons === 0) {
        abortSession(event, true);
        return;
      }
    }
    if (!session.active) {
      const dx = Math.abs(event.clientX - session.startX);
      const dy = Math.abs(event.clientY - session.startY);
      if (!isMouse && dy >= slopPx && dy >= dx) {
        session.cancelled = true;
        return;
      }
      if (dx < slopPx) return;
      session.active = true;
      setActiveClass(true);
      if (!session.captured) session.captured = capture(event.pointerId);
      cancelRaf();
      const x = at(event);
      if (immediateMouse) {
        onStart?.(x ?? 0, event);
        return;
      }
      onStart?.(x ?? 0, event);
      event.preventDefault?.();
      if (x !== null) scheduleMove(x, event);
      return;
    }
    event.preventDefault?.();
    const x = at(event);
    if (x !== null) scheduleMove(x, event);
  };

  /** @param {any} event */
  const onPointerUp = (event) => {
    if (!session || event.pointerId !== session.id) {
      if (!session && immediateMouse && event.pointerType === 'mouse') {
        sawButtons = false;
        flushRaf();
        release(event.pointerId);
      }
      return;
    }
    const done = session;
    session = null;
    sawButtons = false;
    if (immediateMouse) {
      flushRaf();
      if (done.active) setActiveClass(false);
      if (done.captured || done.type === 'mouse') release(done.id);
      if (done.active) onEnd?.(false, event);
      else if (!done.cancelled && !event.button) onStart?.(at(event) ?? 0, event);
      return;
    }
    cancelRaf();
    if (done.captured) release(done.id);
    if (done.active) {
      if (typeof onClick === 'function') suppressClick = true;
      setActiveClass(false);
      const x = at(event);
      if (x !== null && !isBlocked()) onMove?.(x, event);
      onEnd?.(false, event);
    }
  };

  /** @param {any} event */
  const onPointerCancel = (event) => {
    if (!session || event.pointerId !== session.id) {
      if (!session && immediateMouse && event.pointerType === 'mouse') {
        sawButtons = false;
        cancelRaf();
        release(event.pointerId);
      }
      return;
    }
    abortSession(event, true);
  };

  /** @param {any} event */
  const onLostCapture = (event) => {
    if (event.target && event.target !== paper) return;
    if (!session || event.pointerId !== session.id) {
      if (!session && immediateMouse && event.pointerType === 'mouse') {
        sawButtons = false;
        cancelRaf();
      }
      return;
    }
    if (immediateMouse && event.pointerType !== 'mouse' && !session.active) return;
    abortSession(event, false);
  };

  /** @param {any} event */
  const onClickEv = (event) => {
    if (suppressClick) {
      suppressClick = false;
      if (event.detail !== 0) return;
    }
    if (isBlocked() || event.button) return;
    const x = at(event);
    if (x !== null) onClick?.(x, event);
  };

  paper.addEventListener?.('pointerdown', onPointerDown);
  paper.addEventListener?.('pointermove', onPointerMove);
  paper.addEventListener?.('pointerup', onPointerUp);
  paper.addEventListener?.('pointercancel', onPointerCancel);
  paper.addEventListener?.('lostpointercapture', onLostCapture);
  if (typeof onClick === 'function') paper.addEventListener?.('click', onClickEv);

  return {
    cancel: cancelRaf,
    abort: () => abortSession(undefined, true),
    dispose() {
      cancelRaf();
      if (session) abortSession(undefined, true);
      paper.removeEventListener?.('pointerdown', onPointerDown);
      paper.removeEventListener?.('pointermove', onPointerMove);
      paper.removeEventListener?.('pointerup', onPointerUp);
      paper.removeEventListener?.('pointercancel', onPointerCancel);
      paper.removeEventListener?.('lostpointercapture', onLostCapture);
      if (typeof onClick === 'function') paper.removeEventListener?.('click', onClickEv);
    },
  };
}

/**
 * Tracks whether a waveform scrub stopped playback at EOF (vs. a manual mid-drag pause)
 * so dragging back from the right edge resumes cleanly without overriding Space pause.
 * @param {{ endGuard?: number }} [options]
 */
export function createScrubResumeTracker({ endGuard = 0.05 } = {}) {
  let wasPlaying = false;
  let stoppedAtEnd = false;
  const safeGuard = Number.isFinite(endGuard) && endGuard >= 0 ? endGuard : 0.05;
  return {
    /** @param {boolean} playing */
    begin(playing) {
      wasPlaying = Boolean(playing);
      stoppedAtEnd = false;
    },
    reset() {
      wasPlaying = false;
      stoppedAtEnd = false;
    },
    /**
     * @param {{
     *   playing: boolean,
     *   looping?: boolean,
     *   ended?: boolean,
     *   pos: number,
     *   duration: number,
     *   seek: (pos: number) => void,
     *   play: (pos: number) => void,
     *   isPlaying?: () => boolean,
     * }} params
     * @returns {'play' | 'seek'}
     */
    step({ playing, looping = false, ended = false, pos, duration, seek, play, isPlaying }) {
      const dur = Number.isFinite(duration) && duration > 0 ? duration : 0;
      const target = Number.isFinite(pos) ? Math.max(0, Math.min(dur, pos)) : 0;
      const guard = Math.max(0, dur - safeGuard);
      if (playing) {
        wasPlaying = true;
        stoppedAtEnd = false;
      }
      if (!looping && wasPlaying && !playing && (stoppedAtEnd || ended) && dur > 0 && target < guard) {
        stoppedAtEnd = false;
        play(target);
        return 'play';
      }
      if (!looping && playing && dur > 0 && target >= guard) {
        stoppedAtEnd = true;
        seek(target);
        return 'seek';
      }
      const prevPlaying = playing;
      seek(target);
      const stillPlaying = typeof isPlaying === 'function' ? Boolean(isPlaying()) : playing;
      if (prevPlaying && !stillPlaying && !looping && dur > 0 && target >= guard) {
        stoppedAtEnd = true;
      } else if (target < guard) {
        stoppedAtEnd = false;
      }
      return 'seek';
    },
  };
}

/**
 * Serializes async jobs so two runs never touch shared GPU/WASM sessions concurrently.
 */
export function createJobQueue() {
  /** @type {Promise<unknown>} */
  let tail = Promise.resolve();
  return {
    /**
     * @template T
     * @param {() => T | PromiseLike<T>} task
     * @returns {Promise<T>}
     */
    enqueue(task) {
      const run = tail.then(task, task);
      tail = run.then(() => {}, () => {});
      return run;
    },
  };
}

/**
 * Monotonic job sequence + AbortController manager for cancelling stale async runs.
 */
export function createJobRunner() {
  let seq = 0;
  let currentId = 0;
  /** @type {AbortController | null} */
  let controller = null;
  return {
    /** Starts a new run, aborting any previous in-flight run. */
    begin() {
      controller?.abort();
      controller = typeof AbortController === 'function' ? new AbortController() : null;
      currentId = ++seq;
      return { id: currentId, signal: controller?.signal ?? null };
    },
    /** Cancels the active run so `isCurrent(id)` becomes false. */
    cancel() {
      controller?.abort();
      controller = null;
      currentId = 0;
    },
    /**
     * @param {number} id
     * @returns {boolean}
     */
    isCurrent(id) {
      return id !== 0 && id === currentId;
    },
    get currentId() {
      return currentId;
    },
  };
}

/**
 * LIFO resource cleanup stack for tensors, WebAudio nodes, workers, and listeners.
 */
export function createDisposables() {
  /** @type {Array<() => void>} */
  const items = [];
  /** @type {Map<unknown, () => void>} */
  const byResource = new Map();
  return {
    /**
     * @param {(() => void) | null | undefined} fn
     */
    add(fn) {
      if (typeof fn === 'function') items.push(fn);
    },
    /**
     * Registers a cleanup function, WebAudio node, or object with `.dispose()`, `.close()`, `.terminate()`, or `.abort()`.
     * Duplicate registrations of the same resource are ignored so `keep()` releases ownership cleanly.
     * @template T
     * @param {T} resource
     * @returns {T}
     */
    track(resource) {
      if (!resource || byResource.has(resource)) return resource;
      /** @type {any} */
      const obj = resource;
      /** @type {(() => unknown) | null} */
      let fn = null;
      if (typeof obj === 'function') fn = obj;
      else if (typeof obj.dispose === 'function') fn = () => obj.dispose();
      else if (typeof obj.close === 'function') fn = () => obj.close();
      else if (typeof obj.terminate === 'function') fn = () => obj.terminate();
      else if (typeof obj.abort === 'function') fn = () => obj.abort();
      else if (typeof obj.disconnect === 'function') {
        fn = () => disposeAudioNode(obj, { stop: typeof obj.stop === 'function' });
      }
      if (fn) {
        items.push(fn);
        byResource.set(resource, fn);
      }
      return resource;
    },
    /**
     * Transfers ownership out of the stack so `dispose()` will leave `resource` alive.
     * @template T
     * @param {T} resource
     * @returns {T}
     */
    keep(resource) {
      const fn = byResource.get(resource);
      if (fn) {
        byResource.delete(resource);
        const idx = items.indexOf(fn);
        if (idx >= 0) items.splice(idx, 1);
      }
      return resource;
    },
    dispose() {
      const pending = items.splice(0, items.length);
      byResource.clear();
      for (let i = pending.length - 1; i >= 0; i--) {
        try {
          const result = /** @type {any} */ (pending[i]());
          if (result && typeof result.then === 'function') result.catch(() => {});
        } catch { /* ensure remaining disposers still run */ }
      }
    },
    get size() {
      return items.length;
    },
  };
}
