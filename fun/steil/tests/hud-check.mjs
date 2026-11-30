// Run with: node tests/hud-check.mjs   (from fun/steil)
// The formatting the clock, the splits and the result are written with, and
// the read-out's behaviour over time: what is shown when, for how long, and
// that nothing is rewritten while it has not changed. No browser: a few
// stand-in nodes play the DOM.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { HUD } from '../js/config.js';

let checks = 0;
const equal = (actual, expected, message) => { assert.equal(actual, expected, message); checks += 1; };
const ok = (value, message) => { assert.ok(value, message); checks += 1; };

/* ==========================================================================
   Stand-in DOM
   ========================================================================== */

let writes = 0;
function node(attributes = {}) {
  let content = '';
  return {
    dataset: { ...attributes },
    hidden: false,
    style: { setProperty(name, value) { this[name] = value; } },
    children: [],
    get textContent() { return content; },
    set textContent(value) {
      content = String(value);
      writes += 1;
    },
    replaceChildren(...children) { this.children = children; },
    append(...children) { this.children.push(...children); },
    addEventListener() {},
    querySelectorAll: () => [],
    getClientRects: () => [],
    contains: () => false,
    focus() {},
  };
}

// Just enough of a parser for the one template hud.js injects: every element
// with a data-hud attribute becomes a node, hidden if the tag says so.
function makeRoot() {
  const fields = [];
  const named = { '[data-readout]': node(), '[data-callout]': node() };
  return {
    fields,
    named,
    style: { setProperty(name, value) { this[name] = value; } },
    insertAdjacentHTML(position, html) {
      for (const [tag, name] of html.matchAll(/<[^>]*\bdata-hud="([\w-]+)"[^>]*>/g)) {
        const made = node({ hud: name });
        made.hidden = /\shidden\b/.test(tag);
        fields.push(made);
      }
    },
    querySelectorAll: () => fields,
    querySelector: (selector) => named[selector] ?? null,
  };
}

function makeCurtain() {
  const parts = {};
  const curtain = node();
  curtain.querySelector = (selector) => {
    const name = /^\[data-([\w-]+)\]$/.exec(selector)?.[1];
    if (!name) return null;
    parts[name] ??= node();
    return parts[name];
  };
  curtain.parts = parts;
  return curtain;
}

const curtain = makeCurtain();
globalThis.document = {
  body: { dataset: { inputDevice: 'keyboard' } },
  activeElement: null,
  querySelector: (selector) => (selector === '.curtain' ? curtain : null),
  createElement: () => node(),
};

const { createHud, formatTime, formatDelta, deltaTone, nextTarget, finishNote, splitSpeech } = await import('../js/hud.js');

/* ==========================================================================
   Formatting
   ========================================================================== */

for (const [seconds, shown] of [
  [0, '0:00.00'], [0.004, '0:00.00'], [0.01, '0:00.01'], [9.999, '0:09.99'], [59.999, '0:59.99'],
  [60, '1:00.00'], [61.5, '1:01.50'], [125.37, '2:05.37'], [599.99, '9:59.99'], [3725.5, '62:05.50'],
  // 0.29 is 0.28999… in binary; the clock must still read 29 hundredths.
  [0.29, '0:00.29'], [1.15, '0:01.15'], [-3, '0:00.00'],
]) equal(formatTime(seconds), shown, `formatTime(${seconds})`);
// Truncated, never rounded up: every hundredth from 0 to 2 minutes reads back as itself.
for (let cs = 0; cs < 12000; cs += 7) {
  const shown = formatTime(cs / 100);
  const [minutes, rest] = shown.split(':');
  assert.equal(Math.round((Number(minutes) * 60 + Number(rest)) * 100), cs, `formatTime(${cs / 100}) = ${shown}`);
}
checks += 1;
ok(/^\d:\d\d\.\d\d$/.test(formatTime(83.2)), 'the clock is m:ss.cc');

