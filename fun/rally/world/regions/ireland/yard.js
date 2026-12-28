import { parkCar } from '../../architecture/neighbours.js';

// The draped gravel suppresses ground cover. Reserve its bends too, so
// random boulders, long sections of wall and tree trunks miss the drives.
export function openDrives(c, set) {
  for (const { a, b, radius } of c.drives) {
    const dx = b.x - a.x, dz = b.z - a.z, length = Math.hypot(dx, dz);
    const count = Math.ceil(length / 4);
    for (let i = 0; i < count; i++) {
      const t = (i + .5) / count;
      set.frame(a.x + t * dx, 0, a.z + t * dz, Math.atan2(dx, dz)).reserve(0, 0, radius, length / (2 * count));
    }
  }
}

// Outdoor furniture measured from the front wall, with the origin on the
// finished floor. A hillside landing needs a return wall under both ends.
export function landing(f, left, right, depth, entry, width = 1.48) {
  const x = (left + right) / 2, w = right - left;
  const bottom = Math.min(-.49, ...[left, x, right].flatMap(u => [f.ground(u, 0), f.ground(u, depth)])) - .23;
  f.box('rubble', 0xccc8bb, x, (bottom - .087) / 2, depth / 2, w - .045, -.087 - bottom, depth, 210);
  f.box('paving', 0xdcd9ce, x, -.055, depth / 2, w, .11, depth + .033, 210);
  f.reserve(x, depth / 2, w / 2 + .06, depth / 2 + .08).cutHeight = f.map([0, -.083, 0]).y;
  if (entry !== undefined) steps(f.at(entry, 0, depth), width);
}

// A graded pull-off, independent of the raw heights underneath the bank
// cut for a neighbouring house. Four tyres share the same finished surface.
export function parkingBay(c, f, options, approach) {
  if (!parkCar(c, f, { ...options, level: true })) return;
  const half = options.model === 'pickup' ? 2.95 : options.model === 'estate' ? 2.66 : 2.41;
  const base = Math.min(-.46, ...[-1.42, 1.42].flatMap(x => [-half, half].map(z => f.ground(x, z)))) - .26;
  c.architecture.material('gravelYard').map = c.texture('gravel_road');
  f.box('rubble', 0xc3b9ab, 0, (base - .085) / 2, 0, 2.811, -.085 - base, half * 2, 210);
  f.box('gravelYard', 0xddd4c6, 0, -.052, 0, 2.84, .104, half * 2 + .02, 210);
  f.reserve(0, 0, 1.44, half + .04).cutHeight = f.map([0, -.076, 0]).y;
  if (approach) {
    // Fork off the existing drive inside the gate.
    const turn = f.map([0, 0, half + .79]), end = f.map([0, 0, half - .23]);
    c.farmLanes.push([approach, turn, end]);
    c.drives.push({ a: approach, b: turn, radius: 1.41 }, { a: turn, b: end, radius: 1.41 });
  }
}

// Follow the falling ground. Stop at the first buried riser. On a slope
// use the lower corner to keep the outside stringer founded on rock.
export function steps(f, width, limit = 17) {
  const step = .29, rise = .177, x = width / 2 - .09;
  let count = 0;
  for (let i = 1; i <= limit; i++) {
    const z = i * step, y = -i * rise;
    const low = Math.min(f.ground(x, z), f.ground(0, z), f.ground(-x, z));
    if (low >= y - .021) break;
    const height = y - low + .23;
    f.box('stone', 0xd2d0c8, 0, y - height / 2, z - step / 2, width, height, step + .002, 210);
    f.box('plain', 0x908c7e, 0, y - .024, z + .01, width + .02, .049, .029, 125);
    count = i;
  }
  if (!count) return;
  f.reserve(0, count * step / 2, width / 2, count * step / 2);
  if (count < 4) return;
  for (const u of [-x, x]) {
    const spans = Math.ceil(count / 5);
    for (let j = 0; j <= spans; j++) {
      const t = j * (count - 1) / spans + 1;
      f.box('plain', 0x464338, u, .367 - t * rise, (t - .5) * step, .05, 1.081, .05, 210);
    }
    for (const h of [.48, .91])
      f.rod('plain', 0x47463f, [u, h - rise, step / 2], [u, h - count * rise, (count - .5) * step], .033, .033, 6, 210);
  }
}

