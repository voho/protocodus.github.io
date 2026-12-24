// All sentry poses share the same helmet, cuirass, boots and painted crossbow.
// The boot midpoint is the origin for every frame, including the bolt tip.
const parts = new Image();
parts.src = new URL('./assets/orc-sentry.webp', import.meta.url).href;
const scale = .75, columns = 7, cellW = 264, cellH = 285;
const footX = 119, footY = 353;
const bodyHeight = 268;
const leftBoot = 42, rightBoot = 43;
let sheet, preparing;

const elevation = (pitch) => Math.max(0, Math.min(12, Math.round(pitch * 12 / Math.PI) + 6));
export const shootingPose = (frame, pitch) => 3 + elevation(pitch) * 3 + frame;

function poseFor(index) {
  const firing = index >= 3;
  const frame = firing ? (index - 3) % 3 : 0;
  const pitch = firing ? (Math.floor((index - 3) / 3) - 6) * Math.PI / 12 : [.25, .14, -.12][index];
  const lift = firing ? [2, -1, 3][frame] : [0, -2.3, 5][index];
  const recoil = firing && frame === 2 ? 9 : 0;
  const x = -34 + (pitch < 0 ? 83 : 58) * Math.abs(Math.sin(pitch)) - recoil * Math.cos(pitch);
  // Raise the stock on a steep downward aim so the limbs clear the guard's boots.
  const y = -142 + lift - recoil * Math.sin(pitch) - 34 * Math.max(0, Math.sin(pitch)) ** 3;
  return { pitch, lift, x, y };
}
const poses = Array.from({ length: 42 }, (_, i) => poseFor(i));
export function crossbowTip(pitch, reduced) {
  const p = poses[shootingPose(reduced ? 1 : 2, pitch)];
  return [p.x + 163 * Math.cos(p.pitch) + 12 * Math.sin(p.pitch),
    p.y + 163 * Math.sin(p.pitch) - 12 * Math.cos(p.pitch)];
}

// Coordinates in the original painting, packed at half resolution for delivery.
function cut(ctx, sx, sy, sw, sh, x, y, w, h) {
  ctx.drawImage(parts, sx / 2, sy / 2, sw / 2, sh / 2, x, y, w, h);
}

function upperArm(ctx, x, y, endX, endY, girth = 25) {
  const length = Math.hypot(endX - x, endY - y);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(Math.atan2(endY - y, endX - x));
  // Carry the painted arm around its shoulder, with the near glove over its end.
  cut(ctx, 719, 466, 98, 129, -4, -girth / 2, length + 9, girth);
  ctx.restore();
}

function paintPose(ctx, pose) {
  ctx.save();
  ctx.scale(-1, 1); // The painted face looks left; the shared shooting rig aims right.
  cut(ctx, 69, 23, 575, 762, -83, -bodyHeight + pose.lift, 166, 210 - pose.lift);
  ctx.restore();
  const c = Math.cos(pose.pitch), s = Math.sin(pose.pitch);
  upperArm(ctx, -50, -149 + pose.lift, pose.x + 4 * c, pose.y + 4 * s);
  upperArm(ctx, 49, -148 + pose.lift, pose.x + 68 * c - 18 * s, pose.y + 68 * s + 18 * c);
  ctx.save();
  ctx.translate(pose.x, pose.y);
  ctx.rotate(pose.pitch);
  cut(ctx, 714, 363, 772, 304, -2, -36, 168, 66);
  ctx.restore();
}

// A pale rim and a soft shadow keep the figures readable against timber.
function outlined(art) {
  const ctx = art.getContext('2d');
  const mask = document.createElement('canvas');
  mask.width = art.width;
  mask.height = art.height;
  const ink = mask.getContext('2d');
  ink.drawImage(art, 0, 0);
  ink.globalCompositeOperation = 'source-in';
  ink.fillStyle = '#ece0a6';
  ink.fillRect(0, 0, mask.width, mask.height);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'destination-over';
  for (const [dx, dy] of [[-1.2, -1.4], [1.1, -1], [-.8, .7]]) ctx.drawImage(mask, dx, dy);
  ink.fillStyle = '#102018';
  ink.fillRect(0, 0, mask.width, mask.height);
  ctx.filter = 'blur(2px)';
  ctx.drawImage(mask, 2, 3);
  ctx.filter = 'blur(5px)';
  ctx.drawImage(mask, 3, 5);
  return art;
}

