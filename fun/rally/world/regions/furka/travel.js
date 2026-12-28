// Porters' equipment at Gletsch and day packs on the pass. Offsets are
// measured to the floor, so cases can go on a platform, trolley or bench.
const leather = 0x7d492c, hide = 0x57351f, metal = 0x454947, brass = 0xc49953;

export function suitcase(f, colour = leather) {
  f.box('plain', colour, 0, .216, 0, .612, .432, .25, 210);
  for (const x of [-.202, .202]) {
    f.box('plain', hide, x, .217, 0, .05, .441, .267, 125);
    f.box('plain', brass, x, .317, .137, .061, .041, .019, 125);
  }
  for (const x of [-.278, .278])
    for (const y of [.035, .392]) f.box('plain', hide, x, y, .115, .079, .091, .037, 125);
  for (const x of [-.076, .076]) f.box('plain', brass, x, .459, 0, .021, .055, .029, 125);
  f.box('plain', hide, 0, .489, 0, .178, .028, .042, 125);
  f.box('plain', 0xe7d9aa, .119, .296, .129, .064, .093, .015, 125);
}

export function portersCart(f) {
  const green = 0x3f5846;
  for (const s of [-1, 1]) {
    const z = s * .36;
    for (const x of [-.631, .631]) {
      f.rod('plain', 0x242420, [x, .172, z - .054], [x, .172, z + .054], .172, .172, 12, 210);
      f.rod('plain', green, [x, .172, z - .059], [x, .172, z + .059], .128, .128, 12, 125);
      f.box('plain', metal, x, .284, z, .068, .236, .062, 210);
    }
    f.rod('plain', green, [-.88, .31, z], [-1.081, 1.18, z], .028, .028, 6, 210);
    f.box('plain', green, 0, .378, z, 1.873, .082, .091, 210);
  }
  f.rod('plain', green, [-1.081, 1.18, -.378], [-1.081, 1.18, .378], .037, .037, 6, 210);
  f.box('plain', 0x936745, 0, .425, 0, 1.872, .092, .877, 210);
  suitcase(f.at(-.463, .472, .121, .118), 0x8c4c2b);
  suitcase(f.at(-.467, .472, -.208, .135), 0x5d422c);
  f.box('plain', 0x3c5451, .348, .744, 0, .789, .535, .672, 210);
  for (const x of [.083, .614]) f.box('plain', leather, x, .744, 0, .067, .545, .687, 125);
  suitcase(f.at(.317, 1.015, 0, -.143), 0xaf763e);
}

export function pack(f, tint, poles = true) {
  const webbing = 0x3d423e;
  f.rod('plain', tint, [0, .021, 0], [0, .587, 0], .19, .221, 8, 210);
  f.rod('plain', webbing, [0, .493, 0], [0, .554, 0], .237, .236, 8, 125);
  f.rod('plain', tint, [0, .545, 0], [0, .655, 0], .236, .169, 8, 210);
  for (const x of [-.161, .161]) {
    f.box('plain', webbing, x, .31, .116, .044, .473, .061, 125);
    f.box('plain', tint, x, .221, .136, .137, .233, .133, 125);
    f.box('plain', webbing, x, .325, .139, .144, .058, .143, 125);
  }
  // The rolled sleeping mat and its two retaining straps.
  f.rod('plain', 0x788786, [-.306, .712, 0], [.306, .712, 0], .11, .11, 10, 125);
  for (const x of [-.137, .137]) f.rod('plain', webbing, [x, .712, 0], [x + .035, .712, 0], .115, .115, 10, 125);
  if (!poles) return;
  for (const s of [-1, 1]) {
    const x = .432 + s * .039;
    f.rod('plain', 0xc4c6c1, [x, 0, .097], [.036 + s * .093, 1.126, .141], .016, .014, 5, 125);
    f.rod('plain', 0x423e39, [.036 + s * .093, 1.126, .141], [-.017 + s * .104, 1.281, .141], .029, .028, 6, 125);
    f.rod('plain', 0x323532, [x - .021, .068, .102], [x - .027, .08, .104], .046, .046, 7, 125);
  }
}

// A long lens on a tripod at the glacier lookout.
export function camera(f) {
  for (let i = 0; i < 3; i++) {
    const leg = f.at(0, 0, 0, i * Math.PI * 2 / 3);
    leg.rod('plain', 0xb7bbb4, [0, 0, .458], [0, 1.301, 0], .019, .026, 6, 125);
    leg.rod('plain', metal, [0, .728, .2], [0, 1.301, 0], .031, .031, 6, 125);
  }
  f.box('plain', 0x302d28, 0, 1.391, -.062, .233, .161, .133, 125);
  f.rod('plain', 0x333333, [0, 1.389, 0], [0, 1.415, .405], .062, .084, 10, 125);
  f.rod('plain', 0xb4b6b0, [0, 1.403, .24], [0, 1.412, .351], .084, .085, 10, 125);
  f.rod('plain', 0x1e2b37, [0, 1.415, .402], [0, 1.418, .429], .077, .081, 10, 125);
}
