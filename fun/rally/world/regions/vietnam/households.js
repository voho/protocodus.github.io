import { resident, shopSign } from '../../architecture/neighbours.js';
import { hash } from '../../geology/surface.js';
import { models } from './models.js';
import { dressKiosk } from './stalls.js';

// All positions are relative to the actual porch, landing or gallery floor.
// In the upper villages the ground drops by several metres across a house.
const shirts = [0x38596f, 0x984143, 0x50687c, 0x284339, 0xd7b563, 0x414764, 0xe7d9b8];
const indigo = [0xfaffe9, 0x9abdb2, 0xffb788, 0xb4e3ff];

function sit(c, f, shirt, seat = 0xac2723) {
  f.model(models.stool, { seat });
  resident(c, f, 'sit', { shirt });
}

function panel(c, f, text, w, h, back, ink = 0xfff1b3) {
  f.box('plain', 0x4b4842, 0, 0, -.048, w+.05, h+.045, .087);
  shopSign(c, f, text, w, h, { ink, back, style: 'sans', rule: false });
}

function kettle(f) {
  f.rod('metal', 0xb4a997, [0,0,0], [0,.148,0], .087, .069, 10);
  f.rod('metal', 0xd0c8b9, [0,.149,0], [0,.17,0], .075, .029, 10);
  f.rod('plain', 0x342820, [0,.17,0], [0,.191,0], .023, .017, 8);
  f.rod('metal', 0xafa99c, [.065,.042,0], [.149,.164,0], .025, .014, 8);
  f.rod('plain', 0x382a23, [-.041,.033,0], [-.128,.034,0], .015, .015, 6);
  f.rod('plain', 0x382a23, [-.128,.034,0], [-.054,.133,0], .014, .014, 6);
}

function jar(f, colour) {
  const size = [.147, .263, .242, .139, .149], height = [0,.25,.47,.585,.622];
  for (let i = 1; i < size.length; i++) f.rod('plain', colour, [0,height[i-1],0], [0,height[i],0],
    size[i-1],size[i],10,120,i === 4 ? 0x392215 : colour);
  f.rod('plain', 0xb49051, [0,.51,0], [0,.53,0], .211, .198, 10, 110);
}

function riceTray(f, colour) {
  f.rod('plain', 0xaf773c, [0,0,0], [0,.042,0], .384, .409, 15, 135, 0xc98b47);
  f.rod('plain', colour, [0,.043,0], [0,.068,0], .388, .275, 14);
  for (let i = 0; i < 13; i++) {
    const x = .068*Math.sqrt(i)*Math.sin(i*2.4), z = .076*Math.sqrt(i)*Math.cos(i*2.4);
    f.rod('plain', i%3 ? colour : 0xf3cb72, [x,.067,z], [x+.015,.075,z+.007], .028,.009,4,95);
  }
}

// Coffee filters or rice bowls and chopsticks between the stools.
function tea(c, f, i, coffee) {
  f.box('plain', 0x2d6798, 0, .626, 0, .777, .058, .568);
  for (const x of [-.314,.314])
    for (const z of [-.21,.21]) f.box('plain', 0x22547c, x, .303, z, .052, .606, .046);
  kettle(f.at(.051,.657,-.057,.42,110));
  for (const s of [-1, 1]) {
    const place = f.at(s*.721,0,s*.029,-s*1.27);
    if (i !== 1 || s < 0) sit(c, place, shirts[i + (s < 0 ? 1 : 3)], i === 1 ? 0x376b8c : 0xbb3324);
    else place.model(models.stool, { seat: 0x376b8c });
    const cup = f.at(s*.248,.659,.084,0,110);
    cup.rod('plain', 0xece7c9, [0,0,0], [0,.073,0], .038, .064, 9, 110, coffee ? 0x49301c : 0xddd190);
    if (coffee) cup.rod('metal', 0xc5c4ba, [0,.075,0], [0,.131,0], .058,.06,8);
    else for (const z of [.078,.092])
      cup.rod('plain', 0xb66e35, [-.12,.071,z], [.12,.071,z], .003,.004,4);
  }
}

