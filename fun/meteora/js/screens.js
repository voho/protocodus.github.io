/* Meteora — every screen outside the cockpit.

   The main menu, the difficulty choice, the prologue, the mission list,
   the briefing (with its tactical map), the hangar, pause, the debrief,
   the codex and settings. This module only builds and fills the DOM; what
   the buttons do is up to main.js, which hands in `handlers` keyed by each
   button's `data-action`.

   Settings persist in localStorage under `meteora.settings`. Every access
   is wrapped: private browsing or a full quota just means the defaults. */

import { KEY_GUIDE, PAD_GUIDE, capOf, capsFor, touchGuide } from './keys.js';
import { ACTIONS, DEFAULT_KEYS, keysOf } from './controls.js';
import { CLASSES, HULLS } from './catalog.js';
import { PRIMARIES, PLAYER_SECONDARIES, REACTORS, SECONDARIES, assess, bankCount, matchesRecommendation, normalizeLoadout, ratings } from './loadout.js';
import { DIFFICULTIES, DIFFICULTY_ORDER } from './difficulty.js';
import { LIVERIES, hasEarned } from './liveries.js';
import { MISSIONS, SPECIAL_OPS, TRAINING, COMMENDATIONS, RANKS, isAvailable, missionById, missionLabel, nextMission, rankOf } from './campaign.js';
import { aftermath, difficultyTactics } from './operations.js';
import { drawMap } from './briefing-map.js';
import { UPGRADES } from './upgrades.js';
import { raceClock } from './race.js';
import { PROLOGUE, CODEX, HINTS, CASE_FILE } from './story.js';

const KEY = 'meteora.settings';
const reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
export const DEFAULT_SETTINGS = Object.freeze({
  volume: 0.8, music: 0.7, hudSize: 1, invertPitch: false, vibration: !reducedMotion, sensitivity: 1.6, steering: 'direct',
  bloom: true, shadows: true, voices: 0.9, cutaways: true, fov: 70, quality: 'sharp',
});

export function loadSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    const s = { ...DEFAULT_SETTINGS, ...(raw && typeof raw === 'object' ? raw : {}) };
    if (!(s.sensitivity >= 0.3 && s.sensitivity <= 4)) s.sensitivity = DEFAULT_SETTINGS.sensitivity;
    if (s.steering !== 'direct' && s.steering !== 'stick') s.steering = 'direct';
    if (!(s.fov >= 60 && s.fov <= 100)) s.fov = DEFAULT_SETTINGS.fov;
    if (!['sharp', 'balanced', 'fast'].includes(s.quality)) s.quality = 'sharp';
    // Only known actions, each bound to a key code.
    if (s.keys && typeof s.keys === 'object') {
      s.keys = Object.fromEntries(Object.entries(s.keys).filter(([a, code]) => a in DEFAULT_KEYS && typeof code === 'string' && code));
    } else delete s.keys;
    return s;
  } catch { return { ...DEFAULT_SETTINGS }; }
}
export function saveSettings(settings) {
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* defaults next time */ }
}

const el = (doc, tag, props = {}, ...children) => {
  const e = doc.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k.startsWith('data-') || k.startsWith('aria-') || k === 'role' || k === 'type') e.setAttribute(k, v);
    else e[k] = v;
  }
  for (const c of children.flat()) if (c != null) e.append(c);
  return e;
};
// What loses the mission, under its objectives (operations.js).
function failsLine(node, mission) {
  const text = mission?.operation?.fails;
  node.hidden = !text;
  node.textContent = text ? `Mission fails if: ${text}` : '';
}
// What a Survival run has been fitted with, in one line.
function buildLine(node, upgrades) {
  const parts = Object.entries(upgrades ?? {}).map(([id, n]) => `${UPGRADES[id].name}${n > 1 ? ` ×${n}` : ''}`);
  node.hidden = !parts.length;
  node.textContent = parts.length ? `Fitted: ${parts.join(', ')}` : '';
}
const fmtTime = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
export const SHOT_DOWN = 'Lantern One\'s beacon went silent before the job was done. A Tender found the wreck, the crews cut you out of it, and the Watch wrote the mission off. Commander Doukas wants you back in the cockpit before the Harrow come again.';
// What Saint makes of a race.
const raceStory = (race, mission) => !race ? 'The Tender found you by the dent in the rock. The gates are still there.'
  : race.medal === 'gold' ? 'Saint watched the clock stop, watched it a while longer, and asked who had taught you that.'
    : race.medal === 'silver' ? `Quicker than Saint expected. Gold is ${(race.time - mission.race.gold).toFixed(2)} seconds away: brake less, turn sooner.`
      : `Home, and in one piece. Silver is ${(race.time - mission.race.silver).toFixed(2)} seconds away: let the ship drift through the corners and keep the burner for the straights.`;
const medal = (kind, big = false) => kind ? `<i class="medal ${kind}${big ? ' big' : ''}" aria-label="${kind} medal"></i>` : '';

/* ---------- keys ---------- */

function renderKeys(container, keys, touch) {
  const doc = container.ownerDocument;
  container.textContent = '';
  for (const group of touch ? touchGuide() : [...KEY_GUIDE, PAD_GUIDE]) {
    const list = el(doc, 'ul');
    for (const item of group.items) {
      const caps = el(doc, 'span', { class: 'caps' }, capsFor(item, keys).map(cap => el(doc, 'kbd', { class: cap.length > 1 ? 'wide' : '', text: cap })));
      list.append(el(doc, 'li', {}, caps, el(doc, 'span', { text: item.label })));
    }
    container.append(el(doc, 'section', {}, el(doc, 'h3', { text: group.title }), list));
  }
}

/* ---------- the module ---------- */

