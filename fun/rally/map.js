// Rotate the stage into its endpoint-to-endpoint frame to keep winding courses
// legible in a wide HUD panel. Start and finish always retain the same location.
// `ink` scales the pen for a map that is shown larger or smaller than its canvas.
export function makeRouteMap(canvas, base, ink = 1) {
  const ctx = canvas.getContext('2d');
  const { width, height } = canvas;
  const first = base.points[0],
    end = base.points.at(-1);
  const angle = Math.atan2(end.z - first.z, end.x - first.x) - 0.19;
  const c = Math.cos(angle),
    s = Math.sin(angle);
  function project(x, z) {
    return [(x - first.x) * c + (z - first.z) * s, -(x - first.x) * s + (z - first.z) * c];
  }
  const pts = base.points.map((p) => project(p.x, p.z));
  const xs = pts.map((p) => p[0]),
    ys = pts.map((p) => p[1]);
  const minX = Math.min(...xs),
    maxX = Math.max(...xs),
    minY = Math.min(...ys),
    maxY = Math.max(...ys);
  const scale = Math.min((width - 22 * ink) / Math.max(1, maxX - minX), (height - 22 * ink) / Math.max(1, maxY - minY));
  function screen([x, y]) {
    return [(x - (minX + maxX) / 2) * scale + width / 2, (y - (minY + maxY) / 2) * scale + height / 2];
  }
  const trace = pts.map(screen);
  function path(from, to) {
    const line = new Path2D();
    for (let i = from; i < to; i++) line.lineTo(...trace[i]);
    return line;
  }
  const line = path(0, trace.length);
  const layouts = new Map();
  function layout(reverse) {
    const layer = document.createElement('canvas');
    layer.width = width;
    layer.height = height;
    const pen = layer.getContext('2d');
    pen.lineJoin = 'round';
    pen.lineCap = 'round';
    pen.strokeStyle = '#1b211ddd';
    pen.lineWidth = 7 * ink;
    pen.stroke(line);
    pen.strokeStyle = '#efefe3';
    pen.lineWidth = 3 * ink;
    pen.stroke(line);
    for (const sector of base.sectors.slice(1)) {
      const p = base.sample(sector.start);
      const [x, y] = screen(project(p.x, p.z));
      pen.beginPath();
      pen.arc(x, y, 3.2 * ink, 0, Math.PI * 2);
      pen.fillStyle = '#202925';
      pen.fill();
      pen.lineWidth = 1.7 * ink;
      pen.stroke();
    }
    const [sx, sy] = screen(pts[reverse ? pts.length - 1 : 0]);
    pen.beginPath();
    pen.arc(sx, sy, 5 * ink, 0, Math.PI * 2);
    pen.fillStyle = '#ff874e';
    pen.fill();
    pen.lineWidth = 2 * ink;
    pen.strokeStyle = '#151c1a';
    pen.stroke();
    const [fx, fy] = screen(pts[reverse ? 0 : pts.length - 1]);
    pen.fillStyle = '#17211b';
    pen.fillRect(fx - 6 * ink, fy - 6 * ink, 12 * ink, 12 * ink);
    pen.fillStyle = '#faf6e5';
    pen.fillRect(fx - 4 * ink, fy - 4 * ink, 4 * ink, 4 * ink);
    pen.fillRect(fx, fy, 4 * ink, 4 * ink);
    layouts.set(reverse, layer);
    return layer;
  }
  return (reverse, car, ghost) => {
    ctx.clearRect(0, 0, width, height);
    // While driving the view shows through the road still to come.
    ctx.globalAlpha = car ? 0.62 : 1;
    ctx.drawImage(layouts.get(reverse) ?? layout(reverse), 0, 0);
    if (!car) return;
    // The road behind the car is filled in, so the tip of the colour is the car.
    const [x, y] = screen(project(car.x, car.z));
    const along = reverse ? base.length - car.distance : car.distance;
    const next = base.points.findIndex((p) => p.distance > along), cut = next < 0 ? trace.length : next;
    const driven = reverse ? path(cut, trace.length) : path(0, cut);
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.lineWidth = 4.5 * ink;
    ctx.strokeStyle = '#ff6a33';
    ctx.globalAlpha = 0.8;
    ctx.stroke(driven);
    ctx.globalAlpha = 1;
    if (ghost) {
      ctx.beginPath();
      ctx.arc(...screen(project(ghost.x, ghost.z)), 6 * ink, 0, Math.PI * 2);
      ctx.fillStyle = '#8fd0f0';
      ctx.fill();
      ctx.strokeStyle = '#151c19';
      ctx.lineWidth = 2.2 * ink;
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(x, y, 13 * ink, 0, Math.PI * 2);
    ctx.fillStyle = '#ff6a33';
    ctx.fill();
    ctx.lineWidth = 2.5 * ink;
    ctx.strokeStyle = '#fff';
    ctx.stroke();
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(car.heading - angle);
    ctx.scale(ink, ink);
    ctx.beginPath();
    ctx.moveTo(0, -9);
    ctx.lineTo(6.5, 6);
    ctx.lineTo(0, 2.5);
    ctx.lineTo(-6.5, 6);
    ctx.closePath();
    ctx.fillStyle = '#fff';
    ctx.fill();
    ctx.restore();
  };
}
