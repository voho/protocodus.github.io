// Target times, rival crews and the rally. Every time comes from
// pace-table.js, where the rivals drove the stage in the game's own physics.
import { PACE } from './pace-table.js';
import { SKILLS } from './skills.js';
import { createRng } from '../shared/rng.js';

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
  { name: 'L. Dubois', country: 'FRA', car: 'peugeot', skill: 0.65, wet: -0.03, dark: 0.02, fog: 0, ice: 0 },
  { name: 'K. Morita', country: 'JPN', car: 'mitsubishi', skill: 0.6, wet: 0.03, dark: -0.02, fog: 0, ice: 0.02 },
];

export const LEVELS = [
  { id: 'club', name: 'Club', shift: -0.14 },
  { id: 'national', name: 'National', shift: -0.06 },
  { id: 'works', name: 'Works', shift: 0.02 },
];

// Three rallies make a championship. Together they visit every stage.
export const RALLIES = [
  {
    id: 'atlas', name: 'Atlas Rally', note: 'Six countries, six kinds of weather',
    legs: [
      { stage: 'czech', condition: 'day', reverse: false },
      { stage: 'bretagne', condition: 'mist', reverse: true },
      { stage: 'ireland', condition: 'rain', reverse: false },
      { stage: 'nevada', condition: 'dusk', reverse: true },
      { stage: 'vietnam', condition: 'night', reverse: false },
      { stage: 'furka', condition: 'snow', reverse: false },
    ],
  },
  {
    id: 'midi', name: 'Rallye du Midi', note: 'Southern tarmac, from Provence to the Vosges',
    legs: [
      { stage: 'provence', condition: 'day', reverse: false },
      { stage: 'andalusia', condition: 'dusk', reverse: false },
      { stage: 'alsace', condition: 'mist', reverse: false },
      { stage: 'andalusia', condition: 'rain', reverse: true },
      { stage: 'provence', condition: 'night', reverse: true },
      { stage: 'alsace', condition: 'snow', reverse: true },
    ],
  },
  {
    id: 'gravel', name: 'Gravel Trophy', note: 'Loose roads in Iowa, Tuscany and Vietnam',
    legs: [
      { stage: 'iowa', condition: 'dusk', reverse: false },
      { stage: 'tuscany', condition: 'day', reverse: true },
      { stage: 'vietnam', condition: 'rain', reverse: true },
      { stage: 'iowa', condition: 'snow', reverse: true },
      { stage: 'tuscany', condition: 'night', reverse: false },
      { stage: 'vietnam', condition: 'mist', reverse: false },
    ],
  },
];
// The rally of the week: six stages drawn by the number of the week, one in
// each kind of weather. It is the same for everyone and is no part of the championship.
const STAGE_IDS = [...new Set(Object.keys(PACE).map((key) => key.split('.')[0]))];
const CONDITION_IDS = [...new Set(Object.keys(PACE).map((key) => key.split('.')[2]))];
// Weeks since Monday, 5 January 1970, by the local calendar.
export const weekOf = (date = new Date()) => Math.floor((Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 864e5 - 4) / 7);
const weeks = new Map();
export function weeklyRally(week = weekOf()) {
  if (!weeks.has(week)) {
    const { next } = createRng('week' + week);
    const shuffled = (list) => list.map((item) => [next(), item]).sort((a, b) => a[0] - b[0]).map(([, item]) => item);
    const stages = shuffled(STAGE_IDS), conditions = shuffled(CONDITION_IDS);
    weeks.set(week, {
      id: 'weekly', week, weekly: true, name: 'Rally of the week', note: 'Six new legs every Monday',
      legs: conditions.map((condition, i) => ({ stage: stages[i], condition, reverse: next() < 0.5 })),
    });
  }
  return weeks.get(week);
}
// An event saved before there were three rallies drove the Atlas Rally.
export const rallyOf = (event) =>
  (event.rally === 'weekly' ? weeklyRally(event.week) : RALLIES.find((rally) => rally.id === event.rally) ?? RALLIES[0]);
export const legsOf = (event) => rallyOf(event).legs;
// Tells a saved rally that was driven over other stages.
const itineraryOf = (rally) => rally.legs.map((leg) => leg.stage).join();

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

