/* The banks: rock with buried stones and fossils, a cap of grass, sand or
   snow, plants on both sides of the road, and a far wall with a waterfall.
   All of it is painted once per camera; only the falls and the river move. */
import { createRng } from '../../shared/rng.js';
import { plant, mix, rgba } from './flora.js';
import { DEPTH } from './structure.js';

const TAU = Math.PI * 2;

/* Random numbers for one spot of the valley. The painted range changes with
   every camera framing, so a stone or a plant must not depend on how many
   others were painted before it. */
const spots = (seed) => (...place) => createRng(`${seed}:${place.join(':')}`);

/* Rock, soil and mineral seams. Sample at fixed metre intervals so the same
   seams survive a change of camera. */
function paintGeology(ctx, view, mission, phase, theme, ground) {
  const depth = mission.deck - mission.bed;
  const shade = ctx.createLinearGradient(0, view.sy(mission.deck), 0, view.sy(mission.bed));
  shade.addColorStop(0, rgba(theme.surface[0], 0.05));
  shade.addColorStop(0.10, rgba(theme.subsoil, 0.42));
  shade.addColorStop(0.36, rgba(theme.subsoil, 0.38));
  shade.addColorStop(0.72, rgba(mix(theme.subsoil, theme.bedrock, 0.75), 0.46));
  shade.addColorStop(1, rgba(theme.bedrock, 0.62));
  ctx.fillStyle = shade;
  ctx.fill(ground);

  const start = Math.floor(view.wx(0) * 2), end = Math.ceil(view.wx(view.width) * 2);
  for (const [level, thickness, color, opacity] of [
    [0.09, 0.022, theme.surface[1], 0.32], [0.17, 0.036, theme.subsoil, 0.42], [0.30, 0.018, theme.surface[0], 0.30],
    [0.42, 0.030, theme.subsoil, 0.30], [0.55, 0.048, theme.bedrock, 0.30], [0.74, 0.026, theme.subsoil, 0.34],
    [0.92, 0.018, theme.surface[1], 0.26], [1.18, 0.045, theme.bedrock, 0.36],
  ]) {
    const seam = new Path2D(), lower = [];
    for (let i = start; i <= end; i++) {
      const x = i / 2, along = x * 0.3 + phase + level * 3;
      const dip = 0.35 * Math.sin(x * 0.25 + phase) + 0.18 * Math.sin(along * 1.7) + 0.07 * Math.sin(along * 5);
      const y = mission.deck - level * depth + dip;
      const width = depth * thickness * Math.max(0, 0.46 + 0.65 * Math.sin(along) + 0.20 * Math.sin(along * 3.2) + 0.12 * Math.sin(x * 3 + phase));
      seam.lineTo(view.sx(x), view.sy(y));
      lower.push(view.sy(y - width));
    }
    for (let i = end; i >= start; i--) seam.lineTo(view.sx(i / 2), lower[i - start]);
    seam.closePath();
    ctx.fillStyle = rgba(color, opacity);
    ctx.fill(seam);
  }
}

function pebble(ctx, rng, x, y, r, theme) {
  const n = 7, turn = rng.next() * TAU, squash = 0.62 + rng.next() * 0.2;
  const ring = Array.from({ length: n }, (_, i) => {
    const a = turn + i / n * TAU, k = r * (0.78 + rng.next() * 0.28);
    return [x + Math.cos(a) * k, y + Math.sin(a) * k * squash];
  });
  const shape = (dx, dy) => {
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const [ax, ay] = ring[i], [bx, by] = ring[(i + 1) % n];
      const mx = (ax + bx) / 2 + dx, my = (ay + by) / 2 + dy;
      if (i) ctx.quadraticCurveTo(ax + dx, ay + dy, mx, my); else ctx.moveTo(mx, my);
    }
    ctx.quadraticCurveTo(ring[0][0] + dx, ring[0][1] + dy, (ring[0][0] + ring[1][0]) / 2 + dx, (ring[0][1] + ring[1][1]) / 2 + dy);
    ctx.fill();
  };
  const tone = mix(theme.rockColor, rng.chance(0.5) ? theme.surface[1] : theme.bedrock, rng.next() * 0.55);
  ctx.fillStyle = rgba(theme.depth, 0.45); shape(r * 0.08, r * 0.14);
  ctx.fillStyle = mix(tone, theme.depth, 0.24); shape(0, 0);
  ctx.save(); ctx.clip();
  ctx.fillStyle = mix(tone, '#ffffff', 0.14);
  ctx.beginPath(); ctx.ellipse(x - r * 0.24, y - r * 0.3, r * 0.82, r * 0.52, -0.2, 0, TAU); ctx.fill();
  ctx.restore();
}

