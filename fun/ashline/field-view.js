// Drawing for field command: relay pads and masts, support calls and their tactical map marks. Everything
// reads the player's own knowledge: relay sites are public, ownership is what the player last saw, and
// another side's call shows only on ground in current vision.
import { CARGO_DROP, SUPPORT, RELAY_RADIUS, salvageTarget, visibleCalls } from './field.js';

const TILE = 32, FULL = Math.PI * 2;
const OWNER = ['#2d7cf2', '#d8344c'], GLOW = ['#9fc6ff', '#ffb1b9'], NEUTRAL = '#97acb1';
const LAMP = [[96, 158, 255], [255, 92, 104], [214, 186, 138]];
const tone = owner => owner === null ? NEUTRAL : OWNER[owner];
const circle = (ctx, x, y, r, ry = r) => { ctx.beginPath(); ctx.ellipse(x, y, r, ry, 0, 0, FULL); };
function hexagon(ctx, x, y, r, squash = 1) {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) ctx.lineTo(x + Math.cos(i * FULL / 6) * r, y + Math.sin(i * FULL / 6) * r * squash);
  ctx.closePath();
}

// The mast in the fixed overhead view: a worn hexagonal plinth, four braced legs and a head with three
// dishes. Painted once at three times its world size; the owner's colours go on live.
let mast = null;
function mastSprite() {
  if (mast) return mast;
  const S = 3, size = 112, canvas = document.createElement('canvas');
  canvas.width = canvas.height = size * S;
  const c = canvas.getContext('2d'); c.scale(S, S); c.translate(size / 2, size / 2); c.lineJoin = 'round';
  c.fillStyle = '#070b0e66'; c.save(); c.translate(6, 8); hexagon(c, 0, 0, 43, .86); c.fill(); c.restore();
  c.fillStyle = '#2b2f2f'; hexagon(c, 0, 4, 41, .86); c.fill();
  const plate = c.createLinearGradient(-30, -34, 26, 34); plate.addColorStop(0, '#7d8179'); plate.addColorStop(.5, '#61655f'); plate.addColorStop(1, '#4a4e4b');
  c.fillStyle = plate; hexagon(c, 0, 0, 41, .86); c.fill(); c.strokeStyle = '#a3a698'; c.lineWidth = 1; c.stroke();
  c.strokeStyle = '#2f3433'; c.lineWidth = 1.2; hexagon(c, 0, 0, 33, .86); c.stroke();
  for (let i = 0; i < 6; i++) {
    const a = i * FULL / 6, x = Math.cos(a), y = Math.sin(a) * .86;
    c.beginPath(); c.moveTo(x * 33, y * 33); c.lineTo(x * 41, y * 41); c.stroke();
    c.fillStyle = '#383d3c'; circle(c, x * 36.5, y * 36.5, 2.2); c.fill(); c.fillStyle = '#b08a52'; circle(c, x * 36.5 - .4, y * 36.5 - .5, .9); c.fill();
  }
  c.fillStyle = '#3c4140'; circle(c, 0, 1, 19, 17); c.fill(); c.fillStyle = '#565b57'; circle(c, 0, -1, 17, 15); c.fill();
  // Braced legs carry the head above the plinth; the shallow offset keeps the shared camera angle.
  for (const [x, y] of [[-19, -13], [19, -13], [-19, 16], [19, 16]]) {
    c.strokeStyle = '#161b1d'; c.lineWidth = 5.5; c.beginPath(); c.moveTo(x, y); c.lineTo(0, -9); c.stroke();
    c.strokeStyle = '#8f938b'; c.lineWidth = 2.6; c.beginPath(); c.moveTo(x - .5, y - .8); c.lineTo(-.5, -9.8); c.stroke();
    c.fillStyle = '#232829'; circle(c, x, y + 1, 4.4, 3.6); c.fill(); c.fillStyle = '#767b75'; circle(c, x, y - .4, 3.6, 2.9); c.fill();
  }
  c.fillStyle = '#1c2224'; circle(c, 0, -7, 13, 11.5); c.fill(); c.fillStyle = '#6d726c'; circle(c, 0, -10, 12.4, 10.8); c.fill();
  c.fillStyle = '#858a82'; circle(c, -1, -11, 9.6, 8.2); c.fill();
  mast = canvas; return mast;
}

