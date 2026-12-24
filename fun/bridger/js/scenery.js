/* Painted scenery, a river in motion and banks traced from the same
   ground profile the bridge and vehicles stand on. */
import { createRng } from '../../shared/rng.js';

import { image, ready } from './art.js';
import { mix, rgba } from './flora.js';
import { drawStormVeil } from './weather.js';
import { paintFarBank, paintNearBank, waterfallAt, drawWaterfall, drawRiverLife, settleRiver } from './terrain.js';

const ROCK_TILE = 7; // metres of bank one rock texture tile covers

/* Each river gets one of these worlds from its seed. */
export const THEMES = {
  // Skyline rows are fractions of the painting height, for the panorama
  // and for its narrow landmark crop. skyAlign selects that landmark.
  valley: {
    ambient: ['clouds', 'raptors'],
    name: 'Valley', ui: 'light', sky: 'sky-valley', skyline: [0.46, 0.46], skyAlign: 0.1, skyTop: '#549ce9', rock: 'rock-valley',
    rockColor: '#929185', tint: '#9f9a7457', surface: ['#b7ba91', '#858a72'], depth: '#364a4d',
    subsoil: '#b58c5f', bedrock: '#30454b',
    water: { surface: '#79a8b2', deep: '#285261', glint: '#f2f5dc' },
    road: '#42464a', grid: 'rgba(37, 55, 68, 0.55)',
    flora: {
      tall: ['broadleaf', 'spruce', 'broadleaf'], low: ['bush', 'boulder', 'tuft', 'bush'], tuft: 'tuft', cap: ['#3d5a30', '#6f8e3c', '#aab955'], capStyle: 'grass',
      leaf: ['#2f4a2b', '#4d7236', '#7f9c45', '#bcc266'], bark: ['#6d4f38', '#a17c58'], stone: ['#565d5c', '#8f9183', '#cfc9b2'], bloom: ['#fff3ad', '#f7f2e6', '#d98fc4'],
    },
    night: '',
  },
  mesa: {
    ambient: ['stars', 'dust'],
    name: 'Mesa', ui: 'dark', sky: 'sky-mesa', skyline: [0.52, 0.57], skyAlign: 0.98, skyTop: '#2a2c63', rock: 'rock-mesa',
    rockColor: '#916775', tint: '#725e795c', surface: ['#daaa96', '#997b86'], depth: '#3c3047',
    subsoil: '#bd765e', bedrock: '#382d46',
    water: { surface: '#a98f9c', deep: '#443a57', glint: '#ffe0c9' },
    road: '#443b47', grid: 'rgba(249, 238, 227, 0.57)',
    flora: {
      tall: ['cactus', 'cactus'], low: ['shrub', 'boulder', 'shrub'], tuft: 'shrub', cap: ['#7c5a66', '#b98583', '#e6b9a0'], capStyle: 'sand',
      leaf: ['#3d3a48', '#5d5a54', '#8d8460', '#c4a977'], bark: ['#5d434a', '#8d6a66'], stone: ['#5b3f52', '#96636a', '#d79a8b'], height: 4,
    },
    night: 'rgba(48, 34, 76, 0.24)',
  },
  snow: {
    ambient: ['clouds', 'snow'],
    name: 'Snow', ui: 'light', sky: 'sky-snow', skyline: [0.41, 0.39], skyAlign: 0.05, skyTop: '#5e8fe2', rock: 'rock-snow',
    rockColor: '#90aab2', tint: '#b8d7df49', surface: ['#fff9e9', '#cadce0'], depth: '#314758',
    subsoil: '#9cc1cc', bedrock: '#293e57',
    water: { surface: '#8fbfc8', deep: '#2e5068', glint: '#fff9e9' },
    road: '#454e56', grid: 'rgba(32, 55, 77, 0.55)',
    flora: {
      tall: ['spruce', 'spruce'], low: ['boulder', 'bush', 'boulder'], tuft: 'tuft', cap: ['#a9c5d6', '#e3eff5', '#ffffff'], capStyle: 'snow',
      leaf: ['#27424c', '#3e6163', '#648784', '#a9c4c2'], bark: ['#4d4640', '#7d6f62'], stone: ['#4f6475', '#8ba0ac', '#dbe6ea'], snow: '#f6fbfd',
    },
    night: '',
  },
  night: {
    ambient: ['stars', 'shooting', 'fireflies'],
    name: 'Night', ui: 'dark', sky: 'sky-night', skyline: [0.46, 0.48], skyAlign: 0.91, skyTop: '#002c42', rock: 'rock-night',
    rockColor: '#495569', tint: '#42616d5c', surface: ['#91a6b0', '#596e7a'], depth: '#142333',
    subsoil: '#667494', bedrock: '#212437',
    water: { surface: '#557b8c', deep: '#172b41', glint: '#e4eedf' },
    road: '#293540', grid: 'rgba(221, 239, 240, 0.54)',
    flora: {
      tall: ['spruce', 'spruce', 'broadleaf'], low: ['bush', 'boulder', 'fern'], tuft: 'tuft', cap: ['#2b4a50', '#4f7570', '#8fae9e'], capStyle: 'grass',
      leaf: ['#1d3540', '#2f5257', '#4c7570', '#86a694'], bark: ['#3c3f4a', '#666a73'], stone: ['#364352', '#64748a', '#a6b6c4'],
    },
    night: 'rgba(10, 26, 58, 0.36)',
  },
  forest: {
    ambient: ['birds', 'leaves'],
    name: 'Forest', ui: 'light', sky: 'sky-forest', skyline: [0.44, 0.41], skyAlign: 0.11, skyTop: '#6893ab', rock: 'rock-forest',
    rockColor: '#6f7a62', tint: '#82936460', surface: ['#b1b480', '#788864'], depth: '#273d3b',
    subsoil: '#9b7350', bedrock: '#273d3e',
    water: { surface: '#76a598', deep: '#274a4a', glint: '#eef5d4' },
    road: '#3c4542', grid: 'rgba(30, 52, 56, 0.55)',
    flora: {
      tall: ['broadleaf', 'spruce', 'broadleaf', 'spruce'], low: ['fern', 'bush', 'fern', 'boulder'], tuft: 'tuft', cap: ['#2f4f2b', '#5d7f37', '#a0ad4d'], capStyle: 'grass',
      leaf: ['#234028', '#3f6532', '#6f8d3e', '#b6b957'], bark: ['#6d4f38', '#a17c58'], stone: ['#565d5c', '#8f9183', '#cfc9b2'], bloom: ['#ffffff', '#f4e08a'], height: 5.2,
    },
    night: '',
  },
  sandstone: {
    ambient: ['clouds', 'raptors'],
    name: 'Sandstone', ui: 'light', sky: 'sky-sandstone', skyline: [0.38, 0.35], skyAlign: 0.035, skyTop: '#6aa7f1', rock: 'rock-sandstone',
    rockColor: '#b17967', tint: '#cbab915e', surface: ['#eec6a5', '#b78873'], depth: '#563f44',
    subsoil: '#c67c57', bedrock: '#633e42',
    water: { surface: '#80b0ad', deep: '#365c64', glint: '#fff0d5' },
    road: '#4c4242', grid: 'rgba(66, 45, 55, 0.55)',
    flora: {
      tall: ['spruce', 'broadleaf'], low: ['shrub', 'boulder', 'shrub', 'bush'], tuft: 'shrub', cap: ['#a9684f', '#d59a74', '#f3cfa6'], capStyle: 'sand',
      leaf: ['#4b5138', '#6d7446', '#99995a', '#cbbf7c'], bark: ['#7a5142', '#b08064'], stone: ['#8a4f42', '#c0755b', '#ecb08c'], height: 3.4,
    },
    night: '',
  },
  dunes: {
    ambient: ['stars', 'shooting', 'dust'],
    name: 'Night desert', ui: 'dark', sky: 'sky-dunes', skyline: [0.51, 0.52], skyAlign: 0.23, skyTop: '#002d4c', rock: 'rock-dunes',
    rockColor: '#706077', tint: '#38476b92', surface: ['#b1a5b8', '#796c87'], depth: '#302d49',
    subsoil: '#927395', bedrock: '#333046',
    water: { surface: '#777c9f', deep: '#30334f', glint: '#f5e6d8' },
    road: '#363343', grid: 'rgba(235, 232, 250, 0.55)',
    flora: {
      tall: ['cactus'], low: ['shrub', 'boulder', 'shrub'], tuft: 'shrub', cap: ['#5d567c', '#8c82a4', '#c4b8cf'], capStyle: 'sand',
      leaf: ['#2f3350', '#4a4f68', '#6f7485', '#a5a4b0'], bark: ['#463f58', '#6f6480'], stone: ['#403c5c', '#6f688c', '#b0a5bf'], height: 4.4,
    },
    night: 'rgba(28, 28, 72, 0.36)',
  },
  city: {
    ambient: ['stars', 'plane'],
    name: 'Night city', ui: 'dark', sky: 'sky-city', skyline: [0.52, 0.51], skyAlign: 0.93, skyTop: '#072455', rock: 'rock-city',
    rockColor: '#50596a', tint: '#273c5c91', surface: ['#9baab4', '#64778b'], depth: '#172335',
    subsoil: '#947a69', bedrock: '#2a3547',
    water: { surface: '#697b95', deep: '#213047', glint: '#ffd6a8' },
    road: '#333e4b', grid: 'rgba(232, 237, 247, 0.55)',
    flora: {
      tall: ['broadleaf'], low: ['hedge', 'hedge', 'bush'], tuft: 'tuft', cap: ['#3e5a58', '#647f74', '#9aab8b'], capStyle: 'grass',
      leaf: ['#1f3a3a', '#355553', '#557666', '#93a67b'], bark: ['#3d3a45', '#6a646d'], stone: ['#3b4859', '#6e7c90', '#aab6c2'], lamps: true, height: 4.6,
    },
    night: 'rgba(14, 26, 62, 0.34)',
  },
  desert: {
    ambient: ['birds', 'dust'],
    name: 'Desert', ui: 'light', sky: 'sky-desert', skyline: [0.43, 0.42], skyAlign: 0.97, skyTop: '#67dde3', rock: 'rock-dunes',
    rockColor: '#ad8a70', tint: '#edb17e52', surface: ['#eed0a4', '#b89879'], depth: '#55454e',
    subsoil: '#cc904d', bedrock: '#573e42',
    water: { surface: '#72a6a9', deep: '#23495a', glint: '#fff1da' },
    road: '#4b4244', grid: 'rgba(58, 44, 49, 0.55)',
    flora: {
      tall: ['cactus', 'cactus'], low: ['shrub', 'boulder', 'shrub', 'cactus'], tuft: 'shrub', cap: ['#c4935f', '#e6bd86', '#fbe2b4'], capStyle: 'sand',
      leaf: ['#35572f', '#5a7f3d', '#8ba550', '#c6c77e'], bark: ['#7c5a3e', '#b28a5f'], stone: ['#8b5d45', '#c08a62', '#efc793'], height: 4.6,
    },
    night: '',
  },
  meadow: {
    ambient: ['clouds', 'butterflies'],
    name: 'Meadow', ui: 'light', sky: 'sky-meadow', skyline: [0.49, 0.49], skyAlign: 0.03, skyTop: '#51a6f9', rock: 'rock-forest',
    rockColor: '#647759', tint: '#8a9b6b4d', surface: ['#a9be7b', '#71855c'], depth: '#263d40',
    subsoil: '#a17b4f', bedrock: '#374347',
    water: { surface: '#77aba5', deep: '#244a56', glint: '#fffbe0' },
    road: '#454844', grid: 'rgba(34, 61, 68, 0.55)',
    flora: {
      tall: ['broadleaf', 'broadleaf'], low: ['bush', 'tuft', 'tuft', 'bush'], tuft: 'tuft', cap: ['#446b2d', '#7da53a', '#bfcd58'], capStyle: 'grass',
      leaf: ['#36592c', '#5c8a35', '#93b344', '#d2d568'], bark: ['#6d4f38', '#a17c58'], stone: ['#565d5c', '#8f9183', '#cfc9b2'], bloom: ['#ff8f8f', '#fff3ad', '#d8a5ef', '#ffffff'], height: 5.4,
    },
    night: '',
  },
  'tropical-island': {
    ambient: ['clouds', 'birds'],
    name: 'Tropical Island', ui: 'light', sky: 'sky-island', skyline: [0.49, 0.44], skyAlign: 0.95, skyTop: '#47a5fc', rock: 'rock-snow',
    rockColor: '#b8a58b', tint: '#edd7ad7a', surface: ['#f4dfaf', '#b4a389'], depth: '#2c4c58',
    subsoil: '#d1a584', bedrock: '#31464e',
    water: { surface: '#52c7bb', deep: '#195b70', glint: '#f2fff6' },
    road: '#454b51', grid: 'rgba(32, 57, 65, 0.55)',
    flora: {
      tall: ['palm', 'palm', 'palm'], low: ['fern', 'bush', 'boulder', 'fern'], tuft: 'tuft', cap: ['#dcbf8b', '#f2dcae', '#fff3d6'], capStyle: 'sand',
      leaf: ['#1f5a3c', '#3a8a48', '#76b44d', '#cbd968'], bark: ['#7d5f42', '#b8966c'], stone: ['#7e7565', '#b9ab90', '#f0e2c0'], bloom: ['#ff7d6e', '#ffd166', '#ff9ecf'], height: 6.4,
    },
    night: '',
  },
  jungle: {
    ambient: ['fireflies'],
    name: 'Jungle', ui: 'light', sky: 'sky-jungle', skyline: [0.38, 0.40], skyAlign: 0.16, skyTop: '#c3efdd', rock: 'rock-forest',
    rockColor: '#556350', tint: '#637f415e', surface: ['#899d64', '#627454'], depth: '#1c3533',
    subsoil: '#a47353', bedrock: '#283c38',
    water: { surface: '#688e77', deep: '#1f4544', glint: '#e5efd0' },
    road: '#363f39', grid: 'rgba(25, 55, 54, 0.57)',
    flora: {
      tall: ['palm', 'broadleaf', 'palm'], low: ['fern', 'fern', 'bush'], tuft: 'tuft', cap: ['#274d2a', '#4d7f35', '#97ae48'], capStyle: 'grass',
      leaf: ['#1c4229', '#2f6b35', '#62963f', '#adbf55'], bark: ['#5a4631', '#8b6f4c'], stone: ['#4a5748', '#7e8a6c', '#bfc39c'], bloom: ['#ff8a5c', '#ffd166', '#e874b0'], height: 6.6,
    },
    night: '',
  },
  'canadian-forest': {
    ambient: ['birds', 'leaves'],
    name: 'Canadian Forest with a Lake', ui: 'light', sky: 'sky-lake', skyline: [0.45, 0.47], skyAlign: 0.88, skyTop: '#6da8fa', rock: 'rock-valley',
    rockColor: '#838b8a', tint: '#89958b42', surface: ['#b2b9a2', '#889483'], depth: '#243a46',
    subsoil: '#a98a87', bedrock: '#394752',
    water: { surface: '#7aa2b3', deep: '#224555', glint: '#f0f8f7' },
    road: '#41464b', grid: 'rgba(31, 50, 63, 0.55)',
    flora: {
      tall: ['spruce', 'spruce', 'spruce'], low: ['bush', 'reed', 'boulder', 'fern'], tuft: 'reed', cap: ['#345441', '#66864f', '#a5ae66'], capStyle: 'grass',
      leaf: ['#21413a', '#37604a', '#5f8655', '#a5b068'], bark: ['#5f4a3a', '#927359'], stone: ['#55606a', '#8b949b', '#cfd3d0'], height: 6.6,
    },
    night: '',
  },
};
export const THEME_IDS = Object.keys(THEMES);

