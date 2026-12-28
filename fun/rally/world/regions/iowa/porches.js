import { parkCar, resident, shopSign } from '../../architecture/neighbours.js';
import { farmDrive } from '../../architecture/driveways.js';
import { bicycle } from '../../architecture/bicycle.js';
import { models } from './models.js';

// Each porch belongs to a different household. Coordinates are local to
// the house, with the steps at (0, 6.7) and the side drive on the left.
const homes = {
  44:   { address: '312', enamel: 0xf1efe4, cushion: 0x455975, car: ['pickup', 0x295169, -10.3, 14.6, -0.59] },
  1856: { address: '1671', enamel: 0x8f4e3b, cushion: 0xefe3bc, car: ['pickup', 0xa94435, -9.5, 12.95, -1.32] },
  2350: { address: '1765', enamel: 0x395967, cushion: 0xc1533d, car: ['estate', 0x90725c, -13.2, 13.3, -1.32] },
  3350: { address: '912', enamel: 0x556759, cushion: 0xedeadf, car: ['pickup', 0xd7d3c3, -18.4, 17.1, -1.11] },
  4140: { address: '2040', enamel: 0xb9c7c7, cushion: 0x536874, car: ['estate', 0x384551, -11.9, 14.1, -1.4] },
};

export function* farmLife(c, set) {
  for (const { name, distance, side, f: house } of set.houses) {
    const f = house.at(0, 0, 0, 0, 210);
    if (name === 'farmhouse') {
      const home = homes[distance];
      if (!home) continue;
      porch(c, f, home, distance);
      const drive = sideDrive(c, f);
      if (drive) frontWalk(c, f, drive);
      c.drives.push({ a: f.map([-5.8, 0, 9.3]), b: f.map([5.6, 0, 8.67]), radius: 3.65 });
      const [model, colour, u, v, angle] = home.car;
      const car = f.at(u, f.ground(u, v), v, angle);
      if (parkCar(c, car, { model, colour }) && drive) gravelSpur(c, f, drive, car, distance);
      if (distance === 44) {
        bunting(f, -4.25, 2.18);
        bunting(f, 2.5, 2.48);
        bunting(f, 5.35, 2.56);
        resident(c, f.at(-5.3, f.ground(-5.3, 12.1), 12.1, 0.55));
        resident(c, f.at(-4.22, f.ground(-4.22, 12.4), 12.4, -0.72));
        f.at(9.7, f.ground(9.7, 5.9), 5.9, 0.84).model(models.barrow, { body: 0x879779 });
      } else if (distance === 1856) {
        clothesline(c, f, 8.5, 5.1, 15, 3.4, [0x6a8292, 0xe6e1d5, 0xd0a76e, 0xfaf3dc]);
        garden(f, 4.12, 9.3);
        resident(c, f.at(-7, f.ground(-7, 11.38), 11.38, 0.53), 'stand', { shirt: 0xf1dfba });
      } else if (distance === 2350) {
        cornStand(c, set, f);
      } else if (distance === 3350) {
        garden(f, 7.4, 8.4);
        resident(c, f.at(-4.59, f.ground(-4.59, 12.42), 12.42, 0.11), 'stand', { shirt: 0x4c6a73 });
        clothesline(c, f, -9, 5.2, -15.6, 3.8, [0xeee7db, 0xb3bcaf, 0xb76954, 0x7990b5]);
        f.at(-5.4, f.ground(-5.4, 12.2), 12.2, 0.78).model(models.barrow, { body: 0xb43d29 });
      } else {
        bunting(f, -2.055, 1.62);
        bunting(f, 2.5, 2.44);
        garden(f, -8.7, 5.5);
        resident(c, f.at(6.52, f.ground(6.52, 10.84), 10.84, -0.75));
      }
    } else if (name === 'shed' || name === 'barn') {
      equipment(c, f, name, distance);
      const bay = name === 'shed' ? 5.5 : 9.46;
      c.drives.push({ a: f.map([-4.9, 0, bay + 1.06]), b: f.map([5.5, 0, bay]), radius: 2.45 });
      if (name === 'shed') {
        // At the last paddock the entrance turns in before the fence.
        const mouth = ({ 34: 45, 1774: 1759, 3452: 3434, 4520: 4516 })[distance];
        const door = f.map([-3.3, 0, 5.13]), lip = c.route.sample(mouth).width * 0.5;
        const gate = c.at(mouth + side, side * (lip + (distance === 3452 ? 11 : 6)));
        farmDrive(c, mouth + 4, side, [door.x, door.z], gate);
      }
    } else if (name === 'church') {
      chapelYard(c, f);
    } else continue;
    yield;
  }
}

