/* The day's weather, and which run it falls on: both are chosen on the menu
   and read from the address (?run=igls&weather=snow), so a page is one run in
   one weather from its first frame, and the shaders are built for it. */

export const WEATHERS = {
  // gloom: how far cloud has closed the sky, 0 to 1. thick: how much more the air hides than on a clear day.
  // sun: how much of the sun still reaches the snow. fall: how much snow is in the air.
  // wind: metres a second, and the bearing it blows towards, in degrees from north.
  clear: { name: 'Clear morning', note: 'Cold sun, still air', gloom: 0, thick: 1, sun: 1, fall: 0.22, wind: 1.2, towards: 60, gust: 0.2 },
  snow: { name: 'Snowfall', note: 'Flat light, fresh snow in the air', gloom: 0.92, thick: 42, sun: 0.1, fall: 1, wind: 3.5, towards: 80, gust: 0.35 },
  fog: { name: 'Ice fog', note: 'The next bend comes out of nothing', gloom: 0.72, thick: 120, sun: 0.3, fall: 0.12, wind: 0.6, towards: 20, gust: 0.2 },
  gale: { name: 'Gale', note: 'Gusts along the valley, snow blown off the banks', gloom: 0.3, thick: 3, sun: 0.8, fall: 1, wind: 10, towards: 55, gust: 0.5 },
};

export const RUNS = {
  stmoritz: { name: 'St. Moritz', place: 'St. Moritz to Celerina', board: 'ST. MORITZ – CELERINA', data: '../data/', natural: true },
  igls: { name: 'Innsbruck-Igls', place: 'Olympia Eiskanal, Igls', board: 'INNSBRUCK – IGLS', data: '../data/igls/' },
  lakeplacid: { name: 'Lake Placid', place: 'Mount Van Hoevenberg, Lake Placid', board: 'LAKE PLACID', data: '../data/lakeplacid/' },
};

const asked = new URLSearchParams(globalThis.location?.search || '');
const pick = (table, key, first) => (Object.hasOwn(table, key) ? key : first);

export const runKey = pick(RUNS, asked.get('run'), 'stmoritz');
export const weatherKey = pick(WEATHERS, asked.get('weather'), 'clear');
export const weather = { key: weatherKey, ...WEATHERS[weatherKey] };
// lit: the run's lamps are on, as they are whenever the day is dark.
export const venue = { key: runKey, ...RUNS[runKey], lit: weather.gloom > 0.5 };

/* The wind of the moment, east and south in metres a second: it comes in
   gusts that build over a few seconds and die away again. */
const blown = [0, 0];
export function windAt(time) {
  const w = weather, a = w.towards * Math.PI / 180;
  const gust = Math.sin(time * 0.37) * 0.5 + Math.sin(time * 0.83 + 1.3) * 0.3 + Math.sin(time * 1.9 + 0.4) * 0.2;
  const speed = w.wind * Math.max(0, 1 + w.gust * gust), turn = a + gust * 0.25 * w.gust;
  blown[0] = Math.sin(turn) * speed; blown[1] = -Math.cos(turn) * speed;
  return blown;
}

/* The address of another choice, keeping the one not changed. */
export function addressOf(run = runKey, sky = weatherKey) {
  const q = new URLSearchParams();
  if (run !== 'stmoritz') q.set('run', run);
  if (sky !== 'clear') q.set('weather', sky);
  const s = q.toString();
  return s ? `?${s}` : globalThis.location?.pathname || './';
}
