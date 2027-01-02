// node tests/streng/parity.mjs /path/to/dsp-product-lib
// Compare PCM before the browser safety ceiling, using the shipped bridge and bank.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const file = (path) => readFileSync(join(root, path));
const checkout = resolve(process.argv[2] || '../dsp-product-lib');
const revision = file('scripts/streng/revision.txt').toString().trim();
const bank = JSON.parse(
  file('fun/streng/metadata.js').toString().trim().slice('window.StrengBank='.length, -1)
);

function score(patch, rate, block, gesture) {
  const manual = gesture === 'manual';
  const commands = [['prepare', rate, 0]];
  const set = (key, value) => {
    const index = bank.keys.indexOf(key);
    assert.ok(index >= 0, key);
    commands.push(['value', index, Math.fround(value)]);
  };
  const gate = (key, velocity = 0) => commands.push(['gate', key, velocity]);
  const play = (frames) => {
    for (let i = 0; i < frames; i += block) commands.push(['process', Math.min(frames - i, block), 0]);
  };
  for (const [i, x] of patch.values.entries()) if (i !== 50 || x) set(bank.keys[i], x);
  if (manual) {
    set('manual_bowing', 1);
    set('bow', 0.1);
  }
  commands.push(['reset', 0, 0]);
  for (let i = 48; i < bank.keys.length; i++)
    if (i !== 50 || patch.values[i]) set(bank.keys[i], patch.values[i]);
  if (gesture === 'strings') {
    set('instrument', 0);
    set('players', 0);
    set('articulation', 1 / 6);
    set('keyswitches', 1);
    set('prefer_iv', 1);
    set('prefer_ii', 1);
    for (const n of [null, 13, 15, 13, null]) {
      if (n !== null) gate(n, 96);
      gate(59, 94);
      play(8400);
      gate(59);
      if (n !== null) gate(n);
      play(1200);
    }
    play(12000);
    return commands;
  }
  if (gesture === 'reduce') {
    set('instrument', 0);
    set('space', 0);
    set('articulation', 0);
    set('players', 7 / 15);
    gate(41, 96);
    play(16800);
    set('players', 1 / 15);
    play(2400);
    gate(41);
    play(96000);
    return commands;
  }
  if (gesture === 'returning') {
    // The string is still moving after a short gap on one cello.
    set('instrument', 0);
    set('players', 0);
    set('space', 0);
    set('articulation', 1 / 6);
    set('dynamics', 0.46);
    set('speed', 0.63);
    set('position', 0.61);
    set('attack', 0.68);
    set('vibrato', 0.18);
    set('pressure', 0.39);
    set('spread', 0.45);
    const ms = (n) => play(Math.round((rate * n) / 1000));
    ms(55);
    gate(50, 71);
    ms(213);
    gate(50);
    ms(11);
    gate(55, 71);
    ms(300);
    gate(55);
    ms(200);
    return commands;
  }
  if (gesture === 'crossing') {
    set('instrument', 0);
    set('players', 0);
    set('space', 0);
    set('articulation', 1 / 6);
    set('dynamics', 0.66);
    set('speed', 0.54);
    set('attack', 0.53);
    set('vibrato', 0);
    set('legato_time', 0.35);
    // Move to open D from B2 and B3 with a 14 ms gap.
    for (const key of [47, 50, 59, 50]) {
      gate(key, 89);
      play(9600);
      gate(key);
      play(672);
    }
    play(12000);
    return commands;
  }
  if (gesture === 'descent' || gesture === 'soft' || gesture === 'separate') {
    set('instrument', 0);
    set('players', 0);
    set('space', 0);
    set('articulation', gesture === 'soft' ? 2 / 6 : 0);
    set('dynamics', gesture === 'soft' ? 0.3200992 : 0.6);
    set('attack', gesture === 'soft' ? 0.8899373 : gesture === 'descent' ? 1 : 0.5);
    if (gesture === 'soft') {
      set('speed', 0.55);
      set('pressure', 0.39);
      set('position', 0.39);
      set('vibrato', 0.18);
    }
    play(Math.round(rate * 0.055));
    const note = (key, velocity, frames, gap) => {
      gate(key, velocity);
      play(frames);
      gate(key);
      play(gap);
    };
    if (gesture === 'soft') {
      note(50, 91, 18219, 1056);
      note(55, 91, 61440, 23040);
    } else if (gesture === 'descent') {
      for (const key of [36, 38, 39, 41, 43, 41, 39, 38, 36]) note(key, 100, 5904, 336);
    } else {
      for (const key of [50, 50, 53, 53]) note(key, 89, 15876, 6615);
      set('articulation', 5 / 6);
      set('legato_time', 0.17);
      for (const key of [48, 47, 45]) note(key, 88, 8820, 6615);
    }
    return commands;
  }
  gate(62, 100);
  if (manual) {
    for (let i = 0; i <= 48; i++) {
      if (i === 17 || i === 36) set('bow_lift', i === 17 ? 1 : 0);
      set('bow', 0.1 + (i > 24 ? 48 - i : i) * 0.023);
      play(667);
    }
    play(4011);
  } else {
    play(8173);
    set('mod_wheel', 0.35);
    set('wheel_fine', 0.26);
    set('expression', 0.81);
    gate(65, 85);
    play(579);
    gate(62);
    play(4871);
    set('sustain_pedal', 1);
    gate(65);
    gate(69, 92);
    for (const active of ['close', 'live', 'xy', 'distant']) {
      for (const mic of ['close', 'live', 'xy', 'distant']) set('mic_' + mic, mic === active ? 0.83 : 0);
      play(3401);
    }
    set('pitch_wheel', 0.55);
    set('sustain_pedal', 0);
    play(1193);
    gate(69);
  }
  gate(62);
  play(24113);
  commands.push(['mute', 0, 0]);
  play(251);
  return commands;
}