function bake() {
  const art = document.createElement('canvas');
  art.width = cellW * columns;
  art.height = cellH * Math.ceil((rightBoot + 1) / columns);
  const ctx = art.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  for (let i = 0; i <= rightBoot; i++) {
    ctx.setTransform(scale, 0, 0, scale, (i % columns) * cellW + footX * scale,
      Math.floor(i / columns) * cellH + footY * scale);
    if (i < leftBoot) paintPose(ctx, poses[i]);
    else {
      // Overlap the tunic hem. The two boot sprites can also follow the ragdoll.
      const isLeft = i === leftBoot;
      ctx.scale(-1, 1);
      cut(ctx, isLeft ? 355 : 69, 753, isLeft ? 289 : 286, 247,
        isLeft ? -.43 : -83, -68, isLeft ? 83.43 : 82.57, 68);
    }
  }
  return outlined(art);
}

// Tradesmen share the painted body. Their dyed tunics are recoloured once, and
// what they carry is painted over it. All coordinates are the poses' own.
const INK = '#17150f';
const dyes = { shaman: [0.60, 0.42, 0.98], bomber: [0.88, 0.62, 0.22], sapper: [0.30, 0.62, 0.52], ogre: [0.42, 0.30, 0.24] };
function dyedBody(dye, lift, boots = true) {
  const canvas = document.createElement('canvas');
  canvas.width = cellW;
  canvas.height = cellH;
  const c = canvas.getContext('2d', { willReadFrequently: true });
  c.setTransform(scale, 0, 0, scale, footX * scale, footY * scale);
  c.scale(-1, 1);
  if (boots) {
    cut(c, 355, 753, 289, 247, -.43, -68, 83.43, 68);
    cut(c, 69, 753, 286, 247, -83, -68, 82.57, 68);
  }
  cut(c, 69, 23, 575, 762, -83, -bodyHeight + lift, 166, 210 - lift);
  const image = c.getImageData(0, 0, cellW, cellH), p = image.data;
  for (let i = 0; i < p.length; i += 4) {
    const r = p[i], g = p[i + 1], b = p[i + 2];
    // Rust-red cloth only: skin is green, the armour grey, the leather dull.
    const cloth = Math.min(1, Math.max(0, (r - g * 1.42) / 34)) * Math.min(1, Math.max(0, (r - b * 1.3) / 30));
    if (!cloth) continue;
    const value = Math.min(255, r * 1.25);
    p[i] += (value * dye[0] - r) * cloth;
    p[i + 1] += (value * dye[1] - g) * cloth;
    p[i + 2] += (value * dye[2] - b) * cloth;
  }
  c.putImageData(image, 0, 0);
  return canvas;
}

// Ogres are the blue-gray of wet slate where orcs are green.
function slateSkin(c, x) {
  const image = c.getImageData(x, 0, cellW, cellH), p = image.data;
  for (let i = 0; i < p.length; i += 4) {
    const r = p[i], g = p[i + 1], b = p[i + 2];
    if (g <= r * 1.04 || g <= b * 1.12) continue;
    const light = 0.35 * r + 0.65 * g;
    p[i] = light * 0.72; p[i + 1] = light * 0.86; p[i + 2] = light * 1.02;
  }
  c.putImageData(image, x, 0);
}