function porch(c, f, home, distance) {
  // Door lintel, enamel number plate, lantern and a coir mat.
  const floor = 0.425;
  f.box('paintedWood', 0xf6edd8, 0, 2.63, 3.711, 1.38, 0.135, 0.17);
  f.box('plain', 0x25332f, 0, 2.743, 3.805, 0.68, 0.227, 0.03);
  shopSign(c, f.at(0, 2.743, 3.826), home.address, 0.659, 0.203, { back: 0x293f3c, ink: 0xf8efd8, style: 'sans' });
  f.box('plain', 0x795940, 0, floor, 4.066, 0.92, 0.024, 0.593);
  f.box('metal', 0x31332d, 0.901, 2.28, 3.718, 0.11, 0.23, 0.188);
  f.rod('metal', 0xe0d4ab, [0.901, 2.21, 3.86], [0.901, 2.41, 3.86], 0.105, 0.119, 8);
  f.rod('metal', 0x252928, [0.901, 2.41, 3.86], [0.901, 2.51, 3.86], 0.179, 0.045, 8);
  const seat = (x, angle, occupied) => {
    const here = f.at(x, floor, 4.67, angle);
    here.model(models.rocker, home);
    if (occupied) resident(c, here, 'sit');
  };
  if (distance === 44 || distance === 2350 || distance === 4140) {
    const x = distance === 4140 ? -3.72 : 2.46;
    f.at(x, floor, 4.64).model(models.porchSwing, home);
    resident(c, f.at(x - 0.39, floor, 4.64, 0.11), 'sit');
    if (distance === 44) resident(c, f.at(x + 0.38, floor, 4.64, -0.12), 'sit');
    seat(distance === 4140 ? 2 : -1.97, 0.14, distance === 4140);
  } else {
    seat(-4.43, 0.31, distance === 1856);
    seat(-2.31, -0.26, distance === 3350);
    drinks(f.at(-3.42, floor, 4.99));
    resident(c, f.at(3.12, floor, 5.29, -0.57));
  }
  if (distance === 44 || distance === 2350 || distance === 3350) {
    const u = distance === 2350 ? 2.8 : distance === 44 ? -2.8 : 0;
    resident(c, f.at(u, 4.1, 3.675), 'window', { width: 0.77, height: 1.38 });
  }
  if (distance === 1856 || distance === 4140) {
    const side = distance === 1856 ? 1 : -1;
    resident(c, f.at(side * 5.075, 4.1, 1.6, side * Math.PI / 2), 'window', { width: 0.77, height: 1.38 });
  }
  if (distance === 1856 || distance === 2350)
    bicycle(f.at(5.26, floor, 4.02), { paint: distance === 1856 ? 0x568b87 : 0xb54228, basket: true });
  else if (distance === 4140) drinks(f.at(4.62, floor, 4.57));
  else seat(5.51, -0.43, false);
}

function drinks(f) {
  f.rod('boards', 0xb59468, [0, 0, 0], [0, 0.52, 0], 0.11, 0.06, 8);
  f.rod('boards', 0xb79464, [0, 0.51, 0], [0, 0.56, 0], 0.32, 0.32, 12);
  for (const i of [-1, 1]) {
    const p = f.at(i * 0.14, 0.56, 0, 0, 105);
    p.rod('plain', 0xdae2db, [0, 0, 0], [0, 0.134, 0], 0.058, 0.063, 8, 105, 0x513121);
    p.rod('plain', 0xd2d8d0, [0.057, 0.04, 0], [0.081, 0.1, 0], 0.01, 0.018, 4);
  }
}

// Pleated stars-and-stripes fans tied to the front of the porch balustrade.
function bunting(f, x, width) {
  const rim = (i, radius) => [
    x + Math.cos(i * Math.PI / 20) * width * radius * 0.5,
    1.28 - Math.sin(i * Math.PI / 20) * radius * 0.79,
    5.96 + (i % 2 ? 0.082 : 0.016) * radius,
  ];
  for (let i = 0; i < 20; i++) {
    for (const [a, b, colour] of [[0.08, 0.47, 0x1e355c], [0.47, 0.66, 0xb32e36], [0.66, 0.83, 0xfff1de], [0.83, 1, 0xc52c39]])
      f.quad('plain', colour, rim(i, a), rim(i + 1, a), rim(i + 1, b), rim(i, b));
    if (i % 3 === 1) {
      const [u, h] = rim(i, 0.31);
      f.box('plain', 0xf5ebd6, u, h, 5.997, 0.049, 0.058, 0.01, 105);
    }
  }
}

