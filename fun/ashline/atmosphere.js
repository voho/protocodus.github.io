// Time of day, weather and dynamic light over the battlefield. Everything here is presentation: the sky is a pure
// function of the sector seed and the simulation clock, so a paused frame holds still, a loaded save resumes under
// the same sky, and nothing touches the simulation or its random stream.
import { hash } from './terrain.js';

export const DAY_LENGTH = 720, WEATHER_BLOCK = 80;
const TAU = Math.PI * 2;
const clamp01 = value => Math.max(0, Math.min(1, value));
const smooth = value => { const t = clamp01(value); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;
const mixColor = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];

// Ambient light the finished battlefield is multiplied by, around one day. Night never falls below about 55%, so
// ivory and crimson armor stay readable without any lamp.
const SKY = [
  { at: 0, color: [255, 255, 252], night: 0 },
  { at: .34, color: [255, 250, 238], night: 0 },
  { at: .45, color: [255, 212, 188], night: .35 },
  { at: .54, color: [158, 158, 196], night: .85 },
  { at: .62, color: [134, 148, 196], night: 1 },
  { at: .80, color: [134, 148, 196], night: 1 },
  { at: .88, color: [186, 178, 204], night: .7 },
  { at: .94, color: [250, 222, 204], night: .25 },
  { at: 1, color: [255, 255, 252], night: 0 },
];

// Weather each environment can draw, with its share of the schedule. `clear` keeps the quiet base drift.
const CLIMATES = {
  ash: [['clear', .55], ['ashfall', .3], ['squall', .15]],
  jungle: [['clear', .45], ['rain', .35], ['storm', .2]],
  desert: [['clear', .6], ['dust', .25], ['sandstorm', .15]],
  tundra: [['clear', .35], ['snow', .45], ['blizzard', .2]],
};
// cloud: how much a front dims the ground; haze: colour and strength of the drifting veil. Veils stay thin so that
// weather never hides a unit.
export const WEATHER = {
  clear: { name: 'Clear', cloud: .1, haze: null, rain: 0, snow: 0, wind: .15 },
  ashfall: { name: 'Ashfall', cloud: .2, haze: ['#9a8e7d', .09], rain: 0, snow: 0, wind: .3 },
  squall: { name: 'Ash squall', cloud: .28, haze: ['#a08d72', .2], rain: 0, snow: 0, wind: 1 },
  rain: { name: 'Rain', cloud: .26, haze: ['#6d8286', .05], rain: .55, snow: 0, wind: .35 },
  storm: { name: 'Thunderstorm', cloud: .36, haze: ['#61757c', .08], rain: 1, snow: 0, wind: .8, lightning: true },
  dust: { name: 'Blowing dust', cloud: .12, haze: ['#c4a06c', .12], rain: 0, snow: 0, wind: .55 },
  sandstorm: { name: 'Sandstorm', cloud: .2, haze: ['#c9a26a', .24], rain: 0, snow: 0, wind: 1 },
  snow: { name: 'Snowfall', cloud: .2, haze: ['#b9c9d2', .05], rain: 0, snow: .55, wind: .25 },
  blizzard: { name: 'Blizzard', cloud: .28, haze: ['#c6d5de', .18], rain: 0, snow: 1, wind: 1 },
};

const seeds = new Map();
// Seeds of the current sector are looked up every frame; the string hash is worth keeping.
function seedOf(state, salt) {
  const key = `${state.seed}/${salt}`;
  let value = seeds.get(key);
  if (value === undefined) { if (seeds.size > 64) seeds.clear(); seeds.set(key, value = hash(key) / 4294967296); }
  return value;
}
function weatherOf(state, block) {
  // Every operation opens in clear air.
  if (block <= 0) return 'clear';
  const climate = CLIMATES[state.environment] || CLIMATES.ash;
  let roll = seedOf(state, `weather/${block}`);
  for (const [id, share] of climate) if ((roll -= share) < 0) return id;
  return climate[0][0];
}

const PHASES = [[.41, 'Day'], [.56, 'Dusk'], [.86, 'Night'], [.96, 'Dawn'], [2, 'Day']];
// Time of day and weather in words, such as "Night · Rain".
export function skyLabel(state, clock) {
  const sky = skyAt(state, clock);
  return `${PHASES.find(([until]) => sky.day < until)[1]} · ${sky.strength > .4 ? WEATHER[sky.weather].name : 'Clear'}`;
}

