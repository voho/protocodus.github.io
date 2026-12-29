// Run with: node fun/shared/tests/shell-check.mjs
// Exercise the actual shared shell with a deterministic clock and DOM.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { THEMES, dailySeed, hourOf } from '../themes.js';
import * as journey from '../journey.js';
import * as calendar from '../calendar.js';
const { dayOf } = calendar;

function element() {
  const listeners = new Map();
  const children = new Map();
  return {
    textContent: '', open: false, disabled: false, attributes: {}, dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    addEventListener(type, callback) { listeners.set(type, callback); },
    emit(type, event = {}) { listeners.get(type)?.(event); },
    setAttribute(name, value) { this.attributes[name] = value; },
    querySelector(selector) { if (!children.has(selector)) children.set(selector, element()); return children.get(selector); },
    replaceChildren() { this.textContent = ''; },
    showModal() { this.open = true; },
    close() { this.open = false; this.emit('close'); },
    focus() {}, append() {}, remove() {}, style: { setProperty() {} },
  };
}

const nodes = new Map();
const $ = (selector) => { if (!nodes.has(selector)) nodes.set(selector, element()); return nodes.get(selector); };
const markup = await readFile(new URL('../../puzzles/index.html', import.meta.url), 'utf8');
const selectors = new Set([...markup.matchAll(/\b(data-[\w-]+)(?:="([^"]*)")?/g)].flatMap(([, name, value]) =>
  value === undefined ? [`[${name}]`] : [`[${name}]`, `[${name}="${value}"]`]));
selectors.add('#stage');
const radios = ['easy', 'medium', 'hard'].map((value) => Object.assign(element(), { value, checked: value === 'medium' }));
const storage = new Map([['zipper-seen', '1']]);
const document = Object.assign(element(), {
  hidden: false, createElement: () => element(), body: Object.assign(element(), { dataset: { world: 'jungle' } }), documentElement: { style: { setProperty() {} } },
  querySelector: (selector) => selector === 'dialog[open]' ? ['help', 'win', 'map'].map((name) => $(`[data-dialog="${name}"]`)).find((dialog) => dialog.open) || null : selectors.has(selector) ? $(selector) : null, querySelectorAll: () => radios,
});
const window = element();
const analyticsEvents = [];
window.protocodusAnalytics = { track: (event, parameters) => analyticsEvents.push({ event, parameters }) };
const location = { hash: '#medium-alpha', href: 'https://example.test/zipper/#medium-alpha' };
let clock = 0, tick;
const context = vm.createContext({
  document, window, location, dailySeed, hourOf, THEMES, ...journey,
  createJourney: (game) => journey.createJourney(game, { getItem: (key) => storage.get(key), setItem: (key, value) => storage.set(key, value) }),
  createCalendar: ({ onPick }) => ({ open() { onPick(dailySeed()); } }), dayOf, recordDay: (game, seed) => calendar.recordDay(game, seed, { getItem: (key) => storage.get(key), setItem: (key, value) => storage.set(key, value) }),
  createMap: () => ({ open() {} }), createPictures: () => ({ open() {} }), createAlbum: () => ({ count: 0, collect: () => [], open() {} }), picture: () => '', STICKERS: [], GAMES: ['zipper', 'patcher', 'nester', 'slider'], randomSeed: () => 'newseed',
  history: { replaceState(_state, _title, hash) { location.hash = hash; } },
  localStorage: { getItem: (key) => storage.get(key), setItem: (key, value) => storage.set(key, value) },
  performance: { now: () => clock }, setInterval(callback) { tick = callback; },
  setTimeout() {}, clearTimeout() {}, innerWidth: 800, innerHeight: 600,
});
const source = (await readFile(new URL('../shell.js', import.meta.url), 'utf8')).replace(/^import .*;\n/gm, '').replace('export function createShell', 'function createShell');
vm.runInContext(source, context, { filename: 'shared/shell.js' });
const actions = { new: [], reset: 0, hints: 0, undo: 0 };
const sound = { mode: 'all', tick() {}, win() {}, next() { this.mode = this.mode === 'all' ? 'off' : 'all'; } };
const shell = context.createShell({
  storageKey: 'zipper', sound,
  onNew: (...args) => actions.new.push(args), isOwn: (code) => code.startsWith('6'), onReset: () => actions.reset++,
  onHint: () => actions.hints++, onUndo: () => actions.undo++,
});

