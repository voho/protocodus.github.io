/* Slider — what slides about: something long of each world, a round table
   that goes all four ways, the cart and the gate. Everything lies along the
   x axis, centred on the origin and standing on y = 0. */
import { createKit } from '../../shared/kit.js';
import { slabGeometry } from '../../shared/slab.js';

const plain = { shade: false }, ALONG = [0, 0, -Math.PI / 2];
const WIDE = 0.78;
const slab = (k, colour, y, length, width, height, radius = 0.16, x = 0, z = 0) => k.put(slabGeometry(length, width, height, radius, Math.min(0.04, height / 3)), colour, [x, y, z], 1, [0, 0, 0], plain);
/* A tube along the piece, `from` one end. */
const roll = (k, colour, y, radius, from, length, options = plain) => k.put('tube', colour, [from, y, 0], [radius, length, radius], ALONG, options);
const each = (count, step, place) => { for (let i = 0; i < count; i++) place((i - (count - 1) / 2) * step, i); };

const BARS = {
  jungle(k, length, colour, cells) { // a log in a painted sleeve
    const half = length / 2;
    roll(k, '#9a6234', 0.33, 0.33, -half, length);
    for (const s of [-1, 1]) {
      roll(k, '#7d4c26', 0.33, 0.345, s * (half - 0.05) - 0.05, 0.1);
      roll(k, '#f3d49a', 0.33, 0.27, s * half - 0.006, 0.012);
      roll(k, '#d9a866', 0.33, 0.15, s * half - 0.009, 0.018);
    }
    roll(k, colour, 0.33, 0.352, -half + 0.22, length - 0.44);
    each(cells, 1, (x, i) => {
      const z = i % 2 ? 0.1 : -0.08;
      for (let p = 0; p < 5; p++) k.put('ball', '#ffffff', [x + Math.cos(p * 1.257) * 0.09, 0.69, z + Math.sin(p * 1.257) * 0.09], [0.07, 0.03, 0.07], [0, 0, 0], plain);
      k.put('ball', '#ffcf3f', [x, 0.7, z], [0.055, 0.045, 0.055], [0, 0, 0], plain);
    });
  },
  ocean(k, length, colour, cells) { // a boat
    slab(k, '#ffffff', 0, length, WIDE, 0.3, 0.38);
    slab(k, colour, 0.06, length + 0.02, WIDE + 0.02, 0.14, 0.39);
    slab(k, colour, 0.27, length - 0.14, WIDE - 0.14, 0.07, 0.31);
    slab(k, '#ffffff', 0.33, 0.44, 0.42, 0.24, 0.1, -length / 2 + 0.52);
    slab(k, '#2f6fae', 0.55, 0.36, 0.34, 0.05, 0.08, -length / 2 + 0.52);
    for (let i = 1; i < cells; i++) {
      const x = -length / 2 + 0.5 + i * 0.82;
      k.put('ring', i % 2 ? '#ff4f5e' : '#ffffff', [x, 0.37, 0], [0.16, 0.26, 0.16], [0, 0, 0], plain);
    }
  },
  arctic(k, length, colour, cells) { // a sledge heaped with snow
    for (const z of [-0.27, 0.27]) slab(k, '#7a4d33', 0, length, 0.1, 0.12, 0.04, 0, z);
    slab(k, colour, 0.1, length, WIDE, 0.32, 0.16);
    each(cells, 1, (x, i) => {
      k.put('ball', '#ffffff', [x + 0.05, 0.41, i % 2 ? 0.05 : -0.04], [0.3, 0.13, 0.23], [0, 0, 0], plain);
      k.put('ball', '#ffffff', [x - 0.2, 0.41, i % 2 ? -0.1 : 0.12], [0.17, 0.09, 0.15], [0, 0, 0], plain);
      if (i) k.put('box', '#ffffff', [x - 0.5, 0.09, 0], [0.09, 0.345, WIDE + 0.02], [0, 0, 0], plain);
    });
  },
  industrial(k, length, colour, cells) { // a wagon with its load
    for (const s of [-1, 1]) for (const z of [-0.34, 0.34]) {
      k.put('tube', '#39404e', [s * (length / 2 - 0.3), 0.15, z - 0.04], [0.15, 0.08, 0.15], [Math.PI / 2, 0, 0], plain);
      k.put('tube', '#ffd23f', [s * (length / 2 - 0.3), 0.15, z - 0.05], [0.06, 0.1, 0.06], [Math.PI / 2, 0, 0], plain);
    }
    slab(k, colour, 0.12, length, WIDE - 0.06, 0.32, 0.12);
    slab(k, '#2f3644', 0.41, length - 0.3, WIDE - 0.36, 0.05, 0.08);
    each(cells, (length - 0.2) / cells, (x, i) => {
      if (i % 3 === 0) { k.put('box', '#e2a354', [x, 0.42, 0], [0.42, 0.24, 0.42], [0, 0.12, 0], plain); k.put('box', '#b87434', [x, 0.655, 0], [0.08, 0.02, 0.43], [0, 0.12, 0], plain); k.put('box', '#b87434', [x, 0.655, 0], [0.43, 0.02, 0.08], [0, 0.12, 0], plain); }
      else if (i % 3 === 1) for (const [dx, dz] of [[-0.12, -0.1], [0.13, -0.06], [0, 0.13]]) k.put('ball', '#ffcf3f', [x + dx, 0.5, dz], 0.13, [0, 0, 0], plain);
      else { k.put('tube', '#58b8d8', [x, 0.42, 0], [0.2, 0.26, 0.2], [0, 0, 0], plain); k.put('tube', '#ffffff', [x, 0.67, 0], [0.13, 0.02, 0.13], [0, 0, 0], plain); }
    });
  },
  volcano(k, length, colour, cells) { // a rock with a glowing seam
    slab(k, '#5e3b48', 0, length, WIDE, 0.38, 0.2);
    slab(k, '#7d4f5e', 0.32, length - 0.14, WIDE - 0.14, 0.12, 0.16);
    const steps = cells * 3, wide = (length - 0.3) / steps;
    each(steps, wide, (x, i) => k.put('box', colour, [x, 0.43, 0], [wide * 1.25, 0.022, 0.09], [0, i % 2 ? 0.7 : -0.7, 0], { shade: false, glow: 1.1 }));
    for (const s of [-1, 1]) k.put('ball', colour, [s * (length / 2 - 0.13), 0.42, 0], [0.09, 0.06, 0.09], [0, 0, 0], { shade: false, glow: 1.1 });
    for (const s of [-1, 1]) k.put('shard', '#8d5860', [s * (length / 2 - 0.25), 0.4, -s * 0.24], [0.1, 0.2, 0.1], [0, s, 0], plain);
  },
  moon(k, length, colour, cells) { // a piece of the station
    const half = length / 2;
    roll(k, '#f2f4ff', 0.32, 0.31, -half + 0.12, length - 0.24);
    k.put('box', colour, [0, 0.2, 0], [length - 0.4, 0.24, 0.655], [0, 0, 0], plain);
    for (const s of [-1, 1]) {
      k.put('ball', '#c5cbe8', [s * (half - 0.14), 0.32, 0], [0.14, 0.26, 0.26], [0, 0, 0], plain);
      roll(k, colour, 0.32, 0.335, s * (half - 0.28) - 0.13, 0.26);
    }
    each(cells, (length - 0.5) / cells, (x) => {
      k.put('ball', '#58d0ff', [x, 0.58, 0], [0.13, 0.09, 0.13], [0, 0, 0], { shade: false, glow: 0.35 });
      k.put('ring', colour, [x, 0.6, 0], [0.14, 0.16, 0.14], [0, 0, 0], plain);
    });
  },
  candy(k, length, colour, cells) { // chocolate, half out of its wrapper
    slab(k, '#6f3a20', 0, length, WIDE, 0.28, 0.1);
    each(cells * 2, (length - 0.1) / (cells * 2), (x) => {
      const wide = (length - 0.24) / (cells * 2);
      for (const z of [-0.18, 0.18]) { k.put('box', '#8a4e2a', [x, 0.26, z], [wide, 0.06, 0.31], [0, 0, 0], plain); k.put('box', '#a8663a', [x, 0.32, z], [wide - 0.09, 0.03, 0.22], [0, 0, 0], plain); }
    });
    const wrapped = length * 0.55, middle = -length / 2 + wrapped / 2;
    slab(k, '#eef1f8', -0.005, wrapped + 0.12, WIDE + 0.02, 0.4, 0.1, middle + 0.05);
    slab(k, colour, -0.01, wrapped, WIDE + 0.05, 0.43, 0.1, middle - 0.01);
    k.put('box', '#ffffff', [middle, 0.4, 0], [wrapped - 0.16, 0.03, 0.2], [0, 0, 0], plain);
    each(cells, wrapped / (cells + 0.4), (x, i) => k.put('ball', ['#ff5d8f', '#5fc8ff', '#ffc93f'][i % 3], [middle + x, 0.43, 0], [0.075, 0.04, 0.075], [0, 0, 0], plain));
  },
  spooky(k, length, colour, cells) { // a mummy fast asleep
    slab(k, colour, 0, length, WIDE - 0.02, 0.44, 0.36);
    each(cells * 4, (length - 0.3) / (cells * 4), (x, i) => k.put('box', '#fffaf0', [x, 0.425, 0], [0.075, 0.03, WIDE - 0.2], [0, i % 2 ? 0.32 : -0.22, 0], plain));
    k.put('box', '#ff5d7a', [-length / 2 + 0.78, 0, 0], [0.2, 0.47, WIDE + 0.02], [0, 0, 0], plain);
    k.put('box', '#ff5d7a', [-length / 2 + 0.98, 0.43, 0.14], [0.3, 0.05, 0.15], [0, -0.5, 0], plain);
    for (const z of [-0.14, 0.14]) {
      k.put('ball', '#ffffff', [-length / 2 + 0.38, 0.45, z], [0.115, 0.07, 0.115], [0, 0, 0], plain);
      k.put('ball', '#2a1f3d', [-length / 2 + 0.41, 0.5, z + 0.015], [0.06, 0.035, 0.06], [0, 0, 0], plain);
    }
  },
};

