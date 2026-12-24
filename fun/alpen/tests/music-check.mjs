/* The band's scheduling, against a clock and a context that only count:
   notes are placed ahead of time and in order, more of them as the flow meter
   fills, none while muted or parked, and a stall leaves a gap, not a pile. */
import assert from 'node:assert/strict';
import { createMusic } from '../js/music.js';

const saved = new Map();
globalThis.localStorage = { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v) };

let clock = 0;
let starts = [];
let live = 0;
const param = () => {
  const check = (v, t) => { assert.ok(Number.isFinite(v) && Number.isFinite(t) && t >= 0); };
  return {
    value: 0, setValueAtTime: check, linearRampToValueAtTime: check, cancelScheduledValues() {},
    exponentialRampToValueAtTime(v, t) { check(v, t); assert.ok(v > 0, 'an exponential cannot reach zero'); },
    setTargetAtTime(v, t, k) { check(v, t); assert.ok(k > 0); this.last = v; },
  };
};
const node = () => ({
  gain: param(), frequency: param(), detune: param(), Q: param(), delayTime: param(),
  connect(to) { return to; }, disconnect() {},
  start(t) { assert.ok(t >= clock, 'never scheduled in the past'); starts.push(t); live += 1; },
  stop(t) { assert.ok(t > clock); },
  set onended(fn) { ended.push(fn); },
});
const ended = [];
const context = {
  state: 'running', sampleRate: 8000, get currentTime() { return clock; },
  createBuffer: (_, n) => ({ getChannelData: () => new Float32Array(n) }),
};
for (const k of ['Gain', 'BiquadFilter', 'Delay', 'Oscillator', 'BufferSource', 'ConstantSource']) {
  context[`create${k}`] = node;
}
const audio = { context, output: node(), muted: false, running: true };
const music = createMusic(audio);
const ride = (over = {}) => ({ flow: 0, speed: 10, night: 0, threat: 0, air: 0, ...over });
function play(seconds, over) {
  starts = [];
  for (const end = clock + seconds; clock < end; clock += 1 / 60) music.update(1 / 60, ride(over));
  return starts.length / seconds;
}
play(10);
const calm = play(20);
play(10, { flow: 1, speed: 35 });
const full = play(20, { flow: 1, speed: 35 });
const chase = play(20, { flow: 0.4, threat: 0.7 });
assert.ok(calm > 0.5 && full > calm * 2.5, `${calm.toFixed(1)} notes a second, then ${full.toFixed(1)}`);
assert.ok(chase > calm * 2 && full < 60);
assert.ok(ended.length <= live && ended.length >= live * 0.98, 'every note cleans up after itself');
play(6, { night: 1 });

// Muted, parked or switched off: not one note
for (const [key, off, back] of [['muted', true, false], ['running', false, true]]) {
  audio[key] = off;
  assert.equal(play(2), 0);
  audio[key] = back;
}
context.state = 'suspended';
assert.equal(play(2), 0);
context.state = 'running';
play(2);
clock += 30;
starts = [];
music.update(1 / 60, ride({ flow: 1 }));
assert.ok(starts.length < 40, 'thirty lost seconds are not played at once');
assert.equal(music.toggle(), false);
assert.equal(play(2), 0);
assert.equal(createMusic(audio).on, false, 'the choice is kept');
assert.equal(music.toggle(), true);
assert.ok(play(4) > 0);
console.log(`music: ${calm.toFixed(1)} notes/s riding easy, ${full.toFixed(1)} at full flow, ${chase.toFixed(1)} ahead of a slide`);
