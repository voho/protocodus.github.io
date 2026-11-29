import { finishSteps } from '../world/construction.js';
import * as THREE from 'three';

// Both flanks have their own UV island so the type reads correctly on either side.
const layout = {
  left: [0, 0, 2048, 240],
  right: [0, 242, 2048, 240],
  plate: [0, 488, 520, 110],
  grille: [526, 488, 362, 86],
  bumper: [1829, 488, 216, 85],
  sunstrip: [905, 488, 755, 83],
  flag: [1669, 488, 153, 82],
  bonnet: [1752, 580, 290, 225],
  roof: [0, 606, 895, 412],
  tail: [905, 580, 836, 229],
  wing: [905, 820, 836, 93],
  sidewall: [905, 924, 836, 89],
  optic: [1752, 818, 290, 190],
};
export function uvFor(zone, u, t) {
  const [x, y, w, h] = layout[zone];
  return [(x + 1 + u * (w - 2)) / 2048, 1 - (y + 1 + (1 - t) * (h - 2)) / 1024];
}
const colors = {
  subaru: ['#efef37', '#d7c322', '#1e6aca'],
  lancia: ['#102f5f', '#2e9acd', '#d93238'],
  audi: ['#2c3034', '#b8ac99', '#d4432e'],
};
function polygon(ctx, color, points) {
  ctx.fillStyle = color;
  ctx.beginPath();
  points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
  ctx.fill();
}
function label(ctx, str, x, y, size, color, weight = 800, align = 'left', italic = false) {
  ctx.font = `${italic ? 'italic ' : ''}${weight} ${size}px Arial, sans-serif`;
  ctx.textAlign = align;
  ctx.fillStyle = color;
  ctx.fillText(str, x, y);
}
function roadDust(ctx, w, h, intensity) {
  let seed = 4137;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const haze = ctx.createLinearGradient(0, h * 0.36, 0, h);
  haze.addColorStop(0, 'rgba(132,118,99,0)');
  haze.addColorStop(0.57, 'rgba(147,135,112,.03)');
  haze.addColorStop(1, 'rgba(121,106,87,' + intensity + ')');
  ctx.fillStyle = haze;
  ctx.fillRect(0, h * 0.36, w, h * 0.64);
  for (let i = 0; i < w * 1.7; i++) {
    const x = rand() * w,
      y = h * (1 - Math.pow(rand(), 2) * 0.54),
      size = 0.4 + rand() * w * 0.0016;
    ctx.fillStyle = 'rgba(111,100,79,' + (0.06 + rand() * 0.21) + ')';
    ctx.fillRect(x, y, size * (0.7 + rand()), Math.max(0.52, size * 0.42));
  }
}
function drawFlank(ctx, car, mirrored) {
  const [dark, mid, accent] = colors[car.id];
  ctx.fillStyle = car.color;
  ctx.fillRect(0, 0, 2048, 300);
  ctx.save();
  if (mirrored) {
    ctx.translate(2048, 0);
    ctx.scale(-1, 1);
  }
  if (car.id === 'subaru') {
    polygon(ctx, mid, [
      [0, 258],
      [960, 227],
      [1280, 210],
      [1660, 118],
      [2048, 43],
      [2048, 65],
      [1720, 144],
      [1340, 226],
      [1050, 244],
      [0, 275],
    ]);
    polygon(ctx, dark, [
      [740, 246],
      [1090, 214],
      [1410, 153],
      [1680, 58],
      [1895, 0],
      [2048, 0],
      [2048, 13],
      [1720, 98],
      [1430, 187],
      [1130, 230],
    ]);
    polygon(ctx, dark, [
      [1530, 115],
      [1820, 22],
      [1870, 8],
      [1825, 33],
      [1515, 143],
    ]);
  } else if (car.id === 'lancia') {
    for (const [i, color] of [dark, mid, accent, dark].entries()) {
      const d = i * 12;
      polygon(ctx, color, [
        [0, 80 + d],
        [680, 56 + d],
        [1190, 62 + d],
        [1500, 37 + d],
        [1850, 28 + d],
        [2048, 25 + d],
        [2048, 37 + d],
        [1850, 40 + d],
        [1500, 49 + d],
        [1190, 74 + d],
        [680, 68 + d],
        [0, 92 + d],
      ]);
    }
  } else {
    polygon(ctx, dark, [
      [0, 207],
      [1160, 207],
      [1365, 111],
      [1500, 61],
      [2048, 61],
      [2048, 91],
      [1510, 91],
      [1395, 130],
      [1180, 235],
      [0, 235],
    ]);
    for (const [i, color] of [mid, accent].entries()) {
      const d = i * 28;
      polygon(ctx, color, [
        [650, 264 + d],
        [1180, 240 + d],
        [1420, 137 + d],
        [1520, 104 + d],
        [2048, 104 + d],
        [2048, 127 + d],
        [1530, 127 + d],
        [1440, 163 + d],
        [1200, 267 + d],
        [650, 280 + d],
      ]);
    }
  }
  ctx.restore();

  const px = mirrored ? 2048 - 965 : 965;
  const ink = car.id === 'subaru' ? '#f6f7f3' : '#222d33';
  ctx.fillStyle = '#e4e0cf';
  ctx.fillRect(px - 123, 30, 246, 158);
  ctx.fillStyle = '#f6f4e9';
  ctx.fillRect(px - 120, 32, 240, 153);
  ctx.fillStyle = '#21282d';
  ctx.fillRect(px - 120, 32, 240, 31);
  label(ctx, 'INTERNATIONAL RALLY', px, 55, 18, '#ffffff', 800, 'center');
  label(ctx, car.number, px, 175, 127, '#182028', 900, 'center', true);

  const bx = mirrored ? 2048 - 1335 : 1335;
  label(ctx, car.make.toUpperCase(), bx, 208, 44, ink, 900, 'center', true);
  label(ctx, 'MOTORSPORT', bx, 231, 19, ink, 800, 'center');

  const fx = mirrored ? 2048 - 512 : 512;
  label(ctx, 'RALLY / TEAM', fx, 72, 18, ink, 800, 'center');
  ctx.fillStyle = ink;
  ctx.fillRect(fx - 55, 80, 110, 3);
  label(ctx, 'COMPETITION', fx, 98, 13, ink, 600, 'center');
}
export function makeLivery(car) {
  return finishSteps(makeLiverySteps(car));
}