assert.equal(shell.difficulty, 'medium');
assert.equal(shell.seed, 'alpha');
assert.equal(actions.new.length, 1, 'Initial shared link loads once');
assert.equal(analyticsEvents.length, 0, 'Loading a puzzle is not a play start');
clock = 3000; tick();
assert.equal($('[data-timer]').textContent, '0:00', 'Looking at a board does not start the timer');
shell.begin();
shell.begin();
assert.equal(analyticsEvents.length, 1, 'Repeated play inputs emit one start per attempt');
assert.equal(analyticsEvents[0].event, 'game_start');
assert.equal(analyticsEvents[0].parameters.game_name, 'zipper');
assert.equal(analyticsEvents[0].parameters.difficulty, 'medium');
assert.equal(analyticsEvents[0].parameters.game_mode, 'puzzle');
assert.equal('seed' in analyticsEvents[0].parameters, false, 'Puzzle seeds are not sent');
clock += 2200; tick();
assert.equal($('[data-timer]').textContent, '0:02');
$('[data-action="help"]').emit('click');
clock += 15000; tick();
$('[data-dialog="help"]').close();
clock += 800; tick();
assert.equal($('[data-timer]').textContent, '0:03', 'Reading the rules does not add play time');
document.hidden = true; document.emit('visibilitychange');
clock += 60000;
document.hidden = false; document.emit('visibilitychange');
clock += 1000;
assert.equal(shell.finish(), 4000, 'Background tabs do not add play time');
document.hidden = true; document.emit('visibilitychange');
clock += 2000;
document.hidden = false; document.emit('visibilitychange');
clock += 1000;
assert.equal(shell.finish(), 4000, 'Finishing prevents the clock from resuming');
assert.equal(analyticsEvents.length, 2, 'Repeated finish calls emit one end per attempt');
assert.equal(analyticsEvents[1].event, 'game_end');
assert.equal(analyticsEvents[1].parameters.result, 'win');
assert.equal(analyticsEvents[1].parameters.duration_seconds, 4, 'Analytics uses active play time');
assert.equal($('[data-action="hint"]').disabled, true, 'Solved boards disable hints');
shell.restart();
assert.equal($('[data-timer]').textContent, '0:00');
assert.equal($('[data-action="hint"]').disabled, false, 'Reset permits hints again');

shell.setProgress(8, 25, 'Next: 3');
assert.equal($('[data-progress]').value, 8);
assert.equal($('[data-progress]').max, 25);
assert.match($('[data-progress]').attributes['aria-valuetext'], /8 of 25.*Next: 3/);
shell.setUndoAvailable(true);
assert.equal($('[data-action="undo"]').disabled, false);
$('[data-action="daily"]').emit('click');
assert.equal(shell.seed, dailySeed(), 'Daily button opens today’s deterministic board');
assert.equal($('[data-action="daily"]').attributes['aria-pressed'], 'true');
shell.begin();
assert.equal(analyticsEvents.at(-1).parameters.game_mode, 'daily');
assert.equal(analyticsEvents.filter(({ event }) => event === 'game_start').length, 2, 'A new board starts a new attempt');
shell.fresh('hard');
assert.equal(location.hash, '#hard-newseed', 'New puzzles retain a shareable difficulty and seed');
assert.equal($('[data-action="daily"]').attributes['aria-pressed'], 'false');

