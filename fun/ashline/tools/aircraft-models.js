// Three.js models of the aircraft and shield projectors, rendered to authored sheets by render-aircraft.mjs. The palette,
// dark part seams, worn paint and light from the upper left follow the generated sheets of the other units.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

// Deterministic so a rebuild paints the same grime.
let seed = 7; const rnd = () => { seed = seed * 16807 % 2147483647; return seed / 2147483647; };

// Painted armour: base colour with soft blotches, dark seams, scratches and specks.
function paint(base, wear, lines = 3) {
  const c = document.createElement('canvas'); c.width = c.height = 512; const g = c.getContext('2d');
  g.fillStyle = base; g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 90; i++) { const x = rnd() * 512, y = rnd() * 512, r = 20 + rnd() * 70, a = g.createRadialGradient(x, y, 0, x, y, r); const dark = rnd() < .6;
    a.addColorStop(0, dark ? `rgba(70,45,20,${.13 * wear})` : `rgba(255,250,225,${.16 * wear})`); a.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = a; g.fillRect(x - r, y - r, r * 2, r * 2); }
  g.lineWidth = 4;
  for (let i = 1; i <= lines; i++) { const p = 512 * i / (lines + 1);
    g.strokeStyle = 'rgba(40,26,14,.62)'; g.beginPath(); g.moveTo(p, 0); g.lineTo(p, 512); g.moveTo(0, p); g.lineTo(512, p); g.stroke();
    g.strokeStyle = 'rgba(255,250,230,.4)'; g.beginPath(); g.moveTo(p + 4, 0); g.lineTo(p + 4, 512); g.moveTo(0, p + 4); g.lineTo(512, p + 4); g.stroke(); }
  for (let i = 0; i < 170 * wear; i++) { g.fillStyle = `rgba(${60 + rnd() * 40},${38 + rnd() * 20},18,${.25 + rnd() * .5})`; const x = rnd() * 512, y = rnd() * 512; g.fillRect(x, y, 1 + rnd() * 5, 1 + rnd() * 4); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; return t;
}
const std = (o) => new THREE.MeshStandardMaterial(o);
const M = {
  ivory: std({ map: paint('#e6cb94', 1.5), roughness: .62, metalness: .05 }),
  ivoryPlain: std({ map: paint('#e6cb94', 1.5, 0), roughness: .62, metalness: .05 }),
  blue: std({ map: paint('#1f5bb5', 1.2, 1), roughness: .5, metalness: .08 }),
  dark: std({ map: paint('#34353a', 1.2, 0), roughness: .5, metalness: .55 }),
  black: std({ color: '#17181b', roughness: .7, metalness: .3 }),
  steel: std({ color: '#74757a', roughness: .38, metalness: .8 }),
  brass: std({ color: '#b07a33', roughness: .4, metalness: .75 }),
  glass: std({ color: '#1c3440', roughness: .12, metalness: .55 }),
  amber: std({ color: '#ff9a1c', emissive: '#ff7a00', emissiveIntensity: .75, roughness: .3 }),
  cyan: std({ color: '#5db4ff', emissive: '#2a8cff', emissiveIntensity: .9, roughness: .3 }),
};
const INK = new THREE.MeshBasicMaterial({ color: '#120d09', side: THREE.BackSide });
const INK_WIDTH = .016;
function inked(geometry, material, ink = INK_WIDTH) {
  const mesh = new THREE.Mesh(geometry, material); mesh.castShadow = mesh.receiveShadow = true;
  if (ink) {
    // Inverted hull: every part gets the dark painted seam the hand-made sheets have.
    const shell = geometry.clone(), p = shell.attributes.position, n = shell.attributes.normal, sum = new Map();
    const key = i => `${p.getX(i).toFixed(4)},${p.getY(i).toFixed(4)},${p.getZ(i).toFixed(4)}`;
    for (let i = 0; i < p.count; i++) { const k = key(i), v = sum.get(k) || new THREE.Vector3(); v.x += n.getX(i); v.y += n.getY(i); v.z += n.getZ(i); sum.set(k, v); }
    const moved = []; for (let i = 0; i < p.count; i++) { const v = sum.get(key(i)).clone().normalize(); moved.push(p.getX(i) + v.x * ink, p.getY(i) + v.y * ink, p.getZ(i) + v.z * ink); }
    moved.forEach((v, i) => p.array[i] = v); mesh.add(new THREE.Mesh(shell, INK));
  }
  return mesh;
}
const at = (m, x, y, z, rx = 0, ry = 0, rz = 0) => { m.position.set(x, y, z); m.rotation.set(rx, ry, rz); return m; };
// Axes: +x nose, +y up, +z right-hand side.
const box = (w, h, d, r, mat, ink) => inked(new RoundedBoxGeometry(w, h, d, 4, r), mat, ink);
const cyl = (r1, r2, h, mat, seg = 28, ink) => inked(new THREE.CylinderGeometry(r1, r2, h, seg), mat, ink);
const barrel = (r1, r2, l, mat, seg = 20, ink) => { const g = new THREE.CylinderGeometry(r1, r2, l, seg); g.rotateZ(-Math.PI / 2); return inked(g, mat, ink); };
const ball = (r, mat, ink) => inked(new THREE.SphereGeometry(r, 28, 18), mat, ink);
const torus = (r, t, mat, ink) => { const g = new THREE.TorusGeometry(r, t, 14, 44); g.rotateX(Math.PI / 2); return inked(g, mat, ink); };
// Lofted hull: superellipse sections along x, [x, halfWidth, halfHeight, yCentre].
function loft(sections, mat, power = 2.7, ink) {
  const rings = 44, seg = 40, pos = [], uv = [], idx = [], curve = i => { const f = i / rings * (sections.length - 1), a = Math.min(sections.length - 2, Math.floor(f)), t = f - a, q = k => {
    const p0 = sections[Math.max(0, a - 1)][k], p1 = sections[a][k], p2 = sections[a + 1][k], p3 = sections[Math.min(sections.length - 1, a + 2)][k];
    return .5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (3 * p1 - p0 - 3 * p2 + p3) * t * t * t); }; return [q(0), Math.max(.004, q(1)), Math.max(.004, q(2)), q(3)]; };
  for (let i = 0; i <= rings; i++) { const [x, w, h, y] = curve(i); for (let j = 0; j <= seg; j++) { const a = j / seg * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    pos.push(x, y + Math.sign(s) * Math.abs(s) ** (2 / power) * h, Math.sign(c) * Math.abs(c) ** (2 / power) * w); uv.push(i / rings * 1.6, j / seg * 2); } }
  for (let i = 0; i < rings; i++) for (let j = 0; j < seg; j++) { const a = i * (seg + 1) + j, b = a + seg + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals(); return inked(g, mat, ink);
}
function rivets(group, points, r = .016, mat = M.brass) { for (const [x, y, z] of points) group.add(at(ball(r, mat, .006), x, y, z)); }
function vent(group, x, y, z, w, d, slats = 5) { group.add(at(box(w, .03, d, .012, M.black, .008), x, y, z)); for (let i = 0; i < slats; i++) group.add(at(box(w * .84, .03, d * .09, .006, M.steel, 0), x, y + .013, z - d * .36 + d * .72 * i / (slats - 1))); }

