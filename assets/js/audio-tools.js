// Shared controls for Stemmer and Samplay. Icon names are fixed by the UI.
export function addIcon(button, name) {
  button.insertAdjacentHTML('afterbegin', `<svg class="tool-icon" aria-hidden="true"><use href="/assets/images/audio-tools.svg#${name}"/></svg>`);
}

// The scale illustrates the duration in the summary, including fractional bars.
export function durationScale(max, unit) {
  const scale = document.getElementById('duration-scale');
  for (let i = 0; i <= max; i++) {
    const tick = document.createElement('span');
    tick.dataset.label = i === max ? `${i} ${unit}` : i;
    scale.append(tick);
  }
  return value => {
    scale.hidden = value == null;
    if (!scale.hidden) scale.style.setProperty('--extent', `${100 * value / max}%`);
  };
}

export function showModel(name, title, note, percent) {
  const panel = document.getElementById('model');
  const status = document.getElementById('model-title');
  const bar = document.getElementById('model-bar');
  panel.dataset.state = name;
  if (status.textContent !== title) status.textContent = title;
  document.getElementById('model-note').textContent = note;
  document.getElementById('model-percent').textContent = name === 'downloading' ? Math.floor(percent) + '%' : '';
  bar.firstElementChild.style.width = `${percent}%`;
  bar.setAttribute('aria-valuenow', Math.floor(percent));
  document.getElementById('model-load').hidden = name !== 'waiting' && name !== 'failed';
  document.getElementById('model-action').textContent = name === 'failed' ? 'Try again' : 'Load model';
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