const key = (value, target = { tagName: 'CANVAS' }, extra = {}) => document.emit('keydown', { key: value, target, preventDefault() {}, ...extra });
key('h'); assert.equal(actions.hints, 1, 'Hint shortcut works from the board');
key('h', { tagName: 'INPUT' });
key('h', { tagName: 'DIV', isContentEditable: true });
key('h', { tagName: 'CANVAS' }, { ctrlKey: true });
assert.equal(actions.hints, 1, 'Editing fields and modified shortcuts keep their normal behavior');
key('?');
key('h');
assert.equal(actions.hints, 1, 'Open modal dialogs suppress game shortcuts');
$('[data-dialog="help"]').close();

// The adventure: a link opens a board of a world, a solve earns its stars.
location.hash = '#jungle-1'; window.emit('hashchange');
assert.deepEqual({ ...actions.new.at(-1)[2].level }, { world: 'jungle', index: 0 });
assert.equal($('[data-seed]').textContent, 'Jungle 1');
assert.ok(radios.every((radio) => !radio.checked), 'no free-play size is marked on an adventure board');
shell.begin(); clock += 5000;
assert.equal(analyticsEvents.at(-1).parameters.game_mode, 'adventure');
assert.equal(analyticsEvents.at(-1).parameters.level, 'jungle-1');
shell.showWin({ ms: shell.finish(), assisted: false });
assert.equal(storage.get('zipper-journey'), JSON.stringify({ jungle: [3, 0, 0, 0, 0, 0, 0, 0, 0, 0] }));
$('[data-dialog="win"]').querySelector('[data-action="next"]').emit('click');
assert.equal(location.hash, '#jungle-2', 'Next goes on to the next board of the adventure');

// An unfinished board comes back with its moves, clock and hints.
shell.begin(); clock += 7000;
shell.countHint();
shell.keep([1, 2, 3]);
shell.fresh('easy');
assert.equal(actions.new.at(-1)[2].kept, null, 'another board starts empty');
location.hash = '#jungle-2'; window.emit('hashchange');
assert.deepEqual([...actions.new.at(-1)[2].kept], [1, 2, 3]);
assert.equal(actions.new.at(-1)[2].assisted, true, 'a hint taken before still counts');
assert.equal($('[data-timer]').textContent, '0:07');
assert.equal(storage.get('zipper-last'), '#jungle-2', 'the next visit opens the same board');
// Daily boards solved on days in a row are counted.
const yesterday = new Date();
yesterday.setDate(yesterday.getDate() - 1);
storage.set('zipper-daily', JSON.stringify({ day: dailySeed(yesterday), run: 3 }));
$('[data-action="daily"]').emit('click');
for (let i = 0; i < 2; i++) {
  shell.begin();
  shell.showWin({ ms: shell.finish(), assisted: false });
  assert.match($('[data-dialog="win"]').querySelector('[data-win-note]').textContent, /4 days in a row! 1 of 4 today/, 'solving it again does not count twice');
}
assert.equal($('[data-dialog="win"]').querySelector('[data-action="next"] span').textContent, 'Patcher', 'the daily board of the next puzzle follows');
$('[data-dialog="win"]').close();
// The calendar: a day gone by can still be solved, and is no part of the run.
location.hash = '#easy-day20260102'; window.emit('hashchange');
assert.equal($('[data-seed]').textContent, 'Jan 2');
shell.showWin({ ms: 9000, assisted: false });
assert.deepEqual(JSON.parse(storage.get('zipper-days')), [dailySeed(yesterday), dailySeed(), 'day20260102']);
assert.equal(JSON.parse(storage.get('zipper-daily')).run, 4);
$('[data-dialog="win"]').close();
// A rush: the clock runs down over many boards and only waits for the first move.
const beforeRush = location.hash;
const beforeRushEvents = analyticsEvents.length;
$('[data-action="rush"]').emit('click');
assert.equal($('[data-timer]').textContent, '3:00');
clock += 5000; tick();
assert.equal($('[data-timer]').textContent, '3:00', 'reading the first board is free');
for (let i = 0; i < 4; i++) {
  shell.begin(); clock += 20000; tick();
  shell.showWin({ ms: shell.finish(), assisted: false });
}
assert.equal($('[data-timer]').textContent, '1:40');
assert.equal(actions.new.at(-1)[0], 'medium', 'boards grow after the first three');
shell.countHint(); tick();
assert.equal($('[data-timer]').textContent, '1:25', 'a hint costs time');
clock += 60000; shell.restart(); tick();
assert.equal($('[data-timer]').textContent, '0:25', 'starting a board again gives no time back');
clock += 26000; tick();
assert.equal($('[data-dialog="win"]').open, true);
assert.equal($('[data-dialog="win"]').querySelector('[data-win-time]').textContent, '4');
assert.equal(storage.get('zipper-rush-best'), '4');
assert.equal(analyticsEvents.at(-1).parameters.score, 4);
assert.deepEqual(analyticsEvents.slice(beforeRushEvents).map(({ event, parameters }) => [event, parameters.game_mode]),
  [['game_start', 'rush'], ['game_end', 'rush']], 'playing multiple boards in one rush is one attempt');
