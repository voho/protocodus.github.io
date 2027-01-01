// One small shade map per frame. The dusk settles over the painted scene, and
// each flame, blast and rune wears a hole in it. A sixth of the screen's
// resolution is enough for light this soft, and it is stretched over the
// finished world in a single draw.
const REDUCTION = 6;
const shades = {
  day: { color: '26,30,48', depth: 0.05, slope: 0.2 },
  dawn: { color: '44,30,58', depth: 0.14, slope: 0.26 },
  dusk: { color: '34,20,50', depth: 0.24, slope: 0.2 },
  night: { color: '8,14,38', depth: 0.45, slope: 0.1 },
};
const overcast = { storm: 0.02, rain: 0.02, snow: 0.02 };

function beam() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const c = canvas.getContext('2d');
  const ramp = c.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (const [at, alpha] of [[0, 1], [0.22, 0.9], [0.5, 0.48], [0.78, 0.13], [1, 0]]) ramp.addColorStop(at, `rgba(0,0,0,${alpha})`);
  c.fillStyle = ramp;
  c.fillRect(0, 0, 128, 128);
  return canvas;
}

export function createLighting() {
  const layer = document.createElement('canvas'), c = layer.getContext('2d');
  const spot = beam();

  function draw(ctx, sim, view, lights) {
    const { width, height } = ctx.canvas;
    const w = Math.ceil(width / REDUCTION), h = Math.ceil(height / REDUCTION);
    if (layer.width !== w || layer.height !== h) { layer.width = w; layer.height = h; }
    const shade = shades[sim.level.phase] ?? shades.day;
    const depth = shade.depth + (overcast[sim.level.weather] ?? 0);
    const sx = w / view.width, sy = h / view.height;
    c.setTransform(sx, 0, 0, sy, -view.x * sx, -view.y * sy);
    c.globalCompositeOperation = 'copy';
    c.globalAlpha = 1;
    // The keep turns away from a low sun on its left, so its right wing falls
    // into shade. This gives a flat stack of blocks one large rounded form.
    const ward = sim.level.sections[0];
    const form = c.createLinearGradient(ward.left - 20, 0, ward.right + 60, 40);
    form.addColorStop(0, `rgba(${shade.color},${depth})`);
    form.addColorStop(0.3, `rgba(${shade.color},${depth + shade.slope * 0.2})`);
    form.addColorStop(0.86, `rgba(${shade.color},${depth + shade.slope})`);
    form.addColorStop(1, `rgba(${shade.color},${depth})`);
    c.fillStyle = form;
    c.fillRect(view.x, view.y, view.width, view.height);
    c.globalCompositeOperation = 'destination-out';
    for (const { x, y, radius, power } of lights) {
      if (power <= 0 || x + radius < view.x || x - radius > view.x + view.width ||
          y + radius < view.y || y - radius > view.y + view.height) continue;
      c.globalAlpha = Math.min(1, power);
      c.drawImage(spot, x - radius, y - radius, radius * 2, radius * 2);
    }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    // Only what is already painted takes the shade; the sky layer behind the
    // canvas has its own time of day.
    ctx.globalCompositeOperation = 'source-atop';
    ctx.imageSmoothingEnabled = true;
    // Nothing is painted above the fort's roofline and the highest piece in
    // flight, so the open sky costs nothing.
    let maxHeight = 0;
    for (let i = 0; i < ward.heights.length; i++) if (ward.heights[i] > maxHeight) maxHeight = ward.heights[i];
    let top = ward.base - maxHeight * ward.storey;
    const source = sim.entities ? sim.entities.values() : sim.bodies;
    for (const e of source) top = Math.min(top, e.y - e.width / 2 - e.height);
    const row = Math.min(h - 1, Math.max(0, Math.floor((top - view.y) * sy)));
    ctx.drawImage(layer, 0, row, w, h - row, 0, row * height / h, width, (h - row) * height / h);
    ctx.restore();
  }
  return { draw };
}