export function* makeLiverySteps(car) {
  const canvas = document.createElement('canvas');
  canvas.width = 2048;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d');
  function beginRegion(name) {
    const [x, y, w, h] = layout[name];
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.clip();
    return [w, h];
  }
  function region(name, draw) {
    const [w, h] = beginRegion(name);
    draw(w, h);
    ctx.restore();
  }
  for (const side of ['left', 'right']) {
    beginRegion(side);
    ctx.scale(1, 0.8);
    drawFlank(ctx, car, side === 'right');
    yield;
    roadDust(ctx, 2048, 300, 0.21);
    ctx.restore();
    yield;
  }
  region('plate', (w, h) => {
    ctx.fillStyle = '#191b20';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = car.id === 'subaru' ? '#e1bd67' : '#e9e8dd';
    ctx.fillRect(6, 6, w - 12, h - 12);
    ctx.fillStyle = '#284b79';
    ctx.fillRect(6, 6, 36, h - 12);
    label(ctx, car.country, 23, 83, 21, '#fff', 800, 'center');
    label(ctx, car.plate, 278, 82, 74, '#24282b', 700, 'center');
    for (const x of [56, w - 23]) {
      ctx.fillStyle = '#77766d';
      ctx.fillRect(x, 50, 8, 6);
    }
  });
  region('grille', (w, h) => {
    ctx.fillStyle = '#171c1f';
    ctx.fillRect(0, 0, w, h);
    for (let x = -h; x < w + h; x += 10) {
      for (const d of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x + h * d, h);
        ctx.strokeStyle = d < 0 ? '#485054' : '#31383b';
        ctx.lineWidth = d < 0 ? 1.4 : 1.9;
        ctx.stroke();
      }
    }
  });
  region('bumper', (w, h) => {
    ctx.fillStyle = car.color;
    ctx.fillRect(0, 0, w, h);
    roadDust(ctx, w, h, 0.28);
  });
  region('sunstrip', (w, h) => {
    ctx.fillStyle = car.id === 'lancia' ? '#233851' : car.id === 'audi' ? '#c92d23' : '#123880';
    ctx.fillRect(0, 0, w, h);
    label(ctx, car.make.toUpperCase() + '  •  RALLY TEAM', w / 2, h * 0.75, 48, '#f2f3ed', 800, 'center', true);
  });
  region('bonnet', (w, h) => {
    ctx.fillStyle = '#f0ede1';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#242a2e';
    ctx.fillRect(0, 0, w, 0.19 * h);
    label(ctx, 'RALLY  •  COMPETITION', w * 0.5, h * 0.14, 20, '#fff', 800, 'center');
    label(ctx, car.number, w * 0.5, h * 0.9, 178, '#22282f', 900, 'center', true);
  });
  region('flag', (w, h) => {
    if (car.id === 'subaru') {
      ctx.fillStyle = '#f4f1ea';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#b51d38';
      ctx.beginPath();
      ctx.arc(w * 0.5, h * 0.5, h * 0.32, 0, 2 * Math.PI);
      ctx.fill();
      return;
    }
    const bars =
      car.id === 'lancia'
        ? ['#218b5c', '#f8f5ed', '#c54642']
        : car.id === 'audi'
          ? ['#292c30', '#c83b37', '#ebc144']
          : ['#f0ede2', '#c63147', '#f0ede2'];
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = bars[i];
      ctx.fillRect((i * w) / 3, 0, w / 3, h);
    }
  });
  region('roof', (w, h) => {
    const [a, b, c] = colors[car.id],
      ink = car.id === 'subaru' ? '#f1e54c' : '#19242e';
    if (car.id === 'lancia') {
      for (const [i, col] of [a, b, c, a].entries()) {
        const x = 94 + i * 19;
        polygon(ctx, col, [
          [x, 0],
          [x + 14, 0],
          [x + 83, h],
          [x + 63, h],
        ]);
      }
    } else {
      for (const [i, col] of [a, b, c].entries()) {
        const x = 58 + i * 21;
        polygon(ctx, col, [
          [x, 0],
          [x + 16, 0],
          [x + 102, h],
          [x + 79, h],
        ]);
      }
    }
    ctx.fillStyle = '#f6f3e7';
    ctx.beginPath();
    ctx.roundRect(w * 0.4, h * 0.105, w * 0.44, h * 0.795, 9);
    ctx.fill();
    label(ctx, car.number, w * 0.616, h * 0.79, h * 0.72, '#202832', 900, 'center', true);
    ctx.fillStyle = ink;
    ctx.fillRect(w * 0.86, h * 0.13, w * 0.012, h * 0.75);
  });
  region('wing', (w, h) => {
    const title = car.id === 'lancia' ? 'LANCIA  CORSE' : car.id === 'audi' ? 'quattro' : 'SUBARU';
    label(
      ctx,
      title,
      w * 0.5,
      h * 0.84,
      Math.round(h * 0.9),
      car.id === 'lancia' ? '#1c2a3b' : '#edf0e5',
      900,
      'center',
      true,
    );
  });
  region('tail', (w, h) => {
    const [a, b, c] = colors[car.id];
    if (car.id === 'lancia')
      for (const [i, col] of [a, b, c, a].entries()) {
        ctx.fillStyle = col;
        ctx.fillRect(0, 19 + i * 9, w, 9);
      }
    if (car.id === 'audi') {
      label(ctx, 'Audi', w * 0.08, h * 0.78, 42, '#e9e8dc', 700);
      for (let i = 0; i < 4; i++) {
        ctx.strokeStyle = '#d4d8d5';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.ellipse(w * 0.5 + (i - 1.5) * 19, h * 0.74, 16, 13, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    } else if (car.id === 'subaru') label(ctx, 'S U B A R U', w * 0.5, h * 0.4, 40, '#dde6e8', 700, 'center');
    if (car.id === 'lancia') {
      for (const [x, title] of [
        [w * 0.04, 'LANCIA'],
        [w * 0.76, 'integrale'],
      ]) {
        ctx.fillStyle = '#272d30';
        ctx.fillRect(x, h * 0.78, w * 0.19, h * 0.16);
        label(ctx, title, x + w * 0.095, h * 0.903, 24, '#e9e8de', 700, 'center', true);
      }
    } else label(ctx, car.rearLabel, w * 0.93, h * 0.83, 28, '#d9dcda', 760, 'right', true);
  });
  region('sidewall', (w, h) => {
    for (const [x, title] of [
      [0.23, 'RALLY SPORT'],
      [0.73, 'TARMAC  •  RADIAL'],
    ]) {
      label(ctx, title, w * x, h * 0.68, h * 0.56, '#58595a', 800, 'center', true);
    }
    ctx.fillStyle = '#404141';
    ctx.fillRect(0, h * 0.05, w, 2);
    ctx.fillRect(0, h * 0.92, w, 2);
  });
  region('optic', (w, h) => {
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    for (const [k, col] of [
      [0, '#646668'],
      [0.13, '#c2c6bf'],
      [0.29, '#eeeeea'],
      [0.44, '#9b9f9a'],
      [0.65, '#faf4e7'],
      [0.84, '#c2beb6'],
      [1, '#858988'],
    ])
      bg.addColorStop(k, col);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 12)
      for (let x = 0; x < w; x += 14) {
        const xx = x + ((y / 12) % 2) * 5;
        polygon(ctx, 'rgba(255,255,248,.29)', [
          [xx + 1, y + 10],
          [xx + 7, y + 2],
          [xx + 12, y + 9],
        ]);
        ctx.fillStyle = 'rgba(41,41,42,.20)';
        ctx.fillRect(xx, y, 1, 9);
        ctx.fillRect(xx, y + 10, 12, 2);
      }
  });
  const atlas = new THREE.CanvasTexture(canvas);
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.anisotropy = 4;
  return atlas;
}