export function buildScenery(mission) {
  const rng = createRng(`${mission.seed}:far-bank`);
  const phase = rng.next() * Math.PI * 2, bend = rng.range(38, 62) / 100;
  // The distant shore runs near road level, even when the river is deep.
  const shoreDepth = Math.min(0.85, -mission.water * 0.18);
  const farBank = (x) => {
    const across = Math.max(0, Math.min(1, (x - mission.left) / (mission.right - mission.left)));
    const down = across < bend ? across / bend : (1 - across) / (1 - bend);
    const bowl = down * down * (3 - 2 * down);
    return 0.5 - shoreDepth * bowl + 0.33 * Math.sin(x * 0.6 + phase) + 0.12 * Math.sin(x * 1.7 + phase);
  };
  return {
    farBank, backdropFloor: -shoreDepth, phase, storm: mission.hazard?.kind === 'wind',
    falls: waterfallAt(mission, mission.seed), life: settleRiver(mission, mission.seed),
  };
}

/* The rock texture as a pattern pinned to the world, so it doesn't slide
   when the screen is resized. */
function rockPattern(ctx, theme) {
  const rock = image(theme.rock);
  if (!ready(rock)) return null;
  if (!theme.pattern) {
    let tile = rock;
    if (theme.tint) {
      tile = document.createElement('canvas');
      tile.width = rock.width; tile.height = rock.height;
      const c = tile.getContext('2d');
      c.drawImage(rock, 0, 0);
      c.fillStyle = theme.tint;
      c.fillRect(0, 0, tile.width, tile.height);
    }
    theme.pattern = ctx.createPattern(tile, 'repeat');
  }
  return theme.pattern;
}