/* Something to find under the road: an ammonite, a bone, a leaf print or a
   pocket of crystals. */
function fossil(ctx, rng, x, y, r, theme, kind) {
  const pale = mix(theme.surface[0], '#fff4dc', 0.45), dark = rgba(theme.depth, 0.6);
  ctx.save(); ctx.translate(x, y); ctx.rotate((rng.next() - 0.5) * 0.9);
  ctx.lineCap = ctx.lineJoin = 'round';
  const twice = (path, width) => {
    ctx.strokeStyle = dark; ctx.lineWidth = width * 1.55; ctx.stroke(path);
    ctx.strokeStyle = pale; ctx.lineWidth = width; ctx.stroke(path);
  };
  if (kind === 'ammonite') {
    const coil = new Path2D();
    for (let i = 0; i <= 70; i++) { const a = i * 0.24, k = r * (0.08 + 0.92 * (i / 70) ** 1.35); coil.lineTo(Math.cos(a) * k, Math.sin(a) * k); }
    twice(coil, r * 0.17);
    ctx.strokeStyle = dark; ctx.lineWidth = Math.max(0.5, r * 0.035);
    ctx.beginPath();
    for (let i = 26; i < 70; i += 1.4) { const a = i * 0.24, k = r * (0.08 + 0.92 * (i / 70) ** 1.35); ctx.moveTo(Math.cos(a) * k * 0.9, Math.sin(a) * k * 0.9); ctx.lineTo(Math.cos(a) * k * 1.09, Math.sin(a) * k * 1.09); }
    ctx.stroke();
  } else if (kind === 'bone') {
    const bone = new Path2D(); bone.moveTo(-r * 0.7, 0); bone.lineTo(r * 0.7, 0);
    twice(bone, r * 0.2);
    ctx.fillStyle = pale;
    for (const side of [-1, 1]) for (const up of [-1, 1]) { ctx.beginPath(); ctx.arc(side * r * 0.76, up * r * 0.13, r * 0.17, 0, TAU); ctx.fill(); }
  } else if (kind === 'fish') {
    const spine = new Path2D(); spine.moveTo(-r, 0); spine.lineTo(r * 0.6, 0); twice(spine, r * 0.07);
    const ribs = new Path2D();
    for (let i = 0; i < 9; i++) { const px = r * (0.42 - i * 0.13), h = r * 0.34 * Math.sin((i + 1.5) / 11 * Math.PI); ribs.moveTo(px, -h); ribs.quadraticCurveTo(px - r * 0.08, 0, px, h); }
    ribs.moveTo(-r, -r * 0.28); ribs.lineTo(-r * 0.86, 0); ribs.lineTo(-r, r * 0.28);
    twice(ribs, r * 0.05);
    const skull = new Path2D(); skull.moveTo(r * 0.56, -r * 0.24); skull.quadraticCurveTo(r * 1.1, 0, r * 0.56, r * 0.24); skull.closePath(); twice(skull, r * 0.06);
    ctx.fillStyle = pale; ctx.beginPath(); ctx.arc(r * 0.72, -r * 0.05, r * 0.05, 0, TAU); ctx.fill();
  } else {
    const hue = ['#8fe0e8', '#c6a2f2', '#ffd27d'][rng.int(3)];
    ctx.fillStyle = dark; ctx.beginPath(); ctx.ellipse(0, r * 0.1, r * 1.05, r * 0.6, 0, 0, TAU); ctx.fill();
    for (let i = 0; i < 7; i++) {
      const u = (i - 3) / 3, h = r * (0.95 - 0.4 * Math.abs(u)), px = u * r * 0.72, w = r * 0.15;
      ctx.save(); ctx.translate(px, r * 0.42); ctx.rotate(u * 0.6);
      ctx.fillStyle = mix(hue, theme.depth, 0.35); ctx.beginPath(); ctx.moveTo(-w, 0); ctx.lineTo(-w, -h * 0.72); ctx.lineTo(0, -h); ctx.lineTo(w, -h * 0.72); ctx.lineTo(w, 0); ctx.fill();
      ctx.fillStyle = mix(hue, '#ffffff', 0.4); ctx.beginPath(); ctx.moveTo(-w, 0); ctx.lineTo(-w, -h * 0.72); ctx.lineTo(0, -h); ctx.lineTo(-w * 0.1, 0); ctx.fill();
      ctx.restore();
    }
  }
  ctx.restore();
}

