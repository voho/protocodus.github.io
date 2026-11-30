// Run with: node tests/input-check.mjs   (from fun/steil)
// The control signs the bike depends on, the hop latch across physics steps,
// pause and focus loss, and the gamepad mapping. No browser: EventTarget
// stand-ins play the window, the pad buttons and the Gamepad API.
import assert from 'node:assert/strict';
import { createInput } from '../js/input.js';

const timers = new Map();
let timerId = 0;
const browser = new EventTarget();
browser.setTimeout = (fn) => { timers.set(++timerId, fn); return timerId; };
browser.clearTimeout = (id) => timers.delete(id);
globalThis.window = browser;
let pads = [];
Object.defineProperty(globalThis, 'navigator', {
  configurable: true, value: { getGamepads: () => pads },
});
function send(target, type, values = {}) {
  if (type === 'pointercancel' || type === 'lostpointercapture') target.pointers?.delete(values.pointerId);
  const event = new Event(type, { cancelable: true });
  Object.assign(event, values);
  target.dispatchEvent(event);
  return event;
}
let underThumb;
class Button extends EventTarget {
  constructor(key) {
    super();
    this.dataset = { key };
    this.pointers = new Set();
    this.classes = new Set();
    this.classList = {
      toggle: (name, on) => (on ? this.classes.add(name) : this.classes.delete(name)),
      remove: (name) => this.classes.delete(name),
    };
    this.ownerDocument = { elementFromPoint: () => underThumb };
  }
  setPointerCapture(id) { this.pointers.add(id); }
  hasPointerCapture(id) { return this.pointers.has(id); }
  releasePointerCapture(id) {
    this.pointers.delete(id);
    send(this, 'lostpointercapture', { pointerId: id });
  }
}
const makePad = (id) => ({
  id, axes: [0, 0, 0, 0], buttons: Array.from({ length: 16 }, () => ({ pressed: false, value: 0 })),
});

const target = new EventTarget();
const devices = [], actions = [], menus = [];
let cancelled = 0;
const input = createInput(target, {
  device: (device) => devices.push(device),
  key: (event) => actions.push(event.code),
  menu: (action) => menus.push(action),
  cancelHop: () => cancelled++,
});
const state = input.state;
const key = (code, extra) => send(target, 'keydown', { code, ...extra });
const release = (code) => send(target, 'keyup', { code });
const frame = (dt = 1 / 60, menu = false) => input.update(dt, menu);
const settle = () => { for (let i = 0; i < 120; i++) frame(); };
let checks = 0;
const check = (fn) => { fn(); checks++; };

/* ---- The state is exactly the bike's control, plus three flags ---- */
check(() => {
  assert.deepEqual(Object.keys(state).sort(),
    ['anyPressed', 'brake', 'device', 'hop', 'pedal', 'shift', 'steer', 'touch']);
  assert.deepEqual({ ...state }, {
    steer: 0, pedal: 0, brake: 0, hop: false, shift: 0,
    anyPressed: false, touch: false, device: 'keyboard',
  });
});

/* ---- Keyboard signs: everything signed is positive-left / forward ---- */
check(() => {
  key('KeyA'); frame();
  assert.ok(state.steer > 0 && state.steer < 1, 'A steers left (+) and ramps instead of switching');
  settle();
  assert.ok(state.steer > 0.99, 'a held key reaches full lock');
  release('KeyA'); key('ArrowRight'); frame();
  const reversing = state.steer;
  settle();
  assert.ok(state.steer < -0.99, 'right arrow steers right (-)');
  assert.ok(reversing < 0.99 && reversing > -1, 'a reversal passes through the ramp');
  key('ArrowLeft'); settle();
  assert.equal(state.steer, 0, 'left and right together cancel');
  release('ArrowLeft'); release('ArrowRight'); settle();
  assert.equal(state.steer, 0);

  key('KeyE'); frame();
  assert.equal(state.shift, 1, 'E shifts the weight forward (+1)');
  key('KeyQ'); frame();
  assert.equal(state.shift, 0, 'Q and E together cancel');
  release('KeyE'); frame();
  assert.equal(state.shift, -1, 'Q shifts the weight back (-1)');
  release('KeyQ'); frame();
  assert.equal(state.shift, 0);

  key('KeyW'); key('ArrowDown'); frame();
  assert.equal(state.pedal, 1);
  assert.equal(state.brake, 1);
  release('KeyW'); release('ArrowDown'); frame();
  assert.equal(state.pedal, 0);
  assert.equal(state.brake, 0);

  const scroll = key('Space');
  assert.equal(scroll.defaultPrevented, true, 'bound keys do not scroll the page');
  assert.equal(key('KeyA', { ctrlKey: true }).defaultPrevented, false, 'browser chords are left alone');
  frame();
  assert.equal(state.steer, 0, 'a chord never steers');
  release('Space'); frame(); input.stepped(); input.stepped(); frame();
  state.anyPressed = false;
});

