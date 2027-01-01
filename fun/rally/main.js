import { STAGES, createRouteLayout } from './route.js';
import { CARS, paint } from './garage.js';
import { createAudio } from './audio.js';
import { driveRoute, noteWords, readNotes, stageTime } from './run.js';
import { makeRouteMap } from './map.js';
import { sectorInfo } from './sector-notes.js';
import { measureDisplayCadence, nextPaint } from './loading.js';
import { CONDITIONS, MIX, conditionById, mixOf, mixWeather } from './conditions.js';
import { createRng } from '../shared/rng.js';
import { dailySeed } from '../shared/themes.js';
import { createGhost, decodeTrace, encodeTrace } from './ghost.js';
import { readDuel, writeDuel } from './duel.js';
import {
  CREWS, LEVELS, POINTS, RALLIES, SERVICE_BEFORE, championship, crewLegTime, damageBefore, dayStandings, finished, legField, legsOf, medalFor, medalTimes, newEvent, placesIn,
  rallyOf, repairCar, repairSeconds, weeklyRally, skillFor, standings, validEvent,
} from './rivals.js';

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
  redrawBriefing = null;
  const opened = base;
  const [{ drawBriefing }, { loadLand }] = await Promise.all([import('./briefing.js'), import('./world/land.js')]);
  const land = await loadLand(opened);
  if (base !== opened) return;
  redrawBriefing = () => {
    if (dialog.open) $('map-description').textContent = drawBriefing($('briefing-chart'), route, land, stage.name);
  };
  redrawBriefing();
});
$('map-close').onclick = () => $('map-dialog').close();
new ResizeObserver(() => redrawBriefing?.()).observe($('briefing-chart'));

const stageById = (id) => STAGES.find((s) => s.id === id);
// One road survey for each stage. A drive adds the terrain to it.
const bases = new Map(STAGES.map((s) => [s.id, createRouteLayout(s)]));
const carById = (id) => CARS.find((c) => c.id === id);
// What the driver picked for time trials. A rally sets its own direction and weather.
const choice = {
  stage: stageById(read('stage', 'czech')) ?? STAGES[0],
  reverse: read('reverse', false) === true,
  weather: { ...mixOf(read('condition', 'dusk')), ...read('weather', {}) },
  car: carById(read('car', 'lancia')) ?? CARS[0],
};
choice.condition = mixWeather(choice.weather);
function chooseWeather(mix) {
  choice.weather = mix;
  choice.condition = mixWeather(mix);
  save('weather', mix);
}
const savedMode = read('mode', 'trial');
let mode = ['daily', 'rally'].includes(savedMode) ? savedMode : 'trial';
// The best run of the stage of the day, and how many days in a row have one.
// The last run, to challenge a friend with, and the challenge that a link brought.
let lastRun = null, duel = null;
let today = dailySeed(), daily = { streak: 0, ...read('daily', {}) };
let level = LEVELS.find((l) => l.id === read('level', 'national')) ?? LEVELS[1];
// The rally of the week comes after the three of the championship.
const rallies = () => [...RALLIES, weeklyRally()];
let rally = rallies().find((r) => r.id === read('rally')) ?? RALLIES[0];
// One rally in progress or finished for each rally and level, so that a change
// of level keeps the results of the others. `trophies` holds the best places.
let events = read('events', null), trophies = read('trophies', null);
if (!events || typeof events !== 'object' || Array.isArray(events)) {
  // Before the championship there was one rally.
  const old = read('event', null);
  events = validEvent(old) ? { ['atlas.' + old.level]: old } : {};
}
if (!trophies || typeof trophies !== 'object' || Array.isArray(trophies)) trophies = {};
const slotOf = (r, l = level) => r.id + '.' + l.id;
const storedEvent = (r, l = level) => {
  const stored = events[slotOf(r, l)];
  return validEvent(stored) && carById(stored.car) && rallyOf(stored) === r && stored.level === l.id ? stored : null;
};
const saveEvent = () => save('events', events);
const startEvent = () => (events[slotOf(rally)] = newEvent(choice.car.id, level.id, Math.floor(Math.random() * 1e6), rally));
let event = storedEvent(rally) ?? startEvent();
const season = () => championship(RALLIES.map((r) => storedEvent(r)));
// Remembers the best place in a finished rally, and in a finished championship.
function noteTrophies() {
  const keep = (key, place) => { trophies[key] = Math.min(place, trophies[key] ?? Infinity); };
  for (const r of RALLIES) for (const l of LEVELS) {
    const stored = storedEvent(r, l);
    if (stored && finished(stored)) keep(slotOf(r, l), standings(stored).find((row) => row.you).place);
  }
  for (const l of LEVELS) {
    const table = championship(RALLIES.map((r) => storedEvent(r, l)));
    if (table[0].final) keep('season.' + l.id, table.find((row) => row.you).place);
  }
  save('trophies', trophies);
}
const painted = { ...read('liveries', {}) };
let ghostChoice = read('ghost', 'target');
let gearbox = read('gearbox', 'automatic');
let { stage, reverse, condition, car } = choice;
const legs = () => legsOf(event);
const rallyDone = () => finished(event);
const legIndex = () => Math.min(event.times.length, legs().length - 1);
function applySetup() {
  today = dailySeed();
  if (mode === 'rally') {
    // A page left open over Sunday night moves on to the new week.
    if (rally.weekly) rally = weeklyRally();
    event = storedEvent(rally) ?? startEvent();
    const leg = legs()[legIndex()];
    if (!event.times.length) event.car = choice.car.id;
    stage = stageById(leg.stage);
    reverse = leg.reverse;
    condition = conditionById(leg.condition);
    car = carById(event.car);
  } else if (mode === 'daily') {
    // Everybody gets the same car, road and weather on the same date.
    const { next } = createRng(today), pick = (list) => list[Math.floor(next() * list.length)];
    stage = pick(STAGES);
    reverse = next() < 0.5;
    condition = pick(CONDITIONS);
    car = pick(CARS);
  } else ({ stage, reverse, condition, car } = choice);
  car = paint(car, painted[car.id]);
}
applySetup();
// What the driver's own finishes add up to.
let career = { finishes: 0, metres: 0, top: 0, jump: 0 };
for (const [key, value] of Object.entries(read('career', {}) ?? {})) if (key in career && Number.isFinite(value) && value > 0) career[key] = value;
let muted = read('muted', false) === true;
let records = read('records', {});
if (!records || typeof records !== 'object' || Array.isArray(records)) records = {};
const sound = createAudio();
const outlines = new Map(STAGES.map((s) => [s.id, makeRouteMap($('outline'), bases.get(s.id))]));
let route,
  base,
  sectorIndex = 0,
  race,
  retainedView,
  retainedStage,
  activeLoad,
  releaseTimer;
