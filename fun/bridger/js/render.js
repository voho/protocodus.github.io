/* Canvas drawing: sky, valley, river, the bridge and the vehicle. World
   units are metres with y up; the view maps them onto the canvas. */
import { CELL, MATERIALS, ROCK } from './physics.js';
import { isOld, jointAllowed } from './mission.js';
import { DEPTH, LANE, beamWidth, jointRadius, stressColor, drawMember, drawFarSide, drawNearSide } from './structure.js';
import { drawBackdrop, drawAmbient, drawWeather, drawGround, drawWater, prepareGround } from './scenery.js';
import { drawVehicle, drawVehicleShadow, drawLamps } from './vehicles.js';
import { drawEffects } from './effects.js';
import { drawBoat, drawTallShip, drawPeople, gatherPeople } from './people.js';
import { drawLightning, drawSnowfall, drawStorm, drawFallingRock, drawRockMarks } from './weather.js';
import { makeView } from './camera.js';
import { drawLaunch, drawVictoryLight, drawVictoryGlow, drawConfetti } from './celebration.js';

const OUTLINE = '#141620';
export { beamWidth, jointRadius, stressColor, drawVehicle };
export const anchorHalfSize = (view) => Math.max(7, view.scale * 0.42);

export function createView(mission, width, height, top, bottom) {
  // Keep edge joints visible and reachable, including on narrow phones.
  const x0 = (mission.bounds.minX - 0.4) * CELL, x1 = (mission.bounds.maxX + 0.4) * CELL;
  // Use the same 10 cm samples as the near-bank outline, including the
  // seeded ridges underneath the water. The nominal bed can be much higher.
  let bed = Infinity;
  for (let i = Math.round(mission.left * 10); i <= Math.round(mission.right * 10); i++) {
    bed = Math.min(bed, mission.ground(i / 10));
  }
  const topY = mission.bounds.maxY * CELL + 1;
  // Leave a strip of bedrock below the river. Stacked phone controls need
  // more room; the deepest point still sits visibly above their top edge.
  const bedY = height - Math.max(Math.min(76, height * 0.20), bottom + 4);
  const available = Math.max(1, bedY - top);
  // Keep the road in the lower part of the playfield even in a deep gorge.
  const scale = Math.min(width / (x1 - x0), available / (topY - bed), available * (mission.level ? 0.5 : 0.4) / (mission.deck - bed));
  const ox = (width - (x1 - x0) * scale) / 2 - x0 * scale;
  // A narrow window leaves height over. Lift the river clear of the controls,
  // as long as the road stays in the lower part.
  const spare = bedY - top - (topY - bed) * scale, low = bedY - (mission.deck - bed) * scale - top - available * 0.62;
  const oy = bedY + bed * scale - Math.round(Math.max(0, Math.min(spare * 0.25, low)));
  return makeView(scale, ox, oy, width, height);
}

// A view changes on resize. The legal grid and its two dot sizes change
// only when the mission or the starting point of a drag changes.
const gridViews = new WeakMap();
function grid(ctx, view, mission, focus, theme) {
  let grid = gridViews.get(view);
  if (grid?.mission !== mission) {
    const points = [];
    const { minX, maxX, minY, maxY } = mission.bounds;
    for (let gx = minX; gx <= maxX; gx++) {
      for (let gy = minY; gy <= maxY; gy++) {
        if (jointAllowed(mission, [gx, gy])) points.push([gx, gy, view.sx(gx * CELL), view.sy(gy * CELL)]);
      }
    }
    grid = { mission, points };
    gridViews.set(view, grid);
  }
  if (!grid.far || grid.focus !== focus) {
    const r = Math.max(1.2, view.scale * 0.09);
    grid.far = new Path2D();
    grid.near = new Path2D();
    for (const [gx, gy, x, y] of grid.points) {
      const near = focus && Math.hypot(gx - focus[0], gy - focus[1]) <= focus[2];
      const radius = near ? r * 1.6 : r;
      const path = near ? grid.near : grid.far;
      path.moveTo(x + radius, y);
      path.arc(x, y, radius, 0, Math.PI * 2);
    }
    grid.focus = focus;
  }
  ctx.fillStyle = theme.grid;
  ctx.globalAlpha = 0.75;
  ctx.fill(grid.far);
  ctx.globalAlpha = 1;
  if (focus) ctx.fill(grid.near);
}