function drawMast(ctx, x, y, owner, clock) {
  const sprite = mastSprite(), size = 112;
  ctx.drawImage(sprite, x - size / 2, y - size / 2, size, size);
  // Painted ownership plates on the plinth, square for friendly and diamond for hostile like every badge.
  ctx.fillStyle = tone(owner); ctx.globalAlpha = owner === null ? .4 : .95;
  for (let i = 0; i < 6; i++) {
    const a = (i + .5) * FULL / 6, px = x + Math.cos(a) * 30.5, py = y + Math.sin(a) * 30.5 * .86;
    if (owner === 1) { ctx.beginPath(); ctx.moveTo(px, py - 4.4); ctx.lineTo(px + 4.4, py); ctx.lineTo(px, py + 4.4); ctx.lineTo(px - 4.4, py); ctx.fill(); } else ctx.fillRect(px - 3, py - 3, 6, 6);
  }
  ctx.globalAlpha = 1;
  // Three dishes turn slowly while anybody holds the relay.
  const turn = owner === null ? .5 : clock * .35;
  for (let i = 0; i < 3; i++) {
    const a = turn + i * FULL / 3, dx = x + Math.cos(a) * 12, dy = y - 12 + Math.sin(a) * 9;
    ctx.fillStyle = '#1b2123'; circle(ctx, dx, dy + 1.6, 6.4, 5.4); ctx.fill();
    ctx.fillStyle = '#c9cdc0'; circle(ctx, dx, dy, 6, 5); ctx.fill();
    ctx.fillStyle = owner === null ? '#6a706c' : OWNER[owner]; circle(ctx, dx + Math.cos(a) * 1.3, dy + Math.sin(a), 3.3, 2.7); ctx.fill();
  }
  ctx.fillStyle = '#2a3032'; circle(ctx, x, y - 13, 4.2, 3.8); ctx.fill();
  if (owner !== null) { ctx.globalAlpha = .7 + Math.sin(clock * 2.4) * .3; ctx.fillStyle = GLOW[owner]; circle(ctx, x, y - 14, 2.3); ctx.fill(); ctx.globalAlpha = 1; }
}