function fan(radius, depth, blades) {
  const g = new THREE.Group();
  const duct = new THREE.LatheGeometry([[radius * .86, -depth / 2], [radius, -depth * .42], [radius * 1.09, -depth * .1], [radius * 1.1, depth * .2], [radius * 1.03, depth * .48], [radius * .94, depth * .52], [radius * .87, depth * .36], [radius * .86, -depth / 2]].map(p => new THREE.Vector2(...p)), 56);
  g.add(inked(duct, M.ivoryPlain));
  g.add(at(torus(radius * .9, .02, M.dark, .008), 0, depth * .5, 0));
  g.add(at(cyl(radius * .86, radius * .86, .02, M.black, 48, 0), 0, -depth * .32, 0));
  for (let i = 0; i < blades; i++) { const b = box(radius * .8, .018, radius * .17, .008, M.steel, .008); const h = new THREE.Group(); at(b, radius * .43, 0, 0, .45); h.add(b); h.rotation.y = i / blades * Math.PI * 2 + .2; h.position.y = depth * .08; g.add(h); }
  g.add(at(cyl(radius * .15, radius * .2, depth * .5, M.dark), 0, depth * .16, 0)); g.add(at(ball(radius * .13, M.brass, .008), 0, depth * .4, 0));
  for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2 + .39; g.add(at(ball(.017, M.brass, .006), Math.cos(a) * radius * 1.0, depth * .53, Math.sin(a) * radius * 1.0)); }
  return g;
}