// A crew's time on one road at one level. `seed` and `legIndex` pick its form of the day.
function crewTime(leg, levelId, seed, crewIndex, legIndex) {
  const crew = CREWS[crewIndex];
  const special = { rain: crew.wet, night: crew.dark, mist: crew.fog, snow: crew.ice }[leg.condition] ?? 0;
  const shift = LEVELS.find((level) => level.id === levelId).shift;
  const skill = Math.min(0.82, crew.skill + special + shift + 0.05 * form(seed, crewIndex, legIndex));
  const time = paceTime(leg.stage, leg.reverse, leg.condition, crew.car, skill);
  return Math.round((time + 0.9 * form(seed + 5, crewIndex, legIndex)) * 100) / 100;
}
export const crewLegTime = (event, crewIndex, legIndex) => crewTime(legsOf(event)[legIndex], event.level, event.seed, crewIndex, legIndex);

// The stage of the day as a one-leg rally: the crews' times on it and the
// driver's best, if there is one. `day` is the number of the date.
export function dayStandings(leg, levelId, day, best, driver = 'You') {
  const rows = CREWS.map((crew, i) => ({ name: crew.name, country: crew.country, car: crew.car, total: crewTime(leg, levelId, day % 1e6, i, 0) }));
  if (best) rows.push({ name: driver, car: best.car, you: true, total: best.time });
  rows.sort((a, b) => a.total - b.total || Number(Boolean(b.you)) - Number(Boolean(a.you)));
  return rows.map((row, i) => ({ ...row, place: i + 1, gap: row.total - rows[0].total, legs: 1 }));
}

// `damage` holds the state of the car after each leg, or null once it is repaired.
export const newEvent = (car, level, seed, rally = RALLIES[0]) =>
  ({ rally: rally.id, ...(rally.weekly ? { week: rally.week } : {}), car, level, seed, itinerary: itineraryOf(rally), times: [], damage: [] });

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
  (event.rally === undefined || RALLIES.some((rally) => rally.id === event.rally) || (event.rally === 'weekly' && Number.isInteger(event.week))) &&
  event.itinerary === itineraryOf(rallyOf(event)) &&
  LEVELS.some((level) => level.id === event.level) &&
  typeof event.car === 'string' &&
  Number.isFinite(event.seed) &&
  Array.isArray(event.times) &&
  Array.isArray(event.damage) &&
  event.times.length <= legsOf(event).length &&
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

export const finished = (event) => event.times.length === legsOf(event).length;

// Points for the places of a finished rally, as in the world championship.
export const POINTS = [25, 18, 15, 12, 10, 8, 6, 4];

// The championship after the finished rallies among `events`, one per rally.
// Equal points go to whoever has the better best result.
export function championship(events, driver = 'You') {
  const rounds = RALLIES.map((rally) => events.find((event) => event && rallyOf(event) === rally && finished(event)));
  const rows = [...CREWS.map((crew) => ({ name: crew.name, country: crew.country, car: crew.car })), { name: driver, you: true }]
    .map((row) => ({ ...row, points: 0, rounds: rounds.map(() => null), best: Infinity }));
  rounds.forEach((event, round) => {
    if (!event) return;
    for (const result of standings(event, driver)) {
      const row = rows.find((candidate) => (result.you ? candidate.you : candidate.name === result.name));
      row.rounds[round] = POINTS[result.place - 1];
      row.points += POINTS[result.place - 1];
      row.best = Math.min(row.best, result.place);
      if (result.you) row.car = result.car;
    }
  });
  rows.sort((a, b) => b.points - a.points || a.best - b.best || Number(Boolean(b.you)) - Number(Boolean(a.you)));
  const driven = rounds.filter(Boolean).length;
  return rows.map((row, i) => ({ ...row, place: i + 1, driven, final: driven === RALLIES.length }));
}

// The field of one leg: each crew's time on it and over the legs before it.
export function legField(event, leg) {
  const sum = (times) => times.slice(0, leg).reduce((a, b) => a + b, 0);
  return {
    before: sum(event.times),
    crews: CREWS.map((_, i) => ({ time: crewLegTime(event, i, leg), before: sum(Array.from({ length: leg }, (_, l) => crewLegTime(event, i, l))) })),
  };
}
// Places part-way through a leg, `elapsed` seconds in. `share` is the part of
// its whole time that a crew needs to come this far.
export function placesIn(field, share, elapsed) {
  let leg = 1, rally = 1;
  for (const crew of field.crews) {
    if (crew.time * share < elapsed) leg++;
    if (crew.before + crew.time * share < field.before + elapsed) rally++;
  }
  return { leg, rally };
}
