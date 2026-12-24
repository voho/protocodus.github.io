/* The Journey map: one painted panel per region with a road through its six
   rivers. Built once, then only its stars and locks change. */
import { image } from './art.js';
import { THEMES } from './scenery.js';
import { VEHICLES } from './physics.js';
import { REGIONS, LEVELS, spanMetres } from './journey.js';
import { badgeState, medal } from './badges.js';
import { cleared, nextLevel, progressOf, starCount, unlocked } from './progress.js';

const STAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3.2 2.6 5.3 5.8.8-4.2 4.1 1 5.8L12 16.5l-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z"/></svg>';
const LOCK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M8 11V8a4 4 0 0 1 8 0v3"/><rect x="5.5" y="11" width="13" height="9" rx="2.5" fill="currentColor"/></svg>';
export const starRow = (stars) => `<span class="star-row" aria-hidden="true">${stars.map((on) => `<i class="${on ? 'on' : ''}">${STAR}</i>`).join('')}</span>`;
export const HAZARDS = { snow: 'Heavy snow', wind: 'Strong wind', quake: 'Earthquakes', rocks: 'Falling rocks' };

const stopHeight = (i) => [62, 42, 58, 36, 54, 40][i];
const FACES = ['valley', 'desert', 'snow', 'tropical-island', 'city', 'forest', 'canadian-forest', 'mesa'];
function paintRegion(canvas, theme) {
  const img = image(THEMES[theme].sky), ctx = canvas.getContext('2d');
  const { width, height } = canvas, k = Math.max(width / img.width, height / img.height);
  ctx.drawImage(img, (width - img.width * k) / 2, (height - img.height * k) * 0.62, img.width * k, img.height * k);
}

export function createAtlas(root) {
  let first = 0;
  root.innerHTML = REGIONS.map((region, r) => {
    const levels = LEVELS.slice(first, first += region.levels.length);
    const x = (i) => 8.5 + i * 16.6;
    const road = levels.map((_, i) => (i ? `S${x(i) - 8.3} ${stopHeight(i)} ${x(i)} ${stopHeight(i)}` : `M-4 58S2 ${stopHeight(0)} ${x(0)} ${stopHeight(0)}`)).join('');
    return `<section class="region" style="--i:${r}">
      <canvas width="960" height="300" aria-hidden="true"></canvas>
      <header><h3>${region.name}</h3><p>${region.note}</p><span class="region-stars" data-region="${r}"></span></header>
      <svg class="route" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="${road}S98 50 104 50"/><path d="${road}S98 50 104 50"/></svg>
      <ol>${levels.map((level, i) => `<li style="--x:${x(i)}%;--y:${stopHeight(i)}%"><button type="button" data-level="${level.index}" data-analytics-ignore><b>${level.index + 1}</b><span class="lock">${LOCK}</span><span data-stars></span></button><span class="stop-name">${level.name}<small></small></span></li>`).join('')}</ol>
    </section>`;
  }).join('') + '<section class="badges"><h3>Badges <span data-badge-count></span></h3><ul data-badges></ul></section>';
  root.querySelectorAll('canvas').forEach((canvas, i) => paintRegion(canvas, FACES[i]));

  return {
    refresh(currentSeed, loadOf) {
      const next = nextLevel(LEVELS);
      for (const button of root.querySelectorAll('[data-level]')) {
        const level = LEVELS[button.dataset.level], open = unlocked(LEVELS, level.index), { stars, best } = progressOf(level.seed), load = loadOf(level.seed);
        button.disabled = !open;
        button.classList.toggle('cleared', cleared(level.seed));
        button.classList.toggle('next', level === next);
        button.toggleAttribute('aria-current', level.seed === currentSeed);
        button.querySelector('[data-stars]').innerHTML = open ? starRow(stars) : '';
        const facts = [VEHICLES[level.vehicle].name, `${spanMetres(level)} m`, level.hazard && HAZARDS[level.hazard.kind], best && `best $${best.toLocaleString('en-US')}`, load && `carried ${load} times the weight`].filter(Boolean).join(', ');
        button.nextElementSibling.querySelector('small').textContent = load ? `held ${load}×` : '';
        button.title = open ? `${level.name}: ${facts}` : 'Finish earlier rivers to open this one';
        button.setAttribute('aria-label', `Level ${level.index + 1}, ${level.name}. ${facts}. ${open ? `${starCount(level.seed)} of 3 stars` : 'Locked'}.`);
      }
      const badges = badgeState();
      root.querySelector('[data-badge-count]').textContent = `${badges.filter((b) => b.earned).length} of ${badges.length}`;
      root.querySelector('[data-badges]').innerHTML = badges.map((b) => `<li class="${b.earned ? 'on' : ''}">${medal(b)}<div><b>${b.name}</b><small>${b.how}${b.progress && !b.earned && b.progress[0] ? ` (${b.progress.join(' of ')})` : ''}</small></div></li>`).join('');
      const totals = REGIONS.map((_, r) => LEVELS.filter((l) => l.region === r).reduce((sum, l) => sum + starCount(l.seed), 0));
      root.querySelectorAll('[data-region]').forEach((el, r) => { el.innerHTML = `${STAR}${totals[r]}/18`; });
      return totals.reduce((a, b) => a + b, 0);
    },
    focus() {
      const target = root.querySelector('[aria-current]') ?? root.querySelector('.next');
      target?.focus({ preventScroll: true });
      target?.closest('.region').scrollIntoView({ block: 'center' });
    },
  };
}
