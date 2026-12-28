import { resident } from '../../architecture/neighbours.js';
import { models } from './models.js';

const steel = 0xb9c2c0, brass = 0xb27835, bamboo = 0xbc8a50;
const enamel = 0xf3e6c6, ink = 0x332b23, red = 0xb63829;

// Leave a continuous clear approach at the centre of the platform.
// The existing market steps reappear as the ground falls away.
function plinth(f) {
  const edge = f.at(0, 0, 4.015, 0, 238);
  edge.box('stone', 0xcebba1, 0, -0.472, 0, 6.421, 0.924, 0.071);
  edge.box('lime', 0xe7d2ab, 0, 0.006, 0, 6.439, 0.068, 0.109);
  for (const side of [-1, 1]) {
    edge.box('stone', 0xb4a68f, side * 3.203, -0.504, -3.185, 0.049, 1.029, 6.393);
    edge.box('lime', 0xdfd1b3, side * 3.213, 0.008, -3.185, 0.078, 0.063, 6.424);
  }
  // Square concrete nosings project beyond the timber deck.
  for (let i = 0; i < 2; i++)
    edge.box('stone', 0xe3c7a6, 0, -0.125 - i * 0.15, 0.121 + 0.238 * i, 2.43 + 0.118 * i, 0.082, 0.279);
}

// The projecting counter has an open back for the merchant, slatted
// timber fascia towards the street and a tin drinking-water shelf.
function counter(f, width, colour, height = 0.802) {
  for (const u of [-1, 1]) {
    for (const v of [-1, 1])
      f.box('boards', 0x715135, u * (width / 2 - 0.067), height / 2, v * 0.218, 0.073, height, 0.069);
    f.box('paintedWood', colour, u * (width / 2 - 0.071), height * 0.5, 0, 0.061, height - 0.202, 0.441);
  }
  f.box('paintedWood', colour, 0, height * 0.5, 0.229, width - 0.084, height - 0.183, 0.062);
  const bays = Math.round(width / 0.182);
  for (let i = 1; i < bays; i++)
    f.box('paintedWood', 0x9e7750, width * (i / bays - 0.5), height * 0.5, 0.273, 0.026, height - 0.191, 0.03);
  f.box('metal', steel, 0, height - 0.033, 0, width, 0.066, 0.612);
  return f.at(0, height, 0, 0, 122);
}

function jar(f, colour, cap) {
  f.rod('plain', colour, [0, 0, 0], [0, 0.19, 0], 0.061, 0.063, 9);
  f.rod('plain', enamel, [0, 0.048, 0], [0, 0.111, 0], 0.064, 0.064, 9);
  f.rod('plain', cap, [0, 0.189, 0], [0, 0.216, 0], 0.067, 0.067, 9);
}

function pot(f, radius, height, colour, lid) {
  f.rod('metal', colour, [0, 0, 0], [0, height, 0], radius * 0.92, radius, 12);
  for (const side of [-1, 1])
    f.box('metal', ink, side * (radius + 0.038), height - 0.081, 0, 0.095, 0.034, 0.103);
  f.rod('metal', steel, [0, height, 0], [0, height + 0.029, 0], radius + 0.016, radius + 0.016, 12);
  f.rod('metal', lid, [0, height + 0.03, 0], [0, height + 0.076, 0], radius, radius * 0.512, 12);
  f.rod('plain', ink, [0, height + 0.077, 0], [0, height + 0.128, 0], 0.032, 0.05, 7);
}

// A small range of provisions against the back wall. Some shelves hold
// tea tins and bottles, others stacks of enamel bowls for the lunch rush.
function pantry(f, bowls) {
  const rack = f.at(0, 0, -1.383, 0, 143);
  const paint = bowls ? 0x477481 : 0x33564b;
  rack.box('paintedWood', paint, 0, 0.426, 0, 3.474, 0.852, 0.681);
  for (const x of [-1.681, 0, 1.681])
    rack.box('boards', 0x876646, x, 1.141, -0.248, 0.094, 2.245, 0.093);
  for (const h of [0.863, 1.341, 1.841]) {
    rack.box('boards', bamboo, 0, h - 0.034, 0, 3.536, 0.068, 0.552);
    for (let i = 0; i < 9; i++) {
      if ((i === 6 && h > 1.8) || (i === 3 && h < 1)) continue;
      const shelf = rack.at((i - 4) * 0.36, h, 0.03);
      if (bowls && h < 1.8) {
        const n = 1 + (i * 3 + Math.round(h * 8)) % 4;
        for (let j = 0; j < n; j++)
          shelf.rod('plain', j % 3 ? enamel : 0x47739b, [0, j * 0.053, 0], [0, 0.087 + j * 0.053, 0], 0.064, 0.116, 8);
      } else {
        const colour = [0x96442c, 0xba8838, 0x38666b, 0x8e7040][(i + Math.round(h * 4)) % 4];
        shelf.rod('plain', colour, [0, 0, 0], [0, 0.264, 0], 0.117, 0.117, 8, 132, brass);
        shelf.box('plain', enamel, 0, 0.139, 0.114, 0.121, 0.095, 0.015, 102);
      }
    }
  }
}