function compare(module, label, commands, native) {
  const e = new WebAssembly.Instance(module).exports;
  e._initialize();
  const left = new Float32Array(e.memory.buffer, e.left(), 1024);
  const right = new Float32Array(e.memory.buffer, e.right(), 1024);
  let index = 0,
    max = 0,
    signal = 0,
    error = 0;
  for (const [command, key, x] of commands) {
    e[command](key, x);
    if (command !== 'process') continue;
    for (let i = 0; i < key; i++) {
      for (const channel of [left, right]) {
        const sample = native[index++];
        const d = sample - channel[i];
        max = Math.max(max, Math.abs(d));
        signal += sample * sample;
        error += d * d;
      }
    }
  }
  assert.equal(index, native.length);
  assert.ok(signal > 0.001 && Number.isFinite(signal), label + ' has no usable signal');
  const relative = Math.sqrt(error / signal);
  console.log(label, 'max absolute', max.toExponential(3), 'relative RMS', relative.toExponential(3));
  assert.ok(relative < 1e-6, label + ' PCM differs from native');
}

const renderers = ['simd', 'scalar'].map((name) => {
  const module = new WebAssembly.Module(file('fun/streng/dsp/streng-' + name + '.wasm'));
  assert.deepEqual(WebAssembly.Module.imports(module), []);
  return [name, module];
});
const work = mkdtempSync(join(tmpdir(), 'streng-native-'));
try {
  execFileSync('bash', [join(root, 'scripts/product-snapshot.sh'), checkout, revision, 'Streng', work]);
  const exe = join(work, 'render');
  execFileSync(process.env.CXX || 'c++', [
    '-std=c++17',
    '-O3',
    '-DNDEBUG',
    '-ffp-contract=off',
    '-fno-builtin',
    '-fno-rtti',
    '-fno-exceptions',
    '-I' + join(work, 'Source/DSP'),
    '-I' + join(work, 'External/ProtocodusDSP/Source'),
    join(root, 'tests/streng/reference.cpp'),
    join(work, 'Source/DSP/StrengEngine.cpp'),
    '-o',
    exe
  ]);
  // Solo cello gestures exercise the return from a low finger change,
  // the catch on D, the detached lift and a change of string in Legato.
  // Check the release after reducing an eight-player cello section to two.
  const cases = bank.patches.map((p) => [p, 48000, 128, 'auto']);
  cases.push(
    [bank.patches[2], 44100, 79, 'manual'],
    [bank.patches[1], 96000, 237, 'auto'],
    [bank.patches[0], 48000, 128, 'descent'],
    [bank.patches[0], 96000, 237, 'soft'],
    [bank.patches[0], 44100, 79, 'separate'],
    [bank.patches[2], 48000, 113, 'crossing'],
    [bank.patches[2], 48000, 113, 'returning'],
    [bank.patches[2], 44100, 79, 'returning'],
    [bank.patches[2], 44100, 64, 'strings'],
    [bank.patches[2], 48000, 113, 'strings'],
    [bank.patches[2], 48000, 113, 'reduce']
  );
  for (const [patch, rate, block, gesture] of cases) {
    const commands = score(patch, rate, block, gesture);
    const input = commands.map((row) => row.join(' ')).join('\n') + '\n';
    const raw = execFileSync(exe, [], { input, maxBuffer: 8 << 20 });
    const native = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
    for (const [name, module] of renderers) {
      compare(module, [gesture === 'auto' || gesture === 'manual' ? patch.name : 'Solo Cello', gesture, rate, block, name].join(' '), commands, native);
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
