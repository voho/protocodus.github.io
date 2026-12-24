// The debrief after a finish: how the gap to the ghost grew and shrank.
import { createGhost } from './ghost.js';

const signed = (gap) => (gap < 0 ? '−' : '+') + Math.abs(gap).toFixed(1) + ' s';
const samples = 120;

// Seconds behind the ghost (negative: ahead) at even steps along the stage,
// and the sector that cost the most.
export function compareRuns({ trace, time }, ghost, route) {
  const run = createGhost({ trace, time });
  const at = (d) => run.timeAt(d) - ghost.timeAt(d);
  const gaps = Array.from({ length: samples + 1 }, (_, i) => (i ? at((i / samples) * route.length) : 0));
  gaps[samples] = time - ghost.time;
  const ends = [0, ...route.sectors.map((s, i) => (i === route.sectors.length - 1 ? gaps[samples] : at(s.end)))];
  const losses = route.sectors.map((sector, i) => ({ index: i, name: sector.name, loss: ends[i + 1] - ends[i] }));
  return { gaps, worst: losses.reduce((a, b) => (b.loss > a.loss ? b : a)) };
}

export function drawGap(figure, { gaps, worst }, ghost, route) {
  const reach = Math.max(0.5, ...gaps.map(Math.abs)) * 1.08;
  const width = 400, height = 88, middle = height / 2;
  const x = (i) => (i / samples) * width, y = (gap) => middle + (gap / reach) * middle;
  const line = gaps.map((gap, i) => `${x(i).toFixed(1)} ${y(gap).toFixed(1)}`).join('L');
  const area = `M0 ${middle}L${line}L${width} ${middle}Z`;
  const final = gaps[samples];
  const advice = worst.loss < 0.1 ? 'You were faster in every sector.' : `${worst.name} cost the most: ${worst.loss.toFixed(1)} s.`;
  figure.innerHTML = `<figcaption><b>Gap to ${ghost.label}</b><output>${signed(final)}</output></figcaption>
    <div class="gap-plot"><span>Ahead</span><span>Behind</span>
      <svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" role="img" aria-label="Gap to ${ghost.label} along the stage, ${signed(final)} at the finish. ${advice}">
        <clipPath id="gap-ahead"><rect width="${width}" height="${middle}"/></clipPath>
        <clipPath id="gap-behind"><rect y="${middle}" width="${width}" height="${middle}"/></clipPath>
        ${route.sectors.slice(0, -1).map((s) => `<path class="gap-sector" d="M${((s.end / route.length) * width).toFixed(1)} 0V${height}"/>`).join('')}
        <path class="gap-ahead" clip-path="url(#gap-ahead)" d="${area}"/><path class="gap-behind" clip-path="url(#gap-behind)" d="${area}"/>
        <path class="gap-zero" d="M0 ${middle}H${width}"/><path class="gap-line" d="M${line}"/>
      </svg><i class="gap-cursor" hidden></i></div><p>${advice}</p>`;
  const plot = figure.querySelector('.gap-plot'), cursor = figure.querySelector('.gap-cursor'), output = figure.querySelector('output');
  plot.onpointermove = (e) => {
    const box = plot.getBoundingClientRect(), t = Math.min(1, Math.max(0, (e.clientX - box.left) / box.width));
    cursor.hidden = false;
    cursor.style.left = t * 100 + '%';
    output.textContent = `${((t * route.length) / 1000).toFixed(2)} km · ${signed(gaps[Math.round(t * samples)])}`;
  };
  plot.onpointerleave = () => {
    cursor.hidden = true;
    output.textContent = signed(final);
  };
}