// Seat centre. A sitting resident's feet extend another 62 cm towards +Z.
export function bench(f, tint = 0x94613c, width = 1.77) {
  const frame = 0x333632;
  for (const x of [-width * .37, width * .37]) {
    f.box('plain', frame, x, .198, .168, .072, .415, .072, 210);
    f.rod('plain', frame, [x, 0, -.155], [x, .86, -.289], .047, .044, 5, 210);
    f.box('plain', frame, x, .387, 0, .079, .062, .467, 210);
  }
  for (const z of [-.173, -.058, .058, .173]) f.box('plain', tint, 0, .431, z, width, .048, .104, 210);
  for (const y of [.64, .777]) f.box('plain', tint, 0, y, -.207 - (y - .64) * .17, width, .122, .036, 210);
}

// Geraniums and marigolds. Keep the colour in small clusters above the
// leaves, so they read as flower heads instead of a solid strip of paint.
export function flowers(f, tint, trough = false) {
  const clay = 0xa65737;
  if (trough) {
    f.box('plain', clay, 0, .096, 0, .94, .192, .279, 210);
    f.box('plain', 0xc4764f, 0, .168, 0, .984, .064, .304, 210);
  } else {
    f.rod('plain', clay, [0, 0, 0], [0, .395, 0], .143, .223, 10, 210);
    f.rod('plain', 0xc4764f, [0, .317, 0], [0, .399, 0], .236, .241, 10, 210, 0x362a1e);
  }
  const b = trough ? .195 : .39;
  for (let i = 0; i < (trough ? 9 : 6); i++) {
    const u = trough ? (i - 4) * .097 : Math.sin(i * 2.4) * .136;
    const v = Math.cos(i * 2.4) * (trough ? .071 : .127), y = b + .14 + .074 * Math.sin(i * 4.7);
    f.rod('plain', [0x365427, 0x527932, 0x719140][i % 3], [u, b - .03, v], [u * 1.13, y, v * 1.43], .119, .056, 5, 210);
    f.rod('plain', tint, [u * 1.13, y - .018, v * 1.43], [u * 1.15, y + .087, v * 1.52], .081, .053, 5, 210);
  }
}

export function churn(f) {
  const tin = 0xc4c9c4, edge = 0x939a96;
  for (const [low, high, a, b, colour] of [
    [0, .047, .212, .216, edge], [.046, .535, .205, .195, tin], [.533, .646, .196, .129, tin],
    [.646, .727, .128, .125, tin], [.714, .757, .144, .143, edge],
  ]) f.rod('metal', colour, [0, low, 0], [0, high, 0], a, b, 10, 125);
  for (const s of [-1, 1]) {
    f.box('metal', edge, s * .207, .502, 0, .109, .043, .057, 125);
    f.box('metal', edge, s * .254, .467, 0, .026, .111, .049, 125);
  }
  f.box('metal', edge, 0, .778, 0, .137, .061, .044, 125);
}

export function barrel(f) {
  const wood = 0x95623c, iron = 0x42413d;
  for (const [y, a, b] of [[0, .291, .349], [.47, .349, .291]])
    f.rod('plain', wood, [0, y, 0], [0, y + .47, 0], a, b, 14, 210);
  for (const y of [.064, .281, .649, .866]) {
    const r = .364 - Math.abs(y - .47) * .123;
    f.rod('plain', iron, [0, y, 0], [0, y + .049, 0], r, r, 14, 210);
  }
  f.rod('plain', 0xae7849, [0, .932, 0], [0, .952, 0], .257, .257, 14, 125);
}

// A removable slatted fruit or fish box. The next one stacks at 27 cm.
export function crate(f, colour = 0xb18152) {
  f.box('plain', 0x604733, 0, .05, 0, .603, .091, .386, 125);
  for (const s of [-1, 1]) {
    for (const y of [.072, .205]) {
      f.box('plain', colour, 0, y, s * .194, .657, .104, .03, 125);
      f.box('plain', colour, s * .315, y, 0, .03, .104, .36, 125);
    }
    for (const x of [-.28, .28]) f.box('plain', colour, x, .135, s * .151, .045, .27, .046, 125);
  }
}