/* A bar of `cells` cells in `colour`, for `world`. */
export function barPiece(world, cells, colour) {
  const kit = createKit();
  BARS[world](kit, cells - 0.14, colour, cells);
  return kit.geometry();
}

/* One cell that slides all four ways: arrows on it say so. */
export function cratePiece(colour) {
  const kit = createKit();
  kit.put('tube', '#ffffff', [0, 0, 0], [0.41, 0.26, 0.41], [0, 0, 0], plain);
  kit.put('tube', colour, [0, 0.05, 0], [0.425, 0.16, 0.425], [0, 0, 0], plain);
  kit.put('tube', colour, [0, 0.25, 0], [0.35, 0.05, 0.35], [0, 0, 0], plain);
  for (let i = 0; i < 4; i++) {
    const angle = i * Math.PI / 2;
    kit.put('cone', '#ffffff', [Math.cos(angle) * 0.13, 0.31, Math.sin(angle) * 0.13], [0.03, 0.17, 0.13], [0, -angle, -Math.PI / 2], plain);
  }
  return kit.geometry();
}

/* The little car; whoever drives it is a mesh of its own. */
export function cartPiece() {
  const kit = createKit();
  for (const x of [-0.56, 0.56]) for (const z of [-0.36, 0.36]) {
    kit.put('tube', '#2f3644', [x, 0.17, z - 0.05], [0.18, 0.1, 0.18], [Math.PI / 2, 0, 0], plain);
    kit.put('tube', '#ffffff', [x, 0.17, z - 0.06], [0.09, 0.12, 0.09], [Math.PI / 2, 0, 0], plain);
  }
  slab(kit, '#ff3f55', 0.12, 1.84, 0.74, 0.28, 0.26);
  slab(kit, '#ffffff', 0.36, 1.66, 0.6, 0.05, 0.22);
  slab(kit, '#ff3f55', 0.37, 0.62, 0.56, 0.12, 0.2, 0.52);
  slab(kit, '#7a2436', 0.39, 0.78, 0.5, 0.05, 0.16, -0.24);
  kit.put('box', '#ffd23f', [0.52, 0.47, 0], [0.6, 0.03, 0.12], [0, 0, 0], plain);
  for (const z of [-0.2, 0.2]) kit.put('ball', '#fff6c0', [0.9, 0.29, z], [0.06, 0.09, 0.09], [0, 0, 0], { shade: false, glow: 0.8 });
  kit.put('tube', '#ffffff', [-0.78, 0.35, -0.2], [0.018, 0.62, 0.018], [0, 0, 0], plain);
  kit.put('box', '#ffd23f', [-0.93, 0.76, -0.2], [0.3, 0.19, 0.02], [0, 0, 0], { shade: false, sway: 0.05 });
  return kit.geometry();
}

/* Two striped posts with a ball on top, one on either side of the way out. */
export function gatePiece(colour) {
  const kit = createKit();
  for (const z of [-0.5, 0.5]) {
    for (let i = 0; i < 5; i++) kit.put('tube', i % 2 ? colour : '#ffffff', [0, i * 0.13, z], [0.075, 0.13, 0.075], [0, 0, 0], plain);
    kit.put('ball', colour, [0, 0.72, z], 0.13, [0, 0, 0], { shade: false, glow: 0.8 });
  }
  return kit.geometry();
}