function rockFill(ctx, view, theme, size = 1) {
  const pattern = rockPattern(ctx, theme);
  if (!pattern) return theme.rockColor;
  const k = ROCK_TILE * size * view.scale / image(theme.rock).width;
  pattern.setTransform(new DOMMatrix().translate(view.sx(0), view.sy(0)).scale(k));
  return pattern;
}

/* Raster once in device pixels, and only the rows where the paint is visible.
   The camera has a wide view and one or two closer ones; keep their paintings
   so moving between them costs nothing. */
const KEPT_VIEWS = 3;
function rasterCache(ctx, view, scenery, theme) {
  const { width, height } = ctx.canvas, rasters = scenery.rasters ??= new Map();
  let cache = rasters.get(view);
  if (!cache || cache.theme !== theme || cache.width !== width || cache.height !== height) {
    cache = { view, theme, width, height, ratio: view.pixels || ctx.getTransform().a, quality: ctx.imageSmoothingQuality };
    rasters.delete(view);
    if (rasters.size >= KEPT_VIEWS) {
      // The wide view is the first one painted and the one always needed.
      const [, second] = rasters.keys();
      rasters.delete(second);
    }
    rasters.set(view, cache);
  }
  return cache;
}

function makeLayer(cache, top, bottom) {
  const y = Math.max(0, Math.floor(top * cache.ratio));
  const canvas = document.createElement('canvas');
  canvas.width = cache.width;
  canvas.height = Math.max(1, Math.min(cache.height, Math.ceil(bottom * cache.ratio)) - y);
  const c = canvas.getContext('2d');
  c.setTransform(cache.ratio, 0, 0, cache.ratio, 0, -y);
  c.imageSmoothingQuality = cache.quality;
  return { canvas, ctx: c, y: y / cache.ratio, w: canvas.width / cache.ratio, h: canvas.height / cache.ratio };
}

