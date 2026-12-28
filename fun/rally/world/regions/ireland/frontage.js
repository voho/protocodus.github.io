import { weather } from '../../daylight.js';

// The three stages use the same cuts in the sheet, but each has its own
// lettering, sign painters' emblems and travel posters. See alpine-atlantic-signs.py.
const iron = 0x30312c, wood = 0x935e38, brass = 0xc49953;
export function shopfronts(c, set) {
  const paint = set.material('shopfronts');
  paint.map = c.texture('regions/' + c.stage.id + '/shopfronts', true);
  // Lantern panes use the spare [2,3] U interval in the sign batch.
  // Their warm centres follow the house windows without adding a light,
  // shadow map or draw call of their own.
  paint.onBeforeCompile = shader => {
    shader.uniforms.uPorch = weather.windows;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uPorch;')
      .replace('#include <map_fragment>', `
        #include <map_fragment>
        if (vMapUv.x > 1.5) {
          vec2 offset = vMapUv - vec2(2.5, .47);
          float lamp = 1. - smoothstep(.08, .68, length(offset));
          diffuseColor.rgb = vec3(.79, .64, .41);
          totalEmissiveRadiance += vec3(1., .49, .154) * uPorch * (.102 + lamp * .42);
        }
      `);
  };
  paint.customProgramCacheKey = () => 'rally-signs-porch-v1';

  // The face of a sign, centred on the frame. Inset the UVs for the mipmaps.
  function picture(f, tile, width, height, lean = 0) {
    const split = tile === 3 || tile === 12, strip = tile < 3 || split;
    const u = tile === 12 ? .5 : strip ? 0 : (tile % 4) / 4;
    const v = split ? .625 : strip ? 1 - tile / 8 : tile < 8 ? .5 : .25;
    const a = u + .003, b = u + (split ? .5 : strip ? 1 : .25) - .003;
    const t = v - .003, s = v - (strip ? .125 : .25) + .003;
    const w = width / 2, h = height / 2, d = h * lean;
    f.surface('shopfronts', 0xffffff,
      [[-w, -h, d], [w, -h, d], [w, h, -d], [-w, h, -d]],
      [[a, s], [b, s], [b, t], [a, t]], 210);
  }

  // Local origin is the centre of the back board against the wall.
  function sign(f, tile, width, height, colour = wood) {
    f.box('plain', colour, 0, 0, .04, width + .07, height + .065, .088, 210);
    f.box('plain', colour, 0, height / 2 + .03, .057, width + .15, .043, .172, 210);
    picture(f.at(0, 0, .087), tile, width, height);
  }

  // A double-sided board hanging on two links under a triangular iron bracket.
  // Projecting into the street makes the emblem readable in either direction.
  function blade(wall, tile, size = .96) {
    const f = wall.at(0, 0, 0, 0, 210), h = size * .5 + .18, z = size * .5 + .33;
    f.box('plain', iron, 0, h - .24, .049, .106, .61, .098);
    f.rod('plain', iron, [0, h, 0], [0, h, 2 * z - .12], .036, .026, 6);
    f.rod('plain', brass, [0, h, 2 * z - .14], [0, h, 2 * z - .06], .06, .048, 8);
    f.rod('plain', iron, [0, h - .47, .07], [0, h, .55], .025, .02, 6);
    for (const s of [-1, 1]) {
      const p = z + s * size * .32;
      f.rod('plain', iron, [0, h, p], [0, h - .2, p], .018, .018, 6);
      picture(f.at(.057 * s, 0, z, s * Math.PI / 2), tile, size, size);
    }
    f.box('plain', iron, 0, 0, z, .106, size + .051, size + .051);
  }

  // Both faces tilt with the boards. The feet stand clear of the main path.
  function menu(ground, tile) {
    for (const turn of [0, Math.PI]) {
      const f = ground.at(0, 0, 0, turn, 210);
      for (const x of [-.358, .358]) f.rod('plain', wood, [x, 0, .29], [x, 1.14, 0], .044, .044, 5);
      for (const y of [.23, 1.092]) f.box('plain', wood, 0, y, .29 - .254 * y, .74, .07, .067);
      picture(f.at(0, .66, .122), tile, .68, .824, .254);
    }
  }
  // A wall light under a shallow brass cap, held off its backplate by
  // a bent metal arm. The origin is at the centre of the glazing.
  function lantern(f) {
    f.box('plain', iron, 0, .143, .024, .077, .289, .053);
    f.rod('plain', iron, [0, .213, 0], [0, .281, .223], .021, .019, 6);
    f.box('plain', brass, 0, .248, .223, .109, .072, .111);
    f.box('plain', iron, 0, -.151, .223, .195, .066, .195);
    for (let i = 0; i < 4; i++) {
      const face = f.at(0, 0, .223, i * Math.PI / 2);
      const a = [-.087, -.124, .087], b = [.087, -.124, .087];
      const p = [-.124, .136, .124], q = [.124, .136, .124];
      face.surface('shopfronts', 0xffffff, [a, b, q, p], [[2, 0], [3, 0], [3, 1], [2, 1]], 210);
      face.rod('plain', brass, a, p, .014, .014, 4);
      face.quad('plain', iron, [-.162, .129, .162], [.162, .129, .162], [.051, .225, .051], [-.051, .225, .051]);
    }
  }
  return { picture, sign, blade, menu, lantern };
}

