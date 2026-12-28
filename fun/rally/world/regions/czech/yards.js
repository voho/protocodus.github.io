import { frontBays } from '../../architecture/buildings.js';
import { bicycle } from '../../architecture/bicycle.js';
import { cafeTable, parkCar, resident, shopSign } from '../../architecture/neighbours.js';
import { models } from './models.js';

// Follow the village and outlying lots in sites.js. The two sides of a
// frontage are independent. The middle stays open from the gate to the door.
const homes = [
  { cycle: 0x346d6e, bench: 2, hedge: -1 },                    // 26
  { market: 'JABLKA', watch: 1 },                              // 51
  { shop: 'CUKRÁRNA', shade: 0xad3543, window: -1, car: -1, paint: 0x477470 },
  { laundry: 0xd7d9de, barrow: 0x557775 },
  { cycle: 0x99432c, hedge: -1, window: 1 },
  { shop: 'HOSTINEC U SKÁLY', pub: true, gallery: true, shade: 0x287449 }, // 149
  { bench: 1, market: 'MED', car: 1, paint: 0xc3b89e, estate: true },
  { laundry: 0xfff0cc, watch: -1, reverse: true },
  { churn: true, bench: 1, window: 1, car: -1, paint: 0x743937 },
  { barrow: 0x51795e, cycle: 0x354854, hedge: 1 },
  { fruit: 0xadc663, watch: -1, churn: true },                 // 365
  { bench: 0, fruit: 0x9faf45, cycle: 0xa26454, hedge: 1 },    // 499
  { market: 'MOŠT', car: 1, paint: 0x777e84, estate: true },
  { cycle: 0xbb7437, churn: true, hedge: -1 },
  { bench: 2, barrow: 0x927c56 },
  { laundry: 0xffedd7, reverse: true, cycle: 0x256769, car: -1, paint: 0x284058 },
  { window: -1, bench: 1, fruit: 0xf6c840, hedge: -1 },       // 3276
  { barrow: 0xb15b3b, watch: 1, churn: true },
  { window: 1, cycle: 0x794634 },
  { shop: 'Kavárna Na návsi', shade: 0x365482, watch: -1 },
  { fruit: 0xc4d83e, churn: true, watch: -1, car: 1, paint: 0xbcd3dc },
  { bench: 2, fruit: 0xc83a1e, hedge: -1 },
  { gallery: true, cycle: 0x294058, car: 1, paint: 0x394b38, estate: true },
  { bench: 0, barrow: 0xa6643f, churn: true },
  { market: 'DOMÁCÍ MED', watch: -1, hedge: 1 },
  { cycle: 0x34716c, window: 1, car: -1, paint: 0xbb8b2a },
  { shop: 'PENZION U LÍPY', pub: true, shade: 0x992d21, window: -1 },
  { bench: 1, barrow: 0x50684c, hedge: -1 },                  // 3775
];

export const household = (address) => homes[address];

function panel(c, f, text, w, h, back, style) {
  f.box('paintedWood', 0x5e4937, 0, 0, -.048, w + .066, h + .07, .083);
  shopSign(c, f, text, w, h, { back, style, ink: 0xffedc4 });
}

// A two-sided sign on a wrought-iron bracket, legible from either approach.
function hangingSign(c, f, text, colour) {
  f.box('metal', 0x453e32, 0, 0, .66, .065, .053, 1.53);
  f.rod('metal', 0x514433, [0, -.49, 0], [0, 0, .58], .032, .027, 6);
  for (const z of [.58, 1.205])
    f.rod('metal', 0x594939, [0, 0, z], [0, -.23, z], .016, .017, 5);
  f.box('paintedWood', 0x5e4937, 0, -.44, .89, .093, .52, .94);
  for (const side of [-1, 1])
    shopSign(c, f.at(side * .049, -.44, .89, side * Math.PI / 2), text, .881, .461, { back: colour });
}