// Three spade-made ridges following the contours, with blue-green
// outer leaves around paler heads. Sample both furrows below every plant.
export function kitchenGarden(f) {
  f.reserve(.16, 0, 2.657, 1.704);
  const tints = [0x537a3e, 0x41733f, 0x69884b, 0x588f56, 0x36552f, 0x527451];
  for (let row = -1; row <= 1; row++) {
    const z = .824 * row;
    let previous;
    for (let j = 0; j <= 9; j++) {
      const x = (j - 4.5) * .461;
      const toe = !j || j === 9;
      const section = [-.392, -.156, .156, .392].map(dz => [
        x, f.ground(x, z + dz) + (!toe && Math.abs(dz) < .3 ? .178 : -.09), z + dz,
      ]);
      if (previous) {
        for (let i = 0; i < 3; i++)
          f.quad('plain', i === 1 ? 0x6a4832 : 0x5c412d, previous[i + 1], section[i + 1], section[i], previous[i]);
      }
      previous = section;
      if (toe) continue;
      const seed = j * 2.39 + row * .69, y = (section[1][1] + section[2][1]) / 2;
      const plant = f.at(x + Math.sin(seed) * .05, y, z + Math.cos(seed) * .051, seed);
      const size = .224 + .034 * Math.sin(seed * 1.38);
      for (let i = 0; i < 7; i++) {
        const leaf = plant.at(0, 0, 0, i * 2.4), tint = tints[(j + i) % tints.length];
        const high = size * (.64 + .114 * i);
        const point = [0, high, size * (1.3 - i * .12)];
        leaf.quad('plain', tint, [0, -.024, 0], [-.118, high * .67, .148], point, [.113, high * .58, .132], 1, 1, 210);
      }
      plant.rod('plain', row === 1 ? 0x97a359 : 0x92ac61, [0, .088, 0], [0, size, 0], .157, .092, 6, 125);
    }
  }

  const spade = f.at(2.135, f.ground(2.135, -.657), -.657, .613);
  spade.box('plain', 0x646862, 0, .062, 0, .212, .293, .027, 125);
  spade.rod('plain', 0x946435, [0, .12, 0], [.166, 1.013, 0], .028, .023, 6);
  for (const x of [.093, .268])
    spade.rod('plain', 0x4c4940, [.166, 1.013, 0], [x, 1.183, 0], .018, .018, 4, 125);
  spade.box('plain', 0x946435, .181, 1.188, 0, .227, .045, .036, 125);
}

// A washing line on two timber posts. Pegs follow the hanging cable,
// and a little wind billows out the loose bottom edges of the towels.
export function washing(f, colours) {
  const dy = (x) => 1.9 + .034 * x * x;
  const line = (x) => [x, dy(x), 0];
  const w = .807, end = (colours.length + .55) * w / 2;
  for (const x of [-end, end]) {
    const base = Math.min(f.ground(x, 0), 0) - .36;
    f.rod('plain', 0x796149, [x, base, 0], [x, dy(x) + .13, 0], .047, .044, 6, 210);
  }
  for (let i = 0; i < 10; i++) f.rod('plain', 0x665c4a, line(end * (i / 5 - 1)), line(end * ((i + 1) / 5 - 1)), .009, .009, 4, 125);
  for (const [i, colour] of colours.entries()) {
    const x = (i - (colours.length - 1) / 2) * w, fall = .75 + .23 * Math.cos(i * 1.58);
    const at = (j, t) => {
      const u = x + (j - 2) * .167;
      return [u + t * .158, dy(u) - fall * t, t * (.22 + .066 * Math.cos(j * 3 + i))];
    };
    for (let j = 0; j < 4; j++) {
      const band = (a, b, tint) => f.quad('plain', tint, at(j, b), at(j + 1, b), at(j + 1, a), at(j, a), 1, 1, 210);
      if (i % 2) {
        band(0, .865, colour);
        band(.865, .91, 0xfff1dc);
        band(.91, 1, colour);
      } else band(0, 1, colour);
    }
    for (const u of [x - .294, x + .294]) f.box('plain', 0xd9b276, u, dy(u), 0, .027, .112, .046, 125);
  }
  f.reserve(0, 0, end + .06, .37);
}
