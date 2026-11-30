import { STAGES, createRouteLayout } from './route.js';
import { CARS } from './garage.js';
import { createAudio } from './audio.js';
import { driveRoute, stageTime } from './run.js';
import { makeRouteMap } from './map.js';
import { measureDisplayCadence, nextPaint } from './loading.js';

const $ = (id) => document.getElementById(id);
const icon = (id) => `<svg aria-hidden="true"><use href="#i-${id}"/></svg>`;
function read(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem('rally-atlas.' + key)) ?? fallback;
  } catch {
    return fallback;
  }
}
function save(key, value) {
  try {
    localStorage.setItem('rally-atlas.' + key, JSON.stringify(value));
  } catch {
    /* Private sessions still allow a full run. */
  }
}
let redrawBriefing;
$('route-briefing').addEventListener('click', async () => {
  const dialog = $('map-dialog');
  dialog.showModal();
  const { drawBriefing } = await import('./briefing.js');
  redrawBriefing = () => {
    if (dialog.open) $('map-description').textContent = drawBriefing($('briefing-chart'), route);
  };
  redrawBriefing();
});
$('map-close').onclick = () => $('map-dialog').close();
new ResizeObserver(() => redrawBriefing?.()).observe($('briefing-chart'));

const stage = STAGES.find((s) => s.id === 'czech');
let base = createRouteLayout(stage);
let reverse = read('reverse', false) === true;
const preferredCar = read('car', 'lancia');
let car = CARS.find((c) => c.id === preferredCar) ?? CARS[0];
let muted = read('muted', false) === true;
let records = read('records', {});
if (!records || typeof records !== 'object' || Array.isArray(records)) records = {};
const sound = createAudio();
const outline = makeRouteMap($('outline'), base);
const sectorInfo = [
  {
    type: 'Meadow lanes',
    returnBrief:
      'The sandstone cleft opens onto rolling meadows. Cottages, an orchard fence and the roofed trail marker mark the run to the finish.',
    brief:
      'Timber cottages and a roofed trail marker frame the meadow lanes. Watch for the road tightening as it leaves open country.',
  },
  {
    type: 'Sandstone corridor',
    returnBrief:
      'The wooded ridge funnels into a narrow cleft. The tall walls hide the following apex, then the road opens toward Valdštejn.',
    brief:
      'Pine-crowned sandstone towers squeeze the sightlines. Look through the gaps between pillars to pick out the next bend.',
  },
  {
    type: 'Forest ridge',
    returnBrief:
      'The return climbs through linked bends to the Bukovina crest. Settle the car before the road tips away into the trees.',
    brief:
      'The road links bends beneath the Bukovina canopy. The crest hides the exit, so finish braking while the car is settled.',
  },
  {
    type: 'Château approach',
    returnBrief:
      'The return starts in the hamlet beneath Hrubá Skála. Follow the curve below the château crag as the village gives way to wooded slopes.',
    brief:
      'The trees open onto a view of Hrubá Skála above the valley. The tarmac winds past the crag and back between the rooftops.',
  },
];
let route,
  sectorIndex = 0,
  race,
  retainedView,
  activeLoad,
  releaseTimer;
let previousLoad = Promise.resolve();
const startingMap = makeRouteMap($('load-map'), base);
const km = (m) => (m / 1000).toFixed(2) + ' km';
const pad = (x) => String(x).padStart(2, '0');
const directionName = () => (reverse ? 'Reverse' : 'Forward');
const keyFor = (dir) => stage.id + '.' + (dir ? 'reverse' : 'forward');
const stageRender = name => './art/' + name + (reverse ? '-reverse' : '') + '.webp';