export function createScreens(root, settings, handlers) {
  const doc = root;
  let touch = false;
  const refreshKeys = () => { for (const container of root.querySelectorAll('[data-keys]')) renderKeys(container, keysOf(settings), touch); };
  refreshKeys();
  const screens = Object.fromEntries([...root.querySelectorAll('[data-screen]')].map(e => [e.dataset.screen, e]));
  const $ = sel => root.querySelector(sel);
  const fill = $('[data-loading-fill]'), bar = $('[data-loading-bar]'), label = $('[data-loading-label]');
  let current = 'start';
  const back = [];
  let mapState = null, prologueStep = 0, stage = 0, codexTab = 'story';

  root.addEventListener('click', e => {
    const b = e.target.closest('[data-action]');
    if (!b || b.disabled) return;
    handlers.click?.();
    const action = b.dataset.action;
    if (action === 'back') { api.back(); return; }
    handlers[action]?.(b);
  });
  root.addEventListener('pointerover', e => { if (e.target.closest?.('button:not(:disabled)')) handlers.hover?.(); });
  for (const t of screens.pause?.querySelectorAll('[data-pane]') ?? []) t.addEventListener('click', () => api.pauseTab(t.dataset.pane));

  /* ---------- settings ---------- */
  const settingsForms = [...root.querySelectorAll('[data-settings-form]')];
  const changed = () => { saveSettings(settings); handlers.settingsChanged?.(settings); };
  let cancelRebind = null;
  const renderSettings = () => {
    cancelRebind?.();
    for (const form of settingsForms) {
      form.textContent = '';
      const range = (key, text, min, max, step, show = v => `${Math.round(v * 100)}%`) => {
        const out = el(doc, 'output', { text: show(settings[key]) });
        const input = el(doc, 'input', { type: 'range', 'aria-label': text });
        Object.assign(input, { min, max, step, value: settings[key] });
        input.addEventListener('input', () => { settings[key] = Number(input.value); out.textContent = show(settings[key]); changed(); });
        return el(doc, 'label', {}, el(doc, 'span', { class: 'row' }, el(doc, 'span', { text }), out), input);
      };
      // One of a few, side by side; `title` says what each means.
      const choose = (key, text, options, fallback) => {
        const seg = el(doc, 'div', { class: 'seg', role: 'radiogroup', 'aria-label': text });
        const paint = () => { for (const b of seg.children) b.setAttribute('aria-checked', String(b.dataset.value === (settings[key] ?? fallback))); };
        for (const [value, name, title] of options) {
          const b = el(doc, 'button', { type: 'button', role: 'radio', text: name, title, 'data-value': value, 'data-analytics-cta': `meteora_setting_${key}_${value}`, 'data-analytics-action': 'change_setting' });
          b.addEventListener('click', () => { settings[key] = value; paint(); changed(); });
          seg.append(b);
        }
        paint();
        return el(doc, 'div', { class: 'field' }, el(doc, 'span', { text }), seg);
      };
      const toggle = (key, text, title, on = v => !!v, set = c => c) => {
        const box = el(doc, 'input', { type: 'checkbox', checked: on(settings[key]), 'data-analytics-cta': `meteora_setting_${key}`, 'data-analytics-action': 'toggle_setting' });
        box.addEventListener('change', () => { settings[key] = set(box.checked); changed(); });
        return el(doc, 'label', { class: 'switch', title }, el(doc, 'span', { text }), box);
      };
      const group = (title, ...items) => el(doc, 'div', { class: 'group' }, el(doc, 'h3', { class: 'section', text: title }), ...items);
      form.append(
        group('Sound',
          range('volume', 'Effects', 0, 1, 0.05),
          range('music', 'Music', 0, 1, 0.05),
          range('voices', 'Radio voices', 0, 1, 0.05, v => (v > 0 ? `${Math.round(v * 100)}%` : 'Off'))),
        group('Picture',
          range('fov', 'Field of view', 60, 100, 1, v => `${Math.round(v)}°`),
          range('hudSize', 'HUD size', 0.8, 1.4, 0.05, v => `${Math.round(v * 100)}%`),
          choose('quality', 'Render quality', [
            ['sharp', 'Sharp', 'Up to 1.5× pixels, lowered when frames run late'],
            ['balanced', 'Balanced', 'Up to the screen\'s own pixels'],
            ['fast', 'Fast', 'Three quarters of the screen\'s pixels'],
          ], 'sharp'),
          toggle('bloom', 'Lens effects', 'Glow, shafts of sunlight, shock waves and the blur of the afterburner', v => v !== false),
          toggle('shadows', 'Shadows', 'Rocks and ships shade each other round you', v => v !== false),
          toggle('cutaways', 'Cutaways', 'The camera cuts to the big moments', v => v !== false)),
        group('Flight',
          range('sensitivity', 'Mouse sensitivity', 0.5, 3, 0.1, v => `${v.toFixed(1)}×`),
          choose('steering', 'Mouse steering', [
            ['direct', 'Direct', 'The ship follows the mouse'],
            ['stick', 'Stick', 'The cursor stays where you leave it'],
          ], 'direct'),
          toggle('rumble', 'Gamepad rumble', 'The pad shakes with hits, blasts and the afterburner', v => v !== false),
          toggle('autofire', 'Guns fire by themselves on a touch screen', 'While the crosshair is close to a target in range', v => v !== false),
          toggle('invertPitch', 'Invert up / down', 'Mouse up pitches the nose down')),
      );
      // Keys: click one, then press the key it should be. A key already in
      // use swaps over; Esc leaves it as it was. Only changes are saved.
      const win = doc.defaultView ?? globalThis;
      const bound = keysOf(settings);
      const keyRows = el(doc, 'div', { class: 'keymap' });
      const listen = (action, button) => {
        cancelRebind?.();
        button.textContent = 'Press a key…';
        button.classList.add('listening');
        const onKey = e => {
          e.preventDefault(); e.stopImmediatePropagation();
          cancelRebind();
          if (e.code && e.code !== 'Escape') {
            const now = keysOf(settings);
            const next = { ...(settings.keys ?? {}) };
            const other = Object.keys(now).find(a => a !== action && now[a] === e.code);
            if (other) next[other] = now[action];
            next[action] = e.code;
            for (const a of Object.keys(next)) if (next[a] === DEFAULT_KEYS[a]) delete next[a];
            settings.keys = next;
            saveSettings(settings);
            handlers.settingsChanged?.(settings);
            refreshKeys();
          }
          renderSettings();
          form.querySelector(`[data-analytics-cta="meteora_keybind_${action}"]`)?.focus({ preventScroll: true });
        };
        cancelRebind = () => {
          win.removeEventListener('keydown', onKey, true);
          button.removeEventListener('blur', cancelRebind);
          button.textContent = capOf(bound[action]);
          button.classList.remove('listening');
          cancelRebind = null;
        };
        button.addEventListener('blur', cancelRebind);
        win.addEventListener('keydown', onKey, true);
      };
      for (const [action, text] of ACTIONS) {
        const button = el(doc, 'button', { type: 'button', class: 'keycap', text: capOf(bound[action]), 'aria-label': `${text}: ${capOf(bound[action])}`, 'data-analytics-cta': `meteora_keybind_${action}`, 'data-analytics-action': 'rebind_key' });
        button.addEventListener('click', () => listen(action, button));
        keyRows.append(el(doc, 'div', { class: 'keyrow' }, el(doc, 'span', { text }), button));
      }
      const resetKeys = el(doc, 'button', { type: 'button', class: 'ghost small', text: 'Default keys', 'data-analytics-cta': 'meteora_default_keys', 'data-analytics-action': 'reset_keys' });
      resetKeys.addEventListener('click', () => { delete settings.keys; saveSettings(settings); handlers.settingsChanged?.(settings); refreshKeys(); renderSettings(); });
      form.append(el(doc, 'fieldset', { class: 'keys-set wide' }, el(doc, 'legend', { text: 'Keys · click one, then press a key' }), keyRows, resetKeys));
    }
  };
  renderSettings();

  const api = {
    get current() { return current; },
    setTouch(on) { touch = on; refreshKeys(); },
    show(name, { remember = true } = {}) {
      cancelRebind?.();
      if (remember && current && current !== name && name) back.push(current);
      if (back.length > 12) back.shift();
      current = name;
      for (const [key, e] of Object.entries(screens)) e.classList.toggle('on', key === name);
      const target = name && (screens[name]?.querySelector('.card.selected, .mission.next:not(:disabled)')
        ?? screens[name]?.querySelector('.launch:not(:disabled), .menu-item:not([hidden]), .card, .mission:not(:disabled)'));
      if (target) target.focus({ preventScroll: true });
      if (name !== 'briefing') mapState = null;
    },
    back() {
      const prev = back.pop();
      if (prev && prev !== 'loading' && prev !== 'debrief') { api.show(prev, { remember: false }); handlers.screenBack?.(prev); }
      else { api.show('start', { remember: false }); handlers.screenBack?.('start'); }
    },
    resetHistory() { back.length = 0; },
    progress(fraction, text) {
      const pct = Math.round(fraction * 100);
      fill.style.width = `${pct}%`;
      bar.setAttribute('aria-valuenow', String(pct));
      if (text) label.textContent = text;
    },
    ready() {
      $('[data-loading]').classList.add('done');
      $('[data-main-menu]').hidden = false;
    },
    error(message) {
      const box = $('[data-error]');
      box.hidden = false;
      box.querySelector('[data-error-text]').textContent = message;
    },
    /* ---------- the main menu ---------- */
    menu(progress, daily) {
      const today = progress.daily?.day === daily.day ? progress.daily : null;
      $('[data-daily-label]').textContent = `· ${daily.condition.name}${today ? ` · best ${today.score.toLocaleString('en')}` : ''}`;
      const next = nextMission(progress);
      const started = progress.won.length > 0 || progress.seenPrologue;
      const cont = $('[data-continue]');
      cont.hidden = !started;
      $('[data-continue-label]').textContent = progress.won.length >= MISSIONS.length ? '· all missions flown' : `· ${next.number}. ${next.title}`;
      const r = rankOf(progress.total);
      const rank = $('[data-rank]');
      rank.hidden = !started;
      rank.innerHTML = `<strong>${r.name.toUpperCase()}</strong><span>${progress.total.toLocaleString('en')} points${r.next ? ` · ${r.next} at ${RANKS[r.index + 1].score.toLocaleString('en')}` : ''}</span><div class="meter"><i style="width:${Math.round(r.progress * 100)}%"></i></div>`;
    },
    difficulties(selected, onPick, progress = null) {
      // Starting over is not undoable: say so when there is something to lose.
      const warn = $('[data-reset-warning]');
      const won = progress?.won?.length ?? 0;
      warn.hidden = !won;
      if (won) warn.textContent = `Starting a new campaign resets your ${won} won mission${won > 1 ? 's' : ''}, medals, scores and rank. Commendations, Survival and daily run bests are kept.`;
      const box = $('[data-difficulties]');
      box.textContent = '';
      for (const key of DIFFICULTY_ORDER) {
        const d = DIFFICULTIES[key];
        const card = el(doc, 'button', { type: 'button', class: `card${key === selected ? ' selected' : ''}`, 'aria-pressed': String(key === selected), 'data-analytics-cta': `meteora_difficulty_${key}`, 'data-analytics-action': 'select_difficulty' },
          el(doc, 'strong', { text: d.name }), el(doc, 'span', { text: d.blurb }),
          el(doc, 'span', { class: 'tag', text: `${d.repairDrones} Tender${d.repairDrones > 1 ? 's' : ''}` }));
        card.addEventListener('click', () => {
          // Progress to lose: the first click arms the card, the second starts over.
          if (won && !card.classList.contains('armed')) {
            for (const c of box.querySelectorAll('.card.armed')) { c.classList.remove('armed'); c.querySelector('.confirm')?.remove(); }
            card.classList.add('armed');
            card.append(el(doc, 'span', { class: 'confirm', text: 'Click again to start over' }));
            return;
          }
          onPick(key);
        });
        box.append(card);
      }
    },
    prologue(step) {
      prologueStep = Math.max(0, Math.min(PROLOGUE.length - 1, step));
      const page = PROLOGUE[prologueStep];
      $('[data-prologue-step]').textContent = `${prologueStep + 1} / ${PROLOGUE.length}`;
      $('[data-prologue-title]').textContent = page.title;
      const t = $('[data-prologue-text]');
      t.textContent = page.text;
      t.classList.remove('fresh'); void t.offsetWidth; t.classList.add('fresh');
      return prologueStep;
    },
    missions(progress, onPick) {
      const box = $('[data-mission-list]');
      box.textContent = '';
      const next = nextMission(progress);
      // The range and the special operations above, the campaign's ten below.
      const card = (m, num, cls, open, where) => {
        const best = progress.best[m.id];
        const b = el(doc, 'button', { type: 'button', class: `mission${cls}`, disabled: !open, 'data-analytics-cta': `meteora_mission_${m.id}`, 'data-analytics-action': 'select_mission' });
        b.innerHTML = `<span class="num">${num}</span><strong>${open ? m.title : 'Classified'}</strong>${open && m.operation ? `<span class="mission-role">${m.operation.role}</span>` : ''}${where ? `<span class="where">${where}</span>` : ''}${best ? `<span class="score">${best.score.toLocaleString('en')} · ${fmtTime(best.time)} · ${DIFFICULTIES[best.difficulty]?.name ?? ''}</span>${medal(best.medal)}` : ''}`;
        if (open) b.addEventListener('click', () => onPick(m));
        return b;
      };
      const extra = el(doc, 'div', { class: 'mission-extra' }, card(TRAINING, 'Training', ' training', true, TRAINING.location));
      for (const op of SPECIAL_OPS) {
        const open = isAvailable(progress, op), after = missionById(op.after);
        extra.append(card(op, 'Special operation', ' special', open, open ? op.location : `Opens after Mission ${after?.number ?? ''}`));
      }
      const grid = el(doc, 'div', { class: 'mission-grid' });
      for (const m of MISSIONS) {
        const open = isAvailable(progress, m);
        if ([1, 4, 8].includes(m.number)) grid.append(el(doc, 'p', { class: 'campaign-act', text: m.operation.act }));
        grid.append(card(m, `Mission ${m.number}`, m === next && !progress.best[m.id] ? ' next' : '', open, open ? m.location : ''));
      }
      box.append(extra, grid);
    },
    /* ---------- the briefing ---------- */
    /* `recap`: the narrator's "previously" ahead of the Commander's stages. */
    briefing(mission, progress, difficultyKey, onDifficulty, recap = null) {
      $('[data-brief-eyebrow]').textContent = `${missionLabel(mission)} · ${mission.location}`;
      $('[data-brief-title]').textContent = mission.title;
      $('[data-brief-dateline]').textContent = mission.dateline ?? '';
      const operation = $('[data-brief-operation]');
      operation.textContent = '';
      if (mission.operation) {
        operation.append(el(doc, 'span', { class: 'eyebrow', text: `${mission.operation.act} / ${mission.operation.role}` }),
          el(doc, 'p', { text: mission.operation.stakes }), el(doc, 'small', { text: mission.operation.pace }));
      }
      operation.hidden = !mission.operation;
      const tactics = $('[data-brief-tactics]');
      const showTactics = key => { tactics.textContent = [mission.operation?.tactic, difficultyTactics(key)].filter(Boolean).join(' '); };
      showTactics(difficultyKey);
      const obj = $('[data-brief-objectives]');
      obj.textContent = '';
      for (const o of mission.objectivesPreview) {
        obj.append(el(doc, 'li', { class: o.bonus ? 'bonus' : '' }, [el(doc, 'span', { text: o.text }), el(doc, 'small', { text: o.bonus ? 'Bonus' : 'Required' })]));
      }
      failsLine($('[data-brief-fails]'), mission);
      const r = mission.recommend;
      const secs = r.secondaries ?? [];
      const banks = secs.length > 1 && secs.every(k => k === secs[0]) ? [`${SECONDARIES[secs[0]]?.short} ×2`] : secs.map(k => SECONDARIES[k]?.short);
      const rec = $('[data-brief-recommend]');
      rec.textContent = '';
      rec.title = r.why;
      [CLASSES[r.hull].name, PRIMARIES[r.primary].short, ...banks, `${REACTORS[r.reactor].name} reactor`]
        .forEach((name, i) => rec.append(el(doc, 'span', { class: `chip${i ? '' : ' lead'}`, text: name })));
      const seg = $('[data-brief-difficulty]');
      seg.textContent = '';
      for (const key of DIFFICULTY_ORDER) {
        const b = el(doc, 'button', { type: 'button', role: 'radio', text: DIFFICULTIES[key].name, title: DIFFICULTIES[key].blurb, 'aria-checked': String(key === difficultyKey), 'data-analytics-cta': `meteora_brief_difficulty_${key}`, 'data-analytics-action': 'select_difficulty' });
        b.addEventListener('click', () => {
          for (const o of seg.children) o.setAttribute('aria-checked', String(o === b));
          onDifficulty(key);
          showTactics(key);
        });
        seg.append(b);
      }
      const best = progress.best[mission.id];
      $('[data-brief-best]').innerHTML = best ? `${medal(best.medal)} Best ${best.score.toLocaleString('en')} · ${DIFFICULTIES[best.difficulty]?.name ?? ''}` : '';
      stage = 0;
      const stages = mission.briefing.stages;
      mapState = {
        mission, focus: [...stages[0].focus], t: 0,
        stages: recap ? [{ who: 'narrator', text: recap, focus: stages[0].focus }, ...stages] : stages,
        // The map numbers the Commander's stages; the recap before them is not one.
        plan: { points: stages.map(st => st.focus), current: null, offset: recap ? 1 : 0 },
      };
      api.briefingStage(0);
    },
    // The stage on screen: who speaks it and what they say.
    briefingLine(i) { return mapState?.stages[i] ?? null; },
    briefingStage(delta) {
      if (!mapState) return;
      const stages = mapState.stages;
      stage = Math.max(0, Math.min(stages.length - 1, stage + delta));
      const s = stages[stage];
      $('[data-brief-who]').textContent = s.who === 'narrator' ? 'Previously' : 'Cmdr. Doukas · Perpetua';
      const t = $('[data-brief-stage]');
      t.textContent = s.text;
      t.classList.remove('fresh'); void t.offsetWidth; t.classList.add('fresh', 'story-text');
      $('[data-brief-step]').textContent = `${stage + 1} / ${stages.length}`;
      mapState.target = s.focus;
      mapState.plan.current = stage - mapState.plan.offset;
      return stage;
    },
    animate(dt) {
      if (current !== 'briefing' || !mapState) return;
      mapState.t += dt;
      const target = mapState.target ?? mapState.focus;
      for (let k = 0; k < 3; k++) mapState.focus[k] += (target[k] - mapState.focus[k]) * Math.min(1, dt * 3);
      drawMap($('[data-brief-map]'), mapState.mission, mapState.focus, mapState.t, mapState.plan);
    },
    /* ---------- the hangar ---------- */
    hangar({ loadout, unlocked, mission, onChange, eyebrow, difficulty = null, note = null, places = null, livery = 'watch', progress = null, onLivery = null }) {
      const L = normalizeLoadout(loadout, unlocked);
      const rec = mission?.recommend ?? null;
      const match = matchesRecommendation(rec, L);
      $('[data-hangar-eyebrow]').textContent = eyebrow ?? (mission ? `${missionLabel(mission)} · ${mission.title}` : 'Hangar');
      // A locked choice shows its name and a lock; why it is locked is its
      // tooltip, as what a choice does is for the others.
      const choice = (title, sub, selected, enabled, recommended, onClick, why = 'Not yet in service', blurb = '') => {
        const b = el(doc, 'button', { type: 'button', class: `choice${selected ? ' selected' : ''}${enabled ? '' : ' locked'}`, disabled: !enabled, 'aria-pressed': String(selected), title: enabled ? blurb : why, 'data-analytics-cta': `meteora_hangar_${title.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')}`, 'data-analytics-action': 'select_loadout' },
          el(doc, 'strong', { text: title }));
        if (enabled && sub) b.append(el(doc, 'small', { text: sub }));
        if (recommended) b.append(el(doc, 'span', { class: 'rec', text: 'REC', title: 'Recommended' }));
        b.addEventListener('click', onClick);
        return b;
      };
      // Where to fly, when there is a choice: `places` { title, now, list, onPick }.
      const where = $('[data-hangar-sectors]');
      where.textContent = '';
      if (places) {
        const row = el(doc, 'div', { class: 'choices two' });
        for (const p of places.list) row.append(choice(p.name, p.note, places.now === p.key, true, false, () => places.onPick(p.key), undefined, p.text));
        where.append(el(doc, 'h3', { class: 'section', text: places.title }), row);
      }
      const hulls = $('[data-hangar-hulls]');
      hulls.textContent = '';
      for (const h of HULLS) {
        const c = CLASSES[h];
        hulls.append(choice(c.name, c.type, L.hull === h, unlocked.hulls.includes(h), rec?.hull === h, () => onChange({ ...L, hull: h }), undefined, c.blurb));
      }
      // Nothing to shoot at in a race: no guns or ordnance to choose.
      const race = !!mission?.race;
      const prim = $('[data-hangar-primaries]');
      prim.textContent = '';
      prim.hidden = prim.previousElementSibling.hidden = race;
      for (const [k, p] of Object.entries(PRIMARIES)) {
        prim.append(choice(p.short, `${p.pellets ? `${p.pellets} × ` : ''}${p.damage} × ${p.rate}/s`, L.primary === k, unlocked.primaries.includes(k), rec?.primary === k, () => onChange({ ...L, primary: k }), undefined, p.blurb));
      }
      const banks = $('[data-hangar-banks]');
      banks.textContent = '';
      banks.hidden = race;
      CLASSES[L.hull].banks.forEach((bank, i) => {
        banks.append(el(doc, 'h3', { class: 'section', text: `Bank ${i + 1}${bank.heavy ? ' · heavy' : ''}` }));
        const row = el(doc, 'div', { class: 'choices two' });
        for (const k of PLAYER_SECONDARIES) {
          const n = bankCount(bank, k);
          const s = SECONDARIES[k];
          const inService = unlocked.secondaries.includes(k);
          row.append(choice(s.short, `× ${n}`, L.secondaries[i] === k, inService && n > 0, rec?.secondaries?.[i] === k, () => {
            const secondaries = [...L.secondaries]; secondaries[i] = k; onChange({ ...L, secondaries });
          }, inService ? 'Heavy bank only' : 'Not yet in service', s.blurb));
        }
        banks.append(row);
      });
      const reac = $('[data-hangar-reactors]');
      reac.textContent = '';
      reac.classList.add('four');
      for (const [k, r] of Object.entries(REACTORS)) {
        reac.append(choice(r.name, r.type, L.reactor === k, unlocked.reactors.includes(k), rec?.reactor === k, () => onChange({ ...L, reactor: k }), undefined, r.blurb));
      }
      const c = CLASSES[L.hull];
      $('[data-hangar-type]').textContent = c.type;
      $('[data-hangar-name]').textContent = c.name;
      $('[data-hangar-blurb]').textContent = c.blurb;
      const R = ratings(L);
      const stats = $('[data-hangar-stats]');
      stats.textContent = '';
      for (const [k, name] of [['speed', 'Speed'], ['agility', 'Agility'], ['shields', 'Shields'], ['hull', 'Hull'], ['guns', 'Guns'], ['armourBite', 'Pierce'], ['ordnance', 'Ordnance'], ['stealth', 'Stealth']]) {
        if (race && ['guns', 'armourBite', 'ordnance', 'stealth'].includes(k)) continue;
        stats.append(el(doc, 'div', { class: 'stat' }, el(doc, 'span', { text: name }), el(doc, 'div', { class: 'meter', html: `<i style="width:${Math.round(Math.max(0.04, Math.min(1, R[k])) * 100)}%"></i>` })));
      }
      const paints = $('[data-hangar-liveries]');
      paints.textContent = '';
      for (const [k, l] of Object.entries(LIVERIES)) {
        const open = hasEarned(progress, k), css = c => `rgb(${c.map(v => Math.round(v * 255)).join(' ')})`;
        const why = open ? l.name : `${l.name}: earned with the commendation ${COMMENDATIONS.find(c => c.id === l.earned).name}`;
        const b = el(doc, 'button', { type: 'button', class: `livery${livery === k ? ' selected' : ''}`, disabled: !open, title: why, 'aria-label': why, 'aria-pressed': String(livery === k), 'data-analytics-cta': `meteora_livery_${k}`, 'data-analytics-action': 'select_livery' });
        b.style.setProperty('--body', css(l.body)); b.style.setProperty('--stripe', css(l.accent));
        b.addEventListener('click', () => onLivery(k));
        paints.append(b);
      }
      paints.append(el(doc, 'p', { text: `Paint: ${LIVERIES[livery].name}` }));
      // One word of advice: the worst problem, or that it is the recommendation.
      const advice = $('[data-hangar-advice]');
      advice.textContent = '';
      if (note) advice.append(el(doc, 'p', { text: note }));
      const notes = mission ? assess(mission.needs, L, DIFFICULTIES[difficulty] ?? null) : [];
      const all = match.hull && match.primary && match.reactor && match.secondaries.every(Boolean);
      if (notes.length) advice.append(el(doc, 'p', { class: notes[0].level === 'tip' ? 'tip' : '', text: notes[0].text }));
      else if (mission && all) advice.append(el(doc, 'p', { class: 'ok', text: 'The recommended loadout.' }));
      else if (mission) advice.append(el(doc, 'p', { class: 'tip', text: rec.why }));
      const useRec = $('[data-hangar-recommend]');
      if (useRec) useRec.hidden = !mission || all;
      return L;
    },
    /* ---------- pause ---------- */
    pause(world) {
      api.pauseTab('mission');
      const rt = world.mission;
      $('[data-pause-eyebrow]').textContent = rt?.def && rt.def.id !== 'survival' ? `${missionLabel(rt.def)} · ${rt.def.title}` : 'Survival';
      const list = $('[data-pause-objectives]');
      list.textContent = '';
      for (const o of rt?.objectives ?? []) {
        if (o.state === 'hidden') continue;
        list.append(el(doc, 'li', { class: [o.kind === 'bonus' ? 'bonus' : '', o.state].join(' '), text: o.text + (o.count && o.state === 'active' ? ` (${o.count.n}/${o.count.of})` : '') }));
      }
      failsLine($('[data-pause-fails]'), world.missionDef);
      buildLine($('[data-pause-build]'), world.player.upgrades);
    },
    /* ---------- Survival's upgrades ---------- */
    draft(world) {
      const { options, wave } = world.draft, have = world.player.upgrades ?? {};
      $('[data-draft-eyebrow]').textContent = `Wave ${wave} cleared`;
      const cards = $('[data-draft-cards]');
      cards.textContent = '';
      options.forEach((id, k) => {
        const u = UPGRADES[id], n = have[id] ?? 0;
        cards.append(el(doc, 'button', { class: `card ${u.tier > 1 ? 'rare' : ''}`, type: 'button', 'data-action': 'takeUpgrade', 'data-upgrade': id, 'data-analytics-cta': `survival_upgrade_${id}`, 'data-analytics-action': 'select_upgrade' },
          el(doc, 'span', { class: 'kind', text: u.kind }), el(doc, 'strong', { text: u.name }), el(doc, 'span', { text: u.text }),
          el(doc, 'span', { class: 'tag' }, el(doc, 'kbd', { text: String(k + 1) }), u.max > 1 ? ` Level ${n + 1} of ${u.max}` : ' One of a kind')));
      });
      buildLine($('[data-draft-build]'), have);
    },
    // The pause screen's tabs: the mission, the controls, the settings.
    pauseTab(name) {
      cancelRebind?.();
      for (const t of screens.pause.querySelectorAll('[data-pane]')) t.setAttribute('aria-selected', String(t.dataset.pane === name));
      for (const p of screens.pause.querySelectorAll('[data-pane-body]')) p.hidden = p.dataset.paneBody !== name;
    },
    /* ---------- the debrief ---------- */
    debrief(res, mission, change, progress, { hasNext, survival = null, race = null, beyond = false, upgrades = null }) {
      const box = screens.debrief.querySelector('.debrief');
      // After the last jump the belt is four light-years behind: no belt
      // behind the debrief either.
      screens.debrief.classList.toggle('beyond', beyond);
      box.classList.toggle('won', res.won || !!survival); box.classList.toggle('lost', !res.won && !survival);
      $('[data-debrief-eyebrow]').textContent = mission ? `${missionLabel(mission)} · ${mission.location}` : survival?.title ?? 'Survival';
      $('[data-debrief-title]').textContent = survival ? `Shot down in wave ${survival.wave}` : race ? raceClock(race.time) : mission?.race ? 'Out of the race' : res.won ? 'Mission complete' : 'Mission failed';
      $('[data-debrief-medal]').innerHTML = survival
        ? `<div><strong>${survival.score.toLocaleString('en')} points</strong><br><span>${survival.newBest ? 'A new best for ' : 'Best for '}${survival.scope}: ${survival.best.toLocaleString('en')}</span></div>`
        : race ? `${medal(race.medal, true)}<div><strong>${race.medal.toUpperCase()}</strong><br><span>${change?.newBest ? (race.before ? `${(race.before - race.time).toFixed(2)} s off your best` : 'Your first time here') : `Your best: ${raceClock(race.before)}`}</span></div>`
        : res.won ? `${medal(res.medal, true)}<div><strong>${res.medal.toUpperCase()}</strong><br><span>${res.bonusDone} of ${res.bonusTotal} bonus objectives</span></div>` : res.reason ? `<div><span>${res.reason}</span></div>` : '';
      // Shot down is its own story: the mission's 'lost' text tells what the
      // Harrow did when the objectives failed, not what happened to you.
      const story = mission?.race ? raceStory(race, mission) : !mission ? 'The waves never stop. How long can you last?'
        : res.won ? mission.debrief.won
          : res.died ? (mission.debrief.died ?? SHOT_DOWN) : mission.debrief.lost;
      const personal = aftermath(res);
      $('[data-debrief-aftermath]').textContent = personal;
      $('[data-debrief-aftermath]').hidden = !personal;
      $('[data-debrief-text]').textContent = story;
      // What this mission added to the case file — and a clue left behind.
      const ev = $('[data-debrief-evidence]');
      ev.textContent = '';
      for (const c of change?.evidence ?? []) {
        ev.append(el(doc, 'div', { class: 'clue' }, el(doc, 'b', { text: `New evidence · ${c.title}` }), el(doc, 'p', { text: c.text })));
      }
      for (const c of change?.missed ?? []) {
        ev.append(el(doc, 'div', { class: 'clue missed' }, el(doc, 'b', { text: 'A clue was left behind' }),
          el(doc, 'p', { text: c.objective ? `Fly it again and complete “${c.objective}” to find it.` : 'Fly it again to find it.' })));
      }
      ev.hidden = !ev.childElementCount;
      screens.debrief.querySelector('.debrief-grid > div').hidden = !!survival || !!mission?.race;
      const obj = $('[data-debrief-objectives]');
      obj.textContent = '';
      for (const o of res.objectives) obj.append(el(doc, 'li', { class: [o.kind === 'bonus' ? 'bonus' : '', o.state].join(' '), text: o.text }));
      const kills = Object.entries(res.stats.kills).map(([k, n]) => `${n} ${CLASSES[k]?.name ?? k}`).join(', ') || 'none';
      const rec = $('[data-debrief-record]');
      rec.innerHTML = '';
      const row = (k, v, cls = '') => rec.append(el(doc, 'dt', { text: k }), el(doc, 'dd', { class: cls, text: v }));
      row('Time', race ? raceClock(race.time) : fmtTime(res.time));
      if (race) {
        if (race.ghost) row(race.ghost.by, raceClock(race.ghost.time));
        row('Gold', raceClock(mission.race.gold));
        row('Silver', raceClock(mission.race.silver));
        row('Top speed', `${Math.round(race.top)} m/s`);
      }
      if (!mission?.race) {
        row('Kills', kills);
        row('Accuracy', res.stats.shots ? `${Math.round(res.stats.accuracy * 100)}%` : '—');
      }
      if (res.stats.bestStreak > 1) row('Best streak', String(res.stats.bestStreak));
      if (res.stats.torpedoesDowned) row('Torpedoes shot down', String(res.stats.torpedoesDowned));
      if (res.stats.commandKills) row('Wing command assists', String(res.stats.commandKills));
      for (const wingman of res.wing ?? []) row(wingman.name, `${wingman.alive ? 'Returned' : 'Lost'} · ${wingman.kills} kills`);
      if (res.stats.styleKills) row('Style kills', String(res.stats.styleKills));
      if (res.stats.grazes) row('Near misses', String(res.stats.grazes));
      buildLine($('[data-debrief-build]'), upgrades);
      if (!mission?.race) row('Score', res.score.toLocaleString('en'), 'total');
      const parts = [`combat ${res.combatScore.toLocaleString('en')}`];
      if (res.won) parts.push(`objectives ${res.objectiveScore.toLocaleString('en')}`, `time ${res.timeBonus.toLocaleString('en')}`);
      if (res.won && !race) rec.append(el(doc, 'dd', { class: 'parts', text: parts.join(' · ') }));
      const awards = $('[data-debrief-awards]');
      awards.textContent = '';
      if (change?.newBest && res.won) awards.append(el(doc, 'div', { class: 'award', html: race ? '<b>New best time</b><span>and a new ghost to race</span>' : '<b>New best score</b><span>for this mission</span>' }));
      for (const u of change?.unlocks ?? []) {
        const name = u.kind === 'Hull' ? CLASSES[u.key].name : u.kind === 'Gun' ? PRIMARIES[u.key].name : u.kind === 'Ordnance' ? SECONDARIES[u.key].name : `${REACTORS[u.key].name} reactor`;
        awards.append(el(doc, 'div', { class: 'award', html: `<b>New in service: ${name}</b><span>${u.kind}</span>` }));
      }
      for (const c of change?.commendations ?? []) awards.append(el(doc, 'div', { class: 'award', html: `<b>Commendation: ${c.name}</b><span>${c.text}</span>` }));
      if (change?.rankUp) awards.append(el(doc, 'div', { class: 'award', html: `<b>Promoted: ${change.rankUp}</b><span>by order of Commander Doukas</span>` }));
      const r = rankOf(progress.total);
      $('[data-debrief-rank]').innerHTML = `<strong>${r.name}</strong><span>${progress.total.toLocaleString('en')} points${r.next ? ` · ${r.next} at ${RANKS[r.index + 1].score.toLocaleString('en')}` : ''}</span><div class="meter"><i style="width:${Math.round(r.progress * 100)}%"></i></div>`;
      // After a loss the main button already retries; a second "Replay" would
      // do the same thing.
      const replay = $('[data-screen="debrief"] [data-action="replay"]');
      if (replay) replay.hidden = !res.won || !!race;
      const share = $('[data-debrief-share]');
      share.hidden = !survival && !race; share.textContent = 'Copy result';
      if (survival) share.dataset.text = `Meteora · ${survival.title ?? 'Survival'}${survival.day ? ` · ${survival.day}` : ''}\nWave ${survival.wave} · ${survival.score.toLocaleString('en')} points · ${res.stats.killCount} kills`;
      if (race) share.dataset.text = `Meteora · ${mission.title}\n${raceClock(race.time)} · ${race.medal} · ${CLASSES[race.hull].name}`;
      const next = $('[data-debrief-next]');
      next.innerHTML = survival || mission?.race ? 'Fly again <span aria-hidden="true">↻</span>'
        : res.won && mission?.training ? (progress.won.includes(MISSIONS[0].id) ? 'Back to the menu <span aria-hidden="true">→</span>' : 'Mission 1 <span aria-hidden="true">→</span>')
        : res.won && mission?.special ? (progress.won.length < MISSIONS.length ? 'Back to the campaign <span aria-hidden="true">→</span>' : 'Back to the menu <span aria-hidden="true">→</span>')
        : res.won ? (hasNext ? 'Next mission <span aria-hidden="true">→</span>' : 'Service record <span aria-hidden="true">→</span>') : 'Retry <span aria-hidden="true">↻</span>';
      return story;
    },
    /* ---------- the codex ---------- */
    codex(progress, tab = codexTab) {
      codexTab = tab;
      const tabs = $('[data-codex-tabs]');
      tabs.textContent = '';
      for (const [key, name] of [['story', 'Story'], ['case', 'Case file'], ['craft', 'Craft'], ['weapons', 'Weapons'], ['record', 'Service record'], ['controls', 'Controls']]) {
        const b = el(doc, 'button', { type: 'button', class: 'tab', role: 'tab', 'aria-selected': String(key === tab), text: name, 'data-analytics-cta': `meteora_codex_${key}`, 'data-analytics-action': 'open_tab' });
        b.addEventListener('click', () => api.codex(progress, key));
        tabs.append(b);
      }
      const body = $('[data-codex-body]');
      body.textContent = '';
      if (tab === 'story') {
        for (const p of [...PROLOGUE, ...CODEX]) body.append(el(doc, 'article', {}, el(doc, 'h4', { text: p.title }), el(doc, 'p', { text: p.text })));
        body.append(el(doc, 'article', {}, el(doc, 'h4', { text: 'Flight school' }), el(doc, 'p', { text: HINTS.join(' ') })));
      } else if (tab === 'case') {
        // The Harrow, as the Watch has come to know them: found evidence in
        // full, the rest as the mission that holds it.
        const found = new Set(progress.caseFile ?? []);
        const file = el(doc, 'div', { class: 'evidence case-file' });
        file.append(el(doc, 'p', { class: 'muted', text: `${found.size} of ${CASE_FILE.length} pieces of evidence. Some are only found by those who look for them.` }));
        for (const c of CASE_FILE) {
          const m = missionById(c.mission);
          const known = found.has(c.id), open = isAvailable(progress, m);
          const flown = progress.won.includes(c.mission) || (progress.done ?? []).includes(c.mission);
          file.append(el(doc, 'div', { class: `clue${known ? '' : ' locked'}${known && progress.lastPlayed === c.mission ? ' new' : ''}` },
            el(doc, 'b', { text: known ? c.title : `${missionLabel(m)} · ${open ? m.title : 'Classified'}` }),
            el(doc, 'p', { text: known ? c.text : c.requires && flown ? 'A clue was left behind here.' : m.special && !flown ? 'Found only on a special operation.' : 'Not yet known.' })));
        }
        body.append(file);
      } else if (tab === 'craft') {
        // By side, with the numbers lined up.
        const t = el(doc, 'table');
        t.innerHTML = '<tr><th>Craft</th><th>Role</th><th class="num">Speed</th><th class="num">Shield</th><th class="num">Hull</th><th class="num">Armour</th></tr>';
        for (const [faction, title] of [['watch', 'The Watch'], ['civil', 'Civilian'], ['harrow', 'The Harrow']]) {
          t.insertAdjacentHTML('beforeend', `<tr class="group"><th colspan="6">${title}</th></tr>`);
          for (const [k, c] of Object.entries(CLASSES)) {
            if (c.faction !== faction || ['wreck', 'recorder', 'boulder', 'hauler', 'target'].includes(k)) continue;
            t.insertAdjacentHTML('beforeend', `<tr><td>${c.name}</td><td class="dim">${c.type}</td><td class="num">${c.flight.fa.forwardSpeed ? `${c.flight.fa.forwardSpeed} m/s` : '—'}</td><td class="num">${c.shield.toLocaleString('en')}</td><td class="num">${c.hull.toLocaleString('en')}</td><td class="num">${Math.round((c.armor ?? 0) * 100)}%</td></tr>`);
          }
        }
        body.append(t);
      } else if (tab === 'weapons') {
        const arm = (name, spec, blurb) => el(doc, 'div', { class: 'arm' }, el(doc, 'h4', { text: name }), el(doc, 'p', { class: 'spec', text: spec }), el(doc, 'p', { text: blurb }));
        const section = (title, cards) => { body.append(el(doc, 'h3', { class: 'section', text: title }), el(doc, 'div', { class: 'arms' }, cards)); };
        section('Guns', Object.values(PRIMARIES).map(p => arm(p.name, `${p.pellets ? `${p.pellets} × ` : ''}${p.damage} damage · ${p.rate}/s · ${p.speed} m/s`, p.blurb)));
        section('Ordnance', PLAYER_SECONDARIES.map(k => SECONDARIES[k]).map(s => arm(s.name, `${(s.collapse ?? s).damage}${s.salvo ? ` × ${s.salvo}` : ''} damage · lock ${s.lockTime} s`, s.blurb)));
        section('Reactors', Object.values(REACTORS).map(r => arm(r.name, r.type, r.blurb)));
        body.firstChild.style.marginTop = '0';
      } else if (tab === 'record') {
        const r = rankOf(progress.total);
        body.append(el(doc, 'article', {}, el(doc, 'h4', { text: `${r.name} · ${progress.total.toLocaleString('en')} points` }), el(doc, 'p', { text: `${progress.won.length} of ${MISSIONS.length} missions won.` })));
        const t = el(doc, 'table');
        t.innerHTML = '<tr><th>Mission</th><th>Medal</th><th>Best</th><th>Time</th></tr>';
        for (const m of [...MISSIONS, ...SPECIAL_OPS]) {
          const b = progress.best[m.id];
          t.insertAdjacentHTML('beforeend', `<tr><td>${m.special ? 'Special op' : `${m.number}.`} ${isAvailable(progress, m) ? m.title : 'Classified'}</td><td>${b ? medal(b.medal) : '—'}</td><td>${b ? b.score.toLocaleString('en') : '—'}</td><td>${b ? fmtTime(b.time) : '—'}</td></tr>`);
        }
        body.append(t);
        body.append(el(doc, 'h3', { class: 'section', text: 'Commendations' }));
        for (const c of COMMENDATIONS) {
          const got = !!progress.commendations[c.id];
          body.append(el(doc, 'div', { class: `commendation${got ? '' : ' locked'}` }, el(doc, 'b', { text: c.name }), el(doc, 'span', { text: c.text })));
        }
        if (Object.keys(progress.survival ?? {}).length) {
          body.append(el(doc, 'h3', { class: 'section', text: 'Survival' }));
          for (const [h, s] of Object.entries(progress.survival)) body.append(el(doc, 'p', { text: `${CLASSES[h]?.name ?? h}: best ${Number(s).toLocaleString('en')}` }));
        }
      } else {
        const k = el(doc, 'div', { class: 'keys' });
        renderKeys(k, keysOf(settings));
        body.append(k);
      }
    },
    fold(title, eyebrow, fraction, text, tip) {
      $('[data-fold-eyebrow]').textContent = eyebrow;
      $('[data-fold-title]').textContent = title;
      $('[data-fold-fill]').style.width = `${Math.round(fraction * 100)}%`;
      $('[data-fold-label]').textContent = text ?? '';
      if (tip != null) $('[data-fold-tip]').textContent = tip;
    },
    renderSettings,
  };
  return api;
}

export { drawMap };