function organics() {
  const g = new THREE.Group();
  g.add(loft([[-.78, .12, .1, .06], [-.62, .3, .2, .04], [-.25, .37, .25, .02], [.2, .37, .25, 0], [.55, .31, .21, -.03], [.84, .19, .13, -.07], [.97, .04, .04, -.09]], M.ivory));
  // Rear engine deck in faction blue, twin exhausts and tail boom.
  g.add(at(box(.52, .16, .44, .06, M.blue), -.36, .24, 0)); vent(g, -.27, .325, -.105, .2, .15); vent(g, -.27, .325, .105, .2, .15);
  rivets(g, [[-.57, .31, .18], [-.57, .31, -.18], [-.14, .31, .18], [-.14, .31, -.18]]);
  for (const z of [-.17, .17]) { g.add(at(barrel(.085, .1, .24, M.dark), -.74, .12, z)); g.add(at(barrel(.055, .055, .05, M.amber, 20, 0), -.85, .12, z)); }
  g.add(at(loft([[-.36, .01, .01, .05], [-.32, .06, .06, .05], [-.1, .075, .075, .03], [.3, .1, .1, 0]], M.ivoryPlain), -.86, .04, 0));
  g.add(at(box(.24, .035, .72, .016, M.ivoryPlain), -1.08, .1, 0)); for (const z of [-.36, .36]) { g.add(at(box(.3, .24, .04, .018, M.blue), -1.1, .17, z, 0, 0, .18)); g.add(at(ball(.03, M.amber, .008), -1.25, .17, z)); }
  // Glazed cockpit and dorsal sight.
  g.add(at(loft([[-.26, .12, .05, 0], [-.05, .17, .11, 0], [.16, .15, .08, -.05], [.32, .05, .03, -.12]], M.glass), .5, .13, 0)); g.add(at(box(.5, .022, .035, .008, M.ivoryPlain, .008), .5, .245, 0, 0, 0, -.2)); g.add(at(box(.03, .05, .34, .012, M.ivoryPlain, .008), .46, .215, 0));
  g.add(at(cyl(.12, .14, .07, M.ivoryPlain), .06, .27, 0)); g.add(at(cyl(.065, .075, .07, M.dark), .06, .32, 0)); g.add(at(ball(.035, M.amber, .008), .06, .36, 0));
  // Stub wings, ducted fans, rocket pods.
  for (const z of [-1, 1]) {
    g.add(at(box(.36, .09, .34, .035, M.ivory), .0, .06, z * .42)); g.add(at(box(.16, .11, .3, .03, M.dark), .0, .05, z * .44));
    g.add(at(fan(.35, .2, 5), .02, .07, z * .92));
    g.add(at(barrel(.095, .095, .36, M.ivoryPlain), .33, -.1, z * .47)); g.add(at(barrel(.1, .1, .07, M.blue), .27, -.1, z * .47)); g.add(at(barrel(.085, .085, .04, M.black, 20, .008), .52, -.1, z * .47));
    for (const [y, w] of [[.035, 0], [-.035, .035], [-.035, -.035]]) g.add(at(barrel(.026, .026, .04, M.amber, 12, 0), .53, -.1 + y, z * .47 + w));
    g.add(at(ball(.036, M.amber, .008), .06, .13, z * 1.31)); g.add(at(ball(.03, M.amber, .008), .68, -.02, z * .2));
    // Chin autocannons.
    g.add(at(barrel(.035, .04, .5, M.dark), .82, -.17, z * .085)); g.add(at(barrel(.047, .047, .09, M.dark), 1.06, -.17, z * .085)); g.add(at(barrel(.047, .047, .05, M.steel, 20, .008), .8, -.17, z * .085));
  }
  g.add(at(ball(.12, M.dark), .6, -.16, 0));
  rivets(g, [[.26, .235, .13], [.26, .235, -.13], [-.06, .24, .13], [-.06, .24, -.13]]);
  return g;
}