// World layer, under every body. Scale is world pixels, 32 to a tile.
export function drawRelays(ctx, state, clock, visible, explored, sky, inView) {
  for (const r of state.field?.relays ?? []) {
    if (!inView(r)) continue;
    const i = Math.floor(r.y) * state.width + Math.floor(r.x);
    if (explored && !explored[i]) continue;
    const live = !visible || visible[i], owner = live ? r.owner : r.known[0], x = r.x * TILE, y = r.y * TILE, reach = RELAY_RADIUS * TILE;
    ctx.strokeStyle = tone(owner); ctx.lineWidth = 1.4; ctx.globalAlpha = .4; ctx.setLineDash([10, 9]);
    circle(ctx, x, y, reach); ctx.stroke(); ctx.setLineDash([]);
    if (live && r.side !== null && r.progress > 0 && !(r.owner === r.side && r.progress === 1)) {
      ctx.globalAlpha = .1; ctx.fillStyle = OWNER[r.side]; circle(ctx, x, y, reach); ctx.fill();
      ctx.globalAlpha = .95; ctx.strokeStyle = OWNER[r.side]; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(x, y, reach, -Math.PI / 2, -Math.PI / 2 + r.progress * FULL); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    // A relay seen earlier rests in its remembered state: nothing on it moves under fog.
    drawMast(ctx, x, y, owner, live ? clock : 0);
    if (live) sky.add(x, y - 10, owner === null ? 60 : 130, LAMP[owner ?? 2], owner === null ? .3 : .7);
  }
}

// A dented cargo canister with its torn drogue still attached, painted once like the mast.
let canister = null;
function canisterSprite() {
  if (canister) return canister;
  const S = 3, size = 56, canvas = document.createElement('canvas');
  canvas.width = canvas.height = size * S;
  const c = canvas.getContext('2d'); c.scale(S, S); c.translate(size / 2, size / 2); c.lineJoin = c.lineCap = 'round';
  // The cloth lies up-left of the canister, lines slack across the ground.
  c.fillStyle = '#070b0e55'; circle(c, -9, -10, 14, 9); c.fill();
  for (let i = 0; i < 6; i++) {
    const a = 2.5 + i * .46, b = a + .46;
    c.fillStyle = i % 2 ? '#c9602c' : '#d8cdb0'; c.beginPath(); c.moveTo(-8, -10); c.lineTo(-8 + Math.cos(a) * 15, -11 + Math.sin(a) * 10); c.quadraticCurveTo(-8 + Math.cos(a + .23) * 18, -11 + Math.sin(a + .23) * 12, -8 + Math.cos(b) * 15, -11 + Math.sin(b) * 10); c.fill();
    c.strokeStyle = '#2b221b88'; c.lineWidth = .6; c.stroke();
  }
  c.strokeStyle = '#d8cdb0aa'; c.lineWidth = .6; for (const x of [-16, -10, -4]) { c.beginPath(); c.moveTo(x, -9); c.quadraticCurveTo(x + 3, -2, 0, 2); c.stroke(); }
  c.fillStyle = '#070b0e77'; circle(c, 5, 9, 15, 8); c.fill();
  const body = c.createLinearGradient(0, -6, 0, 12); body.addColorStop(0, '#e3a44a'); body.addColorStop(.45, '#b9762b'); body.addColorStop(1, '#5f3a18');
  c.save(); c.translate(2, 4); c.rotate(.22);
  c.fillStyle = '#17110c'; c.beginPath(); c.roundRect(-14, -7.6, 28, 16.4, 5); c.fill();
  c.fillStyle = body; c.beginPath(); c.roundRect(-13, -6.8, 26, 14.4, 4.4); c.fill();
  for (const x of [-9.5, 6.5]) { c.fillStyle = '#3a3b3c'; c.fillRect(x, -7.2, 3.4, 15.2); c.fillStyle = '#8b8e8c'; c.fillRect(x + .5, -7.2, .9, 15.2); }
  c.fillStyle = '#efe4c4'; c.fillRect(-4, -3.4, 8, 5.6); c.fillStyle = '#2f5f8f'; c.fillRect(-2.6, -2.2, 5.2, 1.2); c.fillRect(-2.6, .1, 3.4, 1.1);
  c.fillStyle = '#ffe3ae66'; c.fillRect(-11, -5.6, 22, 1.1); c.restore();
  canister = canvas; return canister;
}
// A canister on its way down under a striped canopy, over a closing ring that marks where it lands. Fog hides it
// like any ground; the announcement and the tactical map tell both sides where it is.
function drawFallingCargo(ctx, x, y, left, clock, sky) {
  const k = left / CARGO_DROP.fall, lift = k * 150, sway = Math.sin(clock * 1.6) * 9 * k, px = x + sway, py = y - lift;
  ctx.strokeStyle = '#ffd08a'; ctx.lineWidth = 1.2; ctx.globalAlpha = .85; circle(ctx, x, y, 12 + k * 26); ctx.stroke();
  ctx.globalAlpha = .35 + .35 * Math.sin(clock * 6); circle(ctx, x, y, 11); ctx.stroke();
  ctx.globalAlpha = .5 - k * .3; ctx.fillStyle = '#05080a'; circle(ctx, x + lift * .25, y + 4, 9, 5); ctx.fill(); ctx.globalAlpha = 1;
  ctx.strokeStyle = '#e8dcbccc'; ctx.lineWidth = .7;
  for (const dx of [-17, -6, 6, 17]) { ctx.beginPath(); ctx.moveTo(px + dx, py - 33); ctx.lineTo(px, py - 8); ctx.stroke(); }
  for (let i = 0; i < 6; i++) {
    const a = Math.PI + i * Math.PI / 6, b = a + Math.PI / 6;
    ctx.fillStyle = i % 2 ? '#c9602c' : '#e6dbbd'; ctx.beginPath(); ctx.moveTo(px, py - 52);
    ctx.quadraticCurveTo(px + Math.cos(a) * 15, py - 33 + Math.sin(a) * 21, px + Math.cos(a) * 19, py - 33 + Math.sin(a) * 9);
    ctx.lineTo(px + Math.cos(b) * 19, py - 33 + Math.sin(b) * 9);
    ctx.quadraticCurveTo(px + Math.cos(b) * 15, py - 33 + Math.sin(b) * 21, px, py - 52); ctx.fill();
  }
  ctx.fillStyle = '#2b1c10'; ctx.fillRect(px - 10, py - 9, 20, 11); ctx.fillStyle = '#c98434'; ctx.fillRect(px - 9, py - 8, 18, 9); ctx.fillStyle = '#efe4c4'; ctx.fillRect(px - 3, py - 6, 6, 4);
  sky.add(px, py, 90, [255, 196, 96], .7);
}

// Lost cargo the player has seen. One opened by the rival in fog stays until its ground is seen again.
export function drawCargo(ctx, state, clock, visible, sky, inView) {
  for (const p of state.field?.cargo ?? []) {
    if (!p.known[0] || !inView(p)) continue;
    const x = p.x * TILE, y = p.y * TILE, live = !visible || visible[Math.floor(p.y) * state.width + Math.floor(p.x)];
    if (p.lands > state.time) { drawFallingCargo(ctx, x, y, p.lands - state.time, clock, sky); continue; }
    ctx.drawImage(canisterSprite(), x - 28, y - 28, 56, 56);
    if (!live) continue;
    // A distress lamp blinks twice, then rests.
    const beat = clock % 2, on = beat < .12 || beat > .3 && beat < .42;
    ctx.fillStyle = on ? '#fff0b8' : '#7a4a20'; circle(ctx, x + 13, y + 1, on ? 2.4 : 1.6); ctx.fill();
    sky.add(x + 13, y, on ? 110 : 40, [255, 196, 96], on ? .9 : .25);
  }
}

// Salvage left in wrecks, on ground in current vision only: a slow amber glint, and cutting sparks with a
// stream of scrap while an engineer works on one.
export function drawSalvage(ctx, state, clock, units, seenAt, inView, sky) {
  for (const w of state.field?.wrecks ?? []) {
    if (!inView(w) || !seenAt(w.x, w.y)) continue;
    const x = w.x * TILE, y = w.y * TILE, beat = Math.max(0, Math.sin(clock * 1.9 + w.x * 7)) ** 6, s = 2 + beat * 4;
    ctx.globalAlpha = Math.min(1, (w.until - clock) / 8) * (.35 + beat * .65); ctx.fillStyle = '#ffd591';
    ctx.fillRect(x - s, y - 5.5, s * 2, 1); ctx.fillRect(x - .5, y - 5 - s, 1, s * 2);
  }
  for (const u of units) {
    const w = salvageTarget(state, u);
    if (!w || !seenAt(w.x, w.y)) continue;
    const x = w.x * TILE, y = w.y * TILE, dx = u.x * TILE - x, dy = u.y * TILE - 4 - y, flash = .5 + Math.sin(clock * 31 + u.id) * .5;
    ctx.fillStyle = '#edc58b';
    for (let i = 0; i < 6; i++) {
      const t = (clock * .9 + i / 6) % 1;
      ctx.globalAlpha = Math.sin(t * Math.PI); ctx.fillRect(x + dx * t - 1.2, y + dy * t - Math.sin(t * Math.PI) * 11 - 1.2, 2.4, 2.4);
    }
    ctx.globalAlpha = .5 + flash * .5; ctx.strokeStyle = '#fff0c9'; ctx.lineWidth = .8; ctx.beginPath();
    for (let i = 0; i < 5; i++) { const a = i * 1.9 + Math.floor(clock * 14) * .7, r = 3 + flash * 7; ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r * .8); }
    ctx.stroke(); sky.add(x, y, 46, [150, 200, 255], .3 + flash * .4, false);
  }
  ctx.globalAlpha = 1;
}