for (const [delta, shown, tone] of [
  [-0.42, '−0.42', 'ahead'], [1.08, '+1.08', 'behind'], [0, '±0.00', 'level'], [0.004, '±0.00', 'level'],
  [-0.004, '±0.00', 'level'], [0.005, '+0.01', 'behind'], [-12.3, '−12.30', 'ahead'], [59.99, '+59.99', 'behind'],
  [61.5, '+1:01.50', 'behind'], [-75, '−1:15.00', 'ahead'],
]) {
  equal(formatDelta(delta), shown, `formatDelta(${delta})`);
  equal(deltaTone(delta), tone, `deltaTone(${delta})`);
}
ok(formatDelta(-1).length === formatDelta(1).length, 'ahead and behind are the same width');

const medals = { pilot: 52, gold: 50, silver: 56, bronze: 65 };
equal(nextTarget(0, medals).medal, 'gold', 'gold first');
equal(nextTarget(50, medals).medal, 'gold', 'gold until its time has gone');
equal(nextTarget(50.01, medals).medal, 'silver', 'then silver');
equal(nextTarget(60, medals).time, 65, 'then bronze');
equal(nextTarget(65.01, medals), null, 'then nothing');
equal(nextTarget(10, null), null, 'no medals, no target');

equal(finishNote({ time: 52.18, medal: 'silver', improved: true, previous: 53.42 }, medals),
  'A new personal best, −1.24 on the old one. Gold was 2.18\u00a0s away.', 'a best, a medal short');
equal(finishNote({ time: 49.5, medal: 'gold', improved: true, previous: null }, medals),
  'First time down: that is the time to beat.', 'a first run, and nothing above gold');
equal(finishNote({ time: 70, medal: null, improved: false, previous: 60 }, medals),
  '+10.00 on your best. Bronze was 5.00\u00a0s away.', 'slower, no medal');
equal(finishNote({ time: 60, medal: 'bronze', improved: false, previous: 55 }, null),
  '+5.00 on your best.', 'no medal times, no medal line');

equal(splitSpeech(3, -0.42), 'Split 3, 0.42 seconds ahead', 'spoken ahead');
equal(splitSpeech(3, 1.5), 'Split 3, 1.50 seconds behind', 'spoken behind');
equal(splitSpeech(3, 0), 'Split 3, level with your best', 'spoken level');
equal(splitSpeech(1, null), 'Split 1', 'spoken with no best');

// One rounding for the chip, its colour and its speech: they never disagree.
equal(formatDelta(-0.005), '−0.01', 'half a hundredth ahead shows');
equal(deltaTone(-0.005), 'ahead', 'and is coloured as shown');
equal(splitSpeech(3, -0.015), 'Split 3, 0.02 seconds ahead', 'speech says what the chip says');
equal(splitSpeech(3, 59.995), 'Split 3, 60.00 seconds behind', 'over a minute too');
{
  let seed = 99;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 20000; i++) {
    const delta = Math.round((random() * 120 - 60) * 1000) / 1000;
    const chip = formatDelta(delta);
    const tone = deltaTone(delta);
    assert.equal(tone, chip === '±0.00' ? 'level' : chip[0] === '−' ? 'ahead' : 'behind', `tone of ${delta}`);
    if (tone !== 'level' && !chip.includes(':')) {
      assert.equal(splitSpeech(1, delta), `Split 1, ${chip.slice(1)} seconds ${tone}`, `speech of ${delta}`);
    }
    // The finish note's gap is the difference of the two times as displayed.
    const best = 150 + Math.round(random() * 90000) / 1000;
    const time = 150 + Math.round(random() * 90000) / 1000;
    const shown = (seconds) => {
      const [minutes, rest] = formatTime(seconds).split(':');
      return Math.round((Number(minutes) * 60 + Number(rest)) * 100);
    };
    const note = finishNote({ time, medal: null, improved: false, previous: best }, null);
    assert.equal(note, `${formatDelta((shown(time) - shown(best)) / 100)} on your best.`, `note for ${time} after ${best}`);
  }
  checks += 1;
}
equal(finishNote({ time: 190.004, medal: 'silver', improved: false, previous: 196.42 }, { gold: 190, silver: 205, bronze: 225 }),
  '−6.42 on your best. Gold was 0.01\u00a0s away.', 'a medal missed by 4 ms was missed, not "0.00 s away"');
