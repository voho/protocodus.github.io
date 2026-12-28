import * as THREE from 'three';
import { hash } from '../geology/surface.js';

export { parkCar } from './parked.js';

// Fit one panel to a face in the building's own coordinates. A whole street
// shares one atlas. Leave ink away from the boundary of each slot for mips.
export function shopSign(c, f, text, width, height, { ink = 0xfff9cd, back = 0x26493b, style = 'serif', rule = true } = {}) {
  const signs = c.shopSigns ??= new Map();
  const key = [text, width, height, ink, back, style, rule].join('/');
  let slot = signs.get(key);
  if (!slot) {
    const n = signs.size, finish = 'shop-' + Math.floor(n / 16);
    const mat = c.architecture.material(finish);
    if (!mat.map) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1024;
      mat.map = c.ownTexture(new THREE.CanvasTexture(canvas));
      mat.map.colorSpace = THREE.SRGBColorSpace;
      mat.map.anisotropy = 4;
    }
    const g = mat.map.image.getContext('2d');
    const left = n % 2 * 512, top = Math.floor(n % 16 / 2) * 128;
    const css = (hex) => '#' + hex.toString(16).padStart(6, '0');
    g.fillStyle = css(back);
    g.fillRect(left, top, 512, 128);
    // Letter proportions and the inset depend on the physical sign, not
    // the shape of the texture slot. Preserve ascenders in local names.
    const span = 116 * width / height;
    g.save();
    g.translate(left + 256, top + 64);
    g.scale(500 / span, 1);
    g.strokeStyle = g.fillStyle = css(ink);
    g.lineWidth = 2.2;
    if (rule) g.strokeRect(-span * .5 + 6, -52, span - 12, 104);
    const font = style === 'italic' ? 'italic bold 75px Georgia, serif'
      : style === 'sans' ? 'bold 78px Arial, sans-serif' : 'bold 76px Georgia, serif';
    g.font = font;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, 0, 3, Math.max(1, span - (rule ? 32 : 12)));
    g.restore();
    const u = (left + 6) / 1024, v = 1 - (top + 122) / 1024;
    const r = u + 500 / 1024, t = v + 116 / 1024;
    slot = { finish, uv: [[u, v], [r, v], [r, t], [u, t]] };
    signs.set(key, slot);
  }
  const w = width / 2, h = height / 2;
  f.surface(slot.finish, 0xffffff, [[-w, -h, 0], [w, -h, 0], [w, h, 0], [-w, h, 0]], slot.uv, 210);
}

// Neighbours join the animated crowd in small groups. Unlike the public
// viewing areas, their position and heading come from the local seat,
// porch or window. A window origin is on the outside edge of its sill.
export function resident(c, f, pose = 'stand', { shirt, width = .66, height = .94, onSoil = false, tableSide = 0 } = {}) {
  const p = f.map([0, 0, 0]);
  const groups = c.residents ??= new Map();
  const key = Math.floor(p.x / 64) * 65536 + Math.floor(p.z / 64);
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push({ ...p, pose, shirt, facing: f.angle, onSoil, tableSide });
  if (pose !== 'window') return;
  const w = width * .5;
  f.quad('plain', 0x1d1b19, [-w, 0, 0], [w, 0, 0], [w, height, 0], [-w, height, 0], 1, 1, 210);
  for (const side of [-1, 1])
    f.box('plain', 0x654e3a, side * w, height * .5, .012, .035, height, .042, 210);
  f.box('plain', 0xcbb696, 0, -.031, .047, width + .11, .069, .177, 210);
}

function chair(f, colour) {
  // Folded steel frame with timber slats, leaning back from the shoulders.
  for (const s of [-1, 1]) {
    const x = s * .192;
    f.rod('plain', colour, [x, 0, .225], [x, .83, -.28], .017, .014, 5);
    f.rod('plain', colour, [x, 0, -.24], [x, .427, .177], .016, .016, 5);
  }
  for (const y of [.66, .755, .845]) f.box('plain', colour, 0, y, -.21 - (y - .66) * .38, .463, .075, .029);
  for (let i = 0; i < 5; i++) f.box('plain', 0x975637, 0, .43, -.18 + i * .089, .443, .036, .081);
}