// Each kiosk has a different trade. Keep the centre of its steps free,
// including the approach from the road to the repair stand.
const shops = [
  [1236, 'CÀ PHÊ LÌM MÔNG', 'CÀ PHÊ', 0x902a18, 0x4f8286, 0x1d5792],
  [1690, 'XÔI NGŨ SẮC', 'XÔI', 0x23674c, 0x788791, 0xad251d],
  [2064, 'PHỞ BÒ • CƠM BÌNH DÂN', 'PHỞ BÒ', 0xab3022, 0x72594d, 0x315142],
  [4040, 'SỬA XE MÁY', 'VÁ SĂM', 0x225484, 0x326879, 0xc22b21],
  [4770, 'CHỢ KHAU PHẠ', 'MẬT ONG', 0x986025, 0xa55634, 0x394b60],
];

export const kioskRoof = d => shops.find(([station]) => station === d)[4];

function repair(f) {
  f.box('metal', 0x9d2822, 0, .408, 0, 1.15, .81, .59);
  for (let j = 0; j < 5; j++) f.box('metal', 0x4c4845, 0,.19+.128*j,.302,.92,.026,.031);
  f.box('plain', 0x353b38, 0,.825,0,1.22,.051,.63);
  for (const [x, h] of [[-.36,.19],[-.194,.264],[.192,.21]]) {
    f.box('plain', x<-.25 ? 0xcda333 : 0x3f4c6a, x,.854+h/2,0,.117,h,.093);
    f.rod('plain', 0xa3341d, [x,.85+h,0], [x,.88+h,0], .025, .024, 6);
  }
  for (let t = 0; t < 4; t++) {
    const x = .939 + Math.sin(t*23)*.035, z = t*.024;
    for (let i = 0; i < 16; i++) {
      const p = a => [x+.272*Math.sin(a), .045+t*.093, z+.272*Math.cos(a)];
      f.rod('plain', 0x272829, p(i*Math.PI/8), p((i+1)*Math.PI/8), .047, .047, 5, 130);
    }
  }
}

export function kiosk(c, f, d) {
  const i = shops.findIndex(([station]) => station === d);
  const [, name, side, trim, , bike] = shops[i], shop = f.at(0,.044,0,0,185);
  f.model(models.market, { trim, fabric: [0xffedda, 0xe7d1f6, 0xfff0ce, 0xd7f2eb, 0xffffff][i] });
  const w = [4.57,3.55,5.62,3.83,4.14][i];
  const sign = f.at(0, 2.563, 3.969);
  panel(c, sign, name, w, .532, trim);
  for (const s of [-1,1]) {
    sign.box('metal', 0x8c9996, s*w*.387, -.203, -.064, .06, .562, .045);
    const x = s*3.149;
    if (i !== 0 || s < 0) panel(c, f.at(x, 1.652, 3.936, s*.78), side, .916,.308,0xf3db87,trim);
  }
  const moped = shop.at(-1.972, 0, i%2 ? 2.515 : 2.224, [.31,2.52,3.32,-.598,.64][i]);
  if (d !== 2064 && d !== 1690) moped.model(models.bike, { bike });
  dressKiosk(c, f, shop, d);
  if (d === 4040) {
    repair(shop.at(.849,0,1.931,-.08));
    shop.at(1.09,0,3.155,.124).model(models.bike, { bike: 0x28529b });
    resident(c, shop.at(-.67,0,1.723,.423), 'stand', { shirt: 0x3b5281 });
    sit(c, shop.at(-2.54,0,3.504,.319), 0x698664);
  } else {
    if (i === 1 || i === 4) {
      f.at(.071,0,0).model(models.fruit);
      shop.model(models.shelves);
    }
    if (i === 4) {
      riceTray(shop.at(-1.887,0,3.552), 0xeab347);
      shop.at(-2.677,0,3.415).model(models.basket);
    } else {
      if (i) shop.at(-1.244,0,1.168,.12).model(models.counter, { trim });
      if (i) resident(c, shop.at(i === 1 ? -1.411 : -1.75, 0, i === 1 ? 2.634 : 2.621, .39), 'stand', { shirt: shirts[i] });
      tea(c, shop.at(.947,0,2.936,.108*i), i, i === 0);
    }
  }
}

