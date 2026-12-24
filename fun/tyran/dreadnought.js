/* Artwork for the dreadnought, a capital ship that crosses below the pilot. Its
 * reactor and guns are ordinary enemies (roles.js); this hull is one painted
 * canvas centred on the reactor, with the bow pointing down the screen. */
import { spriteCell } from './sprite-assets.js';
import { DREADNOUGHT_GUNS } from './roles.js';

const WIDTH = 340, HEIGHT = 920, SCALE = 1.5;
// One side of the silhouette from bow to stern; the other side mirrors it.
const OUTLINE = [[14, 446], [40, 400], [58, 300], [104, 246], [116, 130], [94, 96], [96, 40], [150, 6], [156, -96], [122, -140], [104, -190], [130, -222], [130, -330], [96, -372], [92, -420], [0, -420]];
const PLATES = [31, 30, 31, 39, 38];
const hulls = new Map();

function trace(g, scale = 1, inset = 0) {
  g.beginPath();
  for (const side of [1, -1]) for (let i = 0; i < OUTLINE.length; i++) {
    const [x, y] = OUTLINE[side > 0 ? i : OUTLINE.length - 1 - i];
    g.lineTo(side * Math.max(0, x - inset) * scale, (y - Math.sign(y) * inset) * scale);
  }
  g.closePath();
}