function terrace(c, f, w, home) {
  const { shop, pub, shade, gallery } = home, half = w * .5 - .32;
  // The hostinec has a covered gallery. Mount its lettering on the rail,
  // clear of the upper casements and the diagonal timber braces.
  const z = gallery ? 1.53 : .184;
  panel(c, f.at(0, gallery ? 3.35 : 2.69, z), shop, Math.min(5.3, .31 * shop.length + .89), .55,
    shade, shop.startsWith('Kav') ? 'italic' : 'serif');
  hangingSign(c, f.at(gallery ? -half + .32 : half - .32, 3.01, .01), pub ? 'PIVO' : 'KÁVA', shade);
  for (const s of [-1, 1]) {
    const x = s * (half + 1.43) / 2;
    const floor = f.at(x, -.065, 1.55);
    floor.box('paving', 0xcebd9f, 0, -.256, 0, half - 1.43, .512, 2.83);
    floor.box('stone', 0xd8c6a9, 0, -.12, 1.46, half - 1.35, .246, .165);
    const table = floor.at(0, .003, gallery ? .36 : s * .13, s * .115);
    cafeTable(c, table, {
      colour: shade, shade: !gallery && (s < 0 || pub), people: s < 0 || gallery ? 2 : 1,
      drink: pub ? 'beer' : 'coffee',
    });
    // Sandstone gate pillars and low returns with a coping and a flower pot.
    const edge = f.at(s * (half - .28), -.12, 3.37);
    edge.box('stone', 0xc9bca6, 0, .3, 0, .48, 1.34, .46);
    edge.box('stone', 0xe7d9c2, 0, .996, 0, .59, .102, .55);
    edge.rod('plain', 0xaf5734, [0, 1.04, 0], [0, 1.29, 0], .136, .214, 10, 125);
    edge.rod('plain', 0x657432, [0, 1.29, 0], [0, 1.5, 0], .216, .129, 8, 125);
    for (let j = 0; j < 5; j++) {
      const px = .15 * Math.cos(j * 1.26), pz = .15 * Math.sin(j * 1.26);
      edge.rod('plain', j % 3 ? 0xd6493a : 0xf2bd91, [px, 1.43, pz], [px, 1.51, pz], .066, .04, 6, 105);
    }
    f.reserve(x, 2.02, (half - 1.12) / 2, 1.78);
  }
  // Easel chalkboard angled to the approach, with room to pass behind it.
  const board = f.at(2.07, f.ground(2.07, 3.36), 3.36, -.43);
  for (const s of [-1, 1])
    for (const leg of [-1, 1])
      board.rod('plain', 0x835639, [s*.43, -.095, leg*.27], [s*.43, 1.13, 0], .029, .028, 5);
  board.box('plain', 0x202c27, 0, .652, .165, .84, .854, .055);
  const items = pub ? ['PIVO', 'GULÁŠ', 'POLÉVKA'] : ['KÁVA', 'DORTY', 'ZMRZLINA'];
  items.forEach((text, i) => shopSign(c, board.at(0, .91 - .25 * i, .197), text, .75, .21,
    { back: 0x202c27, ink: i ? 0xe1e5c4 : 0xffdc83, rule: false, style: 'sans' }));
}