/* The hatch is on the reserved side of the boundary. A ceiling needs only
   a short band above the line, leaving the rest of the sky unobstructed. */
function clearanceMarker(ctx, view, zone, theme) {
  const channel = zone.kind === 'channel';
  const left = Math.max(-2, view.sx(zone.x0)), right = Math.min(view.width + 2, view.sx(zone.x1));
  const bottom = view.sy(zone.y0);
  const top = Math.max(view.sy(zone.y1), channel ? 0 : bottom - Math.max(7, view.scale * 0.28));
  const height = bottom - top;
  if (right <= left || height <= 0) return;
  const dark = theme.ui === 'dark';
  ctx.save();
  ctx.beginPath(); ctx.rect(left, top, right - left, height); ctx.clip();
  ctx.fillStyle = dark ? 'rgba(255, 215, 159, 0.10)' : 'rgba(119, 60, 34, 0.09)';
  ctx.fillRect(left, top, right - left, height);
  ctx.strokeStyle = dark ? 'rgba(255, 226, 182, 0.52)' : 'rgba(101, 52, 33, 0.42)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = left - height; x < right; x += 12) {
    ctx.moveTo(x, bottom); ctx.lineTo(x + height, top);
  }
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.setLineDash([6, 4]);
  ctx.beginPath();
  if (channel) ctx.rect(left, top, right - left, height);
  else { ctx.moveTo(left, bottom); ctx.lineTo(right, bottom); }
  ctx.strokeStyle = 'rgba(255, 241, 212, 0.76)';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.strokeStyle = '#795343';
  ctx.lineWidth = 1.35;
  ctx.stroke();
  ctx.restore();
}

/* Where the road parts, the room the ship needs, and how far the bridge
   opens with the pistons it has now. */
function liftMarker(ctx, view, { lift, water, deck }, opening) {
  const x = view.sx(lift.split * CELL), y = view.sy(deck), s = view.scale, { ship } = lift;
  const dashed = (color, width, dash) => { ctx.setLineDash(dash); for (const [c, w] of [['rgba(20, 30, 36, 0.55)', width + 1.6], [color, width]]) { ctx.strokeStyle = c; ctx.lineWidth = w; ctx.stroke(); } };
  ctx.save();
  ctx.lineCap = 'butt';
  ctx.beginPath(); ctx.roundRect(view.sx(ship.x0), view.sy(ship.top), (ship.x1 - ship.x0) * s, (ship.top - water) * s, 8);
  dashed(opening?.clear ? '#8ef0a5' : '#ffd469', 1.6, [7, 6]);
  if (opening) {
    ctx.beginPath();
    for (const [ax, ay, bx, by] of opening.lines) { ctx.moveTo(view.sx(ax), view.sy(ay)); ctx.lineTo(view.sx(bx), view.sy(by)); }
    dashed(opening.clear ? '#8ef0a5' : '#ff8a78', 2.6, [8, 4]);
  }
  ctx.setLineDash([]);
  ctx.fillStyle = '#ffd469'; ctx.strokeStyle = OUTLINE; ctx.lineWidth = 1.6;
  const r = Math.max(6, s * 0.34);
  for (const side of [-1, 1]) {
    ctx.beginPath(); ctx.arc(x + side * r * 0.22, y, r, side < 0 ? Math.PI / 2 : -Math.PI / 2, side < 0 ? Math.PI * 1.5 : Math.PI / 2); ctx.closePath(); ctx.fill(); ctx.stroke();
  }
  ctx.restore();
}