function path(c, points, fill, width = 4) {
  c.beginPath();
  points.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  c.closePath();
  c.fillStyle = fill;
  c.fill();
  if (!width) return;
  c.strokeStyle = INK;
  c.lineWidth = width;
  c.lineJoin = 'round';
  c.stroke();
}
function stick(c, x, y, endX, endY, width, color) {
  for (const [w, tone] of [[width + 6, INK], [width, color]]) {
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(endX, endY);
    c.lineWidth = w;
    c.lineCap = 'round';
    c.strokeStyle = tone;
    c.stroke();
  }
}
function fist(c, x, y, r = 13) {
  c.beginPath();
  c.arc(x, y, r, 0, 7);
  c.fillStyle = '#76a945';
  c.fill();
  c.lineWidth = 4;
  c.strokeStyle = INK;
  c.stroke();
  if (r < 15) return;
  // A hand this large needs its knuckles.
  c.lineWidth = 2.6;
  c.beginPath();
  for (const at of [-0.5, 0, 0.5]) { c.moveTo(x + at * r, y + r * 0.1); c.lineTo(x + at * r * 1.1, y + r * 0.72); }
  c.stroke();
}
function staff(c, x, tilt, raised) {
  c.save();
  c.translate(x, -118 - raised);
  c.rotate(tilt);
  stick(c, 0, 112, 0, -116, 9, '#7b5a39');
  path(c, [[-17, -112], [-27, -146], [-8, -132], [0, -168], [9, -132], [28, -146], [17, -112]], '#d9cfae');
  const orb = c.createRadialGradient(-5, -130, 2, 0, -124, 19);
  orb.addColorStop(0, '#fdf6ff'); orb.addColorStop(0.45, '#c48bff'); orb.addColorStop(1, '#5a2fa6');
  c.beginPath(); c.arc(0, -124, 16, 0, 7); c.fillStyle = orb; c.fill();
  c.lineWidth = 3.4; c.strokeStyle = INK; c.stroke();
  path(c, [[-6, -92], [-22, -76], [-13, -58], [-4, -76]], '#a3463a', 3);
  path(c, [[6, -92], [20, -72], [10, -56], [3, -76]], '#d5a74e', 3);
  fist(c, 0, 0);
  c.restore();
}
export function paintFirePot(c, x, y, r) {
  c.save();
  c.translate(x, y);
  c.scale(r / 26, r / 26);
  const clay = c.createRadialGradient(-9, -8, 2, 0, 2, 28);
  clay.addColorStop(0, '#e39a5e'); clay.addColorStop(0.5, '#a9552f'); clay.addColorStop(1, '#5b2a1d');
  c.beginPath(); c.ellipse(0, 3, 26, 24, 0, 0, 7); c.fillStyle = clay; c.fill();
  c.lineWidth = 4; c.strokeStyle = INK; c.stroke();
  c.fillStyle = '#d7b56b'; c.fillRect(-24, -2, 48, 5);
  path(c, [[-12, -18], [-15, -29], [15, -29], [12, -18]], '#7c4027', 3.6);
  path(c, [[-10, -29], [-15, -44], [-5, -40], [1, -58], [8, -42], [16, -46], [10, -29]], '#ff9a2e', 0);
  path(c, [[-5, -29], [-6, -38], [1, -46], [7, -37], [5, -29]], '#fff0a0', 0);
  c.restore();
}

function paintKeg(c, x, y) {
  c.save();
  c.translate(x, y);
  const wood = c.createLinearGradient(0, -34, 0, 34);
  wood.addColorStop(0, '#e2603f'); wood.addColorStop(0.5, '#b5352a'); wood.addColorStop(1, '#6d1d1c');
  path(c, [[-50, -28], [-22, -36], [22, -36], [50, -28], [54, 0], [50, 28], [22, 36], [-22, 36], [-50, 28], [-54, 0]], wood, 5);
  for (const at of [-36, 24]) path(c, [[at, -34], [at + 12, -35], [at + 12, 35], [at, 34]], '#7f8a90', 3);
  path(c, [[4, -24], [-14, 3], [-2, 3], [-8, 24], [14, -5], [2, -5]], '#ffd45e', 2.6);
  stick(c, 50, -18, 72, -40, 5, '#d8c49a');
  c.restore();
}