function stall(c, f, text) {
  const honey = text.endsWith('MED'), bottles = text === 'MOŠT';
  for (const x of [-.88, .88]) {
    f.box('boards', 0xb28966, x, .97, -.27, .066, 2.14, .077);
    f.box('boards', 0xa6754d, x, .39, .235, .084, .78, .092);
  }
  f.box('paintedWood', 0xad7141, 0, .795, 0, 1.97, .076, .68);
  f.box('boards', 0xb5a388, 0, .32, 0, 1.81, .056, .55);
  panel(c, f.at(0, 1.825, -.178), text, 1.79, .393, honey ? 0x885022 : 0x46603f);
  f.quad('slate', 0x858577, [-1.12,2.06,.5], [1.12,2.06,.5], [1.12,2.31,-.42], [-1.12,2.31,-.42]);
  if (bottles || honey) {
    for (let j = 0; j < 7; j++) {
      const jar = f.at(j*.174 - .262, .833, .12 * Math.cos(j*2.7), 0, 110);
      const h = bottles ? .257 : .155, r = bottles ? .021 : .059;
      jar.rod('plain', j%3 ? 0xb35814 : 0xe19a20, [0,0,0], [0,h,0], .061,.063,8);
      jar.rod('plain', 0xf2d9a1, [0,h*.22,0], [0,h*.66,0],.065,.065,8);
      jar.rod('plain', 0xb27720, [0,h,0], [0,h+2*(.073-r),0],.061,r,8);
      jar.rod('plain', 0xb4381c, [0,h+2*(.073-r),0], [0,h+2*(.073-r)+.022,0],r,r,8);
    }
  } else f.at(.31,.836,.048,-.13).model(models.apples, {fruit: 0xeaa533}, 1.19);
  f.at(-.584, .836, 0, .102).model(models.apples, { fruit: honey ? 0xe9ce55 : 0xae351f });
  f.at(.39, .351, 0, -.09).model(models.apples, { fruit: 0xa4c35d });
}

function parking(c, f, w, home, heightAt) {
  const x = home.car * (w / 2 - (home.shop ? -.29 : 1.32));
  const bay = f.at(x, 0, 5.61, home.car * 1.52);
  const model = home.estate ? 'estate' : 'hatch';
  if (!parkCar(c, bay, { model, colour: home.paint, heightAt })) return;
  const lane = [-2.7, 0, 2.64].map(z => bay.map([0, 0, z]));
  (c.farmLanes ??= []).push(lane);
}

export function doorstep(c, f, w, h, home, heightAt) {
  if (home.shop) terrace(c, f, w, home);
  if (home.car) parking(c, f, w, home, heightAt);
  if (home.window) {
    const n = frontBays(w), x = home.window * (w - w / n) / 2;
    resident(c, f.at(x, .8 + (h > 5.35 ? h / 2 : 0), .025), 'window', { width: .89, height: 1.22 });
  }
  if (home.gallery) {
    resident(c, f.at(-3.06, h / 2 + .08, .74, .44), 'stand', { shirt: 0xd8af6a });
    resident(c, f.at(.9, h / 2 + .08, .88, -.22));
  }
  if (home.watch) {
    const x = home.watch * (home.shop ? 1.07 : w*.341);
    const z = home.shop ? 2.61 : 2.29;
    resident(c, f.at(x, f.ground(x, z), z, -.35 * home.watch));
  }
  const x = w * .28;
  if (home.bench) {
    resident(c, f.at(x+.31, -.132, .992, -.21), 'sit');
    if (home.bench > 1) resident(c, f.at(x-.328, -.132, .98, .36), 'sit');
  }
  if (home.market) stall(c, f.at(-w*.305, -.18, 1.46, .06), home.market);
  if (home.cycle) bicycle(f.at(-w*.328, -.18, .732, .068),
    { paint: home.cycle, basket: !!home.bench, bags: !!home.car, reverse: !!home.gallery });
  if (home.laundry) f.at(w * .267, -.18, 1.87, home.reverse ? 3.35 : -.12)
    .model(models.sheets, { linen: home.laundry, colour: home.cycle ? 0x487487 : home.watch ? 0xdda33c : 0xb84a2a },
      home.watch ? .84 : 1);
  if (home.barrow) f.at(-w*.336, -.18, 1.65, home.churn ? -.83 : .29).model(models.barrow, { enamel: home.barrow });
  if (home.fruit) {
    const z = home.cycle ? 1.76 : 1.04;
    f.at(-x, -.18, z, -.11).model(models.apples, { fruit: home.fruit });
    f.at(-x, .097, z, .13).model(models.apples, { fruit: 0xae3621 });
    f.at(-x-.626, -.18, z+.18, -.57).model(models.apples, { fruit: 0x98b031 });
  }
  if (home.churn) {
    f.at(w*.37, -.18, 1.52, -.24).model(models.churn);
    f.at(w*.346, -.18, 1.92).model(models.churn, {}, .8);
  }
}
