// Cut a narrow shelf along just the uphill leg. Keep both ends feathered
// into the original ground and use the exact same heights for the stone.
export function gradeLane(c, a, b, half = 1.65) {
  (c.grades ??= []).push({ a, b, half });
}

// From the pedestrian gate to the porch. Reserve the existing approach
// for the path and fill behind the stair, with landings every 14–16 steps.
export function stairLane(c, gate, door, {
  start = 2, inset = .68, width = 1.7, toeCut = .16, warm = false, timber = false,
} = {}) {
  const length = Math.hypot(door.x - gate.x, door.z - gate.z);
  if (length <= start + inset) return;
  const x = (door.x - gate.x) / length, z = (door.z - gate.z) / length;
  const along = (at, across = 0) => ({ x: gate.x + at * x + across * z, z: gate.z + at * z - across * x });
  const a = along(start), b = along(length - inset), span = length - start - inset;
  a.y = c.route.heightAt(a.x, a.z);
  b.y = door.y;
  const lift = b.y - a.y;
  if (lift < .25) return;
  // Keep the fill below the nosings, including where the longer landing
  // steps cross a terrain triangle. The stone cheeks retain this fill.
  gradeLane(c, { ...a, y: a.y - toeCut }, { ...b, y: b.y - .26 }, width / 2 + .94);
  // No tyre marks on the steps or above the pedestrian entrance.
  (c.stairGates ??= new Set()).add(gate);
  const steps = Math.ceil(lift / .172), rise = lift / steps;
  const flights = Math.ceil(steps / 16), extra = .53;
  const tread = (span - (flights - 1) * extra) / steps;
  const yaw = Math.atan2(x, z), rail = timber ? 0x826443 : warm ? 0x5b5945 : 0x47483f;
  const marker = (side, d, h) => {
    const p = along(d, side * (width / 2 - .105));
    return [p.x, h, p.z];
  };
  let at = start;
  for (let j = 0, i = 0; j < flights; j++) {
    const end = Math.round((j + 1) * steps / flights);
    const first = i, d0 = at, top = a.y + rise * end;
    for (; i < end; i++) {
      const depth = tread + (i + 1 === end && end < steps ? extra : 0);
      const q = along(at + .5 * depth), h = a.y + rise * (i + 1);
      const tint = warm ? (i % 3 ? 0xf2d5a5 : 0xf7dfb3) : (i % 3 ? 0xb7b9b2 : 0xc3bfb0);
      c.instance(c.geos.box, c.mats.masonry, q.x, h - .64, q.z, width, 1.18, depth + .002, yaw, tint);
      c.instance(c.geos.box, c.mats.plaster, q.x, h - .026, q.z, width + .05, .054, depth + .013, yaw, tint);
      at += depth;
    }
    const last = at - (end < steps ? extra : 0);
    for (const side of [-1, 1]) {
      const bottom = a.y + rise * (first + 1);
      const posts = Math.ceil((last - d0) / 1.47);
      for (let k = 0; k <= posts; k++) {
        const d = d0 + .5 * tread + (last - d0 - tread) * k / posts;
        const h = bottom + (top - bottom) * k / posts;
        c.beam(...marker(side, d, h - .142), ...marker(side, d, h + .885), timber ? .085 : .041, c.mats.plain, rail);
      }
      for (const h of timber ? [.88] : [.46, .88]) {
        const tail = marker(side, last - .5 * tread, top + h);
        const thickness = timber ? .088 : .048;
        c.beam(...marker(side, d0 + .5 * tread, bottom + h), ...tail, thickness, c.mats.plain, rail);
        if (end < steps) c.beam(...tail, ...marker(side, at + .5 * tread, top + rise + h), thickness, c.mats.plain, rail);
      }
    }
  }
}
