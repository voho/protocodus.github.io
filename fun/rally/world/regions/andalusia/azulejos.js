import * as THREE from 'three';

// Hand-painted porcelain numbers and ornamental tiles, all on the same
// small sheet. Reserve the last six motifs for the shopfronts.
const ink = ['#2b4770', '#295965', '#284577', '#305f56', '#70402d'];
const glaze = ['#faf1d8', '#e8eada', '#fdfbf1'];

function petal(g, x, y, angle, r, fill) {
  g.save();
  g.translate(x, y);
  g.rotate(angle);
  g.fillStyle = fill;
  g.beginPath();
  g.moveTo(0, 0);
  g.quadraticCurveTo(-0.49 * r, -0.5 * r, 0, -r);
  g.quadraticCurveTo(0.49 * r, -0.51 * r, 0, 0);
  g.fill();
  g.restore();
}

function paint(g, i) {
  const navy = ink[i % ink.length], pale = glaze[i % glaze.length];
  g.fillStyle = pale;
  g.fillRect(0, 0, 64, 64);
  g.strokeStyle = navy;
  g.lineWidth = 3;
  g.strokeRect(4.5, 4.5, 55, 55);
  g.lineWidth = 1;
  g.strokeRect(8.5, 8.5, 47, 47);
  for (let j = 0; j < 4; j++) {
    g.save();
    g.translate(32, 32);
    g.rotate(Math.PI * j / 2);
    petal(g, -24, -23, 2.44, 12, navy);
    petal(g, -21, -22, 1.63, 12, '#d08a31');
    if (i >= 58) {
      petal(g, 0, 0, 0, 27, navy);
      petal(g, 0, 0, 0.785, 20, '#da8a2c');
      petal(g, 0, -4, 0, 13, '#afc2b1');
    }
    g.restore();
  }
  if (i < 58) {
    g.font = 'bold 31px Georgia, serif';
    g.textBaseline = 'middle';
    g.textAlign = 'center';
    g.fillStyle = navy;
    g.fillText(String(i + 1), 32, 33, 38);
  }
}

