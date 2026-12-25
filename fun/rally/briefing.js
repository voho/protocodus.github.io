const orange = '#ff7848';
const cream = '#f1eee0';
const muted = '#b0c0ab';

function label(ctx, value, x, y, options = {}) {
  const { size = 12, color = cream, weight = 600, align = 'left' } = options;
  ctx.font = `${weight} ${size}px Inter, Arial, sans-serif`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(value, x, y);
}

// The plan view keeps its geography when the driver reverses the route.
function makeProjection(route, width, height) {
  const small = width < 540;
  const angle = small ? -0.52 : -0.28;
  const c = Math.cos(angle),
    s = Math.sin(angle);
  const rotate = (x, z) => [-z * c - x * s, -z * s + x * c];
  const points = route.points.map((p) => rotate(p.x, p.z));
  const xs = points.map((p) => p[0]),
    ys = points.map((p) => p[1]);
  const left = Math.min(...xs),
    right = Math.max(...xs),
    top = Math.min(...ys),
    bottom = Math.max(...ys);
  const scale = Math.min(
    (width - (small ? 64 : 116)) / Math.max(1, right - left),
    (height - (small ? 75 : 84)) / Math.max(1, bottom - top)
  );
  const offsetX = (width - (left + right) * scale) / 2,
    offsetY = (height - (top + bottom) * scale) / 2;
  function screen(x, z) {
    const [rx, ry] = rotate(x, z);
    return { x: rx * scale + offsetX, y: ry * scale + offsetY };
  }
  function world(x, y) {
    const rx = (x - offsetX) / scale,
      ry = (y - offsetY) / scale;
    return { x: -rx * s + ry * c, z: -rx * c - ry * s };
  }
  return { screen, world, scale };
}

function surveyGrid(view, land, width, height) {
  const size = width < 540 ? 4 : 5;
  const cols = Math.ceil(width / size) + 1,
    rows = Math.ceil(height / size) + 1;
  const heights = new Float32Array(cols * rows);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const { x, z } = view.world(i * size, j * size);
      heights[j * cols + i] = land.datum + land.height(x, z);
    }
  }
  const low = heights.reduce((a, h) => Math.min(a, h)),
    span = heights.reduce((a, h) => Math.max(a, h)) - low;
  // Alpine slopes would fill the map with lines at the usual interval.
  return { size, cols, rows, heights, low, span, interval: span > 450 ? 50 : span > 220 ? 20 : 10 };
}

function drawRelief(ctx, grid, view) {
  const { cols, rows, heights, size, low } = grid,
    span = Math.max(120, grid.span);
  const bitmap = document.createElement('canvas');
  bitmap.width = cols;
  bitmap.height = rows;
  const paper = bitmap.getContext('2d');
  const image = paper.createImageData(cols, rows);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const k = j * cols + i,
        h = heights[k];
      const dx =
        ((heights[j * cols + Math.min(cols - 1, i + 1)] - heights[j * cols + Math.max(0, i - 1)]) *
          view.scale) /
        (2 * size);
      const dy =
        ((heights[Math.min(rows - 1, j + 1) * cols + i] - heights[Math.max(0, j - 1) * cols + i]) *
          view.scale) /
        (2 * size);
      const shade = Math.max(-1, Math.min(1, 0.9 * dy + 0.95 * dx));
      const tint = Math.max(0, Math.min(1, (h - low) / span));
      const n = k * 4;
      image.data[n] = 28 + 21 * tint + 13 * shade;
      image.data[n + 1] = 41 + 24 * tint + 19 * shade;
      image.data[n + 2] = 36 + 13 * tint + 14 * shade;
      image.data[n + 3] = 255;
    }
  }
  paper.putImageData(image, 0, 0);
  ctx.drawImage(bitmap, -size / 2, -size / 2, cols * size, rows * size);
}