let previousLoad = Promise.resolve();
// The leg on the road. The hub moves on as soon as it has a time.
const session = { leg: 0 };
const km = (m) => (m / 1000).toFixed(2) + ' km';
const pad = (x) => String(x).padStart(2, '0');
const directionName = () => (reverse ? 'Reverse' : 'Forward');
// Records from before the weather arrived were all set in the golden hour.
const keyFor = (dir, id = condition.id, s = stage) =>
  s.id + '.' + (dir ? 'reverse' : 'forward') + (id === 'dusk' ? '' : '.' + id);
const targets = () => medalTimes(stage.id, reverse, condition.id, car.id);
const medal = (id) => `<i class="medal ${id}"></i>`;
const signed = (seconds) => (seconds < 0 ? '−' : '+') + Math.abs(seconds).toFixed(1);
const canonicalSector = (i) => (reverse ? route.sectors.length - 1 - i : i);
// Where a sector sits along the stage, as 0-1 fractions for the card's span bar.
const spanStyle = (s) => `--from:${s.start / route.length};--to:${s.end / route.length}`;

function panel(name) {
  for (const id of ['stages', 'garage', 'records']) $(id + '-panel').hidden = id !== name;
  document.querySelectorAll('.tabs [data-panel]').forEach((b) => {
    if (b.dataset.panel === name) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  if (name === 'records') renderRecords();
  if (name === 'garage') {
    renderShowroom();
    openShowroom();
  } else closeShowroom();
  window.scrollTo(0, 0);
}
document
  .querySelectorAll('[data-panel]')
  .forEach((b) => b.addEventListener('click', () => panel(b.dataset.panel)));

const pictureOf = (s, c, size = '') => `./art/${s === STAGES[0] ? '' : s.id + '/'}${c.look ?? c.id}${size}.webp`;
const codeOf = (s) => 'SS ' + pad(STAGES.indexOf(s) + 1);
let shownScene;
function renderScene() {
  if (shownScene === pictureOf(stage, condition)) return;
  shownScene = pictureOf(stage, condition);
  const picture = new Image();
  picture.alt = '';
  picture.src = shownScene;
  picture.dataset.scene = shownScene;
  // Fade the new picture in over the last one.
  picture.decode().then(() => {
    const last = $('hero-scene').lastElementChild;
    if (shownScene === picture.dataset.scene) $('hero-scene').replaceChildren(...(last ? [last, picture] : [picture]));
  }).catch(() => {});
}
// A line along the foot of each stage button grows with the medals won there.
const stageButtons = (chosen) => STAGES.map((s) => `<button data-stage="${s.id}" aria-pressed="${s === chosen}">
      <i class="flag ${s.flag}" role="img" aria-label="${s.country}"></i><span>${s.name}</span><i class="medals-won" style="--won:${medalRows(s).won / (CONDITIONS.length * 2)}"></i>
    </button>`).join('');
const ordinal = (n) => n + (['th', 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] ?? 'th');
function rallyButtons() {
  return rallies().map((r) => {
    const stored = storedEvent(r);
    // The rally of the week only has this week's result.
    const best = !r.weekly ? trophies[slotOf(r)] : stored && finished(stored) ? standings(stored).find((row) => row.you).place : undefined;
    const state = stored?.times.length && !finished(stored) ? `Leg ${stored.times.length + 1} of ${r.legs.length}` : best ? `Best: ${ordinal(best)}` : r.note;
    return `<button data-rally="${r.id}" aria-pressed="${r === rally}">${best < 4 ? medal(['gold', 'silver', 'bronze'][best - 1]) : ''}<span>${r.name}<small>${state}</small></span></button>`;
  }).join('');
}
function renderStages() {
  $('stage-choice').hidden = mode === 'daily';
  $('stage-choice').classList.toggle('rallies', mode === 'rally');
  $('stage-choice').setAttribute('aria-label', mode === 'rally' ? 'Rally' : 'Stage');
  $('stage-choice').innerHTML = mode === 'rally' ? rallyButtons() : stageButtons(stage);
}
$('stage-choice').addEventListener('click', (e) => {
  const b = e.target.closest('[data-stage], [data-rally]');
  if (!b) return;
  if (b.dataset.rally) {
    rally = rallies().find((r) => r.id === b.dataset.rally);
    save('rally', rally.id);
  } else {
    choice.stage = stageById(b.dataset.stage);
    save('stage', choice.stage.id);
  }
  renderStage();
  renderGarage();
  $('stage-choice').querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
});
// The best medal so far for one direction and condition of a stage.
function wonMedal(dir, id, s = stage) {
  const r = record(dir, id, s), won = r && medalFor(r.time, medalTimes(s.id, dir, id, r.car));
  return won ? medal(won.id) : '';
}
function renderWeather() {
  const inRally = mode === 'rally';
  $('weather-shelf').hidden = mode === 'daily';
  $('weather-title').textContent = inRally ? 'Rally itinerary' : 'Conditions';
  const mixed = !CONDITIONS.includes(condition);
  $('weather-note').textContent = inRally ? '' : mixed ? `${condition.name}. ${condition.note}` : condition.note;
  $('weather-mix').hidden = mode !== 'trial';
  $('weather-mix').innerHTML = MIX.map(({ key, name, values }) => `<div class="mix-switch" role="group" aria-label="${name}"><span>${name}</span>${
    values.map(([value, label]) => `<button data-mix="${key}" data-value="${value}" aria-pressed="${choice.weather[key] === value}">${label}</button>`).join('')}</div>`).join('');
  $('weather-cards').innerHTML = (inRally ? legs().map((leg) => conditionById(leg.condition)) : CONDITIONS)
    .map((c, i) => {
      const driven = event.times[i];
      const note = driven ? stageTime(driven) : legs()[i].reverse ? 'Reverse' : 'Forward';
      const selected = inRally ? i === legIndex() && !rallyDone() : c === condition;
      return `<button class="weather-card" data-condition="${c.id}" aria-pressed="${selected}" ${inRally ? 'disabled' : ''}>
        <img src="${pictureOf(inRally ? stageById(legs()[i].stage) : stage, c, '-small')}" width="480" height="270" alt="" loading="lazy">
        <span class="weather-copy">${inRally ? `<small>Leg ${i + 1} · ${stageById(legs()[i].stage).name}</small>` : ''}<strong>${c.name}</strong>${inRally ? `<span>${note}</span>` : ''}</span>
        ${driven && inRally ? icon('check') : ''}${!inRally ? wonMedal(reverse, c.id) : ''}
      </button>`;
    })
    .join('');
}
$('weather-cards').addEventListener('click', (e) => {
  const b = e.target.closest('[data-condition]');
  if (!b || mode !== 'trial') return;
  chooseWeather(mixOf(b.dataset.condition));
  renderStage();
  $('weather-cards').querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
});
$('weather-mix').addEventListener('click', (e) => {
  const b = e.target.closest('[data-mix]');
  if (!b || mode !== 'trial') return;
  chooseWeather({ ...choice.weather, [b.dataset.mix]: b.dataset.value });
  renderStage();
  $('weather-mix').querySelector(`[data-mix="${b.dataset.mix}"][aria-pressed="true"]`).focus({ preventScroll: true });
});
function standingsTable(rows) {
  return `<table class="standings"><thead><tr><th>Pos</th><th>Crew</th><th>Car</th><th>Time</th><th>Gap</th></tr></thead><tbody>${rows
    .map(
      (row) => `<tr${row.you ? ' class="you"' : ''}><td>${row.place}</td><td>${row.name}${row.country ? ` <small>${row.country}</small>` : ''}</td>
        <td>${carById(row.car).make}</td><td>${row.legs ? stageTime(row.total) : '—'}</td><td>${row.gap ? signed(row.gap) : '—'}</td></tr>`,
    )
    .join('')}</tbody></table>`;
}
// The championship: points for each rally driven at this level.
function seasonTable(rows) {
  const cell = (points) => `<td>${points ?? '—'}</td>`;
  return `<table class="standings season"><thead><tr><th>Pos</th><th>Crew</th>${RALLIES.map((r) => `<th title="${r.name}">${r.name.replace(/^Rallye du | Rally$| Trophy$/g, '')}</th>`).join('')}<th>Points</th></tr></thead><tbody>${rows
    .map((row) => `<tr${row.you ? ' class="you"' : ''}><td>${row.place}</td><td>${row.name}${row.country ? ` <small>${row.country}</small>` : ''}</td>${row.rounds.map(cell).join('')}<td>${row.points}</td></tr>`)
    .join('')}</tbody></table>`;
}
function renderSeason() {
  const rows = season(), { driven, final } = rows[0], place = rows.find((row) => row.you).place;
  $('season-title').textContent = final ? (place === 1 ? `${level.name} champion` : `Championship: ${ordinal(place)} place`) : 'Championship';
  $('season-count').textContent = `${level.name} · ${driven} of ${RALLIES.length} rallies`;
  $('season').innerHTML = seasonTable(rows);
}
// The stage of the day against the crews at the chosen level.
const dayRows = (run = currentBest()) => dayStandings({ stage: stage.id, condition: condition.id, reverse }, level.id, Number(today.slice(3)), run);
function renderMode() {
  const inRally = mode === 'rally';
  for (const b of document.querySelectorAll('[data-mode]')) b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
  const byDay = mode === 'daily';
  $('stage-code').textContent = inRally ? `${rallyOf(event).name} · Leg ${legIndex() + 1} of ${legs().length}`
    : byDay ? `Stage of the day · ${condition.name}${currentStreak() ? ` · ${currentStreak()} day streak` : ''}` : codeOf(stage);
  $('direction').closest('label').hidden = mode !== 'trial';
  $('level').closest('label').hidden = mode === 'trial';
  $('level').value = level.id;
  $('ghost').value = ghostChoice;
  $('new-rally').hidden = !inRally || !event.times.length || rallyDone();
  $('start-label').textContent = !inRally ? 'Start stage' : rallyDone() ? 'New rally' : `Start leg ${legIndex() + 1}`;
  $('change-car').hidden = byDay || (inRally && event.times.length > 0);
  $('standings-shelf').hidden = mode === 'trial';
  $('season-shelf').hidden = !inRally || Boolean(rally.weekly);
  if (byDay) {
    const rows = dayRows(), mine = rows.find((row) => row.you);
    $('standings-title').textContent = mine ? `${ordinal(mine.place)} of ${rows.length} today` : 'Today’s entry list';
    $('standings-count').textContent = level.name;
    $('standings').innerHTML = standingsTable(rows);
  }
  if (inRally) {
    renderSeason();
    const rows = standings(event);
    const place = rows.find((row) => row.you).place;
    $('standings-title').textContent = rallyDone() ? (place === 1 ? 'You won the rally' : `You finished in place ${place}`) : 'Classification';
    $('standings-count').textContent = rallyDone() ? 'Final' : event.times.length ? `After leg ${event.times.length}` : 'Entry list';
    $('standings').innerHTML = standingsTable(rows);
  }
  $('targets').hidden = inRally;
  $('duel').hidden = !racingDuel();
  if (duel) $('duel-text').innerHTML = `Challenge: beat <b>${stageTime(duel.time)}</b> set in the ${carById(duel.car).make}`;
  const best = currentBest();
  $('targets').innerHTML = targets()
    .map((t) => `<li class="${best && best.time <= t.time ? 'won' : ''}">${medal(t.id)}<span>${t.name}</span><b>${stageTime(t.time)}</b></li>`)
    .join('');
}
$('records-stage').addEventListener('click', (e) => {
  const b = e.target.closest('[data-stage]');
  if (!b) return;
  choice.stage = stageById(b.dataset.stage);
  save('stage', choice.stage.id);
  renderStage();
  renderRecords();
  $('records-stage').querySelector('[aria-pressed="true"]').focus();
});
for (const b of document.querySelectorAll('[data-mode]'))
  b.onclick = () => {
    mode = b.dataset.mode;
    save('mode', mode);
    renderStage();
    renderGarage();
  };
$('level').addEventListener('change', (e) => {
  level = LEVELS.find((l) => l.id === e.target.value);
  save('level', level.id);
  renderStage();
  renderGarage();
});
$('ghost').addEventListener('change', (e) => {
  ghostChoice = e.target.value;
  save('ghost', ghostChoice);
});
$('gearbox').value = gearbox;
$('gearbox').addEventListener('change', (e) => {
  gearbox = e.target.value;
  save('gearbox', gearbox);
});
// Before the guide had these modes, the game saved how much it helped: full, some or none.
$('guide').value = read('guide', read('help') === 'none' ? 'normal' : 'easy');
$('guide').addEventListener('change', (e) => save('guide', e.target.value));
// What there is to say about the car before the next leg.
function carReport() {
  const next = event.times.length, damage = next && !rallyDone() && event.damage[next - 1];
  if (!damage || damage.amount < 0.03) return null;
  const amount = `Damage ${Math.round(damage.amount * 100)}%`;
  return SERVICE_BEFORE.includes(next) ? { note: `${amount}. The service park repairs the car before leg ${next + 1}.` } : { note: `${amount}. The car is down on power and pulls to one side.`, cost: repairSeconds(damage) };
}
function racingDuel() {
  return Boolean(duel) && mode === 'trial' && stage.id === duel.stage && reverse === duel.reverse && condition.id === duel.condition;
}
document.addEventListener('click', async ({ target }) => {
  if (!target.closest('[data-challenge], [data-share-rally]')) return;
  let text, url = location.origin + location.pathname;
  if (target.closest('[data-share-rally]')) {
    const mine = standings(event).find((row) => row.you);
    text = `${ordinal(mine.place)} of ${CREWS.length + 1} in the ${rally.name} of Rally Atlas (${level.name}), ${stageTime(mine.total)} over ${legs().length} stages in the ${car.name}. Can you do better?`;
  } else {
    url += `#duel=${await writeDuel(lastRun)}`;
    const day = mode === 'daily' ? `Stage of the day, ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}, ${ordinal(dayRows(lastRun).find((row) => row.you).place)} of ${CREWS.length + 1}: ` : '';
    text = `${day}${stageTime(lastRun.time)} on ${stage.name} (${condition.name.toLowerCase()}) in the ${car.name}. Can you beat my ghost?`;
  }
  try {
    if (matchMedia('(pointer: coarse)').matches && navigator.share) await navigator.share({ title: 'Rally Atlas', text, url });
    else {
      await navigator.clipboard.writeText(`${text}\n${url}`);
      target.textContent = 'Link copied. Send it to a friend.';
    }
  } catch (error) {
    // Closing the share sheet is not a failure.
    if (error.name !== 'AbortError') target.textContent = 'This browser cannot share';
  }
});
async function openDuel() {
  const text = location.hash.match(/^#duel=(.+)/)?.[1];
  if (!text) return;
  const run = await readDuel(text).catch(() => null);
  if (!run || !stageById(run.stage) || !carById(run.car) || conditionById(run.condition).id !== run.condition) return;
  duel = run;
  mode = 'trial';
  Object.assign(choice, { stage: stageById(run.stage), reverse: run.reverse, weather: mixOf(run.condition), condition: conditionById(run.condition) });
  renderStage();
  renderGarage();
}
addEventListener('hashchange', openDuel);
$('duel-end').onclick = () => {
  duel = null;
  history.replaceState(null, '', location.pathname + location.search);
  renderStage();
  $('start').focus();
};
document.addEventListener('click', ({ target }) => {
  if (!target.closest('[data-repair]')) return;
  repairCar(event);
  saveEvent();
  renderStage();
  if (!$('race-menu').hidden) {
    $('finish-report').innerHTML = standingsTable(standings(event));
    $('next-leg').focus();
  }
});
$('new-rally').onclick = () => {
  event = startEvent();
  saveEvent();
  renderStage();
  renderGarage();
};

function renderStage() {
  applySetup();
  base = bases.get(stage.id);
  renderScene();
  renderStages();
  renderWeather();
  renderMode();
  route = driveRoute(base, reverse);
  $('direction').value = reverse ? 'reverse' : 'forward';
  $('hero-title').innerHTML = stage.name.replace(/(.+) (.+)/, '<span>$1</span><br><span>$2</span>');
  $('hero-flag').className = 'flag ' + stage.flag;
  $('hero-location').textContent = stage.region + ', ' + stage.country;
  $('stage-length').textContent = km(route.length);
  $('stage-surface').textContent = condition.snow ? 'Packed snow' : stage.surface;
  const ascent = route.points.reduce((m, p, i, pts) => m + (i ? Math.max(0, p.y - pts[i - 1].y) : 0), 0);
  $('stage-ascent').textContent = Math.round(ascent) + ' m';
  $('stage-cards').innerHTML = route.sectors
    .map((s, i) => {
      return `<button class="stage-card" data-sector="${i}" aria-label="Briefing for ${s.name}">
        <span class="card-num">${pad(i + 1)}</span>
        <strong>${s.name}</strong>
        <span class="card-type">${sectorInfo[stage.id][canonicalSector(i)].type}</span>
        <i class="card-span" style="${spanStyle(s)}"></i>
        <span class="card-range">${km(s.start)} – ${km(s.end)}</span>
      </button>`;
    })
    .join('');
  const wear = mode === 'rally' ? carReport() : null;
  $('repair').hidden = !wear?.cost;
  if (wear?.cost) $('repair').textContent = `Repair car (+${wear.cost} s)`;
  const best = currentBest();
  $('hero-best-wrap').hidden = !best;
  if (best) $('hero-best').textContent = stageTime(best.time);
  outlines.get(stage.id)(reverse);
}
$('direction').addEventListener('change', (e) => {
  choice.reverse = e.target.value === 'reverse';
  save('reverse', choice.reverse);
  renderStage();
});
function showSector(i) {
  sectorIndex = i;
  const s = route.sectors[i],
    canonical = canonicalSector(i);
  $('sector-tag').textContent = 'Sector ' + pad(i + 1) + ' / ' + pad(route.sectors.length);
  $('sector-name').textContent = s.name;
  $('sector-meta').textContent = sectorInfo[stage.id][canonical].type + ' · ' + km(s.start) + ' – ' + km(s.end);
  $('sector-span').style.cssText = spanStyle(s);
  $('sector-brief').textContent = reverse ? sectorInfo[stage.id][canonical].returnBrief : sectorInfo[stage.id][canonical].brief;
  if (!$('sector-dialog').open) $('sector-dialog').showModal();
}
$('stage-cards').addEventListener('click', (e) => {
  const b = e.target.closest('[data-sector]');
  if (b) showSector(Number(b.dataset.sector));
});
$('sector-prev').onclick = () => showSector((sectorIndex + route.sectors.length - 1) % route.sectors.length);
$('sector-next').onclick = () => showSector((sectorIndex + 1) % route.sectors.length);
$('sector-practice').onclick = () => {
  $('sector-dialog').close();
  start(sectorIndex);
};
$('sector-close').onclick = () => $('sector-dialog').close();

// Bronze, silver and gold are worth one, two and three points towards the liveries.
function medalPoints() {
  let points = 0;
  for (const s of STAGES) for (const dir of [false, true]) for (const { id } of CONDITIONS) {
    const r = record(dir, id, s), won = r && medalFor(r.time, medalTimes(s.id, dir, id, r.car));
    if (won) points += { gold: 3, silver: 2, bronze: 1 }[won.id];
  }
  // A rally win at any level is worth four, another podium two.
  for (const r of RALLIES) for (const l of LEVELS) points += [0, 4, 2, 2][trophies[slotOf(r, l)]] ?? 0;
  return points;
}
let showroom, opening;
// The turntable runs only while the garage is open.
async function openShowroom() {
  const { createShowroom } = await (opening ??= import('./showroom.js'));
  if ($('garage-panel').hidden || $('hub').hidden || race || activeLoad) return;
  try {
    showroom ??= createShowroom(freshCanvas());
    const shown = paint(choice.car, painted[choice.car.id]);
    await showroom.show(shown);
    $('showroom').classList.add('live');
  } catch (error) {
    // Without WebGL the garage keeps its picture of the car.
    if (error?.name !== 'AbortError') closeShowroom();
  }
}
// A canvas keeps its lost context, so every visit gets a new one.
function freshCanvas() {
  const canvas = Object.assign(document.createElement('canvas'), { ariaLabel: 'The car on a turntable. Drag to turn it.' });
  $('turntable').replaceChildren(canvas);
  return canvas;
}
function closeShowroom() {
  showroom?.dispose();
  showroom = undefined;
  $('showroom').classList.remove('live');
}
function renderShowroom() {
  const { car: chosen } = choice, points = medalPoints(), now = paint(chosen, painted[chosen.id]).livery;
  $('showroom-name').textContent = chosen.name;
  $('showroom-still').src = `./cars/${chosen.id}.webp`;
  $('livery-points').textContent = `${points} medal point${points === 1 ? '' : 's'}`;
  $('liveries').innerHTML = chosen.liveries.map((l) => {
    const open = points >= l.points;
    return `<button data-livery="${l.id}" aria-pressed="${l.id === now}" ${open ? '' : 'disabled'} style="--paint:${l.color};--a:${l.stripes[0]};--b:${l.stripes[1]};--c:${l.stripes[2]}"><i></i><span>${l.name}<small>${open ? (l.id === now ? 'On the car' : 'Unlocked') : `${l.points} points`}</small></span></button>`;
  }).join('');
}
$('liveries').addEventListener('click', (e) => {
  const b = e.target.closest('[data-livery]');
  if (!b) return;
  painted[choice.car.id] = b.dataset.livery;
  save('liveries', painted);
  renderStage();
  renderShowroom();
  $('liveries').querySelector('[aria-pressed="true"]').focus();
  openShowroom();
});

function renderGarage() {
  renderShowroom();
  $('car-name').textContent = car.name;
  $('car-thumb').src = `./cars/${car.id}.webp`;
  $('car-meta').textContent = `#${car.number} · ${car.powerKW} kW · ${car.mass} kg`;
  $('garage-cards').innerHTML = CARS.map(
    (v) => {
      const bar = (label, fraction) =>
        `<div><span>${label}</span><i><b style="--v:${Math.min(1, fraction).toFixed(2)}"></b></i></div>`;
      return `
    <button class="garage-card" data-car="${v.id}" aria-pressed="${v === choice.car}">
      <div class="garage-top"><span class="car-year">${v.make} / ${v.year}</span><span class="car-number">#${v.number}</span></div>
      <img src="./cars/${v.id}.webp" alt="${v.name} front three-quarter view">
      <strong>${v.name.slice(v.make.length + 1)}</strong>
      <span class="car-spec">${v.engine}</span>
      <span class="car-spec">${v.powerKW} kW · ${v.mass} kg</span>
      <div class="car-stats" aria-hidden="true">
        ${bar('Power', v.powerKW / 235)}${bar('Agility', (2.75 - v.wheelbase) / 0.75)}${bar('Punch', v.powerKW / v.mass / 0.19)}
      </div>
      <span class="car-select">${v === choice.car ? icon('check') + 'Selected' : 'Select car'}</span>
    </button>`;
    },
  ).join('');
}
$('garage-cards').addEventListener('click', (e) => {
  const b = e.target.closest('[data-car]');
  if (!b) return;
  choice.car = carById(b.dataset.car);
  save('car', choice.car.id);
  renderStage();
  renderGarage();
  openShowroom();
  $('garage-cards')
    .querySelector('[data-car="' + choice.car.id + '"]')
    .focus();
});
function record(dir, id = condition.id, s = stage) {
  const r = records[keyFor(dir, id, s)];
  return r && Number.isFinite(r.time) && r.time > 0 && carById(r.car) ? r : null;
}
// The daily run has its own best. It counts for the stage records as well.
const currentBest = () => (mode !== 'daily' ? record(reverse) : daily.date === today ? daily : null);
const yesterday = () => dailySeed(new Date(Date.now() - 864e5));
const currentStreak = () => (daily.date === today || daily.date === yesterday() ? daily.streak : 0);
// Every medal there is to win on a stage: six kinds of weather, forward over reverse.
function medalRows(s) {
  let won = 0;
  const rows = [false, true].map((dir) => `<span>${CONDITIONS.map(({ id }) => {
    const r = record(dir, id, s), m = r && medalFor(r.time, medalTimes(s.id, dir, id, r.car));
    if (m) won++;
    return `<i class="medal ${m ? m.id : r ? 'finished' : 'open'}"></i>`;
  }).join('')}</span>`).join('');
  return { rows, won };
}
function renderCareer() {
  const count = { gold: 0, silver: 0, bronze: 0 };
  for (const s of STAGES) for (const dir of [false, true]) for (const { id } of CONDITIONS) {
    const r = record(dir, id, s), m = r && medalFor(r.time, medalTimes(s.id, dir, id, r.car));
    if (m) count[m.id]++;
  }
  const medals = count.gold + count.silver + count.bronze, all = STAGES.length * CONDITIONS.length * 2;
  const wins = RALLIES.reduce((n, r) => n + LEVELS.filter((l) => trophies[slotOf(r, l)] === 1).length, 0);
  const titles = LEVELS.filter((l) => trophies['season.' + l.id] === 1).map((l) => l.name);
  const tiles = [
    ['Medals', `${medals}<small> of ${all}</small>`, ['gold', 'silver', 'bronze'].map((id) => `${medal(id)}${count[id]}`).join(' ')],
    ['Rally wins', wins, titles.length ? `${titles.join(', ')} champion` : 'Win all three rallies at one level for the title'],
    ['Stages finished', career.finishes, `${(career.metres / 1000).toFixed(1)} km against the clock`],
    ['Top speed', career.top ? `${Math.round(career.top * 3.6)}<small> km/h</small>` : '—', career.jump > 1 ? `Longest jump ${Math.round(career.jump)} m` : 'No jump yet'],
  ];
  $('career').innerHTML = tiles.map(([name, value, note]) => `<div><dt>${name}</dt><dd>${value}</dd><dd class="career-note">${note}</dd></div>`).join('');
}
function renderRecords() {
  renderCareer();
  $('records-stage').innerHTML = STAGES.map((s) => {
    const { rows, won } = medalRows(s);
    return `<button data-stage="${s.id}" aria-pressed="${s === choice.stage}" aria-label="${s.name}, ${won} of ${CONDITIONS.length * 2} medals">
      <i class="flag ${s.flag}" aria-hidden="true"></i><span class="medal-name">${s.name}</span><span class="medal-rows" aria-hidden="true">${rows}</span>
    </button>`;
  }).join('');
  $('records').innerHTML = CONDITIONS.map(
    (c) => `<article class="record"><img src="${pictureOf(choice.stage, c, '-small')}" width="480" height="270" alt="" loading="lazy"><strong>${c.name}</strong>${[false, true]
      .map((dir) => {
        const r = record(dir, c.id, choice.stage);
        return `<button data-run="${c.id}" data-reverse="${dir}"><span>${dir ? 'Reverse' : 'Forward'}</span><time>${wonMedal(dir, c.id, choice.stage)}${r ? stageTime(r.time) : '—'}</time>
          <small>${r ? carById(r.car).name : 'No finish yet'}</small></button>`;
      })
      .join('')}</article>`,
  ).join('');
}

// A record opens its stage in the hub, ready to drive again.
$('records').addEventListener('click', (e) => {
  const b = e.target.closest('[data-run]');
  if (!b) return;
  mode = 'trial';
  chooseWeather(mixOf(b.dataset.run));
  choice.reverse = b.dataset.reverse === 'true';
  save('mode', mode);
  save('reverse', choice.reverse);
  renderStage();
  renderGarage();
  panel('stages');
  $('start').focus();
});

// The run to chase: a saved best, a simulated crew on medal pace, or in a
// rally the crew one place ahead.
function pickGhost() {
  if (ghostChoice === 'off') return null;
  if (mode === 'rally') {
    const you = standings(event).find((row) => row.you).place;
    const times = CREWS.map((crew, i) => ({ crew, time: crewLegTime(event, i, legIndex()) }));
    const ahead = standings(event)[Math.max(0, you - 2)];
    // Before the first leg nobody is ahead: chase the middle of the field.
    const pick = event.times.length && !ahead.you
      ? times.find(({ crew }) => crew.name === ahead.name)
      : times.sort((a, b) => a.time - b.time)[event.times.length ? 0 : 3];
    return { label: pick.crew.name, carId: pick.crew.car, time: pick.time };
  }
  if (racingDuel()) return { label: 'Rival', carId: duel.car, time: duel.time, run: duel.trace };
  const best = currentBest(), saved = best && read('ghost.' + (mode === 'daily' ? 'daily' : keyFor(reverse)), null);
  if (ghostChoice === 'target') {
    const next = targets().filter((t) => !best || t.time < best.time).at(-1);
    if (next) return { label: next.name, carId: car.id, time: next.time };
  }
  return saved?.time === best?.time && carById(saved?.car) ? { label: 'Best', carId: saved.car, time: saved.time, trace: saved.trace } : null;
}
// Drive the ghost's run while the stage loads.
async function prepareGhost(signal) {
  const pick = pickGhost();
  if (!pick) return null;
  if (pick.run) return createGhost({ ...pick, trace: pick.run });
  if (pick.trace) {
    try {
      return createGhost({ ...pick, trace: decodeTrace(pick.trace) });
    } catch {
      return null;
    }
  }
  const { driveCrew } = await import('./crew.js');
  const run = driveCrew({
    car: carById(pick.carId), stage, route, condition, skill: skillFor(stage.id, reverse, condition.id, pick.carId, pick.time),
  });
  let step, slice = performance.now();
  while (!(step = run.next()).done) {
    if (performance.now() - slice < 8) continue;
    await nextPaint(signal);
    slice = performance.now();
  }
  return createGhost({ ...pick, trace: step.value.trace });
}

function finish(time, splits, trace, damage, { autopiloted, reweathered, top, jump }) {
  const old = currentBest();
  if (autopiloted || reweathered) {
    const [title, reason, remedy] = autopiloted
      ? ['Autopilot', 'It drove at least part of the stage', 'Drive the leg yourself to go on.']
      : ['Changed weather', 'The weather changed during the run', 'Drive the leg in its own weather to go on.'];
    return {
      previous: old?.time,
      report: `<p class="medal-line"><b>${title}</b><span>${reason}, so this time does not count.${mode === 'rally' ? ' ' + remedy : ''}</span></p>`,
    };
  }
  career = { finishes: career.finishes + 1, metres: career.metres + route.length, top: Math.max(career.top, top), jump: Math.max(career.jump, jump) };
  save('career', career);
  const best = !old || time < old.time;
  const run = { time, car: car.id, splits }, ghostRun = { time, car: car.id, trace: encodeTrace(trace) };
  if (mode === 'daily' && best) {
    daily = { ...run, date: today, streak: old ? daily.streak : currentStreak() + 1 };
    save('daily', daily);
    save('ghost.daily', ghostRun);
  }
  const standing = record(reverse);
  if (!standing || time < standing.time) {
    records[keyFor(reverse)] = run;
    save('records', records);
    save('ghost.' + keyFor(reverse), ghostRun);
  }
  const summary = { best, previous: old?.time };
  if (mode === 'rally') {
    // Driving a leg again replaces its time.
    const leg = session.leg;
    event.times = [...event.times.slice(0, leg), Math.round(time * 100) / 100];
    event.damage = [...event.damage.slice(0, leg), damage];
    saveEvent();
    const rows = standings(event), wear = carReport();
    let result = '';
    if (rallyDone()) {
      noteTrophies();
      const place = rows.find((row) => row.you).place, table = season(), overall = table.find((row) => row.you).place;
      result = `<p class="medal-line"><b>${place === 1 ? `You won the ${rally.name}` : `${ordinal(place)} in the ${rally.name}`}</b><span>${
        rally.weekly ? 'A new one starts on Monday.' : `${POINTS[place - 1]} points. ${
          table[0].final ? (overall === 1 ? `You are the ${level.name} champion.` : `You finish the championship in ${ordinal(overall)} place.`)
            : `${ordinal(overall)} in the championship after ${table[0].driven} of ${RALLIES.length} rallies.`}`}</span></p>`;
    }
    summary.report = result + (wear ? `<p class="car-report"><span>${wear.note}</span>${wear.cost ? `<button class="secondary" data-repair>Repair at the roadside (+${wear.cost} s)</button>` : ''}</p>` : '') + standingsTable(rows)
      + (rallyDone() ? '<button class="secondary" data-share-rally>Share the result</button>' : '');
    summary.next = rallyDone() ? (rally.weekly ? 'Final classification' : 'Championship standings') : `Start leg ${leg + 2}`;
  } else {
    const list = targets(), won = medalFor(time, list), next = list.filter((t) => t.time < time).at(-1);
    summary.report = `<p class="medal-line">${won ? medal(won.id) + `<b>${won.name}</b>` : '<b>No medal yet</b>'}${
      next ? `<span>${next.name} is ${(time - next.time).toFixed(1)} s away</span>` : '<span>Nobody is faster</span>'}</p>`
      + (racingDuel() ? `<p><b>${time < duel.time ? 'You won the challenge' : 'You lost the challenge'}</b> by ${Math.abs(time - duel.time).toFixed(2)} s.</p>` : '')
      + (mode === 'daily' ? `<p><b>${ordinal(dayRows().find((row) => row.you).place)} of ${CREWS.length + 1} today.</b> ${daily.streak > 1 ? `${daily.streak} days in a row.` : 'Come back tomorrow for a new stage.'}</p>${standingsTable(dayRows())}` : '')
      + '<button class="secondary" data-challenge>Challenge a friend</button>';
    lastRun = { stage: stage.id, reverse, condition: condition.id, car: car.id, time, trace };
  }
  return summary;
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
    if (e.target !== d) return;
    const box = d.getBoundingClientRect();
    if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom)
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
  'Tip: Finish braking before crests. The road drops away fast behind them.',
  'Tip: Tap Handbrake (Space) on hairpins to rotate the nose cleanly around the apex.',
  'Tip: Press C to switch between the chase, cockpit, bonnet and bumper cameras · M mutes audio.',
  'Tip: Press O to change the weather while you drive. The time of that run does not count.',
  'Tip: Press P to switch between normal driving, a little help and the autopilot.',
  'Tip: The finish report names your weakest sector. One button starts it on its own, with the ghost beside you.',
  'Tip: Watch the replay after the finish. Press P there to stop and take a picture.',
  'Tip: Water and ice lie where the springs cross the road in the woods. Cross them with the wheel straight.',
];

function showLoading() {
  if (retainedStage !== stage) releaseView();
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
  $('load-ends').textContent = (reverse ? [...stage.ends].reverse() : stage.ends).join(' → ');
  $('load-car').textContent = car.name;
  $('load-direction').textContent = directionName();
  $('load-weather').textContent = condition.name;
  $('load-code').textContent = mode === 'rally' ? `Leg ${legIndex() + 1} of ${legs().length}` : codeOf(stage);
  $('load-mode').textContent = { rally: rally.name, daily: 'Stage of the day', trial: 'Time trial' }[mode];
  $('load-scene').src = pictureOf(stage, condition);
  $('load-km').textContent = km(route.length);
  makeRouteMap($('load-map'), base)(reverse);
  $('loading').setAttribute('aria-labelledby', quick ? 'load-title' : 'load-stage');
  $('load-title').textContent = quick ? 'Returning to the stage' : 'Preparing stage';
  $('load-status').textContent = '';
  $('load-tip').textContent = quick ? '' : loadTips[Math.floor(Math.random() * loadTips.length)];
  $('load-progress').value = 0;
  $('loading').style.setProperty('--loaded', 0);
  $('load-percent').textContent = '0%';
  $('load-phase').textContent = 'Opening stage';
  $('load-retry').hidden = true;
  $('load-exit').hidden = false;
  $('load-exit').focus();
  document.body.style.overflow = 'hidden';
}

// Drives the whole stage, or practises one sector of it.
function start(practice = null) {
  if (activeLoad || race) return;
  closeShowroom();
  clearTimeout(releaseTimer);
  const controller = new AbortController(),
    signal = controller.signal;
  activeLoad = controller;
  const prior = previousLoad;
  showLoading();
  sound.prepare({ rain: condition.rain, night: condition.night, calls: readNotes(route).map(noteWords) }).catch(() => {});
  function onProgress(fraction, phase) {
    if (signal.aborted) return;
    fraction = Math.max($('load-progress').value, Math.min(1, fraction));
    $('load-progress').value = fraction;
    // The scanline on the route map moves with the bar.
    $('loading').style.setProperty('--loaded', fraction);
    const percent = Math.min(100, Math.floor(100 * fraction)) + '%';
    if ($('load-percent').textContent !== percent) $('load-percent').textContent = percent;
    if ($('load-phase').textContent !== phase) $('load-phase').textContent = phase;
  }
  session.leg = legIndex();
  session.practice = practice;
  previousLoad = (async () => {
    try {
      // A cancelled load may still own a compiler request. Serialize access
      // to this canvas even if the driver immediately starts another run.
      await prior;
      await nextPaint(signal);
      const [{ startRace }, { createView }, { loadLand, prepareDrivingRoute }] = await Promise.all([
        import('./race.js'), import('./view.js'), import('./stages.js'),
      ]);
      signal.throwIfAborted();
      if (!base.heightAt) {
        await loadLand(base);
        signal.throwIfAborted();
        base = prepareDrivingRoute(base);
        bases.set(stage.id, base);
        route = driveRoute(base, reverse);
      }
      onProgress(0.01, 'Timing the rival crew');
      let ghost = await prepareGhost(signal);
      // The live places of a rally leg, or among the crews of the day.
      const field = mode === 'rally' ? legField(event, session.leg)
        : mode === 'daily' ? { before: 0, crews: dayRows().filter((row) => !row.you).map((row) => ({ time: row.total, before: 0 })) } : null;
      // A personal best set on this run can be chased on the next one.
      const outline = ghost ? carById(ghost.carId) : ghostChoice === 'best' && mode !== 'rally' ? car : null;
      if (retainedView) {
        onProgress(0.55, 'Reusing stage scenery');
        await retainedView.configure(route, car, { signal, onProgress, condition, ghostCar: outline });
      } else {
        retainedStage = stage;
        retainedView = await createView($('road-view'), stage, base, route, car, { signal, onProgress, condition, ghostCar: outline });
      }
      signal.throwIfAborted();
      const drive = await startRace({
        stage,
        base,
        route,
        reverse,
        car,
        condition,
        gameMode: mode === 'trial' ? 'time_trial' : mode,
        practice,
        legLabel: mode === 'rally' ? `Leg ${session.leg + 1} / ${directionName()}` : codeOf(stage) + ' / ' + directionName(),
        // Damage slows the car in a rally. In a time trial it only shows.
        // Show the keys until the first finish.
        newcomer: !Object.keys(records).length,
        getFit: () => ({ manual: gearbox === 'manual', fragile: mode === 'rally', damage: mode === 'rally' ? damageBefore(event, session.leg) : null }),
        getGhost: () => ghost,
        placeAt: field && ((share, elapsed) => {
          const places = placesIn(field, share, elapsed);
          return mode === 'rally' && session.leg ? { text: `Leg P${places.leg} · Rally P${places.rally}`, rank: places.rally }
            : { text: `P${places.leg} of ${CREWS.length + 1}`, rank: places.leg };
        }),
        view: retainedView,
        sound,
        getBestSplits: () => currentBest()?.splits,
        onFinish(...result) {
          const summary = finish(...result);
          if (summary.best && mode !== 'rally') prepareGhost(signal).then((next) => { ghost = next; }).catch(() => {});
          return summary;
        },
        onExit: exitRace,
        onNext() {
          exitRace();
          if (!rallyDone()) start();
          else $('standings-shelf').scrollIntoView();
        },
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
        drive.dispose();
        signal.throwIfAborted();
      }
      race = drive;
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
$('start').onclick = () => {
  if (mode === 'rally' && rallyDone()) $('new-rally').click();
  else start();
};
$('load-retry').onclick = () => start(session.practice);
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
noteTrophies();
renderStage();
renderGarage();
setSound();
measureDisplayCadence();

// UI sounds: one delegated listener block rather than per-button handlers.
// The first matching rule wins, so Back buttons that are also data-panel links stay 'back'.
const uiSounds = [
  ['confirm', '#start, #load-retry'],
  ['back', '.back-hub, #load-exit, #map-close, #sector-close, #controls-close'],
  ['select', '[data-mode], [data-stage], [data-rally], [data-condition], [data-mix], #new-rally, [data-panel], [data-livery], [data-car], [data-sector], #route-briefing, .controls-open, #sector-prev, #sector-next'],
];
document.addEventListener('click', (e) => {
  const kind = uiSounds.find(([, selector]) => e.target.closest(selector))?.[0];
  if (kind) sound.ui(kind);
});
for (const id of ['direction', 'ghost', 'level', 'gearbox', 'guide']) $(id).addEventListener('change', () => sound.ui('select'));
let hovered;
document.addEventListener('pointerover', (e) => {
  if (e.pointerType !== 'mouse') return;
  const target = e.target.closest('#hub :is(button, select), #loading button, dialog button');
  if (target === hovered) return;
  hovered = target;
  if (target && !target.disabled) sound.ui('hover');
});

openDuel();

// Get ahead of the Start button. The code is fetched once the hub is idle, and
// the largest pictures only when the player has touched something, so that a
// passing visitor does not download the stage.
if (!navigator.connection?.saveData) {
  setTimeout(() => {
    for (const load of [() => import('./view.js'), () => import('./race.js')]) load().catch(() => {});
  }, 1500);
  $('hub').addEventListener('pointerdown', ({ target }) => {
    // The stage is about to ask for the same files itself.
    if (target.closest('#start')) return;
    for (const name of [
      'flora/crowns-0', 'flora/crowns-1', 'flora/ground-plants', 'flora/branch-sprays', 'flora/grass-tufts',
      base.site.region ? `regions/${base.site.region}/ortho` : 'relief-ortho',
      'geology/tower-face', 'geology/fieldstone-normal', 'asphalt_02', 'forest_floor',
    ])
      fetch(`./world/${name}.webp`, { priority: 'low' }).then((response) => response.blob()).catch(() => {});
  }, { once: true });
}