function anchors(ctx, view, mission) {
  const s = anchorHalfSize(view);
  for (const [gx, gy] of mission.anchors) {
    const x = view.sx(gx * CELL), y = view.sy(gy * CELL);
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = 'rgba(47, 31, 23, 0.38)';
    ctx.beginPath();
    ctx.roundRect(-s + s * 0.15, -s + s * 0.24, s * 2, s * 2, s * 0.25);
    ctx.fill();

    const plate = ctx.createLinearGradient(-s, -s, s * 0.5, s);
    plate.addColorStop(0, '#fa9674');
    plate.addColorStop(0.32, '#c96047');
    plate.addColorStop(1, '#a44632');
    ctx.fillStyle = plate;
    ctx.strokeStyle = '#674331';
    ctx.lineWidth = Math.max(1.1, s * 0.12);
    ctx.beginPath();
    ctx.roundRect(-s, -s, s * 2, s * 2, s * 0.23);
    ctx.fill(); ctx.stroke();
    if (s > 9) {
      ctx.fillStyle = '#824532';
      ctx.fillRect(-s * 0.76, -s * 0.71, s * 0.21, s * 0.12);
      ctx.fillRect(s * 0.52, s * 0.63, s * 0.24, s * 0.13);
    }
    // A hex nut and a recessed stud at the centre of the bolted plate.
    const radius = s * 0.54;
    ctx.fillStyle = '#e4c8a3';
    ctx.strokeStyle = '#734f3b';
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const angle = i * Math.PI / 3;
      ctx.lineTo(Math.cos(angle) * radius, Math.sin(angle) * radius);
    }
    ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#846d55';
    ctx.beginPath(); ctx.arc(0, s * 0.035, radius * 0.42, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
}

function label(ctx, view, x, y, text, color = '#fff') {
  ctx.font = '600 13px "Space Grotesk", system-ui, sans-serif';
  const w = ctx.measureText(text).width + 14;
  const cx = Math.max(w / 2 + 2, Math.min(view.width - w / 2 - 2, x));
  const top = Math.max(2, Math.min(view.height - 23, y - 26));
  ctx.fillStyle = 'rgba(12, 16, 22, 0.86)';
  ctx.beginPath();
  ctx.roundRect(cx - w / 2, top, w, 21, 10);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, cx, top + 10.5);
}

// The editor replaces the member array on each edit and the peak map on
// each test. Both drawing passes share the projected joints and stresses.
const buildViews = new WeakMap();
function buildGeometry(state) {
  const { view, mission, members, peaks } = state;
  let bridge = buildViews.get(view);
  const cacheable = peaks || !state.peakOf;
  if (cacheable && bridge?.mission === mission && bridge.members === members && bridge.peaks === peaks) return bridge;
  const points = new Map(), lines = [];
  for (const m of members) {
    const ax = view.sx(m.a[0] * CELL), ay = view.sy(m.a[1] * CELL);
    const bx = view.sx(m.b[0] * CELL), by = view.sy(m.b[1] * CELL);
    const peak = state.peakOf?.(m);
    lines.push({ ax, ay, bx, by, mat: m.mat, member: m, base: 0, overlay: peak != null ? stressColor(peak) : null, old: isOld(mission, m) });
    points.set(`${m.a}`, [ax, ay]);
    points.set(`${m.b}`, [bx, by]);
  }
  // Include fasteners, beam widths and offset shadows around the end points.
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  const include = (x, y) => {
    left = Math.min(left, x); right = Math.max(right, x);
    top = Math.min(top, y); bottom = Math.max(bottom, y);
  };
  for (const [x, y] of points.values()) include(x, y);
  for (const [gx, gy] of mission.anchors) include(view.sx(gx * CELL), view.sy(gy * CELL));
  const pad = Math.max(14, view.scale * 1.4);
  const bounds = { left: left - pad, right: right + pad, top: top - pad, bottom: bottom + pad };
  // Keep the two draw surfaces when an edit replaces the geometry.
  const canvases = bridge?.canvases ?? {};
  bridge = { mission, members, peaks, lines, joints: Array.from(points.values()), bounds, canvases };
  buildViews.set(view, bridge);
  return bridge;
}

const testBridges = new WeakMap();
export function projectTestBridge(view, sim) {
  let bridge = testBridges.get(sim);
  if (!bridge) {
    bridge = { lines: [], joints: [], projected: [], seen: new Uint8Array(0) };
    testBridges.set(sim, bridge);
  }
  const { nodes, beams } = sim;
  const { projected, lines, joints } = bridge;
  if (bridge.seen.length < nodes.length) bridge.seen = new Uint8Array(nodes.length);
  else bridge.seen.fill(0);
  for (let i = 0; i < nodes.length; i++) {
    const p = projected[i] ??= [0, 0];
    p[0] = view.sx(nodes[i].x);
    p[1] = view.sy(nodes[i].y);
  }
  let count = 0;
  joints.length = 0;
  for (const b of beams) {
    if (b.broken) continue;
    const a = projected[b.a], end = projected[b.b];
    const line = lines[count++] ??= {};
    line.ax = a[0]; line.ay = a[1]; line.bx = end[0]; line.by = end[1];
    line.mat = b.mat; line.piece = b.piece; line.rest = b.length * view.scale; line.base = (b.rest ?? 0) * view.scale;
    // Snapped pieces retain the paint of their original material.
    line.stress = b.piece ? null : b.usage;
    if (!nodes[b.a].fixed && !bridge.seen[b.a]) { bridge.seen[b.a] = 1; joints.push(a); }
    if (!nodes[b.b].fixed && !b.piece && !bridge.seen[b.b]) { bridge.seen[b.b] = 1; joints.push(end); }
  }
  lines.length = count;
  return bridge;
}