// Marching squares with a centre-height decision at saddle cells.
function drawContours(ctx, grid, view, route, width, height, reserved) {
  const { cols, rows, heights, size, interval } = grid,
    fine = new Path2D(),
    index = new Path2D();
  const anchors = new Map();
  function edge(field, a, b, ax, ay, bx, by, level) {
    if (a > level === b > level) return;
    const t = (level - a) / (b - a);
    field.push([ax + (bx - ax) * t, ay + (by - ay) * t]);
  }
  for (let j = 0; j < rows - 1; j++) {
    for (let i = 0; i < cols - 1; i++) {
      const k = j * cols + i,
        a = heights[k],
        b = heights[k + 1],
        c = heights[k + cols + 1],
        d = heights[k + cols];
      const low = Math.min(a, b, c, d),
        high = Math.max(a, b, c, d);
      for (let level = interval * Math.ceil(low / interval); level < high; level += interval) {
        const x = i * size,
          y = j * size,
          hits = [];
        edge(hits, a, b, x, y, x + size, y, level);
        edge(hits, b, c, x + size, y, x + size, y + size, level);
        edge(hits, c, d, x + size, y + size, x, y + size, level);
        edge(hits, d, a, x, y + size, x, y, level);
        if (hits.length < 2) continue;
        const target = level % (5 * interval) === 0 ? index : fine;
        if (hits.length === 4 && (a + b + c + d) / 4 > level !== a > level) hits.push(hits.shift());
        for (let n = 0; n < hits.length; n += 2) {
          const [sx, sy] = hits[n],
            [ex, ey] = hits[n + 1];
          target.moveTo(sx, sy);
          target.lineTo(ex, ey);
        }
        // Reserve sparse labels on index contours, away from the road annotations.
        if (level % (5 * interval) || i % 13 || x < 32 || x > width - 44 || y < 38 || y > height - 28) continue;
        if (reserved.some((r) => x > r.x - 22 && x < r.x + r.w + 22 && y > r.y - 11 && y < r.y + r.h + 11))
          continue;
        const world = view.world(x, y);
        const clearance = route.project(world.x, world.z).offset * view.scale;
        if (clearance < 24) continue;
        const score = clearance - Math.abs(x - width * 0.53) * 0.085;
        if (score > (anchors.get(level)?.score ?? -Infinity)) anchors.set(level, { x, y, score });
      }
    }
  }
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(170,193,148,.38)';
  ctx.lineWidth = 0.65;
  ctx.stroke(fine);
  ctx.strokeStyle = 'rgba(192,209,165,.65)';
  ctx.lineWidth = 0.95;
  ctx.stroke(index);
  const used = [];
  for (const [alt, p] of anchors) {
    if (used.some((o) => Math.hypot(p.x - o.x, p.y - o.y) < 68)) continue;
    used.push(p);
    ctx.fillStyle = '#304136';
    ctx.fillRect(p.x - 12, p.y - 5, 24, 11);
    label(ctx, String(alt), p.x, p.y, { size: 9, color: '#cad4b7', align: 'center', weight: 550 });
  }
}

