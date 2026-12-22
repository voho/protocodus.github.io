// node tests/youknow/parity.mjs /path/to/virtual-instrument-youknow
// Feed the same timed events to both shipped WebAssembly builds and a native
// build of the same engine revision and bridge.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { controls } from '../../fun/youknow/metadata.js';
import { SimdDSP } from '../../fun/youknow/dsp/simd.mjs';

const control = id => controls.findIndex(c => c.id === id);
const tests = [
  { name: 'First preset, chord, sustain and bender', rate: 48000, block: 128, score: [
    ['noteOn', 48, 100, 1], ['noteOn', 55, 90, 1], ['noteOn', 60, 110, 1], ['render', 24000],
    ['controlChange', 64, 127, 1], ['noteOff', 48, 1], ['noteOff', 55, 1], ['pitchBend', 0.5, 1], ['render', 12000],
    ['controlChange', 64, 0, 1], ['noteOff', 60, 1], ['render', 24000]
  ] },
  { name: 'Brass, chorus II, filter sweep and unison', rate: 44100, block: 128, score: [
    ['setPreset', 10], ['setControl', control('chorus'), 2], ['noteOn', 57, 100, 1], ['render', 11025],
    ['setControl', control('cutoff'), 0.3], ['setControl', control('resonance'), 0.8], ['render', 11025],
    ['setControl', control('keyMode'), 2], ['noteOn', 45, 100, 1], ['render', 22050], ['allKeysUp'], ['render', 22050]
  ] },
  { name: 'YouKnow pad, mod wheel, odd block and panic', rate: 96000, block: 73, score: [
    ['setPreset', 136], ['controlChange', 1, 90, 1], ['noteOn', 60, 80, 1], ['noteOn', 64, 80, 1], ['noteOn', 67, 80, 1],
    ['render', 48000], ['noteOff', 60, 1], ['render', 9600], ['allSoundOff'], ['render', 4800],
    ['setControl', control('aging'), 1], ['noteOn', 72, 120, 1], ['render', 24000]
  ] },
];

function compare(synth, native, test, label) {
  let index = 0, peakError = 0, signal = 0, error = 0, peak = 0;
  const left = new Float32Array(test.block), right = new Float32Array(test.block);
  for (const [command, ...args] of test.score) {
    if (command !== 'render') {
      if (command === 'setControl') synth.core.setControl(...args);
      else synth[command](...args);
      continue;
    }
    for (let done = 0; done < args[0]; done += test.block) {
      const count = Math.min(test.block, args[0] - done);
      synth.render(left.subarray(0, count), right.subarray(0, count));
      for (let i = 0; i < count; ++i) {
        const l = native[index++], r = native[index++];
        assert.ok(Number.isFinite(left[i]) && Number.isFinite(right[i]), 'non-finite output');
        peak = Math.max(peak, Math.abs(l), Math.abs(r));
        peakError = Math.max(peakError, Math.abs(left[i] - l), Math.abs(right[i] - r));
        signal += l * l + r * r;
        error += (left[i] - l) ** 2 + (right[i] - r) ** 2;
      }
    }
  }
  const relative = Math.sqrt(error / signal);
  console.log(`${label} ${test.name} @ ${test.rate}: ${index / 2} frames, peak ${peak.toFixed(3)}, peak error ${peakError.toExponential(2)}, relative RMS error ${relative.toExponential(2)}`);
  assert.equal(index, native.length);
  assert.ok(peak > 0.01 && peak <= 0.8414, label + ': silent or over the ceiling');
  // Native and WebAssembly libm and vector rounding differ in the last bits;
  // the circuit is chaotic only through its noise, which is seeded alike.
  assert.ok(relative < 1e-6, label + ': PCM drifted from the native engine');
}

const source = resolve(process.argv[2] ?? fileURLToPath(new URL('../../../virtual-instrument-youknow', import.meta.url)));
const temp = mkdtempSync(join(tmpdir(), 'youknow-reference-'));
try {
  const revision = readFileSync(new URL('../../scripts/youknow/revision.txt', import.meta.url), 'utf8').trim();
  execFileSync('tar', ['-x', '-C', temp], { input: execFileSync('git', ['-C', source, 'archive', revision, 'Source/DSP'], { maxBuffer: 64 << 20 }) });
  const sharedRevision = execFileSync('git', ['-C', source, 'rev-parse', revision + ':External/ProtocodusDSP'], { encoding: 'utf8' }).trim();
  execFileSync('tar', ['-x', '-C', temp], { input: execFileSync('git', ['-C', join(source, 'External/ProtocodusDSP'), 'archive', sharedRevision, 'Source/ProtocodusDSP'], { maxBuffer: 64 << 20 }) });
  const oracle = join(temp, 'reference');
  const cpp = readdirSync(join(temp, 'Source/DSP')).filter(f => f.endsWith('.cpp')).map(f => join(temp, 'Source/DSP', f));
  execFileSync(process.env.CXX || 'c++', ['-std=c++17', '-O2', '-ffp-contract=off', '-DNDEBUG', '-DYOUKNOW_EMBEDDED_TARGET', '-Wno-unknown-attributes',
    '-I', join(temp, 'Source/DSP'), '-I', join(temp, 'Source'), ...cpp,
    fileURLToPath(new URL('../../scripts/youknow/bridge.cpp', import.meta.url)),
    fileURLToPath(new URL('./reference.cpp', import.meta.url)), '-o', oracle], { stdio: 'inherit' });
  const compile = name => WebAssembly.compile(readFileSync(new URL('../../fun/youknow/dsp/' + name, import.meta.url)));
  const [simd, scalar] = await Promise.all([compile('youknow-simd.wasm'), compile('youknow-scalar.wasm')]);
  for (const test of tests) {
    const output = execFileSync(oracle, [String(test.rate), String(test.block)], {
      input: test.score.map(event => event.join(' ')).join('\n'), maxBuffer: 64 << 20
    });
    const native = new Float32Array(output.buffer, output.byteOffset, output.byteLength / 4);
    compare(new SimdDSP(test.rate, simd), native, test, 'SIMD');
    compare(new SimdDSP(test.rate, scalar), native, test, 'scalar WebAssembly');
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}