/* ---- The hop latch: a tap survives frames that run no physics step ---- */
check(() => {
  key('Space'); release('Space');   // a whole tap between two frames
  frame();
  assert.equal(state.hop, true, 'the tap is shown as a press');
  frame(); frame();
  assert.equal(state.hop, true, 'frames without a step cannot consume it');
  input.stepped();
  assert.equal(state.hop, false, 'one step saw the press; the next sees the release');
  frame();
  assert.equal(state.hop, false, 'the release half also waits for its step');
  input.stepped(); frame();
  assert.equal(state.hop, false);
  assert.equal(cancelled, 0, 'a normal tap is not a cancellation');

  // Several steps in one frame retire both halves on the physics clock.
  key('Space'); release('Space'); frame();
  const seen = [];
  for (let i = 0; i < 4; i++) { seen.push(state.hop); input.stepped(); }
  assert.deepEqual(seen, [true, false, false, false], 'a tap is exactly one held step');

  // A hold is a hold: no pulse, and the release reaches the bike directly.
  key('Space'); frame(); input.stepped();
  for (let i = 0; i < 5; i++) { frame(); input.stepped(); assert.equal(state.hop, true); }
  release('Space'); frame();
  assert.equal(state.hop, false, 'a consumed press is not replayed as a second tap');
  input.stepped(); frame();
  assert.equal(state.hop, false);
  state.anyPressed = false;
});

/* ---- Pause (calm) keeps held keys; focus loss (clear) drops them ---- */
check(() => {
  key('KeyW'); key('KeyA'); key('Space'); settle(); input.stepped();
  input.calm();
  assert.equal(state.steer, 0, 'pause drops the steering ramp');
  assert.equal(state.hop, false);
  assert.equal(state.anyPressed, false);
  frame();
  assert.equal(state.pedal, 1, 'a key still held through the pause still works after it');
  assert.ok(state.steer > 0, 'and steering ramps in again from zero');
  assert.equal(state.hop, true, 'a hop key held through the pause is still a hold');
  const before = cancelled;
  release('Space'); frame();
  assert.equal(state.hop, false, 'releasing it is a release, not a replayed tap');
  assert.equal(cancelled, before);

  key('Space'); release('Space');
  input.calm(); frame();
  assert.equal(state.hop, false, 'pause retires a tap no step had seen');

  key('Space'); frame(); input.stepped();
  const beforeBlur = cancelled;
  send(browser, 'blur'); frame();
  assert.equal(cancelled, beforeBlur + 1, 'focus loss cancels the preload exactly once');
  assert.deepEqual([state.steer, state.pedal, state.brake, state.hop, state.shift], [0, 0, 0, false, 0],
    'focus loss releases every key, because their keyups go elsewhere');
  release('KeyW'); release('KeyA'); release('Space'); frame();
  assert.equal(state.hop, false);

  key('KeyD'); settle();
  send(browser, 'orientationchange');
  assert.equal(state.steer, 0, 'rotation calms the ramp');
  release('KeyD'); settle();
  state.anyPressed = false;
});

/* ---- Menu keys reach the hook once; repeats are dropped ---- */
check(() => {
  actions.length = 0;
  key('Escape'); key('Escape', { repeat: true }); release('Escape');
  key('KeyM'); release('KeyM');
  key('KeyR'); release('KeyR');
  assert.deepEqual(actions, ['Escape', 'KeyM', 'KeyR']);
  assert.equal(state.anyPressed, false, 'menu keys are not riding presses');
  key('KeyW');
  assert.equal(state.anyPressed, true, 'a riding key is the any-key that starts a run');
  release('KeyW'); frame();
  state.anyPressed = false;
});

