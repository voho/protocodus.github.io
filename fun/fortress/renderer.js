import { drawOrcPart, drawOrcBoot, drawFigure, paintShield, paintCape, paintRegalia, crossbowTip, orcUnit, shootingPose } from './orc-art.js';
import { createFoes, drawFrost } from './foes.js';
import { drawRoof, prepareRoofArt } from './roofs.js';
import { createEffects } from './effects.js';
import { createInterior } from './interior.js';
import { createTumblers } from './tumble.js';
import { createLighting } from './lighting.js';
import { createWeatherEffects } from './weather-effects.js';
import { sprite, sampleSprite, spriteReady, prepareSprites, drawCatapultOutline, materialFace } from './sprites.js';
import { paintTerrain } from './terrain.js';
import { GROWTH_ROOM, finishOf, growOn, growOnRoof, growthOf, inlay, openToSky, tintedFace } from './realm-finish.js';

// All scene art uses world pixels, including the moving bodies and their fracture pieces.
const WIDTH = 1200;
const HEIGHT = 480;
const GROUND = 389;
const launcherSides = ['left', 'right'];
const TAU = Math.PI * 2;
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));

function polygon(ctx, fill, coords, stroke, lineWidth = 1) {
  ctx.beginPath();
  for (let i = 0; i < coords.length; i += 2) {
    if (!i) ctx.moveTo(coords[i], coords[i + 1]);
    else ctx.lineTo(coords[i], coords[i + 1]);
  }
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }
}

function line(ctx, color, width, ...coords) {
  ctx.beginPath();
  ctx.moveTo(coords[0], coords[1]);
  for (let i = 2; i < coords.length; i += 2) ctx.lineTo(coords[i], coords[i + 1]);
  ctx.lineWidth = width;
  ctx.strokeStyle = color;
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'bevel';
  ctx.stroke();
}

function ellipse(ctx, color, x, y, rx, ry) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  ctx.fill();
}

function rect(ctx, color, x, y, w, h) {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
}

