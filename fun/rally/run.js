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
  };
}

// Marshal lines subdivide long sectors so that a jump to a nearby switchback
// cannot count as a finish. Recovery is restricted to the last verified section.
export function createTiming(route) {
  const gates = [];
  for (let d = 40; d < route.length - 12; d += 40) gates.push(d);
  gates.push(route.length - 0.5);
  let next = 0,
    lastSafe = 0;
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
      if (d > gate + 10 || Math.abs(state.lateral) > route.sample(d).width / 2 + 2.5) return;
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