/* Grass blades, drifted sand or snow over the parts of a bank that things can
   settle on, a little ragged where it hangs over the edge. */
function paintCap(ctx, view, theme, profile, x0, x1, at, strength = 1) {
  const s = view.scale, { cap, capStyle } = theme.flora;
  ctx.lineCap = 'round';
  for (let pass = 0; pass < 3; pass++) {
    ctx.strokeStyle = cap[pass];
    ctx.lineWidth = Math.max(1, s * (capStyle === 'grass' ? 0.055 : 0.13));
    ctx.beginPath();
    let rng, metre = null;
    for (let i = Math.ceil(x0 * 20); i < x1 * 20; i++) {
      if (Math.floor(i / 20) !== metre) { metre = Math.floor(i / 20); rng = at('blade', pass, metre); }
      const x = i / 20, y = profile(x), slope = (profile(x + 0.12) - profile(x - 0.12)) / 0.24;
      const flat = 1.25 - Math.abs(slope) * 0.75;
      if (flat <= 0 || rng.next() > flat + 0.2) continue;
      const px = view.sx(x), py = view.sy(y);
      if (capStyle === 'grass') {
        const drop = s * (0.30 - 0.08 * pass) * (0.35 + rng.next() * 0.75) * strength;
        ctx.moveTo(px, py - s * 0.05 * rng.next());
        ctx.lineTo(px + (rng.next() - 0.5) * s * 0.12, py + drop * (pass === 2 ? 0.35 : 1));
        if (pass && rng.next() < 0.55) { ctx.moveTo(px, py); ctx.lineTo(px + (rng.next() - 0.35) * s * 0.12, py - s * (0.05 + 0.13 * rng.next()) * strength); }
      } else {
        const lift = s * (0.10 - 0.07 * pass) * strength;
        ctx.moveTo(px - s * 0.09, py + lift + s * 0.09 * slope); ctx.lineTo(px + s * 0.09, py + lift - s * 0.09 * slope);
      }
    }
    ctx.stroke();
  }
}

function roadBand(ctx, view, mission, theme, x0, x1, railway) {
  const s = view.scale, dx = DEPTH.x * s, dy = DEPTH.y * s * 1.36;
  for (const [from, to] of [[x0, mission.left], [mission.right, x1]]) {
    const near = [];
    for (let i = Math.round(from * 10); i <= Math.round(to * 10); i++) near.push([view.sx(i / 10), view.sy(mission.ground(i / 10))]);
    if (near.length < 2) continue;
    const line = (at, lift = 0) => {
      ctx.beginPath();
      // Start at the river, so that the dashes stay put in every framing.
      for (const [x, y] of to === mission.left ? near.toReversed() : near) ctx.lineTo(x + dx * at, y - dy * at - lift);
    };
    ctx.lineJoin = 'round'; ctx.lineCap = 'butt';
    ctx.beginPath();
    for (const [x, y] of near) ctx.lineTo(x, y);
    for (let i = near.length - 1; i >= 0; i--) ctx.lineTo(near[i][0] + dx, near[i][1] - dy);
    ctx.closePath();
    ctx.fillStyle = railway ? mix(theme.rockColor, theme.depth, 0.25) : theme.road; ctx.fill();
    if (railway) {
      ctx.strokeStyle = '#5f422c'; ctx.lineWidth = Math.max(1.4, s * 0.14);
      ctx.beginPath();
      for (let i = 0; i < near.length; i += 5) { const [x, y] = near[i]; ctx.moveTo(x + dx * 0.24, y - dy * 0.24); ctx.lineTo(x + dx * 0.84, y - dy * 0.84); }
      ctx.stroke();
      for (const [at, color, width] of [[0.74, '#aeb7ba', 0.055], [0.36, '#ccd3d2', 0.065]]) { line(at); ctx.strokeStyle = color; ctx.lineWidth = Math.max(1, s * width); ctx.stroke(); }
    } else {
      line(0.97); ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)'; ctx.lineWidth = Math.max(0.8, s * 0.05); ctx.stroke();
      ctx.save(); ctx.setLineDash([s * 0.9, s * 1.1]);
      line(0.55); ctx.strokeStyle = 'rgba(255, 240, 200, 0.62)'; ctx.stroke(); ctx.restore();
    }
    // A stone kerb between the road and the cut face of the bank.
    line(0, -s * 0.05); ctx.strokeStyle = rgba(theme.depth, 0.75); ctx.lineWidth = Math.max(2, s * 0.24); ctx.stroke();
    line(0, 0); ctx.strokeStyle = mix(theme.surface[0], theme.rockColor, 0.45); ctx.lineWidth = Math.max(1.2, s * 0.12); ctx.stroke();
  }
}