equal(finishNote({ time: 196.421, medal: 'silver', improved: true, previous: 196.428 }, null),
  'A new personal best.', 'a best by less than the clock shows has no ±0.00');
equal(finishNote({ time: 188.371, medal: 'gold', improved: true, previous: 196.429 }, null),
  'A new personal best, −8.05 on the old one.', '3:16.42 to 3:08.37 is 8.05');

/* ==========================================================================
   Behaviour
   ========================================================================== */

const root = makeRoot();
const hud = createHud(root);
const field = Object.fromEntries(root.fields.map((made) => [made.dataset.hud, made]));
const callout = root.named['[data-callout]'];
const view = {
  mode: 'attract', time: 0, speed: 0, section: 'Start Meadow', split: null, best: null, medal: null,
  assist: 'assisted', preload: 0, wrongWay: false, progress: 0, muted: false,
};
const frames = (seconds, changes = {}) => {
  Object.assign(view, changes);
  for (let left = seconds; left > 1e-9; left -= 1 / 60) hud.update(view, 1 / 60, false);
};

hud.setCourse({ ticks: [0.25, 0.5], medals });
equal(field.ticks.children.length, 2, 'a tick per checkpoint');
equal(field.ticks.children[1].style.left, '50.00%', 'placed along the course');

// Behind the curtain nothing is shown.
frames(0.1);
ok(field.ride.hidden, 'hidden in attract');

// A run begins: the section is named, the hints are up, the clock is at zero.
frames(1 / 60, { mode: 'playing' });
ok(!field.ride.hidden, 'shown while riding');
equal(field.time.textContent, '0:00.00', 'clock at zero');
equal(field.section.textContent, 'Start Meadow', 'section label');
ok(!field.event.hidden && field['event-name'].textContent === 'Start Meadow', 'the section is announced');
equal(field.event.dataset.tone, 'section', 'as a section');
equal(field.hint.dataset.gone, 'false', 'hints at the start');
equal(field.assist.textContent, 'Assisted', 'assist level');
equal(field.target.textContent, 'Gold 0:50.00', 'the first target is gold');
ok(field.best.hidden, 'no best yet');
ok(field.split.hidden && field.charge.hidden && field['audio-unlock'].hidden, 'nothing else');

// Nothing changing, nothing written.
writes = 0;
frames(0.5);
equal(writes, 0, 'a steady read-out writes no text');

// Moving: the clock runs with the frame, the hints go, the section banner times out.
frames(1, { speed: 2 });
equal(field.hint.dataset.gone, 'false', 'slow riding keeps the hints');
for (let i = 1; i <= 180; i++) frames(1 / 60, { time: i / 60, speed: 8, progress: i / 1800 });
equal(field.time.textContent, '0:03.00', 'the clock follows the view');
equal(field.speed.textContent, '29', 'km/h');
equal(field.hint.dataset.gone, 'true', 'the hints go once the player rides');
ok(field.event.hidden, `the section banner lasts ${HUD.sectionHold} s`);
equal(field.progress.style.transform, 'scaleX(0.1)', 'the course line fills by transform');

// A checkpoint with no best: the split is named, not compared.
frames(1 / 60, { split: { index: 1, delta: null }, section: 'Larch Wood' });
ok(!field.split.hidden && field.split.textContent === 'Split 1' && field.split.dataset.tone === 'level', 'a first split');
equal(field['event-name'].textContent, 'Larch Wood', 'the next section is announced');
frames(HUD.splitHold + 0.1);
ok(field.split.hidden, `a split lasts ${HUD.splitHold} s`);