// Screen layer above fog: warnings, zones and labels stay crisp at every zoom.
export function drawSupport(ctx, state, view, clock, toScreen) {
  for (const reveal of state.reveals ?? []) {
    if (reveal.team !== 0 || reveal.source !== 'sweep') continue;
    const age = SUPPORT.sweep.duration - (reveal.until - clock), left = reveal.until - clock;
    if (age < 0 || left <= 0) continue;
    const p = toScreen(reveal.x, reveal.y), r = reveal.r * view.zoom * (1 - (1 - Math.min(1, age / .7)) ** 3), a = clock * 1.7;
    ctx.save(); ctx.globalAlpha = Math.min(1, left / 1.5);
    const fan = ctx.createConicGradient(a, p.x, p.y); fan.addColorStop(0, '#8dccca00'); fan.addColorStop(.82, '#8dccca00'); fan.addColorStop(1, '#8dccca3c');
    ctx.fillStyle = fan; circle(ctx, p.x, p.y, r); ctx.fill();
    ctx.strokeStyle = '#8dccca'; ctx.lineWidth = 1.2; ctx.setLineDash([3, 7]); circle(ctx, p.x, p.y, r); ctx.stroke(); ctx.restore();
  }
  for (const call of visibleCalls(state, 0)) {
    const def = SUPPORT[call.id], p = toScreen(call.x, call.y), r = def.radius * view.zoom, total = call.at - call.from, k = Math.max(0, Math.min(1, (clock - call.from) / total));
    if (p.x < -r - 60 || p.y < -r - 60 || p.x > view.width + r + 60 || p.y > view.height + r + 60) continue;
    ctx.save();
    if (call.id === 'repair') {
      const color = call.team === 0 ? '#a7e3dc' : '#ffb1b9';
      ctx.globalAlpha = .1; ctx.fillStyle = color; circle(ctx, p.x, p.y, r); ctx.fill();
      ctx.globalAlpha = .7; ctx.strokeStyle = color; ctx.lineWidth = 1.3; ctx.setLineDash([8, 5]); ctx.lineDashOffset = -clock * 14; circle(ctx, p.x, p.y, r); ctx.stroke();
      // Service glints climb inside the zone while it works.
      for (let i = 0; i < 16; i++) {
        const t = (clock * .8 + i * .371) % 1, a = i * 2.39996, d = r * Math.sqrt((i + .5) / 16), s = 1 + (1 - t) * 2.6;
        const x = p.x + Math.cos(a) * d, y = p.y + Math.sin(a) * d - t * 18;
        ctx.globalAlpha = Math.sin(t * Math.PI); ctx.fillStyle = '#ffe3a8'; ctx.fillRect(x - s, y - .5, s * 2, 1); ctx.fillRect(x - .5, y - s, 1, s * 2);
      }
    } else {
      const strike = call.id === 'strike', color = call.team === 1 ? '#ff7a5c' : strike ? '#e2b67e' : '#8dccca', beat = .5 + Math.sin(clock * (6 + k * 16)) * .5;
      ctx.strokeStyle = color; ctx.fillStyle = color;
      ctx.globalAlpha = .07 + beat * .07; circle(ctx, p.x, p.y, r); ctx.fill();
      ctx.globalAlpha = .85; ctx.lineWidth = 1.6; circle(ctx, p.x, p.y, r); ctx.stroke();
      ctx.lineWidth = 1.2; circle(ctx, p.x, p.y, Math.max(3, r * (1 - k))); ctx.stroke();
      for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2 + clock * .5; ctx.beginPath(); ctx.moveTo(p.x + Math.cos(a) * (r - 6), p.y + Math.sin(a) * (r - 6)); ctx.lineTo(p.x + Math.cos(a) * (r + 7), p.y + Math.sin(a) * (r + 7)); ctx.stroke(); }
      ctx.font = '600 11px monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const text = Math.max(0, call.at - clock).toFixed(1); ctx.globalAlpha = .9; ctx.fillStyle = '#142027d8'; ctx.fillRect(p.x - 17, p.y - r - 24, 34, 15); ctx.fillStyle = color; ctx.fillText(text, p.x, p.y - r - 16);
      if (!strike) {
        // The pod's shadow and lamp grow as it comes down.
        const s = view.zoom * (.35 + k * .5), h = (1 - k) * (1 - k) * 260;
        ctx.globalAlpha = .2 + k * .35; ctx.fillStyle = '#05080a'; circle(ctx, p.x + h * .12, p.y + h * .1, s, s * .8); ctx.fill();
        const y = p.y - h, paint = call.team ? '#d8344c' : '#dce4e0';
        ctx.globalAlpha = Math.min(1, k * 3);
        for (const dx of [-.55, 0, .55]) { ctx.fillStyle = '#ffb765'; circle(ctx, p.x + dx * s, y + s * .95, s * .13, s * (.3 + beat * .2)); ctx.fill(); }
        ctx.fillStyle = '#23292b'; hexagon(ctx, p.x, y + s * .2, s, .88); ctx.fill();
        ctx.fillStyle = paint; hexagon(ctx, p.x, y, s * .94, .86); ctx.fill(); ctx.strokeStyle = '#11181b'; ctx.lineWidth = 1; ctx.stroke();
        ctx.fillStyle = '#4b5250'; hexagon(ctx, p.x, y, s * .56, .86); ctx.fill(); ctx.stroke();
        ctx.fillStyle = OWNER[call.team]; for (const dx of [-.74, .74]) ctx.fillRect(p.x + dx * s - s * .09, y - s * .14, s * .18, s * .28);
        ctx.fillStyle = '#d9a764'; circle(ctx, p.x, y - s * .05, s * .13); ctx.fill();
      }
    }
    ctx.restore();
  }
}

