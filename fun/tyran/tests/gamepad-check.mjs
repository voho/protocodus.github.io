import assert from 'node:assert/strict';

// Run with: node fun/tyran/tests/gamepad-check.mjs
// Steering with a dead zone, buttons held across a screen change, and rumble.
const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })), shakes = [];
const source = { connected: true, mapping: 'standard', buttons, axes: [0, 0], vibrationActuator: { playEffect: (kind, options) => { shakes.push(options); return Promise.resolve(); } } };
Object.defineProperty(globalThis, 'navigator', { value: { getGamepads: () => [null, source] }, configurable: true });
globalThis.addEventListener = () => {};
let clock = 10_000, playing = true; performance.now = () => clock;
const press = (index, down) => { buttons[index] = { pressed: down, value: Number(down) }; };
const keys = []; let pauses = 0;
const { createGamepadInput } = await import('../gamepad-input.js');
const pad = createGamepadInput({ isPlaying: () => playing, onPause: () => { pauses++; }, pressKey: code => keys.push(code) });

source.axes = [.1, 0]; pad.poll(); assert.equal(pad.state.x, 0, 'a resting stick does not drift');
pad.rumble(1, 100); assert.equal(shakes.length, 0, 'an unused controller lies still');
source.axes = [1, 0]; press(0, true); pad.poll(); assert.equal(pad.state.x, 1); assert(pad.state.fire);
pad.rumble(.5, 100); assert.deepEqual(shakes, [{ duration: 100, strongMagnitude: .5, weakMagnitude: .3 }]);
playing = false; pad.poll(); assert.deepEqual(keys, [], 'a held trigger or stick does not touch the menu');
source.axes = [0, 0]; pad.poll(); source.axes = [1, 0]; pad.poll(); assert.deepEqual(keys, ['ArrowRight']); source.axes = [0, 0]; pad.poll(); keys.length = 0;
press(0, false); pad.poll(); press(0, true); pad.poll(); assert.deepEqual(keys, ['Enter']);
playing = true; press(0, false); pad.poll(); press(9, true); pad.poll(); pad.poll(); assert.equal(pauses, 1, 'Start pauses once');
press(9, false); clock += 10_000; pad.poll(); pad.rumble(1, 100); assert.equal(shakes.length, 1, 'put down, it stops shaking');
console.log('PASS controller steering, held buttons and rumble');