// A hand-painted tile panel, based on the skyline seen from the road
// below Zahara. Porcelain houses rise above the lake towards the keep.
function landscape(g) {
  const shape = (fill, ...points) => {
    g.beginPath();
    for (const [x, y] of points) g.lineTo(x, y);
    g.closePath();
    g.fillStyle = fill;
    g.fill();
  };
  const navy = '#193c67', terracotta = '#b04d28', ivory = '#fff8dd', gold = '#e9a94c';
  const sky = g.createLinearGradient(0, 0, 0, 173);
  sky.addColorStop(0, '#85bfd3');
  sky.addColorStop(1, '#fff0bd');
  g.fillStyle = sky;
  g.fillRect(0, 0, 512, 256);
  g.fillStyle = gold;
  g.beginPath();
  g.arc(414, 74, 34, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = ivory;
  for (const [x, y, w] of [[48, 101, 105], [138, 106, 59], [322, 69, 92], [348, 63, 48], [384, 82, 71]])
    g.fillRect(x, y, w, 3);
  shape('#7596ad', [0, 160], [92, 113], [148, 129], [223, 81], [342, 110], [365, 103],
    [396, 114], [450, 82], [512, 121], [512, 214], [0, 214]);
  shape('#476e78', [0, 164], [57, 134], [169, 148], [251, 121], [328, 145], [419, 119], [512, 135], [512, 184], [0, 184]);
  shape('#53a4ab', [0, 163], [512, 152], [512, 256], [0, 256]);
  shape('#357f99', [0, 177], [384, 183], [218, 196], [512, 213], [512, 256], [0, 256]);
  g.fillStyle = ivory;
  for (const [x, y, w] of [[91, 187, 83], [193, 221, 88], [148, 217, 63], [361, 175, 96], [303, 182, 91], [18, 164, 47]]) g.fillRect(x, y, w, 2);
  shape(navy, [33, 187], [193, 107], [237, 96], [253, 54], [276, 54], [299, 112], [381, 160], [439, 195], [226, 186], [154, 172]);
  shape('#ae7447', [116, 166], [209, 99], [234, 103], [254, 53], [274, 53], [257, 65], [243, 116], [287, 146], [291, 181]);
  g.fillStyle = navy;
  g.fillRect(250, 33, 27, 24);
  g.fillStyle = '#d7ac68';
  g.fillRect(250, 33, 18, 20);
  g.fillStyle = navy;
  g.fillRect(255, 40, 4, 8);
  for (let i = 0; i < 10; i++) {
    const n = i < 5 ? i + 2 : 12 - i;
    for (let j = 0; j < n; j++) {
      const x = 170 + i * 19 + 6 * Math.sin(i + j * 2.7), y = 116 - 5 * n + 15 * j;
      if (i > 3 && i < 8 && j < 2) continue;
      g.fillStyle = '#72a6aa';
      g.fillRect(x, y, 23, 24);
      g.fillStyle = j % 3 ? ivory : '#f6e1bb';
      g.fillRect(x, y, 17, 24);
      g.fillStyle = navy;
      g.fillRect(x + 4, y + 6, 4, 6);
      g.fillRect(x + 11, y + 6, 3, 6);
      shape(i % 3 ? terracotta : gold, [x - 3, y], [x + 3, y - 5], [x + 17, y - 5], [x + 24, y]);
    }
  }
  g.fillStyle = ivory;
  g.fillRect(207, 100, 19, 51);
  g.fillStyle = terracotta;
  g.fillRect(204, 111, 25, 4);
  g.fillRect(204, 100, 25, 3);
  shape(gold, [204, 100], [216, 85], [229, 100]);
  g.fillStyle = navy;
  for (const x of [211, 218]) g.fillRect(x, 104, 4, 6);
  shape('#526b4c', [0, 165], [84, 177], [174, 166], [220, 207], [304, 194], [395, 178], [512, 159], [512, 256], [0, 256]);
  shape(navy, [0, 184], [141, 197], [230, 233], [376, 209], [512, 180], [512, 256], [0, 256]);
  for (const [x, y, height] of [[54, 203, 78], [77, 208, 54], [140, 191, 55], [405, 224, 85], [458, 201, 49]]) {
    g.fillStyle = navy;
    g.beginPath();
    g.ellipse(x, y - height / 2, 8, height / 2, 0, 0, 2 * Math.PI);
    g.fill();
  }
  g.fillStyle = navy;
  g.font = 'bold 44px Georgia, serif';
  g.textAlign = 'left';
  g.textBaseline = 'alphabetic';
  g.fillText('ZAHARA', 30, 82, 197);
}

function panel(g, top, label) {
  const height = label ? 128 : 256;
  g.setTransform(1, 0, 0, 1, 0, top);
  if (!label) landscape(g);
  else {
    g.fillStyle = '#fff8e6';
    g.fillRect(0, 0, 512, 128);
    g.fillStyle = ink[0];
    g.font = 'bold italic 56px Georgia, serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(label, 256, 65, 364);
    for (const x of [45, 467]) for (let i = 0; i < 8; i++) petal(g, x, 64, i * Math.PI / 4, 23, i % 2 ? ink[0] : '#cb842d');
  }
  for (const [width, colour] of [[33, ink[2]], [24, '#fff3cb'], [16, ink[0]], [10, '#daa045']]) {
    g.strokeStyle = colour;
    g.lineWidth = width;
    g.strokeRect(0, 0, 512, height);
  }
  g.fillStyle = '#613d292d';
  for (let x = 31; x < 510; x += 32) g.fillRect(x, 0, 1, height);
  for (let y = 31; y < height; y += 32) g.fillRect(0, y, 512, 1);
}

export function azulejos(c, set) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 1024;
  const g = canvas.getContext('2d');
  for (let i = 0; i < 64; i++) {
    g.setTransform(1, 0, 0, 1, (i % 8) * 64, (i >> 3) * 64);
    paint(g, i);
  }
  panel(g, 512);
  panel(g, 768, 'Plaza del Rey');
  panel(g, 896, 'Zahara de la Sierra');
  const mat = set.material('azulejo');
  mat.map = c.ownTexture(new THREE.CanvasTexture(canvas));
  mat.map.colorSpace = THREE.SRGBColorSpace;
  mat.map.anisotropy = 4;
  const image = (f, u, h, v, w, height, x, y, sx, sy, range) => {
    const left = u - w / 2, right = u + w / 2, low = h - height / 2, high = h + height / 2;
    const a = (x + 2) / 512, b = (x + sx - 2) / 512, lo = 1 - (y + sy - 2) / 1024, hi = 1 - (y + 2) / 1024;
    f.surface('azulejo', 0xffffff,
      [[left, low, v], [right, low, v], [right, high, v], [left, high, v]],
      [[a, lo], [b, lo], [b, hi], [a, hi]], range);
  };
  const tile = (f, u, h, v, n, size) => {
    const i = n - 1;
    image(f, u, h, v, size, size, (i % 8) * 64, (i >> 3) * 64, 64, 64, 170);
  };
  const mural = (f, n, width) => {
    const height = width / (n ? 4 : 2);
    f.box('stone', 0xf3ddad, 0, 0, 0.029, width + 0.109, height + 0.101, 0.107);
    image(f, 0, 0, 0.091, width, height, 0, [512, 768, 896][n], 512, n ? 128 : 256, 280);
  };
  return { tile, mural };
}
