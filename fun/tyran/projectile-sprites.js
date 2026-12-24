import { spriteCell, spriteRevision, spritesReady } from './sprite-assets.js';

const SIZE = 128, HALF = SIZE / 2, TAU = Math.PI * 2;
const textures = new Map(), layouts = new Map(), requested = new Map();
let revision = -1;
// The opaque body occupies a known part of the canvas, independent of how much
// transparent glow surrounds the generated atlas art. Gameplay radii still
// determine each projectile's apparent size.
const FRIENDLY = Object.freeze({
  pulse: { cell: 0, body: [28, 88], frame: [8, 11.6] },
  scatter: { cell: 1, body: [32, 32], frame: [8, 8] },
  lance: { cell: 2, body: [14, 96], frame: [8, 14] },
  seeker: { cell: 3, body: [34, 70], frame: [8, 10] },
  plasma: { cell: 4, body: [32, 32], frame: [8, 8] },
  arc: { cell: 5, body: [28, 72], frame: [8, 10] },
});
const HOSTILE = Object.freeze([
  { cell: 6, body: [32, 32], frame: [8, 8] },
  { cell: 7, body: [32, 40], frame: [8, 8] },
  { cell: 8, body: [32, 32], frame: [8, 8] },
  { cell: 9, body: [28, 52], frame: [8, 8] },
  { cell: 10, body: [14, 68], frame: [8, 8] },
  { cell: 11, body: [56, 56], frame: [8, 8] },
]);

// Set once the renderer has seen these textures, so dropped ones free theirs.
let gpuCache = null;
function clearTextures() { for (const texture of textures.values()) gpuCache?.release(texture); textures.clear(); }
function surface() {
  const canvas = typeof OffscreenCanvas === 'undefined' ? document.createElement('canvas') : new OffscreenCanvas(SIZE, SIZE);
  canvas.width = canvas.height = SIZE;
  return canvas;
}
function profile(bullet) {
  return bullet.team >= 0 ? FRIENDLY[bullet.kind] || FRIENDLY.pulse : HOSTILE[bullet.variant] || HOSTILE[0];
}
function tintSource(source, color) {
  const canvas = surface(); canvas.width = source.width; canvas.height = source.height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(source, 0, 0);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height), data = pixels.data;
  const value = Number.parseInt(color.slice(1), 16), target = [value >> 16 & 255, value >> 8 & 255, value & 255];
  let left = canvas.width, top = canvas.height, right = -1, bottom = -1;
  for (let i = 0; i < data.length; i += 4) {
    if (!data[i + 3]) continue;
    const luminance = (data[i] * .2126 + data[i + 1] * .7152 + data[i + 2] * .0722) / 255;
    const bright = Math.max(data[i], data[i + 1], data[i + 2]) / 255;
    const highlight = Math.max(0, (luminance - .75) / .25) ** 2;
    const shade = .18 + bright * .82;
    for (let channel = 0; channel < 3; channel++) data[i + channel] = target[channel] * shade * (1 - highlight) + 255 * highlight;
    if (data[i + 3] >= 120 && bright > .23) {
      const pixel = i / 4, x = pixel % canvas.width, y = Math.floor(pixel / canvas.width);
      left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
  }
  context.putImageData(pixels, 0, 0);
  const bounds = right < left ? { x: 0, y: 0, width: canvas.width, height: canvas.height }
    : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
  return { canvas, bounds };
}
function fallback(context, info, color) {
  const [width, height] = info.body;
  context.save(); context.translate(HALF, HALF);
  context.fillStyle = color; context.strokeStyle = '#06131b'; context.lineWidth = 3;
  context.beginPath();
  if ([0, 2, 10].includes(info.cell)) context.roundRect(-width / 2, -height / 2, width, height, width / 2);
  else if ([3, 9].includes(info.cell)) {
    context.moveTo(0, -height / 2); context.lineTo(width / 2, height / 2); context.lineTo(0, height * .24); context.lineTo(-width / 2, height / 2); context.closePath();
  } else if ([5, 7].includes(info.cell)) {
    context.moveTo(0, -height / 2); context.lineTo(width / 2, 0); context.lineTo(0, height / 2); context.lineTo(-width / 2, 0); context.closePath();
  } else context.arc(0, 0, width / 2, 0, TAU);
  context.stroke(); context.fill();
  if ([8, 11].includes(info.cell)) {
    context.fillStyle = '#10232a'; context.beginPath(); context.arc(0, 0, width * .27, 0, TAU); context.fill();
    if (info.cell === 11) {
      context.strokeStyle = color; context.lineWidth = 5;
      context.beginPath(); context.moveTo(-width / 2, 0); context.lineTo(width / 2, 0);
      context.moveTo(0, -height / 2); context.lineTo(0, height / 2); context.stroke();
    }
  }
  context.fillStyle = '#fffcec';
  context.beginPath(); context.ellipse(-width * .08, -height * .15, Math.max(1.5, width * .1), Math.max(2, height * .22), 0, 0, TAU); context.fill();
  context.restore();
}