/* ---- Gamepad: axes negated into positive-left / positive-forward ---- */
const pad = makePad('pad');
check(() => {
  pads = [pad]; send(browser, 'gamepadconnected');
  pad.axes[0] = 0.12; frame();
  assert.equal(state.steer, 0, 'stick drift inside the dead zone is nothing');
  assert.equal(state.device, 'keyboard', 'and does not steal the hints');

  pad.axes[0] = 1; settle();
  assert.ok(state.steer < -0.99, 'stick right (axis 0 = +1) steers right (-1)');
  assert.equal(state.device, 'gamepad');
  pad.axes[0] = -1; settle();
  assert.ok(state.steer > 0.99, 'stick left steers left (+1)');
  pad.axes[0] = -0.5; settle();
  assert.ok(state.steer > 0.2 && state.steer < 0.5, 'half a stick is rescaled from the dead zone edge');
  pad.axes[0] = 0; settle();
  assert.equal(state.steer, 0);

  pad.buttons[14].pressed = true; settle();
  assert.ok(state.steer > 0.99, 'd-pad left steers left');
  pad.buttons[15].pressed = true; settle();
  assert.equal(state.steer, 0, 'the d-pad is a pair');
  pad.buttons[14].pressed = pad.buttons[15].pressed = false; settle();

  pad.axes[3] = -1; frame();
  assert.equal(state.shift, 1, 'right stick up (axis 3 = -1) is weight forward (+1)');
  pad.axes[3] = 1; frame();
  assert.equal(state.shift, -1, 'right stick down is weight back');
  pad.axes[3] = 0.1; frame();
  assert.equal(state.shift, 0);
  pad.axes[3] = 0;

  pad.buttons[7].value = 0.53; pad.buttons[6].value = 1; frame();
  assert.ok(Math.abs(state.pedal - 0.5) < 0.01, 'RT is the pedal, by its travel');
  assert.equal(state.brake, 1, 'LT is the brake');
  pad.buttons[7].value = 0.04; pad.buttons[6].value = 0; frame();
  assert.equal(state.pedal, 0, 'a trigger at rest is zero');
  pad.buttons[7].value = 0; pad.buttons[7].pressed = true; frame();
  assert.ok(state.pedal > 0.3, 'a pad with digital triggers still pedals');
  pad.buttons[7].pressed = false; frame();

  key('KeyS'); pad.buttons[6].value = 0.3; frame();
  assert.equal(state.brake, 1, 'a key is a full press whatever the trigger says');
  release('KeyS'); pad.buttons[6].value = 0; frame();
  state.anyPressed = false;
});

/* ---- Gamepad buttons: hop, pause, respawn, and the menu ---- */
check(() => {
  pad.buttons[0].pressed = true; frame();
  assert.equal(state.hop, true, 'A is the hop');
  assert.equal(state.anyPressed, true, 'and the press that starts a run');
  state.anyPressed = false;
  input.stepped();
  pad.buttons[0].pressed = false; frame();
  assert.equal(state.hop, false);

  // A pad tap inside frames with no physics step is latched like a key tap.
  pad.buttons[0].pressed = true; frame();
  pad.buttons[0].pressed = false; frame();
  assert.equal(state.hop, true, 'an unseen pad tap is replayed as a press');
  input.stepped();
  assert.equal(state.hop, false);
  input.stepped(); frame();
  state.anyPressed = false;

  actions.length = 0;
  pad.buttons[9].pressed = true; frame(); frame();
  pad.buttons[9].pressed = false; frame();
  pad.buttons[8].pressed = true; frame(); frame();
  pad.buttons[8].pressed = false; frame();
  assert.deepEqual(actions, ['Escape', 'KeyR'], 'Start pauses and Back respawns, once per press');
  assert.equal(state.anyPressed, false, 'neither counts as the press that resumes');

  // In a menu A selects; that press must not also load a hop.
  menus.length = 0;
  pad.buttons[0].pressed = true; frame(1 / 60, true);
  assert.deepEqual(menus, ['activate']);
  frame(1 / 60, false);
  assert.equal(state.hop, false, 'a press the menu owned never reaches the bike');
  pad.buttons[0].pressed = false; frame();
  pad.axes[1] = 1; frame(1 / 60, true);
  pad.axes[1] = 0; frame(1 / 60, true);
  pad.buttons[1].pressed = true; frame(1 / 60, true);
  pad.buttons[1].pressed = false; frame(1 / 60, true);
  assert.deepEqual(menus, ['activate', 'next', 'back']);

  // Focus loss distrusts the pad until every control has been neutral once.
  pad.axes[0] = -1; pad.buttons[7].value = 1; settle();
  input.clear(); settle();
  assert.deepEqual([state.steer, state.pedal], [0, 0], 'a cleared pad stays ignored while held');
  pad.axes[0] = 0; pad.buttons[7].value = 0; frame();
  pad.axes[0] = -1; settle();
  assert.ok(state.steer > 0.99, 'and works again after passing through neutral');
  pad.axes[0] = 0; settle();

  key('KeyA'); frame();
  assert.equal(state.device, 'keyboard', 'the hints follow the last deliberate device');
  release('KeyA'); settle();
  pad.buttons[0].pressed = true; frame(); input.stepped();
  assert.equal(state.device, 'gamepad');
  const before = cancelled;
  pads = []; send(browser, 'gamepaddisconnected'); frame();
  assert.equal(state.device, 'keyboard', 'the last pad leaving restores the keyboard hints');
  assert.equal(state.hop, false);
  assert.equal(cancelled, before + 1, 'a pad unplugged mid-preload cancels it instead of hopping');
  state.anyPressed = false;
});

