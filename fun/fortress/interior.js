// The far wall of every room. It gives the open castle depth, catches torch
// light, and comes down with the ceiling or the posts that carried it.
const ROOM_W = 64, ROOM_H = 50, DENSITY = 4, PAD = 1;

function shape(c, fill, points) {
  c.fillStyle = fill;
  c.beginPath();
  points.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  c.closePath();
  c.fill();
}

function sequence(seed) {
  let state = seed >>> 0;
  return () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
}

function ashlar(c, random, base) {
  c.fillStyle = base;
  c.fillRect(0, 0, ROOM_W, ROOM_H);
  for (let row = 0; row * 7 < ROOM_H; row++) {
    for (let x = row % 2 ? -7 : 0; x < ROOM_W; x += 13.5) {
      const tone = random();
      c.fillStyle = tone < 0.5 ? `rgba(20,20,24,${0.06 + tone * 0.26})` : `rgba(214,196,160,${(tone - 0.5) * 0.2})`;
      c.fillRect(x + 0.5, row * 7 + 0.5, 12.5, 6);
      c.fillStyle = 'rgba(233,216,184,.09)';
      c.fillRect(x + 0.5, row * 7 + 0.5, 12.5, 0.7);
      c.fillStyle = 'rgba(8,8,12,.30)';
      c.fillRect(x + 0.5, row * 7 + 6.3, 13, 0.9);
      c.fillRect(x + 12.8, row * 7 + 0.5, 0.8, 6.4);
    }
  }
}

function planks(c, random) {
  c.fillStyle = '#4b3524';
  c.fillRect(0, 0, ROOM_W, ROOM_H);
  for (let x = 0; x < ROOM_W; x += 8) {
    c.fillStyle = `rgba(${random() < 0.5 ? '18,10,6' : '190,132,82'},${0.05 + random() * 0.13})`;
    c.fillRect(x, 0, 7.4, ROOM_H);
    c.fillStyle = 'rgba(12,6,3,.5)';
    c.fillRect(x + 7.3, 0, 0.8, ROOM_H);
  }
  c.fillStyle = '#5d412b';
  c.fillRect(0, 34, ROOM_W, 3);
  c.fillStyle = 'rgba(10,5,3,.45)';
  c.fillRect(0, 37, ROOM_W, 1.2);
}

function arch(c, x, top, width, bottom) {
  c.beginPath();
  c.moveTo(x - width / 2, bottom);
  c.lineTo(x - width / 2, top + width * 0.7);
  c.quadraticCurveTo(x - width / 2, top + width * 0.16, x, top);
  c.quadraticCurveTo(x + width / 2, top + width * 0.16, x + width / 2, top + width * 0.7);
  c.lineTo(x + width / 2, bottom);
  c.closePath();
}

// The opening is cut clear, so the realm behind the castle shows through it.
function windowCut(c, x, top, width, bottom) {
  arch(c, x, top - 2.2, width + 4.6, bottom + 1);
  c.fillStyle = '#7d7464';
  c.fill();
  arch(c, x + 0.9, top - 0.6, width + 1.6, bottom + 0.4);
  c.fillStyle = '#2b2828';
  c.fill();
  c.globalCompositeOperation = 'destination-out';
  arch(c, x, top, width, bottom);
  c.fill();
  c.globalCompositeOperation = 'source-over';
  c.fillStyle = '#93886f';
  c.fillRect(x - width / 2 - 3, bottom, width + 6, 2.2);
}

function tapestry(c, x, color, trim) {
  c.fillStyle = '#6b5130';
  c.fillRect(x - 9, 7, 18, 1.4);
  shape(c, color, [[x - 7.5, 8], [x + 7.5, 8], [x + 7.5, 31], [x, 36], [x - 7.5, 31]]);
  shape(c, 'rgba(0,0,0,.2)', [[x + 2, 8], [x + 7.5, 8], [x + 7.5, 31], [x + 2, 34.4]]);
  c.strokeStyle = trim;
  c.lineWidth = 0.9;
  c.strokeRect(x - 5.6, 10, 11.2, 19.4);
  // A horned skull, the garrison's mark.
  c.fillStyle = trim;
  c.beginPath(); c.ellipse(x, 20, 3.1, 3.5, 0, 0, 7); c.fill();
  shape(c, trim, [[x - 2.4, 18], [x - 6, 13.4], [x - 1.2, 16.6]]);
  shape(c, trim, [[x + 2.4, 18], [x + 6, 13.4], [x + 1.2, 16.6]]);
  c.fillRect(x - 1.4, 22, 2.8, 3);
  c.fillStyle = color;
  c.fillRect(x - 1.9, 19.2, 1.3, 1.5);
  c.fillRect(x + 0.6, 19.2, 1.3, 1.5);
}

