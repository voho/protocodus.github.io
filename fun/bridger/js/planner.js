/* The dialog where a player puts together a workshop river. */
import { image } from './art.js';
import { THEMES, THEME_IDS } from './scenery.js';
import { CELL } from './physics.js';
import { CHOICES, fits, parseWorkshop, spanLimits } from './workshop.js';

const NAMES = {
  vehicle: { bike: 'Bike', car: 'Car', bus: 'Bus', convoy: 'Three cars', truck: 'Truck', train: 'Train', rocket: 'Rocket' },
  middle: { none: 'Open water', pier: 'Rock', island: 'Island', ship: 'Tall ship' },
  weather: { calm: 'Calm', snow: 'Snow', wind: 'Wind', quake: 'Earthquake', rocks: 'Falling rocks' },
};

export function createPlanner(form, lastSeed) {
  const chip = (name, value, body, label = '') => `<label${label && ` title="${label}"`}><input type="radio" name="${name}" value="${value}" data-analytics-ignore${label && ` aria-label="${label}"`}><span>${body}</span></label>`;
  for (const name of ['vehicle', 'middle', 'weather']) {
    form.querySelector(`[data-choice="${name}"]`).innerHTML = CHOICES[name].map((value) => chip(name, value, NAMES[name][value])).join('');
  }
  const worlds = form.querySelector('[data-choice="theme"]');
  worlds.innerHTML = THEME_IDS.map((id, i) => chip('theme', i, '<canvas width="144" height="96"></canvas>', THEMES[id].name)).join('');
  worlds.querySelectorAll('canvas').forEach((canvas, i) => {
    const art = image(THEMES[THEME_IDS[i]].sky), side = art.height * 0.62;
    canvas.getContext('2d').drawImage(art, (art.width - side * 1.5) * THEMES[THEME_IDS[i]].skyAlign, 0, side * 1.5, side, 0, 0, 144, 96);
  });

  const { span } = form.elements;
  const read = () => ({
    vehicle: form.elements.vehicle.value, middle: form.elements.middle.value, weather: form.elements.weather.value, theme: Number(form.elements.theme.value), span: Number(span.value),
  });
  const update = () => {
    if (!fits(read())) form.elements.weather.value = 'calm';
    const river = read();
    for (const input of form.querySelectorAll('[data-choice] input')) {
      // The weather gives way to a ship, so only the vehicle can rule one out.
      if (input.name !== 'theme') input.disabled = !fits({ ...river, ...(input.name === 'middle' && { weather: 'calm' }), [input.name]: input.value });
    }
    [span.min, span.max] = spanLimits(river);
    form.querySelector('[data-width]').textContent = `${Number(span.value) * CELL} m`;
  };
  const fill = (river) => {
    for (const name of ['vehicle', 'middle', 'weather', 'theme']) form.elements[name].value = river[name];
    [span.min, span.max] = spanLimits(river);
    span.value = river.span;
    update();
  };
  form.addEventListener('input', update);
  fill((lastSeed && parseWorkshop(lastSeed)) || { vehicle: 'bus', middle: 'none', weather: 'calm', theme: 0, span: 6 });
  return {
    read,
    surprise() {
      const any = (list) => list[Math.floor(Math.random() * list.length)];
      let river;
      do river = { vehicle: any(CHOICES.vehicle), middle: any(CHOICES.middle), weather: any(CHOICES.weather), theme: Math.floor(Math.random() * THEME_IDS.length) }; while (!fits(river));
      const [low, high] = spanLimits(river);
      fill({ ...river, span: low + Math.floor(Math.random() * (high - low + 1)) });
    },
  };
}
