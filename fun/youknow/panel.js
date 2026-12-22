// Required Notice: Copyright (c) 2026 Protocodus (https://protocodus.cz)
// The front panel, section by section, from the engine's own control catalog.
const sections = [
  { name: 'LFO', ids: ['lfoRate', 'lfoDelay'] },
  { name: 'DCO', ids: ['range', 'dcoLfo', 'pwm', 'pwmSource', 'pulse', 'saw', 'sub', 'noise'] },
  { name: 'HPF', ids: ['highPass'] },
  { name: 'VCF', ids: ['cutoff', 'resonance', 'envPolarity', 'vcfEnv', 'vcfLfo', 'keyFollow'] },
  { name: 'VCA', ids: ['vcaMode', 'vcaLevel'] },
  { name: 'ENV', ids: ['attack', 'decay', 'sustain', 'release'] },
  { name: 'Chorus', ids: ['chorus'] },
];
const performance = ['keyMode', 'portamento', 'velocity', 'calibration', 'aging'];
const banks = [
  { label: 'Hardware memory, bank A', from: 0, to: 64 },
  { label: 'Hardware memory, bank B', from: 64, to: 128 },
  { label: 'YouKnow basses and pads', from: 128, to: 144 },
];

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function createPanel({ controls, presets, onPreset, onControl, initialPreset = 0 }) {
  const catalog = new Map(controls.map(control => [control.id, control]));
  const values = Object.fromEntries(controls.map(control => [control.id, control.initial]));
  const refresh = new Map();
  const readout = document.getElementById('current-preset');
  const picker = document.getElementById('preset-select');
  let currentPreset = initialPreset;

  for (const bank of banks) {
    const group = element('optgroup');
    group.label = bank.label;
    for (let index = bank.from; index < bank.to && index < presets.length; ++index) {
      group.append(new Option(presets[index].number + ' · ' + presets[index].name, String(index)));
    }
    picker.append(group);
  }
  const choose = index => {
    const next = (index + presets.length) % presets.length;
    setPreset(next);
    onPreset(next);
  };
  picker.addEventListener('change', () => choose(Number(picker.value)));
  document.getElementById('preset-previous').addEventListener('click', () => choose(currentPreset - 1));
  document.getElementById('preset-next').addEventListener('click', () => choose(currentPreset + 1));

  function updatePreset() {
    const preset = presets[currentPreset];
    const edited = Object.entries(preset.values).some(([id, value]) => Math.abs(values[id] - value) > 1e-6);
    const name = preset.number + ' ' + preset.name + (edited ? ' (edited)' : '');
    if (readout.textContent !== name) readout.textContent = name;
    picker.value = String(currentPreset);
  }

  function edit(id, value) {
    values[id] = value;
    refresh.get(id)(value);
    updatePreset();
    onControl(id, value);
  }

  function addRange(parent, control) {
    const row = element('div', 'slider');
    const label = element('label', 'slider-name', control.name);
    const input = element('input');
    input.type = 'range';
    input.id = label.htmlFor = 'control-' + control.id;
    input.min = control.min;
    input.max = control.max;
    input.step = 'any';
    input.setAttribute('aria-orientation', 'vertical');
    const output = element('output');
    output.setAttribute('for', input.id);
    input.addEventListener('input', () => edit(control.id, input.valueAsNumber));
    refresh.set(control.id, value => {
      input.value = value;
      // The panel's 0–10 legend; Unit Character reads as a percentage of its reference.
      output.value = control.id === 'calibration' ? Math.round(100 * value) + '%'
        : (10 * (value - control.min) / (control.max - control.min)).toFixed(1);
      input.setAttribute('aria-valuetext', output.value);
      input.title = control.name + ' · ' + output.value;
    });
    row.append(output, input, label);
    parent.append(row);
  }

  function addSwitch(parent, control) {
    const row = element('div', 'switch');
    const label = element('span', 'switch-name', control.name);
    label.id = 'label-' + control.id;
    // A section holding only this switch already shows its name.
    if (control.name.toLowerCase() === control.section.toLowerCase()) label.classList.add('visually-hidden');
    const group = element('div', 'switch-options');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-labelledby', label.id);
    const names = control.kind === 'toggle' ? ['Off', 'On'] : control.options;
    const buttons = names.map((name, index) => {
      const pick = element('button', 'switch-option', name);
      pick.type = 'button';
      pick.id = 'control-' + control.id + '-' + index;
      pick.setAttribute('aria-pressed', 'false');
      pick.addEventListener('click', () => edit(control.id, index));
      group.append(pick);
      return pick;
    });
    refresh.set(control.id, value => {
      buttons.forEach((pick, index) => pick.setAttribute('aria-pressed', String(Math.round(value) === index)));
    });
    row.append(label, group);
    parent.append(row);
  }

  function add(parent, id) {
    const control = catalog.get(id);
    if (control.kind === 'range') addRange(parent, control);
    else addSwitch(parent, control);
  }

  const panel = document.getElementById('panel');
  for (const section of sections) {
    const strip = element('section', 'module');
    strip.setAttribute('aria-labelledby', 'module-' + section.name);
    const heading = element('h2', '', section.name);
    heading.id = 'module-' + section.name;
    const sliders = element('div', 'sliders'), switches = element('div', 'switches');
    for (const id of section.ids) add(catalog.get(id).kind === 'range' ? sliders : switches, id);
    strip.append(heading);
    if (switches.childElementCount) strip.append(switches);
    if (sliders.childElementCount) strip.append(sliders);
    panel.append(strip);
  }
  const extras = document.getElementById('performance');
  for (const id of performance) add(extras, id);
  add(document.getElementById('master'), 'volume');

  function setPreset(index) {
    currentPreset = index;
    Object.assign(values, presets[index].values);
    for (const [id, update] of refresh) update(values[id]);
    updatePreset();
  }
  setPreset(initialPreset);
  return { setPreset };
}