// Map a point in the side drive back to the house so each path can turn
// into the gravel at a right angle to the steps, clear of the parked car.
function sideDrive(c, f) {
  const door = f.map([0, 0, 0]);
  const local = p => {
    const dx = p.x - door.x, dz = p.z - door.z;
    return [dx * f.cos - dz * f.sin, dx * f.sin + dz * f.cos];
  };
  let best = 42, drive;
  for (const [, gate, end] of c.farmLanes) {
    const [u0, v0] = local(gate), [u1, v1] = local(end);
    if (v0 < 9.1 || v1 > 9.1) continue;
    const at = v => u0 + (u1 - u0) * (v0 - v) / (v0 - v1);
    const x = at(9.1);
    if (x > -7 || -x >= best) continue;
    best = -x;
    drive = at;
  }
  return drive;
}

function gravelSpur(c, f, drive, car, distance) {
  // The left-hand farm has a tractor in front of the bins. Swing around it.
  const v = ({ 44: 17.9, 1856: 14.4, 2350: 14.2, 3350: 20.7, 4140: 16.8 })[distance];
  const a = f.map([drive(v), 0, v]), b = distance === 4140 ? f.map([-18.3, 0, 16.6]) : car.map([0, 0, 2.98]);
  const end = car.map([0, 0, -2.35]);
  c.drives.push({ a, b, radius: 1.61 }, { a: b, b: end, radius: 1.53 },
    { a: car.map([0, 0, 2.12]), b: end, radius: 2.26 });
  c.farmLanes.push([a, b, end]);
}

// Swept concrete walk with a radiused bend and short expansion joints.
function frontWalk(c, f, drive) {
  const stop = drive(9.1) + 1.33;
  const bottom = ([u, y, v]) => [u, y - 0.235, v];
  let prev, count = 0;
  function row(u, v, angle) {
    const center = f.map([u, 0, v]);
    const edge = [-1, 1].map(side => {
      const x = u + side * Math.cos(angle) * 0.61, z = v + side * Math.sin(angle) * 0.61;
      const y = f.ground(x, z);
      return [x, z < 6.7 ? Math.max(-0.02, y + 0.08) : y + 0.098, z];
    });
    if (prev) {
      const [l, r] = prev.edge, [p, q] = edge;
      f.quad('stone', count % 3 ? 0xcfc7b8 : 0xbfb8ab, l, p, q, r, 0.53, 0.61);
      f.quad('stone', 0x969184, l, bottom(l), bottom(p), p, 0.53, 0.13);
      f.quad('stone', 0x938f86, q, bottom(q), bottom(r), r, 0.53, 0.13);
      c.drives.push({ a: prev.center, b: center, radius: 0.83 });
    }
    prev = { edge, center };
    count++;
  }
  row(0, 6.58, 0);
  row(0, 7.24, 0);
  for (let i = 0; i <= 5; i++) {
    const a = i * Math.PI / 10;
    row(1.34 * (Math.cos(a) - 1), 7.76 + 1.34 * Math.sin(a), a);
  }
  const steps = Math.ceil((-stop - 1.34) / 0.95);
  for (let i = 1; i <= steps; i++) row(-1.34 + (stop + 1.34) * i / steps, 9.1, Math.PI / 2);
}