/* ---- Touch pad: same commands, same signs ---- */
check(() => {
  const buttons = Object.fromEntries(
    ['left', 'right', 'pedal', 'brake', 'hop', 'back', 'forward'].map((name) => [name, new Button(name)]),
  );
  input.bindTouch({ querySelectorAll: () => Object.values(buttons) });
  assert.equal(state.touch, true);
  const press = (name, pointerId) => send(buttons[name], 'pointerdown', { pointerId, button: 0 });
  const lift = (name, pointerId) => send(buttons[name], 'pointerup', { pointerId });

  press('left', 1); press('pedal', 2); press('forward', 3); settle();
  assert.equal(state.device, 'touch');
  assert.ok(state.steer > 0.99, 'the left arrow steers left (+)');
  assert.equal(state.pedal, 1);
  assert.equal(state.shift, 1);
  assert.equal(buttons.left.classes.has('on'), true);
  underThumb = buttons.right;
  send(buttons.left, 'pointermove', { pointerId: 1, clientX: 80, clientY: 20 }); settle();
  assert.ok(state.steer < -0.99, 'sliding the thumb onto the other arrow steers right');
  lift('left', 1); lift('pedal', 2); lift('forward', 3); settle();
  assert.deepEqual([state.steer, state.pedal, state.shift], [0, 0, 0]);
  press('back', 4); frame();
  assert.equal(state.shift, -1);
  lift('back', 4); frame();

  press('hop', 5); lift('hop', 5); frame();
  assert.equal(state.hop, true, 'a thumb tap is latched like a key tap');
  input.stepped(); input.stepped(); frame();
  assert.equal(state.hop, false);
  const before = cancelled;
  press('hop', 6); frame(); input.stepped();
  send(buttons.hop, 'pointercancel', { pointerId: 6 }); frame();
  assert.equal(state.hop, false);
  assert.equal(cancelled, before + 1, 'a gesture the browser took over cancels, never hops');

  press('brake', 7); frame();
  input.calm(); frame();
  assert.equal(state.brake, 0, 'pause releases captured thumbs');
  assert.equal(buttons.brake.pointers.size, 0);

  send(buttons.hop, 'click', { detail: 0 }); frame();
  assert.equal(state.hop, true, 'a click without a pointer (switch control) pulses the button');
  for (const fn of timers.values()) fn();
  timers.clear();
  input.stepped(); frame(); input.stepped(); frame();
  assert.equal(state.hop, false);

  input.dispose();
  press('left', 8); key('KeyW'); frame();
  assert.deepEqual([state.steer, state.pedal], [0, 0], 'disposed input listens to nothing');
});

assert.ok(devices.includes('gamepad') && devices.includes('touch') && devices.includes('keyboard'));
console.log(`input-check: ${checks} groups passed (signs, hop latch, calm/clear, gamepad axes and buttons, touch pad).`);