// The sky at one moment: { ambient: [r, g, b], night, weather, strength, cloud, wind, flash }.
export function skyAt(state, clock) {
  // An operation opens between morning and the last hour of daylight.
  const day = ((clock / DAY_LENGTH + seedOf(state, 'hour') * .36) % 1 + 1) % 1;
  let i = 1; while (SKY[i].at < day) i++;
  const from = SKY[i - 1], to = SKY[i], t = smooth((day - from.at) / (to.at - from.at));
  const ambient = mixColor(from.color, to.color, t), night = mix(from.night, to.night, t);
  const block = Math.floor(clock / WEATHER_BLOCK), inside = clock - block * WEATHER_BLOCK;
  const weather = weatherOf(state, block), definition = WEATHER[weather];
  // Fronts build and fade over ten seconds, except where the same weather continues.
  const enter = weatherOf(state, block - 1) === weather ? 1 : smooth(inside / 10);
  const leave = weatherOf(state, block + 1) === weather ? 1 : smooth((WEATHER_BLOCK - inside) / 10);
  const strength = Math.min(enter, leave);
  const sky = {
    day, ambient, night, weather, strength,
    cloud: mix(WEATHER.clear.cloud, definition.cloud, strength), wind: mix(WEATHER.clear.wind, definition.wind, strength), flash: 0,
  };
  const dim = 1 - sky.cloud * .32;
  for (let k = 0; k < 3; k++) ambient[k] *= dim;
  if (definition.lightning && strength > .5) sky.flash = lightningAt(state, clock) * strength;
  return sky;
}
const FLASH_SPAN = 7;
// The moment lightning strikes in a seven-second span, or null for a quiet one. Thunder follows the same moment.
export function strikeTime(state, span) {
  const roll = seedOf(state, `strike/${span}`);
  return roll < .55 ? span * FLASH_SPAN + roll / .55 * (FLASH_SPAN - 1) : null;
}
export const strikeSpan = clock => Math.floor(clock / FLASH_SPAN);
function lightningAt(state, clock) {
  const at = strikeTime(state, strikeSpan(clock));
  if (at === null) return 0;
  const age = clock - at;
  if (age < 0 || age > .5) return 0;
  // Two quick strokes, the second weaker.
  return Math.max(Math.exp(-age * 16), age > .14 ? Math.exp(-(age - .14) * 11) * .7 : 0);
}

const noise = (x, y, seed = 0) => { const v = Math.sin(x * 127.1 + y * 311.7 + seed * 73.13) * 43758.5453; return v - Math.floor(v); };
function canvasOf(width, height) { const c = document.createElement('canvas'); c.width = width; c.height = height; return c; }

// Soft tileable value noise as white with varying alpha; tinted and scaled for cloud shadows and blowing veils.
function cloudTile(size, color, threshold, softness, octaves) {
  const c = canvasOf(size, size), g = c.getContext('2d'), image = g.createImageData(size, size), data = image.data;
  const value = (x, y, cells, seed) => {
    const fx = x / size * cells, fy = y / size * cells, ix = Math.floor(fx), iy = Math.floor(fy);
    const u = smooth(fx - ix), v = smooth(fy - iy), at = (a, b) => noise((a + cells) % cells, (b + cells) % cells, seed);
    return mix(mix(at(ix, iy), at(ix + 1, iy), u), mix(at(ix, iy + 1), at(ix + 1, iy + 1), u), v);
  };
  for (let y = 0, p = 0; y < size; y++) for (let x = 0; x < size; x++, p += 4) {
    let sum = 0, weight = 0;
    for (const [cells, share, stretch] of octaves) { sum += value(x, y * stretch, cells, cells) * share; weight += share; }
    data[p] = color[0]; data[p + 1] = color[1]; data[p + 2] = color[2];
    data[p + 3] = 255 * smooth((sum / weight - threshold) / softness);
  }
  g.putImageData(image, 0, 0);
  return c;
}

const LIGHT_SIZE = 64, LIGHT_SCALE = 1 / 4, LIGHT_LIMIT = 900;