function unity() {
  const g = new THREE.Group(), oct = (r, h, mat, bevel = .03) => { const s = new THREE.Shape(); for (let i = 0; i < 8; i++) { const a = (i + .5) / 8 * Math.PI * 2, x = Math.cos(a) * r * 1.22, y = Math.sin(a) * r; i ? s.lineTo(x, y) : s.moveTo(x, y); } const e = new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3 }); e.rotateX(-Math.PI / 2); return inked(e, mat); };
  g.add(at(oct(.36, .12, M.dark), 0, -.14, 0)); g.add(at(oct(.36, .13, M.ivoryPlain, .045), 0, .02, 0)); g.add(at(oct(.22, .05, M.blue, .025), -.02, .19, 0));
  g.add(at(box(.34, .02, .014, .005, M.black, 0), -.02, .267, 0)); rivets(g, [[.3, .19, .15], [.3, .19, -.15], [-.32, .19, .15], [-.32, .19, -.15], [.12, .19, .3], [-.14, .19, .3], [.12, .19, -.3], [-.14, .19, -.3]], .017, M.dark);
  for (const x of [-1, 1]) for (const z of [-1, 1]) {
    // Articulated boom out to a ring emitter.
    const a = Math.atan2(z * .72, x * .66), arm = new THREE.Group(); arm.rotation.y = -a;
    arm.add(at(ball(.095, M.brass), .43, .03, 0)); arm.add(at(ball(.055, M.dark, .008), .43, .11, 0)); arm.add(at(box(.3, .1, .13, .035, M.dark), .56, .04, 0)); arm.add(at(box(.2, .06, .17, .025, M.ivoryPlain), .57, .1, 0)); g.add(arm);
    const pod = at(new THREE.Group(), x * .68, .05, z * .74);
    const ring = new THREE.LatheGeometry([[.19, -.09], [.26, -.08], [.31, -.02], [.31, .05], [.26, .1], [.2, .09], [.18, .02], [.19, -.09]].map(p => new THREE.Vector2(...p)), 8); pod.add(inked(ring, M.ivoryPlain));
    pod.add(at(torus(.235, .018, M.dark, .006), 0, .1, 0)); pod.add(at(cyl(.19, .19, .03, M.black, 32, 0), 0, -.05, 0)); pod.add(at(torus(.135, .024, M.cyan, 0), 0, -.005, 0)); pod.add(at(cyl(.07, .09, .1, M.dark), 0, 0, 0)); pod.add(at(ball(.05, M.cyan, .008), 0, .06, 0));
    for (let i = 0; i < 4; i++) { const b = i / 4 * Math.PI * 2 + .4; pod.add(at(box(.13, .03, .03, .01, M.steel, .006), Math.cos(b) * .13, .03, Math.sin(b) * .13, 0, -b)); }
    pod.add(at(box(.13, .07, .16, .02, M.blue), x * .27, .03, 0)); pod.add(at(ball(.026, M.amber, .006), x * .35, .05, 0)); g.add(pod);
  }
  for (const z of [-.13, .13]) { // Twin prism lances.
    g.add(at(box(.36, .15, .15, .035, M.ivoryPlain), .56, .02, z)); for (let i = 0; i < 4; i++) g.add(at(box(.03, .02, .07, .008, M.black, 0), .46 + i * .055, .1, z));
    g.add(at(barrel(.066, .066, .14, M.blue), .8, .02, z)); g.add(at(barrel(.042, .05, .28, M.dark), .97, .02, z)); g.add(at(barrel(.055, .055, .05, M.steel, 20, .008), .92, .02, z)); g.add(at(barrel(.03, .03, .03, M.cyan, 16, 0), 1.12, .02, z));
    g.add(at(barrel(.085, .075, .24, M.dark), -.52, .04, z)); g.add(at(barrel(.09, .09, .07, M.blue), -.5, .04, z)); g.add(at(barrel(.06, .06, .04, M.amber, 20, 0), -.65, .04, z));
  }
  g.add(at(box(.16, .1, .1, .02, M.dark), .47, .05, 0)); g.add(at(torus(.09, .014, M.brass, .005), .32, .1, 0));
  return g;
}

