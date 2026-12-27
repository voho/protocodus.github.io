// A roadster resting against the wall, front wheel turned in a little.
// Origin between the two patches of tyre. Faces +X along the façade.
// Leave 0.38 m from the wall for the handlebar and the lean of the frame.
export function bicycle(f, { paint = 0x287067, reverse = false, basket = false, bags = false } = {}) {
  const flip = reverse ? -1 : 1, tyre = 0x282625, steel = 0xbfc6bf, leather = 0x693c28;
  const point = ([x, y, z = 0]) => [x * flip, y, z - y * 0.089];
  const tube = (a, b, r, colour = steel) => f.rod('metal', colour, point(a), point(b), r, r, 4, 125);
  const strip = (colour, a, b, c, d) => f.quad('canvas', colour, point(a), point(b), point(c), point(d), 1, 1, 125);
  const box = (colour, p, w, h, depth) => f.box('canvas', colour, ...point(p), w, h, depth, 125);

  for (const axle of [-0.53, 0.53]) {
    const rim = (i, radius, offset) => {
      const t = i * Math.PI / 10, x = radius * Math.cos(t);
      return [axle + x, 0.35 + radius * Math.sin(t), offset + (axle > 0 ? 0.21 * x : 0)];
    };
    for (let i = 0; i < 20; i++) {
      const band = (colour, inner, z, outer, w) => strip(colour,
        rim(i, inner, z), rim(i, outer, w), rim(i + 1, outer, w), rim(i + 1, inner, z));
      band(tyre, 0.312, -0.02, 0.35, -0.011);
      band(tyre, 0.35, -0.011, 0.35, 0.021);
      band(tyre, 0.35, 0.021, 0.313, 0.019);
      band(steel, 0.313, 0.019, 0.298, 0.012);
      if (i % 2 === 0)
        strip(steel, rim(i, 0.3, 0), rim(i + 0.06, 0.3, 0), [axle, 0.35, -0.035], [axle, 0.35, 0.035]);
    }
    tube([axle, 0.35, -0.072], [axle, 0.35, 0.072], 0.029);
  }

  const crank = [-0.083, 0.282], seat = [-0.214, 0.81], stem = [0.334, 0.824], fork = [0.388, 0.68];
  tube(crank, seat, 0.024, paint);
  tube(crank, fork, 0.025, paint);
  tube(fork, stem, 0.027, paint);
  tube([-0.2, basket ? 0.54 : 0.78], stem, 0.02, paint);
  for (const s of [-1, 1]) {
    tube([0.53, 0.35, s * 0.062], fork, 0.016, paint);
    tube([-0.53, 0.35, s * 0.062], seat, 0.014, paint);
    tube([-0.53, 0.35, s * 0.062], crank, 0.013, paint);
    tube([0.295, 1.042, s * 0.222], [0.18, 1.027, s * 0.239], 0.019, leather);
    tube([-0.083, 0.282, s * 0.08], [-0.083 + s * 0.12, 0.282 - s * 0.108, s * 0.09], 0.013);
    box(tyre, [-0.083 + s * 0.12, 0.28 - s * 0.108, s * 0.132], 0.07, 0.032, 0.108);
  }
  tube(stem, [0.295, 1.042], 0.018);
  tube([0.295, 1.042, -0.23], [0.295, 1.042, 0.23], 0.015);
  tube(seat, [-0.244, 0.939], 0.018);
  box(leather, [-0.246, 0.94], 0.213, 0.056, 0.157);
  tube([-0.083, 0.282, 0.041], [-0.083, 0.282, 0.076], 0.099);
  tube([-0.53, 0.35, 0.063], [-0.083, 0.35, 0.063], 0.015, tyre);
  if (basket) {
    for (const s of [-1, 1]) tube([0.53, 0.35, s * 0.062], [0.568, 0.763, s * 0.102], 0.011);
    for (let j = 0; j < 6; j++)
      box(j % 2 ? 0xbe8855 : 0xd5a571, [0.544, 0.767 + 0.039 * j, 0.036], 0.248 + j * 0.013, 0.041, 0.3 + j * 0.015);
    box(0x765034, [0.544, 0.984, 0.036], 0.265, 0.008, 0.338);
  }
  if (bags) {
    for (const s of [-1, 1]) {
      tube([-0.53, 0.35, s * 0.062], [-0.569, 0.744, s * 0.063], 0.012);
      box(0xa24331, [-0.554, 0.534, s * 0.138], 0.31, 0.351, 0.157);
      box(tyre, [-0.554, 0.69, s * 0.139], 0.326, 0.086, 0.167);
      box(0xe4d59c, [-0.682, 0.544, s * 0.219], 0.051, 0.082, 0.015);
    }
    box(tyre, [-0.519, 0.737], 0.425, 0.023, 0.179);
  }
}