export function projectileTexture(bullet) {
  if (revision !== spriteRevision) { clearTextures(); revision = spriteRevision; }
  const info = profile(bullet), color = bullet.weaponColor || bullet.color || '#ffffff', key = `${info.cell}:${color}`;
  if (textures.has(key)) return textures.get(key);
  if (textures.size >= 128) { const oldest = textures.keys().next().value; gpuCache?.release(textures.get(oldest)); textures.delete(oldest); requested.delete(oldest); }
  requested.set(key, { team: bullet.team, kind: bullet.kind, variant: bullet.variant, color });
  const canvas = surface(), context = canvas.getContext('2d'), source = spriteCell('projectiles', info.cell);
  if (bullet.team < 0) {
    // A dark bed under every hostile round keeps it apart from sand, snow and lava.
    const bed = context.createRadialGradient(HALF, HALF, info.body[0] * .3, HALF, HALF, HALF * .62);
    bed.addColorStop(0, '#060606d9'); bed.addColorStop(.45, '#06060699'); bed.addColorStop(1, '#06060600');
    context.fillStyle = bed; context.fillRect(0, 0, SIZE, SIZE);
  }
  const glow = context.createRadialGradient(HALF, HALF, 1, HALF, HALF, HALF * .92);
  glow.addColorStop(0, `${color}6b`); glow.addColorStop(.33, `${color}22`); glow.addColorStop(1, `${color}00`);
  context.fillStyle = glow; context.fillRect(0, 0, SIZE, SIZE);
  if (source) {
    const { canvas: tinted, bounds } = tintSource(source, color);
    const scale = Math.min(info.body[0] / bounds.width, info.body[1] / bounds.height);
    const x = HALF - (bounds.x + bounds.width / 2) * scale, y = HALF - (bounds.y + bounds.height / 2) * scale;
    context.shadowColor = '#06101bd9'; context.shadowBlur = 2.5; context.shadowOffsetY = 1.5;
    context.drawImage(tinted, x, y, tinted.width * scale, tinted.height * scale);
  } else fallback(context, info, color);
  if (bullet.team < 0) {
    const heart = context.createRadialGradient(HALF, HALF, 1, HALF, HALF, info.body[0] * .42);
    heart.addColorStop(0, '#ffffff'); heart.addColorStop(.45, '#ffffffc0'); heart.addColorStop(1, '#ffffff00');
    context.fillStyle = heart; context.fillRect(0, 0, SIZE, SIZE);
  }
  textures.set(key, canvas);
  return canvas;
}

/** Dimensions for a centered sprite, before rotation to the bullet velocity. */
export function projectileLayout(bullet) {
  // Small hostile rounds are drawn larger than they hit: easy to see, fair to graze.
  const info = profile(bullet), size = Math.max(.1, bullet.radius || 3), radius = bullet.team < 0 ? Math.max(size, 3.4 + size * .6) : size, key = `${info.cell}:${radius}`;
  if (!layouts.has(key)) layouts.set(key, Object.freeze({ width: info.frame[0] * radius, height: info.frame[1] * radius, offsetY: 0 }));
  return layouts.get(key);
}

// Each live round resolves its texture, layout and heading once and reuses them
// every frame; a round's appearance never changes and most fly straight.
const bulletArt = new WeakMap();
function artFor(bullet) {
  let art = bulletArt.get(bullet);
  if (art === undefined || art.revision !== revision) {
    art = { revision, layout: projectileLayout(bullet), texture: projectileTexture(bullet), vx: NaN, vy: NaN, cos: 0, sin: 0 };
    bulletArt.set(bullet, art);
  }
  if (art.vx !== bullet.vx || art.vy !== bullet.vy) {
    const angle = Math.atan2(bullet.vy, bullet.vx) + Math.PI / 2;
    art.vx = bullet.vx; art.vy = bullet.vy; art.cos = Math.cos(angle); art.sin = Math.sin(angle);
  }
  return art;
}

