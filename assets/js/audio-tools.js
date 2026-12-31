// Shared controls for Stemmer and Samplay. Icon names are fixed by the UI.
export function addIcon(button, name) {
  button.insertAdjacentHTML('afterbegin', `<svg class="tool-icon" aria-hidden="true"><use href="/assets/images/audio-tools.svg#${name}"/></svg>`);
}

// The scale illustrates the duration in the summary, including fractional bars.
export function durationScale(max, unit) {
  const scale = document.getElementById('duration-scale');
  if (!scale) return () => {};
  for (let i = 0; i <= max; i++) {
    const tick = document.createElement('span');
    tick.dataset.label = i === max ? `${i} ${unit}` : i;
    scale.append(tick);
  }
  return value => {
    const valid = value != null && Number.isFinite(value) && max > 0;
    scale.hidden = !valid;
    if (valid) {
      const extent = Math.max(0, Math.min(100, (100 * value) / max));
      scale.style.setProperty('--extent', `${extent}%`);
    }
  };
}

export function showModel(name, title, note, percent) {
  const panel = document.getElementById('model');
  const status = document.getElementById('model-title');
  const bar = document.getElementById('model-bar');
  const pct = Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : 0;
  const whole = Math.floor(pct);
  panel.dataset.state = name;
  panel.setAttribute('aria-busy', String(name === 'downloading' || name === 'preparing'));
  if (status.textContent !== title) status.textContent = title;
  document.getElementById('model-note').textContent = note;
  document.getElementById('model-percent').textContent = name === 'downloading' ? `${whole}%` : '';
  if (bar?.firstElementChild) bar.firstElementChild.style.width = `${pct}%`;
  bar?.setAttribute('aria-valuenow', whole);
  const valueText = name === 'downloading' ? `${whole}%` : title || '';
  if (valueText) bar?.setAttribute('aria-valuetext', valueText);
  else bar?.removeAttribute?.('aria-valuetext');
  document.getElementById('model-load').hidden = name !== 'waiting' && name !== 'failed';
  document.getElementById('model-action').textContent = name === 'failed' ? 'Try again' : 'Load model';
}

// Shared WebAudio unlock & iOS Safari interruption recovery helpers.
export function createAudioContext(options) {
  const Ctor = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!Ctor) return null;
  return options ? new Ctor(options) : new Ctor();
}

export function resumeAudioContext(ctx) {
  try {
    if (globalThis.navigator?.audioSession && navigator.audioSession.type !== 'playback') {
      navigator.audioSession.type = 'playback';
    }
  } catch { /* Non-standard API; ignore if read-only or blocked. */ }
  if (!ctx || ctx.state === 'closed') return Promise.resolve(false);
  if (ctx.state === 'running') return Promise.resolve(true);
  try {
    return Promise.resolve(ctx.resume()).then(() => ctx.state === 'running', () => false);
  } catch {
    return Promise.resolve(false);
  }
}

export function bindAudioRecovery(ctx, { onStateChange, onInterrupted, shouldResume } = {}) {
  if (!ctx) return () => {};
  const canResume = shouldResume || (() => ctx.state === 'interrupted');
  const handleState = () => {
    const { state } = ctx;
    onStateChange?.(state);
    if (state === 'interrupted') onInterrupted?.(state);
  };
  const handleVisible = () => {
    if (globalThis.document?.visibilityState === 'visible' && canResume(ctx.state)) {
      resumeAudioContext(ctx);
    }
  };
  ctx.addEventListener?.('statechange', handleState);
  globalThis.document?.addEventListener?.('visibilitychange', handleVisible);
  return () => {
    ctx.removeEventListener?.('statechange', handleState);
    globalThis.document?.removeEventListener?.('visibilitychange', handleVisible);
  };
}

export function track(event, params) {
  try { window.protocodusAnalytics?.track(event, params); }
  catch { /* A blocked tag must never interrupt audio or downloads. */ }
}

// Both editors opt out of generic link tracking inside main. Only authored
// control IDs are safe to count here, never labels, file names or input values.
export function countToolControls(tool) {
  const main = document.getElementById('main');
  function count(control, action) {
    if (!control || control.disabled) return;
    const name = control.id || control.dataset.cta;
    if (name) track('ui_action', { cta_id: `${tool}_${name.replaceAll('-', '_')}`, cta_location: 'tool', action });
  }
  main.addEventListener('click', event => count(event.target.closest('button, [role="slider"]'), 'click'), true);
  main.addEventListener('change', event => count(event.target.closest('select, input[type="number"]'), 'change'), true);
}
