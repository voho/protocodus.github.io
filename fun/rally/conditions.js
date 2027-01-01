// Stage conditions. The hub reads the names, physics reads the water and grip,
// and world/daylight.js reads the light. Directions point towards the sun or
// moon and match the skies that scripts/rally/bake-sky.mjs printed.
export const CONDITIONS = [
  {
    id: 'dusk',
    name: 'Golden hour',
    note: 'Low sun and long shadows on a dry road.',
    wet: 0,
    grip: 1,
    sun: [-0.419, 0.127, -0.899],
    sunColor: 0xffc880,
    sunPower: 7,
    clouds: 0.45,
    shadow: 1,
    hemisphere: [0xb3ceff, 0xa28466, 1.5],
    sky: 1,
    skyPeak: 24,
    environment: 0.64,
    exposure: 1,
    haze: [0.00095, 0.0026, 0.94],
    hazeColors: [0xa3b2c8, 0xffc487, 0xc6cdd6],
    air: [1, 1, 1],
    shafts: 0.0002,
    lamps: [1, 80, 0],
    beam: 1,
    windows: 0,
    glare: 1,
    rain: 0,
    snow: 0,
  },
  {
    id: 'day',
    name: 'Clear day',
    note: 'Bright, dry and fast. Nothing hides the braking points.',
    wet: 0,
    grip: 1.01,
    sun: [0.589, 0.695, 0.413],
    sunColor: 0xfff1dc,
    sunPower: 8.2,
    clouds: 0.6,
    shadow: 1,
    hemisphere: [0xa9cbff, 0x8d8058, 1.4],
    sky: 0.96,
    skyPeak: 24,
    environment: 0.7,
    exposure: 0.7,
    haze: [0.0005, 0.0009, 0.9],
    hazeColors: [0x9dbbdd, 0xdfe6e8, 0xb9cbdc],
    air: [1.35, 1.38, 1.42],
    shafts: 0.00008,
    lamps: [0.12, 80, 0],
    beam: 0,
    windows: 0,
    glare: 0.45,
    rain: 0,
    snow: 0,
  },
  {
    id: 'mist',
    mist: true,
    name: 'Morning mist',
    autumn: .85,
    note: 'Fog sits in the valleys and the road is damp. Trust the pace notes.',
    wet: 0.3,
    grip: 0.98,
    sun: [0.298, 0.259, -0.919],
    sunColor: 0xffdcae,
    sunPower: 2.7,
    shadow: 0.9,
    hemisphere: [0xc9d6e8, 0x9a937f, 1.05],
    sky: 1,
    skyPeak: 4.5,
    environment: 0.62,
    exposure: 0.98,
    haze: [0.0078, 0.02, 0.985],
    hazeColors: [0xbcc6cc, 0xffe6c2, 0xc6cbcb],
    air: [0.95, 0.97, 1],
    shafts: 0.0008,
    lamps: [0.9, 70, 0],
    beam: 2,
    windows: 0.5,
    glare: 0.75,
    rain: 0,
    snow: 0,
  },
  {
    id: 'rain',
    name: 'Autumn rain',
    autumn: 1,
    note: 'Standing water and long braking distances. Be gentle with the pedals.',
    wet: 0.85,
    grip: 0.97,
    sun: [0.308, 0.788, -0.533],
    sunColor: 0xd3dde8,
    sunPower: 1.5,
    shadow: 0.55,
    hemisphere: [0xb4c2d2, 0x7d796c, 1.9],
    sky: 0.86,
    skyPeak: 0.75,
    environment: 0.85,
    exposure: 1.3,
    haze: [0.0021, 0.005, 0.97],
    hazeColors: [0x8e9398, 0x979b9e, 0x969ca0],
    air: [0.7, 0.74, 0.78],
    shafts: 0.0001,
    lamps: [0.85, 80, 0],
    beam: 1.6,
    windows: 1,
    glare: 0,
    rain: 1,
    snow: 0,
  },
  {
    id: 'night',
    night: true,
    name: 'Night stage',
    note: 'Moonlight, your lamp pod and the co-driver. Do not outdrive the beam.',
    wet: 0,
    grip: 1,
    sun: [0.438, 0.358, -0.824],
    sunColor: 0xb9c9f2,
    sunPower: 0.48,
    shadow: 0.95,
    hemisphere: [0x5c78b8, 0x2c3038, 0.34],
    sky: 0.16,
    skyPeak: 10.45,
    environment: 0.3,
    exposure: 1.12,
    haze: [0.0011, 0.0032, 0.94],
    hazeColors: [0x0a1020, 0x141d30, 0x101827],
    air: [0.1, 0.11, 0.14],
    shafts: 0.0004,
    lamps: [8, 240, 1],
    beam: 0.45,
    windows: 5,
    glare: 0.12,
    rain: 0,
    snow: 0,
  },
  {
    id: 'snow',
    name: 'First snow',
    note: 'Packed snow, studded tyres and ice where water runs over the road. Brake early.',
    wet: 0,
    grip: 1,
    sun: [0.733, 0.292, -0.615],
    sunColor: 0xffe2c0,
    sunPower: 3,
    clouds: 0.6,
    shadow: 0.95,
    hemisphere: [0xb9cdf0, 0xb8c0cc, 1.25],
    sky: 0.95,
    skyPeak: 9.7,
    environment: 0.6,
    exposure: 0.94,
    haze: [0.0027, 0.0075, 0.955],
    hazeColors: [0xb4c3d6, 0xffe7cc, 0xccd6e0],
    air: [1.15, 1.2, 1.28],
    shafts: 0.0002,
    lamps: [0.6, 80, 0],
    beam: 0.7,
    windows: 0.8,
    glare: 0.35,
    rain: 0,
    snow: 1,
  },
];

