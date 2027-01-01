/* Words and numbers over the ice. */
import { lipOf } from './track.js';
import { SPLITS } from './run.js';

const $ = (name) => document.querySelector(`[data-${name}]`);
export const clockText = (t) => (t >= 60 ? `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}` : t.toFixed(2));
export const gapText = (d) => `${d < 0 ? '−' : '+'}${Math.abs(d).toFixed(2)}`;

export function createHud(track) {
  const time = $('time'), delta = $('delta'), bend = $('bend'), speed = $('speed'), load = $('load'), bar = $('g'), hint = $('hint'), map = $('map');
  const next = bend.parentElement, canvas = $('section'), c = canvas.getContext('2d');

  // The run from above, north up.
  const points = [];
  for (let s = 0; s <= track.finish; s += 6) { const m = track.centre(s); points.push([m.x, m.z]); }
  const xs = points.map((p) => p[0]), zs = points.map((p) => p[1]);
  const x0 = Math.min(...xs), z0 = Math.min(...zs);
  map.setAttribute('viewBox', `${x0 - 12} ${z0 - 12} ${Math.max(...xs) - x0 + 24} ${Math.max(...zs) - z0 + 24}`);
  const d = `M${points.map((p) => p.map((v) => v.toFixed(0)).join(' ')).join('L')}`;
  map.innerHTML = `<path d="${d}"/><path class="done" d="${d}"/><circle r="15"/>`;
  const [, done, dot] = map.children, whole = done.getTotalLength();
  done.style.strokeDasharray = whole;

  const shown = new Map();
  const put = (node, text) => { if (shown.get(node) !== text) { shown.set(node, text); node.textContent = text; } };
  const mid = {}, side = {};
  let deltaFor = 0, hintFor = 0, easedG = 1;

  /* A slice through the ice at the sled: where it is on the wall, and how much wall is left. */
  function section(sled, line) {
    const W = canvas.width, H = canvas.height, k = 46, x = W / 2, y = H - 26;
    track.centre(sled.s, mid);
    c.clearRect(0, 0, W, H);
    c.lineJoin = c.lineCap = 'round';
    c.beginPath();
    for (let i = -30; i <= 30; i++) {
      const rise = i < 0 ? mid.left : mid.right;
      track.across((Math.abs(i) / 30) * lipOf(rise), rise, side);
      c[i === -30 ? 'moveTo' : 'lineTo'](x + Math.sign(i) * side.a * k, y - side.h * k);
    }
    c.strokeStyle = '#fff'; c.lineWidth = 9; c.stroke();
    const at = (q, lift) => {
      const rise = q < 0 ? mid.left : mid.right;
      track.across(Math.min(Math.abs(q), lipOf(rise)), rise, side);
      const t = side.tilt, n = Math.sign(q) || 1;
      return [x + n * (side.a * k - Math.sin(t) * lift), y - side.h * k - Math.cos(t) * lift];
    };
    const [lx, ly] = at(line, 0);
    c.beginPath(); c.arc(lx, ly, 9, 0, 7); c.fillStyle = '#f3c34b'; c.fill();
    const [sx, sy] = at(sled.q, 21);
    c.beginPath(); c.arc(sx, sy, 15, 0, 7); c.fillStyle = '#c8102e'; c.fill();
    c.lineWidth = 5; c.stroke();
  }

  return {
    hint(text, seconds = Infinity) { if (text) put(hint, text); hint.classList.toggle('on', !!text); hintFor = seconds; },
    split(gap) {
      delta.className = gap === null ? 'on even' : gap <= 0 ? 'on up' : 'on down';
      delta.textContent = gap === null ? time.textContent : gapText(gap);
      deltaFor = 3.2;
    },
    reset() { delta.className = ''; deltaFor = 0; },
    update(run, line, dt) {
      const { sled } = run;
      put(time, clockText(run.time));
      put(speed, String(Math.round(sled.speed * 3.6)));
      easedG += ((run.phase === 'ride' || run.phase === 'done' ? sled.load : 1) - easedG) * Math.min(1, dt * 12);
      put(load, easedG.toFixed(1));
      bar.style.transform = `scaleX(${Math.min(1, easedG / 6).toFixed(3)})`;
      bar.classList.toggle('hard', easedG > 3.5);
      if (deltaFor > 0 && (deltaFor -= dt) <= 0) delta.classList.remove('on');
      if (hintFor > 0 && (hintFor -= dt) <= 0) hint.classList.remove('on');
      const far = sled.s + 10 + sled.speed * 1.5;
      const coming = track.bends.find((b) => far > b.from && sled.s < b.to - 8 && Math.abs(b.turn) > 10);
      next.classList.toggle('on', !!coming && run.phase !== 'done');
      if (coming) { put(bend, coming.name); next.classList.toggle('left', coming.turn > 0); }
      const go = Math.min(1, sled.s / track.finish);
      done.style.strokeDashoffset = whole * (1 - go);
      const p = done.getPointAtLength(whole * go);
      dot.setAttribute('cx', p.x); dot.setAttribute('cy', p.y);
      section(sled, line);
    },
    table(splits, best) {
      return splits.map((t, i) => {
        const gap = best ? t - best[i] : null;
        const name = i === SPLITS.length - 1 ? 'Finish' : `${SPLITS[i].toLocaleString('en')} m`;
        return `<tr><td>${name}</td><td>${clockText(t)}</td>${best ? `<td class="${gap <= 0 ? 'up' : 'down'}">${gapText(gap)}</td>` : ''}</tr>`;
      }).join('');
    },
  };
}
