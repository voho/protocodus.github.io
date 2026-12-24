// Rotate the stage into its endpoint-to-endpoint frame to keep winding courses
// legible in a wide HUD panel. Start and finish always retain the same location.
export function makeRouteMap(canvas, base) {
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
  const scale = Math.min((width - 22) / Math.max(1, maxX - minX), (height - 18) / Math.max(1, maxY - minY));
  function screen([x, y]) {
    return [(x - (minX + maxX) / 2) * scale + width / 2, (y - (minY + maxY) / 2) * scale + height / 2];
  }
  const line = new Path2D();
  pts.forEach((p, i) => {
    const [x, y] = screen(p);
    if (i === 0) line.moveTo(x, y);
    else line.lineTo(x, y);
  });
  const layouts = new Map();
  function layout(reverse) {
    const layer = document.createElement('canvas');
    layer.width = width;
    layer.height = height;
    const ink = layer.getContext('2d');
    ink.lineJoin = 'round';
    ink.lineCap = 'round';
    ink.strokeStyle = '#1b211ddd';
    ink.lineWidth = 7;
    ink.stroke(line);
    ink.strokeStyle = '#efefe3';
    ink.lineWidth = 3;
    ink.stroke(line);
    for (const sector of base.sectors.slice(1)) {
      const p = base.sample(sector.start);
      const [x, y] = screen(project(p.x, p.z));
      ink.beginPath();
      ink.arc(x, y, 3.2, 0, Math.PI * 2);
      ink.fillStyle = '#202925';
      ink.fill();
      ink.lineWidth = 1.7;
      ink.stroke();
    }
    const [sx, sy] = screen(pts[reverse ? pts.length - 1 : 0]);
    ink.beginPath();
    ink.arc(sx, sy, 5, 0, Math.PI * 2);
    ink.fillStyle = '#ff874e';
    ink.fill();
    ink.lineWidth = 2;
    ink.strokeStyle = '#151c1a';
    ink.stroke();
    const [fx, fy] = screen(pts[reverse ? 0 : pts.length - 1]);
    ink.fillStyle = '#17211b';
    ink.fillRect(fx - 6, fy - 6, 12, 12);
    ink.fillStyle = '#faf6e5';
    ink.fillRect(fx - 4, fy - 4, 4, 4);
    ink.fillRect(fx, fy, 4, 4);
    layouts.set(reverse, layer);
    return layer;
  }
  return (reverse, car, ghost) => {
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(layouts.get(reverse) ?? layout(reverse), 0, 0);
    if (!car) return;
    if (ghost) {
      ctx.beginPath();
      ctx.arc(...screen(project(ghost.x, ghost.z)), 6, 0, Math.PI * 2);
      ctx.fillStyle = '#8fd0f0';
      ctx.fill();
      ctx.strokeStyle = '#151c19';
      ctx.lineWidth = 2.2;
      ctx.stroke();
    }
    const [x, y] = screen(project(car.x, car.z));
    ctx.beginPath();
    ctx.arc(x, y, 10, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 134, 80, 0.22)';
    ctx.fill();
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(car.heading - angle);
    ctx.beginPath();
    ctx.moveTo(0, -9);
    ctx.lineTo(6, 6);
    ctx.lineTo(0, 3);
    ctx.lineTo(-6, 6);
    ctx.closePath();
    ctx.fillStyle = '#ffa578';
    ctx.fill();
    ctx.strokeStyle = '#151c19';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.restore();
  };
}