const clipLines = [], clipJoints = [], clipBridge = { lines: clipLines, joints: clipJoints };
function paintBridge(ctx, view, mission, bridge, part, hot, theme, minY = -Infinity) {
  const night = theme.night, snow = mission.hazard?.kind === 'snow' ? mission.hazard.load : 0;
  if (part === 'far') {
    drawFarSide(ctx, view, bridge, { night, snow, rails: mission.vehicle === 'train', road: theme.road });
    return;
  }
  let target = bridge;
  if (minY !== -Infinity) {
    clipLines.length = 0;
    for (let i = 0; i < bridge.lines.length; i++) {
      const l = bridge.lines[i];
      if (l.ay >= minY || l.by >= minY) clipLines.push(l);
    }
    clipJoints.length = 0;
    for (let i = 0; i < bridge.joints.length; i++) {
      const j = bridge.joints[i];
      if (j[1] >= minY) clipJoints.push(j);
    }
    target = clipBridge;
  }
  drawNearSide(ctx, view, target, { night, hot, snow });
  if (part === 'near') anchors(ctx, view, mission);
}

// Paint the editor's stationary material strokes at their final device
// resolution. The river needs its own layer: translucent strokes overlap
// differently from an opaque bridge faded after composition.
function paintBuildLayer(ctx, view, mission, bridge, key, hot, theme) {
  // The camera moves the finished drawing of the bridge, so only a new view
  // paints it again. The river mirrors it through a transform of its own.
  const mirrored = key === 'reflection';
  const { a, d, e, f } = mirrored ? ctx.getTransform() : { a: view.pixels, d: view.pixels, e: 0, f: 0 };
  const alpha = ctx.globalAlpha, width = ctx.canvas.width, height = ctx.canvas.height;
  let layer = bridge[key];
  if (!layer || layer.hot !== hot || layer.a !== a || layer.d !== d || layer.e !== e || layer.f !== f ||
      layer.width !== width || layer.height !== height || layer.alpha !== alpha) {
    const box = bridge.bounds;
    const x = Math.max(0, Math.floor(a * box.left + e));
    const y = Math.max(0, Math.floor(d * (d < 0 ? box.bottom : box.top) + f));
    const w = Math.min(width, Math.ceil(a * box.right + e)) - x;
    const h = Math.min(height, Math.ceil(d * (d < 0 ? box.top : box.bottom) + f)) - y;
    layer = { a, d, e, f, hot, alpha, width, height, x, y, canvas: null };
    bridge[key] = layer;
    if (w > 0 && h > 0) {
      const canvas = bridge.canvases[key] ??= document.createElement('canvas');
      layer.canvas = canvas;
      const paint = canvas.getContext('2d');
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      else { paint.resetTransform(); paint.clearRect(0, 0, w, h); }
      paint.setTransform(a, 0, 0, d, e - x, f - y);
      paint.globalAlpha = alpha;
      paint.lineCap = 'round';
      paintBridge(paint, view, mission, bridge, key, hot, theme);
    }
  }
  if (layer.canvas) {
    ctx.save();
    ctx.globalAlpha = 1;
    if (mirrored) ctx.setTransform(1, 0, 0, 1, 0, 0);
    else ctx.scale(1 / a, 1 / a);
    ctx.drawImage(layer.canvas, layer.x, layer.y);
    ctx.restore();
  }
}

/* The sky moves less than the river when the camera does, which sets it far
   behind. Keep it covering the window down to the opposite bank. */
function placeSky(ctx, base, screen, floor) {
  const from = base.sy(floor), to = screen.sy(floor);
  const k = Math.max(1 + (screen.scale / base.scale - 1) * 0.35, to / from);
  const middle = base.width / 2, room = (k - 1) * middle;
  const drift = (screen.sx(base.wx(middle)) - middle) * 0.35;
  ctx.translate(middle + Math.max(-room, Math.min(room, drift)), to);
  ctx.scale(k, k);
  ctx.translate(-middle, -from);
}