// Light the pilot's rounds leave behind: [length, width, opacity]. Hostile rounds
// have none, so a glance tells the two apart.
const TRACERS = Object.freeze({ pulse: [84, 13, .5], scatter: [56, 11, .75], lance: [250, 20, .85], arc: [74, 15, .55], plasma: [70, 26, .5], seeker: [26, 15, .8] });
const WAKE_POINTS = 14;
const trails = new Map(), wakes = new WeakMap();
export function tracerTexture(color) {
  if (trails.has(color)) return trails.get(color);
  const canvas = surface(); canvas.width = 32;
  const context = canvas.getContext('2d'), fade = context.createLinearGradient(0, 0, 0, SIZE), across = context.createLinearGradient(0, 0, 32, 0);
  fade.addColorStop(0, '#ffffff'); fade.addColorStop(.12, color); fade.addColorStop(.5, `${color}66`); fade.addColorStop(1, `${color}00`);
  across.addColorStop(0, '#fff0'); across.addColorStop(.36, '#fff5'); across.addColorStop(.5, '#fff'); across.addColorStop(.64, '#fff5'); across.addColorStop(1, '#fff0');
  context.fillStyle = fade; context.fillRect(0, 0, 32, SIZE);
  context.globalCompositeOperation = 'destination-in'; context.fillStyle = across; context.fillRect(0, 0, 32, SIZE);
  trails.set(color, canvas);
  return canvas;
}

/** Tracers, missile wakes and the lightning strung between Tesla bolts, under the rounds themselves. */
export function drawTracers(ctx, bullets, alpha = 1, clock = 0) {
  const { a, b, c, d, e, f } = ctx.getTransform();
  ctx.save(); ctx.globalCompositeOperation = 'screen';
  let last = null;
  const web = [];
  for (const bullet of bullets) {
    const tracer = bullet.team >= 0 && !bullet.pull && TRACERS[bullet.kind];
    if (!tracer) continue;
    const { cos, sin } = artFor(bullet), texture = tracerTexture(bullet.weaponColor || bullet.color || '#ffffff');
    const x = (bullet.px ?? bullet.x) + (bullet.x - (bullet.px ?? bullet.x)) * alpha, y = (bullet.py ?? bullet.y) + (bullet.y - (bullet.py ?? bullet.y)) * alpha;
    if (bullet.kind === 'seeker') {
      const wake = wakes.get(bullet) ?? wakes.set(bullet, []).get(bullet);
      if (!wake.length || Math.hypot(wake[0].x - x, wake[0].y - y) > 9) { wake.unshift({ x, y }); wake.length = Math.min(wake.length, WAKE_POINTS); }
      ctx.lineCap = 'round'; ctx.strokeStyle = '#ffd9c4';
      for (let i = 1; i < wake.length; i++) {
        const age = i / WAKE_POINTS;
        ctx.globalAlpha = .34 * (1 - age) ** 1.4; ctx.lineWidth = 3 + age * 9;
        ctx.beginPath(); ctx.moveTo(wake[i - 1].x, wake[i - 1].y); ctx.lineTo(wake[i].x, wake[i].y); ctx.stroke();
      }
    } else if (bullet.kind === 'arc') {
      if (last && Math.abs(last.age - bullet.age) < .02 && Math.hypot(last.x - x, last.y - y) < 120) web.push(last.x, last.y, x, y);
      last = { x, y, age: bullet.age };
    }
    // A fresh round's tracer never reaches back past the muzzle.
    const length = Math.min(tracer[0], (bullet.age || 0) * Math.hypot(bullet.vx, bullet.vy));
    ctx.globalAlpha = tracer[2];
    ctx.setTransform(a * cos + c * sin, b * cos + d * sin, c * cos - a * sin, d * cos - b * sin, a * x + c * y + e, b * x + d * y + f);
    ctx.drawImage(texture, -tracer[1] / 2, 0, tracer[1], length);
    ctx.setTransform(a, b, c, d, e, f);
  }
  if (web.length) {
    // The arcs jump to a new shape about twenty times a second.
    let seed = Math.floor(clock * 20) + 1;
    const jag = () => (seed = seed * 16807 % 2147483647) / 2147483647 - .5;
    for (const [width, opacity, color] of [[5, .22, '#5aa9ff'], [1.6, .95, '#e4f4ff']]) {
      const from = seed;
      ctx.lineWidth = width; ctx.globalAlpha = opacity; ctx.strokeStyle = color; ctx.beginPath();
      for (let i = 0; i < web.length; i += 4) {
        const [x0, y0, x1, y1] = web.slice(i, i + 4), reach = Math.hypot(x1 - x0, y1 - y0) * .34;
        ctx.moveTo(x0, y0);
        for (let k = 1; k < 5; k++) ctx.lineTo(x0 + (x1 - x0) * k / 5, y0 + (y1 - y0) * k / 5 + jag() * reach);
        ctx.lineTo(x1, y1);
      }
      ctx.stroke(); seed = from;
    }
  }
  ctx.restore();
}