// Ahead and behind.
frames(1 / 60, { split: { index: 2, delta: -0.42 }, best: 53.42 });
ok(field.split.textContent === '−0.42' && field.split.dataset.tone === 'ahead', 'ahead in green');
equal(callout.textContent, 'Split 2, 0.42 seconds ahead', 'and spoken');
frames(0.2);
equal(field.best.textContent, 'Best 0:53.42', 'the best is shown once there is one');
frames(1 / 60, { split: { index: 3, delta: 1.08 } });
ok(field.split.textContent === '+1.08' && field.split.dataset.tone === 'behind', 'behind in red');

// The target steps down as the clock passes each medal.
frames(0.2, { time: 51 });
equal(field.target.textContent, 'Silver 0:56.00', 'silver after gold has gone');
frames(0.2, { time: 66 });
ok(field.target.hidden, 'no target after bronze');

// Crouching shows the meter, by transform.
frames(1 / 60, { preload: 0.5 });
ok(!field.charge.hidden && field['charge-fill'].style.transform === 'scaleX(0.5)', 'the crouch meter');
frames(1 / 60, { preload: 0 });
ok(field.charge.hidden, 'and hides it again');

// Wrong way stays for as long as it is true; a banner waits behind it.
frames(3, { wrongWay: true });
ok(!field.event.hidden && field['event-name'].textContent === 'Wrong way' && field.event.dataset.tone === 'warn', 'wrong way');
hud.banner('Back on the trail');
frames(0.1);
equal(field['event-name'].textContent, 'Wrong way', 'a state outranks a moment');
frames(0.1, { wrongWay: false });
equal(field['event-name'].textContent, 'Back on the trail', 'then the banner');
equal(callout.textContent, 'Back on the trail', 'banners are announced');
frames(HUD.bannerHold);
ok(field.event.hidden, `a banner lasts ${HUD.bannerHold} s`);

// A crash: the banner, with the way to skip it only once main says a press
// would really end it, until the mode changes back.
frames(5, { mode: 'crash' });
ok(!field.event.hidden && field['event-name'].textContent === 'Crash' && field['event-sub'].hidden, 'crash, and no skip promised');
frames(1 / 60, { canSkip: true });
ok(!field['event-sub'].hidden, 'crash, with the skip hint');
equal(field.event.dataset.tone, 'bad', 'in the crash tone');
frames(1 / 60, { mode: 'playing', canSkip: false });
ok(field.event.hidden && field.hint.dataset.gone === 'true', 'gone on the respawn, and the hints do not return');

// Sound: a toggle is confirmed on screen; the unlock hint follows the audio.
frames(1 / 60, { muted: true });
equal(field['event-name'].textContent, 'Sound off', 'mute is confirmed');
ok(field['event-sub'].hidden, 'without a skip hint');
hud.update(view, 1 / 60, true);
ok(!field['audio-unlock'].hidden, 'the sound hint when a gesture is needed');
hud.update(view, 1 / 60, false);
ok(field['audio-unlock'].hidden, 'and not otherwise');

// The menus have no sound button, so a mute there is said in words.
const soundOff = curtain.parts['sound-off'];
ok(soundOff.hidden === false, 'muted: the menu notice is up');
frames(1 / 60, { muted: false });
ok(soundOff.hidden === true, 'and down again with the sound');
frames(1 / 60, { mode: 'attract', muted: true });
ok(soundOff.hidden === false, 'a mute pressed on the title screen shows there');
frames(1 / 60, { mode: 'playing', muted: false });