// The lance itself, for the instant it lands. Drawn over the world and lit into the night.
export function drawLance(ctx, fx, age, sky, unity) {
  const k = Math.min(1, age / .55), x = fx.x * TILE, y = fx.y * TILE, w = 26 * (1 - k) ** 1.6, core = unity ? '#d8fbff' : '#fff3d6', edge = unity ? '#7fd8ff' : '#ffb865';
  sky.add(x, y, 420, unity ? [150, 226, 255] : [255, 214, 150], 1.6 * (1 - k), false);
  if (w < .4) return;
  ctx.save(); ctx.globalCompositeOperation = 'lighter';
  for (const [width, color, alpha] of [[3.4, edge, .16], [1.7, edge, .34], [.7, core, .95]]) {
    const g = ctx.createLinearGradient(x - w * width, 0, x + w * width, 0); g.addColorStop(0, `${color}00`); g.addColorStop(.5, color); g.addColorStop(1, `${color}00`);
    ctx.globalAlpha = alpha * (1 - k * .5); ctx.fillStyle = g; ctx.fillRect(x - w * width, y - 1800, w * width * 2, 1800);
  }
  ctx.globalAlpha = (1 - k) * .9; ctx.strokeStyle = core; ctx.lineWidth = 3 * (1 - k) + .5; circle(ctx, x, y, SUPPORT.strike.radius * TILE * (.2 + k * .9), SUPPORT.strike.radius * TILE * (.2 + k * .9) * .8); ctx.stroke();
  ctx.restore();
}