function blit(ctx, layer) {
  ctx.drawImage(layer.canvas, 0, layer.y, layer.w, layer.h);
}

/* Position the undistorted ridge against the road, keeping the painted
   landmark visible in the narrower portrait crop. */
export function backdropBounds(view, scenery, theme, sky, pixelRatio = 1) {
  const aspect = sky.width / sky.height;
  const floor = view.sy(scenery.backdropFloor) + 2, deck = view.sy(0);
  const narrow = Math.max(0, Math.min(1, 2 - view.width / deck));
  const [panorama, portrait] = theme.skyline;
  const ridge = panorama + (portrait - panorama) * narrow;
  const horizon = deck * 0.54;
  // Cover the width, the sky above the ridge, and the strip down to the
  // far bank. Extra painted foreground can extend behind the playable land.
  const cover = Math.max(view.width / aspect, floor);
  // A tall portrait sky shows more of the painting vertically. Keep its
  // detail sharp instead of enlarging the whole forest to place one ridge.
  const detailHeight = sky.height * (0.55 + 0.45 / pixelRatio);
  const h = Math.min(Math.max(cover, detailHeight), Math.max(view.width / aspect, horizon / ridge, (floor - horizon) / (1 - ridge)));
  const w = h * aspect;
  const y = Math.max(floor - h, Math.min(0, horizon - h * ridge));
  return { x: (view.width - w) * theme.skyAlign, y, w, h };
}

export function drawBackdrop(ctx, view, scenery, theme) {
  const { width, height } = view;
  const sky = image(theme.sky);
  ctx.fillStyle = theme.skyTop;
  if (!ready(sky)) {
    ctx.fillRect(0, 0, width, height);
    return;
  }
  const cache = rasterCache(ctx, view, scenery, theme);
  if (!cache.sky) {
    const { x, y, w, h } = backdropBounds(view, scenery, theme, sky, cache.ratio);
    const layer = makeLayer(cache, 0, view.sy(scenery.backdropFloor) + 2);
    layer.ctx.fillStyle = theme.skyTop;
    layer.ctx.fillRect(0, 0, layer.w, layer.h);
    layer.ctx.drawImage(sky, x, y, w, h);
    if (scenery.storm) drawStormVeil(layer.ctx, layer.w, layer.h);
    cache.sky = layer;
  }
  ctx.fillRect(0, cache.sky.h, width, height - cache.sky.h);
  blit(ctx, cache.sky);
}

/* ---------- life in the background ---------- */

const still = matchMedia('(prefers-reduced-motion: reduce)');
// A fixed random table, so the ambience is the same on every frame and screen.
const R = Array.from({ length: 512 }, (_, i) => {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
});

/* Long, feathered wisps sit lightly over the painted clouds. They double
   as mist when compressed against the opposite bank. */
const cloudSprites = { light: [], dark: [] };
function cloudSprite(theme, index) {
  const sprites = cloudSprites[theme.ui];
  if (sprites[index]) return sprites[index];
  const canvas = document.createElement('canvas');
  canvas.width = 420; canvas.height = 100;
  const c = canvas.getContext('2d');
  const color = theme.ui === 'dark' ? '#afb9d0' : '#fffdf2';
  for (let i = 0; i < 10; i++) {
    const x = 60 + i * 30, y = 56 - Math.sin(i * 0.5 + index) * 9 - R[index * 20 + i] * 11;
    c.save();
    c.translate(x, y);
    c.scale(45 + 40 * R[index * 20 + i + 10], 8 + 13 * R[index * 20 + i]);
    const puff = c.createRadialGradient(0, 0, 0, 0, 0, 1);
    puff.addColorStop(0, rgba(color, 0.75));
    puff.addColorStop(0.5, rgba(color, 0.35));
    puff.addColorStop(1, rgba(color, 0));
    c.fillStyle = puff;
    c.fillRect(-1, -1, 2, 2);
    c.restore();
  }
  sprites[index] = canvas;
  return canvas;
}

export function prepareSceneryArt(ctx) {
  for (const theme of Object.values(THEMES)) {
    rockPattern(ctx, theme);
    // All rivers use the first wisp for mist. Cloudy skies use four more.
    const count = theme.ambient.includes('clouds') ? 5 : 1;
    for (let i = 0; i < count; i++) cloudSprite(theme, i);
  }
}

/* Behind the bridge: clouds and birds by day, stars, shooting stars and
   planes by night. Everything moves slowly so it never pulls the eye from
   the bridge, and nothing moves when the system asks for reduced motion. */