export function paintBoulder(c, x, y, r) {
  c.save();
  c.translate(x, y);
  c.scale(r / 30, r / 30);
  path(c, [[-30, 4], [-24, -18], [-6, -30], [16, -26], [30, -8], [27, 14], [10, 28], [-14, 26]], '#8d8f8c', 5);
  path(c, [[-24, -18], [-6, -30], [16, -26], [6, -10], [-12, -6]], '#b9bab2', 0);
  path(c, [[30, -8], [27, 14], [10, 28], [8, 6]], '#62666a', 0);
  c.restore();
}
function club(c, x, y, tilt) {
  c.save();
  c.translate(x, y);
  c.rotate(tilt);
  path(c, [[-9, 18], [-13, -40], [-27, -104], [-21, -138], [0, -148], [22, -138], [27, -104], [13, -40], [9, 18]], '#6f4a2c', 5);
  path(c, [[-9, 18], [-13, -40], [-27, -104], [-21, -138], [-8, -144], [-10, -40], [-3, 18]], '#94673f', 0);
  for (const [sx, sy, turn] of [[-26, -122, -1], [27, -112, 1], [-23, -88, -1], [22, -78, 1]]) path(c, [[sx, sy - 9], [sx + turn * 19, sy], [sx, sy + 9]], '#cfd3cf', 3);
  c.restore();
}

export const figures = ['shaman', 'shaman-cast', 'bomber', 'bomber-windup', 'bomber-throw', 'sapper', 'ogre', 'ogre-windup', 'ogre-throw'];
let figureSheet;
function bakeFigures() {
  const canvas = document.createElement('canvas');
  canvas.width = cellW * figures.length;
  canvas.height = cellH;
  const c = canvas.getContext('2d', { willReadFrequently: true });
  c.imageSmoothingQuality = 'high';
  figures.forEach((name, i) => {
    const place = () => c.setTransform(scale, 0, 0, scale, i * cellW + footX * scale, footY * scale);
    const role = name.split('-')[0], lift = name.endsWith('windup') ? 5 : 0;
    if (role === 'shaman') {
      place();
      upperArm(c, 46, -146, 72, name === 'shaman' ? -118 : -150);
    }
    c.setTransform(1, 0, 0, 1, i * cellW, 0);
    c.drawImage(dyedBody(dyes[role], lift, role !== 'sapper' && role !== 'ogre'), 0, 0);
    place();
    if (role === 'shaman') {
      // A bone necklace and a hood of feathers over the helmet.
      for (const [x, y] of [[-34, -132], [-20, -124], [-6, -121], [8, -122], [22, -127]]) path(c, [[x - 5, y], [x + 5, y], [x, y + 17]], '#efe5c6', 2.6);
      for (const [x, tilt, color] of [[-34, -0.5, '#7e55c9'], [-16, -0.22, '#d6a848'], [4, 0.05, '#7e55c9'], [23, 0.3, '#d6a848']]) {
        c.save(); c.translate(x, -252); c.rotate(tilt);
        path(c, [[-6, 4], [-10, -24], [0, -46], [9, -24], [6, 4]], color, 3.4);
        c.restore();
      }
      staff(c, 74, name === 'shaman' ? 0.05 : 0.2, name === 'shaman' ? 0 : 36);
      upperArm(c, -48, -146, -64, -98);
      fist(c, -64, -92);
    } else if (role === 'ogre') {
      // Tusks, great horns and spiked iron on the shoulders.
      for (const turn of [-1, 1]) {
        path(c, [[36 * turn, -236], [74 * turn, -246], [98 * turn, -288], [92 * turn, -240], [66 * turn, -214], [40 * turn, -212]], '#e8dab4', 4.5);
        path(c, [[17 * turn, -176], [27 * turn, -204], [32 * turn, -172]], '#f4ead0', 3);
        path(c, [[44 * turn, -168], [76 * turn, -186], [102 * turn, -160], [96 * turn, -124], [58 * turn, -128]], '#59626b', 5);
        for (const [sx, sy] of [[64, -178], [86, -174], [100, -150]]) path(c, [[(sx - 8) * turn, sy], [(sx + 9) * turn, sy - 26], [(sx + 9) * turn, sy + 4]], '#d6d9d2', 3);
      }
      for (const [x, y] of [[-34, -78], [-11, -72], [12, -72], [35, -78]]) {
        path(c, [[x - 10, y - 9], [x, y - 14], [x + 10, y - 9], [x + 7, y + 6], [x - 7, y + 6]], '#efe5c6', 3);
        c.fillStyle = INK;
        for (const eye of [-4, 4]) { c.beginPath(); c.arc(x + eye, y - 4, 2.5, 0, 7); c.fill(); }
      }
      if (name === 'ogre') {
        club(c, 92, -84, 0.22);
        upperArm(c, 64, -144, 90, -88, 42);
        upperArm(c, -64, -144, -92, -86, 42);
        fist(c, 92, -82, 20);
        fist(c, -92, -80, 20);
      } else {
        const [handX, handY] = name === 'ogre-windup' ? [-8, -262] : [104, -186];
        if (name === 'ogre-windup') paintBoulder(c, handX, handY - 34, 46);
        for (const turn of [-1, 1]) {
          upperArm(c, 62 * turn, -146, handX + 36 * turn, handY + 4, 40);
          fist(c, handX + 36 * turn, handY + 2, 19);
        }
      }
      slateSkin(c, i * cellW);
    } else if (role === 'sapper') {
      paintKeg(c, 2, -274);
      for (const side of [-1, 1]) {
        upperArm(c, 48 * side, -148, 50 * side, -244);
        fist(c, 46 * side, -246);
      }
    } else {
      // Raised arms swing from the shoulders to the pot, then follow through.
      const [handX, handY] = name === 'bomber' ? [30, -96] : name === 'bomber-windup' ? [-4, -238] : [92, -190];
      if (name !== 'bomber-throw') paintFirePot(c, handX, handY - (name === 'bomber' ? 4 : 22), name === 'bomber' ? 31 : 28);
      upperArm(c, -50, -148, handX - 26, handY + 4);
      upperArm(c, 48, -148, handX + 24, handY + 4);
      fist(c, handX - 26, handY + 4);
      fist(c, handX + 24, handY + 4);
      path(c, [[-66, -150], [-52, -160], [54, -84], [44, -72]], '#4b3626', 3);
      for (const t of [0.2, 0.45, 0.7]) paintFirePot(c, -60 + t * 110, -152 + t * 72, 9);
    }
  });
  return outlined(canvas);
}
export function drawFigure(ctx, name, unit, screenScale) {
  const i = figures.indexOf(name);
  if (figureSheet && i >= 0) drawCell(ctx, figureSheet, i, 0, unit, screenScale);
}