function weaponRack(c) {
  c.fillStyle = '#6a4a2d';
  c.fillRect(12, 15, 40, 2.2);
  c.fillRect(12, 32, 40, 2.2);
  for (const [i, x] of [17, 26, 35, 44].entries()) {
    c.fillStyle = '#8a6842';
    c.fillRect(x, 11, 1.4, 29);
    if (i % 2) shape(c, '#87929a', [[x - 1.6, 12], [x + 0.7, 4], [x + 3, 12]]);
    else shape(c, '#7b868f', [[x + 1.2, 9], [x + 7, 7.5], [x + 8, 14], [x + 6, 18.5], [x + 1.2, 15.5]]);
  }
}

function shelves(c, random) {
  for (const y of [15, 27, 39]) {
    let x = 11;
    while (x < 50) {
      const w = 2.5 + random() * 3.5, h = 5 + random() * 3.4;
      c.fillStyle = ['#7d4632', '#5f7050', '#8a7442', '#4b5f74', '#6d5a78'][Math.floor(random() * 5)];
      if (random() < 0.24) { c.beginPath(); c.ellipse(x + w / 2, y - 3, w * 0.6, 3, 0, 0, 7); c.fill(); }
      else c.fillRect(x, y - h, w - 0.4, h);
      x += w + (random() < 0.2 ? 4 : 0.3);
    }
    c.fillStyle = '#7b5938';
    c.fillRect(8, y, 48, 1.7);
    c.fillStyle = 'rgba(8,4,2,.5)';
    c.fillRect(8, y + 1.7, 48, 1.2);
  }
}

const furnishings = [
  (c, random) => { ashlar(c, random, '#4d4a47'); windowCut(c, 32, 11, 11, 32); },
  (c, random) => { ashlar(c, random, '#4b4745'); tapestry(c, 32, '#79302b', '#d0a35a'); },
  (c, random) => { planks(c, random); windowCut(c, 20, 13, 8, 30); windowCut(c, 44, 13, 8, 30); },
  (c, random) => { ashlar(c, random, '#484848'); weaponRack(c); },
  (c, random) => { planks(c, random); shelves(c, random); },
  (c, random) => { ashlar(c, random, '#504a44'); for (const x of [18, 46]) windowCut(c, x, 12, 4.5, 33); },
  (c, random) => { ashlar(c, random, '#4a4849'); },
];

function bakeRooms() {
  const canvas = document.createElement('canvas');
  const cellW = (ROOM_W + 2 * PAD) * DENSITY, cellH = (ROOM_H + 2 * PAD) * DENSITY;
  canvas.width = cellW * furnishings.length;
  canvas.height = cellH;
  const c = canvas.getContext('2d');
  furnishings.forEach((paint, i) => {
    c.save();
    c.setTransform(DENSITY, 0, 0, DENSITY, i * cellW + PAD * DENSITY, PAD * DENSITY);
    c.beginPath(); c.rect(0, 0, ROOM_W, ROOM_H); c.clip();
    paint(c, sequence(i * 7919 + 31));
    // Recess the wall: the ceiling and both posts throw shade onto it.
    c.globalCompositeOperation = 'source-atop';
    const drop = c.createLinearGradient(0, 0, 0, ROOM_H);
    for (const [at, color] of [[0, 'rgba(7,8,14,.86)'], [0.3, 'rgba(9,10,16,.48)'], [0.8, 'rgba(12,11,14,.3)'], [1, 'rgba(7,7,10,.66)']])
      drop.addColorStop(at, color);
    c.fillStyle = drop;
    c.fillRect(0, 0, ROOM_W, ROOM_H);
    const sides = c.createLinearGradient(0, 0, ROOM_W, 0);
    for (const [at, color] of [[0, 'rgba(6,7,12,.72)'], [0.3, 'rgba(6,7,12,0)'], [0.76, 'rgba(6,7,12,0)'], [1, 'rgba(6,7,12,.5)']])
      sides.addColorStop(at, color);
    c.fillStyle = sides;
    c.fillRect(0, 0, ROOM_W, ROOM_H);
    c.restore();
  });
  return { canvas, cellW, cellH };
}