/* Plants along the far edge of the road. Tall ones stay off the building
   area, where they would hide a tower or its grid points. */
function paintPlants(ctx, view, mission, theme, x0, x1, at, ratio) {
  const { flora, night } = theme, s = view.scale;
  const put = (rng, kind, x, metres) => {
    const sprite = plant(kind, metres * s * ratio, rng.int(4), flora, night);
    const w = sprite.width / ratio, h = sprite.height / ratio;
    ctx.drawImage(sprite, view.sx(x) - w / 2 + DEPTH.x * s, view.sy(mission.ground(x) + DEPTH.y - 0.1) - h, w, h);
  };
  for (let i = x0; i < x1; i++) {
    const rng = at('plant', i), x = i + 0.2 + rng.next() * 0.6, outside = Math.max(mission.left - x, x - mission.right), roll = rng.next();
    if (outside < 0.7) continue;
    if (outside > 9.5 && roll < 0.36) put(rng, rng.pick(flora.tall), x, (flora.height || 5) * (0.7 + rng.next() * 0.42));
    else if (roll < 0.8) put(rng, rng.pick(flora.low), x, 0.7 + rng.next() * (outside > 5 ? 1 : 0.5));
  }
  if (flora.lamps) for (let x = mission.left - 3; x > x0; x -= 7) put(at('lamp'), 'lamp', x, 4.2);
  if (flora.lamps) for (let x = mission.right + 2.4; x < x1; x += 7) put(at('lamp'), 'lamp', x, 4.2);
}

// Whole metres, with room for a tree that stands just outside the window.
const paintedRange = (view, mission) => [Math.floor(Math.min(mission.left, view.wx(0))) - 3, Math.ceil(Math.max(mission.right, view.wx(view.width))) + 3];