// Shrinking a large sheet for every orc in every frame is the most expensive
// part of a crowded fort. Each pose is reduced once per zoom step instead, and
// the screen draw then only has to trim the last fifth.
const reduced = new Map();
function drawCell(ctx, art, column, row, unit, screenScale = Infinity) {
  const step = Math.ceil(Math.log(unit * screenScale * devicePixelRatio / scale) / Math.log(1.25));
  let sx = column * cellW, sy = row * cellH, w = cellW, h = cellH;
  if (step < 0) {
    const key = (art === figureSheet ? 'f' : 'p') + column + '/' + row + '/' + step;
    w = Math.ceil(cellW * 1.25 ** step);
    h = Math.ceil(cellH * 1.25 ** step);
    let small = reduced.get(key);
    if (!small) {
      small = document.createElement('canvas');
      small.width = w;
      small.height = h;
      const c = small.getContext('2d');
      c.imageSmoothingQuality = 'high';
      c.drawImage(art, sx, sy, cellW, cellH, 0, 0, w, h);
      reduced.set(key, small);
    }
    art = small;
    sx = sy = 0;
  }
  ctx.drawImage(art, sx, sy, w, h, -footX * unit, -footY * unit, cellW * unit / scale, cellH * unit / scale);
}

// A riveted tower shield, held out toward the enemy.
export function paintShield(c) {
  const steel = c.createLinearGradient(20, 0, 98, 0);
  steel.addColorStop(0, '#98a7ae'); steel.addColorStop(0.45, '#6d7f8b'); steel.addColorStop(1, '#3d4b57');
  path(c, [[26, -186], [58, -198], [92, -186], [95, -60], [60, -20], [24, -60]], steel, 6);
  path(c, [[36, -174], [58, -183], [82, -174], [84, -66], [60, -38], [35, -66]], '#8a3a2d', 3);
  path(c, [[59, -183], [82, -174], [84, -66], [60, -38]], '#6b2b24', 0);
  path(c, [[44, -128], [60, -150], [76, -128], [70, -98], [60, -88], [50, -98]], '#e3cf98', 3);
  c.fillStyle = INK;
  for (const x of [52, 63]) { c.beginPath(); c.arc(x + 2, -121, 5, 0, 7); c.fill(); }
  c.fillStyle = '#d9e3e2';
  for (const [x, y] of [[32, -178], [87, -178], [31, -64], [89, -64], [59, -28]]) { c.beginPath(); c.arc(x, y, 3.6, 0, 7); c.fill(); }
}
export function paintRegalia(c) {
  // Horns, a gilded band and a wolf-fur mantle mark the warlord.
  path(c, [[-42, -238], [-74, -256], [-92, -300], [-66, -286], [-34, -262]], '#eee0bb');
  path(c, [[40, -238], [72, -256], [90, -300], [64, -286], [32, -262]], '#d9c594');
  path(c, [[-46, -232], [-46, -246], [-26, -240], [-14, -258], [0, -242], [14, -258], [26, -240], [46, -246], [46, -232]], '#f0bd4c');
  path(c, [[-86, -140], [-74, -168], [-40, -176], [-52, -150], [-62, -154], [-66, -134], [-76, -146]], '#8d8176');
  path(c, [[86, -140], [74, -168], [40, -176], [52, -150], [62, -154], [66, -134], [76, -146]], '#756a61');
}
export function paintCape(c, sway) {
  path(c, [[-52, -160], [40, -160], [44, -60], [10 + sway, -8], [-46 + sway, -2], [-96 + sway * 1.4, -14], [-74, -70]], '#7d1f23', 5);
  path(c, [[-52, -160], [-20, -160], [-40, -60], [-64 + sway, -4], [-96 + sway * 1.4, -14], [-74, -70]], '#a32f2c', 0);
}
// The balloon, painted on 240 by 280 with the mouth of the bag at the bottom.
export function paintBalloon(c) {
  c.save();
  c.translate(120, 130);
  const bag = new Path2D('M0-122C74-122 112-72 112-12C112 46 60 82 34 122L-34 122C-60 82-112 46-112-12C-112-72-74-122 0-122Z');
  c.fillStyle = '#cdb07c';
  c.fill(bag);
  c.save();
  c.clip(bag);
  // Gores of patched hide, dyed red one by one.
  for (const [x, w] of [[-112, 34], [-46, 32], [14, 32], [78, 36]]) {
    c.fillStyle = '#97392b';
    c.beginPath();
    c.moveTo(0, -130);
    c.bezierCurveTo(x * 1.5, -90, x * 1.3, 40, x * 0.3, 130);
    c.lineTo((x + w) * 0.3, 130);
    c.bezierCurveTo((x + w) * 1.3, 40, (x + w) * 1.5, -90, 0, -130);
    c.fill();
  }
  c.fillStyle = '#7f6a49';
  for (const [x, y, w, h, turn] of [[-74, 22, 32, 26, 0.3], [64, -66, 30, 24, -0.4], [40, 60, 24, 20, 0.2]]) {
    c.save(); c.translate(x, y); c.rotate(turn); c.fillRect(-w / 2, -h / 2, w, h);
    c.strokeStyle = '#efdcae'; c.lineWidth = 2; c.setLineDash([4, 4]); c.strokeRect(-w / 2, -h / 2, w, h);
    c.restore();
  }
  const shade = c.createRadialGradient(-38, -58, 12, 0, -10, 150);
  shade.addColorStop(0, '#fff2cc70'); shade.addColorStop(0.35, '#fff2cc00'); shade.addColorStop(0.6, '#2a120c26'); shade.addColorStop(1, '#1d0c0ac0');
  c.fillStyle = shade;
  c.fillRect(-120, -130, 240, 260);
  c.restore();
  // The horde's mark: a tusked skull.
  path(c, [[-36, -30], [-24, -58], [24, -58], [36, -30], [26, -6], [18, 14], [-18, 14], [-26, -6]], '#f2e6c4', 5);
  for (const turn of [-1, 1]) {
    path(c, [[8 * turn, -30], [26 * turn, -36], [24 * turn, -14], [11 * turn, -14]], INK, 0);
    path(c, [[12 * turn, 12], [27 * turn, -4], [30 * turn, -28], [38 * turn, -2], [22 * turn, 20]], '#f2e6c4', 4);
  }
  // Netting carries the load down to the ropes.
  c.strokeStyle = '#3b2a1c';
  c.lineWidth = 3;
  for (const y of [-74, 44]) { c.beginPath(); c.ellipse(0, y, y < 0 ? 87 : 88, 13, 0, 0.1, Math.PI - 0.1); c.stroke(); }
  c.lineWidth = 6;
  c.strokeStyle = INK;
  c.stroke(bag);
  path(c, [[-38, 112], [38, 112], [34, 128], [-34, 128]], '#5b3c26', 5);
  c.restore();
}
export function paintBasket(c) {
  path(c, [[72, 24], [168, 24], [158, 84], [82, 84]], '#96683a', 5);
  c.strokeStyle = '#5a3a1e';
  c.lineWidth = 3;
  for (let y = 38; y < 80; y += 13) { c.beginPath(); c.moveTo(76, y); c.lineTo(164, y); c.stroke(); }
  for (let x = 88; x < 160; x += 12) { c.beginPath(); c.moveTo(x, 28); c.lineTo(x + (120 - x) * 0.1, 80); c.stroke(); }
  path(c, [[66, 16], [174, 16], [172, 32], [68, 32]], '#b98850', 5);
}
// A figure for the campaign's cards, drawn from the same art as the field.
export function foePortrait(role) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 144;
  const c = canvas.getContext('2d');
  if (role === 'balloon') {
    c.translate(24, 2);
    c.scale(0.4, 0.4);
    c.save(); c.translate(0, 256); paintBasket(c); c.restore();
    paintBalloon(c);
    return canvas;
  }
  c.translate(66, 140);
  c.scale(0.44, 0.44);
  if (role === 'sapper' || role === 'ogre') {
    const size = role === 'ogre' ? 0.95 : 0.8;
    c.scale(size, size);
    for (const boot of [leftBoot, rightBoot]) drawOrcPart(c, boot, 1);
  }
  if (figures.includes(role)) drawFigure(c, role, 1);
  else {
    if (role === 'warlord') paintCape(c, 0);
    for (const part of [leftBoot, rightBoot, 0]) drawOrcPart(c, part, 1);
    if (role === 'warlord') paintRegalia(c);
    else paintShield(c);
  }
  return canvas;
}

export function prepareOrcArt() {
  return preparing ??= parts.decode().then(async () => {
    figureSheet = bakeFigures();
    const art = bake();
    sheet = typeof createImageBitmap === 'function' ? await createImageBitmap(art).catch(() => art) : art;
  }).catch((error) => { preparing = undefined; throw error; });
}

export function orcUnit(height, screenScale) {
  const tiny = Math.max(0, Math.min(1, (38 - height * screenScale) / 28));
  return height * (1.18 + .31 * tiny) / bodyHeight;
}

export function drawOrcPart(ctx, index, unit, screenScale) {
  if (sheet) drawCell(ctx, sheet, index % columns, Math.floor(index / columns), unit, screenScale);
}
export function drawOrcBoot(ctx, index, unit, screenScale) { drawOrcPart(ctx, index ? rightBoot : leftBoot, unit, screenScale); }