function parasol(f, colour) {
  f.rod('plain', 0x886343, [0, .72, 0], [0, 2.63, 0], .024, .022);
  const rim = (i, y) => [Math.cos(i * Math.PI / 5) * 1.16, y, Math.sin(i * Math.PI / 5) * 1.16];
  for (let i = 0; i < 10; i++) {
    const a = rim(i, 2.21), b = rim(i + 1, 2.21);
    const cloth = i % 2 ? 0xf3e7c7 : colour;
    f.surface('plain', cloth, [[0, 2.58, 0], b, a], [[.5, 1], [1, 0], [0, 0]]);
    f.quad('plain', cloth, a, b, rim(i + 1, 2.095), rim(i, 2.095));
    f.rod('plain', 0x785939, [0, 2.55, 0], a, .015, .009, 4, 105);
  }
}

function drinkOnTable(f, drink) {
  const up = (h) => [0, h, 0];
  if (drink === 'coffee') {
    f.rod('plain', 0xebe5ce, up(0), up(.012), .074, .076, 10);
    f.rod('plain', 0xfff7df, up(.011), up(.084), .032, .046, 10, 105, 0x422718);
    f.rod('plain', 0xf2eee6, [.032, .028, 0], [.062, .065, 0], .009, .011, 5);
  } else if (drink === 'beer') {
    f.rod('plain', 0xcc7c23, up(0), up(.144), .031, .044, 10);
    f.rod('plain', 0xfff4cd, up(.144), up(.177), .044, .044, 10);
  } else {
    f.rod('metal', 0xcecfba, up(0), up(.01), .036, .025, 8);
    f.rod('metal', 0xe6e1d6, up(.01), up(.081), .006, .004, 5);
    f.rod('plain', 0x73223b, up(.079), up(.134), .018, .049, 10);
    f.rod('glass', 0xb8c9c4, up(.134), up(.19), .049, .041, 10);
  }
}

// Pairs of contrasting colours stay legible together under the same awning.
const tableClothes = [
  [0x9a4835, 0x415367], [0xbdb4a0, 0x426253], [0x252f37, 0xae663a], [0x719597, 0x6a3641],
  [0x59683d, 0xdbab61], [0x6b758d, 0xd4cabe], [0xb9c3cf, 0x804632], [0xc79753, 0x35384e],
];

// A frame on the terrace floor, facing out towards the street.
export function cafeTable(c, frame, { colour = 0xb04325, shade = false, people = 2, drink = 'coffee' } = {}) {
  const f = frame.at(0, 0, 0, 0, 210);
  f.rod('plain', 0x363933, [0, 0, 0], [0, .053, 0], .25, .164, 10);
  f.rod('plain', 0x424441, [0, .05, 0], [0, .712, 0], .046, .037);
  f.rod('plain', 0xc99969, [0, .709, 0], [0, .752, 0], .423, .426, 18, 210, 0xeae3d3);
  if (shade) parasol(f, colour);
  const { x, z } = f.map([0, 0, 0]);
  const pick = hash(x * 13, z * 13, 973) * tableClothes.length;
  const clothes = tableClothes[Math.floor(pick)];
  for (const side of [-1, 1]) {
    const seated = people-- > 0;
    const place = f.at(side * (seated ? .764 : .71), 0, side * .048, -side * (seated ? 1.25 : .99));
    chair(place, colour);
    if (!seated) continue;
    const shirt = clothes[(side > 0) === (pick % 1 > .5) ? 1 : 0];
    resident(c, place, 'sit', { shirt, tableSide: side });
    drinkOnTable(f.at(side * .285, .754, side > 0 ? .032 : .094, side, 105), drink);
  }
}