// Overlapping graduated mouldings, panelled plinth, divided lights and
// recessed glazing. Keep the adjoining doorways and upstairs windows intact.
export function shopWindow(f, width, colour, trim, room = 0) {
  const x = width * .5, light = (width - .32) / 3;
  f.box('plain', colour, 0, 1.2, .119, width, 2.45, .244, 210);
  for (const s of [-1, 1]) {
    const u = s * (x - .08);
    f.box('plain', colour, u, 1.23, .266, .194, 2.39, .142, 210);
    for (const y of [.24, 2.23]) {
      f.box('plain', colour, u, y, .295, .244, .166, .19, 210);
      f.box('plain', trim, u, y + .09, .316, .258, .032, .18, 210);
    }
    f.box('plain', trim, u, 1.277, .34, .028, 1.78, .015, 125);
  }
  for (let i = 0; i < 3; i++) {
    const u = (i - 1) * light, l = u - light / 2, r = l + light;
    f.box('plain', trim, u, .347, .25, light - .13, .36, .033, 125);
    f.box('plain', colour, u, .347, .272, light - .171, .319, .03, 125);
    const a = (room + .01) / 4, b = a + .245;
    f.surface('panes', 0xffffff, [[l, .697, .251], [r, .697, .251], [r, 2.257, .251], [l, 2.257, .251]],
      [[a, .01], [b, .01], [b, .99], [a, .99]], 210);
    if (i) f.box('plain', colour, l, 1.477, .295, .061, 1.61, .079, 210);
    f.box('plain', trim, u, 2.088, .278, .024, .334, .035, 125);
  }
  for (const [y, h, depth, tint] of [[.67, .1, .225, colour], [.73, .03, .233, trim], [1.907, .046, .1, trim], [2.28, .12, .227, colour], [2.387, .097, .31, colour]])
    f.box('plain', tint, 0, y, .262, width - .292, h, depth, 210);
}

// Top of the roller at local zero. Each cloth stripe rolls over the nose
// and terminates in one scallop, with slender folding stays at both ends.
export function awning(wall, width, colour, depth = 1.32, stripes = 13) {
  const f = wall.at(0, 0, 0, 0, 210), h = -.36;
  f.box('plain', colour, 0, 0, .07, width + .13, .135, .166);
  for (const x of [-width / 2, width / 2]) {
    f.rod('plain', iron, [x, -.72, 0], [x, h - .04, depth], .025, .019, 6);
    f.rod('plain', iron, [x, -.08, 0], [x, h - .04, depth], .025, .019, 6);
  }
  for (let i = 0; i < stripes; i++) {
    const w = width / stripes, l = -width / 2 + i * w, r = l + w, shade = i % 2 ? 0xfff0cc : colour;
    f.quad('plain', shade, [l, h, depth], [r, h, depth], [r, 0, 0], [l, 0, 0]);
    const edge = (j) => [l + w * j / 3, h - (j === 0 || j === 3 ? .139 : .185), depth + .016];
    for (let j = 0; j < 3; j++) f.quad('plain', shade, edge(j), edge(j + 1), [l + w * (j + 1) / 3, h, depth], [l + w * j / 3, h, depth]);
  }
}