/** Painted hull for one fleet: steel plates, fleet livery, gun rings and the reactor well. */
export function dreadnoughtHull(palette) {
  const key = palette.primary;
  if (hulls.has(key)) return hulls.get(key);
  const canvas = document.createElement('canvas'); canvas.width = WIDTH * SCALE; canvas.height = HEIGHT * SCALE;
  const g = canvas.getContext('2d'); g.scale(SCALE, SCALE); g.translate(WIDTH / 2, HEIGHT / 2);
  let seed = 7; const roll = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  // Engine blocks show behind the stern.
  for (const x of [-66, -22, 22, 66]) {
    const pipe = g.createLinearGradient(x - 18, 0, x + 18, 0); pipe.addColorStop(0, '#0b0f12'); pipe.addColorStop(.35, '#6a7479'); pipe.addColorStop(1, '#0c1013');
    g.fillStyle = pipe; g.fillRect(x - 17, -446, 34, 40); g.fillStyle = '#ffb36b'; g.fillRect(x - 12, -449, 24, 5);
  }
  g.save(); trace(g); g.clip();
  g.fillStyle = '#3c4348'; g.fillRect(-WIDTH / 2, -HEIGHT / 2, WIDTH, HEIGHT);
  // Mirrored plating reads as built, not scattered.
  for (let y = -460; y < 460; y += 66) for (let x = 0; x < 198; x += 66) {
    const plate = spriteCell('materials', PLATES[Math.floor(roll() * PLATES.length)]);
    if (plate) for (const side of [-1, 1]) { g.save(); g.scale(side, 1); g.drawImage(plate, x, y, 66.5, 66.5); g.restore(); }
  }
  // Fleet livery: shoulder bands and a spine stripe, worn through to the steel.
  g.globalCompositeOperation = 'overlay'; g.fillStyle = palette.primary;
  for (const [y, height] of [[222, 34], [-30, 26], [-84, 12], [-316, 40]]) for (const side of [-1, 1]) g.fillRect(side * 90 - 48, y, 96, height);
  g.beginPath(); g.moveTo(-26, 330); g.lineTo(0, 446); g.lineTo(26, 330); g.closePath(); g.fill();
  g.globalCompositeOperation = 'multiply';
  for (const [y, height] of [[222, 34], [-316, 40]]) for (const side of [-1, 1]) g.fillRect(side * 90 - 48, y, 96, height);
  // Soot trails back from the guns and along the seams.
  for (let i = 0; i < 70; i++) {
    const x = (roll() - .5) * 300, y = (roll() - .5) * 860, length = 30 + roll() * 90, soot = g.createLinearGradient(0, y, 0, y - length);
    soot.addColorStop(0, `rgba(20,16,14,${.12 + roll() * .3})`); soot.addColorStop(1, 'rgba(20,16,14,0)'); g.fillStyle = soot; g.fillRect(x, y - length, 3 + roll() * 11, length);
  }
  g.globalCompositeOperation = 'source-over';
  // Cylinder shading across the beam, then a darker keel line at both flanks.
  const across = g.createLinearGradient(-WIDTH / 2, 0, WIDTH / 2, 0);
  across.addColorStop(0, '#000000b0'); across.addColorStop(.24, '#ffffff1c'); across.addColorStop(.42, '#ffffff2e'); across.addColorStop(.62, '#00000022'); across.addColorStop(1, '#000000c8');
  g.fillStyle = across; g.fillRect(-WIDTH / 2, -HEIGHT / 2, WIDTH, HEIGHT);
  g.restore();
  // Raised citadel along the spine.
  for (const [width, top, bottom, light] of [[74, -392, 236, '#20272b'], [58, -380, 222, '#4b555b']]) {
    g.fillStyle = light; g.beginPath(); g.roundRect(-width / 2, top, width, bottom - top, 16); g.fill();
  }
  g.save(); g.beginPath(); g.roundRect(-29, -380, 58, 602, 14); g.clip();
  for (let y = -380; y < 222; y += 58) { const plate = spriteCell('materials', y < 0 ? 30 : 31); if (plate) { g.globalAlpha = .75; g.drawImage(plate, -29, y, 58, 58); } }
  g.globalAlpha = 1; const spine = g.createLinearGradient(-29, 0, 29, 0); spine.addColorStop(0, '#ffffff40'); spine.addColorStop(.5, '#00000000'); spine.addColorStop(1, '#000000a0'); g.fillStyle = spine; g.fillRect(-29, -380, 58, 602); g.restore();
  // Painted deck machinery from the structure sheet.
  for (const [cell, x, y, size, turn] of [[4, 0, 176, 64, 0], [7, 0, 100, 62, 0], [8, 0, -112, 74, Math.PI / 2], [2, 0, -204, 70, 0], [8, 0, -318, 84, -Math.PI / 2], [11, -84, -372, 40, 0], [11, 84, -372, 40, 0]]) {
    const part = spriteCell('structures', cell); if (!part) continue;
    const height = size * part.height / part.width;
    g.save(); g.translate(x, y); g.fillStyle = '#00000070'; g.beginPath(); g.ellipse(5, 8, size * .5, height * .5, 0, 0, 7); g.fill();
    g.rotate(turn); g.drawImage(part, -size / 2, -height / 2, size, height); g.restore();
  }
  // Running lights along the citadel, then the gun rings and the reactor well.
  for (const side of [-1, 1]) for (let y = -350; y < 400; y += 26) { g.fillStyle = roll() < .3 ? '#ffd796' : '#9fe6ff'; g.globalAlpha = .4 + roll() * .5; g.fillRect(side * 38 - 1.5, y, 3, 5); }
  g.globalAlpha = 1;
  for (const [x, y] of DREADNOUGHT_GUNS) {
    for (const [r, color] of [[35, '#0a0e10'], [31, '#5c676d'], [26, '#151b1e']]) { g.fillStyle = color; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); }
  }
  for (const [r, color] of [[60, '#0a0e10'], [55, '#626d73'], [47, '#0d1113']]) { g.fillStyle = color; g.beginPath(); g.arc(0, 0, r, 0, 7); g.fill(); }
  // Dark outline and a rim light.
  trace(g); g.strokeStyle = '#06090b'; g.lineWidth = 4; g.stroke();
  trace(g, 1, 5); g.strokeStyle = '#ffffff38'; g.lineWidth = 1.5; g.stroke();
  const shadow = document.createElement('canvas'); shadow.width = WIDTH / 2; shadow.height = HEIGHT / 2;
  const h = shadow.getContext('2d'); h.scale(.5, .5); h.translate(WIDTH / 2, HEIGHT / 2); h.filter = 'blur(5px)'; h.fillStyle = '#000'; trace(h, .96); h.fill();
  // The reactor's light and the shutter blades that turn above it.
  const core = document.createElement('canvas'); core.width = core.height = 256;
  const c = core.getContext('2d'), light = c.createRadialGradient(128, 128, 0, 128, 128, 128);
  for (const [at, color] of [[0, '#ffffff'], [.13, '#fff3d6'], [.26, `${palette.glow}e0`], [.45, `${palette.glow}50`], [1, `${palette.glow}00`]]) light.addColorStop(at, color);
  c.fillStyle = light; c.fillRect(0, 0, 256, 256);
  const shutter = document.createElement('canvas'); shutter.width = shutter.height = 144;
  const b = shutter.getContext('2d'); b.translate(72, 72); b.lineCap = 'round';
  for (let i = 0; i < 6; i++) {
    b.save(); b.rotate(i * Math.PI / 3); b.beginPath(); b.moveTo(26, 4); b.quadraticCurveTo(48, -6, 64, -22); b.lineTo(66, 8); b.quadraticCurveTo(46, 14, 26, 4); b.closePath();
    const blade = b.createLinearGradient(26, 14, 60, -20); blade.addColorStop(0, '#20282c'); blade.addColorStop(.6, '#78858b'); blade.addColorStop(1, '#2b3337');
    b.fillStyle = blade; b.fill(); b.strokeStyle = '#090d0f'; b.lineWidth = 2; b.stroke(); b.restore();
  }
  b.strokeStyle = '#8c999f'; b.lineWidth = 3; b.beginPath(); b.arc(0, 0, 25, 0, Math.PI * 2); b.stroke();
  const art = { canvas, shadow, core, shutter, width: WIDTH, height: HEIGHT };
  hulls.set(key, art);
  return art;
}