// Collects light sources in world pixels during a frame, then composites them over the finished battlefield.
// The light map is a quarter of the CSS resolution: light is soft, and the frame pays two scaled copies.
export class Atmosphere {
  constructor() {
    this.sprites = new Map(); this.lights = []; this.sky = null; this.enabled = true;
    this.map = canvasOf(1, 1); this.glow = canvasOf(1, 1); this.veil = canvasOf(1, 1);
  }
  release() {
    for (const c of [...this.sprites.values(), this.map, this.glow, this.veil]) c.width = c.height = 1;
    this.sprites.clear(); this.shadowTile = this.veilTile = null;
  }
  begin(state, clock, reducedMotion) {
    this.lights.length = 0;
    this.sky = this.enabled ? skyAt(state, clock) : null;
    if (this.sky && reducedMotion) this.sky.flash = 0;
  }
  get night() { return this.sky?.night ?? 0; }
  // A pool of light: position and radius in world pixels, colour [r, g, b], strength 0..1. `lamp` lights only
  // matter after dark and are skipped by day.
  add(x, y, radius, color, strength, lamp = true) {
    if (!this.sky || this.lights.length >= LIGHT_LIMIT) return;
    if (lamp) strength *= this.sky.night;
    if (strength > .02) this.lights.push({ x, y, radius, color, strength, angle: null });
  }
  // A headlight cone from a vehicle's nose.
  beam(x, y, radius, angle, color, strength) {
    if (!this.sky || this.lights.length >= LIGHT_LIMIT) return;
    strength *= this.sky.night;
    if (strength > .02) this.lights.push({ x, y, radius, color, strength, angle });
  }
  lightSprite(color, cone) {
    const key = `${cone ? 'cone' : 'pool'}:${color}`;
    let c = this.sprites.get(key);
    if (c) return c;
    const size = LIGHT_SIZE, half = size / 2, [r, g, b] = color;
    c = canvasOf(size, size);
    const x = c.getContext('2d'), image = x.createImageData(size, size), data = image.data;
    for (let j = 0, p = 0; j < size; j++) for (let i = 0; i < size; i++, p += 4) {
      const dx = (i + .5 - half) / half, dy = (j + .5 - half) / half;
      let a;
      if (cone) {
        // The apex sits at the left edge; the beam opens to the right.
        const along = (dx + 1) / 2, across = Math.abs(dy) / (.12 + along * .75);
        a = along <= 0 ? 0 : smooth(1 - across) * (1 - along) ** 1.3 * Math.min(1, along * 7);
      } else a = Math.max(0, 1 - Math.hypot(dx, dy)) ** 2;
      data[p] = r; data[p + 1] = g; data[p + 2] = b; data[p + 3] = a * 255;
    }
    x.putImageData(image, 0, 0);
    this.sprites.set(key, c);
    return c;
  }