// A twin-gun deck turret facing the bow.
function turret(size, muzzle) {
  const g = new THREE.Group();
  g.add(at(cyl(.2 * size, .23 * size, .07 * size, M.dark), 0, 0, 0)); g.add(at(box(.34 * size, .15 * size, .32 * size, .05 * size, M.ivoryPlain), .02 * size, .1 * size, 0)); g.add(at(box(.13 * size, .03 * size, .2 * size, .01, M.blue, .008), -.06 * size, .185 * size, 0));
  for (const z of [-.075, .075]) { g.add(at(barrel(.035 * size, .042 * size, .42 * size, M.dark, 16), .36 * size, .11 * size, z * size)); g.add(at(barrel(.05 * size, .05 * size, .07 * size, M.steel, 16, .008), .55 * size, .11 * size, z * size)); if (muzzle) g.add(at(barrel(.03 * size, .03 * size, .02, muzzle, 12, 0), .6 * size, .11 * size, z * size)); }
  return g;
}

// The Leviathan: a riveted flying ironclad on four ducted fans.
function leviathan() {
  const g = new THREE.Group();
  g.add(loft([[-1.42, .2, .14, .05], [-1.2, .36, .25, .02], [-.6, .47, .31, 0], [.3, .47, .31, 0], [.95, .36, .26, -.02], [1.38, .17, .15, -.05], [1.56, .04, .05, -.07]], M.ivory, 3.4));
  g.add(at(loft([[-1.3, .1, .06, 0], [-.7, .3, .1, 0], [.4, .3, .1, 0], [1, .12, .05, 0]], M.dark, 3), 0, -.27, 0));
  // Armoured spine in faction blue with its gun deck.
  g.add(at(box(1.72, .12, .5, .05, M.blue), -.1, .3, 0)); g.add(at(box(1.5, .06, .34, .02, M.ivoryPlain), -.1, .37, 0));
  g.add(at(turret(1.12), .62, .4, 0)); g.add(at(turret(1), -.02, .43, 0)); const aft = at(turret(.9), -.92, .39, 0); g.add(aft);
  // Bridge between the turrets: glazed front, mast and lamps.
  g.add(at(box(.36, .26, .34, .05, M.ivoryPlain), -.47, .5, 0)); g.add(at(box(.03, .08, .28, .01, M.glass, .008), -.285, .55, 0)); for (const z of [-.172, .172]) g.add(at(box(.24, .07, .02, .008, M.glass, .008), -.46, .55, z));
  g.add(at(box(.2, .04, .4, .015, M.blue), -.5, .65, 0)); g.add(at(cyl(.014, .02, .32, M.steel, 10, .006), -.58, .8, .08)); g.add(at(ball(.03, M.amber, .008), -.58, .97, .08)); g.add(at(torus(.075, .014, M.brass, .006), -.44, .7, -.07));
  // Funnels and stern engines.
  for (const z of [-.13, .13]) { g.add(at(cyl(.075, .095, .24, M.dark), -1.2, .37, z)); g.add(at(torus(.078, .018, M.brass, .006), -1.2, .49, z)); }
  for (const z of [-.24, 0, .24]) { g.add(at(barrel(.1, .12, .26, M.dark), -1.44, .04, z)); g.add(at(barrel(.07, .07, .04, M.amber, 20, 0), -1.565, .04, z)); }
  for (const z of [-1, 1]) {
    g.add(at(box(.46, .26, .035, .015, M.blue), -1.36, .24, z * .3, 0, 0, .12));
    for (const x of [-.78, .66]) {
      g.add(at(box(.42, .11, .42, .04, M.ivory), x, .02, z * .56)); g.add(at(box(.14, .15, .36, .03, M.dark), x, .01, z * .58));
      g.add(at(fan(.37, .22, 6), x, .05, z * 1.06)); g.add(at(ball(.034, M.amber, .008), x, .14, z * 1.46));
    }
    // Broadside sponsons along the waist.
    for (const x of [-.28, 0, .26]) { g.add(at(box(.17, .13, .14, .03, M.ivoryPlain), x, .04, z * .5)); g.add(at(cyl(.05, .05, .05, M.dark, 16, .008), x, .12, z * .53)); g.add(at(barrel(.024, .028, .24, M.dark, 12, .01), x + .1, .06, z * .6, 0, -z * .75)); }
    rivets(g, [[1.05, .17, z * .2], [.9, .2, z * .25], [-1.08, .22, z * .27], [.4, .34, z * .28], [.1, .34, z * .28], [-.3, .34, z * .28], [-.7, .34, z * .28]], .018);
    g.add(at(ball(.036, M.amber, .008), 1.2, .02, z * .24));
  }
  // Ram bow with a pair of searchlights.
  g.add(at(box(.3, .1, .26, .04, M.blue), 1.2, .13, 0, 0, 0, -.2)); for (const z of [-.08, .08]) { g.add(at(barrel(.04, .04, .06, M.steel, 14, .008), 1.42, .07, z)); g.add(at(barrel(.03, .03, .02, M.amber, 14, 0), 1.46, .07, z)); }
  vent(g, -.82, .345, .19, .3, .1); vent(g, -.82, .345, -.19, .3, .1);
  return g;
}