// Pause: the overlay goes, the curtain says where the run stands, timers hold.
hud.banner('Held');
frames(10, { mode: 'paused', time: 70.25 });
ok(field.ride.hidden, 'hidden while paused');
equal(curtain.parts['pause-time'].textContent, '1:10.25', 'pause shows the clock');
equal(curtain.parts['pause-best'].textContent, '0:53.42', 'and the best');
equal(curtain.parts['pause-note'].textContent, 'Paused in Larch Wood. The clock is stopped.', 'and where');
ok(!hud.menu('activate'), 'with nothing to focus, the menu declines');
frames(1 / 60, { mode: 'playing' });
equal(field['event-name'].textContent, 'Held', 'a banner does not run out during a pause');
ok(!hud.menu('next'), 'no menu while riding');

// The finish: main hands over the result; the comparison is with the best before it.
hud.finish({
  time: 52.18, medal: 'silver', best: 52.18, improved: true,
  splits: [{ name: 'Start Meadow', time: 19.84, delta: -0.26 }, { name: 'Larch Wood', time: 52.18, delta: null }],
});
frames(0.5, { mode: 'finished', time: 52.18, best: 52.18, medal: 'silver' });
ok(field.ride.hidden, 'hidden on the result screen');
equal(curtain.parts['finish-time'].textContent, '0:52.18', 'finish time');
equal(curtain.parts['finish-medal'].textContent, 'Silver', 'medal');
equal(curtain.parts['finish-medal'].dataset.medal, 'silver', 'medal colour');
equal(curtain.parts['finish-best'].textContent, '0:52.18', 'best');
equal(curtain.parts['finish-flag'].hidden, false, 'the new-best flag');
equal(curtain.parts['finish-note'].textContent,
  'A new personal best, −1.24 on the old one. Gold was 2.18\u00a0s away.', 'the note compares with the old best');
const rows = curtain.parts['finish-splits'].children;
equal(rows.length, 2, 'a row per split');
equal(rows[0].children.map((cell) => cell.textContent).join('|'), 'Start Meadow|0:19.84|−0.26', 'name, time, gap');
equal(rows[0].children[2].dataset.tone, 'ahead', 'gap tone');
equal(rows[1].children[2].textContent, '', 'no gap without an earlier split');

// Ride again: a new run starts clean.
frames(1 / 60, { mode: 'playing', time: 0, speed: 0, split: null, section: 'Start Meadow', progress: 0 });
ok(field.split.hidden && field.hint.dataset.gone === 'false', 'a new run brings the hints back');
equal(field['event-name'].textContent, 'Start Meadow', 'and announces the first section again');
// Restarting from the gate mid-run is a clock that went backwards.
frames(2, { time: 20, speed: 9 });
frames(1 / 60, { time: 0, speed: 0 });
equal(field.hint.dataset.gone, 'false', 'a restart from the gate is a new run too');

// Not improved: no flag, and the result is compared with the standing best.
frames(1 / 60, { time: 60, best: 52.18 });
hud.finish({ time: 60, medal: 'bronze', best: 52.18, improved: false, splits: [] });
equal(curtain.parts['finish-flag'].hidden, true, 'no flag without a best');
equal(curtain.parts['finish-note'].textContent, '+7.82 on your best. Silver was 4.00\u00a0s away.', 'slower than the best');

// Devices and insets.
hud.setInputDevice('gamepad');
equal(document.body.dataset.inputDevice, 'gamepad', 'the device switches the hints');
hud.setInputDevice('joystick');
equal(document.body.dataset.inputDevice, 'gamepad', 'an unknown device is ignored');
hud.setSize(390, 844, { top: 47, right: 0, bottom: 34, left: 0 });
equal(root.style['--hud-inset-top'], '47px', 'safe-area insets reach the stylesheet');

// The page: the way on from the result comes before the list of splits, so
// a short screen never scrolls it out of sight; the sound notice exists.
const page = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
ok(page.indexOf('class="drop-in"') < page.indexOf('data-finish-splits')
  && page.indexOf('class="go-hint"') < page.indexOf('data-finish-splits'), 'the result screen leads with "Ride again"');
ok(/data-sound-off\b/.test(page), 'the curtain has a sound notice');

console.log(`hud-check: ${checks} checks passed`);