function randomSequence(seed) {
  let state = (seed * 2654435761) >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function rock(ctx, r, big = false) {
  ctx.save();
  ctx.scale(r / 16, r / 16);
  const silhouette = big
    ? [-16, 6, -15, -4, -9, -12, -4, -14, 5, -14, 13, -9, 16, -2, 15, 7, 9, 13, -4, 15, -12, 12]
    : [-15, 5, -13, -5, -6, -12, 4, -14, 12, -9, 16, 1, 13, 9, 5, 13, -7, 13, -13, 10];
  polygon(ctx, '#788783', silhouette, '#2c3634', 2.5);
  polygon(ctx, '#adb3a1', [-12, -5, -6, -11, 4, -12, 8, -9, 1, -7, -5, -3, -13, 1]);
  polygon(ctx, '#929e96', [-12, 1, -6, -3, 1, -6, 7, -3, 6, 3, -2, 6, -10, 6]);
  polygon(ctx, '#697875', [1, -6, 8, -9, 12, -7, 15, 0, 11, 4, 6, 3, 7, -3]);
  polygon(ctx, '#505f5e', [-11, 7, -2, 7, 6, 4, 12, 4, 15, 0, 13, 8, 5, 12, -6, 12]);
  line(ctx, '#bac0ab', 1.15, -10, -5, -5, -9, 1, -11);
  line(ctx, '#73837d', 1, 1, -5, -2, -1, -5, 1);
  rect(ctx, '#bdc1af', -7, -4, 3, 1.5);
  if (big) line(ctx, '#536560', 1.5, 10, -6, 8, -1, 4, 0, 2, 3);
  ctx.restore();
}

function bomb(ctx, r, big, t = 0) {
  ctx.save();
  ctx.scale(r / 16, r / 16);
  const metal = big ? '#474e50' : '#4c5a5b';
  polygon(
    ctx,
    metal,
    [
      -6, -13, -2, -15, 5, -14, 12, -10, 15, -4, 16, 3, 13, 10, 6, 15, -6, 15, -12, 11, -15, 5, -15, -4, -11,
      -10,
    ],
    '#262b2a',
    2,
  );
  polygon(
    ctx,
    big ? '#798180' : '#879491',
    [-12, -5, -9, -10, -4, -12, 2, -12, -2, -8, -5, -7, -7, -3, -10, -1, -13, -2],
  );
  polygon(ctx, '#343c3c', [-12, 8, -6, 11, 1, 11, 8, 7, 12, 1, 15, -2, 15, 4, 12, 10, 5, 14, -5, 14]);
  rect(ctx, '#bec4ae', -9, -8, 3, 2);
  if (big) {
    polygon(ctx, '#a7533c', [-13, -4, -8, -1, 2, 1, 11, 0, 15, -2, 15, 3, 11, 5, 1, 6, -8, 4, -14, 1]);
    line(ctx, '#ce7e52', 1.3, -12, -3, -7, 0, 2, 2, 10, 1);
  }
  polygon(ctx, '#8b7960', [-2, -14, -1, -18, 5, -17, 6, -13, 3, -12], '#333634', 1.3);
  line(ctx, '#493c2d', 3.8, 2, -16, 5, -21, 9, -21, 12, -25);
  line(ctx, '#bfa87a', 1.8, 2, -16, 5, -21, 9, -21, 12, -25);
  const spark = Math.sin(t * 15) * 1.2;
  polygon(ctx, '#c97b42', [
    12,
    -30 - spark,
    13,
    -27,
    16,
    -28,
    14,
    -25,
    17,
    -23,
    13,
    -24,
    11,
    -21,
    11,
    -24,
    8,
    -25,
    11,
    -26,
  ]);
  rect(ctx, '#ffe7a1', 11, -27, 2.4, 2.4);
  ctx.restore();
}

const ammunition = new Map(
  ['small-stone', 'big-stone', 'small-bomb', 'big-bomb', 'siege-bomb', 'magic-bomb', 'scatter-shot', 'frost-orb'].map((id) => {
    const image = new Image();
    image.src = new URL('./assets/ammo-' + id + '.webp', import.meta.url).href;
    return [id, image];
  }),
);

// Separate tongues of flame curl around a solid incandescent projectile.
function paintFireball(frame) {
  const surface = document.createElement('canvas');
  surface.width = surface.height = 144;
  const ctx = surface.getContext('2d');
  ctx.translate(72, 72);
  ctx.scale(3, 3);
  const glow = ctx.createRadialGradient(0, 0, 3, 0, 0, 23);
  glow.addColorStop(0, 'rgba(255,171,29,.93)');
  glow.addColorStop(0.56, 'rgba(255,117,14,.34)');
  glow.addColorStop(1, 'rgba(255,91,11,0)');
  ellipse(ctx, glow, 0, 0, 23, 23);
  for (let i = 0; i < 6; i++) {
    const phase = (frame * TAU) / 6;
    const reach = 12.5 + 4.4 * Math.sin(phase + i * 2.3);
    ctx.save();
    ctx.rotate((i * TAU) / 6 + Math.sin(phase + i) * 0.11);
    ctx.beginPath();
    ctx.moveTo(-6, -3.5);
    ctx.bezierCurveTo(-12.8, -5.7, -6.2, -11, -2.3, -reach - 2);
    ctx.bezierCurveTo(-4, -9.4, 1.4, -11.4, 4.3, -8);
    ctx.bezierCurveTo(6.9, -3.2, 1.7, -1.7, -6, -3.5);
    ctx.fillStyle = i % 2 ? '#f95710' : '#ff8b12';
    ctx.fill();
    ctx.restore();
  }
  const core = ctx.createRadialGradient(-2.8, -3.1, 0.3, 0, 0.6, 10.3);
  core.addColorStop(0, '#ffffe2');
  core.addColorStop(0.38, '#fff99d');
  core.addColorStop(0.75, '#ffc323');
  core.addColorStop(1, '#ea4209');
  ellipse(ctx, core, 0, 0, 9.4, 9.2);
  ctx.beginPath();
  ctx.moveTo(-7.3, 1.1);
  ctx.bezierCurveTo(-6.9, 5.6, 0.3, 8.7, 5.5, 3.2);
  ctx.bezierCurveTo(2.5, 8.9, -6.2, 8.5, -7.3, 1.1);
  ctx.fillStyle = '#fff4a0';
  ctx.fill();
  return surface;
}

const fireballFrames = Array.from({ length: 6 }, (_, i) => paintFireball(i));

const siegeFuseLight = document.createElement('canvas');
siegeFuseLight.width = siegeFuseLight.height = 128;
{
  const ctx = siegeFuseLight.getContext('2d');
  const glow = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  glow.addColorStop(0, 'rgba(255,174,66,.52)');
  glow.addColorStop(0.49, 'rgba(255,176,65,.45)');
  glow.addColorStop(0.68, 'rgba(255,156,45,.29)');
  glow.addColorStop(0.91, 'rgba(255,166,65,.06)');
  glow.addColorStop(1, 'rgba(235,97,23,0)');
  rect(ctx, glow, 0, 0, 128, 128);
}
function drawAmmo(ctx, id, radius, time, live = false) {
  if (id === 'magic-bomb') {
    const orb = ammunition.get(id);
    if (orb.complete && orb.naturalWidth) {
      const width = radius * 2.22;
      const height = width * orb.naturalHeight / orb.naturalWidth;
      ctx.drawImage(orb, -width / 2, -height / 2, width, height);
    } else ellipse(ctx, '#ae83e5', 0, 0, radius, radius);
    if (live) {
      ctx.save();
      ctx.rotate(time * 1.8);
      ctx.beginPath();
      ctx.ellipse(0, 0, radius * 1.28, radius * 0.69, 0, Math.PI * 0.08, Math.PI * 0.92);
      ctx.lineWidth = radius * 0.083;
      ctx.strokeStyle = '#e4c8fcbd';
      ctx.stroke();
      ctx.restore();
    }
    return;
  }
  if (live && id === 'siege-bomb') {
    const halo = radius * (1.52 + 0.15 * Math.sin(time * 3.2));
    ctx.drawImage(siegeFuseLight, -halo, -halo, 2 * halo, 2 * halo);
  }
  if (id === 'fireball') {
    const side = radius * 4.8;
    ctx.drawImage(
      fireballFrames[Math.floor(time * 12) % fireballFrames.length],
      -side / 2,
      -side / 2,
      side,
      side,
    );
    return;
  }
  const image = ammunition.get(id);
  if (image?.complete && image.naturalWidth) {
    const width = radius * 2.15;
    const height = (width * image.naturalHeight) / image.naturalWidth;
    ctx.drawImage(image, -width / 2, id.endsWith('bomb') ? radius - height : -height / 2, width, height);
  } else if (id?.endsWith('bomb')) bomb(ctx, radius, id.startsWith('big') || id === 'siege-bomb', time);
  else rock(ctx, radius, id === 'big-stone');
}

export function drawAmmoIcon(canvas, id) {
  const pixelRatio = Math.max(3, Math.min(5, window.devicePixelRatio || 1));
  canvas.width = 72 * pixelRatio;
  canvas.height = 52 * pixelRatio;
  const ctx = canvas.getContext('2d');
  function paint() {
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    ctx.clearRect(0, 0, 72, 52);
    ctx.save();
    ctx.translate(36, id.endsWith('bomb') ? 32 : 28);
    drawAmmo(ctx, id, id.startsWith('big') ? 17 : 13, 0);
    ctx.restore();
  }
  const image = ammunition.get(id);
  if (image && !image.complete) image.addEventListener('load', paint, { once: true });
  paint();
}

function ambient(ctx, t, level = 0) {
  if (level === 0 || level === 4) {
    const look = t % 9 > 6.8 && t % 9 < 8.5;
    const x = 306 + Math.sin(t * 0.07) * 1.5,
      y = GROUND - 6;
    const height = look ? 16.4 : 13.9;
    ellipse(ctx, 'rgba(44,48,31,.2)', x, y, 8.2, 1.1);
    sprite(ctx, look ? 'unicorn-look' : 'unicorn', x - 13, y - height, 26, height);
  }
  const fairyX = 506 + Math.sin(t * 0.46) * 18 + Math.cos(t * 0.27) * 7;
  const fairyY = 316 + Math.sin(t * 0.8) * 6 + Math.cos(t * 0.43) * 8;
  const up = Math.sin(t * 9) > 0;
  ctx.save();
  ctx.translate(fairyX, fairyY);
  ellipse(ctx, 'rgba(255,241,169,.10)', 0, 0, 6.5, 6.5);
  sprite(ctx, up ? 'fairy-up' : 'fairy', up ? -3.0 : -4.6, up ? -7 : -5.2, up ? 6.8 : 9.6, up ? 11.8 : 10);
  for (let i = 0; i < 3; i++) {
    const phase = (t * 0.82 + i / 3) % 1;
    ctx.globalAlpha = 1 - phase;
    ellipse(ctx, '#ffe3ab', -3 - phase * 12, 1 + Math.sin(phase * 5) * 3, 0.62, 0.62);
  }
  ctx.restore();
  // Fireflies stay low in the valley. Distant swallows cross only the open sky.
  for (let i = 0; i < 7; i++) {
    const x = 248 + i * 86 + Math.sin(t * 0.41 + i * 2.7) * 12,
      y = 339 + (i % 4) * 10 + Math.sin(t * 0.78 + i * 3.2) * 4;
    const glow = Math.pow((1 + Math.sin(t * 1.4 + i * 5.3)) / 2, 4);
    if (glow < 0.38) continue;
    ctx.globalAlpha = glow * 0.78;
    rect(ctx, level === 1 ? '#cfebda' : '#fff1ad', x, y, 2, 2);
  }
  ctx.globalAlpha = 0.63;
  for (let i = 0; i < 3; i++) {
    const x = 423 + ((t * 3.8) % 145) + i * 12,
      y = 80 + Math.sin(t * 0.25) * 3 + (i === 1 ? -5 : i === 2 ? -2 : 0);
    const wing = Math.sin(t * 4.5 + i * 1.5) * 1.3;
    line(
      ctx,
      '#456b69',
      1.4,
      x - 3,
      y - 1 + wing,
      x - 1,
      y + wing * 0.4,
      x,
      y + 1,
      x + 2,
      y - 1 + wing,
      x + 4,
      y - 1 + wing,
    );
  }
  ctx.globalAlpha = 1;
}

function drawPennant(ctx, x, y, time, seed, wind) {
  ctx.save();
  ctx.translate(x, y);
  line(ctx, '#503d2a', 2.4, 0, 0.5, 0, -34);
  line(ctx, '#d8b77b', 0.75, -0.55, 0, -0.55, -34);
  polygon(ctx, '#d9b879', [-2, -34, 0, -38, 2, -34, 0, -32], '#715535', 0.65);
  const breeze = clamp(Math.abs(wind) / 24, 0, 1);
  ctx.scale(wind < 0 ? -1 : 1, 1);
  const width = 24 + 11 * breeze,
    height = 16,
    strips = 10;
  const lift = (u) =>
    u * (3.5 * (1 - breeze) + Math.sin(time * (2.2 + 2.4 * breeze) + seed - u * 5.5) * (1.1 + 1.8 * breeze));
  for (let i = 0; i < strips; i++) {
    const a = i / strips,
      b = (i + 1) / strips,
      dy = lift(a),
      span = width / strips;
    ctx.save();
    ctx.transform(1, (lift(b) - dy) / span, 0, 1, 0.8 + a * width, -32 + dy);
    sampleSprite(ctx, 'pennant', a, 0, 1 / strips, 1, 0, 0, span + 0.035, height);
    ctx.restore();
  }
  ctx.restore();
}

// These soft shadows are stamped repeatedly, including under loose rubble.
function buildContactShadow() {
  const contact = document.createElement('canvas');
  contact.width = 96;
  contact.height = 32;
  const c = contact.getContext('2d');
  c.scale(3, 1);
  const floor = c.createRadialGradient(16, 16, 0, 16, 16, 16);
  floor.addColorStop(0, 'rgba(20,24,26,.81)');
  floor.addColorStop(0.34, 'rgba(25,29,29,.56)');
  floor.addColorStop(0.69, 'rgba(29,32,31,.18)');
  floor.addColorStop(0.88, 'rgba(29,32,31,.045)');
  floor.addColorStop(1, 'rgba(31,33,31,0)');
  c.fillStyle = floor;
  c.fillRect(0, 0, 32, 32);

  return contact;
}

function drawGroundShadows(ctx, sim, bodies, contact, view, minGround) {
  for (const b of bodies) {
    if (
      b.kind === 'torch' ||
      b.kind === 'projectile' ||
      b.x + b.width < view.x ||
      b.x - b.width > view.x + view.width
    )
      continue;
    const foot = b.body.bounds.max.y;
    if (foot < minGround - 9) continue;
    const floor = sim.terrainHeight(b.x),
      gap = floor - foot;
    if (gap > 9 || gap < -6) continue;
    const width = Math.min(78, b.width * 1.65 + 8);
    ctx.globalAlpha = (1 - Math.max(0, gap) / 11) * (1 - (b.dustProgress || 0));
    ctx.drawImage(contact, b.x - width * 0.43, floor - 3.1, width, 8.4);
  }
  ctx.globalAlpha = 1;
}

const stones = ['limestone', 'stone', 'graystone', 'limestone', 'repaired', 'limestone', 'graystone'];

// Paint once at high resolution. Each flight is fastened to its own floor slab.
function paintStairs() {
  const image = document.createElement('canvas');
  image.width = 320;
  image.height = 216;
  const c = image.getContext('2d');
  c.scale(4, 4);
  const gradient = c.createLinearGradient(0, 3, 0, 53);
  gradient.addColorStop(0, '#987e59');
  gradient.addColorStop(1, '#574a3a');
  c.fillStyle = gradient;
  c.beginPath();
  c.moveTo(0, 51);
  for (let i = 0; i < 10; i++) {
    const top = 48 - i * 4.8;
    c.lineTo(i * 8, top);
    c.lineTo((i + 1) * 8, top);
  }
  c.lineTo(80, 10);
  c.lineTo(7, 54);
  c.lineTo(0, 54);
  c.fill();
  for (let i = 0; i < 10; i++) {
    const top = 48 - i * 4.8;
    c.fillStyle = '#c9b995';
    c.fillRect(i * 8, top, 8.6, 1.3);
    c.fillStyle = '#4a423b';
    c.fillRect(i * 8, top + 1.3, 1.2, 3.3);
  }
  c.strokeStyle = '#453a32';
  c.lineWidth = 1.7;
  c.beginPath();
  for (let i = 0; i <= 3; i++) {
    const x = 5 + i * 20, y = 47 - i * 12;
    c.moveTo(x, y);
    c.lineTo(x, y - 8);
  }
  c.moveTo(2, 40.8);
  c.lineTo(68, 1.2);
  c.stroke();
  c.strokeStyle = '#b19b72';
  c.lineWidth = 0.8;
  c.beginPath();
  c.moveTo(2, 39.8);
  c.lineTo(68, 0.2);
  c.stroke();
  return image;
}

function drawMasonry(ctx, b, tint) {
  const w = b.width,
    h = b.height,
    x = -w / 2,
    y = -h / 2;
  const pick = (n) => stones[(b.id * 11 + n * 3) % stones.length];
  if (b.detail === 'column') {
    const collar = h * 0.13, inset = w * 0.075;
    tintedFace(ctx, 'limestone', tint, x + inset, y + collar, w - inset * 2, h - collar * 2);
    ctx.fillStyle = '#3a39364a';
    ctx.fillRect(x + w * 0.68, y + collar, w * 0.06, h - collar * 2);
    ctx.fillStyle = '#fff1c943';
    ctx.fillRect(x + w * 0.21, y + collar, w * 0.045, h - collar * 2);
    tintedFace(ctx, pick(1), tint, x, y, w, collar + 0.25);
    tintedFace(ctx, pick(2), tint, x, y + h - collar, w, collar);
    return;
  }
  if (b.detail === 'curtain' || b.detail === 'battlement' || b.detail === 'banner' || b.detail === 'watch') {
    tintedFace(ctx, pick(0), tint, x, y, w, h);
    return;
  }
  const courses = h > 25 ? 2 : 1;
  const rowHeight = h / courses;
  for (let row = 0; row < courses; row++) {
    const count = Math.max(1, Math.round(w / 34));
    const blockWidth = w / count;
    for (let i = 0; i < count; i++) {
      const pos = x + i * blockWidth;
      const py = y + row * rowHeight;
      tintedFace(ctx, pick(row + i), tint, pos, py, blockWidth + 0.1, rowHeight + 0.12);
    }
  }
}

const scarPaths = new WeakMap();
const fractureInk = { glass: '#dffffa', stone: '#514a40', wood: '#503123', steel: '#42505a' };
const fractureRim = { glass: '#438780', stone: '#cabba7', wood: '#d6a46a', steel: '#c3ced1' };

function makeScar(b, growth) {
  const path = new Path2D();
  const random = randomSequence(b.id + 43);
  const origin = (random() - 0.5) * 0.3;
  // Work along the length of each member so splits follow upright posts as well as beams.
  const upright = b.height > b.width;
  function trace(...coords) {
    for (let i = 0; i < coords.length; i += 2) {
      const x = (upright ? coords[i + 1] : coords[i]) * b.width;
      const y = (upright ? coords[i] : coords[i + 1]) * b.height;
      if (i === 0) path.moveTo(x, y);
      else path.lineTo(x, y);
    }
  }
  if (b.material === 'glass') {
    const turn = random();
    for (let i = 0; i < 6; i++) {
      const angle = turn + (i + random() * 0.35) * TAU / 6;
      const dx = Math.cos(angle) * growth * 0.32, dy = Math.sin(angle) * growth * 0.48;
      trace(origin, 0, origin + dx * 0.56, dy * 0.36, origin + dx, dy);
    }
  } else if (b.material === 'wood') {
    trace(-0.49, origin, -0.49 + growth * 0.35, origin + 0.08, -0.49 + growth * 0.91, origin + 0.03);
    if (growth > 0.58) trace(-0.49 + growth * 0.35, origin + 0.08, -0.49 + growth * 0.65, origin + 0.21);
  } else if (b.material === 'steel') {
    // Short creases on the compressed flange follow the metal as the girder buckles.
    const edge = b.bend < 0 ? -0.47 : 0.47;
    for (let i = 0; i < 3; i++) {
      const x = origin + i * 0.042;
      trace(x, edge, x + 0.027, edge * (1 - growth * 0.58), x + 0.032, edge * (1 - growth));
    }
  } else {
    trace(origin, -0.49, origin - 0.04, -0.49 + 0.25 * growth, origin + 0.04, -0.49 + 0.47 * growth,
      origin - 0.06, -0.49 + 0.72 * growth, origin - 0.03, -0.49 + 0.96 * growth);
    if (growth > 0.58) trace(origin + 0.04, -0.49 + 0.47 * growth, origin + 0.17, -0.49 + growth * 0.62);
  }
  return path;
}

function scar(ctx, b) {
  const stage = Math.round(b.damage * 16);
  let cached = scarPaths.get(b);
  if (!cached || cached.stage !== stage) {
    cached = { stage, path: makeScar(b, 0.25 + 0.75 * stage / 16) };
    scarPaths.set(b, cached);
  }
  ctx.lineJoin = 'bevel';
  ctx.lineWidth = b.material === 'glass' ? 1.1 : 1.8;
  ctx.strokeStyle = fractureRim[b.material];
  ctx.stroke(cached.path);
  ctx.lineWidth = b.material === 'glass' ? 0.65 : 0.95;
  ctx.strokeStyle = fractureInk[b.material];
  ctx.stroke(cached.path);
}

// Every coal plate follows the timber grain. Bake the advancing scorch and
// widening fissures once so an entire burning room shares its texture samples.
const COAL_W = 224,
  COAL_H = 64,
  COAL_STEPS = 24,
  COAL_VARIANTS = 3;
function paintCharcoal() {
  const canvas = document.createElement('canvas');
  canvas.width = COAL_W * 6;
  canvas.height = COAL_H * 4 * COAL_VARIANTS;
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(COAL_W, COAL_H);
  const count = COAL_W * COAL_H;
  const arrival = new Float32Array(count);
  const grain = new Float32Array(count);
  const seams = new Float32Array(count);
  for (let variant = 0; variant < COAL_VARIANTS; variant++) {
    const random = randomSequence(193 + variant * 61);
    for (let y = 0, i = 0; y < COAL_H; y++) {
      for (let x = 0; x < COAL_W; x++, i++) {
        const u = x / COAL_W,
          v = y / COAL_H,
          seed = variant * 1.8;
        const curl = Math.sin(u * 9 + v * 5 + seed) * 0.31 + Math.sin(u * 30 + v * 4 - seed) * 0.11;
        const row = v * 5.4 + curl + Math.sin(u * 62 + v * 7) * 0.06;
        const rowId = Math.floor(row);
        const vertical =
          u * (3.8 + 0.5 * Math.sin(rowId + seed)) +
          Math.sin(rowId * 4.78 + seed) * 2.4 +
          Math.sin(v * 36 + rowId * 4 + seed) * 0.08;
        const side = Math.abs(vertical - Math.round(vertical)) * 1.7;
        const edge = Math.abs(row - Math.round(row));
        const nick = random() * 0.032;
        seams[i] = Math.min(side, edge) + nick;
        grain[i] =
          Math.sin(v * 185 + curl * 6) * 4.4 +
          Math.sin(v * 94 + u * 8 + curl) * 4 +
          random() * 12 +
          Math.sin(u * 35 + rowId * 1.1) * 2.3;
        arrival[i] =
          0.03 +
          0.43 * (0.5 + 0.5 * Math.sin(u * 5.4 - v * 1.9 + seed)) +
          0.2 * (0.5 + 0.5 * Math.sin(v * 8.6 + u * 15 + seed)) +
          0.08 * random();
      }
    }
    for (let frame = 0; frame < COAL_STEPS; frame++) {
      const progress = frame / (COAL_STEPS - 1);
      const shrink = 0.01 + Math.max(0, progress - 0.2) * 0.17;
      for (let i = 0, j = 0; i < count; i++, j += 4) {
        const soot = clamp((progress * 1.37 - arrival[i]) * 3.0, 0, 1);
        const cracks = clamp((shrink - seams[i]) / 0.034, 0, 1);
        const recess = cracks * (13 + progress * 7);
        const rim = Math.max(0, 1 - Math.abs(seams[i] - shrink - 0.028) / 0.039);
        const heat = Math.max(0, 1 - Math.abs(progress - 0.63) / 0.3);
        const ember = heat * cracks * Math.max(0, (grain[i] - 11) * 0.12);
        const tone = 39 - progress * 13 + grain[i] * 0.77 + rim * progress * 20 - recess;
        image.data[j] = tone + (1 - progress) * 28 + ember * 140;
        image.data[j + 1] = tone + (1 - progress) * 3 + ember * 38;
        image.data[j + 2] = tone - (1 - progress) * 13 + progress * 2;
        image.data[j + 3] = Math.round(soot * (212 + 43 * progress));
      }
      ctx.putImageData(image, (frame % 6) * COAL_W, (variant * 4 + Math.floor(frame / 6)) * COAL_H);
    }
  }
  return canvas;
}

let charcoal;
function drawCharcoal(ctx, b, x, y, w, h) {
  if (b.material !== 'wood' || !(b.burn >= 0.01) || !charcoal) return;
  const frame = Math.min(COAL_STEPS - 1, Math.round(b.burn * (COAL_STEPS - 1)));
  const sx = (frame % 6) * COAL_W,
    sy = ((b.id % COAL_VARIANTS) * 4 + Math.floor(frame / 6)) * COAL_H;
  if (h > w) {
    ctx.save();
    ctx.translate(x + w, y);
    ctx.rotate(Math.PI / 2);
    ctx.drawImage(charcoal, sx, sy, COAL_W, COAL_H, 0, 0, h, w);
    ctx.restore();
  } else ctx.drawImage(charcoal, sx, sy, COAL_W, COAL_H, x, y, w, h);
}

function drawBlock(ctx, b, time, wind, stamp, finish) {
  const w = b.width,
    h = b.height;
  if (b.roofType) {
    drawRoof(ctx, b);
    if (b.damage > 0.18 || b.burn > 0.01) {
      ctx.save();
      ctx.beginPath();
      for (const [index, point] of b.vertices.entries()) {
        if (index === 0) ctx.moveTo(point.x, point.y);
        else ctx.lineTo(point.x, point.y);
      }
      ctx.closePath(); ctx.clip();
      if (b.damage > 0.18) scar(ctx, b);
      drawCharcoal(ctx, b, -w / 2, -2 * h / 3, w, h);
      ctx.restore();
    }
    return;
  }
  if (b.detail === 'banner') drawPennant(ctx, 0, -h / 2 + 1, time, b.id, wind);
  if (stamp && !b.bend && !b.burn) drawStamp(ctx, stamp);
  else drawBlockFace(ctx, b, finish);
  if (b.damage > 0.18) scar(ctx, b);
  drawCharcoal(ctx, b, -w / 2, -h / 2, w, h);
}

function drawBlockFace(ctx, b, finish) {
  const w = b.width, h = b.height;
  drawBlockDepth(ctx, b);
  if (!spriteReady()) {
    rect(
      ctx,
      { stone: '#9a9686', wood: '#94704b', glass: '#96c7c3', steel: '#66777d' }[b.material] || '#8a8e81',
      -w / 2,
      -h / 2,
      w,
      h,
    );
  } else if (b.material === 'stone') drawMasonry(ctx, b, finish.stone);
  else {
    const upright = h > w;
    ctx.save();
    if (upright) ctx.rotate(Math.PI * 0.5);
    const length = upright ? h : w,
      thickness = upright ? w : h;
    if (b.material === 'steel' && b.bend) {
      const n = 10;
      for (let i = 0; i < n; i++) {
        const offset = Math.sin(((i + 0.5) * Math.PI) / n) * b.bend * Math.min(length * 0.065, 4);
        materialFace(
          ctx,
          'steel',
          -length / 2 + (i * length) / n,
          -thickness / 2 + offset,
          length / n + 0.15,
          thickness,
          i / n, 0, 1 / n, 1,
        );
      }
    } else {
      if (b.material === 'glass') ctx.globalAlpha = 0.89;
      tintedFace(ctx, b.material, finish[b.material], -length / 2, -thickness / 2, length, thickness);
    }
    ctx.restore();
  }
  inlay(ctx, b, finish);
  if (b.growth) growOn(ctx, b);
}

// The cut ends and the shaded soffit behind each painted face move with the
// physical piece. Adjacent blocks therefore make one continuous tower profile.
const edgePigment = {
  stone: ['#59574f', '#373b39'],
  wood: ['#71462c', '#493522'],
  steel: ['#495a62', '#2e3c44'],
  glass: ['rgba(54,103,107,.65)', 'rgba(49,82,87,.68)'],
};
const charredEdges = Array.from({ length: COAL_STEPS }, (_, i) => {
  const burn = i / (COAL_STEPS - 1);
  const side = [113 - 79 * burn, 70 - 39 * burn, 44 - 13 * burn];
  const bottom = [73 - 53 * burn, 53 - 33 * burn, 34 - 13 * burn];
  return [`rgb(${side.join(',')})`, `rgb(${bottom.join(',')})`];
});
// Each body keeps its local-space paths across all camera positions and lighting phases.
const piecePaths = new WeakMap();
function drawBlockDepth(ctx, b) {
  const colors =
    b.material === 'wood' && b.burn > 0
      ? charredEdges[Math.min(COAL_STEPS - 1, Math.round(b.burn * (COAL_STEPS - 1)))]
      : edgePigment[b.material];
  if (!colors) return;
  let paths = piecePaths.get(b);
  if (!paths) {
    const x = b.width / 2,
      y = b.height / 2;
    const depth = Math.min(3.1, Math.min(x, y) * 0.37);
    const drop = depth * 0.72;
    const side = new Path2D();
    side.moveTo(x - 0.3, -y + 0.35);
    side.lineTo(x + depth, -y + drop + 0.2);
    side.lineTo(x + depth, y + drop - 0.3);
    side.lineTo(x - 0.3, y - 0.1);
    const bottom = new Path2D();
    bottom.moveTo(-x + 0.3, y - 0.35);
    bottom.lineTo(x - 0.2, y - 0.35);
    bottom.lineTo(x + depth, y + drop - 0.24);
    bottom.lineTo(-x + depth, y + drop);
    paths = { side, bottom };
    piecePaths.set(b, paths);
  }
  ctx.fillStyle = colors[0];
  ctx.fill(paths.side);
  ctx.fillStyle = colors[1];
  ctx.fill(paths.bottom);
}

const fragmentBase = { wood: '#b17949', steel: '#617a8c', glass: '#64bbc149', stone: '#a69f90' };
function drawFragmentFace(ctx, b, finish) {
  const points = b.vertices;
  if (!points?.length) return;
  let paths = piecePaths.get(b);
  if (!paths) {
    const shape = new Path2D();
    shape.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) shape.lineTo(points[i].x, points[i].y);
    shape.closePath();
    const edge = new Path2D(), lit = new Path2D(), shaded = new Path2D();
    edge.moveTo(points[0].x, points[0].y);
    edge.lineTo(points[1].x, points[1].y);
    for (const [i, p] of points.entries()) {
      const next = points[(i + 1) % points.length];
      // Seen from the middle, an edge above it catches the light.
      const side = p.y + next.y < 0 ? lit : shaded;
      side.moveTo(p.x, p.y);
      side.lineTo(next.x, next.y);
    }
    paths = { shape, edge, lit, shaded };
    piecePaths.set(b, paths);
  }
  ctx.save();
  ctx.fillStyle = fragmentBase[b.material] || '#908777';
  ctx.fill(paths.shape);
  ctx.clip(paths.shape);
  const w = b.width,
    h = b.height;
  tintedFace(ctx, b.material, finish[b.material], -w * 0.6, -h * 0.6, w * 1.2, h * 1.2,
    0.2 + (b.id % 9) / 45, 0.14, 0.45, 0.69);
  if (b.material === 'steel' && Math.min(w, h) > 7) {
    // The rolled rib and the rivets of the girder it came from.
    const long = w >= h, reach = Math.max(w, h) / 2, half = Math.min(w, h) / 2;
    ctx.save();
    if (!long) ctx.rotate(Math.PI / 2);
    ctx.fillStyle = '#1b2a3866';
    ctx.fillRect(-reach, half * 0.28, reach * 2, half * 0.22);
    ctx.fillStyle = '#d3e6f04d';
    ctx.fillRect(-reach, half * 0.5, reach * 2, 0.7);
    for (const x of [-reach * 0.55, reach * 0.55]) {
      ctx.fillStyle = '#1b2a3899';
      ctx.beginPath(); ctx.arc(x, -half * 0.3, 1.25, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#d3e6f0aa';
      ctx.beginPath(); ctx.arc(x - 0.3, -half * 0.3 - 0.3, 0.6, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }
  ctx.lineCap = 'butt';
  if (b.material !== 'glass') {
    ctx.lineWidth = 3.2;
    ctx.strokeStyle = '#ffffff30';
    ctx.stroke(paths.lit);
    ctx.strokeStyle = '#120c1459';
    ctx.stroke(paths.shaded);
  }
  ctx.strokeStyle = fractureRim[b.material];
  ctx.lineWidth = 0.8;
  ctx.stroke(paths.edge);
  // The center of mass of a splinter can sit off-center in its bounding box.
  drawCharcoal(ctx, b, -w * 0.72, -h * 0.72, w * 1.44, h * 1.44);
  ctx.restore();
  if (b.material === 'glass') return;
  // Outside the clip, which would leave saw teeth along a slanted edge.
  ctx.strokeStyle = '#2a2126';
  ctx.lineWidth = 0.7;
  ctx.lineJoin = 'round';
  ctx.stroke(paths.shape);
}

// One immutable image per batch of pieces. Each frame has a transparent gutter
// so filtering its edges at an angle cannot pull in a neighbor's material.
function bakePieces(batch, density, finish) {
  let x = 0, y = 0, rowHeight = 0, sheetWidth = 0;
  const frames = [];
  for (const { piece, stamp } of batch) {
    let left = -piece.width / 2, top = -piece.height / 2;
    let right = -left + 3.2, bottom = -top + 2.4; // beveled ends on intact blocks
    if (piece.vertices) {
      left = top = Infinity;
      right = bottom = -Infinity;
      for (const p of piece.vertices) {
        left = Math.min(left, p.x);
        top = Math.min(top, p.y);
        right = Math.max(right, p.x);
        bottom = Math.max(bottom, p.y);
      }
    }
    if (piece.growth) {
      left -= GROWTH_ROOM.side; right += GROWTH_ROOM.side;
      top -= GROWTH_ROOM.top; bottom = Math.max(bottom, top + GROWTH_ROOM.top + GROWTH_ROOM.bottom);
    }
    left = Math.floor(left * density) - 2;
    top = Math.floor(top * density) - 2;
    const w = Math.ceil(right * density) - left + 2;
    const h = Math.ceil(bottom * density) - top + 2;
    if (w > 1024 || h > 1024) continue;
    if (x && x + w > 1024) {
      x = 0;
      y += rowHeight;
      rowHeight = 0;
    }
    if (y + h > 1024) continue;
    frames.push({ piece, stamp, x, y, w, h, left: left / density, top: top / density });
    sheetWidth = Math.max(sheetWidth, x + w);
    x += w;
    rowHeight = Math.max(rowHeight, h);
  }
  if (!frames.length) return;
  let sheet = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(sheetWidth, y + rowHeight) : null;
  let c = sheet?.getContext('2d');
  if (!c) {
    sheet = document.createElement('canvas');
    sheet.width = sheetWidth;
    sheet.height = y + rowHeight;
    c = sheet.getContext('2d');
  }
  if (!c) return;
  c.imageSmoothingQuality = 'high';
  for (const { piece, x, y, left, top } of frames) {
    c.setTransform(density, 0, 0, density, x - left * density, y - top * density);
    if (piece.vertices) drawFragmentFace(c, piece, finish);
    else drawBlockFace(c, piece, finish);
  }
  const image = sheet.transferToImageBitmap?.() ?? sheet;
  for (const { stamp, x, y, w, h, left, top } of frames) {
    Object.assign(stamp, { image, x, y, w, h, left, top, width: w / density, height: h / density });
  }
}

function drawStamp(ctx, stamp) {
  ctx.drawImage(stamp.image, stamp.x, stamp.y, stamp.w, stamp.h, stamp.left, stamp.top, stamp.width, stamp.height);
}

function drawFragment(ctx, b, stamp, finish) {
  const dust = clamp(b.dustProgress || 0, 0, 1);
  if (dust) {
    ctx.save();
    ctx.globalAlpha *= 1 - dust * dust * (3 - 2 * dust);
    ctx.scale(1 - dust * .18, 1 - dust * .18);
  }
  if (stamp && !b.burn) drawStamp(ctx, stamp);
  else drawFragmentFace(ctx, b, finish);
  if (dust) ctx.restore();
}

function drawTorch(ctx, b) {
  // The wick is eight world pixels above the body's center. Its last lit
  // world position can be far away after the fixture detaches and rolls.
  line(ctx, '#4a3327', 2.7, 0, b.height * 0.47, 0, -7);
  line(ctx, '#997347', 1.1, -0.4, b.height * 0.45, -0.5, -7);
  polygon(ctx, '#576065', [-2.4, -7, 2.4, -7, 1.3, -4, -1.2, -4], '#382e2a', 0.6);
  line(ctx, '#b9a684', 0.8, -2.3, -7, 2.1, -7);
}

// A swallowtail in the crew's teal and gold, streaming with the wind.
function drawCrewFlag(ctx, x, y, time, wind) {
  const turn = wind < 0 ? -1 : 1, breeze = clamp(Math.abs(wind) / 24, 0, 1), long = 17 + 5 * breeze;
  const wave = (u) => u * (4 * (1 - breeze) + Math.sin(time * (2.4 + 2.6 * breeze) - u * 5) * (0.8 + 1.5 * breeze));
  const at = (u, v) => [x + turn * u * long, y + v + wave(u)];
  const top = [0, 0.25, 0.5, 0.75, 1].flatMap((u) => at(u, 1.6 * u)), low = [1, 0.75, 0.5, 0.25, 0].flatMap((u) => at(u, 10 - 1.6 * u));
  polygon(ctx, '#2f8f86', [...top, ...at(0.78, 5), ...low], '#123b3a', 0.9);
  line(ctx, '#f0c45c', 1.3, ...[0.06, 0.3, 0.55, 0.76].flatMap((u) => at(u, 5)));
}
// Riveted iron over the legs of the frame.
function drawPlates(ctx) {
  for (const [x, y, turn, w, h] of [[89.2, 331, 0.44, 11.4, 12], [122.6, 331, -0.47, 11.4, 12]]) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(turn);
    rect(ctx, '#211d20', -w / 2 - 0.5, -h / 2 - 0.5, w + 1, h + 1);
    rect(ctx, '#5d5a62', -w / 2, -h / 2, w, h);
    rect(ctx, '#8f8d94', -w / 2, -h / 2, w, 0.9);
    rect(ctx, '#3f3b42', -w / 2, h / 2 - 1.3, w, 1.3);
    line(ctx, '#d99a3c', 0.9, -w / 2 + 2.6, 2.6, 0, -2.6, w / 2 - 2.6, 2.6);
    for (const rx of [-1, 1]) for (const ry of [-1, 1]) ellipse(ctx, '#e0a24a', rx * (w / 2 - 1.9), ry * (h / 2 - 1.9), 0.85, 0.85);
    ctx.restore();
  }
}

function drawCatapult(ctx, ammo, time, recovery, ready, theme, reduced, contact, active, distant, wrecked, cheering, gear, wind) {
  const recoil =
    !reduced && recovery < 0.54 ? Math.sin((Math.PI * recovery) / 0.54) * (1 - recovery / 0.54) * 2.7 : 0;
  ctx.save();
  ctx.translate(-recoil, 0);
  if (wrecked) {
    // One axle has gone. The frame settles on its hub.
    ctx.translate(108, GROUND);
    ctx.rotate(-0.13);
    ctx.translate(-108, -GROUND + 7);
  }
  ctx.drawImage(contact, 24, GROUND - 3, 168, 8);
  const baseX = 29,
    baseY = 293,
    baseW = 158,
    baseH = GROUND - baseY;
  const pivotX = baseX + baseW * 0.487,
    pivotY = baseY + baseH * 0.084;
  const armW = Math.hypot(160 - pivotX, 326 - pivotY) / 0.6205,
    armH = armW * 0.201;
  const cupX = armW * 0.619,
    cupY = -armH * 0.222;
  const rest = Math.atan2(326 - pivotY, 160 - pivotX) - Math.atan2(cupY, cupX);
  const flick =
    recovery < 0.16
      ? -Math.sin(((recovery / 0.16) * Math.PI) / 2) * 1.15
      : -Math.pow((1 - recovery) / 0.84, 2) * 1.15;
  const theta = rest + flick + (wrecked ? 0.34 : 0);
  const armX = -armW * 0.307, armY = -armH * 0.378;
  if (active) {
    // Both rims sit behind both sprites, so the arm crossing the chassis
    // doesn't put a bright seam through the middle of the machine.
    ctx.save();
    ctx.globalAlpha *= reduced ? 0.88 : 0.77 + Math.sin(time * 2.5) * 0.19;
    drawCatapultOutline(ctx, 'chassis', baseX, baseY, baseW, baseH, distant);
    ctx.translate(pivotX, pivotY);
    ctx.rotate(theta);
    drawCatapultOutline(ctx, 'arm', armX, armY, armW, armH, distant);
    ctx.restore();
  }
  if (gear.frame && !wrecked) {
    // Better frames fly the crew's colors from the rear of the deck.
    line(ctx, '#4b3320', 2.2, 41, 352, 41, 299);
    line(ctx, '#b98b52', 0.8, 40.6, 352, 40.6, 299);
    ellipse(ctx, '#f0c45c', 41, 298, 1.9, 1.9);
    for (let i = 0; i < Math.min(2, gear.frame); i++) drawCrewFlag(ctx, 41.6, 301 + i * 13, time + i, wind);
  }
  sprite(ctx, 'chassis', baseX, baseY, baseW, baseH);
  if (gear.frame) drawPlates(ctx);
  for (let i = 0; i < Math.min(3, gear.powder); i++)
    sprite(ctx, 'keg', [97, 107.5, 102.3][i], [340.2, 340.2, 328.6][i], 10.4, 14);
  const slingX = pivotX + cupX * Math.cos(theta) - cupY * Math.sin(theta);
  const slingY = pivotY + cupX * Math.sin(theta) + cupY * Math.cos(theta);
  line(ctx, '#594a34', 1.4, 165, 344, (165 + slingX) * 0.5 + 1, (344 + slingY) * 0.5 + 2, slingX, slingY + 2);
  line(
    ctx,
    '#d3b17a',
    0.55,
    165,
    344,
    (165 + slingX) * 0.5 + 1,
    (344 + slingY) * 0.5 + 2,
    slingX,
    slingY + 2,
  );
  ctx.save();
  ctx.translate(pivotX, pivotY);
  ctx.rotate(theta);
  sprite(ctx, 'arm', armX, armY, armW, armH);
  ellipse(ctx, '#93723e', 0, 0, 2.0, 2);
  ellipse(ctx, '#ecce8c', -0.55, -0.6, 0.85, 0.8);
  ctx.restore();
  if (ready) {
    ctx.save();
    ctx.translate(slingX, slingY - 0.7);
    drawAmmo(ctx, ammo, ammo === 'siege-bomb' ? 12 : ammo.startsWith('big') ? 9.2 : 7, time);
    ctx.restore();
  }
  // The workshop's stones wear an iron band and pile up behind the plain ones.
  const pile = [[26, 385, 4], [36, 384, 5], [32, 379, 4], [16, 384, 5.2], [22, 376.5, 4.8], [29, 370.5, 4.6]];
  for (const [i, [x, y, r]] of pile.slice(0, 3 + Math.min(3, gear.stone)).entries()) {
    ctx.save();
    ctx.translate(x, y);
    drawAmmo(ctx, 'small-stone', r, time);
    if (i > 2) {
      ctx.rotate(i * 0.7);
      line(ctx, '#211d20', 2.4, 0, -r * 0.9, r * 0.24, 0, 0, r * 0.9);
      line(ctx, '#98a1a8', 1.3, 0, -r * 0.82, r * 0.24, 0, 0, r * 0.82);
    }
    ctx.restore();
  }
  ctx.restore();
  const role = theme === 1 ? 'gnome' : theme === 4 ? 'elf' : 'dwarf';
  const hop = cheering && !reduced ? Math.abs(Math.sin(time * 7)) * 7 : 0;
  const gesture = !reduced && (time + 0.7) % 5.2 < 0.95 ? '-idle' : '';
  const pose = !reduced && recovery < 0.82 || hop > 2 ? '-action' : gesture;
  const height = role === 'elf' ? 33 : role === 'gnome' ? 29 : 30;
  const width = role === 'dwarf' ? 24 : 20.5;
  ctx.drawImage(contact, 198 - width * 0.65, GROUND - 1.7, width * 1.3, 4.7);
  if (!sprite(ctx, role + pose, 198 - width * 0.5, GROUND - height - hop, width, height))
    sprite(ctx, role, 198 - width * 0.5, GROUND - height - hop, width, height);
}

let strongbox;
function drawStrongbox(ctx, b, time) {
  if (!strongbox) {
    strongbox = document.createElement('canvas');
    strongbox.width = 156;
    strongbox.height = 120;
    const c = strongbox.getContext('2d');
    c.scale(5, 5);
    c.translate(15.6, 13.5);
    c.lineJoin = 'round';
    c.strokeStyle = '#1c130c';
    c.lineWidth = 1.6;
    const wood = c.createLinearGradient(0, -10, 0, 9);
    wood.addColorStop(0, '#b26a35'); wood.addColorStop(0.45, '#8a4b25'); wood.addColorStop(1, '#5a2e19');
    const gold = c.createLinearGradient(0, -10, 0, 9);
    gold.addColorStop(0, '#ffe9a0'); gold.addColorStop(0.5, '#e3a93e'); gold.addColorStop(1, '#a06a20');
    const lid = new Path2D('M-13 -2V-5Q-13 -10 -8 -10H8Q13 -10 13 -5V-2Z');
    c.fillStyle = wood;
    for (const paint of ['stroke', 'fill']) { c[paint](lid); c[paint](new Path2D('M-13 -2H13V9H-13Z')); }
    c.fillStyle = '#00000038';
    for (const y of [1.6, 5.2]) c.fillRect(-13, y, 26, 0.7);
    c.fillStyle = '#ffe2a03d';
    c.fillRect(-10, -9.2, 20, 1);
    c.fillStyle = gold;
    for (const x of [-10.5, 7.5]) c.fillRect(x, -9.6, 3, 18.6);
    c.fillRect(-13, -2.8, 26, 1.8);
    c.fillStyle = '#3a2412';
    c.fillRect(-3.4, -4.1, 6.8, 7);
    c.fillStyle = gold;
    c.fillRect(-2.6, -3.3, 5.2, 5.4);
    c.fillStyle = '#2b1a0c';
    c.fillRect(-0.6, -1.4, 1.2, 2.4);
  }
  ctx.drawImage(strongbox, -15.6, -13.5, 31.2, 24);
  // A glint every few seconds gives the gold away.
  const glint = (time * 0.4 + b.id * 0.37) % 1;
  if (glint > 0.16) return;
  const size = Math.sin(glint / 0.16 * Math.PI) * 6;
  ctx.fillStyle = '#fffbe0';
  polygon(ctx, '#fffbe0', [7, -6 - size, 7 + size * 0.18, -6 - size * 0.18, 7 + size, -6, 7 + size * 0.18, -6 + size * 0.18,
    7, -6 + size, 7 - size * 0.18, -6 + size * 0.18, 7 - size, -6, 7 - size * 0.18, -6 - size * 0.18]);
}

function prepareTrajectory(ctx, points, targetX) {
  if (points.length < 2) return null;
  const start = points[0], path = new Path2D();
  path.moveTo(start.x, start.y);
  const direction = Math.sign(points[1].x - start.x);
  const targeted = (targetX - start.x) * direction > 0;
  let remaining = targeted ? Infinity : 800, endX = start.x;
  for (let i = 1; i < points.length && remaining > 0; i++) {
    const a = points[i - 1], b = points[i];
    const dx = b.x - a.x, dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    if (!length) continue;
    const reached = targeted && dx * direction > 0 && (b.x - targetX) * direction >= 0;
    const part = reached ? clamp((targetX - a.x) / dx, 0, 1) : Math.min(1, remaining / length);
    endX = a.x + dx * part;
    path.lineTo(endX, a.y + dy * part);
    if (reached) break;
    remaining -= length;
  }
  const outline = ctx.createLinearGradient(start.x, 0, endX, 0);
  outline.addColorStop(0, '#352b20ee');
  outline.addColorStop(0.65, '#352b20d9');
  outline.addColorStop(1, targeted ? '#352b20bb' : '#352b2000');
  const gold = ctx.createLinearGradient(start.x, 0, endX, 0);
  gold.addColorStop(0, '#fff2cb');
  gold.addColorStop(0.65, '#ffdc91');
  gold.addColorStop(1, targeted ? '#ffdc91dd' : '#ffdc9100');
  return { path, outline, gold };
}

function drawTrajectory(ctx, guide, pixel, recovery) {
  if (!guide) return;
  ctx.save();
  const opacity = 0.44 + 0.56 * recovery;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash([2.8 * pixel, 9 * pixel]);
  ctx.strokeStyle = guide.outline;
  // Feather the offset shadow in screen pixels, reusing the cached dashed path
  // and its end fade. This avoids a full-arc blur surface on each 4K frame.
  ctx.save();
  ctx.translate(0.6 * pixel, 1.8 * pixel);
  ctx.globalAlpha = opacity * 0.09;
  ctx.lineWidth = 10.5 * pixel;
  ctx.stroke(guide.path);
  ctx.globalAlpha = opacity * 0.16;
  ctx.lineWidth = 7.8 * pixel;
  ctx.stroke(guide.path);
  ctx.globalAlpha = opacity * 0.29;
  ctx.lineWidth = 5.7 * pixel;
  ctx.stroke(guide.path);
  ctx.restore();
  ctx.globalAlpha = opacity;
  ctx.lineWidth = 4 * pixel;
  ctx.stroke(guide.path);
  ctx.lineWidth = 1.9 * pixel;
  ctx.strokeStyle = guide.gold;
  ctx.stroke(guide.path);
  ctx.restore();
}

function drawGuard(ctx, b, t, launchAge, reduced, screenScale, shotTime, keepCenter) {
  const reaction = 0.2 + Math.max(0, b.x - 500) * 0.00045 + (b.id % 3) * 0.03;
  const alerted = !reduced && launchAge > reaction && launchAge < reaction + 1.35;
  const gesture = !reduced && (t + b.id * 0.74) % 5.7 < 0.67;
  let pose = alerted ? 2 : gesture ? 1 : 0;
  const foot = b.rig ? 19.5 : b.height / 2;
  const aim = b.gunAngle - b.angle;
  const watchingLeft = b.exterior ? b.exterior === 'left' : (b.home?.x ?? b.x) < keepCenter;
  const facingLeft = Number.isFinite(b.gunAngle) ? Math.cos(b.gunAngle) < 0 : watchingLeft;
  let facing = facingLeft ? -1 : 1;
  const age = shotTime - (b.firedAt ?? -Infinity);
  if ((b.drawingBolt || (age >= 0 && age < 0.44)) && Math.abs(b.angle) < 0.65) {
    facing = Math.cos(aim) < 0 ? -1 : 1;
    const frame = b.drawingBolt ? (shotTime - b.drawStartedAt < 0.065 ? 0 : 1)
      : age < 0.15 ? 2 : age < 0.28 ? 1 : 0;
    pose = shootingPose(reduced ? 1 : frame, Math.atan2(Math.sin(aim), Math.abs(Math.cos(aim))));
  }
  const unit = orcUnit(b.height, screenScale) * (b.role === 'warlord' ? 1.26 : 1);
  if (b.role === 'shaman' || b.role === 'bomber') {
    const casting = b.ward && (!b.ward.up || shotTime - b.ward.hitAt < 0.5 || shotTime - b.ward.raisedAt < 0.8 && b.ward.raisedAt >= 0);
    const figure = b.role === 'shaman' ? (casting ? 'shaman-cast' : 'shaman')
      : b.windupAt !== undefined ? 'bomber-windup' : shotTime - b.threwAt < 0.45 ? 'bomber-throw' : 'bomber';
    const face = b.windupAt !== undefined || shotTime - b.threwAt < 0.45 ? (b.targetSide === 'left' ? -1 : 1) : watchingLeft ? -1 : 1;
    ctx.save();
    ctx.translate(0, foot);
    ctx.scale(face, 1);
    drawFigure(ctx, figure, unit, screenScale);
    ctx.restore();
    return;
  }
  if (b.role === 'warlord') {
    ctx.save();
    ctx.translate(0, foot);
    ctx.scale(facing * unit, unit);
    paintCape(ctx, reduced ? 0 : Math.sin(t * 1.7) * 6);
    ctx.restore();
  }
  if (b.rig && !b.rig.resting) {
    const c = Math.cos(b.angle), s = Math.sin(b.angle);
    for (let i = 0; i < b.rig.legs.length; i++) {
      const leg = b.rig.legs[i].body;
      const dx = leg.position.x - b.x, dy = leg.position.y - b.y;
      ctx.save();
      ctx.translate(c * dx + s * dy, c * dy - s * dx);
      ctx.rotate(leg.angle - b.angle);
      ctx.translate(i ? -6.2 : 6.2, 5.5);
      ctx.scale(facing, 1);
      drawOrcBoot(ctx, facing > 0 ? i : 1 - i, unit, screenScale);
      ctx.restore();
    }
  }
  ctx.save();
  ctx.translate(0, foot);
  ctx.scale(facing, 1);
  if (!b.rig || b.rig.resting) {
    drawOrcBoot(ctx, 0, unit, screenScale);
    drawOrcBoot(ctx, 1, unit, screenScale);
  }
  drawOrcPart(ctx, pose, unit, screenScale);
  if (b.role === 'warlord' || (b.role === 'shield' && b.armor)) {
    ctx.scale(unit, unit);
    if (b.role === 'warlord') paintRegalia(ctx);
    else paintShield(ctx);
  }
  ctx.restore();
}

function drawGuardBolts(ctx, sim, reduced, screenScale) {
  for (const bolt of sim.guardBolts || []) {
    ctx.save();
    ctx.translate(bolt.x, bolt.y);
    const angle = Math.atan2(bolt.dirY, bolt.dirX);
    const travel = Math.max(0, sim.time - bolt.born) * bolt.speed;
    if (travel < 36) {
      const guard = sim.entities.get(bolt.guardId);
      if (guard) {
        const aim = angle - guard.angle, facing = Math.cos(aim) < 0 ? -1 : 1;
        const pitch = Math.atan2(Math.sin(aim), Math.abs(Math.cos(aim)));
        const [tipX, tipY] = crossbowTip(pitch, reduced);
        const unit = orcUnit(guard.height, screenScale);
        const x = facing * tipX * unit, y = (guard.rig ? 19.5 : guard.height / 2) + tipY * unit;
        const c = Math.cos(guard.angle), s = Math.sin(guard.angle);
        const originX = bolt.x - travel * bolt.dirX, originY = bolt.y - travel * bolt.dirY;
        const fade = (1 - travel / 36) ** 2;
        ctx.translate(fade * clamp(guard.x + c * x - s * y - originX, -28, 28),
          fade * clamp(guard.y + s * x + c * y - originY, -28, 28));
      }
    }
    ctx.rotate(angle);
    // The short draw offset has faded completely once the bolt clears its shooter.
    const scale = Math.min(1.65, Math.max(1, 0.9 / screenScale));
    ctx.scale(scale, scale);
    if (!reduced) line(ctx, '#e6cb8b85', 1.6, -22, 0, -5, 0);
    line(ctx, '#29271e', 2.8, -12, 0, -1, 0);
    line(ctx, '#dcb679', 1.1, -12, -0.3, -1, -0.3);
    polygon(ctx, '#b65e46', [-13, -2.1, -8, -1.5, -6.7, 0, -11.5, 0]);
    polygon(ctx, '#ece4ca', [-4.5, -1.6, 0, 0, -4.8, 1.5]);
    ctx.restore();
  }
}

const DEFAULT_VIEW = { x: 0, y: 0, width: WIDTH, height: HEIGHT };

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const effects = createEffects();
  const weather = createWeatherEffects(canvas.parentElement?.querySelector('#weather-sky'));
  const interior = createInterior();
  const lighting = createLighting();
  const tumblers = createTumblers();
  const foes = createFoes();
  charcoal ||= paintCharcoal();
  prepareRoofArt();
  const backdrop = document.getElementById('scenery');
  const state = {
    contactShadow: buildContactShadow(),
    stairArt: paintStairs(),
    stairFloors: null,
    terrain: null,
    terrainSource: null,
    terrainLayout: null,
    launchTime: -10,
    lastTime: null,
    aim: null,
    aimKey: '',
  };
  let stamps = new WeakMap(), stampPhase, stampDensity = 0;
  const blockStamps = new Map(), pending = [], bodyList = [];
  function pieceStamp(b) {
    let stamp = stamps.get(b);
    if (!stamp) {
      if (b.roofType || b.burn || b.bend || !spriteReady()) return;
      if (b.kind === 'block') {
        // Timbers and girders of equal dimensions share one face. Stone also
        // depends on its masonry courses, carved collar and seeded stone color.
        const variant = b.material === 'stone' ? b.detail + '/' + b.id % stones.length : '';
        const growth = state.sky.has(b) ? state.growth : undefined;
        const key = b.material + '/' + b.width + '/' + b.height + '/' + variant + (growth ? '/' + b.id % 6 : '');
        stamp = blockStamps.get(key);
        if (!stamp) {
          stamp = {};
          blockStamps.set(key, stamp);
          const { id, material, detail, width, height } = b;
          pending.push({ piece: { id, material, detail, width, height, growth }, stamp });
        }
      } else {
        if (!b.vertices?.length) return;
        stamp = {};
        pending.push({ piece: b, stamp });
      }
      stamps.set(b, stamp);
    }
    return stamp.image ? stamp : undefined;
  }
  function drawRoofGrowth(b) {
    let art = state.roofGrowth.get(b);
    const { top, bottom, side } = GROWTH_ROOM, w = b.width + 2 * side, h = b.height + top + bottom;
    if (!art) {
      art = document.createElement('canvas');
      art.width = Math.ceil(w * stampDensity);
      art.height = Math.ceil(h * stampDensity);
      const c = art.getContext('2d');
      c.scale(stampDensity, stampDensity);
      c.translate(w / 2, top + b.height * 2 / 3);
      growOnRoof(c, b, state.growth);
      state.roofGrowth.set(b, art);
    }
    ctx.drawImage(art, -w / 2, -top - b.height * 2 / 3, w, h);
  }
  function reset() {
    weather.reset();
    interior.reset();
    tumblers.reset();
    foes.reset();
    state.stairFloors = null;
    state.sky = null;
    stamps = new WeakMap();
    blockStamps.clear();
    pending.length = 0;
    stampDensity = 0;
    state.terrain = null;
    state.terrainLayout = null;
    state.launchTime = -10;
    state.lastTime = null;
    state.aimKey = '';
    effects.reset();
  }
  function prepare(sim, scenery) {
    if (state.terrainSource === scenery && state.terrainLayout === sim.terrain && state.terrain) return;
    if (!scenery?.complete || !scenery.naturalWidth) return;
    state.terrain = paintTerrain(
      sim.terrain,
      scenery,
      sim.level?.phase || 'day',
      state.terrain,
      sim.level.terrain,
    );
    if (state.terrainLayout !== sim.terrain) state.aimKey = '';
    state.terrainSource = scenery;
    state.terrainLayout = sim.terrain;
  }
  function draw(sim, options = {}) {
    const { angle = 43, power = 70, ammo = 'small-stone', reducedMotion = false } = options;
    const view = options.view || DEFAULT_VIEW;
    const bounds = canvas.getBoundingClientRect();
    const cssW = bounds.width || WIDTH,
      cssH = bounds.height || HEIGHT;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 3840 / cssW, 3840 / cssH) * (options.sharpness ?? 1);
    const w = Math.max(1, Math.round(cssW * pixelRatio)),
      h = Math.max(1, Math.round(cssH * pixelRatio));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const t = options.time ?? performance.now() / 1000;
    const dt = state.lastTime == null ? 0 : clamp(t - state.lastTime, 0, 0.05);
    state.lastTime = t;
    const phase = sim.level?.phase || 'day';
    if (!state.sky) {
      state.sky = new Set(openToSky(sim.bodies));
      state.finish = finishOf(sim.themeIndex);
      state.growth = growthOf(sim.themeIndex, sim.level?.weather);
      state.roofGrowth = new WeakMap();
      const { stone = 1, blast = 1, hull = 0 } = sim.boost ?? {};
      state.gear = { stone: Math.ceil((stone - 1) * 6), powder: Math.ceil((blast - 1) * 12), frame: hull };
    }
    prepareSprites(phase, w / view.width);
    const density = Math.min(6, Math.max(2, Math.ceil(w / view.width)));
    if (density > stampDensity || phase !== stampPhase) {
      stamps = new WeakMap();
      blockStamps.clear();
      pending.length = 0;
      stampDensity = density;
      stampPhase = phase;
    }
    // Limit paint work on impact frames. Newly broken pieces draw directly until
    // their sheet is ready; a burst never has to build a whole tower of stamps.
    if (pending.length) {
      const batch = pending.splice(-16).filter(({ piece }) =>
        !piece.vertices || ((!sim.entities || sim.entities.has(piece.id)) && !piece.burn));
      bakePieces(batch, stampDensity, state.finish);
    }
    const events = options.events ? options.events.slice() : [];
    interior.update(sim, dt, events);
    foes.updateCries(events, dt);
    if (!reducedMotion) tumblers.update(events, dt, (x) => sim.terrainHeight(x));
    for (const event of events) {
      if (event.type !== 'launch') continue;
      state.launchTime = t;
    }
    bodyList.length = 0;
    const source = sim.entities ? sim.entities.values() : sim.bodies;
    for (const e of source) bodyList.push(e);
    const bodies = bodyList;
    const wind = sim.wind ?? sim.level?.wind ?? 0;
    effects.update(
      events,
      bodies,
      dt,
      t,
      reducedMotion,
      sim.themeIndex ?? sim.levelIndex,
      phase,
      sim.terrain,
      wind,
      sim.time,
      sim.level?.weather,
    );
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, w, h);
    const scaleX = w / view.width,
      scaleY = h / view.height;
    ctx.setTransform(scaleX, 0, 0, scaleY, -view.x * scaleX, -view.y * scaleY);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    const shake = effects.getShake();
    ctx.save();
    ctx.translate(shake.x, shake.y);
    const ambientTime = reducedMotion ? 0 : t;
    const scenery = options.scenery || backdrop;
    prepare(sim, scenery);
    weather.drawSky(ctx, sim, view, t, reducedMotion, dt, wind);
    weather.drawAir(ctx, sim, bodies, view, t, reducedMotion, wind, cssW, false);
    if (state.terrain) {
      const g = state.terrain;
      ctx.drawImage(g.canvas, g.left, g.top, g.width, g.height);
    }
    drawGroundShadows(ctx, sim, bodies, state.contactShadow, view, state.terrain?.top ?? GROUND - 90);
    ambient(ctx, ambientTime, sim.themeIndex ?? sim.levelIndex);
    interior.draw(ctx, view);
    effects.drawBehind(ctx);
    const age = t - state.launchTime;
    for (const side of launcherSides) {
      const sling = sim.level?.catapults?.[side];
      if (!sling || sling.x + 155 < view.x || sling.x - 155 > view.x + view.width) continue;
      const wrecked = sim.engines[side].hull <= 0;
      const recovery = sim.recovery(side);
      ctx.save();
      ctx.translate(sling.x, sling.y);
      if (side === 'right') ctx.scale(-1, 1);
      // The cached chassis, arm and crew artwork share this local cup position.
      ctx.translate(-160, -326);
      drawCatapult(ctx, ammo, ambientTime, recovery, recovery === 1 && !wrecked,
        sim.themeIndex ?? sim.levelIndex, reducedMotion, state.contactShadow, side === sim.side && !wrecked, cssW / view.width < 0.65, wrecked, sim.cleared, state.gear, side === 'left' ? wind : -wind);
      ctx.restore();
    }
    state.stairFloors ||= bodies.filter((b) => b.stairs);
    for (const floor of state.stairFloors) {
      if (!sim.entities.has(floor.id)) continue;
      const width = floor.width - 9;
      const rise = sim.level.sections[0].storey - floor.height + 1;
      ctx.save();
      ctx.translate(floor.x, floor.y);
      ctx.rotate(floor.angle);
      if (floor.stairs === 'left') ctx.scale(-1, 1);
      ctx.drawImage(state.stairArt, -width / 2, -floor.height / 2 - rise, width, rise + 1);
      ctx.restore();
    }
    // One transform per piece avoids pushing the entire canvas drawing state for each body.
    ctx.save();
    foes.drawBalloon(ctx, sim, t, reducedMotion, cssW / view.width);
    foes.drawOgre(ctx, sim, t, reducedMotion, cssW / view.width);
    foes.drawSappers(ctx, sim, t, reducedMotion, cssW / view.width);
    const cameraX = shake.x - view.x,
      cameraY = shake.y - view.y;
    for (const b of bodies) {
      const reach = Math.max(b.width, b.height);
      if (b.x + reach < view.x || b.x - reach > view.x + view.width ||
          b.y + reach + 24 < view.y || b.y - reach - 24 > view.y + view.height) continue;
      const angle = b.angle || 0,
        cos = Math.cos(angle),
        sin = Math.sin(angle);
      ctx.setTransform(
        scaleX * cos,
        scaleY * sin,
        -scaleX * sin,
        scaleY * cos,
        (b.x + cameraX) * scaleX,
        (b.y + cameraY) * scaleY,
      );

      if (b.kind === 'orc' && b.body.speed < 0.6 && Math.abs(b.angle) < 0.4) {
        ctx.drawImage(state.contactShadow, -b.width * 0.76, b.rig ? 16.7 : b.height * 0.39, b.width * 1.7, b.height * 0.24);
      } else if ((b.kind === 'barrel' || b.kind === 'strongbox') && b.body.speed < 0.4 && Math.abs(b.angle) < 0.4) {
        ctx.drawImage(
          state.contactShadow,
          -b.width * 0.62,
          b.rig ? 17.5 : b.height * 0.41,
          b.width * 1.38,
          b.height * 0.18,
        );
      }
      if (b.kind === 'orc') drawGuard(ctx, b, ambientTime, age, reducedMotion, cssW / view.width, sim.time,
        sim.level.sections?.[0]?.center ?? WIDTH / 2);
      else if (b.kind === 'barrel')
        sprite(ctx, 'keg', -b.width * 0.53, -b.height * 0.69, b.width * 1.06, b.height * 1.19);
      else if (b.kind === 'strongbox') drawStrongbox(ctx, b, reducedMotion ? 0 : ambientTime);
      else if (b.kind === 'torch') drawTorch(ctx, b);
      else if (b.kind === 'projectile' && !b.vertices) drawAmmo(ctx, b.material, b.radius || b.width / 2, ambientTime, true);
      else if (b.kind === 'fragment' || b.detail === 'split-shot') drawFragment(ctx, b, pieceStamp(b), state.finish);
      else {
        drawBlock(ctx, b, ambientTime, wind, pieceStamp(b), state.finish);
        if (b.roofType && state.growth && !b.burn && state.sky.has(b)) drawRoofGrowth(b);
      }
      if (b.frozenUntil > sim.time) drawFrost(ctx, b, sim.time);
    }
    ctx.restore();
    tumblers.draw(ctx, cssW / view.width);
    lighting.draw(ctx, sim, view, effects.lightSources(sim));
    drawGuardBolts(ctx, sim, reducedMotion, cssW / view.width);
    foes.drawPots(ctx, sim);
    foes.drawWards(ctx, sim, t, reducedMotion);
    if (options.aiming !== false) {
      // A gust changes the upcoming arc even while the pointer stays still.
      const windFrame = sim.level?.gust ? Math.floor(sim.weatherTick / 6) : 0;
      const key = `${sim.side}/${ammo}/${angle}/${power}/${options.aimTargetX}/${windFrame}/${sim.terrainVersion}`;
      if (state.aimKey !== key) {
        state.aimKey = key;
        state.aim = prepareTrajectory(ctx, sim.trajectory(ammo, angle, power), options.aimTargetX);
      }
      const pixel = view.width / cssW * clamp(cssW / 1600, 1, 1.65);
      drawTrajectory(ctx, state.aim, pixel, sim.recovery(sim.side));
    }
    weather.drawAir(ctx, sim, bodies, view, t, reducedMotion, wind, cssW, true);
    effects.drawFront(ctx);
    // Lettering keeps its size on the screen while the camera moves in and out.
    const lettering = clamp(0.9 * view.width / cssW, 0.35, 2.2);
    foes.drawEngines(ctx, sim, lettering);
    foes.drawOgreHealth(ctx, sim, lettering);
    foes.drawFlags(ctx, sim, ambientTime, wind);
    foes.drawLastFew(ctx, sim, lettering, reducedMotion);
    foes.drawWarnings(ctx, sim, lettering);
    foes.drawCries(ctx, view, lettering, reducedMotion);
    ctx.restore();
  }
  return { draw, reset, prepare };
}