// Tactical map marks are hexagons, since squares, diamonds and rings already mean something there.
export function drawRelayMarks(ctx, state, s, ox, oy) {
  const marks = [];
  for (const r of state.field?.relays ?? []) {
    const x = ox + r.x * s, y = oy + r.y * s;
    hexagon(ctx, x, y, 6); ctx.fillStyle = '#0a151d'; ctx.fill();
    hexagon(ctx, x, y, 4.6); ctx.fillStyle = tone(r.known[0]); ctx.globalAlpha = r.known[0] === null ? .55 : 1; ctx.fill(); ctx.globalAlpha = 1;
    ctx.strokeStyle = '#dbe4de'; ctx.lineWidth = .8; ctx.stroke(); marks.push([x - 6, y - 6, 12, 12]);
  }
  for (const p of state.field?.cargo ?? []) if (p.known[0]) {
    const x = ox + p.x * s, y = oy + p.y * s;
    ctx.fillStyle = '#0a151d'; ctx.fillRect(x - 4, y - 1.8, 8, 3.6); ctx.fillRect(x - 1.8, y - 4, 3.6, 8);
    ctx.fillStyle = '#e2a45a'; ctx.fillRect(x - 3, y - .8, 6, 1.6); ctx.fillRect(x - .8, y - 3, 1.6, 6);
  }
  return marks;
}
export function drawCallMarks(ctx, state, s, ox, oy) {
  for (const call of visibleCalls(state, 0)) {
    const k = state.time * 1.6 % 1, x = ox + call.x * s, y = oy + call.y * s;
    ctx.globalAlpha = 1 - k * .7; ctx.strokeStyle = call.team ? '#e29677' : '#8dccca'; ctx.lineWidth = 1.4; circle(ctx, x, y, 2 + k * 8); ctx.stroke(); ctx.globalAlpha = 1;
  }
}