function markers(route, view, width, height) {
  const compact = width < 560;
  const roadPixels = route.points.filter((_, i) => i % 3 === 0).map((p) => view.screen(p.x, p.z));
  const occupied = [
    { x: 0, y: 0, w: 109, h: 30 },
    { x: width - 42, y: 0, w: 42, h: 47 },
    { x: 0, y: height - 33, w: 95, h: 32 }
  ];
  return [
    ...route.sectors.map((sector, i) => ({
      d: sector.start,
      name: i ? sector.name : compact ? 'Start' : 'Start · ' + sector.name,
      id: i + 1
    })),
    { d: route.length, name: 'Finish', id: 0 }
  ].map((mark) => {
    const p = route.sample(mark.d),
      point = view.screen(p.x, p.z);
    // Interior split names sit on alternating sides of the road in a wide view.
    const showName = !compact || mark.id === 0 || mark.id === 1;
    const text = mark.name;
    const w = Math.round(text.length * (compact ? 6.1 : 6.8)) + 15;
    const h = compact ? 20 : 22;
    const above = point.y < 56 ? false : point.y > height - 58 ? true : mark.id % 2 === 1;
    let box,
      best = Infinity;
    for (const gap of [14, 27, 40]) {
      for (const direction of [above, !above]) {
        for (const shift of [0, -0.22, 0.22]) {
          const x = Math.max(5, Math.min(width - w - 5, point.x - w / 2 + shift * w));
          const y = Math.max(6, Math.min(height - h - 8, point.y + (direction ? -h - gap : gap)));
          const crossings = roadPixels.filter(
            (p) => p.x > x - 3 && p.x < x + w + 3 && p.y > y - 3 && p.y < y + h + 3
          ).length;
          const blocked = occupied.some(
            (r) => x < r.x + r.w + 3 && x + w > r.x - 3 && y < r.y + r.h + 3 && y + h > r.y - 3
          );
          const score =
            (blocked ? 1000 : 0) +
            crossings * 8 +
            gap * 0.08 +
            Math.abs(shift) * 4 +
            (direction === above ? 0 : 0.8);
          if (score < best) {
            box = { x, y, w, h };
            best = score;
          }
        }
      }
    }
    if (showName) occupied.push(box);
    return { ...mark, point, showName, text, box };
  });
}

function drawRoute(ctx, view, route, marks, compact) {
  const path = new Path2D();
  route.points.forEach((p, i) => {
    const pt = view.screen(p.x, p.z);
    if (i === 0) path.moveTo(pt.x, pt.y);
    else path.lineTo(pt.x, pt.y);
  });
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#1b241f';
  ctx.lineWidth = compact ? 6.3 : 8;
  ctx.stroke(path);
  ctx.strokeStyle = orange;
  ctx.lineWidth = compact ? 3 : 3.8;
  ctx.stroke(path);
  for (const fraction of [0.13, 0.36, 0.62, 0.9]) {
    const d = route.length * fraction,
      a = route.sample(d - 6),
      b = route.sample(d + 6);
    const start = view.screen(a.x, a.z),
      end = view.screen(b.x, b.z);
    const length = Math.hypot(end.x - start.x, end.y - start.y);
    if (!length) continue;
    const dx = (end.x - start.x) / length,
      dy = (end.y - start.y) / length;
    const x = (start.x + end.x) / 2,
      y = (start.y + end.y) / 2;
    ctx.beginPath();
    ctx.moveTo(x - 3 * dx + 2.6 * dy, y - 3 * dy - 2.6 * dx);
    ctx.lineTo(x + 2.5 * dx, y + 2.5 * dy);
    ctx.lineTo(x - 3 * dx - 2.6 * dy, y - 3 * dy + 2.6 * dx);
    ctx.strokeStyle = '#f6eed8';
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }
  for (const mark of marks) {
    const { x, y } = mark.point;
    if (mark.showName) {
      const b = mark.box,
        anchorX = Math.max(b.x + 5, Math.min(b.x + b.w - 5, x));
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(anchorX, b.y > y ? b.y : b.y + b.h);
      ctx.strokeStyle = '#d5d9b9';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = '#1c2924';
      ctx.fillRect(b.x, b.y, b.w, b.h);
      ctx.strokeStyle = '#8c9b7d';
      ctx.lineWidth = 0.75;
      ctx.strokeRect(b.x + 0.5, b.y + 0.5, b.w - 1, b.h - 1);
      label(ctx, mark.text, b.x + b.w / 2, b.y + b.h / 2 + 0.5, { align: 'center', size: compact ? 10 : 11 });
    }
    if (mark.id === 0) {
      ctx.fillStyle = '#18231e';
      ctx.fillRect(x - 7, y - 7, 14, 14);
      for (let i = 0; i < 3; i++)
        for (let j = 0; j < 3; j++) {
          ctx.fillStyle = (i + j) % 2 ? '#18231e' : cream;
          ctx.fillRect(x - 5.25 + 3.5 * i, y - 5.25 + 3.5 * j, 3.5, 3.5);
        }
      continue;
    }
    ctx.beginPath();
    ctx.arc(x, y, compact ? 7.4 : 8.4, 0, 2 * Math.PI);
    ctx.fillStyle = mark.id === 1 ? orange : '#203028';
    ctx.fill();
    ctx.strokeStyle = mark.id === 1 ? '#202720' : cream;
    ctx.lineWidth = 1.4;
    ctx.stroke();
    label(ctx, String(mark.id), x, y + 0.6, {
      align: 'center',
      size: compact ? 9 : 10,
      color: mark.id === 1 ? '#19231d' : cream,
      weight: 800
    });
  }
}