export function drawAmbient(ctx, view, scenery, theme, time) {
  const t = (still.matches ? 0 : time) + scenery.phase;
  const { width } = view;
  const band = Math.max(40, view.sy(0) * 0.7);
  const kinds = theme.ambient || [];

  if (kinds.includes('stars')) {
    for (let i = 0; i < 70; i++) {
      const x = R[i] * width, y = R[i + 100] * band;
      const twinkle = 0.5 + 0.5 * Math.sin(t * (0.8 + R[i + 200] * 2.2) + i);
      ctx.globalAlpha = 0.25 + 0.6 * twinkle * twinkle;
      ctx.fillStyle = '#eef2ff';
      const r = 0.35 + R[i + 300] * 0.65;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  if (kinds.includes('shooting')) {
    // One every 9 seconds or so, each in its own place.
    const n = Math.floor(t / 9), p = (t % 9) / 0.9;
    if (p < 1) {
      const x0 = R[n % 400] * width * 0.8 + width * 0.1, y0 = R[(n + 7) % 400] * band * 0.6;
      const len = 90 + R[(n + 3) % 400] * 80;
      const x = x0 + p * len * 2, y = y0 + p * len * 0.7;
      const tail = ctx.createLinearGradient(x, y, x - len, y - len * 0.35);
      tail.addColorStop(0, `rgba(240, 244, 255, ${0.9 * (1 - p)})`);
      tail.addColorStop(1, 'rgba(240, 244, 255, 0)');
      ctx.strokeStyle = tail;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x - len, y - len * 0.35);
      ctx.stroke();
    }
  }
  if (kinds.includes('plane')) {
    const period = 40, p = (t % period) / period;
    const x = -40 + p * (width + 80), y = band * 0.35 + Math.sin(p * 3) * 6;
    ctx.strokeStyle = '#b4bdc8';
    ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(x - 4, y - 1); ctx.lineTo(x + 4, y); ctx.stroke();
    ctx.fillStyle = '#ed9c81';
    ctx.fillRect(x - 1, y + 1, 1.5, 1.5);
    if ((t * 1.3) % 1 < 0.12) {
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(x + 6, y, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  if (kinds.includes('clouds')) {
    const scale = Math.max(0.6, width / 1400);
    for (let i = 0; i < 5; i++) {
      const sprite = cloudSprite(theme, i);
      const w = sprite.width * scale * (0.7 + R[i + 40] * 0.6), h = sprite.height * w / sprite.width;
      const speed = 3 + R[i + 50] * 5;
      const x = ((R[i + 60] * (width + w) + t * speed) % (width + w)) - w;
      const y = R[i + 70] * band - h / 2;
      ctx.globalAlpha = 0.28 + R[i + 80] * 0.2;
      ctx.drawImage(sprite, x, y, w, h);
    }
    ctx.globalAlpha = 1;
  }
  if (kinds.includes('birds')) {
    // A small flock crossing now and then, wings beating out of step.
    const period = 28, n = Math.floor(t / period), p = (t % period) / 14;
    if (p < 1) {
      const dir = R[n % 400] < 0.5 ? 1 : -1;
      const y0 = band * (0.3 + R[(n + 5) % 400] * 0.6);
      ctx.strokeStyle = 'rgba(40, 44, 70, 0.75)';
      ctx.lineWidth = 1.4;
      ctx.lineCap = 'round';
      for (let b = 0; b < 5; b++) {
        const along = dir > 0 ? -60 + p * (width + 120) : width + 60 - p * (width + 120);
        const x = along - dir * b * 16 + Math.sin(t * 0.7 + b) * 4, y = y0 + b * 7 * (b % 2 ? 1 : -0.6) + Math.sin(t * 0.9 + b * 2) * 3;
        const s = 5 + R[b + 90] * 2;
        const flap = Math.sin(t * 9 + b * 1.7) * s * 0.7;
        ctx.beginPath();
        ctx.moveTo(x - s, y - flap);
        ctx.quadraticCurveTo(x - s * 0.4, y - flap * 0.2 - 1, x, y);
        ctx.quadraticCurveTo(x + s * 0.4, y - flap * 0.2 - 1, x + s, y - flap);
        ctx.stroke();
      }
    }
  }
  if (kinds.includes('raptors')) {
    // Two hawks circle at different heights, banking as they turn.
    ctx.strokeStyle = 'rgba(55, 51, 60, 0.72)';
    ctx.lineWidth = 1.4;
    ctx.lineCap = 'round';
    for (let i = 0; i < 2; i++) {
      const turn = t * (0.28 + 0.06 * i) + 2.8 * i;
      const x = width * (0.35 + 0.29 * i + Math.sin(turn) * 0.12);
      const y = band * (0.72 - 0.2 * i) + Math.cos(turn) * 9;
      const wing = 3.5 + 4.5 * Math.abs(Math.cos(turn));
      const tip = 1.5 * Math.sin(turn);
      ctx.beginPath(); ctx.moveTo(x - wing, y - tip);
      ctx.quadraticCurveTo(x - wing * 0.5, y - 2, x, y);
      ctx.quadraticCurveTo(x + wing * 0.5, y - 2, x + wing, y + tip);
      ctx.stroke();
    }
  }
  if (kinds.includes('leaves')) {
    for (let i = 0; i < 14; i++) {
      const drift = (R[i + 28] + t * (0.022 + 0.009 * R[i])) % 1;
      const x = ((R[i + 45] + 0.12 * drift) % 1) * width + Math.sin(t * 1.1 + i) * 10;
      const y = view.sy(0) * (0.56 + 0.44 * drift);
      ctx.globalAlpha = 0.74 * Math.sin(drift * Math.PI);
      ctx.fillStyle = i % 3 ? '#ac9a55' : '#cb834c';
      ctx.beginPath();
      ctx.ellipse(x, y, 2.9, 0.5 + Math.abs(Math.sin(t * 2 + i)), Math.cos(t + i), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  if (kinds.includes('dust')) {
    // Grains trace spirals around small travelling dust devils.
    ctx.fillStyle = theme.ui === 'dark' ? '#c3afb3' : '#f9deac';
    for (let i = 0; i < 3; i++) {
      const travel = (R[i + 90] + t * 0.018) % 1;
      const cx = width * travel, base = view.sy(0) - R[i + 100] * 4;
      const height = Math.min(32, view.scale * 1.1);
      ctx.globalAlpha = (theme.ui === 'dark' ? 0.32 : 0.65) * Math.sin(travel * Math.PI);
      for (let j = 0; j < 25; j++) {
        const rise = (R[j + i * 25] + t * 0.35) % 1;
        const spin = rise * 12 + t * 1.8 + i;
        const x = cx + rise * 12 + (2 + rise * 11) * Math.cos(spin);
        ctx.fillRect(x, base - rise * height + Math.sin(spin) * 2, 2.3, 1);
      }
    }
    ctx.globalAlpha = 1;
  }
  if (kinds.includes('butterflies')) {
    for (let i = 0; i < 9; i++) {
      const x = (width + 24) * ((R[i + 60] + t * 0.008) % 1) - 12 + Math.sin(t * 1.6 + i) * 7;
      const y = view.sy(0) - 12 - R[i + 70] * 34 + Math.sin(t * 2.2 + i * 2.3) * 5;
      const wing = 0.7 + 2.6 * Math.abs(Math.cos(t * 9 + i));
      ctx.fillStyle = ['#fff3ad', '#ca9bd8', '#fffbe4'][i % 3];
      ctx.beginPath();
      ctx.ellipse(x - wing * 0.6, y - 1, wing, 2.4, -0.55, 0, Math.PI * 2);
      ctx.ellipse(x + wing * 0.6, y - 1, wing, 2.4, 0.55, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#665844';
      ctx.fillRect(x, y - 1, 1, 3);
    }
  }
  if (kinds.includes('fireflies')) {
    for (let i = 0; i < 24; i++) {
      const x = width * R[i + 100] + Math.sin(t * 0.8 + i) * 14;
      const y = view.sy(0) * (0.52 + 0.44 * R[i + 160]) + Math.sin(t * 1.1 + i * 2.7) * 6;
      const pulse = 0.5 + 0.5 * Math.sin(t * 1.5 + i * 1.7);
      ctx.fillStyle = 'rgba(240, 245, 152, 0.23)';
      ctx.globalAlpha = pulse * pulse;
      ctx.beginPath(); ctx.arc(x, y, 3, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fff4b5';
      ctx.fillRect(x - 0.8, y - 0.8, 1.6, 1.6);
    }
    ctx.globalAlpha = 1;
  }
}

/* In front of everything: falling snow. */
export function drawWeather(ctx, view, theme, time) {
  if (!(theme.ambient || []).includes('snow')) return;
  const t = still.matches ? 0 : time;
  const { width, height } = view;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
  for (let i = 0; i < 90; i++) {
    const speed = 14 + R[i + 120] * 22, r = 0.8 + R[i + 220] * 1.6;
    const y = ((R[i + 320] * (height + 20) + t * speed) % (height + 20)) - 10;
    const x = (R[i + 420] * width + Math.sin(t * 0.6 + i) * 14 + width) % width;
    ctx.globalAlpha = 0.35 + R[i + 20] * 0.5;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

/* Cache both shorelines in screen space until the camera changes. The water
   clip shares the exact points used for the near bank, including its bolts. */
function bankPaths(view, mission, scenery) {
  const known = (scenery.paths ??= new WeakMap()).get(view);
  if (known) return known;
  const ground = new Path2D(), rim = new Path2D();
  const far = new Path2D(), farRim = new Path2D(), gorge = new Path2D();
  const exposed = new Path2D();
  const x0 = Math.min(mission.left, Math.floor(view.wx(-8) * 10) / 10);
  const x1 = Math.max(mission.right, Math.ceil(view.wx(view.width + 8) * 10) / 10);
  const edge = view.height + 4;
  ground.moveTo(view.sx(x0), edge);
  far.moveTo(view.sx(x0), edge);
  exposed.moveTo(view.sx(x0), -5);
  gorge.moveTo(view.sx(mission.left), -5);
  let begun = false, topFar = Infinity, topNear = Infinity, bottomNear = -Infinity;
  for (let i = Math.round(x0 * 10); i <= Math.round(x1 * 10); i++) {
    const x = i / 10, sx = view.sx(x), sy = view.sy(mission.ground(x));
    const farY = view.sy(scenery.farBank(x));
    topFar = Math.min(topFar, farY);
    topNear = Math.min(topNear, sy);
    bottomNear = Math.max(bottomNear, sy);
    ground.lineTo(sx, sy);
    far.lineTo(sx, farY);
    // The opaque near bank covers everything below this line. Leave two
    // pixels of overlap for antialiasing where the two shores meet.
    exposed.lineTo(sx, sy + 2);
    if (!begun) {
      rim.moveTo(sx, sy);
      farRim.moveTo(sx, farY);
    } else {
      rim.lineTo(sx, sy);
      farRim.lineTo(sx, farY);
    }
    if (x >= mission.left && x <= mission.right) gorge.lineTo(sx, sy);
    begun = true;
  }
  ground.lineTo(view.sx(x1), edge); ground.closePath();
  far.lineTo(view.sx(x1), edge); far.closePath();
  exposed.lineTo(view.sx(x1), -5); exposed.closePath();
  gorge.lineTo(view.sx(mission.right), -5); gorge.closePath();
  const paths = { ground, rim, far, farRim, exposed, gorge, topFar, topNear, bottomNear };
  scenery.paths.set(view, paths);
  return paths;
}

/* The painted banks of a view, made on first use. */
export function banksFor(ctx, view, mission, scenery, theme) {
  while (paintBank(ctx, view, mission, scenery, theme));
  return rasterCache(ctx, view, scenery, theme).banks;
}

/* Paints one missing bank and returns its canvas, or null when both are there. */
function paintBank(ctx, view, mission, scenery, theme) {
  const cache = rasterCache(ctx, view, scenery, theme);
  const textured = ready(image(theme.rock));
  if (cache.textured !== textured) { cache.banks = {}; cache.textured = textured; }
  const missing = !cache.banks.back ? 'back' : !cache.banks.front ? 'front' : null;
  if (!missing) return null;
  cache.banks[missing] = (missing === 'back' ? paintFarBank : paintNearBank)({
    makeLayer, cache, mission, scenery, theme, railway: mission.vehicle === 'train',
    paths: bankPaths(view, mission, scenery), rock: (c, size) => rockFill(c, view, theme, size),
  });
  return cache.banks[missing].canvas;
}

/* Paints the next missing piece of a framing the camera is on its way to, so
   that no single frame has to paint all of it on arrival. Returns the canvas
   it painted, or null once nothing is missing. */
export function prepareGround(ctx, view, mission, scenery, theme) {
  const bank = paintBank(ctx, view, mission, scenery, theme);
  if (bank) return bank;
  const cache = rasterCache(ctx, view, scenery, theme), sky = image(theme.sky);
  if (cache.water) return null;
  cache.water = waterPaint(ctx, view, mission, theme, bankPaths(view, mission, scenery));
  if (ready(sky)) paintWaterLandscape(cache.water, view, scenery, theme, sky, cache.ratio);
  cache.water.landscaped = ready(sky);
  return cache.water.landscape;
}

export function drawGround(ctx, view, mission, scenery, theme, time) {
  const banks = banksFor(ctx, view, mission, scenery, theme);
  blit(ctx, banks.back);
  drawWaterfall(ctx, view, scenery, mission, theme, still.matches ? 0 : time);
  // Thin wisps of river mist move behind the piers and in front of the
  // opposite bank. Offset their cycles so the whole river never pulses.
  const t = still.matches ? 0 : time;
  const left = view.sx(mission.left), span = view.sx(mission.right) - left;
  const mist = cloudSprite(theme, 0);
  for (let i = 0; i < 4; i++) {
    const phase = (i * 0.29 + scenery.phase + t * (0.022 + i * 0.003)) % 1;
    const x = left + span * phase, y = view.sy(mission.water + 0.45 + i * 0.16);
    const w = span * (0.28 + i * 0.04), h = Math.max(8, w * 0.12);
    ctx.globalAlpha = 0.28 * Math.sin(phase * Math.PI);
    ctx.drawImage(mist, x - w / 2, y - h / 2, w, h);
  }
  ctx.globalAlpha = 1;

  blit(ctx, banks.front);
}

/* The reflection is softer than the source painting. Keep one river-sized
   surface, including a little overscan for waves moving its edges. */
function waterPaint(ctx, view, mission, theme, paths) {
  const { surface, deep, glint } = theme.water;
  const level = view.sy(mission.water);
  const bottom = Math.min(view.height, Math.ceil(paths.bottomNear) + 2);
  const depth = Math.max(view.scale, bottom - level);
  const body = ctx.createLinearGradient(0, level, 0, level + depth);
  body.addColorStop(0, rgba(mix(surface, glint, 0.15), 0.77));
  body.addColorStop(0.22, rgba(mix(surface, deep, 0.25), 0.82));
  body.addColorStop(0.65, rgba(mix(surface, deep, 0.72), 0.87));
  body.addColorStop(1, rgba(deep, 0.89));

  const shallows = ctx.createLinearGradient(0, level, 0, level + depth);
  const shoreLight = mix(surface, glint, 0.36);
  shallows.addColorStop(0, rgba(shoreLight, 0.34));
  shallows.addColorStop(0.6, rgba(shoreLight, 0.12));
  shallows.addColorStop(1, rgba(shoreLight, 0.045));

  const x0 = view.sx(mission.left), x1 = view.sx(mission.right);
  const pad = Math.ceil(Math.max(8, view.scale * 0.5));
  const left = Math.floor(x0) - pad, top = Math.floor(level) - pad;
  const mirror = document.createElement('canvas');
  // One sample per CSS pixel is sufficient for the refracted, moving image.
  mirror.width = Math.max(1, Math.ceil(x1) + pad - left);
  mirror.height = Math.max(1, bottom + pad - top);
  const landscape = document.createElement('canvas');
  landscape.width = mirror.width; landscape.height = mirror.height;
  const reflected = mirror.getContext('2d');
  reflected.imageSmoothingQuality = 'low';
  return { body, mirror, landscape, reflected, left, top, level, bottom, x0, x1,
    shallows, glint: rgba(glint, 0.47),
    shade: rgba(deep, 0.17), edge: rgba(glint, 0.34) };
}

/* Paint the landscape, vehicle and structure once. The water then samples
   this undistorted image in narrow moving bands. An unchanged drawing on
   the build screen reuses the same reflection. */
function paintWaterLandscape(water, view, scenery, theme, sky, ratio) {
  const c = water.landscape.getContext('2d');
  c.save();
  c.translate(-water.left, water.level - water.top);
  const bounds = backdropBounds(view, scenery, theme, sky, ratio);
  // At a grazing angle the opposite landscape fills the surface; toward
  // the viewer the reflected ray rises into the sky.
  const shore = view.sy(0) * 0.54 + bounds.h * 0.09;
  c.scale(1, -0.62);
  c.drawImage(sky, bounds.x, bounds.y - shore, bounds.w, bounds.h);
  c.restore();
}

function paintReflection(water, reflect) {
  const { reflected: c, left, top, landscape, level } = water;
  c.save();
  c.globalCompositeOperation = 'copy';
  c.drawImage(landscape, 0, 0);
  c.globalCompositeOperation = 'source-over';
  c.translate(-left, level - top);
  c.scale(1, -0.84);
  c.translate(0, -level);
  reflect?.(c);
  c.restore();
}

export function drawWater(ctx, view, mission, scenery, theme, time, reflect, drawing, sim) {
  const cache = rasterCache(ctx, view, scenery, theme);
  const paths = bankPaths(view, mission, scenery);
  const water = cache.water ??= waterPaint(ctx, view, mission, theme, paths);
  const sky = image(theme.sky);
  const painted = ready(sky);
  if (painted && !water.painted && !water.landscaped) paintWaterLandscape(water, view, scenery, theme, sky, cache.ratio);
  const key = reflect ? drawing : scenery;
  if (key === undefined || key !== water.drawing || painted !== water.painted) {
    paintReflection(water, reflect);
    water.drawing = key;
    water.painted = painted;
  }
  const t = still.matches ? 0 : time;
  const hit = still.matches ? null : sim?.waterEntry;
  const age = hit ? sim.time - hit.time : Infinity;
  ctx.save();
  ctx.clip(paths.gorge);
  surfaceWater(ctx, view, scenery.phase, water, paths.rim, t, age < 2.8 ? hit : null, age);
  if (scenery.life) drawRiverLife(ctx, view, mission, scenery, theme, t);
  ctx.restore();
}

function surfaceWater(ctx, view, phase, water, rim, time, hit, age) {
  const { x0, x1, level, bottom, mirror, left, top } = water;
  if (bottom <= level) return;
  const scale = view.scale, span = x1 - x0;
  const crest = new Path2D(), glints = new Path2D();
  const amplitude = Math.max(0.65, scale * 0.047);
  // A displacement in metres keeps the same current and wavelength through
  // a resize. Two wave packets travel away from an actual water impact.
  const wave = (px) => {
    const x = (px - x0) / scale;
    let dy = amplitude * (Math.sin(3.2 * x - time * 1.9 + phase) +
      0.42 * Math.sin(6.8 * x + time * 2.3) + 0.27 * Math.sin(1.3 * x - time * 0.74));
    if (hit) {
      const distance = Math.abs(px - view.sx(hit.x)) / scale - age * 2.8;
      dy -= scale * Math.min(0.33, 0.13 + 0.027 * hit.speed) * Math.cos(distance * 7) *
        Math.exp(-distance * distance * 2.8 - age * 1.25);
    }
    return level + dy;
  };
  let y = wave(x0);
  crest.moveTo(x0, y);
  const step = Math.max(2, scale * 0.13);
  for (let px = x0; px < x1; px += step) {
    const next = Math.min(x1, px + step), ny = wave(next);
    crest.lineTo(next, ny);
    if (ny - y < -amplitude * 0.15) {
      glints.moveTo(px, y);
      glints.lineTo(next, ny);
    }
    y = ny;
  }
  const outline = new Path2D(crest);
  outline.lineTo(x1, bottom); outline.lineTo(x0, bottom); outline.closePath();
  ctx.save();
  ctx.clip(outline);
  ctx.fillStyle = water.body;
  ctx.fillRect(x0, level - scale, span, bottom - level + scale);

  // Short ripples reflect different parts of the shore. Their images get
  // wider breaks and lose contrast farther down in the water column, before
  // the road's straight edge could pass for a line in the water.
  const depth = bottom - level, start = Math.max(top, Math.floor(level - scale * 0.42));
  for (let row = start; row < bottom;) {
    const d = Math.max(0, row - level) / scale;
    const h = Math.min(bottom - row, Math.max(2, Math.round(scale * (0.082 + 0.022 * d))));
    const wave1 = Math.sin(d * 5.7 - time * 1.4 + phase), wave2 = Math.sin(d * 12 + time + phase);
    const weight = Math.min(1, (row - level) / depth);
    const dx = (wave1 + wave2 * 0.45) * Math.min(scale * 0.18, 1.0 + d * scale * 0.04);
    const dy = (wave2 * 0.9 + wave1 * 0.4) * Math.min(h, 0.8 + d * 0.65);
    ctx.globalAlpha = (0.08 + 0.47 * (1 - Math.max(0, weight)) ** 1.4 * Math.exp(-0.3 * d * d)) * (0.88 + 0.12 * wave1);
    ctx.drawImage(mirror, x0 - left - dx, row - top + dy, span, h, x0, row, span, h);
    row += h;
  }
  ctx.globalAlpha = 1;
  // Light scattered by the submerged bank discloses the changing depth.
  ctx.strokeStyle = water.shallows;
  ctx.globalAlpha = 0.36;
  ctx.lineWidth = Math.max(3, scale * 0.80);
  ctx.stroke(rim);
  ctx.globalAlpha = 0.62;
  ctx.lineWidth = Math.max(2, scale * 0.34);
  ctx.stroke(rim);
  ctx.globalAlpha = 1;

  const ripples = new Path2D(), troughs = new Path2D();
  const count = Math.ceil(span / scale * 4);
  for (let i = 0; i < count; i++) {
    const d = R[i + 300] ** 1.8;
    const length = scale * (0.13 + 0.82 * R[i + 180]) * (0.55 + d);
    const speed = 0.18 + 0.24 * d;
    const x = x0 + ((R[i + 70] * (span + length) + time * speed * scale) % (span + length)) - length;
    const shimmer = Math.sin(phase + i * 2.2 + time * (0.65 + R[i]));
    const py = level + 1.5 + d * Math.min(depth, scale * 3.5) + shimmer * amplitude * 0.38;
    const width = length * (0.70 + 0.30 * shimmer);
    const path = i % 3 ? ripples : troughs;
    const height = (0.6 + 0.032 * scale) * (0.6 + d) * (0.55 + 0.45 * shimmer);
    path.moveTo(x, py);
    path.quadraticCurveTo(x + width * 0.52, py - height * 1.5, x + width, py - height * 0.3);
    path.quadraticCurveTo(x + width * 0.54, py + height * 0.5, x, py);
  }
  ctx.fillStyle = water.glint; ctx.fill(ripples);
  ctx.fillStyle = water.shade; ctx.fill(troughs);
  ctx.restore();
  ctx.strokeStyle = water.edge;
  ctx.lineWidth = Math.max(0.9, scale * 0.038);
  ctx.stroke(crest);
  ctx.strokeStyle = water.glint;
  ctx.lineWidth = Math.max(1.1, scale * 0.06);
  ctx.stroke(glints);
}