  // Lights the battlefield drawn so far. left/top are the map origin and zoom the pixels per tile, in CSS pixels.
  composite(ctx, width, height, dpr, left, top, zoom, clock) {
    const sky = this.sky;
    if (!sky) return;
    const w = Math.max(1, Math.ceil(width * LIGHT_SCALE)), h = Math.max(1, Math.ceil(height * LIGHT_SCALE));
    for (const c of [this.map, this.glow]) if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    const lit = this.lights.length > 0, g = this.glow.getContext('2d'), m = this.map.getContext('2d'), k = zoom / 32 * LIGHT_SCALE;
    if (lit) {
      g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
      g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
      g.globalCompositeOperation = 'lighter';
      const ox = left * LIGHT_SCALE, oy = top * LIGHT_SCALE;
      for (const light of this.lights) {
        const x = ox + light.x * k, y = oy + light.y * k, r = light.radius * k;
        if (x + r * 2 < 0 || y + r * 2 < 0 || x - r * 2 > w || y - r * 2 > h) continue;
        g.globalAlpha = Math.min(1, light.strength);
        if (light.angle === null) g.drawImage(this.lightSprite(light.color, false), x - r, y - r * .82, r * 2, r * 1.64);
        else {
          const cos = Math.cos(light.angle), sin = Math.sin(light.angle);
          g.setTransform(cos, sin, -sin, cos, x, y);
          g.drawImage(this.lightSprite(light.color, true), 0, -r * .5, r, r);
          g.setTransform(1, 0, 0, 1, 0, 0);
        }
      }
    }
    const flash = sky.flash * 90, [r, gr, b] = sky.ambient;
    m.setTransform(1, 0, 0, 1, 0, 0); m.globalCompositeOperation = 'source-over'; m.globalAlpha = 1;
    m.fillStyle = `rgb(${Math.min(255, r + flash) | 0},${Math.min(255, gr + flash) | 0},${Math.min(255, b + flash) | 0})`;
    m.fillRect(0, 0, w, h);
    // Cloud shadows drift over the ground with the wind, anchored to the world rather than the screen.
    this.shadowTile ||= cloudTile(128, [8, 14, 24], .46, .3, [[3, 1, 1], [7, .4, 1], [13, .16, 1]]);
    const tile = 46 * zoom * LIGHT_SCALE, drift = clock * zoom * LIGHT_SCALE;
    this.tile(m, this.shadowTile, tile, left * LIGHT_SCALE + drift * .55, top * LIGHT_SCALE + drift * .22, w, h, sky.cloud * (1 - sky.night * .5));
    if (lit) { m.globalCompositeOperation = 'lighter'; m.drawImage(this.glow, 0, 0); }
    ctx.save(); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'low';
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'multiply'; ctx.drawImage(this.map, 0, 0, w / LIGHT_SCALE, h / LIGHT_SCALE);
    if (lit) { ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = .12 + sky.night * .1; ctx.drawImage(this.glow, 0, 0, w / LIGHT_SCALE, h / LIGHT_SCALE); }
    ctx.restore();
  }
  // A repeating pattern rather than tiled copies, whose filtered edges would leave seams.
  tile(ctx, image, size, x, y, w, h, alpha) {
    if (alpha <= .01) return;
    const pattern = image.pattern ||= ctx.createPattern(image, 'repeat'), k = size / image.width;
    pattern.setTransform(new DOMMatrix([k, 0, 0, k, (x % size + size) % size, (y % size + size) % size]));
    ctx.globalAlpha = alpha; ctx.fillStyle = pattern; ctx.fillRect(0, 0, w, h); ctx.globalAlpha = 1;
  }