export function paintFarBank({ makeLayer, cache, rock, paths, mission, scenery, theme }) {
  const { view, ratio } = cache, s = view.scale, { far, farRim, exposed } = paths;
  const at = spots(`${mission.seed}:banks`), [x0, x1] = paintedRange(view, mission);
  const back = makeLayer(cache, paths.topFar - s * 2.6, paths.bottomNear + 4);
  {
    const c = back.ctx;
    // Distant shrubs on the far rim, hazed towards the sky.
    for (let i = Math.floor(x0 / 1.6); i < x1 / 1.6; i++) {
      const rng = at('shrub', i), x = (i + 0.2 + rng.next() * 0.6) * 1.6;
      const sprite = plant(rng.pick(theme.flora.low), (0.7 + rng.next() * 0.8) * s * ratio, rng.int(4), theme.flora, theme.night);
      const w = sprite.width / ratio, h = sprite.height / ratio;
      c.globalAlpha = 0.8;
      c.drawImage(sprite, view.sx(x) - w / 2, view.sy(scenery.farBank(x) - 0.12) - h, w, h);
    }
    c.globalAlpha = 1;
    c.save();
    c.clip(exposed);
    c.fillStyle = rock(c, 0.72); c.fill(far);
    const shade = c.createLinearGradient(0, view.sy(0.4), 0, view.sy(Math.min(-3, mission.water)));
    shade.addColorStop(0, rgba(theme.depth, 0.26)); shade.addColorStop(0.45, rgba(theme.depth, 0.52)); shade.addColorStop(1, rgba(theme.depth, 0.72));
    c.fillStyle = shade; c.fill(far);
    const rng = at('faces');
    // Broken vertical faces catch a little light across the gorge.
    for (let x = mission.left - 1; x < mission.right + 1; x += 0.35 + rng.next() * 0.7) {
      const top = scenery.farBank(x) - 0.5 - rng.next() * 2.2, length = 0.6 + rng.next() * 2.4;
      const px = view.sx(x), py = view.sy(top);
      c.fillStyle = rng.chance(0.5) ? rgba(theme.surface[0], 0.075) : rgba(theme.depth, 0.2);
      c.beginPath(); c.moveTo(px, py); c.lineTo(px + s * (0.15 + rng.next() * 0.35), py + s * 0.12);
      c.lineTo(px + s * (rng.next() * 0.3), py + s * length); c.lineTo(px - s * 0.1, py + s * length * 0.6); c.closePath(); c.fill();
    }
    paintCap(c, view, theme, scenery.farBank, x0, x1, at, 0.85);
    c.strokeStyle = rgba(theme.depth, 0.22); c.lineWidth = 1; c.stroke(farRim);
    c.restore();
  }
  return back;
}

export function paintNearBank({ makeLayer, cache, rock, paths, mission, scenery, theme, railway }) {
  const { view, ratio } = cache, s = view.scale, { ground, rim } = paths;
  const at = spots(`${mission.seed}:banks`), [x0, x1] = paintedRange(view, mission);
  const tall = theme.flora.lamps ? 5 : (theme.flora.height || 5) * 1.25 + 0.6;
  const front = makeLayer(cache, paths.topNear - s * tall, view.height);
  const ctx = front.ctx;
  paintPlants(ctx, view, mission, theme, x0, x1, at, ratio);
  roadBand(ctx, view, mission, theme, x0, x1, railway);

  ctx.save();
  ctx.clip(ground);
  ctx.fillStyle = rock(ctx, 1);
  ctx.fill(ground);
  paintGeology(ctx, view, mission, scenery.phase, theme, ground);
  // Stones are spaced on a jittered grid so none of them overlap.
  const low = view.wy(view.height);
  for (let gx = Math.floor(x0 / 1.7); gx <= x1 / 1.7; gx++) for (let gy = 1; gy < -low / 1.35; gy++) {
    const rng = at('stone', gx, gy), x = (gx + 0.2 + rng.next() * 0.6) * 1.7, y = -(gy + rng.next() * 0.5) * 1.35, keep = rng.next(), size = rng.next();
    if (keep > 0.4 || y > mission.ground(x) - 0.65) continue;
    pebble(ctx, rng, view.sx(x), view.sy(y), s * (0.13 + 0.3 * size * size), theme);
  }
  const rng = at('finds'), finds = rng.shuffle(['ammonite', 'bone', 'fish', 'crystal', 'ammonite', 'crystal']);
  for (let i = 0; i < 4; i++) {
    const side = i % 2 ? 1 : -1, reach = 2.4 + rng.next() * 9;
    const x = side < 0 ? mission.left - reach : mission.right + reach, y = -1.9 - rng.next() * Math.max(1, -mission.bed - 2.5);
    fossil(ctx, rng, view.sx(x), view.sy(y), s * (0.42 + rng.next() * 0.2), theme, finds[i]);
  }
  // Soft shade under the turf and along the cliff turns the cut face round.
  ctx.lineJoin = 'round';
  for (const [width, alpha] of [[2.3, 0.10], [1.3, 0.13], [0.6, 0.18]]) {
    ctx.strokeStyle = rgba(theme.depth, alpha); ctx.lineWidth = s * width; ctx.stroke(rim);
  }
  ctx.restore();
  ctx.strokeStyle = rgba(theme.depth, 0.85);
  ctx.lineWidth = Math.max(1.2, s * 0.05);
  ctx.stroke(rim);

  // Turf only grows above the waterline; the road has its own kerb.
  const dry = (from, to, profile) => {
    let start = null;
    for (let i = Math.ceil(from * 10); i <= to * 10; i++) {
      const x = i / 10, open = mission.ground(x) > mission.water + 0.18;
      if (open && start === null) start = x;
      if ((!open || i + 1 > to * 10) && start !== null) { paintCap(ctx, view, theme, profile, start, x, at); start = null; }
    }
  };
  dry(mission.left + 0.08, mission.right - 0.08, mission.ground);
  const verge = (x) => mission.ground(x) - 0.13;
  dry(x0, mission.left, verge); dry(mission.right, x1, verge);

  // Small plants on the near verge and on ledges inside the gorge.
  const tuft = (rng, x, metres, drop) => {
    const sprite = plant(theme.flora.tuft, metres * s * ratio, rng.int(6), theme.flora, theme.night);
    const w = sprite.width / ratio, h = sprite.height / ratio;
    ctx.drawImage(sprite, view.sx(x) - w / 2, view.sy(mission.ground(x) - drop) - h, w, h);
  };
  for (let i = Math.floor(x0 / 2); i < x1 / 2; i++) {
    const rng = at('tuft', i), x = (i + 0.1 + rng.next() * 0.8) * 2;
    if (x < mission.left - 0.5 || x > mission.right + 0.5) tuft(rng, x, 0.34 + rng.next() * 0.26, 0.26);
    else if (mission.ground(x) > mission.water + 0.3 && Math.abs(mission.ground(x + 0.15) - mission.ground(x - 0.15)) < 0.32) tuft(rng, x, 0.3 + rng.next() * 0.3, 0.06);
  }
  return front;
}