function coffee(c, shop) {
  pantry(shop, false);
  const bench = counter(shop.at(-0.233, 0, 1.598, 0, 166), 1.93, 0x498278);
  // Individual phin filters rest on dark coffee glasses. Silver lids
  // have little ebony knobs, with a bright insulated flask alongside.
  for (let i = 0; i < 4; i++) {
    const cup = bench.at(0.103 + 0.192 * i, 0, 0.084);
    cup.rod('plain', 0xe8c799, [0, 0, 0], [0, 0.037, 0], 0.046, 0.049, 9);
    cup.rod('plain', 0x462513, [0, 0.037, 0], [0, 0.112, 0], 0.049, 0.056, 9);
    cup.rod('metal', steel, [0, 0.111, 0], [0, 0.127, 0], 0.083, 0.083, 9);
    cup.rod('metal', 0xbfc6bf, [0, 0.128, 0], [0, 0.207, 0], 0.064, 0.067, 9);
    cup.rod('plain', ink, [0, 0.208, 0], [0, 0.232, 0], 0.016, 0.018, 6);
  }
  bench.rod('plain', red, [-0.512, 0, -0.029], [-0.512, 0.419, -0.029], 0.103, 0.098, 10);
  bench.rod('metal', enamel, [-0.512, 0.408, -0.029], [-0.512, 0.486, -0.029], 0.103, 0.055, 9);
  bench.box('plain', red, -0.647, 0.247, -0.029, 0.085, 0.143, 0.04);
  jar(bench.at(-0.218, 0, 0.098), 0x9c6639, brass);
  resident(c, shop.at(-0.124, 0, 0.846, 0.27), 'stand', { shirt: 0x48738b });

  // One more table in the morning shade beside the stall.
  const ledge = shop.at(-4.295, 0, 2.636, 0, 191);
  ledge.box('stone', 0xb69c81, 0, -0.391, 0, 2.181, 0.782, 2.612);
  ledge.reserve(0, 0, 1.084, 1.3).cutHeight = ledge.map([0, -0.061, 0]).y;
  const seat = ledge.at(-0.52, 0, 0.263, 1.217);
  seat.model(models.stool, { seat: red });
  resident(c, seat, 'sit', { shirt: 0xe0c49c });
  const table = ledge.at(0.147, 0, 0.391);
  table.box('plain', 0x1e6793, 0, 0.53, 0, 0.673, 0.063, 0.555);
  for (const x of [-0.272, 0.272]) for (const z of [-0.21, 0.21])
    table.box('plain', 0x24587e, x, 0.259, z, 0.042, 0.518, 0.048);
  table.rod('plain', enamel, [-0.173, 0.562, 0.068], [-0.173, 0.683, 0.068], 0.049, 0.057, 8, 134, 0x603922);
  table.rod('metal', steel, [0.14, 0.562, -0.054], [0.14, 0.803, -0.054], 0.103, 0.086, 10);
}

function rice(shop) {
  const bay = shop.at(-4.276, 0.067, 2.721, 0, 175);
  bay.box('stone', 0xbba080, 0, -0.431, 0, 2.148, 0.862, 1.847);
  bay.reserve(0, 0, 1.09, 0.922).cutHeight = bay.map([0, -0.068, 0]).y;
  bay.at(0, 0, 0, 2.553).model(models.bike, { bike: 0xad251d });
  const bench = counter(shop.at(-1.85, 0, 3.553, 0, 165), 2.367, 0xae572e, 0.619);
  // Five colours of sticky rice, served in broad bamboo trays.
  for (const [i, colour] of [0x9f4d75, 0xe3a82b, 0xf6e6c0, 0x87a34d, 0xc84429].entries()) {
    const bowl = bench.at((i - 2) * 0.45, 0, i % 2 ? 0.037 : -0.049);
    bowl.rod('plain', bamboo, [0, 0, 0], [0, 0.134, 0], 0.148, 0.211, 10, 178);
    bowl.rod('plain', 0x7d4526, [0, 0.128, 0], [0, 0.146, 0], 0.218, 0.218, 10);
    bowl.rod('plain', colour, [0, 0.143, 0], [0, 0.222, 0], 0.196, 0.113, 10, 174);
    bowl.rod('plain', colour, [0, 0.22, 0], [0, 0.246, 0], 0.118, 0.048, 8);
  }
}