  // Falling ash, rain, snow and blowing veils in CSS pixels, over ground in current vision only: `seen(x, y)` tests
  // a screen point. Every mote is a function of the clock and camera. Reduced motion leaves all of it out.
  weather(ctx, width, height, view, clock, environment, seen) {
    const sky = this.sky ?? { weather: 'clear', strength: 0 }, front = WEATHER[sky.weather], strength = sky.strength;
    const w = width + 40, h = height + 40, area = Math.min(1.6, width * height / 1300000);
    const panX = view.x * view.zoom, panY = view.y * view.zoom;
    // Gusts integrate analytically, so the drift never jumps when the clock does.
    const gust = 12 * clock - 9 * Math.cos(clock * .21) / .21 - 5 * Math.cos(clock * .53 + 1.7) / .53;
    const wrap = (value, span) => (value % span + span) % span - 20;
    ctx.save();
    if (front.haze && strength > .02) {
      // Two veils at different heights slide past each other, which reads as depth without hiding the ground.
      this.veilTile ||= cloudTile(192, [255, 255, 255], .3, .5, [[2, .7, 2], [5, .6, 2], [11, .25, 2]]);
      const [color, alpha] = front.haze, tinted = this.tinted(color);
      // Both are soft, so they share a quarter-size canvas and cost the frame one scaled copy.
      const k = LIGHT_SCALE, vw = Math.max(1, Math.ceil(width * k)), vh = Math.max(1, Math.ceil(height * k)), v = this.veil.getContext('2d');
      if (this.veil.width !== vw || this.veil.height !== vh) { this.veil.width = vw; this.veil.height = vh; } else v.clearRect(0, 0, vw, vh);
      this.tile(v, tinted, 820 * k, (clock * (60 + 240 * front.wind) - panX) * k, (clock * 24 - panY) * k, vw, vh, alpha * strength);
      this.tile(v, tinted, 1240 * k, (clock * (90 + 380 * front.wind) - panX * 1.15 + 300) * k, (clock * 38 - panY * 1.15) * k, vw, vh, alpha * strength * .8);
      ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'low';
      ctx.drawImage(this.veil, 0, 0, vw / k, vh / k);
    }
    const drops = (count, color, alpha, line, place) => {
      ctx.beginPath();
      for (let i = 0; i < count; i++) place(i);
      ctx.globalAlpha = alpha;
      if (line) { ctx.strokeStyle = color; ctx.lineWidth = line; ctx.stroke(); } else { ctx.fillStyle = color; ctx.fill(); }
    };
    if (front.rain && strength > .02) {
      const slant = 90 + 190 * front.wind;
      for (const [share, speed, length, alpha, weight] of [[.6, 980, 15, .24, .9], [.4, 1320, 24, .34, 1.2]])
        drops(Math.round(900 * area * front.rain * strength * share), '#b9d2d8', alpha, weight, i => {
          const seed = i + share * 1000, pace = speed * (.85 + noise(seed, 9) * .3);
          const x = wrap(noise(seed, 3, 17) * w + clock * slant - panX, w), y = wrap(noise(seed, 5, 19) * h + clock * pace - panY, h);
          if (seen(x, y)) { ctx.moveTo(x, y); ctx.lineTo(x - length * slant / speed, y - length); }
        });
      // Splashes sit still on the ground for a moment each.
      drops(Math.round(260 * area * front.rain * strength), '#c4dbe0', .3, .8, i => {
        const beat = clock * 2.2 + noise(i, 2) , cycle = Math.floor(beat), age = beat - cycle;
        const x = wrap(noise(i, cycle % 997, 31) * w - panX, w), y = wrap(noise(i, cycle % 997, 37) * h - panY, h), r = 1 + age * 3.4;
        if (age < .55 && seen(x, y)) { ctx.moveTo(x + r, y); ctx.ellipse(x, y, r, r * .5, 0, 0, TAU); }
      });
    }
    if (front.snow && strength > .02) {
      const blow = 26 + 250 * front.wind;
      for (const [share, fall, size, alpha] of [[.5, 34, 1.1, .42], [.33, 52, 1.6, .5], [.17, 78, 2.3, .55]])
        drops(Math.round(760 * area * front.snow * strength * share), '#e6eff3', alpha, 0, i => {
          const seed = i + size * 1000, phase = noise(seed, 7) * TAU;
          const x = wrap(noise(seed, 3, 17) * w + clock * blow * (.6 + size * .3) + Math.sin(clock * 1.1 + phase) * 9 - panX, w);
          const y = wrap(noise(seed, 5, 19) * h + clock * fall * (1 + front.wind) - panY, h);
          if (seen(x, y)) { ctx.moveTo(x + size, y); ctx.arc(x, y, size * .7, 0, TAU); }
        });
    }
    // The quiet base drift: ash everywhere, leaf-green spores over jungle, sand over dunes, frost over tundra.
    const color = { jungle: '#c9d3a2', desert: '#e0c491', tundra: '#dfe9ee' }[environment] || '#dccfb8';
    // Wind-driven grit joins the drift as short streaks; a front only fades it, so motes never change speed.
    const grit = ['ashfall', 'squall', 'dust', 'sandstorm'].includes(sky.weather) ? strength : 0, blow = 260 * front.wind;
    const count = Math.min(110, width * height / 13000);
    let first = 0;
    for (const [share, depth, parallax, fall, size, alpha] of [[.5, .45, .92, 7, .9, .16], [.32, .75, 1, 12, 1.3, .22], [.18, 1, 1.1, 19, 1.9, .28]]) {
      const n = Math.round(count * share), offset = first;
      const motes = (total, salt, opacity, speed, length) => drops(total, color, opacity, 0, i => {
        const seed = offset + i + salt, phase = noise(seed, 7, 23) * 6.283;
        const x = wrap(noise(seed, 3, 17) * w + (gust + clock * speed) * depth - panX * parallax + Math.sin(clock * .9 + phase) * 6, w);
        const y = wrap(noise(seed, 5, 19) * h + clock * fall - panY * parallax, h);
        if (seen(x, y)) ctx.rect(x, y, length, size * .6);
      });
      motes(n, 0, alpha, 0, size);
      if (grit > .02) motes(n * 3, 5000, alpha * 1.3 * grit, blow, size * (1 + front.wind * 7));
      first += n;
    }
    ctx.restore();
  }
  tinted(color) {
    const key = `veil:${color}`;
    let c = this.sprites.get(key);
    if (!c) {
      c = canvasOf(this.veilTile.width, this.veilTile.height);
      const g = c.getContext('2d'); g.drawImage(this.veilTile, 0, 0);
      g.globalCompositeOperation = 'source-in'; g.fillStyle = color; g.fillRect(0, 0, c.width, c.height);
      this.sprites.set(key, c);
    }
    return c;
  }
}