function panel(name) {
  for (const id of ['stages', 'garage', 'records']) $(id + '-panel').hidden = id !== name;
  document.querySelectorAll('.tabs [data-panel]').forEach((b) => {
    if (b.dataset.panel === name) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  if (name === 'records') renderRecords();
  window.scrollTo(0, 0);
}
document
  .querySelectorAll('[data-panel]')
  .forEach((b) => b.addEventListener('click', () => panel(b.dataset.panel)));

function renderStage() {
  route = driveRoute(base, reverse);
  $('direction').value = reverse ? 'reverse' : 'forward';
  $('hero-img').src = stageRender('bohemia');
  $('hero-img').classList.toggle('reverse-view', reverse);
  $('hero-img').alt = reverse ? 'The Lancia approaching Hrubá Skála château on the return stage' :
    'The Lancia rounding the bend below the Janova sandstone towers';
  $('hero-location').textContent = stage.region + ', ' + stage.country;
  $('stage-length').textContent = km(route.length);
  $('stage-surface').textContent = stage.surface;
  const ascent = route.points.reduce((m, p, i, pts) => m + (i ? Math.max(0, p.y - pts[i - 1].y) : 0), 0);
  $('stage-ascent').textContent = Math.round(ascent) + ' m';
  $('stage-cards').innerHTML = route.sectors
    .map((s, i) => {
      const canonical = reverse ? route.sectors.length - 1 - i : i;
      return `<button class="stage-card" data-sector="${i}" aria-label="Briefing for ${s.name}">
        <img alt="" src="${stageRender('sector-' + (canonical + 1))}">
        <span class="card-tag">Sector ${pad(i + 1)}</span>
        <span><strong>${s.name}</strong><span class="card-range">${sectorInfo[canonical].type}</span></span>
      </button>`;
    })
    .join('');
  const best = record(reverse);
  $('hero-best-wrap').hidden = !best;
  if (best) $('hero-best').textContent = stageTime(best.time);
  outline(reverse);
}
$('direction').addEventListener('change', (e) => {
  reverse = e.target.value === 'reverse';
  save('reverse', reverse);
  renderStage();
});
function showSector(i) {
  sectorIndex = i;
  const s = route.sectors[i],
    canonical = reverse ? route.sectors.length - 1 - i : i;
  $('sector-image').src = stageRender('sector-' + (canonical + 1));
  $('sector-image').alt = s.name + ' on the ' + directionName().toLowerCase() + ' stage';
  $('sector-tag').textContent = 'Sector ' + pad(i + 1) + '  /  ' + km(s.start) + ' – ' + km(s.end);
  $('sector-name').textContent = s.name;
  $('sector-brief').textContent = reverse ? sectorInfo[canonical].returnBrief : sectorInfo[canonical].brief;
  if (!$('sector-dialog').open) $('sector-dialog').showModal();
}
$('stage-cards').addEventListener('click', (e) => {
  const b = e.target.closest('[data-sector]');
  if (b) showSector(Number(b.dataset.sector));
});
$('sector-prev').onclick = () => showSector((sectorIndex + route.sectors.length - 1) % route.sectors.length);
$('sector-next').onclick = () => showSector((sectorIndex + 1) % route.sectors.length);
$('sector-close').onclick = () => $('sector-dialog').close();

function renderGarage() {
  $('car-name').textContent = car.name;
  $('car-thumb').src = `./cars/${car.id}.webp`;
  $('car-meta').textContent = `#${car.number} · ${car.powerKW} kW · ${car.mass} kg`;
  $('garage-cards').innerHTML = CARS.map(
    (v) => {
      const powerPct = Math.round((v.powerKW / 235) * 100);
      const agilityPct = Math.round(((2.75 - v.wheelbase) / 0.75) * 100);
      const ratioPct = Math.round(((v.powerKW / v.mass) / 0.19) * 100);
      return `
    <button class="garage-card" data-car="${v.id}" aria-pressed="${v === car}">
      <div class="garage-top"><span class="car-year">${v.make} / ${v.year}</span><span class="car-number">#${v.number}</span></div>
      <img src="./cars/${v.id}.webp" alt="${v.name} front three-quarter view">
      <strong>${v.name.slice(v.make.length + 1)}</strong>
      <span class="car-spec">${v.engine} · ${v.powerKW} kW · ${v.mass} kg</span>
      <div class="car-stats" aria-hidden="true">
        <div><span>Power</span><i><b style="width:${Math.min(100, powerPct)}%"></b></i></div>
        <div><span>Agility</span><i><b style="width:${Math.min(100, agilityPct)}%"></b></i></div>
        <div><span>Punch</span><i><b style="width:${Math.min(100, ratioPct)}%"></b></i></div>
      </div>
      <span class="car-select">${v === car ? '✓ Selected' : 'Select car'}</span>
    </button>`;
    },
  ).join('');
}
$('garage-cards').addEventListener('click', (e) => {
  const b = e.target.closest('[data-car]');
  if (!b) return;
  car = CARS.find((v) => v.id === b.dataset.car);
  save('car', car.id);
  renderGarage();
  $('garage-cards')
    .querySelector('[data-car="' + car.id + '"]')
    .focus();
});
function record(dir) {
  const r = records[keyFor(dir)];
  return r && Number.isFinite(r.time) && r.time > 0 && CARS.some((c) => c.id === r.car) ? r : null;
}
function renderRecords() {
  $('records').innerHTML = [false, true]
    .map((dir) => {
      const r = record(dir);
      const vehicle = r ? CARS.find((c) => c.id === r.car).name : 'Awaiting first finish';
      return `<article class="record"><div>
        <strong>${stage.name} · ${dir ? 'Reverse' : 'Forward'}</strong>
        <span>${vehicle}</span></div><time>${r ? stageTime(r.time) : '—'}</time>
      </article>`;
    })
    .join('');
}
function finish(time, splits) {
  const old = record(reverse),
    best = !old || time < old.time;
  if (best) {
    records[keyFor(reverse)] = { time, car: car.id, splits };
    save('records', records);
  }
  return { best, previous: old?.time };
}
function setSound() {
  sound.setMuted(muted);
  const label = muted ? 'Unmute audio' : 'Mute audio';
  for (const id of ['sound', 'race-sound']) {
    const el = $(id);
    if (!el) continue;
    el.innerHTML = icon(muted ? 'mute' : 'sound');
    el.setAttribute('aria-label', label);
    el.title = id === 'race-sound' ? `${label} (M)` : label;
  }
}
$('sound').onclick = $('race-sound').onclick = () => {
  muted = !muted;
  save('muted', muted);
  setSound();
};
document.querySelector('.controls-open').onclick = $('menu-controls').onclick = () => $('controls-dialog').showModal();
$('controls-close').onclick = () => $('controls-dialog').close();
for (const d of document.querySelectorAll('dialog'))
  d.addEventListener('click', (e) => {
    if (
      e.target === d &&
      (e.clientX < d.getBoundingClientRect().left ||
        e.clientX > d.getBoundingClientRect().right ||
        e.clientY < d.getBoundingClientRect().top ||
        e.clientY > d.getBoundingClientRect().bottom)
    )
      d.close();
  });

function releaseView() {
  retainedView?.dispose();
  retainedView = undefined;
}
function exitRace() {
  activeLoad?.abort();
  activeLoad = undefined;
  if (race) previousLoad = race.dispose();
  race = undefined;
  sound.suspend().catch(() => {});
  $('race').hidden = true;
  $('race').classList.remove('quick-grid');
  $('hub').inert = false;
  $('hub').hidden = false;
  $('race-menu').hidden = true;
  $('loading').hidden = true;
  document.body.style.overflow = '';
  renderStage();
  $('start').focus();
  measureDisplayCadence();
  // Reuse the stage when changing cars or reversing it in the hub. Relinquish
  // graphics memory if the driver leaves the game sitting on the menu.
  clearTimeout(releaseTimer);
  releaseTimer = setTimeout(releaseView, 90000);
}

const loadTips = [
  'Tip: Finish braking before crests — the road drops away fast over Bukovina.',
  'Tip: Tap Handbrake (Space) on hairpins to rotate the nose cleanly around the apex.',
  'Tip: Press C to switch between Chase, Bonnet, and Bumper cameras · M mutes audio.',
];

function showLoading() {
  const quick = !!retainedView;
  $('hub').inert = true;
  $('hub').hidden = !quick;
  $('race').classList.toggle('quick-grid', quick);
  $('race').hidden = false;
  $('loading').dataset.direction = reverse ? 'reverse' : 'forward';
  $('loading').hidden = false;
  $('race-hud').hidden = true;
  $('race-menu').hidden = true;
  $('load-stage').textContent = stage.name;
  $('load-ends').textContent = reverse ? 'Hrubá Skála → Valdštejn' : 'Valdštejn → Hrubá Skála';
  $('load-car').textContent = car.name;
  $('load-direction').textContent = directionName();
  $('load-km').textContent = km(route.length);
  startingMap(reverse);
  $('loading').setAttribute('aria-labelledby', quick ? 'load-title' : 'load-stage');
  $('load-title').textContent = quick ? 'Returning to the stage' : 'Preparing stage';
  $('load-status').textContent = '';
  $('load-tip').textContent = quick ? '' : loadTips[reverse ? 1 : 0];
  $('load-progress').value = 0;
  $('load-percent').textContent = '0%';
  $('load-phase').textContent = 'Opening stage';
  $('load-retry').hidden = true;
  $('load-exit').hidden = false;
  $('load-exit').focus();
  document.body.style.overflow = 'hidden';
}

function start() {
  if (activeLoad || race) return;
  clearTimeout(releaseTimer);
  const controller = new AbortController(),
    signal = controller.signal;
  activeLoad = controller;
  const prior = previousLoad;
  showLoading();
  sound.prepare(car.id).catch(() => {});
  function onProgress(fraction, phase) {
    if (signal.aborted) return;
    fraction = Math.max($('load-progress').value, Math.min(1, fraction));
    $('load-progress').value = fraction;
    const percent = Math.min(100, Math.floor(100 * fraction)) + '%';
    if ($('load-percent').textContent !== percent) $('load-percent').textContent = percent;
    if ($('load-phase').textContent !== phase) $('load-phase').textContent = phase;
  }
  previousLoad = (async () => {
    try {
      // A cancelled load may still own a compiler request. Serialize access
      // to this canvas even if the driver immediately starts another run.
      await prior;
      await nextPaint(signal);
      const [{ startRace }, { createView }, { prepareDrivingRoute }] = await Promise.all([
        import('./race.js'), import('./view.js'), import('./stages.js'),
      ]);
      signal.throwIfAborted();
      if (!base.heightAt) {
        base = prepareDrivingRoute(base);
        route = driveRoute(base, reverse);
      }
      if (retainedView) {
        onProgress(0.55, 'Reusing stage scenery');
        await retainedView.configure(route, car, { signal, onProgress });
      } else {
        retainedView = await createView($('road-view'), stage, base, route, car, { signal, onProgress });
      }
      signal.throwIfAborted();
      const session = await startRace({
        stage,
        base,
        route,
        reverse,
        car,
        view: retainedView,
        sound,
        bestSplits: record(reverse)?.splits,
        onFinish: finish,
        onExit: exitRace,
        onReady() {
          if (signal.aborted) return;
          $('hub').hidden = true;
          $('hub').inert = false;
          $('race').classList.remove('quick-grid');
          $('loading').hidden = true;
          $('race-hud').hidden = false;
          $('road-view').focus();
        },
        signal,
        onProgress,
      });
      if (signal.aborted) {
        session.dispose();
        signal.throwIfAborted();
      }
      race = session;
    } catch (error) {
      releaseView();
      if (activeLoad !== controller) return;
      $('hub').hidden = true;
      $('race').classList.remove('quick-grid');
      sound.suspend().catch(() => {});
      $('load-title').textContent = 'Stage unavailable';
      $('load-phase').textContent = '';
      $('load-status').textContent = String(error?.message).includes('WebGL')
        ? 'The browser could not open the driving view. Check hardware acceleration and retry.'
        : 'The stage could not finish loading. Check your connection and retry.';
      $('load-retry').hidden = false;
      $('load-retry').focus();
    } finally {
      if (activeLoad === controller) activeLoad = undefined;
    }
  })();
}
$('start').onclick = $('load-retry').onclick = start;
$('load-exit').onclick = exitRace;
window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !$('loading').hidden && !$('race').hidden) {
    event.preventDefault();
    exitRace();
  }
});
$('road-view').addEventListener('webglcontextlost', (event) => {
  event.preventDefault();
  retainedView?.invalidate();
  activeLoad?.abort(new Error('WebGL context lost'));
});
window.addEventListener('pagehide', (event) => {
  if (event.persisted) return;
  activeLoad?.abort();
  race?.dispose();
  releaseView();
});
renderStage();
renderGarage();
setSound();
measureDisplayCadence();