assert.equal(location.hash, beforeRush, 'a rush leaves the address alone');
$('[data-dialog="win"]').close();
$('[data-dialog="win"]').emit('close');
assert.equal($('[data-timer]').textContent, '0:00', 'an ordinary board counts up again');
assert.equal(`#${actions.new.at(-1)[0]}-${actions.new.at(-1)[1]}`, beforeRush, 'the board from before the rush returns');
// A player's own board: built, played and sent as a link.
$('[data-action="build"]').emit('click');
assert.equal(shell.building, true);
shell.keepOwn('69d');
assert.equal(location.hash, '#own-69d');
shell.setReady(false);
const opened = actions.new.length;
$('[data-action="new"]').emit('click');
assert.equal(actions.new.length, opened, 'a board without a way out cannot be played');
shell.setReady(true);
$('[data-action="new"]').emit('click');
assert.deepEqual({ ...actions.new.at(-1)[2].own }, { code: '69d', building: false });
shell.begin();
assert.equal(analyticsEvents.at(-1).parameters.game_mode, 'own');
shell.showWin({ ms: shell.finish(), assisted: false });
assert.match($('[data-dialog="win"]').querySelector('[data-win-note]').textContent, /friend/);
assert.equal(storage.get('zipper-built'), '1');
$('[data-dialog="win"]').close();
location.hash = '#own-zz'; window.emit('hashchange');
assert.equal(actions.new.at(-1)[2].own.code, '69d', 'a bad code opens nothing');
location.hash = '#jungle-1'; window.emit('hashchange');
assert.equal(actions.new.at(-1)[2].own, null);
// A friend's challenge: the board opens with a time to beat, and a solve can be sent on as one.
location.hash = '#jungle-1~42'; window.emit('hashchange');
assert.equal(actions.new.at(-1)[2].level.index, 0);
assert.equal($('[data-seed]').textContent, 'Beat 0:42');
const winNote = $('[data-dialog="win"]').querySelector('[data-win-note]');
shell.showWin({ ms: 42500, assisted: false });
assert.match(winNote.textContent, /0:42 still stands/, 'the same time does not win');
shell.showWin({ ms: 41900, assisted: true });
assert.match(winNote.textContent, /still stands/, 'nor does a solve with hints');
shell.showWin({ ms: 41900, assisted: false });
assert.match(winNote.textContent, /You beat/);
location.hash = '#jungle-2'; window.emit('hashchange');
shell.showWin({ ms: 9000, assisted: false });
assert.doesNotMatch(winNote.textContent, /friend/, 'the next board is nobody’s challenge');
location.hash = '#nowhere-2~42'; window.emit('hashchange');
assert.equal(actions.new.at(-1)[2].level.index, 1, 'a bad challenge opens nothing');
delete window.protocodusAnalytics;
assert.doesNotThrow(() => { shell.begin(); shell.finish(); }, 'Games remain playable when analytics is unavailable');
console.log('Shell checks passed: active play time, help/background pauses, finish/reset, daily links, adventure boards and stars, unfinished boards, accessible progress, keyboard focus and deduplicated optional analytics.');