/* The sky for a camera at rest, so a close view doesn't scale it every frame. */
function restingSky(ctx, base, { screen, scenery, theme }) {
  const { width, height } = ctx.canvas, old = scenery.restingSky;
  if (old?.screen === screen && old.theme === theme && old.canvas.width === width && old.canvas.height === height) return old.canvas;
  const canvas = old?.canvas ?? document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const c = canvas.getContext('2d');
  c.scale(base.pixels, base.pixels);
  c.imageSmoothingQuality = 'high';
  placeSky(c, base, screen, scenery.backdropFloor);
  drawBackdrop(c, base, scenery, theme);
  scenery.restingSky = { screen, theme, canvas };
  return canvas;
}

/* One step towards painting `screen` before the camera gets there. */
export function prepareView(ctx, base, screen, { mission, scenery, theme }) {
  screen.pixels = ctx.getTransform().a;
  const painted = prepareGround(ctx, screen, mission, scenery, theme) ?? (screen !== base && restingSky(ctx, base, { screen, scenery, theme }));
  // A canvas does its painting when it is first copied, so copy a pixel now.
  if (painted) proof.drawImage(painted, 0, 0, 1, 1, 0, 0, 1, 1);
}
const proof = document.createElement('canvas').getContext('2d');

export function draw(ctx, labelCtx, state) {
  const { view, time, theme, live, moving } = state;
  const base = state.base ?? view;
  base.pixels = view.pixels = ctx.getTransform().a;
  labelCtx.clearRect(0, 0, view.width, view.height);
  ctx.save();
  if (moving) ctx.imageSmoothingQuality = 'medium';
  const placed = state.screen && state.screen !== base;
  if (placed && !moving) ctx.drawImage(restingSky(ctx, base, state), 0, 0, view.width, view.height);
  if (placed) placeSky(ctx, base, state.screen, state.scenery.backdropFloor);
  if (!placed || moving) drawBackdrop(ctx, base, state.scenery, theme);
  drawAmbient(ctx, base, state.scenery, theme, time);
  if (state.celebration?.launch > 0) drawLaunch(ctx, base, state.celebration.launch);
  if (state.bolt) drawLightning(ctx, base, state.bolt);
  ctx.restore();
  ctx.save();
  if (moving) ctx.imageSmoothingQuality = 'medium';
  labelCtx.save();
  if (live) for (const c of [ctx, labelCtx]) c.transform(live.a, 0, 0, live.a, live.x, live.y);
  drawValley(ctx, labelCtx, state);
  labelCtx.restore();
  ctx.restore();
  drawWeather(ctx, view, theme, time);
  const { hazard } = state.mission, still = state.reducedMotion ? 0 : time;
  if (hazard?.kind === 'wind') drawStorm(ctx, view.width, view.height, theme, state.sim?.push?.gust ?? 0.3, still);
  if (hazard?.kind === 'snow') drawSnowfall(ctx, view.width, view.height, hazard.load, still);
  if (state.touch) drawLoupe(ctx, labelCtx, view, state.touch);
}

/* A finger hides the very joint it aims for, so show that spot beside it. */
function drawLoupe(ctx, labelCtx, view, [x, y]) {
  const r = 46, zoom = 1.9, side = x > view.width / 2 ? -1 : 1, k = ctx.canvas.width / view.width, reach = r / zoom;
  const cx = x + side * 100, cy = Math.max(r + 6, y - 52);
  labelCtx.save();
  labelCtx.beginPath(); labelCtx.arc(cx, cy, r, 0, Math.PI * 2);
  labelCtx.save(); labelCtx.clip();
  labelCtx.drawImage(ctx.canvas, (x - reach) * k, (y - reach) * k, 2 * reach * k, 2 * reach * k, cx - r, cy - r, 2 * r, 2 * r);
  labelCtx.restore();
  labelCtx.lineWidth = 5; labelCtx.strokeStyle = OUTLINE; labelCtx.stroke();
  labelCtx.lineWidth = 2.5; labelCtx.strokeStyle = '#fff4d8'; labelCtx.stroke();
  labelCtx.restore();
}

