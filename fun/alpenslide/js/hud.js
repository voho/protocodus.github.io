/* Words and numbers over the ice. */
import { lipOf } from './track.js';
import { SPLITS } from './run.js';

const $ = (name) => document.querySelector(`[data-${name}]`);
export const clockText = (t) => (t >= 60 ? `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}` : t.toFixed(2));
export const gapText = (d) => `${d < 0 ? '−' : '+'}${Math.abs(d).toFixed(2)}`;

export function createHud(track) {
  const ride = $('ride'), time = $('time'), delta = $('delta'), speed = $('speed'), load = $('load'), bar = $('g'), map = $('map');
  const event = $('event'), kicker = $('event-kicker'), name = $('event-name'), bestLine = $('best-line');
  const canvas = $('section'), c = canvas.getContext('2d');
  // The gauge is drawn, so it takes the page's colours from where the page keeps them.
  const css = getComputedStyle(document.documentElement), ink = (of) => css.getPropertyValue(of).trim();
  const PAPER = ink('--paper'), ICE = ink('--ice'), ACCENT = ink('--accent');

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
  let deltaFor = 0, saidFor = 0, easedG = 1, wasLow = false;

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
    c.strokeStyle = PAPER; c.lineWidth = 9; c.stroke();
    const at = (q, lift) => {
      const rise = q < 0 ? mid.left : mid.right;
      track.across(Math.min(Math.abs(q), lipOf(rise)), rise, side);
      const t = side.tilt, n = Math.sign(q) || 1;
      return [x + n * (side.a * k - Math.sin(t) * lift), y - side.h * k - Math.cos(t) * lift];
    };
    const [lx, ly] = at(line, 0);
    c.beginPath(); c.arc(lx, ly, 9, 0, 7); c.fillStyle = ICE; c.fill();
    const [sx, sy] = at(sled.q, 21);
    c.beginPath(); c.arc(sx, sy, 15, 0, 7); c.fillStyle = ACCENT; c.fill();
    c.lineWidth = 5; c.stroke();
  }

  return {
    show(on) { ride.hidden = !on; },
    best(seconds) { bestLine.hidden = !seconds; if (seconds) put(bestLine, `Best ${clockText(seconds)}`); },
    /* Something to tell the slider, in the upper middle, where the next bend is named when there is nothing to tell. */
    say(head, text, seconds = Infinity, tone = '') { put(kicker, head); put(name, text); event.dataset.tone = tone; saidFor = seconds; },
    split(gap) {
      if (gap === null) delete delta.dataset.ahead; else delta.dataset.ahead = String(gap <= 0);
      delta.textContent = gap === null ? time.textContent : gapText(gap);
      delta.hidden = false;
      deltaFor = 3.2;
    },
    reset() { delta.hidden = true; deltaFor = 0; saidFor = 0; },
    update(run, line, dt) {
      const { sled } = run;
      put(time, clockText(run.time));
      put(speed, String(Math.round(sled.speed * 3.6)));
      easedG += ((run.phase === 'ride' || run.phase === 'done' ? sled.load : 1) - easedG) * Math.min(1, dt * 12);
      put(load, easedG.toFixed(1));
      bar.style.transform = `scaleX(${Math.min(1, easedG / 6).toFixed(3)})`;
      bar.classList.toggle('hard', easedG > 3.5);
      if (deltaFor > 0 && (deltaFor -= dt) <= 0) delta.hidden = true;
      if (saidFor > 0) saidFor -= dt;
      const far = sled.s + 10 + sled.speed * 1.5;
      const coming = saidFor <= 0 && run.phase !== 'done' && track.bends.find((b) => far > b.from && sled.s < b.to - 8 && Math.abs(b.turn) > 10);
      if (coming) { put(kicker, coming.turn > 0 ? '← Left' : 'Right →'); put(name, coming.name); event.dataset.tone = ''; }
      event.hidden = saidFor <= 0 && !coming;
      // At the start the upper middle is the start house's board, so the word goes under the slider.
      const low = run.phase === 'block' || run.phase === 'push';
      if (low !== wasLow) event.classList.toggle('low', wasLow = low);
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
