// Operation Ashline on the briefing screen and around a match: campaign and skirmish tabs, the operation list
// with locks, medals and best times, operation briefings, launch settings, the pre-start pause, the end-menu
// debrief with Next / Retry / Remix, local progress and career records, and the Field archive.
// The briefing stays static DOM: nothing here creates game state, requests art or schedules frames.
// Storage is optional; every read and write tolerates a blocked or full localStorage.
import { replayGround, drawReplayFrame } from './replay.js';
import { UNITS, BUILDINGS, RESEARCH, BUILDING_UPGRADES, MAP_PROFILES } from './sim.js';
import { MISSIONS, CAMPAIGN, SKIRMISH_MODES, ARCHIVE } from './campaign.js';
import { matchReport, matchTimeline, survivingVeterans, addToCareer, readCareer, today, dailySeed, dailyMode, recordDaily, readDaily, rivalName, rivalLabel, MEDALS } from './debrief.js';
import { SUPPORT, RELAY_INCOME, SALVAGE_REACH } from './field.js';
import { createObjectivesHud, menuObjective, clock } from './objectives-hud.js';

export const PROGRESS_KEY = 'ashline.campaign.v1', CAREER_KEY = 'ashline.career.v1', DAILY_KEY = 'ashline.daily.v1';
const LEVELS = ['easy', 'normal', 'hard'], LEVEL_NAMES = { easy: 'Cadet', normal: 'Commander', hard: 'Veteran' };
const MEDAL_NAMES = { bronze: 'Bronze', silver: 'Silver', gold: 'Gold' };
const CATEGORY_TABLES = { buildings: BUILDINGS, units: UNITS, research: RESEARCH, upgrades: BUILDING_UPGRADES };
const fmt = value => Math.floor(value).toLocaleString('en-US');
const count = (n, one, many = `${one}s`) => `${fmt(n)} ${n === 1 ? one : many}`;
const $ = id => document.getElementById(id);

// ---- Stored progress -------------------------------------------------------------------------------------

export function emptyProgress() { return { version: 1, missions: {}, veterans: [], lastLight: { best: 0 }, spearhead: {}, tab: 'skirmish', selected: CAMPAIGN[0], difficulty: 'normal' }; }
// Accepts whatever storage returned and keeps only well-formed, bounded records.
export function readProgress(value) {
  const progress = emptyProgress();
  if (!value || typeof value !== 'object') return progress;
  for (const id of CAMPAIGN) {
    const record = value.missions?.[id];
    if (!record || typeof record !== 'object') continue;
    const clean = { plays: 0, wins: 0, medal: null, best: null, grade: null };
    for (const key of ['plays', 'wins']) if (Number.isInteger(record[key]) && record[key] >= 0) clean[key] = Math.min(record[key], 1e6);
    if (MEDALS.includes(record.medal)) clean.medal = record.medal;
    if (Number.isFinite(record.best) && record.best > 0) clean.best = record.best;
    if (typeof record.grade === 'string' && /^[SABCD]$/.test(record.grade)) clean.grade = record.grade;
    progress.missions[id] = clean;
  }
  if (Array.isArray(value.veterans)) progress.veterans = value.veterans.filter(v => v && Object.hasOwn(UNITS, v.role) && UNITS[v.role].role === v.role && UNITS[v.role].damage > 0 && Number.isInteger(v.kills) && v.kills >= 0 && v.kills <= 1000).slice(0, 12).map(({ role, kills }) => ({ role, kills }));
  if (Number.isFinite(value.lastLight?.best) && value.lastLight.best >= 0) progress.lastLight.best = value.lastLight.best;
  for (const level of LEVELS) if (Number.isFinite(value.spearhead?.[level]) && value.spearhead[level] > 0) progress.spearhead[level] = value.spearhead[level];
  if (['campaign', 'skirmish'].includes(value.tab)) progress.tab = value.tab;
  if (CAMPAIGN.includes(value.selected)) progress.selected = value.selected;
  if (LEVELS.includes(value.difficulty)) progress.difficulty = value.difficulty;
  // A selection that is not open (edited storage) falls back to the latest open operation.
  if (!isUnlocked(progress, progress.selected)) progress.selected = [...CAMPAIGN].reverse().find(id => isUnlocked(progress, id));
  return progress;
}
function load(key) { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } }
function store(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } }

// An operation already won stays open, so operations added to the campaign never lock one a player has cleared.
export const isUnlocked = (progress, id) => { const index = CAMPAIGN.indexOf(id), won = key => (progress.missions[key]?.wins || 0) > 0; return index === 0 || index > 0 && (won(CAMPAIGN[index - 1]) || won(id)); };
const better = (a, b) => MEDALS.indexOf(a) > MEDALS.indexOf(b) ? a : b;
// Folds a finished operation into campaign progress: medals and best times only improve, Dead Signal
// survivors become the veterans Severance deploys, Last Light keeps its best score and Spearhead its fastest win at each level.
export function recordResult(progress, s, report) {
  const next = readProgress(progress), id = s.mission?.id;
  if (id === 'last-light') { next.lastLight.best = Math.max(next.lastLight.best, report.survival || 0); return next; }
  if (id === 'spearhead' && report.status === 'victory') next.spearhead[s.difficulty] = Math.min(next.spearhead[s.difficulty] ?? Infinity, report.time);
  if (!CAMPAIGN.includes(id)) return next;
  const record = next.missions[id] ?? { plays: 0, wins: 0, medal: null, best: null, grade: null };
  record.plays++;
  if (report.status === 'victory') {
    record.wins++;
    record.medal = better(report.medal, record.medal);
    record.best = record.best === null ? report.time : Math.min(record.best, report.time);
    if (!record.grade || 'SABCD'.indexOf(report.grade) < 'SABCD'.indexOf(record.grade)) record.grade = report.grade;
    if (id === 'dead-signal') next.veterans = survivingVeterans(s);
  }
  next.missions[id] = record;
  return next;
}

export function steppedDifficulty(level, step = 0) { return LEVELS[Math.min(LEVELS.length - 1, Math.max(0, LEVELS.indexOf(level) + step))] ?? 'normal'; }
// The Opposition a saved operation was launched at, from the level it was played at. Stepping clamps at Veteran,
// so the briefing's setting is kept whenever it gives that level.
export function launchedLevel(s, setting) {
  const step = MISSIONS[s.mission.id].aiStep || 0;
  return steppedDifficulty(setting, step) === s.difficulty ? setting : steppedDifficulty(s.difficulty, -step);
}
// Launch settings for a campaign operation. A remix keeps the operation and plays it on a fresh sector.
export function launchSettings(id, { difficulty = 'normal', seed } = {}, progress = emptyProgress()) {
  const def = MISSIONS[id];
  return {
    mission: id, seed: seed || def.seed, difficulty: steppedDifficulty(difficulty, def.aiStep || 0), chosen: difficulty, prestart: true, line: def.briefing,
    options: { mission: id, ...(id === 'severance' && progress.veterans.length ? { veterans: progress.veterans.map(v => ({ ...v })) } : {}) },
  };
}

// Names newly cleared by an operation compared with every earlier one. A nexus is never constructed
// directly (construction vehicles deploy it), so it is not listed.
export function newlyCleared(id) {
  const index = CAMPAIGN.indexOf(id), allowed = def => category => def.allow?.[category] ?? Object.keys(CATEGORY_TABLES[category]).filter(key => CATEGORY_TABLES[category][key].race !== 'aiUnity' && key !== 'core');
  const names = [];
  for (const category of Object.keys(CATEGORY_TABLES)) {
    const before = new Set(CAMPAIGN.slice(0, Math.max(0, index)).flatMap(earlier => allowed(MISSIONS[earlier])(category)));
    for (const key of allowed(MISSIONS[id])(category)) if (!before.has(key)) names.push(CATEGORY_TABLES[category][key].name);
  }
  return names;
}

// ---- Field archive -----------------------------------------------------------------------------------------