function drawValley(ctx, labelCtx, state) {
  const { mission, view, time, theme } = state;
  drawGround(ctx, view, mission, state.scenery, theme, time);
  if (state.celebration && !state.reducedMotion) drawVictoryLight(ctx, view, mission, state.celebration);
  if (state.mode === 'build') {
    if (mission.clearance) clearanceMarker(ctx, view, mission.clearance, theme);
    grid(ctx, view, mission, state.focus, theme);
  }

  const building = state.mode === 'build';
  if (building && state.mirror) {
    const x = view.sx(mission.span * CELL / 2);
    ctx.save();
    ctx.strokeStyle = '#ffd469'; ctx.lineWidth = 1.5; ctx.setLineDash([3, 7]);
    ctx.beginPath(); ctx.moveTo(x, view.sy(mission.bounds.maxY * CELL)); ctx.lineTo(x, view.sy(mission.water)); ctx.stroke();
    ctx.restore();
  }
  const bridge = building ? buildGeometry(state) : state.sim ? projectTestBridge(view, state.sim) : { lines: [], joints: [] };
  const car = !building && state.sim ? state.sim.car : state.parked;
  const paint = (target, part, minY) => {
    const hot = part === 'near' ? state.hover?.member : null;
    if (building) paintBuildLayer(target, view, mission, bridge, part, hot, theme);
    else paintBridge(target, view, mission, bridge, part, hot, theme, minY);
  };
  const vehicle = (target) => {
    if (state.vehicleGone) return;
    target.save();
    target.translate(DEPTH.x * LANE * view.scale, -DEPTH.y * LANE * view.scale);
    if (!car.bodies && target === ctx) drawVehicleShadow(target, view, car);
    drawVehicle(target, view, car);
    if (theme.night && target === ctx) drawLamps(target, view, car);
    target.restore();
  };
  const calm = state.reducedMotion ? 0 : time, { result } = state.sim ?? {};
  drawPeople(ctx, view, state.scenery.people ??= gatherPeople(mission), mission,
    result === 'win' ? 'cheer' : result ? 'gasp' : 'watch', calm);
  const boat = mission.clearance?.kind === 'channel';
  // A load test starts after the ship has gone.
  const sail = building ? 0 : state.sim?.lift?.sail ?? 1, ship = mission.lift && sail < 1;
  if (ship && sail <= 0.5) drawTallShip(ctx, view, mission, calm, sail);
  paint(ctx, 'far');
  if (boat) drawBoat(ctx, view, mission, calm);
  vehicle(ctx);
  drawEffects(ctx, view, state.particles, true);
  paint(ctx, 'near');
  if (ship && sail > 0.5) drawTallShip(ctx, view, mission, calm, sail);
  const glow = (target) => {
    if (state.celebration) drawVictoryGlow(target, view, mission, state.sim, state.celebration, state.reducedMotion);
  };
  glow(ctx);
  drawWater(ctx, view, mission, state.scenery, theme, time, (target) => {
    vehicle(target);
    // A high truss often reflects entirely below the viewport. Allow for
    // stroke widths and joint caps on pieces that cross the last pixel.
    const transform = target.getTransform();
    const minY = transform.d < 0 && !transform.b
      ? (target.canvas.height - transform.f) / transform.d - Math.max(10, view.scale * 0.5) : -Infinity;
    paint(target, 'reflection', minY);
    glow(target);
  }, building ? bridge : undefined, state.sim);

  if (building && state.roadGaps?.length) {
    ctx.save();
    ctx.strokeStyle = '#ffd469';
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    for (const gap of state.roadGaps) {
      ctx.moveTo(view.sx(gap.a[0] * CELL), view.sy(0));
      ctx.lineTo(view.sx(gap.b[0] * CELL), view.sy(0));
    }
    ctx.stroke();
    ctx.restore();
  }

  if (building && mission.lift) liftMarker(ctx, view, mission, state.opening);
  if (building && mission.hazard?.kind === 'rocks') drawRockMarks(ctx, view, mission, CELL, calm);
  for (const rock of state.sim?.rocks ?? []) if (rock.state === 'falling') drawFallingRock(ctx, view.sx(rock.x), view.sy(rock.y), ROCK.radius * view.scale, rock.node.vy, rock.y * 0.5);

  if (state.mark && !state.drag) {
    const x = view.sx(state.mark.x), y = view.sy(state.mark.y);
    const r = Math.max(11, view.scale * 0.55) * (state.reducedMotion ? 1 : 1 + 0.12 * Math.sin(time * 4));
    ctx.save();
    for (const [color, width] of [[OUTLINE, 6], ['#ff5a44', 3.2]]) {
      ctx.strokeStyle = color; ctx.lineWidth = width;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.restore();
    label(labelCtx, view, x, y - r + 2, state.mark.text, '#ff9b8f');
  }
  if (building && state.guide) {
    const { a, b } = state.guide, k = Math.min(1, (state.reducedMotion ? 1 : time * 0.7 % 1.35));
    const x0 = view.sx(a[0] * CELL), y0 = view.sy(a[1] * CELL), x1 = view.sx(b[0] * CELL), y1 = view.sy(b[1] * CELL);
    ctx.save();
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.75)'; ctx.lineWidth = 3; ctx.setLineDash([2, 9]);
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
    ctx.strokeStyle = '#ffd469'; ctx.lineWidth = 6; ctx.setLineDash([]);
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x0 + (x1 - x0) * k, y0 + (y1 - y0) * k); ctx.stroke();
    ctx.fillStyle = '#ffd469'; ctx.strokeStyle = OUTLINE; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x0 + (x1 - x0) * k, y0 + (y1 - y0) * k, 11, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.restore();
    if (state.guide.mat) label(labelCtx, view, (x0 + x1) / 2, Math.min(y0, y1) - 8, `${MATERIALS[state.guide.mat].name} goes here`, '#ffd469');
  }

  if (state.drag) {
    const { from, to, ok, mat, plan } = state.drag;
    const ax = view.sx(from[0] * CELL), ay = view.sy(from[1] * CELL);
    if (mat !== 'road') {
      ctx.strokeStyle = theme.grid;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 6]);
      ctx.beginPath();
      ctx.arc(ax, ay, MATERIALS[mat].maxLength * view.scale, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (to) {
      const bx = view.sx(to[0] * CELL), by = view.sy(to[1] * CELL);
      const shown = ok ? [...plan.add, ...state.drag.twin ?? []] : [{ a: from, b: to, mat }];
      ctx.globalAlpha = 0.85;
      for (const m of shown) drawMember(ctx, view, {
        ax: view.sx(m.a[0] * CELL), ay: view.sy(m.a[1] * CELL), bx: view.sx(m.b[0] * CELL), by: view.sy(m.b[1] * CELL),
        mat: m.mat, stress: ok ? null : 1,
      });
      ctx.globalAlpha = 1;
      const length = Math.hypot(to[0] - from[0], to[1] - from[1]) * CELL;
      const cost = ok ? state.drag.cost : Math.round(length * MATERIALS[mat].cost);
      const over = ok && state.drag.overBudget;
      const warning = over ? ` · $${over} over budget` : '';
      label(labelCtx, view, bx, by - 8, `${length.toFixed(1)} m · $${cost}${warning}`, !ok ? '#ff9b8f' : over ? '#ffd469' : '#fff');
    }
  }

  if (state.grabbed) {
    const { at, problem } = state.grabbed;
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = problem ? '#ff6b5a' : '#ffd469';
    ctx.beginPath();
    ctx.arc(view.sx(at[0] * CELL), view.sy(at[1] * CELL), Math.max(9, view.scale * 0.42), 0, Math.PI * 2);
    ctx.stroke();
  }

  // Paint sockets over the moving beam so the selected connection remains visible.
  const targets = state.drag?.targets || state.hover?.targets || [];
  for (const p of targets) {
    const x = view.sx(p[0] * CELL), y = view.sy(p[1] * CELL);
    const selected = state.drag?.to === p;
    const r = Math.max(3.4, view.scale * 0.15) + (selected ? 1.8 : 0);
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = OUTLINE;
    ctx.fillStyle = selected ? '#fff' : '#ffd469';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill(); ctx.stroke();
    if (selected) {
      ctx.strokeStyle = '#ffd469';
      ctx.beginPath();
      ctx.arc(x, y, r + 2.6, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  drawEffects(ctx, view, state.particles, false);
  if (state.celebration && !state.reducedMotion) drawConfetti(ctx, view, state.celebration);
  if (state.hover?.label) label(labelCtx, view, state.hover.px, state.hover.py - 6, state.hover.label, state.hover.color);
}