function soup(shop) {
  pantry(shop, true);
  const bench = counter(shop.at(-1.743, 0, 3.445, 0.064, 161), 2.117, 0x346578, 0.671);
  pot(bench.at(-0.536, 0, -0.025), 0.303, 0.436, 0xa2aba8, steel);
  for (const z of [-0.023, 0.163]) {
    const tray = bench.at(0.39, 0, z);
    tray.box('plain', 0xe2dbbe, 0, 0.031, 0, 0.747, 0.061, 0.173);
    for (let j = 0; j < 11; j++) {
      const x = (j - 5) * 0.057;
      tray.rod('plain', j % 2 ? 0x6a9944 : 0x43713c, [x, 0.057, 0], [x + 0.04, 0.159 + j % 3 * 0.023, 0.049], 0.042, 0.072, 5);
    }
  }
  bench.rod('plain', red, [0.895, 0, 0], [0.895, 0.189, 0], 0.061, 0.072, 8);
  for (let j = -3; j < 4; j++)
    bench.rod('plain', bamboo, [0.895 + j * 0.01, 0.162, 0], [0.895 + j * 0.02, 0.31 + (j % 2) * 0.03, j * 0.021], 0.009, 0.008, 5);
}

function honey(c, shop) {
  const bench = counter(shop.at(1.184, 0, 2.618, -0.077, 169), 1.911, 0xb47c28);
  bench.box('boards', 0xbb8651, 0, 0.111, -0.112, 1.832, 0.222, 0.208);
  for (let row = 0; row < 2; row++)
    for (let i = 0; i < 8; i++) {
      const bottle = bench.at((i - 3.5) * 0.221, row * 0.222, 0.132 - row * 0.239);
      jar(bottle, i % 3 ? 0xc97817 : 0x8e4613, row ? 0xbe2e20 : 0xe2ae33);
    }
  resident(c, shop.at(1.13, 0, 1.755, -0.373), 'stand', { shirt: 0x923f3f });
}

function mechanic(f) {
  const rack = f.at(0, 0, -1.751, 0, 134);
  rack.box('paintedWood', 0x47605d, 0, 1.351, 0, 3.291, 1.446, 0.141);
  for (let j = -5; j <= 5; j++) {
    const x = j * 0.264, top = 1.764, low = 1.174 + j % 3 * 0.088;
    rack.rod('metal', steel, [x, top, 0.11], [x, low, 0.112], 0.025, 0.021, 5);
    rack.rod('metal', steel, [x, top, 0.09], [x, top, 0.133], 0.059, 0.065, 6);
    rack.box('plain', j % 2 ? 0x2a4158 : red, x, low, 0.111, 0.078, 0.174, 0.049);
  }
  const compressor = f.at(2.657, 0, 2.196, Math.PI / 2, 145);
  compressor.rod('metal', 0xc84020, [-0.387, 0.303, 0], [0.387, 0.303, 0], 0.194, 0.194, 12);
  compressor.box('metal', 0x333333, 0.085, 0.619, 0, 0.416, 0.242, 0.289);
  for (const x of [-0.291, 0.291])
    compressor.rod('plain', 0x282729, [x, 0.109, -0.163], [x, 0.109, 0.163], 0.107, 0.107, 8);
  const hose = t => [-0.437 + 0.129 * Math.cos(t), 0.577 + 0.128 * Math.sin(t), t * 0.009];
  for (let j = 0; j < 24; j++) compressor.rod('plain', 0xd3882b, hose(j * 0.524), hose((j + 1) * 0.524), 0.014, 0.014, 5);
  compressor.rod('plain', 0xd3882b, hose(0), [0, 0.629, 0], 0.016, 0.016, 5);
}

function sideShade(shop, side, height) {
  const gable = shop.at(side * 3.164, 2.147, 2.77, -side * Math.PI / 2, 175);
  const n = Math.round(height / 0.046);
  for (let i = 0; i < n; i++)
    gable.box('plain', [0xbf9359, 0xd1a369, 0xb18451][i % 3], 0, -0.046 * i, 0, 2.026, 0.044, 0.038);
  gable.rod('boards', bamboo, [-1.044, -height, 0], [1.044, -height, 0], 0.073, 0.073, 8);
  for (const x of [-0.794, 0.794])
    gable.box('plain', 0x644226, x, -height / 2, 0, 0.039, height + 0.059, 0.065);
}

export function dressKiosk(c, f, shop, d) {
  plinth(f);
  if (d === 1236) coffee(c, shop);
  if (d === 1690) rice(shop);
  if (d === 2064) soup(shop);
  if (d === 4040) mechanic(shop);
  if (d === 4770) honey(c, shop);
  if (d !== 4040) sideShade(shop, d === 1236 || d === 2064 ? -1 : 1,
    d === 1690 ? 0.396 : d === 2064 ? 0.578 : 0.753);
}