// The Archon: a crown of six lift emitters around one prism, with three lance turrets and a spinal lance.
function archon() {
  const g = new THREE.Group(), slab = (points, h, mat, bevel = .04) => { const s = new THREE.Shape(); points.forEach(([x, y], i) => i ? s.lineTo(x, y) : s.moveTo(x, y)); const e = new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3 }); e.rotateX(-Math.PI / 2); return inked(e, mat); };
  const hex = (r, sx = 1) => Array.from({ length: 6 }, (_, i) => { const a = i / 6 * Math.PI * 2; return [Math.cos(a) * r * sx, Math.sin(a) * r]; });
  g.add(at(slab(hex(.74, 1.12), .12, M.dark), 0, -.16, 0)); g.add(at(slab(hex(.72, 1.12), .13, M.ivoryPlain, .05), 0, .0, 0)); g.add(at(slab(hex(.5, 1.12), .07, M.blue, .03), 0, .18, 0)); g.add(at(slab(hex(.38, 1.12), .06, M.ivoryPlain, .025), 0, .27, 0));
  // The prism in its cradle.
  const prism = new THREE.OctahedronGeometry(.2, 0); prism.scale(1, 1.35, 1); g.add(at(torus(.25, .035, M.brass, .008), 0, .36, 0)); g.add(at(inked(prism, M.cyan, .012), 0, .52, 0, 0, .4));
  for (let i = 0; i < 3; i++) { const a = i / 3 * Math.PI * 2 + Math.PI / 3; g.add(at(box(.05, .3, .07, .015, M.dark), Math.cos(a) * .27, .44, Math.sin(a) * .27, 0, -a, .25)); }
  for (let i = 0; i < 6; i++) {
    const a = (i + .5) / 6 * Math.PI * 2, arm = new THREE.Group(); arm.rotation.y = -a;
    arm.add(at(box(.5, .14, .2, .04, M.dark), .86, .02, 0)); arm.add(at(box(.36, .07, .27, .03, M.ivoryPlain), .86, .11, 0)); arm.add(at(box(.1, .09, .29, .02, M.blue), .98, .11, 0)); arm.add(at(ball(.09, M.brass), .68, .07, 0));
    const pod = at(new THREE.Group(), 1.3, .03, 0);
    const ring = new THREE.LatheGeometry([[.2, -.11], [.28, -.1], [.34, -.03], [.34, .06], [.28, .12], [.21, .11], [.19, .02], [.2, -.11]].map(p => new THREE.Vector2(...p)), 6); pod.add(inked(ring, M.ivoryPlain));
    pod.add(at(cyl(.2, .2, .03, M.black, 32, 0), 0, -.05, 0)); pod.add(at(torus(.145, .026, M.cyan, 0), 0, 0, 0)); pod.add(at(cyl(.07, .1, .12, M.dark), 0, .01, 0)); pod.add(at(ball(.055, M.cyan, .008), 0, .08, 0)); pod.add(at(ball(.03, M.amber, .006), .35, .05, 0));
    arm.add(pod); g.add(arm);
    rivets(g, [[Math.cos(a) * .58, .19, Math.sin(a) * .58]], .02, M.dark);
  }
  // Spinal lance through the bow, flanked by lance turrets.
  g.add(at(box(.62, .17, .26, .05, M.ivoryPlain), .92, .12, 0)); for (let i = 0; i < 5; i++) g.add(at(box(.035, .025, .16, .008, M.black, 0), .72 + i * .08, .215, 0));
  g.add(at(barrel(.1, .1, .16, M.blue), 1.26, .12, 0)); g.add(at(barrel(.055, .07, .36, M.dark), 1.46, .12, 0)); g.add(at(barrel(.08, .08, .06, M.steel, 20, .008), 1.42, .12, 0)); g.add(at(barrel(.042, .042, .03, M.cyan, 16, 0), 1.65, .12, 0));
  for (const z of [-1, 1]) g.add(at(turret(.78, M.cyan), .28, .27, z * .42)); g.add(at(turret(.78, M.cyan), -.52, .27, 0));
  for (const z of [-.2, 0, .2]) { g.add(at(barrel(.095, .085, .24, M.dark), -.92, .06, z)); g.add(at(barrel(.065, .065, .04, M.amber, 20, 0), -1.05, .06, z)); }
  return g;
}