export function platform(c, f, d) {
  const i = Math.floor(d / 4) % 7;
  const g = f.at(0,2.29,3.243,0,165);
  yard(c, f, d);
  const clothX = d % 3 === 0 ? -1.473 : d % 5 === 0 ? -.721 : 1.007;
  g.at(clothX,.757,.758).model(models.indigo, { dye: indigo[d%4] });
  if (i === 2 || d === 1100 || d === 2030)
    g.at(clothX-.866,.747,.764).model(models.indigo, { dye: indigo[(d+1)%4] }, .74);
  if (d % 3) resident(c, g.at(-3.825,0,-.116,.348), 'stand', { shirt: shirts[i] });
  else sit(c, g.at(-3.787,0,-.28,.448), shirts[i], 0x295970);
  if (d === 1100 || d === 1166 || d === 1660 || d === 1760 || d === 2030)
    resident(c, g.at(.677,0,-.155,-.497), 'stand', { shirt: shirts[(i+2)%7] });
  if (d === 1136 || d === 1334 || d === 1990) {
    panel(c, g.at(-3.713,.472,.882), d === 1136 ? 'NHÀ SÀN' : 'NHÀ NGHỈ', 1.636,.429,0x71412c);
  }
  if (i % 3) jar(g.at(-4.536,0,.123), i%2 ? 0x92532c : 0x4f3d37);
  else riceTray(g.at(-4.523,0,-.126),0xc29644);
  g.at(4.244,0,-.223,.43).model(models.basket);
  if (i !== 1) g.at(4.531,1.934,.386).model(models.maize, {}, .716);
  // A work shelf is fixed to the two front stilts. Keep the centre open
  // beneath the house on the deeper banks.
  const ledge = f.at(-1.25, .852, 3.58, 0, 152);
  ledge.box('boards', 0x986638, 0,-.051,0,2.581,.101,.748);
  for (const x of [-1.24,1.24]) ledge.rod('boards',0x835530,[x,-.44,.32],[x,-.09,-.24],.042,.042);
  if (i % 2) {
    jar(ledge.at(-.795,0,-.04),0x6a462c);
    jar(ledge.at(-.191,0,.02),0x635244);
    ledge.at(.637,0,0).model(models.basket);
  } else riceTray(ledge.at(0,0,0),0xe2b654);
}

export function plankHouse(c, f, d) {
  const i = [34,66,118,742,2240,2990,3560,4090,4800].indexOf(d);
  const sill = f.at(0,.053,3.127,0,160);
  // Fill the low patch in front of the centre door. On the high side the
  // path rises sharply back to the road beyond the foot of the step.
  const length = d === 3560 || d === 4800 ? 1.517 : d === 4090 ? 0.742 : 0.562;
  f.box('rubble', 0xc4ad89, 0, -0.668, 3.559 + length / 2, 1.883, 1.346, length, 264);
  f.box('stone', 0xdbc69e, 0, -0.003, 3.579 + length / 2, 1.912, 0.086, length, 264);
  if (d === 2990) {
    for (let i = 0; i < 5; i++)
      f.box('stone', 0xbcab8b, 0, -0.671 - i * 0.174, 4.289 + i * 0.303, 1.973, 1.074, 0.323, 236);
  }
  for (const x of (i%2 ? [-2.071,2.26] : [-4.12,-2.047,4.151]))
    sill.at(x,2.151,.034).model(models.maize, {}, .812 + .2*hash(i,x,8));
  // A sandstone ledge continues the narrow front sill. Tea, stored grain
  // and a scooter all have support even when the path drops to one side.
  const porch = f.at(3.087,.052,4.066,0,174);
  const low = Math.min(-.676, porch.ground(1.976,.921)-.26, porch.ground(-1.951,.92)-.26);
  porch.box('stone', 0xc2b59b, 0,low/2-.012,0,3.93,-low,1.894);
  porch.reserve(0,0,1.982,.954,true).cutHeight = f.map([0,-.1,0]).y;
  if (i === 0 || i === 4 || i === 5 || i === 7) {
    porch.at(.635,0,.05,.22+i%2*2.68).model(models.bike, { bike: [0x782a23,0x306698,0x313234][i%3] });
    sit(c, porch.at(-1.009,0,.106,.23), shirts[i%7]);
  } else if (i === 2 || i === 6) {
    tea(c, porch.at(-.127,0,.141), 1, false);
    porch.at(1.397,0,.046).model(models.basket);
  } else {
    jar(porch.at(1.428,0,-.022),0x955734);
    riceTray(porch.at(-.249,0,.356),0xb96634);
    porch.at(.767,0,.114,-.845).model(models.basket);
    sit(c, porch.at(-1.22,0,.101,.516), shirts[i%7]);
  }
  if (i%3 === 0) {
    sill.rod('boards',0xac8049,[-2.25,1.741,.397],[-.912,1.741,.397],.023,.022,6);
    sill.at(-1.58,1.754,.397).model(models.indigo,{ dye: indigo[i%4] });
  } else sill.at(-1.221,0,.078).model(models.basket);
}