export const conditionById = (id) => CONDITIONS.find((c) => c.id === id) ?? CONDITIONS[0];

// The four choices a driver can mix, first value is the default.
export const MIX = [
  { key: 'time', name: 'Time', values: [['dusk', 'Golden hour'], ['day', 'Day'], ['night', 'Night']] },
  { key: 'fall', name: 'Sky', values: [['dry', 'Dry'], ['rain', 'Rain'], ['snow', 'Snow']] },
  { key: 'mist', name: 'Mist', values: [['clear', 'Clear'], ['mist', 'Mist']] },
  { key: 'road', name: 'Road', values: [['dry', 'Dry'], ['damp', 'Damp'], ['wet', 'Wet']] },
];
// The six weathers above as a mix. Rival times, medals, autopilot and records exist for these.
const PRESETS = {
  dusk: { time: 'dusk', fall: 'dry', mist: 'clear', road: 'dry' },
  day: { time: 'day', fall: 'dry', mist: 'clear', road: 'dry' },
  mist: { time: 'day', fall: 'dry', mist: 'mist', road: 'damp' },
  rain: { time: 'day', fall: 'rain', mist: 'clear', road: 'wet' },
  night: { time: 'night', fall: 'dry', mist: 'clear', road: 'dry' },
  snow: { time: 'day', fall: 'snow', mist: 'clear', road: 'dry' },
};
export const mixOf = (id) => ({ ...(PRESETS[id] ?? PRESETS.dusk) });
const WATER = { dry: 0, damp: 0.3, wet: 0.85 };
const scaled = (hex, k) => [16, 8, 0].reduce((out, shift) => out | (Math.min(255, Math.round(((hex >> shift) & 255) * k)) << shift), 0);
const blend = (a, b, t) => [16, 8, 0].reduce((out, shift) => out | (Math.round(((a >> shift) & 255) * (1 - t) + ((b >> shift) & 255) * t) << shift), 0);

// A weather from the four choices. One of the six above comes back as itself.
// Any other mix takes the `id` of the closest of the six that is no harder to
// drive, so its times are fair against that weather's rivals and records, and
// `look` names the baked sky that its light starts from.
export function mixWeather(mix) {
  const { time, fall, mist, road } = { ...PRESETS.dusk, ...mix };
  for (const [id, preset] of Object.entries(PRESETS))
    if (MIX.every(({ key }) => preset[key] === { time, fall, mist, road }[key])) return conditionById(id);
  const by = Object.fromEntries(CONDITIONS.map((c) => [c.id, c]));
  const night = time === 'night', misty = mist === 'mist', wet = WATER[road];
  const scored = fall === 'snow' ? 'snow' : road === 'wet' ? 'rain' : misty && road === 'damp' ? 'mist' : night ? 'night' : time;
  // The sun or moon must stay where the baked sky has it.
  const base = night ? by.night : fall === 'rain' ? by.rain : fall === 'snow' && time === 'day' ? by.snow : misty && time === 'day' ? by.mist : by[time];
  const c = { ...base, id: scored, look: base.id, night, mist: misty, wet, grip: by[scored].grip, rain: fall === 'rain' ? 1 : 0, snow: fall === 'snow' ? 1 : 0 };
  if (fall === 'rain' && base !== by.rain)
    // Cloud hides the moon and spreads what is left of its light.
    Object.assign(c, { sunPower: c.sunPower * 0.35, hemisphere: [c.hemisphere[0], c.hemisphere[1], c.hemisphere[2] * 1.25], sky: c.sky * 0.6, shadow: 0.5, glare: 0, clouds: undefined, autumn: 1,
      haze: [c.haze[0] * 1.8, c.haze[1] * 1.6, 0.97], air: c.air.map((v) => v * 0.75) });
  if (fall === 'rain' && time === 'dusk')
    Object.assign(c, { exposure: c.exposure * 0.8, sunPower: c.sunPower * 0.6, hemisphere: [c.hemisphere[0], c.hemisphere[1], c.hemisphere[2] * 0.7],
      hazeColors: c.hazeColors.map((hex) => scaled(hex, 0.72)), windows: 2.5 });
  if (fall === 'snow' && base !== by.snow)
    // White ground throws the sky's light back up.
    Object.assign(c, { hemisphere: [c.hemisphere[0], blend(c.hemisphere[1], night ? 0x5a6a90 : 0xd8d0c8, 0.7), c.hemisphere[2] * (night ? 1.5 : 1)],
      haze: [Math.max(c.haze[0], night ? 0.002 : 0.0027), Math.max(c.haze[1], 0.006), 0.955], glare: c.glare * 0.5, windows: Math.max(c.windows, 0.8) });
  if (misty && base !== by.mist)
    Object.assign(c, { haze: [Math.max(c.haze[0], 0.0078), Math.max(c.haze[1], 0.02), 0.985], shafts: 0.0008, beam: Math.max(c.beam, night ? 1.2 : 2),
      sunPower: c.sunPower * 0.6, glare: c.glare * 0.75, windows: Math.max(c.windows, 0.5),
      hazeColors: night ? c.hazeColors.map((hex) => scaled(hex, 1.6)) : c.hazeColors.map((hex, i) => blend(hex, by.mist.hazeColors[i], 0.55)) });
  const words = [MIX[0].values.find(([v]) => v === time)[1], fall !== 'dry' && fall, misty && 'mist', road !== 'dry' && fall !== 'rain' && road + ' road', fall === 'rain' && road !== 'wet' && road + ' road'].filter(Boolean);
  c.name = words.join(', ');
  c.note = `Timed against ${by[scored].name.toLowerCase()}: its rivals, medals and records.`;
  return c;
}
