import { spriteCell, spriteRevision, spritesReady } from './sprite-assets.js';
import { BONUS_PALETTE } from './bonus-sprites.js';

const random = (a, b) => a + Math.random() * (b - a);
const TAU = Math.PI * 2;
// Effects retain shared artwork and current playback state only. Repeated bursts
// reuse particle records instead of leaving hundreds of short-lived objects for GC.
export const EFFECT_LIMITS = Object.freeze({ particles: 700, rings: 96, lights: 48, delayed: 72, flares: 6, bursts: 96, ghosts: 8, bolts: 40, textures: 24, sparkTextures: 24 });
const CAPPED_STATES = ['rings', 'lights', 'delayed', 'flares', 'bursts', 'ghosts', 'bolts'];
const EFFECT_STATES = ['particles', ...CAPPED_STATES];
// Capital ships get a short camera response; routine kills and collateral
// bursts keep their impact local so a crowded wave remains readable.
export function explosionIntensity(event) {
  if (event.secondary || event.ground || event.type !== 'explosion') return 0;
  if (event.boss) return 1;
  if (event.midboss || event.role === 'reactor') return .8;
  if (event.player) return .65;
  return Math.max(0, Math.min(.72, ((event.size || 20) - 36) / 36));
}
export const STRIKE_COLORS = Object.freeze({ lightning: '#8ad7ff', eruption: '#ffbb6b', rift: '#c79bff' });
const NEUTRAL_TINT = Object.freeze([1, 1, 1]);
// Where a heavy hull burns, in hull radii from its centre: on the wings, clear of the weak points.
const WOUNDS = Object.freeze([[-.85, .12], [.85, -.06], [-.7, -.42], [.7, .4], [-.6, .5]]);
const lightColors = new Map();
function lightRgb(color) {
  if (!lightColors.has(color)) lightColors.set(color, [1, 3, 5].map(at => parseInt(color.slice(at, at + 2), 16) / 255));
  return lightColors.get(color);
}
const textures = new Map();
// Sparks have their own tiny, preflight-only cache: their palette must never
// displace an explosion texture or allocate artwork during a busy fight.
const sparkTextures = new Map();
const SPARK_SIZES = [8, 16, 32, 64, 128];
const SPARK_PIXELS = SPARK_SIZES.reduce((sum, size) => sum + size * size, 0);
const SPARK_COLORS = ['#fffbea', '#ffbb6b', '#ffc985', '#ddffed', '#ffe88d', '#ffe38a', '#8affd7', '#ff7a8a', '#8ad7ff', '#c9d4dc', '#ffd7a0', '#91ffee'];
function warmSparkTexture(color) {
  if (sparkTextures.has(color) || sparkTextures.size >= EFFECT_LIMITS.sparkTextures) return;
  const levels = SPARK_SIZES.map(size => {
    const canvas = typeof OffscreenCanvas === 'undefined' ? document.createElement('canvas') : new OffscreenCanvas(size, size);
    canvas.width = canvas.height = size;
    const context = canvas.getContext('2d');
    context.fillStyle = color; context.beginPath(); context.arc(size / 2, size / 2, size / 2 - 1, 0, TAU); context.fill();
    return canvas;
  });
  sparkTextures.set(color, levels);
}
let gpuCache = null;
function releaseTexture(canvas) { gpuCache?.release(canvas); canvas.width = canvas.height = 1; }
export function effectTextureStats() {
  let bytes = 0;
  for (const canvas of textures.values()) bytes += canvas.width * canvas.height * 4;
  return { count: textures.size, bytes, sparks: { count: sparkTextures.size, bytes: sparkTextures.size * SPARK_PIXELS * 4 } };
}
let textureRevision = -1;
function texture(key, paint, size = 128) {
  if (textureRevision !== spriteRevision) {
    for (const canvas of textures.values()) releaseTexture(canvas);
    textures.clear(); textureRevision = spriteRevision;
  }
  if (textures.has(key)) {
    const canvas = textures.get(key); textures.delete(key); textures.set(key, canvas);
    return canvas;
  }
  const c = typeof OffscreenCanvas === 'undefined' ? document.createElement('canvas') : new OffscreenCanvas(size, size);
  c.width = c.height = size;
  paint(c.getContext('2d'), size);
  if (textures.size >= EFFECT_LIMITS.textures) {
    const oldest = textures.keys().next().value;
    releaseTexture(textures.get(oldest)); textures.delete(oldest);
  }
  textures.set(key, c);
  return c;
}
function lightTexture(color) {
  return texture(`light:${color}`, (c, size) => {
    const r = size / 2, g = c.createRadialGradient(r, r, 0, r, r, r);
    g.addColorStop(0, color); g.addColorStop(.12, '#ff944766'); g.addColorStop(.55, '#e56f2818'); g.addColorStop(1, '#cc682000');
    c.fillStyle = g; c.fillRect(0, 0, size, size);
  });
}
function fireBloomTexture() {
  return texture('fire-bloom', (c, size) => {
    const r = size / 2, g = c.createRadialGradient(r, r, 0, r, r, r);
    g.addColorStop(0, '#fff7c9d9'); g.addColorStop(.09, '#ffe18fab');
    g.addColorStop(.28, '#ffb54e5e'); g.addColorStop(.62, '#ff68211c'); g.addColorStop(1, '#ed450000');
    c.fillStyle = g; c.fillRect(0, 0, size, size);
  });
}
function lensStreakTexture() {
  return texture('lens-streak', (c, size) => {
    const r = size / 2;
    c.translate(r, r); c.scale(1, .035);
    const g = c.createRadialGradient(0, 0, 0, 0, 0, r);
    g.addColorStop(0, '#fff8d9'); g.addColorStop(.08, '#ffefbce6');
    g.addColorStop(.28, '#ffbd7985'); g.addColorStop(.65, '#ffe7b82e'); g.addColorStop(1, '#ffc57900');
    c.fillStyle = g; c.fillRect(-r, -r, size, size);
  }, 256);
}
function lensGhostTexture() {
  return texture('lens-ghost', (c, size) => {
    const r = size / 2, g = c.createRadialGradient(r, r, 0, r, r, r);
    g.addColorStop(0, '#93cfca00'); g.addColorStop(.4, '#8ac4c20a');
    g.addColorStop(.72, '#b5e4dc66'); g.addColorStop(.86, '#72bcc32e'); g.addColorStop(1, '#639ba700');
    c.fillStyle = g; c.fillRect(0, 0, size, size);
  });
}
function smokeTexture(light = false) {
  const source = spriteCell('effects', light ? 8 : 9);
  if (source) return source;
  return texture(`smoke:${light}`, (c, size) => {
    const mid = size / 2;
    for (let i = 0; i < 7; i++) {
      const angle = i * 2.4, x = mid + Math.cos(angle) * size * .13, y = mid + Math.sin(angle) * size * .13;
      const gradient = c.createRadialGradient(x, y, 0, x, y, size * .31);
      gradient.addColorStop(0, light ? '#adaca373' : '#22282cad'); gradient.addColorStop(.45, light ? '#8c92916b' : '#29333869'); gradient.addColorStop(1, '#1a202600');
      c.fillStyle = gradient; c.fillRect(0, 0, size, size);
    }
  });
}
// Leave room for the camera shake and antialiasing at the viewport edge.
function intersectsView(x, y, rx, ry, W, H) {
  return x + rx >= -32 && x - rx <= W + 32 && y + ry >= -32 && y - ry <= H + 32;
}
function fitSprite(ctx, sprite, x, y, diameter) {
  const scale = diameter / Math.max(sprite.width, sprite.height), width = sprite.width * scale, height = sprite.height * scale;
  ctx.drawImage(sprite, x - width / 2, y - height / 2, width, height);
}
export function warmEffectsTextures(colors = []) {
  for (let i = 0; i < 10; i++) spriteCell('effects', i);
  smokeTexture(); smokeTexture(true);
  fireBloomTexture(); lensStreakTexture(); lensGhostTexture();
  for (const color of new Set(['#ffbb6b', '#ffc985', '#ff9e7d', '#ffe36d', '#ffe8b0', '#ff9ab8', ...colors])) if (color) lightTexture(color);
  for (const color of new Set([...SPARK_COLORS, ...colors])) if (color) warmSparkTexture(color);
}
spritesReady.then(() => warmEffectsTextures());
function ageAndCompact(list, dt) {
  let length = 0;
  for (const p of list) { p.age += dt; if (p.age < p.life) list[length++] = p; }
  list.length = length;
}
function keepNewest(list, limit) {
  if (list.length > limit) { list.copyWithin(0, list.length - limit); list.length = limit; }
}
export class Effects {
  constructor() { this.particles = []; this.particlePool = []; this.rings = []; this.lights = []; this.delayed = []; this.flares = []; this.bursts = []; this.ghosts = []; this.bolts = []; this.shockList = []; this.groundLightList = []; this.fire = null; this.shake = 0; this.flash = 0; this.damagePulse = 0; this.impact = 0; this.impactPeak = 0; this.impactStart = 0; this.impactAge = 0; this.impactDuration = 0; this.glitch = 0; this.signalY = 0; this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches; this.quality = 'high'; this.softLightPass = { width: 0, height: 0 }; this.softLightDraw = ctx => { const pass = this.softLightPass; this.drawLights(ctx, pass.width, pass.height); }; }
  reset() {
    for (const key of EFFECT_STATES) this[key].length = 0;
    this.particlePool.length = 0;
    this.shake = 0; this.flash = 0; this.damagePulse = 0;
    this.impact = this.impactPeak = this.impactStart = this.impactAge = this.impactDuration = this.glitch = 0;
  }
  get memory() {
    return { particleRecords: this.particles.length + this.particlePool.length,
      active: Object.fromEntries(EFFECT_STATES.map(key => [key, this[key].length])),
      textures: effectTextureStats() };
  }
  reserveParticles(count) {
    const remove = Math.max(0, this.particles.length + Math.ceil(count) - EFFECT_LIMITS.particles);
    for (let i = 0; i < remove; i++) this.particlePool.push(this.particles[i]);
    if (remove) { this.particles.copyWithin(0, remove); this.particles.length -= remove; }
  }
  particle(x, y, vx, vy, life, radius, color, smoke = false, ground = false) {
    const p = this.particlePool.pop() || {};
    p.x = x; p.y = y; p.vx = vx; p.vy = vy; p.age = 0; p.life = life; p.radius = radius; p.color = color;
    p.smoke = smoke; p.ground = ground;
    this.particles.push(p);
  }
  /** Jagged lightning between two points; each bolt keeps two shapes and flickers between them. */
  bolt(x, y, toX, toY, color, width = 3, life = .2) {
    const length = Math.hypot(toX - x, toY - y), count = Math.max(3, Math.min(16, Math.round(length / 34)));
    const nx = -(toY - y) / (length || 1), ny = (toX - x) / (length || 1), sway = Math.min(26, length * .12);
    const shape = () => Array.from({ length: count + 1 }, (_, i) => {
      const t = i / count, offset = i && i < count ? random(-sway, sway) : 0;
      return [x + (toX - x) * t + nx * offset, y + (toY - y) * t + ny * offset];
    });
    this.bolts.push({ age: 0, life, color, width, shapes: [shape(), shape()] });
  }
  /** A shader fireball; the plain renderer draws the ring's sprite frames instead. */
  burst(x, y, diameter, life, { tint = NEUTRAL_TINT, smoke = 0, power = 1, vx = 0, vy = 0 } = {}) {
    if (this.fire) this.bursts.push({ x, y, vx, vy, radius: diameter / 2, age: 0, life, seed: Math.random(), smoke, power, tint });
  }
  /** Hull damage on big ships and the pilot: fires break out one by one as they
   * weaken. `astern` is the direction the smoke trails: up behind enemies, down behind friends. */
  smoulder(enemy, dt, astern = -1) {
    const left = enemy.hp / enemy.maxHp, fires = left > .75 ? 0 : left > .5 ? 1 : left > .3 ? 2 : left > .15 ? 3 : 4;
    for (let i = 0; i < fires; i++) {
      if (Math.random() > dt * (6 + (4 - i))) continue;
      const [atX, atY] = WOUNDS[(i + Math.floor(enemy.seed || 0)) % WOUNDS.length], reach = enemy.radius;
      const x = enemy.x + atX * reach, y = enemy.y + atY * reach, size = random(.24, .4) * reach;
      this.reserveParticles(1);
      this.burst(x, y, size * 2, random(.6, 1), { smoke: 1, power: .9, vx: random(-14, 14), vy: 85 * astern });
      this.particle(x, y, random(-90, 90), astern * random(30, 170), random(.2, .55), random(1.2, 2.6), '#ffbb6b', !this.fire && Math.random() < .5);
      if (fires > 2 && !this.reduced && Math.random() < .1) this.bolt(x, y, x + random(-.5, .5) * reach, y + random(-.4, .4) * reach, '#ffe9b8', 1.6, .12);
    }
  }
  /** A dreadnought breaks up from its reactor outwards. */
  sinkHull(x, y, mounts) {
    for (let i = 0; i < 16; i++) {
      const [dx, dy] = mounts[i % mounts.length];
      this.delayed.push({ delay: .1 + i * .1, event: { type: 'explosion', x: x + dx * random(.2, 1), y: y + dy * random(.6, 1.25), size: random(34, 64), secondary: true } });
    }
  }
  /** The citadel burns from the top down as its last guardian falls. */
  razeGround(width, height) {
    for (let i = 0; i < 26; i++) this.delayed.push({ delay: .5 + i * .1, event: { type: 'explosion', x: random(.04, .96) * width, y: (i / 26 * .8 + random(0, .2)) * height, size: random(26, 58), ground: true, secondary: true } });
  }
  emit(event) {
    const { x = 0, y = 0, size = 20 } = event;
    if (event.type === 'explosion' || event.type === 'phase') {
      const boss = event.boss, weight = explosionIntensity(event), count = Math.min(boss ? 130 : 55, Math.round(size * 1.1)) * (this.quality === 'high' ? 1 : .55);
      // A dying hull's momentum carries its fireball; the cap keeps a fast
      // diver's burst readable instead of smearing it across the screen.
      const momentum = Math.hypot(event.vx || 0, event.vy || 0), carry = momentum > 0 ? Math.min(.55, 220 / momentum) : 0;
      const driftX = (event.vx || 0) * carry, driftY = (event.vy || 0) * carry;
      const charges = boss ? 18 : !event.player && weight >= .35 ? (event.midboss ? 6 : 3) : 0;
      for (let i = 0; i < charges; i++) {
        const delay = .1 + i * (boss ? .085 : .09);
        this.delayed.push({ delay, event: { type: 'explosion', x: x + random(-size, size) * .8 + driftX * delay * .6, y: y + random(-size * .7, size * .7) + driftY * delay * .6, size: random(19, boss ? 56 : Math.max(24, size * .68)), secondary: true } });
      }
      const color = event.ground ? (event.color || '#ffc985') : '#ffbb6b';
      this.reserveParticles(count);
      for (let i = 0; i < count; i++) {
        const angle = random(0, TAU), speed = random(25, boss ? 470 : (size * 5 + 50) * (1 + weight * .3));
        this.particle(x, y, Math.cos(angle) * speed + driftX, Math.sin(angle) * speed + driftY, random(.3, boss ? 2.3 : 1.2), random(1.2, size * .12 + 2), color, i % 4 === 0, !!event.ground);
      }
      this.rings.push({ x, y, age: 0, life: boss ? 1.35 : .5 + weight * .25, radius: size * (boss ? 7 : 3 + weight * 2), color, explosion: true, diameter: size * (4 + weight), ground: !!event.ground });
      this.burst(x, y, size * (4.6 + weight * 1.4), (boss ? 2 : .8 + weight * .7) * random(.85, 1.15), { smoke: event.ground ? 1 : .15, power: event.secondary ? .8 : 1, vx: driftX, vy: driftY });
      if (weight >= .35) this.rings.push({ x, y, age: 0, life: boss ? 1.05 : .75, radius: size * (boss ? 8.5 : 5), color: '#ffd7a0' });
      this.lights.push({ x, y, age: 0, life: boss ? 1.05 : .3 + weight * .35, radius: size * (5 + weight), color, fire: true, ground: !!event.ground });
      if (!this.reduced && !event.secondary && (boss || size >= 45)) {
        this.flares.push({ x, y, age: 0, life: boss ? .7 : .48, radius: size * (boss ? 5 : 4), strength: boss ? 1 : .75, ground: !!event.ground });
      }
      this.shake = Math.min(23, this.shake + size * (event.ground ? .028 : .09) + weight * 12);
      this.flash = Math.max(this.flash, boss ? .32 : event.player ? .2 : .03 + weight * .06);
      if (!this.reduced && weight > 0) {
        this.impactStart = this.impact; this.impactPeak = Math.max(this.impact, weight);
        this.impactAge = 0; this.impactDuration = .28 + this.impactPeak * .42;
        if (weight >= .5) { this.glitch = .12; this.signalY = y; }
      }
    } else if (event.type === 'spark') {
      this.reserveParticles(4);
      for (let i = 0; i < 4; i++) this.particle(x, y, random(-100, 100), random(10, 150), random(.1, .22), random(1, 3), '#ddffed');
    } else if (event.type === 'hit') {
      this.shake = Math.max(this.shake, 5);
      this.damagePulse = Math.max(this.damagePulse, event.shield ? .65 : 1);
      this.rings.push({ x, y, age: 0, life: .27, radius: 52, color: event.shield ? '#91ffee' : '#ff6c5e' });
    } else if (event.type === 'pickup') {
      const timed = event.bonus === 'rapid' || event.bonus === 'invulnerable';
      const color = BONUS_PALETTE.rim;
      this.rings.push({ x, y, age: 0, life: timed ? .45 : .32, radius: timed ? 65 : 44, color });
      this.reserveParticles(6);
      for (let i = 0; i < 6; i++) {
        const angle = i * TAU / 6 + random(-.18, .18), speed = random(45, 115);
        this.particle(x, y, Math.cos(angle) * speed, Math.sin(angle) * speed, random(.16, .3), random(1.2, 2.2), '#ddffed');
      }
    } else if (event.type === 'combo') {
      const color = event.combo >= 5 ? '#ffe36d' : '#b8ffe2';
      this.rings.push({ x, y, age: 0, life: .55, radius: 42 + event.combo * 5, color });
      this.shake = Math.min(18, this.shake + 2 + event.combo * .35);
    } else if (event.type === 'blast') {
      this.rings.push({ x, y, age: 0, life: .45, radius: size * 1.9, color: event.color || '#ff9e7d', explosion: true, diameter: size * 2.3 });
      this.burst(x, y, size * 2.5, .5, { tint: lightRgb(event.color || '#ff9e7d'), power: 1.2 });
      this.lights.push({ x, y, age: 0, life: .24, radius: size * 2.8, color: event.color || '#ff9e7d', fire: true });
      this.shake = Math.min(18, this.shake + size * .035);
    } else if (event.type === 'arc') {
      this.bolt(x, y, event.toX, event.toY, event.color || '#ffe88d', 2.6, .16);
      this.reserveParticles(4);
      for (let i = 0; i < 4; i++) this.particle(event.toX, event.toY, random(-150, 150), random(-150, 150), random(.1, .22), random(1.2, 2.6), event.color || '#ffe88d');
    } else if (event.type === 'swallow') {
      this.reserveParticles(2);
      for (let i = 0; i < 2; i++) this.particle(x, y, random(-60, 60), random(-60, 60), random(.1, .2), random(1.2, 2.2), '#d9c2ff');
    } else if (event.type === 'collapse') {
      this.rings.push({ x, y, age: 0, life: .5, radius: size * 2.4, color: '#b48cff' }, { x, y, age: 0, life: .22, radius: size * .9, color: '#fff6ff', closing: true });
      this.lights.push({ x, y, age: 0, life: .4, radius: size * 2.6, color: '#b48cff', fire: false });
      this.reserveParticles(26);
      for (let i = 0; i < 26; i++) { const angle = i * TAU / 26, speed = random(180, 430); this.particle(x, y, Math.cos(angle) * speed, Math.sin(angle) * speed, random(.25, .55), random(1.6, 3.4), i % 3 ? '#c9a8ff' : '#ffffff'); }
      this.shake = Math.min(18, this.shake + 5);
    } else if (event.type === 'strike') {
      const color = STRIKE_COLORS[event.kind];
      this.lights.push({ x, y, age: 0, life: .5, radius: size * 3.4, color, fire: event.kind === 'eruption' });
      this.rings.push({ x, y, age: 0, life: .45, radius: size * 1.15, color });
      this.shake = Math.min(18, this.shake + 5);
      if (event.kind === 'lightning') {
        for (let i = 0; i < 3; i++) this.bolt(x + random(-150, 150), -40, x + random(-14, 14), y + random(-14, 14), color, i ? 2.2 : 6, i ? .22 : .32);
        for (let i = 0; i < 5; i++) { const angle = random(0, TAU); this.bolt(x, y, x + Math.cos(angle) * size, y + Math.sin(angle) * size, color, 2, random(.14, .3)); }
        this.flash = Math.max(this.flash, .12);
      } else if (event.kind === 'eruption') {
        this.burst(x, y, size * 3, .8, { smoke: 1, power: 1.3, vy: -60 });
        this.reserveParticles(22);
        for (let i = 0; i < 22; i++) this.particle(x + random(-30, 30), y + random(-20, 20), random(-260, 260), random(-420, 80), random(.3, .8), random(1.8, 4.6), i % 3 ? '#ffbb6b' : '#fffbea');
      } else {
        this.rings.push({ x, y, age: 0, life: .55, radius: size * 2.1, color, closing: true }, { x, y, age: 0, life: .3, radius: size * 1.5, color: '#fffbea', closing: true });
        this.reserveParticles(20);
        for (let i = 0; i < 20; i++) { const angle = random(0, TAU), reach = random(.8, 1.5) * size; this.particle(x + Math.cos(angle) * reach, y + Math.sin(angle) * reach, -Math.cos(angle) * 330, -Math.sin(angle) * 330, random(.2, .42), random(1.6, 3.4), color); }
      }
    } else if (event.type === 'blocked' && event.shield) {
      // Energy strips a barrier with a bright flare; kinetic rounds glance off
      // in dull sparks; piercing needles also show a hot exit spark.
      this.rings.push({ x, y, age: 0, life: .2, radius: event.strong ? 21 : event.resist ? 11 : 15, color: event.strong ? '#d6f7ff' : event.resist ? '#9fb0bf' : '#8ad7ff' });
      if (event.resist || event.pierce) {
        this.reserveParticles(3);
        for (let i = 0; i < 3; i++) this.particle(x + random(-8, 8), y, random(-140, 140), random(-90, 30), random(.08, .18), random(1, 2.2), event.pierce ? '#ffd7a0' : '#c9d4dc');
      }
    } else if (event.type === 'barrier-break') {
      // The barrier shatters into cyan shards around the hull it protected.
      this.reserveParticles(14);
      for (let i = 0; i < 14; i++) { const angle = i * TAU / 14 + random(-.2, .2), speed = random(90, 240); this.particle(x, y, Math.cos(angle) * speed, Math.sin(angle) * speed, random(.25, .5), random(1.6, 3), '#8ad7ff'); }
      this.rings.push({ x, y, age: 0, life: .4, radius: size * 2.6 + 30, color: '#d6f7ff' });
      this.shake = Math.min(18, this.shake + 2.5);
    } else if (event.type === 'shield-break') {
      // The pilot's collapsing shield vents a pulse; cancelled rounds fizzle.
      this.rings.push({ x, y, age: 0, life: .35, radius: size * 1.15, color: '#91ffee' }, { x, y, age: 0, life: .5, radius: size * .7, color: '#e7fff8' });
      const cancels = event.cancels || [];
      this.reserveParticles(cancels.length);
      for (const [cx, cy] of cancels) this.particle(cx, cy, random(-40, 40), random(-60, 20), random(.2, .4), random(1.4, 2.4), '#91ffee');
      this.damagePulse = Math.max(this.damagePulse, .8); this.shake = Math.min(23, this.shake + 4);
    } else if (event.type === 'weak-hit' || event.type === 'blocked') {
      this.rings.push({ x, y, age: 0, life: .2, radius: event.type === 'blocked' ? 15 : 25, color: event.type !== 'blocked' ? '#fff1a6' : event.shield ? '#8ad7ff' : '#ff8b78' });
    } else if (event.type === 'weak-break') {
      this.emit({ type: 'explosion', x, y, size: size * 1.35, color: '#ffe36d' });
    } else if (event.type === 'nova') {
      // A shockwave from the ship; every cancelled round becomes a gold spark.
      this.rings.push({ x, y, age: 0, life: .75, radius: 1400, color: '#fff1c2' }, { x, y, age: 0, life: .55, radius: 820, color: '#8affd7' });
      this.lights.push({ x, y, age: 0, life: .5, radius: 520, color: '#ffe8b0', fire: true });
      const cancels = event.cancels || [];
      this.reserveParticles(cancels.length * 2);
      for (const [cx, cy] of cancels) for (let i = 0; i < 2; i++) this.particle(cx, cy, random(-60, 60), random(-120, 20), random(.35, .7), random(1.6, 2.8), '#ffe38a');
      this.shake = Math.min(23, this.shake + 14); this.flash = Math.max(this.flash, .42);
    } else if (event.type === 'squadron') {
      const color = event.challenge ? '#9bf6ff' : '#ffe36d';
      this.rings.push({ x, y, age: 0, life: .6, radius: 110, color });
    } else if (event.type === 'captured' || event.type === 'rescue') {
      const rescue = event.type === 'rescue', color = rescue ? '#8affd7' : '#ff7a8a';
      const toX = event.toX ?? x, toY = event.toY ?? y, steps = 14;
      this.reserveParticles(steps);
      for (let i = 0; i < steps; i++) {
        const t = i / (steps - 1);
        this.particle(x + (toX - x) * t, y + (toY - y) * t, random(-20, 20), random(-20, 20), .25 + t * .35, random(2, 3.4), color);
      }
      this.rings.push({ x: rescue ? x : toX, y: rescue ? y : toY, age: 0, life: .5, radius: 70, color });
    } else if (event.type === 'respawn') {
      this.rings.push({ x, y, age: 0, life: .6, radius: 180, color: '#a4ffee' }, { x, y, age: 0, life: .9, radius: 320, color: '#e7fff8' });
    } else if (event.type === 'power-lost') {
      this.rings.push({ x, y, age: 0, life: .35, radius: 60, color: '#ffb36b' });
    } else if (event.type === 'split') {
      // A splitter bursting into needles: a short gold flash and shards.
      this.reserveParticles(10);
      for (let i = 0; i < 10; i++) { const angle = random(0, TAU), speed = random(60, 220); this.particle(x, y, Math.cos(angle) * speed, Math.sin(angle) * speed, random(.2, .45), random(1.5, 3), '#ffd27a'); }
      this.rings.push({ x, y, age: 0, life: .35, radius: size * 2.4, color: '#ffd27a' });
    } else if (event.type === 'dash') {
      // Afterimages mark the path; the ship itself is already at the far end.
      if (!this.reduced) for (let i = 0; i < 5; i++) this.ghosts.push({ x: x + event.dx * i * 46, y: y + event.dy * i * 46, age: 0, life: .16 + i * .05 });
      this.reserveParticles(10);
      for (let i = 0; i < 10; i++) this.particle(x + random(-12, 12), y + random(-12, 12), -event.dx * random(60, 320) + random(-40, 40), -event.dy * random(60, 320) + random(-40, 40), random(.15, .35), random(1.2, 2.6), '#91ffee');
      this.rings.push({ x, y, age: 0, life: .32, radius: 70, color: '#91ffee' });
    } else if (event.type === 'absorb') {
      this.reserveParticles(3);
      for (let i = 0; i < 3; i++) this.particle(x, y, random(-90, 90), random(-90, 90), random(.12, .28), random(1.4, 2.6), '#ffe38a');
      this.rings.push({ x, y, age: 0, life: .22, radius: 26, color: '#ffe38a' });
    } else if (event.type === 'overdrive') {
      this.rings.push({ x, y, age: 0, life: .7, radius: 900, color: '#ffe38a' }, { x, y, age: 0, life: .45, radius: 420, color: '#fff1c2' });
      this.lights.push({ x, y, age: 0, life: .5, radius: 360, color: '#ffe8b0', fire: false });
      this.shake = Math.min(23, this.shake + 6); this.flash = Math.max(this.flash, .22);
    } else if (event.type === 'overdrive-ready') {
      this.rings.push({ x, y, age: 0, life: .5, radius: 90, color: '#ffe38a' });
    } else if (event.type === 'overdrive-end') {
      this.rings.push({ x, y, age: 0, life: .4, radius: 150, color: '#ffe38a' });
    } else if (event.type === 'critical') {
      this.rings.push({ x, y, age: 0, life: .22, radius: 34, color: '#fff1a6' });
      this.reserveParticles(5);
      for (let i = 0; i < 5; i++) this.particle(x, y, random(-260, 260), random(-260, 120), random(.12, .26), random(1.4, 2.8), '#ffe88d');
    } else if (event.type === 'reserve') {
      this.rings.push({ x, y, age: 0, life: .7, radius: 420, color: '#ffb36b' }, { x, y, age: 0, life: .5, radius: 200, color: '#fff1c2' });
      this.shake = Math.min(23, this.shake + 10); this.flash = Math.max(this.flash, .3);
    } else if (event.type === 'signature-warning') {
      // Two rings close in on the guardian while it charges.
      this.rings.push({ x, y, age: 0, life: 1.1, radius: 260, color: '#ff8b78', closing: true }, { x, y, age: 0, life: .8, radius: 170, color: '#ffd7a0', closing: true });
      this.lights.push({ x, y, age: 0, life: 1.1, radius: 240, color: '#ff9e7d', fire: false });
    } else if (event.type === 'graze') {
      this.reserveParticles(2);
      for (let i = 0; i < 2; i++) this.particle(x, y, random(-70, 70), random(-70, 70), random(.08, .16), random(.9, 1.6), '#ddffed');
      this.rings.push({ x, y, age: 0, life: .18, radius: 18, color: '#91ffee' });
    } else if (event.type === 'shield-online') {
      this.rings.push({ x, y, age: 0, life: .35, radius: 56, color: '#91ffee' }, { x, y, age: 0, life: .48, radius: 38, color: '#e7fff8' });
    } else if (event.type === 'boss-open') {
      this.rings.push({ x, y, age: 0, life: .45, radius: 135, color: '#ffe36d' });
      this.lights.push({ x, y, age: 0, life: .35, radius: 160, color: '#ffe8b0', fire: false });
    } else if (event.type === 'boss-close') {
      this.rings.push({ x, y, age: 0, life: .3, radius: 95, color: '#ff8b78' });
    } else if (event.type === 'formation-broken') {
      this.rings.push({ x, y, age: 0, life: .6, radius: 130, color: '#ffe36d' });
    } else if (event.type === 'core') {
      this.emit({ type: 'explosion', x, y, size: 95 });
      for (let i = 0; i < 12; i++) this.delayed.push({ delay: .08 + i * .09, event: { type: 'explosion', x: x + random(-150, 150), y: y + random(-90, 90), size: random(26, 60), secondary: true } });
      this.rings.push({ x, y, age: 0, life: 1.1, radius: 900, color: '#ff8a7a' });
      this.shake = 23; this.flash = Math.max(this.flash, .3);
    } else if (event.type === 'gate') {
      this.rings.push({ x, y, age: 0, life: .4, radius: 78, color: '#ffd35c' });
      this.lights.push({ x, y, age: 0, life: .3, radius: 150, color: '#ffe8b0', fire: false });
    } else if (event.type === 'rival-dash') {
      this.rings.push({ x, y, age: 0, life: .3, radius: 60, color: '#ff8fa4' });
    } else if (event.type === 'ace-down') {
      this.rings.push({ x, y, age: 0, life: .9, radius: 170, color: '#ffe36d' }, { x, y, age: 0, life: 1.2, radius: 260, color: '#fff6d0' });
    } else if (event.type === 'beam') {
      this.lights.push({ x, y, age: 0, life: .35, radius: 120, color: '#ff9ab8', fire: false });
      this.shake = Math.min(18, this.shake + 3);
    }
    for (const key of CAPPED_STATES) keepNewest(this[key], EFFECT_LIMITS[key]);
  }
  update(dt) {
    let length = 0;
    for (const charge of this.delayed) { charge.delay -= dt; if (charge.delay <= 0) this.emit(charge.event); else this.delayed[length++] = charge; }
    this.delayed.length = length;
    this.shake *= Math.exp(-dt * 8); this.flash *= Math.exp(-dt * 7); this.damagePulse *= Math.exp(-dt * 12);
    this.glitch = Math.max(0, this.glitch - dt);
    if (this.impactAge < this.impactDuration) {
      this.impactAge = Math.min(this.impactDuration, this.impactAge + dt);
      const rise = Math.min(1, this.impactAge / .035), remaining = 1 - this.impactAge / this.impactDuration;
      this.impact = (this.impactStart + (this.impactPeak - this.impactStart) * rise) * remaining * remaining;
    } else this.impact = 0;
    const drag = Math.exp(-dt * 2.5);
    length = 0;
    for (const p of this.particles) {
      p.age += dt;
      if (p.age >= p.life) { this.particlePool.push(p); continue; }
      p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= drag; p.vy *= drag;
      this.particles[length++] = p;
    }
    this.particles.length = length;
    ageAndCompact(this.rings, dt); ageAndCompact(this.lights, dt); ageAndCompact(this.flares, dt); ageAndCompact(this.bursts, dt); ageAndCompact(this.ghosts, dt); ageAndCompact(this.bolts, dt);
    for (const burst of this.bursts) { burst.x += burst.vx * dt; burst.y += burst.vy * dt; burst.vx *= drag; burst.vy *= drag; }
  }
  /** The strongest shockwave rings, for the final image pass to bend the picture around. */
  shocks(W, H) {
    const out = this.shockList; out.length = 0;
    const rings = this.rings;
    for (let i = 0; i < rings.length; i++) {
      const ring = rings[i];
      if (ring.closing || !(ring.explosion || ring.radius > 300)) continue;
      const t = ring.age / ring.life;
      const strength = Math.min(24, 3 + ring.radius * .045) * (1 - t) ** 2;
      if (!(strength > .4)) continue;
      const radius = ring.radius * (ring.explosion ? .75 : 1) * Math.sqrt(t);
      if (!intersectsView(ring.x, ring.y, radius + 40, radius + 40, W, H)) continue;
      out.push({ x: ring.x, y: ring.y, radius, strength });
    }
    if (out.length > 1) out.sort((a, b) => b.strength - a.strength);
    return out;
  }
  /** The strongest fires, for the shader terrain to catch their light. */
  groundLights(W, H) {
    const out = this.groundLightList; out.length = 0;
    const lights = this.lights;
    for (let i = 0; i < lights.length; i++) {
      const light = lights[i];
      const t = light.age / light.life, power = (1 - t) ** 2 * (light.fire ? 1.1 : .6);
      if (!(power > .03)) continue;
      const radius = light.radius * (1.1 + t * .5) + 40;
      if (!intersectsView(light.x, light.y, radius, radius, W, H)) continue;
      const rgb = lightRgb(light.color);
      out.push({ x: light.x, y: light.y, radius, power, color: [rgb[0] * power, rgb[1] * power * .8, rgb[2] * power * .6] });
    }
    if (out.length > 1) out.sort((a, b) => b.power * b.radius - a.power * a.radius);
    return out;
  }
  shouldUseSoftLights(W, H) {
    // At half resolution, the light quads cost roughly one quarter as many
    // fragments, but clearing/compositing the layer adds a full-surface cost.
    // Require three visible screens of additive image coverage before paying it:
    // below that, the layer's clear, framebuffer switch and composite cost more
    // than the quarter-resolution fill saves. Gameplay caps this scan at 48
    // lights; crowded bursts exit early.
    if (!(W > 0 && H > 0)) return false;
    const threshold = 3 * W * H;
    let area = 0;
    for (const l of this.lights) {
      const a = 1 - l.age / l.life, r = l.radius * (.5 + l.age / l.life);
      if (a <= 0 || !intersectsView(l.x, l.y, r, r, W, H)) continue;
      const width = Math.max(0, Math.min(W, l.x + r) - Math.max(0, l.x - r));
      const height = Math.max(0, Math.min(H, l.y + r) - Math.max(0, l.y - r));
      area += width * height;
      if (area >= threshold) return true;
      if (l.fire) {
        const core = r * .62;
        const coreWidth = Math.max(0, Math.min(W, l.x + core) - Math.max(0, l.x - core));
        const coreHeight = Math.max(0, Math.min(H, l.y + core) - Math.max(0, l.y - core));
        area += coreWidth * coreHeight;
        if (area >= threshold) return true;
      }
    }
    return false;
  }
  drawLights(ctx, W, H) {
    // Bloom and the lit ground already carry most of the glow on the shader path.
    const strength = this.fire ? .3 : 1;
    for (const l of this.lights) {
      const a = 1 - l.age / l.life, r = l.radius * (.5 + l.age / l.life);
      if (a <= 0 || !intersectsView(l.x, l.y, r, r, W, H)) continue;
      ctx.globalAlpha = a * strength; ctx.drawImage(lightTexture(l.color), l.x - r, l.y - r, r * 2, r * 2);
      if (l.fire && !this.fire) {
        const core = r * .62;
        ctx.globalAlpha = a * a * (this.reduced ? .28 : this.quality === 'high' ? .6 : .38);
        ctx.drawImage(fireBloomTexture(), l.x - core, l.y - core, core * 2, core * 2);
      }
    }
  }
  draw(ctx, W, H) {
    let airSmoke, groundSmoke;
    ctx.save();
    for (const p of this.particles) if (p.smoke) {
      const a = 1 - p.age / p.life, diameter = p.radius * 3.5 * (1 + p.age * 3);
      if (a <= 0 || !intersectsView(p.x, p.y, diameter / 2, diameter / 2, W, H)) continue;
      const sprite = p.ground ? groundSmoke ||= smokeTexture(true) : airSmoke ||= smokeTexture();
      ctx.globalAlpha = a * (p.ground ? .6 : .48);
      fitSprite(ctx, sprite, p.x, p.y, diameter);
    }
    if (this.fire) this.fire.drawBursts(this.bursts, ctx.getTransform());
    else for (const burst of this.rings) if (burst.explosion) {
      const t = burst.age / burst.life, diameter = burst.diameter * (.4 + t * .9);
      if (t >= 1 || !intersectsView(burst.x, burst.y, diameter / 2, diameter / 2, W, H)) continue;
      const sprite = spriteCell('effects', Math.min(7, Math.floor(t * 8)));
      if (!sprite) continue;
      ctx.globalAlpha = Math.min(1, (1 - t) * 3);
      fitSprite(ctx, sprite, burst.x, burst.y, diameter);
    }
    ctx.restore();
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    if (this.lights.length && typeof ctx.drawSoftLayer === 'function' && this.shouldUseSoftLights(W, H)) {
      // Only the broad, preblurred light/bloom sprites use the prepared soft
      // surface. The callback and parameter record are reused across frames.
      const pass = this.softLightPass; pass.width = W; pass.height = H;
      ctx.drawSoftLayer(this.softLightDraw);
    } else this.drawLights(ctx, W, H);
    if (this.fire) this.fire.drawSparks(this.particles, ctx.getTransform(), lightRgb);
    const { a, b, c, d } = ctx.getTransform();
    const sparkScale = Math.max(Math.hypot(a, b), Math.hypot(c, d));
    if (!this.fire) for (const p of this.particles) if (!p.smoke) {
      const radius = Math.max(.3, p.radius * (1 - p.age / p.life));
      if (p.age >= p.life || !intersectsView(p.x, p.y, radius, radius, W, H)) continue;
      ctx.globalAlpha = 1 - p.age / p.life;
      const color = p.age < .08 ? '#fffbea' : p.color, levels = sparkTextures.get(color), pixels = radius * sparkScale;
      if (levels && pixels >= 2) {
        // Nearest prefiltered scale keeps circle edges crisp as they shrink.
        // Subpixel sparks retain exact vector coverage rather than aliasing.
        const sprite = levels[pixels < 5 ? 0 : pixels < 10 ? 1 : pixels < 22 ? 2 : pixels < 45 ? 3 : 4];
        const extent = radius * sprite.width / (sprite.width - 2);
        ctx.drawImage(sprite, p.x - extent, p.y - extent, extent * 2, extent * 2);
      } else {
        // A saved or future palette remains accurate without an unbounded
        // runtime cache. Every color emitted by current gameplay is prewarmed.
        ctx.fillStyle = color; ctx.beginPath(); ctx.arc(p.x, p.y, radius, 0, TAU); ctx.fill();
      }
    }
    if (this.bolts.length) {
      ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.emissive = 1.8;
      for (const bolt of this.bolts) {
        const t = bolt.age / bolt.life, points = bolt.shapes[this.reduced ? 0 : Math.floor(bolt.age * 24) % 2];
        ctx.beginPath(); ctx.moveTo(points[0][0], points[0][1]);
        for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
        ctx.strokeStyle = bolt.color; ctx.globalAlpha = (1 - t) * .3; ctx.lineWidth = bolt.width * 4; ctx.stroke();
        ctx.globalAlpha = (1 - t) * .9; ctx.lineWidth = bolt.width; ctx.stroke();
        ctx.strokeStyle = '#ffffff'; ctx.globalAlpha = 1 - t; ctx.lineWidth = bolt.width * .4; ctx.stroke();
      }
      ctx.emissive = 1;
    }
    for (const ring of this.rings) {
      const t = ring.closing ? 1 - ring.age / ring.life : ring.age / ring.life;
      if (ring.age >= ring.life || !intersectsView(ring.x, ring.y, ring.radius * t + 8, ring.radius * t * .77 + 8, W, H)) continue;
      ctx.globalAlpha = (1 - t) ** 2 * (this.fire && ring.explosion ? .3 : 1); ctx.strokeStyle = ring.color; ctx.lineWidth = (1 - t) * 5 + 1;
      ctx.beginPath(); ctx.ellipse(ring.x, ring.y, Math.max(1, ring.radius * t), Math.max(1, ring.radius * t * .77), 0, 0, TAU); ctx.stroke();
      if (this.quality === 'high' && !this.reduced) { ctx.lineWidth = 16 * (1 - t); ctx.globalAlpha *= .14; ctx.stroke(); }
    }
    if (!this.reduced) for (const flare of this.flares) {
      const t = flare.age / flare.life, intensity = (1 - t) ** 2 * flare.strength;
      if (t >= 1 || intensity <= 0) continue;
      const r = Math.min(W * .45, flare.radius * (1 - t * .25));
      if (intersectsView(flare.x, flare.y, r, r / 16, W, H)) {
        ctx.globalAlpha = intensity * (this.quality === 'high' ? .7 : .4);
        // The streak occupies ten source rows. Keep three transparent rows on
        // either side for filtering, without blending an almost-empty square.
        ctx.drawImage(lensStreakTexture(), 0, 120, 256, 16, flare.x - r, flare.y - r / 16, r * 2, r / 8);
      }
      if (this.quality !== 'high') continue;
      const dx = W * .5 - flare.x, dy = H * .5 - flare.y;
      if (dx * dx + dy * dy < 1600) continue;
      for (let i = 0; i < 2; i++) {
        const distance = 1.25 + i * .48, radius = Math.min(30, flare.radius * (i ? .035 : .065));
        const x = flare.x + dx * distance, y = flare.y + dy * distance;
        if (!intersectsView(x, y, radius, radius, W, H)) continue;
        ctx.globalAlpha = intensity * (i ? .2 : .34);
        ctx.drawImage(lensGhostTexture(), x - radius, y - radius, radius * 2, radius * 2);
      }
    }
    ctx.restore();
    if (this.flash > .01 && !this.reduced) { const prevAlpha = ctx.globalAlpha; ctx.globalAlpha = prevAlpha * this.flash * .5; ctx.fillStyle = '#ffecd2'; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = prevAlpha; }
  }
}

export function warmGpuEffectTextures(gpu) {
  gpuCache = gpu;
  gpu.prewarm(textures.values());
  for (const levels of sparkTextures.values()) gpu.prewarm(levels);
  for (let i = 0; i < 16; i++) { const sprite = spriteCell('effects', i); if (sprite) gpu.prewarm(sprite); }
}