const unitLine = d => `◈ ${fmt(d.cost)} · ${fmt(d.hp)} HP${d.damage ? ` · ${d.damage} damage · range ${d.range}` : ''} · speed ${d.speed}`;
const buildingLine = d => `◈ ${fmt(d.cost)} · ${fmt(d.hp)} HP${d.damage ? ` · ${d.damage} damage · range ${d.range}` : ''}${d.power ? ` · ${d.power > 0 ? '+' : '−'}${Math.abs(d.power)} power` : ''}`;
export function archiveEntries(section) {
  if (['world', 'factions', 'people'].includes(section)) return ARCHIVE[section].map(entry => ({ ...entry }));
  if (section === 'command') return [...ARCHIVE.command(RELAY_INCOME, SALVAGE_REACH),
    ...Object.values(SUPPORT).map(d => ({ title: `${d.names.organics} / ${d.names.aiUnity}`, kind: 'Support', meta: `${d.cost} authority · ${d.cooldown}s recharge`, text: d.description }))];
  const race = section === 'unity' ? 'aiUnity' : 'organics';
  const units = Object.entries(UNITS).filter(([, d]) => d.race === race).map(([type, d]) => ({ title: d.name, kind: 'Unit', meta: unitLine(d), text: d.description, flavor: ARCHIVE.flavor[type] }));
  const buildings = Object.entries(BUILDINGS).filter(([, d]) => d.race === race || d.race === 'both').map(([type, d]) => ({ title: d.name, kind: 'Structure', meta: buildingLine(d), text: d.description, flavor: ARCHIVE.flavor[type] }));
  return [...units, ...buildings];
}
const ARCHIVE_SECTIONS = [['world', 'Tephra'], ['factions', 'Claimants'], ['people', 'People'], ['command', 'Field command'], ['organics', 'Organics'], ['unity', 'AI Unity']];
function installArchive() {
  const dialog = $('archive'), tabs = $('archive-tabs'), body = $('archive-body');
  const show = section => {
    for (const button of tabs.children) { const on = button.dataset.section === section; button.setAttribute('aria-selected', String(on)); button.tabIndex = on ? 0 : -1; }
    body.setAttribute('aria-labelledby', `archive-tab-${section}`);
    body.replaceChildren(...archiveEntries(section).map(entry => {
      const item = document.createElement('article'); item.className = 'archive-entry';
      const title = document.createElement('h3'); title.textContent = entry.title;
      if (entry.kind) { const kind = document.createElement('small'); kind.textContent = entry.kind; title.append(kind); }
      item.append(title);
      if (entry.meta) { const meta = document.createElement('p'); meta.className = 'archive-meta'; meta.textContent = entry.meta; item.append(meta); }
      const text = document.createElement('p'); text.textContent = entry.text; item.append(text);
      if (entry.flavor) { const flavor = document.createElement('p'); flavor.className = 'archive-flavor'; flavor.textContent = entry.flavor; item.append(flavor); }
      return item;
    }));
    body.scrollTop = 0;
  };
  tabs.replaceChildren(...ARCHIVE_SECTIONS.map(([section, label]) => {
    const button = document.createElement('button'); button.type = 'button'; button.role = 'tab'; button.id = `archive-tab-${section}`;
    button.dataset.section = section; button.dataset.analyticsCta = `ashline_archive_${section}`; button.dataset.analyticsAction = 'open_tab';
    button.textContent = label; button.setAttribute('aria-controls', 'archive-body');
    button.addEventListener('click', () => show(section));
    return button;
  }));
  tabs.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    const buttons = [...tabs.children], index = buttons.indexOf(document.activeElement);
    if (index < 0) return;
    const next = buttons[(index + (event.key === 'ArrowRight' ? 1 : buttons.length - 1)) % buttons.length];
    next.focus(); next.click(); event.preventDefault();
  });
  show('world');
  const open = () => { if (!dialog.open) dialog.showModal(); tabs.querySelector('[aria-selected=true]')?.focus(); };
  $('archive-open').addEventListener('click', open);
  $('menu-archive').addEventListener('click', open);
  $('archive-close').addEventListener('click', () => dialog.close());
  // Resuming from the pause menu (P) must not leave the archive over a running battlefield.
  $('menu').addEventListener('close', () => dialog.close());
}

// ---- Briefing ----------------------------------------------------------------------------------------------

function setText(id, text) { $(id).textContent = text; }
function medalBadge(medal, empty = '') {
  const badge = document.createElement('span'); badge.className = 'medal'; badge.dataset.medal = medal || 'none';
  badge.textContent = medal ? MEDAL_NAMES[medal] : empty; return badge;
}