function cornStand(c, set, house) {
  // A hand-painted ear of corn at the end of the white board fence.
  const board = house.at(6.36, house.ground(6.36, 17.26), 17.26, 1.22, 185);
  for (const x of [-0.46, 0.46]) board.box('boards', 0x805939, x, 0.55, 0, 0.075, 2.1, 0.073);
  board.box('boards', 0x3f5844, 0, 1.027, 0.055, 1.31, 1.046, 0.077);
  shopSign(c, board.at(0, 1.272, 0.101), 'CORN', 1.24, 0.499, { back: 0x3f5844, ink: 0xffecb2, style: 'sans', rule: false });
  let depth = 0.101;
  const mark = (colour, ...points) => {
    depth += 0.003;
    board.surface('plain', colour, points.map(([x, y]) => [x, y, depth]), points);
  };
  mark(0xe9aa31, [-0.32, 0.61], [0.33, 0.768], [0.28, 0.935], [-0.36, 0.86]);
  mark(0xffd768, [0.33, 0.768], [0.49, 0.878], [0.28, 0.935]);
  mark(0x9ca84b, [-0.51, 0.62], [-0.35, 0.871], [0.082, 0.953]);
  mark(0x94b15d, [-0.51, 0.62], [0.01, 0.579], [0.23, 0.70]);
  for (let i = 0; i < 6; i++)
    board.box('plain', 0xffdf6d, -0.212 + 0.087 * i, 0.788 + 0.017 * i, 0.118, 0.047, 0.061, 0.006, 98);
  c.drives.push({ a: board.map([-0.5, 0, 0]), b: board.map([0.5, 0, 0]), radius: 0.73 });

  const u = -4.48, v = 14.12;
  const f = house.at(u, house.ground(u, v), v, 0.59, 210);
  f.model(models.cornStand);
  f.reserve(0, 0, 1.87, 1.3);
  set.solid(f, 0, -0.03, 1.65, 0.96);
  f.box('boards', 0x924629, 0, 2.193, 1.102, 3.18, 0.547, 0.088);
  shopSign(c, f.at(0, 2.193, 1.152), 'SWEET CORN', 3.12, 0.496,
    { back: 0x31553c, ink: 0xffdf74, style: 'sans' });
  f.box('boards', 0xe1bb7e, 0.18, 0.397, 0.887, 1.66, 0.436, 0.075);
  shopSign(c, f.at(0.18, 0.397, 0.939), 'Farm Fresh', 1.56, 0.36, { back: 0xffefc6, ink: 0x85341e, style: 'italic', rule: false });
  // A second board spans the end of the canopy, legible in reverse.
  const side = f.at(-1.621, 1.962, 0.01, -Math.PI / 2);
  side.box('boards', 0x8e532e, 0, 0, 0, 1.81, 0.377, 0.09);
  shopSign(c, side.at(0, 0, 0.054), 'SWEET CORN', 1.79, 0.357, { back: 0x31553c, ink: 0xffdf74, style: 'sans' });
  resident(c, f.at(-0.41, f.ground(-0.41, -0.44), -0.44, 0.23), 'stand', { shirt: 0xd5a754 });
  resident(c, f.at(1.02, f.ground(1.02, 1.54), 1.54, -2.6));
  resident(c, f.at(2.49, f.ground(2.49, 1.25), 1.25, -0.039));
  c.drives.push({ a: f.map([-1.85, 0, 1.62]), b: f.map([2.68, 0, 1.44]), radius: 1.37 });
}

function clothesline(c, house, x0, z0, x1, z1, fabrics) {
  const length = Math.hypot(x1 - x0, z1 - z0), yaw = Math.atan2(z0 - z1, x1 - x0);
  const f = house.at(x0, 0, z0, yaw, 210);
  const low = f.ground(0, 0), high = f.ground(length, 0);
  for (const [x, y] of [[0, low], [length, high]]) {
    f.rod('metal', 0x9ca6a2, [x, y - 0.23, 0], [x, y + 2.39, 0], 0.052, 0.043, 6);
    f.rod('metal', 0x99a6a4, [x, y + 2.31, -0.48], [x, y + 2.31, 0.48], 0.029, 0.028, 6);
  }
  const y = x => 2.31 + low + (high - low) * x / length - Math.sin(x / length * Math.PI) * 0.26;
  for (const side of [-0.38, 0.38]) {
    for (let i = 0; i < 10; i++) {
      const a = length * i / 10, b = length * (i + 1) / 10;
      f.rod('plain', 0x8b7b62, [a, y(a), side], [b, y(b), side], 0.012, 0.012, 4);
    }
  }
  for (const [i, [start, width, drop]] of [[0.33, 1.62, 1.45], [2.26, 0.77, 0.91], [3.31, 0.79, 0.86], [4.57, 1.41, 1.31]].entries()) {
    const p = (t, h) => {
      const x = start + t * width;
      return [x + 0.12 * h, y(x) - h * drop, 0.38 + h * (0.25 + 0.09 * Math.sin(t * 15 + i))];
    };
    for (let j = 0; j < 8; j++) {
      for (const [a, b, colour] of [[0, 0.88, fabrics[i]], [0.88, 0.936, fabrics[(i + 1) % 4]], [0.936, 1, fabrics[i]]])
        f.quad('plain', colour, p(j / 8, a), p(j / 8, b), p((j + 1) / 8, b), p((j + 1) / 8, a));
    }
    for (const x of [start + 0.062, start + width - 0.062]) f.box('boards', 0xa97741, x, y(x), 0.402, 0.04, 0.126, 0.042);
  }
  c.drives.push({ a: f.map([0, 0, 0]), b: f.map([length, 0, 0]), radius: 0.51 });
}