/** One ground light per volley in flight, stronger after dark. */
export function volleyLights(bullets, night = 0) {
  const lights = [];
  for (const { team, kind, pull, x, y, weaponColor, color } of bullets) {
    if (team < 0 || pull || !TRACERS[kind] || lights.some(light => Math.hypot(light.x - x, light.y - y) < 90)) continue;
    const value = Number.parseInt((weaponColor || color).slice(1), 16), power = .28 + night * .5;
    lights.push({ x, y, radius: 150, color: [(value >> 16 & 255) / 255 * power, (value >> 8 & 255) / 255 * power, (value & 255) / 255 * power] });
    if (lights.length === 6) break;
  }
  return lights;
}

/** Submit a volley in painter order, retaining the camera transform only once. */
export function drawProjectiles(ctx, bullets, alpha = 1, width = Infinity, height = Infinity) {
  if (!bullets.length) return;
  if (revision !== spriteRevision) { clearTextures(); revision = spriteRevision; }
  const { a, b, c, d, e, f } = ctx.getTransform();
  // Rounds burn brighter than the scenery where the renderer has the range for it.
  ctx.save(); ctx.globalCompositeOperation = 'source-over'; ctx.emissive = 1.7;
  let dimmed = false;
  for (const bullet of bullets) {
    if (bullet.pull) continue; // gravity wells are drawn as scenery-bending cores, not rounds
    const art = artFor(bullet), layout = art.layout;
    // Fused bombs blink as they near their burst; other rounds stay solid.
    if (bullet.fuse !== undefined) { ctx.globalAlpha = bullet.fuse < .6 && Math.floor(bullet.fuse * 14) % 2 ? .35 : 1; dimmed = true; }
    else if (dimmed) { ctx.globalAlpha = 1; dimmed = false; }
    const x = (bullet.px ?? bullet.x) + (bullet.x - (bullet.px ?? bullet.x)) * alpha;
    const y = (bullet.py ?? bullet.y) + (bullet.y - (bullet.py ?? bullet.y)) * alpha;
    // Account for the entire rotated glow and the flight camera's shake margin.
    const pad = (layout.width + layout.height) * .5 + Math.abs(layout.offsetY) + 32;
    if (!b && !c && (x < -pad || x > width + pad || y < -pad || y > height + pad)) continue;
    const cos = art.cos, sin = art.sin;
    ctx.setTransform(a * cos + c * sin, b * cos + d * sin, c * cos - a * sin, d * cos - b * sin,
      a * x + c * y + e, b * x + d * y + f);
    ctx.drawImage(art.texture, -layout.width / 2, -layout.height / 2 + layout.offsetY, layout.width, layout.height);
  }
  ctx.restore();
}

export function warmProjectileTextures(weapons = [], spectrum = []) {
  for (const weapon of weapons) { projectileTexture({ team: 0, kind: weapon.kind || weapon.id, weaponColor: weapon.color }); tracerTexture(weapon.color); }
  spectrum.forEach((color, type) => projectileTexture({ team: -1, color, variant: type === 9 ? 5 : type % 5 }));
}

spritesReady.then(() => {
  clearTextures(); revision = spriteRevision;
  for (const bullet of requested.values()) projectileTexture(bullet);
});

export function warmGpuProjectileTextures(gpu) { gpuCache = gpu; gpu.prewarm([...textures.values(), ...trails.values()]); }