// Where a point fastened to a piece has been carried since the fort was built.
function carried(e, x, y, out) {
  if (!e) { out.x = x; out.y = y; return out; }
  const turn = e.angle - e.home.angle, c = Math.cos(turn), s = Math.sin(turn);
  const dx = x - e.home.x, dy = y - e.home.y;
  out.x = e.x + dx * c - dy * s;
  out.y = e.y + dx * s + dy * c;
  return out;
}
const turned = (e) => e ? e.angle - e.home.angle : 0;

export function createInterior() {
  const art = bakeRooms();
  let rooms = null, world = null;

  function survey(sim) {
    rooms = [];
    const ward = sim.level.sections[0], { heights, spans, storey, base, pattern } = ward;
    const blocks = sim.bodies.filter((e) => e.kind === 'block');
    const holding = (x, y) => blocks.find((e) => Math.abs(e.home.x - x) <= e.width / 2 + 1 && Math.abs(e.home.y - y) <= e.height / 2 + 1);
    let left = ward.left;
    for (const [bay, span] of spans.entries()) {
      for (let row = ward.openFloors?.[bay] || 0; row < heights[bay]; row++) {
        const top = base - (row + 1) * storey;
        const roll = Math.imul(pattern + bay * 53 + row * 97 + 11, 0x45d9f3b) >>> 0;
        rooms.push({
          x: left, y: top + 2, width: span, height: storey - 1,
          variant: row === 0 ? 6 : roll % furnishings.length, flip: roll & 64,
          ceiling: holding(left + span / 2, top + 6.5),
          posts: [holding(left, top + storey * 0.62), holding(left + span, top + storey * 0.62)].filter(Boolean),
          floor: row ? holding(left + span / 2, top + storey + 6.5) : undefined,
          head: { x: left + span / 2, y: top + 2 }, foot: { x: left + span / 2, y: top + storey + 1 },
          tilt: 0, fallen: 0,
        });
      }
      left += span;
    }
  }

  // A leaning tower takes its walls along. One gives way once its ceiling or
  // both posts are gone, or the frame around it has been racked out of square.
  function update(sim, dt, events) {
    if (world !== sim || !rooms) { world = sim; survey(sim); }
    for (const room of rooms) {
      if (room.fallen) { room.fallen = Math.min(1, room.fallen + dt * 2.6); continue; }
      const standing = (e) => e && sim.entities.has(e.id);
      if (standing(room.ceiling) && (!room.floor || standing(room.floor)) &&
          (!room.posts.length || room.posts.some(standing))) {
        if (room.ceiling.body.isSleeping && room.settled) continue;
        room.settled = room.ceiling.body.isSleeping;
        const middle = room.x + room.width / 2;
        carried(room.ceiling, middle, room.y, room.head);
        carried(room.floor, middle, room.y + room.height, room.foot);
        room.tilt = turned(room.ceiling);
        const rack = Math.atan2(room.head.x - room.foot.x, room.foot.y - room.head.y);
        const tall = (room.foot.y - room.head.y) / room.height;
        if (Math.abs(rack - room.tilt) < 0.36 && Math.abs(room.tilt - turned(room.floor)) < 0.3 &&
            Math.abs(room.tilt) < 0.75 && tall > 0.62 && tall < 1.3) continue;
      }
      room.fallen = 0.001;
      events.push({ type: 'wall-fall', x: (room.head.x + room.foot.x) / 2, y: (room.head.y + room.foot.y) / 2,
        width: room.width, height: room.height, strength: 0.4, material: 'stone' });
    }
  }

  function draw(ctx, view) {
    if (!rooms) return;
    ctx.save();
    for (const room of rooms) {
      const { head, foot, tilt, width, height, fallen } = room;
      if (fallen === 1 || head.x - width > view.x + view.width || head.x + width < view.x) continue;
      ctx.save();
      ctx.globalAlpha = 1 - fallen;
      const side = room.flip ? -1 : 1;
      // The ceiling sets the slant of the top edge; the floor pulls the foot.
      ctx.transform(Math.cos(tilt) * side, Math.sin(tilt) * side,
        (foot.x - head.x) / height, (foot.y - head.y) / height, head.x, head.y);
      ctx.drawImage(art.canvas, room.variant * art.cellW + PAD * DENSITY, PAD * DENSITY, ROOM_W * DENSITY, ROOM_H * DENSITY,
        -width / 2, fallen ** 2 * height * 0.7, width, height * (1 - fallen * 0.35));
      ctx.restore();
    }
    ctx.restore();
  }

  return { update, draw, reset() { rooms = world = null; } };
}