/* Some rivers have a stream falling down the far wall. */
export function waterfallAt(mission, seed) {
  const rng = createRng(`${seed}:falls`);
  if (mission.water > -3.2 || mission.span < 6 || !rng.chance(0.55)) return null;
  for (let tries = 0; tries < 12; tries++) {
    const x = mission.left + 2 + rng.next() * (mission.right - mission.left - 4);
    let open = true;
    for (let at = x - 1.2; at <= x + 1.2; at += 0.2) if (mission.ground(at) > mission.water - 0.2) open = false;
    if (open) return { x, width: 0.5 + rng.next() * 0.55 };
  }
  return null;
}

export function drawWaterfall(ctx, view, scenery, mission, theme, t) {
  const falls = scenery.falls;
  if (!falls) return;
  const s = view.scale, x = view.sx(falls.x), w = falls.width * s;
  const top = view.sy(scenery.farBank(falls.x) - 0.02), bottom = view.sy(mission.water);
  const h = bottom - top;
  const foam = mix(theme.water.surface, '#ffffff', 0.62), spread = (u, k) => x + u * w * (0.34 + 0.24 * k * k);
  ctx.save();
  const sheet = ctx.createLinearGradient(0, top, 0, bottom);
  sheet.addColorStop(0, rgba(theme.water.surface, 0.62)); sheet.addColorStop(0.5, rgba(mix(theme.water.surface, foam, 0.3), 0.34));
  sheet.addColorStop(1, rgba(foam, 0.42));
  ctx.lineCap = 'round';
  // Separate strands with gaps between them, so the rock shows through.
  for (let i = 0; i < 9; i++) {
    const u = i / 4 - 1, wide = w * (0.075 + 0.1 * ((i * 0.618) % 1)), lean = Math.sin(t * 1.7 + i * 2.1) * w * 0.025;
    const start = top + h * 0.05 * ((i * 0.37) % 1), end = bottom - h * 0.03 * ((i * 0.53) % 1);
    const strand = () => { ctx.beginPath(); ctx.moveTo(spread(u, 0), start); ctx.quadraticCurveTo(spread(u, 0) + lean, top + h * 0.45, spread(u, 1) + lean, end); ctx.stroke(); };
    ctx.strokeStyle = sheet; ctx.lineWidth = wide; ctx.setLineDash([]);
    strand();
    // Bright clumps slide down each strand at their own pace.
    ctx.strokeStyle = rgba(foam, 0.5 + 0.3 * ((i * 0.73) % 1)); ctx.lineWidth = Math.max(0.8, wide * 0.36);
    ctx.setLineDash([h * (0.05 + 0.08 * ((i * 0.41) % 1)), h * (0.11 + 0.12 * ((i * 0.87) % 1))]);
    ctx.lineDashOffset = -t * s * (4.2 + 1.6 * ((i * 0.29) % 1)) - i * 31;
    strand();
  }
  ctx.setLineDash([]);
  // Spray where it lands.
  for (let i = 0; i < 9; i++) {
    const k = (t * 0.55 + i / 9) % 1, u = ((i * 0.618) % 1) * 2 - 1;
    ctx.fillStyle = rgba(foam, 0.3 * (1 - k));
    ctx.beginPath(); ctx.ellipse(x + u * w * (0.7 + k * 0.7), bottom - s * 0.28 * k, s * (0.16 + 0.26 * k), s * (0.09 + 0.15 * k), 0, 0, TAU); ctx.fill();
  }
  ctx.restore();
}