export function createCampaign({ launch, focus, transmit, replay }) {
  let progress = readProgress(load(PROGRESS_KEY)), career = readCareer(load(CAREER_KEY)), daily = readDaily(load(DAILY_KEY)), pending = null, current = null, previousBest = 0;
  const recorded = new WeakSet(), hud = createObjectivesHud({ focus, transmit });
  const save = () => store(PROGRESS_KEY, progress);

  function setTab(tab, focus = false) {
    progress.tab = tab; save();
    for (const [name, panel] of [['campaign', 'campaign-panel'], ['skirmish', 'skirmish-panel']]) {
      const button = $(`${name}-tab`), on = name === tab;
      button.setAttribute('aria-selected', String(on)); button.tabIndex = on ? 0 : -1; $(panel).hidden = !on;
      if (on && focus) button.focus();
    }
  }
  for (const name of ['campaign', 'skirmish']) $(`${name}-tab`).addEventListener('click', () => setTab(name));
  $('campaign-tab').parentElement.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    setTab(progress.tab === 'campaign' ? 'skirmish' : 'campaign', true); event.preventDefault();
  });
  $('campaign-invite').addEventListener('click', () => setTab('campaign', true));

  function renderList() {
    const done = CAMPAIGN.filter(id => progress.missions[id]?.wins).length;
    setText('campaign-progress', `${done} / ${CAMPAIGN.length}`);
    $('campaign-list').replaceChildren(...CAMPAIGN.map((id, index) => {
      const def = MISSIONS[id], record = progress.missions[id], open = isUnlocked(progress, id);
      const item = document.createElement('li'), button = document.createElement('button');
      button.type = 'button'; button.className = 'campaign-entry'; button.dataset.mission = id;
      button.dataset.analyticsCta = `ashline_mission_${id}`; button.dataset.analyticsAction = 'select_mission';
      button.setAttribute('aria-pressed', String(progress.selected === id)); button.disabled = !open;
      const number = document.createElement('span'); number.className = 'entry-index'; number.textContent = String(index + 1).padStart(2, '0');
      const name = document.createElement('span'); name.className = 'entry-name'; name.textContent = def.name;
      const place = document.createElement('small'); place.textContent = open ? def.location : 'Locked'; name.append(place);
      const time = document.createElement('span'); time.className = 'entry-time'; time.textContent = record?.best ? clock(record.best) : '';
      button.append(number, name, time, medalBadge(record?.medal));
      button.setAttribute('aria-label', `Operation ${index + 1}: ${def.name}${open ? '' : ', locked'}${record?.medal ? `, ${MEDAL_NAMES[record.medal]} medal` : ''}${record?.best ? `, best ${clock(record.best)}` : ''}`);
      button.addEventListener('click', () => {
        progress.selected = id; save(); renderList(); renderDetail();
        $('campaign-list').querySelector(`[data-mission="${id}"]`).focus({ preventScroll: true });
        $('campaign-detail').scrollIntoView({ block: 'nearest' });
      });
      item.append(button); return item;
    }));
  }

  function renderDetail() {
    const id = isUnlocked(progress, progress.selected) ? progress.selected : CAMPAIGN[0], def = MISSIONS[id], record = progress.missions[id];
    const index = CAMPAIGN.indexOf(id), rival = rivalLabel(def.races);
    const noBuild = Boolean(def.allow && !Object.values(def.allow).some(list => list.length));
    const posture = noBuild ? 'Strike team · No base'
      : def.objectives.some(o => o.type === 'surviveUntil') ? 'Defensive hold'
      : def.objectives.some(o => o.type === 'protectTagged' && !o.secondary) ? 'Escort & defense'
      : !def.aiTeams?.includes(1) ? 'Recon & establish'
      : def.aiStep ? 'High-threat assault' : 'Sector offensive';
    setText('campaign-eyebrow', `Operation ${String(index + 1).padStart(2, '0')} · ${def.location}`);
    if ($('campaign-posture')) setText('campaign-posture', posture);
    setText('campaign-name', def.name);
    setText('campaign-summary', def.summary);
    $('campaign-story').replaceChildren(...def.story.map(text => { const p = document.createElement('p'); p.textContent = text; return p; }));
    // Protecting veterans applies only when the roster brings some (mission.js voids it otherwise).
    const applies = o => !(o.type === 'protectTagged' && o.tag === 'veteran' && !progress.veterans.length);
    const listed = def.objectives.filter(applies), visible = listed.filter(o => !o.hidden), hidden = listed.length - visible.length;
    $('campaign-objectives').replaceChildren(...visible.map(o => {
      const li = document.createElement('li'); li.dataset.kind = o.secondary ? 'secondary' : 'primary';
      li.textContent = `${o.secondary ? 'Secondary · ' : ''}${o.label}`; return li;
    }), ...(hidden ? [Object.assign(document.createElement('li'), { textContent: `${hidden} more objective${hidden > 1 ? 's' : ''} revealed in the field`, className: 'note' })] : []));
    const cleared = newlyCleared(id);
    setText('campaign-unlocks', noBuild ? 'No construction or recruitment: the strike team is all you have.' : cleared.length ? cleared.join(' · ') : 'No new equipment for this operation.');
    setText('campaign-sector', `${def.width} × ${def.height} · ${MAP_PROFILES[def.profile].name}`);
    setText('campaign-opposition', `${rival}${def.aiTeams?.includes(1) ? def.aiStep ? ' commander · one level above your setting' : ' commander' : ' garrison · no commander'}`);
    setText('campaign-par', clock(def.par));
    setText('campaign-best', record?.best ? `${clock(record.best)}${record.grade ? ` · grade ${record.grade}` : ''}` : '—');
    $('campaign-medal').replaceChildren(medalBadge(record?.medal, 'None yet'));
    $('campaign-veterans').hidden = id !== 'severance';
    setText('campaign-veterans', progress.veterans.length ? `${progress.veterans.length} Dead Signal veteran${progress.veterans.length > 1 ? 's' : ''} join this operation with their ranks.` : 'No Dead Signal veterans on the roster. Ranked survivors of Dead Signal join this operation.');
    $('campaign-start').dataset.mission = id;
  }

  function renderCareer() {
    const line = career.operations ? `Career · ${count(career.operations, 'operation')} · ${count(career.victories, 'victory', 'victories')} · ${count(career.kills, 'kill')}${career.bestGrade ? ` · best grade ${career.bestGrade}` : ''}` : '';
    $('career-line').textContent = line; $('career-line').hidden = !line;
  }
  function renderModes() {
    const select = $('skirmish-mode');
    if (select.options.length !== SKIRMISH_MODES.length + 1) select.replaceChildren(new Option('Random', 'random', true, true), ...SKIRMISH_MODES.map(mode => new Option(mode.name, mode.id)));
    const mode = SKIRMISH_MODES.find(entry => entry.id === select.value);
    const fastest = LEVELS.filter(level => progress.spearhead[level]).map(level => `${LEVEL_NAMES[level]} ${clock(progress.spearhead[level])}`);
    const best = mode?.id === 'lastLight' && progress.lastLight.best ? ` Best score ${fmt(progress.lastLight.best)}.` : mode?.id === 'spearhead' && fastest.length ? ` Fastest win: ${fastest.join(', ')}.` : '';
    $('mode-description').textContent = mode ? `${mode.description}${best}` : 'The sector seed chooses one of the four modes when you deploy.';
  }
  $('skirmish-mode').addEventListener('change', renderModes);

  function renderDaily() {
    const day = today(), played = daily.day === day, streak = daily.won >= day - 1 ? daily.streak : 0;
    setText('daily-date', new Date(day * 86_400_000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' }));
    setText('daily-status', [SKIRMISH_MODES.find(mode => mode.id === dailyMode(day)).name, played ? `Best today ${fmt(daily.score)}, grade ${daily.grade}` : 'Not attempted yet', streak ? `${count(streak, 'day')} won in a row` : ''].filter(Boolean).join(' · '));
  }
  // The day's settings go through the setup form, so it shows what is being played.
  $('daily-start').addEventListener('click', () => {
    const fixed = { difficulty: 'normal', 'map-size': 'standard', 'skirmish-mode': dailyMode(today()) };
    for (const id of ['player-race', 'enemy-race', 'difficulty', 'map-size', 'map-profile', 'environment', 'rival-doctrine', 'skirmish-mode']) {
      $(id).value = fixed[id] ?? 'random'; $(id).dispatchEvent(new Event('change'));
    }
    $('seed').value = dailySeed(today()); launch();
  });

  function startOperation(remix) {
    const id = $('campaign-start').dataset.mission;
    if (!isUnlocked(progress, id)) return;
    play(id, { difficulty: $('campaign-difficulty').value, seed: remix ? remixSeed() : undefined });
  }
  $('campaign-difficulty').value = progress.difficulty;
  $('campaign-difficulty').addEventListener('change', () => { progress.difficulty = $('campaign-difficulty').value; save(); });
  $('campaign-start').addEventListener('click', () => startOperation(false));
  $('campaign-remix').addEventListener('click', () => startOperation(true));

  function play(id, settings) {
    pending = launchSettings(id, settings, progress);
    progress.selected = id; progress.tab = 'campaign'; save();
    launch();
    // The loader takes the launch synchronously; one that was refused (already loading) must not linger.
    pending = null;
  }

  // ---- Match hooks -------------------------------------------------------------------------------------

  // Hands the pending campaign launch to the loader once; skirmish deployments receive null. Also sets the
  // loading screen's briefing line.
  function takeLaunch(restore = false) {
    const operation = restore ? null : pending;
    pending = null;
    current = operation;
    const mode = SKIRMISH_MODES.find(entry => entry.id === $('skirmish-mode').value);
    const line = restore ? '' : operation?.line ?? (mode?.mission ? MISSIONS[mode.mission].briefing : '');
    $('loading-briefing').textContent = line; $('loading-briefing').hidden = !line;
    return operation;
  }
  // The loader supplies the once-resolved mode so Random's briefing and simulation always agree.
  function skirmishMission(modeId) {
    const mission = SKIRMISH_MODES.find(entry => entry.id === modeId)?.mission;
    const line = mission ? MISSIONS[mission].briefing : '';
    $('loading-briefing').textContent = line; $('loading-briefing').hidden = !line;
    return mission;
  }
  // A restored skirmish shows the mode it was deployed with (a plain one shows the first). A restored operation
  // leaves the skirmish setup alone, and its Retry and Next keep the Opposition it was launched at. Returns
  // whether the save is a campaign operation.
  function restore(s) {
    if (CAMPAIGN.includes(s.mission?.id)) { current = { chosen: launchedLevel(s, $('campaign-difficulty').value) }; return true; }
    $('skirmish-mode').value = SKIRMISH_MODES.find(entry => entry.mission && entry.mission === s.mission?.id)?.id ?? SKIRMISH_MODES[0].id;
    renderModes();
    return false;
  }

  function finish(s) {
    if (recorded.has(s)) return;
    recorded.add(s);
    const report = matchReport(s);
    career = addToCareer(career, report, `${s.seed}|${s.mission?.id ?? 'skirmish'}|${s.status}|${s.time.toFixed(2)}|${s.nextId}`);
    store(CAREER_KEY, career);
    daily = recordDaily(daily, s, report); store(DAILY_KEY, daily);
    if (s.mission) {
      previousBest = progress.lastLight.best;
      progress = recordResult(progress, s, report);
      // A victory points the briefing at the operation it unlocked.
      const next = CAMPAIGN[CAMPAIGN.indexOf(s.mission.id) + 1];
      if (report.status === 'victory' && next && CAMPAIGN.includes(s.mission.id)) progress.selected = next;
      save();
    }
    renderList(); renderDetail(); renderCareer(); renderModes(); renderDaily();
  }

  // One small line chart: both sides on a shared scale, with a crosshair that reads out the moment under it.
  function lineChart(chart, times, rival) {
    const svgNS = 'http://www.w3.org/2000/svg', W = 420, H = 96, end = times.at(-1);
    const top = Math.max(...chart.you, ...chart.rival), figure = document.createElement('figure'); figure.className = 'debrief-chart';
    const x = i => times[i] / end * W, y = value => H - 2 - value / top * (H - 10);
    const node = (name, attributes, parent) => { const el = document.createElementNS(svgNS, name); for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, value); parent.append(el); return el; };
    const caption = document.createElement('figcaption'), title = document.createElement('b'), readout = document.createElement('span');
    title.textContent = `${chart.label}, ${chart.unit}`; caption.append(title, readout);
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('preserveAspectRatio', 'none'); svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', `${chart.label} over the match. You peaked at ${fmt(Math.max(...chart.you))} ${chart.unit}, ${rival} at ${fmt(Math.max(...chart.rival))}.`);
    for (const share of [0, .5, 1]) node('line', { class: 'grid', x1: 0, x2: W, y1: y(top * share), y2: y(top * share) }, svg);
    for (const side of ['rival', 'you']) node('path', { class: side, d: chart[side].map((value, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(value).toFixed(1)}`).join('') }, svg);
    const cross = node('line', { class: 'cross', y1: 0, y2: H }, svg);
    const read = i => {
      cross.style.display = i === null ? 'none' : ''; if (i !== null) { cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); }
      const you = document.createElement('i'), other = document.createElement('i'); you.className = 'you'; other.className = 'rival';
      you.textContent = i === null ? 'You' : `You ${fmt(chart.you[i])}`; other.textContent = i === null ? rival : `${rival} ${fmt(chart.rival[i])}`;
      readout.replaceChildren(...(i === null ? [] : [clock(times[i])]), you, other);
    };
    svg.addEventListener('pointermove', event => {
      const box = svg.getBoundingClientRect(), at = (event.clientX - box.left) / box.width * end;
      read(times.reduce((best, time, i) => Math.abs(time - at) < Math.abs(times[best] - at) ? i : best, 0));
    });
    svg.addEventListener('pointerleave', () => read(null)); read(null);
    const scale = document.createElement('div'); scale.className = 'debrief-scale';
    for (const text of ['0:00', `peak ${fmt(top)}`, clock(end)]) { const span = document.createElement('span'); span.textContent = text; scale.append(span); }
    figure.append(caption, svg, scale);
    return figure;
  }

  // The whole match on the bare map, played in about 20 seconds. It rests on the last frame until started.
  function replayFigure({ state, frames }) {
    const figure = document.createElement('figure'), caption = document.createElement('figcaption'), title = document.createElement('b'), readout = document.createElement('span');
    figure.className = 'debrief-chart debrief-replay'; title.textContent = 'Battle replay'; caption.append(title, readout);
    const canvas = document.createElement('canvas'), ground = replayGround(state), ctx = canvas.getContext('2d');
    canvas.width = 840; canvas.height = Math.round(840 * state.height / state.width);
    canvas.setAttribute('role', 'img'); canvas.setAttribute('aria-label', 'Map of both sides over the match');
    const controls = document.createElement('div'), button = document.createElement('button'), slider = document.createElement('input');
    controls.className = 'replay-controls'; button.type = 'button'; button.id = 'replay-play';
    slider.type = 'range'; slider.min = 0; slider.max = frames.length - 1; slider.step = 1; slider.setAttribute('aria-label', 'Replay time');
    controls.append(button, slider); figure.append(caption, canvas, controls);
    let at = frames.length - 1, playing = false, last = 0;
    const rate = Math.max(8, frames.length / 20);
    const show = () => { const index = Math.floor(at); drawReplayFrame(ctx, ground, frames, index); slider.value = index; slider.setAttribute('aria-valuetext', clock(frames[index].time)); readout.textContent = clock(frames[index].time); };
    const label = () => { button.textContent = playing ? 'Pause' : 'Play'; button.setAttribute('aria-label', playing ? 'Pause the replay' : 'Play the replay'); };
    const advance = now => {
      // Leaving the debrief ends the playback with it.
      if (!playing || !canvas.isConnected || !canvas.checkVisibility()) { playing = false; label(); return; }
      // The first frame's timestamp can predate the click.
      at = Math.min(frames.length - 1, at + Math.max(0, Math.min(.1, (now - last) / 1000)) * rate); last = now; show();
      if (at >= frames.length - 1) { playing = false; label(); } else requestAnimationFrame(advance);
    };
    button.addEventListener('click', () => {
      playing = !playing; label(); if (!playing) return;
      if (at >= frames.length - 1) at = 0;
      last = performance.now(); requestAnimationFrame(advance);
    });
    slider.addEventListener('input', () => { playing = false; label(); at = Number(slider.value); show(); });
    label(); show();
    return figure;
  }

  function debrief(s) {
    const report = matchReport(s), box = $('match-summary'), def = s.mission ? MISSIONS[s.mission.id] : null;
    const head = document.createElement('div'); head.className = 'debrief-head';
    const grade = document.createElement('span'); grade.className = 'grade'; grade.dataset.grade = report.grade; grade.textContent = report.grade;
    const score = document.createElement('div');
    const points = document.createElement('b'); points.textContent = report.survival !== undefined ? `Survival score ${fmt(report.survival)}` : `Score ${fmt(report.score)}`;
    const detail = document.createElement('small');
    detail.textContent = report.survival !== undefined ? `${clock(report.time)} survived · ${fmt(report.kills)} kills · ${report.survival > previousBest ? 'new best' : `best ${fmt(progress.lastLight.best)}`}` : `Rating ${report.rating} / 100 · ${clock(report.time)} in field`;
    const meter = document.createElement('span'), fill = document.createElement('i');
    meter.className = 'debrief-meter'; meter.setAttribute('aria-hidden', 'true');
    const pct = report.survival !== undefined ? Math.min(100, Math.max(8, Math.round((report.survival / Math.max(1, progress.lastLight.best || report.survival)) * 100))) : Math.min(100, Math.max(4, report.rating));
    fill.style.width = `${pct}%`; meter.append(fill);
    score.append(points, detail, meter);
    head.append(grade, score);
    if (def && CAMPAIGN.includes(def.id)) head.append(medalBadge(report.medal));
    const rows = report.you ? [
      ['Units trained', report.you.trained, report.rival?.trained], ['Units lost', report.you.lost, report.rival?.lost],
      ['Structures built', report.you.built, report.rival?.built], ['Structures lost', report.you.structuresLost, report.rival?.structuresLost],
      ['Credits mined', report.you.mined, report.rival?.mined], ['Credits spent', report.you.spent, report.rival?.spent],
      ['Research completed', report.you.researched, report.rival?.researched], ['Peak army', report.you.peakArmy, report.rival?.peakArmy],
      ['Units destroyed', report.you.unitKills, report.rival?.unitKills], ['Structures destroyed', report.you.structureKills, report.rival?.structureKills],
      ...(s.field ? [['Relays secured', report.you.relays, report.rival?.relays], ['Wrecks salvaged', report.you.salvaged, report.rival?.salvaged]] : []),
    ] : [];
    const parts = [], timeline = matchTimeline(s), film = replay.of(s), table = document.createElement('table');
    if (film) parts.push(replayFigure(film));
    if (timeline) parts.push(...timeline.charts.map(chart => lineChart(chart, timeline.times, rivalName(s))));
    if (rows.length) {
      table.className = 'debrief-table';
      const caption = document.createElement('caption'); caption.textContent = 'Operation record'; table.append(caption);
      const header = table.createTHead().insertRow();
      for (const text of ['', 'You', report.rival ? rivalName(s) : '']) { const th = document.createElement('th'); th.textContent = text; th.scope = 'col'; header.append(th); }
      const body = table.createTBody();
      for (const [label, you, rival] of rows) {
        const row = body.insertRow(), th = document.createElement('th'); th.scope = 'row'; th.textContent = label; row.append(th);
        const youCell = row.insertCell(), rivalCell = row.insertCell();
        youCell.textContent = fmt(you); rivalCell.textContent = rival === undefined ? '' : fmt(rival);
        const total = (you || 0) + (rival || 0);
        if (total > 0 && rival !== undefined) {
          youCell.style.setProperty('--bar', `${Math.round(((you || 0) / total) * 100)}%`);
          rivalCell.style.setProperty('--bar', `${Math.round(((rival || 0) / total) * 100)}%`);
        }
      }
    } else {
      const note = document.createElement('p'); note.className = 'debrief-note'; note.textContent = `${clock(report.time)} in field · ${fmt(report.kills)} enemies destroyed · this operation predates field records.`;
      parts.push(note);
    }
    if (def && CAMPAIGN.includes(def.id)) {
      const criteria = document.createElement('ul'); criteria.className = 'debrief-medals';
      const secondary = report.secondary;
      for (const [medal, met, text] of [
        ['bronze', report.status === 'victory', 'Complete every primary objective'],
        ['silver', report.status === 'victory' && secondary.done === secondary.total, `Complete every secondary objective (${secondary.done} / ${secondary.total})`],
        ['gold', report.medal === 'gold', `Silver within par ${clock(def.par)}`],
      ]) { const li = document.createElement('li'); li.dataset.met = String(met); li.dataset.medal = medal; li.textContent = `${MEDAL_NAMES[medal]} · ${text}`; criteria.append(li); }
      parts.push(criteria);
    } else if (report.goals) {
      const goals = document.createElement('p'); goals.className = 'debrief-note'; goals.textContent = `Commander's goals ${report.goals.done} / ${report.goals.total}`; parts.push(goals);
    }
    const careerLine = document.createElement('p'); careerLine.className = 'debrief-career';
    careerLine.textContent = `Career · ${count(career.operations, 'operation')} · ${count(career.victories, 'victory', 'victories')} · ${count(career.kills, 'kill')} · best score ${fmt(career.bestScore)}${career.bestGrade ? ` · best grade ${career.bestGrade}` : ''}`;
    parts.push(careerLine);
    // The charts and notes share a column, so a wide screen can set the record beside them.
    const aside = document.createElement('div'); aside.append(...parts);
    box.replaceChildren(head, aside, ...(rows.length ? [table] : []));
    box.setAttribute('aria-label', `Debrief: grade ${report.grade}, ${points.textContent}`);
  }

  // Called whenever the pause or end menu opens: titles, objectives, debrief and operation buttons.
  function menu(s, finished) {
    const def = s?.mission ? MISSIONS[s.mission.id] : null, campaignOp = def && CAMPAIGN.includes(def.id);
    const eyebrow = document.querySelector('#menu .eyebrow'), resume = $('resume');
    eyebrow.textContent = 'Command';
    resume.firstChild.textContent = 'Resume operation ';
    $('new-game').textContent = campaignOp ? 'Operations' : 'New skirmish';
    for (const id of ['next-operation', 'retry-operation', 'remix-operation']) $(id).hidden = true;
    const replay = (id, seed) => () => play(id, { difficulty: current?.chosen ?? $('campaign-difficulty').value, seed });
    menuObjective(s);
    $('objective').hidden = finished;
    if (def) {
      const index = CAMPAIGN.indexOf(def.id);
      eyebrow.textContent = campaignOp ? `Operation ${String(index + 1).padStart(2, '0')} · ${def.location}` : 'Skirmish';
      if (!finished) $('menu-title').textContent = def.name;
      if (!finished && s.time === 0) {
        $('menu-description').textContent = def.summary ?? def.briefing;
        resume.firstChild.textContent = 'Begin operation ';
      }
    }
    if (!finished) {
      // A running operation can be restarted on its own sector, so no position is ever a dead end.
      if (campaignOp && s.time > 0) { $('retry-operation').hidden = false; $('retry-operation').onclick = replay(def.id, s.seed); }
      return;
    }
    finish(s);
    debrief(s);
    if (!def) return;
    const victory = s.status === 'victory', last = [...s.events].reverse().find(e => e.kind === s.status);
    $('menu-title').textContent = def.score === 'survival' ? 'The light is out.' : victory ? 'Operation complete.' : 'Operation failed.';
    $('menu-description').textContent = last?.text ?? '';
    if (!campaignOp) return;
    const next = CAMPAIGN[CAMPAIGN.indexOf(def.id) + 1];
    $('next-operation').hidden = !(victory && next && isUnlocked(progress, next));
    $('retry-operation').hidden = false; $('remix-operation').hidden = false;
    $('next-operation').onclick = replay(next);
    $('retry-operation').onclick = replay(def.id, s.seed);
    $('remix-operation').onclick = () => replay(def.id, remixSeed())();
  }

  installArchive();
  renderModes(); renderList(); renderDetail(); renderCareer(); renderDaily();
  setTab(progress.tab);
  return {
    takeLaunch, skirmishMission, restore, menu,
    hud: s => hud.update(s),
    event: e => hud.event(e),
    get progress() { return readProgress(progress); },
    get career() { return { ...career }; },
  };
}

// Remix seeds come from the browser's random source; the simulation itself stays seeded and deterministic.
function remixSeed() { return `REMIX-${crypto.getRandomValues(new Uint32Array(1))[0].toString(36).slice(0, 5).toUpperCase()}`; }