function garden(f, u, v) {
  const g = f.at(u, f.ground(u, v), v, -0.17, 210);
  // Raised beds of flowers interspersed with bare bamboo trellises.
  for (const s of [-1, 1]) {
    const b = g.at(s * 1.21, g.ground(s * 1.21, 0), 0);
    b.box('boards', 0x996949, 0, -0.17, 0, 1.92, 0.94, 1.02);
    b.box('plain', 0x513623, 0, 0.287, 0, 1.8, 0.05, 0.93);
    for (const i of [-1, 0, 1]) b.at(i * 0.594, 0.31, 0, i * 0.91).model(models.hydrangea, {}, 0.48 + 0.24 * (i + 1) / 2);
    b.reserve(0, 0, 1.04, 0.63);
    if (s > 0) continue;
    for (const i of [-1, 1]) {
      const up = [0, 1.66, 0];
      b.rod('boards', 0xd3ac68, [i * 0.68, 0.25, 0.2], up, 0.023, 0.017, 4);
      b.rod('boards', 0xc8a461, [i * 0.49, 0.25, -0.27], up, 0.021, 0.017, 4);
    }
  }
}

function equipment(c, f, name, d) {
  // Keep the full sliding door clear, even when it opens toward the rack.
  const shed = name === 'shed', side = !shed && (d === 2416 || d === 4070) ? -1 : 1;
  const x = side * (shed ? 5.61 : 3.92), v = shed ? 5.88 : 9.93;
  const p = f.at(x, f.ground(x, v), v, 0, 210);
  if (shed || d === 1908) {
    for (let i = 0; i < 3; i++) {
      const tier = p.at(0, i * 0.17, 0, -0.04 + i * 0.05);
      for (const u of [-0.61, 0, 0.61]) tier.box('boards', 0x9b724e, u, 0.036, 0, 0.086, 0.15, 1);
      for (let j = 0; j < 5; j++) tier.box('boards', i % 2 ? 0xb7885a : 0xcca16b, 0, 0.124, j * 0.208 - 0.415, 1.37, 0.043, 0.17);
    }
    for (let i = 0; i < (d === 1774 ? 1 : 3); i++) {
      const crate = p.at(-0.32 + (i % 2) * 0.65, i > 1 ? 0.94 : 0.492, 0, i === 2 ? 0.15 : 0);
      crate.box('boards', 0x8e603b, 0, 0.23, 0, 0.62, 0.452, 0.72);
      for (const u of [-0.246, 0.246]) crate.box('boards', 0xb0804a, u, 0.23, 0.372, 0.065, 0.447, 0.034);
    }
  } else {
    const tin = [86, 4070].includes(d) ? 0x779799 : 0x9a5643;
    for (const i of [-1, 1]) {
      const keg = p.at(i * 0.38, p.ground(i * 0.38, 0), 0, 0, 210);
      keg.rod('metal', tin, [0, -0.139, 0], [0, 0.87, 0], 0.32, 0.32, 12);
      for (const h of [0.1, 0.36, 0.62, 0.867]) keg.rod('metal', 0x594f45, [0, h, 0], [0, h + 0.032, 0], 0.334, 0.334, 12);
    }
    if (d === 86 || d === 2416)
      f.at(-x, f.ground(-x, v + 0.3), v + 0.3, 0.23).model(models.barrow, { body: 0xb44627 });
  }
  p.reserve(0, 0, 0.88, 0.66);
  if (d === 1774 || d === 2416 || d === 4520)
    resident(c, f.at(2.61, f.ground(2.61, v), v, 0.26));
}

function chapelYard(c, f) {
  const x = -6.7, z = 5.9;
  const board = f.at(x, f.ground(x, z), z, 0.33, 210);
  for (const u of [-0.78, 0.78]) board.box('paintedWood', 0xe1dbce, u, 0.81, 0, 0.1, 2.31, 0.11);
  board.box('paintedWood', 0xe0dbc9, 0, 1.34, 0, 1.63, 0.91, 0.12);
  board.box('slate', 0x57534c, 0, 1.85, 0, 1.97, 0.15, 0.46);
  shopSign(c, board.at(0, 1.48, 0.072), 'SUNDAY SERVICE', 1.46, 0.38, { back: 0x343a37, style: 'sans' });
  shopSign(c, board.at(0, 1.122, 0.072), '10 AM', 1.46, 0.34, { back: 0x343a37, style: 'sans' });
  resident(c, f.at(2.11, f.ground(2.11, 8.84), 8.84, 0.72));
  resident(c, f.at(3.26, f.ground(3.26, 8.81), 8.81, -0.79), 'stand', { shirt: 0x628ca0 });
}
