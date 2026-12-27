// Target times, rival crews and the rally. Every time comes from
// pace-table.js, where the rivals drove the stage in the game's own physics.
import { PACE } from './pace-table.js';
import { SKILLS } from './skills.js';

export const MEDALS = [
  { id: 'gold', name: 'Gold', skill: 0.78 },
  { id: 'silver', name: 'Silver', skill: 0.64 },
  { id: 'bronze', name: 'Bronze', skill: 0.5 },
];

// Fictional crews. `wet`, `dark`, `fog` and `ice` shift a crew's pace in those legs.
export const CREWS = [
  { name: 'A. Lehtonen', country: 'FIN', car: 'subaru', skill: 0.8, wet: 0, dark: 0.01, fog: 0.01, ice: 0.02 },
  { name: 'M. Fiorelli', country: 'ITA', car: 'lancia', skill: 0.79, wet: -0.05, dark: 0, fog: 0, ice: -0.04 },
  { name: 'P. Vlčková', country: 'CZE', car: 'audi', skill: 0.76, wet: 0.02, dark: 0.01, fog: 0.03, ice: 0.02 },
  { name: 'O. Pryce', country: 'GBR', car: 'subaru', skill: 0.72, wet: 0.08, dark: 0, fog: 0.02, ice: -0.02 },
  { name: 'I. Brandt', country: 'GER', car: 'audi', skill: 0.69, wet: 0, dark: 0.04, fog: -0.02, ice: 0.01 },
  { name: 'L. Dubois', country: 'FRA', car: 'lancia', skill: 0.65, wet: -0.03, dark: 0.02, fog: 0, ice: 0 },
  { name: 'K. Morita', country: 'JPN', car: 'subaru', skill: 0.6, wet: 0.03, dark: -0.02, fog: 0, ice: 0.02 },
];

export const LEVELS = [
  { id: 'club', name: 'Club', shift: -0.14 },
  { id: 'national', name: 'National', shift: -0.06 },
  { id: 'works', name: 'Works', shift: 0.02 },
];

export const LEGS = [
  { stage: 'czech', condition: 'day', reverse: false },
  { stage: 'bretagne', condition: 'mist', reverse: true },
  { stage: 'ireland', condition: 'rain', reverse: false },
  { stage: 'nevada', condition: 'dusk', reverse: true },
  { stage: 'vietnam', condition: 'night', reverse: false },
  { stage: 'furka', condition: 'snow', reverse: false },
];
// Tells a saved rally that was driven over other stages.
const itinerary = LEGS.map((leg) => leg.stage).join();

export function paceTime(stageId, reverse, conditionId, carId, skill) {
  const times = PACE[`${stageId}.${reverse ? 'reverse' : 'forward'}.${conditionId}.${carId}`];
  const last = SKILLS.length - 1;
  let i = 0;
  while (i < last - 1 && skill > SKILLS[i + 1]) i++;
  const t = Math.min(1, Math.max(0, (skill - SKILLS[i]) / (SKILLS[i + 1] - SKILLS[i])));
  return times[i] + (times[i + 1] - times[i]) * t;
}

// The pace that gives this time, for driving a ghost.
export function skillFor(stageId, reverse, conditionId, carId, time) {
  let low = SKILLS[0], high = SKILLS.at(-1);
  for (let i = 0; i < 12; i++) {
    const middle = (low + high) / 2;
    if (paceTime(stageId, reverse, conditionId, carId, middle) > time) low = middle;
    else high = middle;
  }
  return high;
}

export const medalTimes = (stageId, reverse, conditionId, carId) =>
  MEDALS.map((medal) => ({ ...medal, time: paceTime(stageId, reverse, conditionId, carId, medal.skill) }));

export const medalFor = (time, targets) => targets.find((medal) => time <= medal.time);

// A repeatable spread, so a leg can be driven again against the same times.
function form(seed, crew, leg) {
  const x = Math.sin(seed * 12.9898 + crew * 78.233 + leg * 37.719) * 43758.5453;
  return x - Math.floor(x) - 0.5;
}

export function crewLegTime(event, crewIndex, legIndex) {
  const crew = CREWS[crewIndex], leg = LEGS[legIndex];
  const special = { rain: crew.wet, night: crew.dark, mist: crew.fog, snow: crew.ice }[leg.condition] ?? 0;
  const shift = LEVELS.find((level) => level.id === event.level).shift;
  const skill = Math.min(0.82, crew.skill + special + shift + 0.05 * form(event.seed, crewIndex, legIndex));
  const time = paceTime(leg.stage, leg.reverse, leg.condition, crew.car, skill);
  return Math.round((time + 0.9 * form(event.seed + 5, crewIndex, legIndex)) * 100) / 100;
}

// `damage` holds the state of the car after each leg, or null once it is repaired.
export const newEvent = (car, level, seed) => ({ car, level, seed, itinerary, times: [], damage: [] });

// The service park repairs everything before these legs. Elsewhere the crew
// has to do it at the roadside, against the clock.
export const SERVICE_BEFORE = [2, 4];
export const damageBefore = (event, leg) => (leg && !SERVICE_BEFORE.includes(leg) ? event.damage[leg - 1] ?? null : null);
export const repairSeconds = (damage) => (damage ? Math.round(4 + 46 * damage.amount) : 0);
export function repairCar(event) {
  const last = event.times.length - 1;
  event.times[last] = Math.round((event.times[last] + repairSeconds(event.damage[last])) * 100) / 100;
  event.damage[last] = null;
}

// Saved progress from an older version or an edited store starts a new rally.
export const validEvent = (event) =>
  Boolean(event) &&
  event.itinerary === itinerary &&
  LEVELS.some((level) => level.id === event.level) &&
  typeof event.car === 'string' &&
  Number.isFinite(event.seed) &&
  Array.isArray(event.times) &&
  Array.isArray(event.damage) &&
  event.times.length <= LEGS.length &&
  event.times.every((time) => Number.isFinite(time) && time > 0);

// Overall classification after the legs driven so far.
export function standings(event, driver = 'You') {
  const legs = event.times.length;
  const rows = CREWS.map((crew, i) => {
    const times = event.times.map((_, leg) => crewLegTime(event, i, leg));
    return { name: crew.name, country: crew.country, car: crew.car, times, total: times.reduce((a, b) => a + b, 0) };
  });
  rows.push({ name: driver, car: event.car, you: true, times: event.times, total: event.times.reduce((a, b) => a + b, 0) });
  rows.sort((a, b) => a.total - b.total || Number(Boolean(b.you)) - Number(Boolean(a.you)));
  return rows.map((row, i) => ({ ...row, place: i + 1, gap: row.total - rows[0].total, legs }));
}