/* Fish and weeds, seen through the water. */
export function drawRiverLife(ctx, view, mission, scenery, theme, t) {
  const s = view.scale, life = scenery.life;
  ctx.lineCap = 'round';
  for (const weed of life.weeds) {
    const x = view.sx(weed.x), y = view.sy(weed.y), h = weed.h * s, sway = Math.sin(t * 0.9 + weed.x * 2) * h * 0.16;
    ctx.strokeStyle = rgba(mix(theme.flora.leaf[1], theme.water.deep, 0.35), 0.62);
    ctx.lineWidth = Math.max(0.9, s * 0.055);
    ctx.beginPath(); ctx.moveTo(x, y); ctx.bezierCurveTo(x - sway, y - h * 0.4, x + sway, y - h * 0.7, x + sway * 1.5, y - h); ctx.stroke();
  }
  for (const fish of life.fish) {
    const span = fish.x1 - fish.x0, phase = (t * fish.speed + fish.phase) % (span * 2);
    const right = phase < span, x = view.sx(right ? fish.x0 + phase : fish.x1 - (phase - span));
    const y = view.sy(fish.y + Math.sin(t * 0.8 + fish.phase) * 0.12), k = fish.size * s * (right ? 1 : -1), a = Math.abs(k);
    const wag = Math.sin(t * 7 + fish.phase * 3) * a * 0.12;
    ctx.fillStyle = fish.color;
    ctx.beginPath(); ctx.moveTo(x + k, y);
    ctx.quadraticCurveTo(x + k * 0.2, y - a * 0.48, x - k * 0.7, y + wag * 0.4);
    ctx.lineTo(x - k * 1.12, y - a * 0.3 + wag); ctx.lineTo(x - k * 1.0, y + wag); ctx.lineTo(x - k * 1.12, y + a * 0.3 + wag);
    ctx.lineTo(x - k * 0.7, y + wag * 0.4);
    ctx.quadraticCurveTo(x + k * 0.2, y + a * 0.48, x + k, y); ctx.fill();
  }
}

export function settleRiver(mission, seed) {
  const rng = createRng(`${seed}:river-life`), weeds = [], fish = [];
  for (let x = mission.left + 0.5; x < mission.right; x += 0.35 + rng.next() * 0.9) {
    const y = mission.ground(x), room = mission.water - y;
    if (room > 0.9) weeds.push({ x, y: y - 0.05, h: Math.min(room * 0.6, 0.45 + rng.next() * 0.9) });
  }
  for (let i = 0; i < 40 && fish.length < 4; i++) {
    const x = mission.left + rng.next() * (mission.right - mission.left), y = mission.water - 0.7 - rng.next() * 2.6;
    const open = (at) => mission.ground(at) < y - 0.4 && at > mission.left && at < mission.right;
    if (!open(x)) continue;
    let x0 = x, x1 = x;
    while (open(x0 - 0.8)) x0 -= 0.25;
    while (open(x1 + 0.8)) x1 += 0.25;
    if (x1 - x0 < 1.6) continue;
    fish.push({ x0, x1, y, speed: 0.25 + rng.next() * 0.4, phase: rng.next() * 20, size: 0.2 + rng.next() * 0.16, color: rng.pick(['rgba(255, 176, 112, 0.62)', 'rgba(225, 240, 238, 0.5)', 'rgba(30, 58, 68, 0.5)']) });
  }
  return { weeds, fish };
}