export function shelter(c, f, d) {
  f.at(-.733,.805,.283,.584).model(models.basket);
  if (d === 380 || d === 860 || d === 3420)
    riceTray(f.at(.562,.803,.427), 0xe1b754);
  else {
    // A seat on the front edge, with legs hanging clear of the floor.
    resident(c, f.at(.547,.35,1.187,.09), 'sit', { shirt: shirts[d%7] });
  }
}

// The timber strings are supported at the foot even on the downhill
// plots. Some families have extended one banister in smooth bamboo.
function yard(c, f, d) {
  const apron = f.at(2.5, 0, 6.176, 0, 201);
  apron.box('rubble', 0xb4a080, 0, -0.458, 0, 1.749, 0.898, 0.732);
  apron.box('stone', 0xd1bb93, 0, -0.031, 0, 1.791, 0.091, 0.759);
  if (d === 1136 || d === 1760)
    apron.box('stone', 0xcab08c, 0, -0.487, 0.539, 1.818, 0.702, 0.351);
  if ([1100, 1136, 1290, 1660, 1990, 2030].includes(d)) {
    const x = d === 1290 || d === 1660 ? -0.692 : 0.692;
    apron.rod('boards', 0x946735, [x, -0.01, -0.09], [x, 1.009, -0.09], 0.056, 0.041, 6);
    apron.rod('boards', 0x946735, [x, 2.109, -2.13], [x, 3.061, -2.13], 0.052, 0.038, 6);
    apron.rod('boards', 0xbb8b55, [x, 0.961, -0.09], [x, 3.026, -2.13], 0.044, 0.049, 6);
  }

  // At the guesthouses the left bay is open to a parked bike. Timber
  // boards span two stone runners and sit below the woodpile shelf.
  if (![1136, 1290, 1716, 2030].includes(d)) return;
  const bay = f.at(-3.758, d === 2030 ? -0.013 : 0.024, 4.469, 0, 174);
  for (const x of [-0.784, 0.778]) bay.box('stone', 0xb29978, x, -0.299, 0, 0.211, 0.481, 1.386);
  for (let i = 0; i < 7; i++)
    bay.box('boards', i % 3 ? 0x96693f : 0xb8895b, 0, -0.042, (i - 3) * 0.197, 2.353, 0.084, 0.191);
  const turn = d === 1290 || d === 1136 ? -0.292 : 2.759;
  bay.at(0, 0, 0, turn).model(models.bike, { bike: d === 1136 ? 0x9e251d : d === 2030 ? 0x275383 : 0x658583 });
  if (d === 1716) {
    const visitor = f.at(-4.591, 0, 5.727, 1.372);
    resident(c, visitor, 'stand', { onSoil: true, shirt: 0xb95c42 });
  }
}
