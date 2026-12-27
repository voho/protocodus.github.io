// Route distances always increase from the driver's start, even on the return leg.
export function driveRoute(base, reverse) {
  if (!reverse) return base;
  const flipInto = (p) => {
    p.distance = base.length - p.distance;
    p.heading = Math.atan2(-Math.sin(p.heading), -Math.cos(p.heading));
    p.grade = -p.grade;
    if (p.crossfall !== undefined) {
      p.crossfall = -p.crossfall;
      p.drivingLine = -p.drivingLine;
      p.seep = -p.seep;
    }
    if (p.lateral !== undefined) p.lateral = -p.lateral;
    return p;
  };
  const flip = (p) => flipInto({ ...p });
  return {
    ...base,
    // Scenery stays in world space. Passing sounds use the driver's distance.
    brook: base.brook && {
      ...base.brook,
      crossings: base.brook.crossings?.map(d => base.length - d).reverse(),
    },
    character: (d) => base.character(base.length - d),
    jumps: base.jumps.map((jump) => ({ ...jump, distance: base.length - jump.distance })).reverse(),
    points: base.points.slice().reverse().map(flip),
    sectors: base.sectors
      .slice()
      .reverse()
      .map((s) => ({
        ...s,
        start: base.length - s.end,
        end: base.length - s.start,
        ...(s.viewpoint === undefined ? {} : { viewpoint: base.length - s.viewpoint }),
      })),
    sample: (d) => flip(base.sample(base.length - d)),
    sampleInto: (d, out) =>
      flipInto(base.sampleInto ? base.sampleInto(base.length - d, out) : Object.assign(out, base.sample(base.length - d))),
    project: (x, z, hint) => flip(base.project(x, z, base.length - hint)),
    projectInto: (x, z, hint, out) =>
      flipInto(base.projectInto ? base.projectInto(x, z, base.length - hint, out) : Object.assign(out, base.project(x, z, base.length - hint))),
    contactAt: (x, z, hint) => (base.contactAt ?? base.heightAt)(x, z, base.length - hint),
    heightAt: (x, z, hint) => base.heightAt(x, z, base.length - hint),
    fieldAt: (x, z, hint) => base.fieldAt(x, z, base.length - hint),
  };
}

// Marshal lines subdivide long sectors so that a jump to a nearby switchback
// cannot count as a finish. Recovery is restricted to the last verified section.
export function createTiming(route, start = 0) {
  const gates = [];
  for (let d = start + 40; d < route.length - 12; d += 40) gates.push(d);
  gates.push(route.length - 0.5);
  let next = 0,
    lastSafe = start;
  return {
    get finished() {
      return next === gates.length;
    },
    get nextGate() {
      return gates[next] ?? route.length;
    },
    recoverDistance() {
      return lastSafe;
    },
    wrongWay(state) {
      // Allow room to recover from a spin or reverse out of a ditch.
      if (lastSafe - state.distance <= 10) return false;
      const yaw = state.heading - route.sample(state.distance).heading;
      const alongRoad = state.speed * Math.cos(yaw) - state.sideSpeed * Math.sin(yaw);
      return alongRoad < -1.5;
    },
    advance(state) {
      if (next === gates.length) return;
      const gate = gates[next],
        d = state.distance;
      if (d > gate + 10 || Math.abs(state.lateral) > route.sample(d).width / 2 + 6) return;
      lastSafe = Math.max(lastSafe, Math.min(gate - 1, d));
      if (d >= gate) next++;
    },
  };
}

const turnAngle = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));
export function makePaceNotes(route) {
  const notes = [];
  let current;
  function finish() {
    if (current && Math.abs(current.angle) > 0.27) {
      const degrees = (Math.abs(current.angle) * 180) / Math.PI;
      const severity = degrees > 125 ? 'Hairpin' : degrees > 88 ? 'Tight' : degrees > 55 ? 'Medium' : 'Fast';
      notes.push({ distance: current.start, end: current.end, right: current.sign > 0, label: severity });
    }
    current = null;
  }
  for (let d = 6; d < route.length - 6; d += 6) {
    const a = turnAngle(route.sample(d - 3).heading, route.sample(d + 3).heading);
    if (Math.abs(a) < 0.023) {
      if (current && d - current.end > 12) finish();
      continue;
    }
    if (!current || current.sign !== Math.sign(a)) {
      finish();
      current = { start: d, end: d, angle: 0, sign: Math.sign(a) };
    }
    current.angle += a;
    current.end = d;
  }
  finish();
  return notes;
}

const jumpNotes = (route) =>
  route.jumps.map(({ distance, reach }) => ({ distance: distance - reach, end: distance + reach, label: 'Jump', jump: true }));

// What the co-driver reads for each corner: a grade from the tightest radius
// (1 is walking pace, 6 is nearly flat), how the corner changes, and what follows.
export function readNotes(route) {
  const notes = [...makePaceNotes(route), ...jumpNotes(route)].sort((a, b) => a.distance - b.distance);
  return notes.map((note, i) => {
    const gap = i ? note.distance - notes[i - 1].end : Infinity;
    // Calls that run together are read as one sentence.
    const link = gap < 20 ? 'into' : gap < 32 ? 'and' : '';
    if (note.jump) return { ...note, shape: '', symbol: 'Jump', link };
    const bends = [];
    for (let d = note.distance; d <= note.end; d += 3)
      bends.push(Math.abs(turnAngle(route.sample(d - 6).heading, route.sample(d + 6).heading)) / 12);
    const sharpest = Math.max(...bends), radius = 1 / sharpest;
    const third = Math.ceil(bends.length / 3), mean = (part) => part.reduce((a, b) => a + b, 0) / part.length;
    const entry = mean(bends.slice(0, third)), exit = mean(bends.slice(-third));
    const hairpin = radius < 26 && note.label === 'Hairpin';
    const grade = hairpin ? 0 : 1 + [20, 28, 41, 48, 58].filter((limit) => radius > limit).length;
    const length = note.end - note.distance;
    const shape = exit > entry * 1.45 ? 'tightens' : entry > exit * 1.45 ? 'opens' : length > 150 ? 'long' : '';
    return {
      ...note,
      grade,
      shape,
      symbol: ['Hairpin', 'Tight', 'Tight', 'Tight', 'Medium', 'Fast', 'Fast'][grade],
      link,
    };
  });
}
const numbers = ['', 'one', 'two', 'three', 'four', 'five', 'six'];
export const noteWords = (note) =>
  (note.jump ? [note.link, 'jump'] : [note.link, note.grade ? (note.right ? 'right' : 'left') : 'hairpin', note.grade ? numbers[note.grade] : note.right ? 'right' : 'left', note.shape])
    .filter(Boolean)
    .join(' ');

export function stageTime(seconds) {
  const cs = Math.floor(Math.max(0, seconds) * 100 + 0.00001);
  return (
    Math.floor(cs / 6000) +
    ':' +
    String(Math.floor(cs / 100) % 60).padStart(2, '0') +
    '.' +
    String(cs % 100).padStart(2, '0')
  );
}