function mapKey(ctx, view, land, interval, width, height) {
  const small = width < 560,
    left = small ? 11 : 17;
  ctx.fillStyle = '#17241fdb';
  ctx.fillRect(left - 3, 8, small ? 86 : 101, 19);
  label(ctx, `${interval} m contours`, left + 3, 18, { size: small ? 10 : 12, weight: 550, color: '#dbe1cb' });
  // Project a true-north vector through the same transform as the route.
  const geo = land.location(0, 0),
    north = land.local(geo.latitude + 0.001, geo.longitude);
  const zero = view.screen(0, 0),
    tip = view.screen(north.x, north.z);
  const len = Math.hypot(tip.x - zero.x, tip.y - zero.y),
    dx = (tip.x - zero.x) / len,
    dy = (tip.y - zero.y) / len;
  const cx = width - (small ? 20 : 27),
    cy = 31;
  ctx.fillStyle = '#16231edb';
  ctx.beginPath();
  ctx.arc(cx, cy, 15, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(cx + 11 * dx, cy + 11 * dy);
  ctx.lineTo(cx - 6 * dx + 4 * dy, cy - 6 * dy - 4 * dx);
  ctx.lineTo(cx - 3 * dx, cy - 3 * dy);
  ctx.closePath();
  ctx.fillStyle = cream;
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(cx + 11 * dx, cy + 11 * dy);
  ctx.lineTo(cx - 6 * dx - 4 * dy, cy - 6 * dy + 4 * dx);
  ctx.lineTo(cx - 3 * dx, cy - 3 * dy);
  ctx.closePath();
  ctx.fillStyle = '#8f9e8f';
  ctx.fill();
  label(ctx, 'N', cx, cy - 20, { size: 10, align: 'center' });
  const bar = [100, 250, 500].filter((m) => m * view.scale <= (small ? 49 : 93)).at(-1) ?? 100;
  const bw = bar * view.scale,
    y = height - 13;
  ctx.fillStyle = '#17241fdb';
  ctx.fillRect(left - 4, y - 15, bw + 12, 24);
  label(ctx, bar + ' m', left, y - 8, { size: 10, weight: 550 });
  ctx.beginPath();
  ctx.moveTo(left, y);
  ctx.lineTo(left + bw, y);
  ctx.strokeStyle = cream;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.strokeStyle = '#71806e';
  ctx.beginPath();
  ctx.moveTo(left + bw / 2, y);
  ctx.lineTo(left + bw, y);
  ctx.stroke();
}

function drawProfile(ctx, points, route, { datum, datumName }, width, height, mapH) {
  const compact = width < 560;
  ctx.fillStyle = '#18211e';
  ctx.fillRect(0, mapH, width, height - mapH);
  ctx.fillStyle = '#536354';
  ctx.fillRect(0, mapH, width, 1);
  label(ctx, 'Elevation', compact ? 11 : 18, mapH + 15, { size: compact ? 12 : 14, weight: 700 });
  label(ctx, datumName, width - (compact ? 11 : 18), mapH + 15, { size: 10, color: muted, align: 'right' });
  const x0 = compact ? 34 : 48,
    x1 = width - (compact ? 15 : 22),
    y0 = height - 21,
    y1 = mapH + 29;
  const min = Math.floor(Math.min(...points.map((p) => p.y + datum)) / 10) * 10;
  const max = Math.max(min + 10, Math.ceil(Math.max(...points.map((p) => p.y + datum)) / 10) * 10);
  const x = (d) => x0 + ((x1 - x0) * d) / route.length,
    y = (h) => y0 - ((y0 - y1) * (h - min)) / (max - min);
  const profile = new Path2D();
  points.forEach((p, i) => {
    const px = x(p.distance),
      py = y(p.y + datum);
    if (i === 0) profile.moveTo(px, py);
    else profile.lineTo(px, py);
  });
  const fill = new Path2D(profile);
  fill.lineTo(x1, y0);
  fill.lineTo(x0, y0);
  fill.closePath();
  const gradient = ctx.createLinearGradient(0, y1, 0, y0);
  gradient.addColorStop(0, '#e176476a');
  gradient.addColorStop(1, '#e176470e');
  ctx.fillStyle = gradient;
  ctx.fill(fill);
  const steps = y0 - y1 > 70 ? 2 : 1;
  for (let i = 0; i <= steps; i++) {
    const n = min + ((max - min) * i) / steps;
    ctx.strokeStyle = '#536153';
    ctx.lineWidth = 0.6;
    ctx.beginPath();
    ctx.moveTo(x0, y(n));
    ctx.lineTo(x1, y(n));
    ctx.stroke();
    label(ctx, Math.round(n).toString(), x0 - 7, y(n), { size: 10, align: 'right', color: muted });
  }
  ctx.save();
  ctx.setLineDash([2, 4]);
  ctx.strokeStyle = '#a5ac91';
  ctx.lineWidth = 0.8;
  for (const sector of route.sectors.slice(1)) {
    const px = x(sector.start);
    ctx.beginPath();
    ctx.moveTo(px, y1);
    ctx.lineTo(px, y0);
    ctx.stroke();
  }
  ctx.restore();
  ctx.strokeStyle = orange;
  ctx.lineWidth = compact ? 1.8 : 2.4;
  ctx.lineJoin = 'round';
  ctx.stroke(profile);
  const step = route.length > 7000 ? 2000 : 1000;
  for (let d = 0; d < route.length; d += step) {
    if (x1 - x(d) < 44) continue;
    label(ctx, (d / 1000).toFixed(0), x(d), y0 + 11, { size: 10, color: muted, align: 'center' });
  }
  label(ctx, (route.length / 1000).toFixed(2) + ' km', x1, y0 + 11, { size: 10, color: cream, align: 'right' });
}

export function drawBriefing(canvas, route, land, name) {
  const rect = canvas.getBoundingClientRect();
  const width = Math.max(1, Math.round(rect.width || canvas.clientWidth || 740));
  const height = Math.max(1, Math.round(rect.height || canvas.clientHeight || 420));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const mapH = Math.round(height * 0.695);
  const view = makeProjection(route, width, mapH),
    grid = surveyGrid(view, land, width, mapH);
  const marks = markers(route, view, width, mapH);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, width, mapH);
  ctx.clip();
  drawRelief(ctx, grid, view);
  drawContours(
    ctx,
    grid,
    view,
    route,
    width,
    mapH,
    marks.filter((m) => m.showName).map((m) => m.box)
  );
  drawRoute(ctx, view, route, marks, width < 560);
  mapKey(ctx, view, land, grid.interval, width, mapH);
  ctx.restore();
  drawProfile(ctx, route.points, route, land, width, height, mapH);

  const elevations = route.points.map((p) => p.y + land.datum);
  const splits = route.sectors.map(
    (s, i) => `Sector ${i + 1}, ${s.name}, begins at ${(s.start / 1000).toFixed(2)} km.`
  );
  const summary = `${name} runs ${(route.length / 1000).toFixed(2)} km. ${splits.join(' ')} The road ranges from ${Math.round(Math.min(...elevations))} to ${Math.round(Math.max(...elevations))} metres above sea level. The map shows surveyed terrain contours at ${grid.interval}-metre intervals and the elevation profile of the rally road.`;
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', summary);
  return summary;
}