export const MODELS = { gunship: organics, unityGunship: unity, capital: leviathan, unityCapital: archon };

// Eight headings from east, an eighth of a turn apart, seen by one fixed camera.
// Structures stand on the same chamfered slab as the painted ones; +z is the front, facing the camera.
function slab(r = 1) {
  const s = new THREE.Shape(), k = r * .36; [[r - k, -r], [r, -r + k], [r, r - k], [r - k, r], [k - r, r], [-r, r - k], [-r, k - r], [k - r, -r]].forEach(([x, y], i) => i ? s.lineTo(x, y) : s.moveTo(x, y));
  const e = new THREE.ExtrudeGeometry(s, { depth: .07, bevelEnabled: true, bevelThickness: .02, bevelSize: .02, bevelSegments: 2 }); e.rotateX(-Math.PI / 2);
  return at(inked(e, std({ map: paint('#97968f', .5, 0), roughness: .8 })), 0, -.62, 0);
}
function hatch(g, z, mat) {
  g.add(at(box(.46, .3, .2, .04, mat), 0, -.36, z)); g.add(at(box(.28, .2, .06, .02, M.black, .008), 0, -.41, z + .09)); g.add(at(box(.3, .03, .26, .01, M.dark, .008), 0, -.52, z + .2, .12));
  for (const x of [-.185, .185]) g.add(at(box(.04, .07, .03, .01, M.amber, .008), x, -.34, z + .105));
}
function aegis() {
  const g = new THREE.Group(); g.add(slab());
  g.add(at(inked(new THREE.LatheGeometry([[0, -.5], [.8, -.5], [.84, -.4], [.8, -.22], [.62, -.12], [0, -.12]].map(p => new THREE.Vector2(...p)), 56), M.ivory), 0, 0, 0));
  g.add(at(torus(.83, .035, M.blue, .01), 0, -.34, 0)); g.add(at(torus(.52, .05, M.dark), 0, -.1, 0));
  for (let i = 0; i < 4; i++) {
    // Charge flasks around the mast, piped into its foot.
    const a = (i + .5) / 4 * Math.PI * 2, x = Math.cos(a) * .72, z = Math.sin(a) * .72;
    g.add(at(cyl(.19, .2, .34, M.ivoryPlain), x, -.18, z)); g.add(at(ball(.19, M.ivoryPlain), x, 0, z)); g.add(at(cyl(.197, .197, .11, M.blue), x, -.1, z)); g.add(at(cyl(.05, .07, .08, M.dark), x, .2, z)); g.add(at(ball(.035, M.amber, .008), x, .26, z));
    const pipe = barrel(.055, .055, .36, M.steel); g.add(at(pipe, x * .56, -.04, z * .56, 0, -a, 0));
  }
  g.add(at(cyl(.2, .3, .34, M.ivory), 0, .06, 0)); g.add(at(cyl(.31, .31, .07, M.blue), 0, -.06, 0)); g.add(at(cyl(.1, .15, .9, M.dark), 0, .5, 0));
  // The projector: three cooled coils under a crown.
  for (const [y, r, t] of [[.34, .34, .06], [.58, .28, .055], [.8, .21, .05]]) { g.add(at(torus(r, t, M.steel), 0, y, 0)); g.add(at(torus(r, t * .55, M.cyan, 0), 0, y + t * .62, 0)); for (let i = 0; i < 4; i++) g.add(at(barrel(.022, .022, r, M.brass, 12, .006), Math.cos(i * Math.PI / 2) * r / 2, y, Math.sin(i * Math.PI / 2) * r / 2, 0, -i * Math.PI / 2)); }
  g.add(at(cyl(.09, .13, .1, M.ivoryPlain), 0, .96, 0)); g.add(at(ball(.115, M.cyan), 0, 1.06, 0));
  hatch(g, .82, M.ivoryPlain); rivets(g, Array.from({ length: 12 }, (_, i) => { const a = i / 12 * Math.PI * 2 + .26; return [Math.cos(a) * .7, -.15, Math.sin(a) * .7]; }), .02);
  return g;
}
function mirrorSpire() {
  const g = new THREE.Group(); g.add(slab());
  g.add(at(cyl(.78, .86, .3, M.ivory, 8), 0, -.36, 0, 0, Math.PI / 8)); g.add(at(cyl(.56, .68, .12, M.dark, 8), 0, -.16, 0, 0, Math.PI / 8)); g.add(at(cyl(.4, .5, .1, M.ivoryPlain, 8), 0, -.06, 0, 0, Math.PI / 8));
  for (let i = 0; i < 4; i++) {
    // Petal reflectors lean in over the emitter.
    const petal = new THREE.Group(); petal.rotation.y = -(i + .5) / 4 * Math.PI * 2;
    petal.add(at(box(.3, .2, .34, .05, M.blue), .74, -.22, 0)); petal.add(at(ball(.09, M.brass), .66, -.06, 0)); petal.add(at(box(.13, .62, .36, .05, M.ivory), .66, .22, 0, 0, 0, .1)); petal.add(at(box(.05, .42, .2, .02, M.blue, .01), .735, .24, 0, 0, 0, .1));
    petal.add(at(box(.12, .36, .26, .045, M.ivoryPlain), .53, .62, 0, 0, 0, .52)); petal.add(at(box(.05, .26, .14, .02, M.cyan, .01), .475, .58, 0, 0, 0, .52)); petal.add(at(ball(.04, M.amber, .008), .88, -.12, 0)); g.add(petal);
  }
  g.add(at(cyl(.12, .2, .3, M.dark, 8), 0, .1, 0)); g.add(at(torus(.27, .045, M.steel), 0, .3, 0)); g.add(at(torus(.27, .024, M.cyan, 0), 0, .335, 0));
  const core = inked(new THREE.OctahedronGeometry(.21), M.cyan); core.scale.y = 1.35; g.add(at(core, 0, .66, 0));
  hatch(g, .84, M.ivoryPlain);
  return g;
}
export const STRUCTURES = { aegis, unityAegis: mirrorSpire };

export function render(model, { cell, elevation, extent, count = 8 }) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setSize(cell, cell, false); renderer.setClearColor(0, 0); renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.35;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene(); scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), .04).texture; scene.environmentIntensity = .2;
  const light = (color, power) => { const l = new THREE.DirectionalLight(color, power); l.castShadow = true; l.shadow.mapSize.set(1024, 1024); l.shadow.radius = 4; l.shadow.bias = -.0008; l.shadow.normalBias = .015;
    Object.assign(l.shadow.camera, { left: -2.2, right: 2.2, top: 2.2, bottom: -2.2 }); scene.add(l); return l; };
  const sun = light('#ffedcb', 2.1), sky = light('#dfe8ff', 1.5); sun.position.set(-2.4, 3.6, .9); scene.add(model);
  const camera = new THREE.OrthographicCamera(-extent, extent, extent, -extent, .1, 20); camera.position.set(0, Math.sin(elevation) * 8, Math.cos(elevation) * 8); camera.lookAt(0, 0, 0);
  // The sky light walks a dome and the passes are averaged, which gives real contact shading between parts.
  const passes = 16, views = [], sum = document.createElement('canvas'); sum.width = sum.height = cell; const g = sum.getContext('2d', { willReadFrequently: true });
  for (let i = 0; i < count; i++) {
    model.rotation.y = -i * Math.PI / 4; const total = new Float32Array(cell * cell * 4);
    for (let p = 0; p < passes; p++) {
      const y = .12 + .88 * (p + .5) / passes, a = p * 2.399963, r = Math.sqrt(1 - y * y); sky.position.set(Math.cos(a) * r * 5, y * 5, Math.sin(a) * r * 5);
      renderer.render(scene, camera); g.clearRect(0, 0, cell, cell); g.drawImage(renderer.domElement, 0, 0); const d = g.getImageData(0, 0, cell, cell).data;
      for (let k = 0; k < d.length; k++) total[k] += d[k];
    }
    const out = g.createImageData(cell, cell); for (let k = 0; k < total.length; k++) out.data[k] = total[k] / passes; g.putImageData(out, 0, 0); views.push(sum.toDataURL('image/png'));
  }
  renderer.dispose(); return views;
}
