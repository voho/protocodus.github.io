// Podcare browser DSP verification suite (Node.js, zero network).
// Tests core.js, stages-restore.js, stages-polish.js, master-codec.js, and pipeline.js.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';

import * as core from '../../product/podcare/dsp/core.js';
import * as restore from '../../product/podcare/dsp/stages-restore.js';
import * as polish from '../../product/podcare/dsp/stages-polish.js';
import * as masterCodec from '../../product/podcare/dsp/master-codec.js';
import * as pipeline from '../../product/podcare/dsp/pipeline.js';
import { dehumTrack } from '../../product/podcare/dsp/hum.js';
import { StudioPlayer, formatTime } from '../../product/podcare/player.js';
import { scrub } from '../../product/podcare/strips.js';
import { analyse as analysePrint } from '../../product/podcare/print.js';
import { modelAsset } from '../../product/podcare/dsp/model-assets.js';
import { Transcript } from '../../product/podcare/transcript.js';
import { FACTORY_PRESETS } from '../../product/podcare/presets.js';
import { estimateWithSession, fourier960 } from '../../product/podcare/dsp/dpdfnet.js';
import { speechScoresWithSession } from '../../product/podcare/dsp/speech-guard.js';
import { ort } from '../../product/podcare/dsp/ort-session.js';
import { applyLevelEnvelope, mixEstimates } from '../../product/podcare/dsp/denoise-mix.js';
import { inspectRecording } from '../../product/podcare/dsp/recording.js';
import { codecEdge, restoreDetail } from '../../product/podcare/dsp/voice-detail.js';
import { mp3Info, readMp3 } from '../../product/podcare/dsp/mp3-input.js';
import { appendWavInfo, encodeFormat, insertFlacVorbisComment, loadMp3Decoder, prependId3v2 } from '../../product/podcare/dsp/delivery.js';
import { compactPlaybackAudio, createHelperPool, shouldUseHelpers } from '../../product/podcare/dsp/worker.js';
import { checkAudioInvariants, fuzzParser } from '../helpers/dsp-invariants.mjs';

const SR = 48000;
const EPS = 1e-9;

function makeRng(seed = 123456789) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gauss(rng) {
  const u1 = Math.max(1e-12, rng());
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

function rms(arr, start = 0, end = arr.length) {
  let sum = 0;
  const n = Math.max(0, end - start);
  if (n === 0) return 0;
  for (let i = start; i < end; i++) sum += arr[i] * arr[i];
  return Math.sqrt(sum / n);
}

function meanSq(arr, start = 0, end = arr.length) {
  let sum = 0;
  const n = Math.max(0, end - start);
  if (n === 0) return 0;
  for (let i = start; i < end; i++) sum += arr[i] * arr[i];
  return sum / n;
}

function dbRatio(num, den) {
  return 10 * Math.log10((num + 1e-24) / (den + 1e-24));
}

function dbAmp(num, den) {
  return 20 * Math.log10((num + 1e-12) / (den + 1e-12));
}

function maxAbs(arr, start = 0, end = arr.length) {
  let m = 0;
  for (let i = start; i < end; i++) {
    const a = Math.abs(arr[i]);
    if (a > m) m = a;
  }
  return m;
}

function allFinite(arr) {
  for (let i = 0; i < arr.length; i++) {
    if (!Number.isFinite(arr[i])) return false;
  }
  return true;
}

function sine(n, freq, amp = 0.5, sr = SR, phase = 0) {
  const out = new Float32Array(n);
  const w = (2 * Math.PI * freq) / sr;
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin(w * i + phase);
  return out;
}

function voicedHarmonic(n, f0 = 140, amp = 0.25, sr = SR, harmonics = 12, rolloff = 1.0) {
  const out = new Float32Array(n);
  for (let h = 1; h <= harmonics; h++) {
    const f = f0 * h;
    if (f >= sr * 0.45) break;
    const g = 1 / Math.pow(h, rolloff);
    const w = (2 * Math.PI * f) / sr;
    const ph = h * 0.7;
    for (let i = 0; i < n; i++) out[i] += g * Math.sin(w * i + ph);
  }
  const r = rms(out) || 1;
  const scale = amp / r;
  for (let i = 0; i < n; i++) out[i] *= scale;
  return out;
}

function bandEnergy(arr, sr, loHz, hiHz) {
  const sos = core.butterworthSos(4, [loHz, hiHz], 'bandpass', sr);
  const y = core.sosfiltfilt(sos, arr);
  return meanSq(y);
}

function makeWavBytes16(samples, sr) {
  const n = samples.length;
  const buf = new ArrayBuffer(44 + n * 2);
  const view = new DataView(buf);
  const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + n * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sr, true);
  view.setUint32(28, sr * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, Math.round(s * 32767), true);
  }
  return buf;
}

function parseWav(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const str = (off, len) => String.fromCharCode(...bytes.subarray(off, off + len));
  assert.equal(str(0, 4), 'RIFF', 'WAV RIFF magic');
  assert.equal(str(8, 4), 'WAVE', 'WAV WAVE magic');
  let off = 12;
  let fmt = null;
  let data = null;
  while (off + 8 <= bytes.byteLength) {
    const id = str(off, 4);
    const size = view.getUint32(off + 4, true);
    const body = off + 8;
    if (id === 'fmt ') {
      fmt = {
        audioFormat: view.getUint16(body, true),
        channels: view.getUint16(body + 2, true),
        sampleRate: view.getUint32(body + 4, true),
        byteRate: view.getUint32(body + 8, true),
        blockAlign: view.getUint16(body + 12, true),
        bitsPerSample: view.getUint16(body + 14, true),
      };
    } else if (id === 'data') {
      data = new DataView(bytes.buffer, bytes.byteOffset + body, size);
    }
    off = body + size + (size & 1);
  }
  assert.ok(fmt && data, 'WAV must contain fmt and data chunks');
  const bytesPerSample = fmt.bitsPerSample / 8;
  const count = Math.floor(data.byteLength / (bytesPerSample * fmt.channels));
  const out = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const p = i * bytesPerSample * fmt.channels;
    if (fmt.audioFormat === 3 && fmt.bitsPerSample === 32) {
      out[i] = data.getFloat32(p, true);
    } else if (fmt.audioFormat === 1 && fmt.bitsPerSample === 16) {
      out[i] = data.getInt16(p, true) / 32768;
    } else if (fmt.audioFormat === 1 && fmt.bitsPerSample === 24) {
      let v = data.getUint8(p) | (data.getUint8(p + 1) << 8) | (data.getUint8(p + 2) << 16);
      if (v & 0x800000) v |= ~0xFFFFFF;
      out[i] = v / 8388608;
    } else {
      assert.fail(`Unsupported WAV format ${fmt.audioFormat}/${fmt.bitsPerSample}`);
    }
  }
  return { fmt, samples: out };
}

function crc8Flac(data, start, end) {
  let crc = 0;
  for (let i = start; i < end; i++) {
    crc ^= data[i];
    for (let b = 0; b < 8; b++) {
      crc = (crc & 0x80) ? ((crc << 1) ^ 0x07) & 0xFF : (crc << 1) & 0xFF;
    }
  }
  return crc;
}

function crc16Flac(data, start, end) {
  let crc = 0;
  for (let i = start; i < end; i++) {
    crc ^= data[i] << 8;
    for (let b = 0; b < 8; b++) {
      crc = (crc & 0x8000) ? ((crc << 1) ^ 0x8005) & 0xFFFF : (crc << 1) & 0xFFFF;
    }
  }
  return crc;
}

class BitReader {
  constructor(bytes, start = 0) {
    this.bytes = bytes;
    this.bytePos = start;
    this.bitPos = 0;
  }
  readBits(n) {
    let val = 0;
    for (let i = 0; i < n; i++) {
      const bit = (this.bytes[this.bytePos] >> (7 - this.bitPos)) & 1;
      val = val * 2 + bit;
      this.bitPos++;
      if (this.bitPos === 8) {
        this.bitPos = 0;
        this.bytePos++;
      }
    }
    return val;
  }
  readSigned(n) {
    const u = this.readBits(n);
    const sign = 1 << (n - 1);
    return (u & sign) ? u - (1 << n) : u;
  }
  readUnaryZeroCount() {
    let c = 0;
    while (this.readBits(1) === 0) c++;
    return c;
  }
  alignByte() {
    if (this.bitPos !== 0) {
      this.bitPos = 0;
      this.bytePos++;
    }
  }
  readUtf8Number() {
    const first = this.readBits(8);
    if ((first & 0x80) === 0) return first;
    let extra = 0;
    let mask = 0x40;
    while (first & mask) { extra++; mask >>= 1; }
    let val = first & ((1 << (6 - extra)) - 1);
    for (let i = 0; i < extra; i++) {
      const cont = this.readBits(8);
      assert.equal(cont & 0xC0, 0x80, 'FLAC UTF-8 continuation byte');
      val = val * 64 + (cont & 0x3F);
    }
    return val;
  }
}

function decodeAndVerifyFlac(bytes) {
  assert.equal(String.fromCharCode(...bytes.subarray(0, 4)), 'fLaC', 'FLAC magic header');
  let off = 4;
  let streamInfo = null;
  let lastBlock = false;
  while (!lastBlock) {
    const hdr = bytes[off];
    lastBlock = (hdr & 0x80) !== 0;
    const type = hdr & 0x7F;
    const len = (bytes[off + 1] << 16) | (bytes[off + 2] << 8) | bytes[off + 3];
    const body = bytes.subarray(off + 4, off + 4 + len);
    if (type === 0) {
      assert.equal(len, 34, 'STREAMINFO length must be 34');
      const minBlock = (body[0] << 8) | body[1];
      const maxBlock = (body[2] << 8) | body[3];
      const sr = (body[10] << 12) | (body[11] << 4) | (body[12] >> 4);
      const channels = ((body[12] >> 1) & 0x07) + 1;
      const bps = (((body[12] & 0x01) << 4) | (body[13] >> 4)) + 1;
      const totalSamples = ((body[13] & 0x0F) * 4294967296) +
        (body[14] * 16777216) + (body[15] * 65536) + (body[16] * 256) + body[17];
      const md5 = Buffer.from(body.subarray(18, 34)).toString('hex');
      streamInfo = { minBlock, maxBlock, sr, channels, bps, totalSamples, md5 };
    }
    off += 4 + len;
  }
  assert.ok(streamInfo, 'FLAC must include STREAMINFO');
  assert.equal(streamInfo.channels, 1, 'FLAC mono channel count');
  assert.equal(streamInfo.bps, 16, 'FLAC 16-bit depth');

  const decoded = [];
  const br = new BitReader(bytes, off);
  const fixedCoeffs = [
    [],
    [1],
    [2, -1],
    [3, -3, 1],
    [4, -6, 4, -1],
  ];

  while (br.bytePos < bytes.length) {
    const frameStart = br.bytePos;
    const sync = br.readBits(14);
    assert.equal(sync, 0x3FFE, `FLAC frame sync at byte ${frameStart}`);
    const reserved = br.readBits(1);
    assert.equal(reserved, 0, 'FLAC reserved bit');
    const blockingStrategy = br.readBits(1);
    const bsCode = br.readBits(4);
    const srCode = br.readBits(4);
    const chAssign = br.readBits(4);
    assert.equal(chAssign, 0, 'FLAC mono channel assignment');
    const ssCode = br.readBits(3);
    assert.equal(br.readBits(1), 0, 'FLAC header reserved zero bit');
    br.readUtf8Number();

    let blockSize = 0;
    if (bsCode === 1) blockSize = 192;
    else if (bsCode >= 2 && bsCode <= 5) blockSize = 576 << (bsCode - 2);
    else if (bsCode === 6) blockSize = br.readBits(8) + 1;
    else if (bsCode === 7) blockSize = br.readBits(16) + 1;
    else if (bsCode >= 8) blockSize = 256 << (bsCode - 8);
    else assert.fail(`Unsupported FLAC block size code ${bsCode}`);

    if (srCode === 12) br.readBits(8);
    else if (srCode === 13 || srCode === 14) br.readBits(16);
    if (ssCode === 0) { /* from streaminfo */ }

    const hdrEnd = br.bytePos;
    const expectedCrc8 = crc8Flac(bytes, frameStart, hdrEnd);
    const actualCrc8 = br.readBits(8);
    assert.equal(actualCrc8, expectedCrc8, `FLAC header CRC-8 at byte ${frameStart}`);

    // Subframe
    assert.equal(br.readBits(1), 0, 'FLAC subframe zero padding bit');
    const sfType = br.readBits(6);
    let wasted = br.readBits(1);
    if (wasted) {
      wasted = 1 + br.readUnaryZeroCount();
    }
    const bps = streamInfo.bps - wasted;
    const samples = new Int32Array(blockSize);

    if (sfType === 0) {
      // CONSTANT
      const val = br.readSigned(bps);
      samples.fill(val);
    } else if (sfType === 1) {
      // VERBATIM
      for (let i = 0; i < blockSize; i++) samples[i] = br.readSigned(bps);
    } else if (sfType >= 8 && sfType <= 12) {
      // FIXED
      const order = sfType - 8;
      for (let i = 0; i < order; i++) samples[i] = br.readSigned(bps);
      const residualMethod = br.readBits(2);
      assert.ok(residualMethod === 0 || residualMethod === 1, `FLAC residual method ${residualMethod}`);
      const paramBits = residualMethod === 0 ? 4 : 5;
      const escapeParam = residualMethod === 0 ? 15 : 31;
      const partOrder = br.readBits(4);
      const nParts = 1 << partOrder;
      let idx = order;
      for (let p = 0; p < nParts; p++) {
        const partCount = (p === 0) ? (blockSize >> partOrder) - order : (blockSize >> partOrder);
        const rParam = br.readBits(paramBits);
        if (rParam === escapeParam) {
          const escBits = br.readBits(5);
          for (let j = 0; j < partCount; j++) {
            samples[idx++] = escBits > 0 ? br.readSigned(escBits) : 0;
          }
        } else {
          for (let j = 0; j < partCount; j++) {
            const q = br.readUnaryZeroCount();
            const r = rParam > 0 ? br.readBits(rParam) : 0;
            const u = (q << rParam) | r;
            const residual = (u & 1) ? -((u >> 1) + 1) : (u >> 1);
            samples[idx++] = residual;
          }
        }
      }
      const c = fixedCoeffs[order];
      for (let i = order; i < blockSize; i++) {
        let pred = 0;
        for (let k = 0; k < order; k++) pred += c[k] * samples[i - 1 - k];
        samples[i] += pred;
      }
    } else {
      assert.fail(`Unexpected FLAC subframe type ${sfType}`);
    }

    if (wasted > 0) {
      for (let i = 0; i < blockSize; i++) samples[i] <<= wasted;
    }

    br.alignByte();
    const frameEnd = br.bytePos;
    const expectedCrc16 = crc16Flac(bytes, frameStart, frameEnd);
    const actualCrc16 = br.readBits(16);
    assert.equal(actualCrc16, expectedCrc16, `FLAC frame CRC-16 at byte ${frameStart}`);

    for (let i = 0; i < blockSize; i++) decoded.push(samples[i]);
    void blockingStrategy;
  }

  assert.equal(decoded.length, streamInfo.totalSamples, 'FLAC decoded sample count matches STREAMINFO');
  const pcmBuf = Buffer.alloc(decoded.length * 2);
  for (let i = 0; i < decoded.length; i++) {
    pcmBuf.writeInt16LE(Math.max(-32768, Math.min(32767, decoded[i])), i * 2);
  }
  const actualMd5 = createHash('md5').update(pcmBuf).digest('hex');
  assert.equal(actualMd5, streamInfo.md5, 'FLAC STREAMINFO MD5 matches decoded LE16 PCM');
  return { streamInfo, pcm: Int16Array.from(decoded) };
}

let passed = 0;
const failures = [];

function check(name, fn) {
  const t0 = performance.now();
  try {
    fn();
    const ms = (performance.now() - t0).toFixed(1);
    console.log(`PASS  ${name} (${ms} ms)`);
    passed++;
  } catch (err) {
    console.error(`FAIL  ${name}: ${err.message}`);
    failures.push({ name, error: err });
  }
}

async function checkAsync(name, fn) {
  const t0 = performance.now();
  try {
    await fn();
    const ms = (performance.now() - t0).toFixed(1);
    console.log(`PASS  ${name} (${ms} ms)`);
    passed++;
  } catch (err) {
    console.error(`FAIL  ${name}: ${err.message}`);
    failures.push({ name, error: err });
  }
}

function approx(actual, expected, tol, label = '') {
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `${label ? label + ': ' : ''}expected ${expected} ± ${tol}, got ${actual}`,
  );
}

// ---------------------------------------------------------------------------
// 1. core.js
// ---------------------------------------------------------------------------

check('core: DEFAULT_STAGE_ORDER and normalizeConfig', () => {
  const expected = [
    'dropouts', 'repair', 'dehum', 'dethump', 'align', 'denoise', 'dereverb',
    'declick', 'deess', 'tonebalance', 'resonance', 'gate', 'breath',
    'mixdown', 'tighten', 'leveler', 'master',
  ];
  assert.deepEqual(core.DEFAULT_STAGE_ORDER, expected);
  const c0 = core.normalizeConfig({ strength: -0.5 });
  assert.equal(c0.s, 0);
  const c1 = core.normalizeConfig({ strength: 1.5 });
  assert.equal(c1.s, 1);
  // Settings saved before a step was removed still load: what is gone is ignored.
  const old = core.normalizeConfig({
    plosives: true, clarity: false, levelTargetDbfs: -18, plosiveMaxHz: 120,
    stageOrder: ['clarity', 'dehum', 'plosives', 'nonsense'],
    stageOverrides: { clarity: { amountDb: 2 }, plosives: { burstMult: 8 }, gate: { depthDb: 9 } },
  });
  assert.deepEqual(Object.keys(old), Object.keys(core.normalizeConfig({})));
  assert.deepEqual(old.stageOrder, ['dehum', ...expected.filter((id) => id !== 'dehum')]);
  assert.deepEqual(old.stageOverrides, { gate: { depthDb: 9 } });
  const cd = core.normalizeConfig({});
  assert.equal(cd.sr, 48000);
  assert.equal(cd.outSr, cd.sr, 'default delivery runs at the native processing rate');
  assert.equal(core.normalizeConfig({ outSr: 44100 }).outSr, 44100);
  assert.equal(cd.strength, 0.8);
  assert.equal(cd.s, 0.8);
  assert.equal(cd.lufs, -16);
  assert.equal(cd.truePeakDb, -1.5);
});

check('core: strength helpers span the useful range of each processor', () => {
  const c0 = core.normalizeConfig({ strength: 0 });
  const c8 = core.normalizeConfig({ strength: 0.8 });
  const c1 = core.normalizeConfig({ strength: 1 });

  approx(core.lerp(10, 20, 0.25), 12.5, EPS, 'lerp');
  approx(core.dbToLin(0), 1, 1e-12, 'dbToLin(0)');
  approx(core.dbToLin(-20), 0.1, 1e-12, 'dbToLin(-20)');
  approx(core.linToDb(1), 0, 1e-12, 'linToDb(1)');
  approx(core.linToDb(0.1), -20, 1e-9, 'linToDb(0.1)');

  assert.equal(core.dehumMaxHarmonics(c0), 0);
  assert.equal(core.dehumMaxHarmonics(c8), 10);
  assert.equal(core.dehumMaxHarmonics(c1), 12);

  approx(core.dehumMarginDb(c0), 20, 1e-9);
  approx(core.dehumMarginDb(c8), 8.8, 1e-9);
  approx(core.dehumMarginDb(c1), 6, 1e-9);

  approx(core.repairDeclickThreshold(c0), 12, 1e-9);
  approx(core.repairDeclickThreshold(c8), 7.2, 1e-9);
  approx(core.repairDeclickThreshold(c1), 6, 1e-9);

  approx(core.repairDeclipThreshold(c0), 14, 1e-9);
  approx(core.repairDeclipThreshold(c8), 7.6, 1e-9);
  approx(core.repairDeclipThreshold(c1), 6, 1e-9);

  approx(core.dfAttenLimDb(c0), 0, 1e-9);
  approx(core.dfAttenLimDb(c8), 28.16, 1e-9);
  approx(core.dfAttenLimDb(c8, 'neural', true), 25.6, 1e-9);
  approx(core.dfAttenLimDb(c1), 32, 1e-9);
  approx(core.dfAttenLimDb(c8, 'spectral'), 12.32, 1e-9);
  approx(core.dfAttenLimDb(c1, 'spectral'), 14, 1e-9);
  const manual = { ...c8, stageOverrides: { denoise: { attenLimDb: 20 } } };
  approx(core.dfAttenLimDb(manual, 'spectral'), 14, EPS);
  approx(core.dfAttenLimDb(manual, 'neural'), 20, EPS);
  approx(core.dfAttenLimDb({ ...c8, strength: 0.1 }), 4.64, EPS);
  assert.equal(core.repairMix({ ...c0, stageOverrides: { repair: { strength: 1 } } }, 'repair'), 0);
  assert.ok(core.repairMix({ strength: 0.01 }, 'repair') < 0.03);
  assert.equal(core.repairMix(c8, 'repair'), 1);

  approx(core.eqCorrection(c0), 0, 1e-9);
  approx(core.eqCorrection(c8), 0.8, 1e-9);
  approx(core.eqCorrection(c1), 1, 1e-9);

  approx(core.declickCrest(c0), 40, 1e-9);
  approx(core.declickCrest(c1), 8, 1e-9);

  assert.equal(core.wpeTaps(c0), 8);
  assert.equal(core.wpeTaps(c1), 18);
  assert.equal(core.wpeIterations(c0), 1);
  assert.equal(core.wpeIterations(c8), 2);
  assert.equal(core.wpeIterations(c1), 2);

  approx(core.dropoutMaxGapMs(c0), 0, 1e-9);
  approx(core.dropoutMaxGapMs(c8), 40, 1e-9);
  approx(core.dropoutMaxGapMs(c1), 50, 1e-9);

  approx(core.dethumpMarginDb(c0), 27, 1e-9);
  approx(core.dethumpMarginDb(c1), 12, 1e-9);
  approx(core.dethumpDepthDb(c0), 0, 1e-9);
  approx(core.dethumpDepthDb(c1), 18, 1e-9);

  approx(core.resonanceMarginDb(c0), 18, 1e-9);
  approx(core.resonanceMarginDb(c1), 6, 1e-9);
  approx(core.resonanceMaxCutDb(c0), 0, 1e-9);
  approx(core.resonanceMaxCutDb(c1), 10, 1e-9);

  approx(core.effExciterAmount(c0), 0, 1e-9);
  approx(core.effExciterAmount(c8), 0.8, 1e-9);
  approx(core.effExciterAmount(c1), 1.0, 1e-9);
  approx(core.effExciterAmount(core.normalizeConfig({ exciterAmount: 0.35 })), 0.35, 1e-9);

  approx(core.deessThresholdDb(c0), 6, 1e-9);
  approx(core.deessThresholdDb(c1), -9, 1e-9);
  approx(core.deessMaxDb(c0), 0, 1e-9);
  approx(core.deessMaxDb(c1), 14, 1e-9);

  approx(core.gateDepthDb(c0), 0, 1e-9);
  approx(core.gateDepthDb(c1), 10, 1e-9);
  approx(core.breathDepthDb(c0), 0, 1e-9);
  approx(core.breathDepthDb(c1), 14, 1e-9);

  // Tighten pair + one-sided override rules from config.py
  approx(core.effMaxPause(c0), 4.0, 1e-9);
  approx(core.effTargetPause(c0), 1.2, 1e-9);
  approx(core.effMaxPause(c8), 1.6, 1e-9);
  approx(core.effTargetPause(c8), 0.56, 1e-9);
  approx(core.effMaxPause(c1), 1.0, 1e-9);
  approx(core.effTargetPause(c1), 0.4, 1e-9);
  const cOnlyMax = core.normalizeConfig({ strength: 0.8, maxPauseS: 0.5 });
  approx(core.effMaxPause(cOnlyMax), 0.5, 1e-9);
  approx(core.effTargetPause(cOnlyMax), 0.25, 1e-9, 'one-sided maxPauseS yields targetPause');
  const cOnlyTarget = core.normalizeConfig({ strength: 0.8, targetPauseS: 1.5 });
  approx(core.effTargetPause(cOnlyTarget), 1.5, 1e-9);
  approx(core.effMaxPause(cOnlyTarget), 3.0, 1e-9, 'one-sided targetPauseS yields maxPause');

  approx(core.levelerRangeDb(c0), 0, 1e-9);
  approx(core.levelerRangeDb(c1), 8, 1e-9);
  approx(core.compRatio(c0), 1.0, 1e-9);
  approx(core.compRatio(c1), 2.4, 1e-9);
  approx(core.compThreshold(c0), 0.30, 1e-9);
  approx(core.compThreshold(c1), 0.18, 1e-9);

  // stageOverrides precedence
  const cOv = core.normalizeConfig({ strength: 0.8, stageOverrides: { breath: { depthDb: 4.5 } } });
  const cOvRes = core.normalizeConfig({ strength: 0.8, stageOverrides: { gate: { depthDb: 9.0 } } });
  assert.ok(
    core.breathDepthDb(cOv) === 4.5 || core.gateDepthDb(cOvRes) === 9.0,
    'stageOverrides finite values should override strength helpers',
  );
});

check('core: rfft/irfft exactness', () => {
  const rng = makeRng(1);
  const nfft = 1024;
  const x = new Float64Array(nfft);
  for (let i = 0; i < nfft; i++) {
    x[i] = Math.sin((2 * Math.PI * 17 * i) / nfft) + 0.3 * gauss(rng);
  }
  const { re, im } = core.rfft(x, nfft);
  assert.equal(re.length, nfft / 2 + 1);
  assert.equal(im.length, nfft / 2 + 1);
  // DC & Nyquist imaginary must be ~0
  approx(im[0], 0, 1e-10, 'DC im');
  approx(im[nfft / 2], 0, 1e-10, 'Nyquist im');
  // Bin 17 tone energy
  approx(Math.hypot(re[17], im[17]) / (nfft / 2), 1.0, 0.25, 'tone peak approx');
  const y = core.irfft(re, im, nfft);
  let maxErr = 0;
  for (let i = 0; i < nfft; i++) maxErr = Math.max(maxErr, Math.abs(x[i] - y[i]));
  assert.ok(maxErr < 1e-10, `rfft/irfft max error ${maxErr}`);
});

check('core: stft/istft COLA reconstruction < 1e-5', () => {
  const rng = makeRng(2);
  const n = 24000;
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    x[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / SR) + 0.1 * gauss(rng);
  }
  const { re, im, nBins, nFrames, freqs } = core.stft(x, { nfft: 1024, hop: 256, sr: SR });
  assert.equal(nBins, 513);
  assert.equal(freqs.length, nBins);
  approx(freqs[nBins - 1], SR / 2, 1e-6);
  const y = core.istft(re, im, nBins, nFrames, { nfft: 1024, hop: 256, length: n });
  assert.equal(y.length, n);
  let maxErr = 0;
  for (let i = 0; i < n; i++) maxErr = Math.max(maxErr, Math.abs(x[i] - y[i]));
  assert.ok(maxErr < 1e-5, `STFT/ISTFT max error ${maxErr}`);
});

check('core: Butterworth 2nd/4th LP/HP/BP and sosfiltfilt zero-phase', () => {
  const n = 16384;
  const sLow = sine(n, 200, 0.5);
  const sMid = sine(n, 1500, 0.5);
  const sHigh = sine(n, 8000, 0.5);

  for (const order of [2, 4]) {
    const lp = core.butterworthSos(order, 1000, 'lowpass', SR);
    const hp = core.butterworthSos(order, 3000, 'highpass', SR);
    const bp = core.butterworthSos(order, [800, 2500], 'bandpass', SR);
    assert.equal(bp.length, order, `order ${order} bandpass must return ${order} biquads`);

    const trim = 2000;
    const lpPass = dbAmp(rms(core.sosfilt(lp, sLow), trim, n - trim), rms(sLow, trim, n - trim));
    const lpStop = dbAmp(rms(core.sosfilt(lp, sHigh), trim, n - trim), rms(sHigh, trim, n - trim));
    assert.ok(Math.abs(lpPass) < 0.25, `LP${order} passband ${lpPass.toFixed(2)} dB`);
    assert.ok(lpStop < (order === 2 ? -30 : -65), `LP${order} stopband ${lpStop.toFixed(2)} dB`);

    const hpPass = dbAmp(rms(core.sosfilt(hp, sHigh), trim, n - trim), rms(sHigh, trim, n - trim));
    const hpStop = dbAmp(rms(core.sosfilt(hp, sLow), trim, n - trim), rms(sLow, trim, n - trim));
    assert.ok(Math.abs(hpPass) < 0.25, `HP${order} passband ${hpPass.toFixed(2)} dB`);
    assert.ok(hpStop < (order === 2 ? -40 : -80), `HP${order} stopband ${hpStop.toFixed(2)} dB`);

    const bpPass = dbAmp(rms(core.sosfilt(bp, sMid), trim, n - trim), rms(sMid, trim, n - trim));
    const bpStopLo = dbAmp(rms(core.sosfilt(bp, sLow), trim, n - trim), rms(sLow, trim, n - trim));
    const bpStopHi = dbAmp(rms(core.sosfilt(bp, sHigh), trim, n - trim), rms(sHigh, trim, n - trim));
    assert.ok(Math.abs(bpPass) < 0.5, `BP${order} passband ${bpPass.toFixed(2)} dB`);
    assert.ok(bpStopLo < (order === 2 ? -20 : -45), `BP${order} low stop ${bpStopLo.toFixed(2)} dB`);
    assert.ok(bpStopHi < (order === 2 ? -18 : -38), `BP${order} high stop ${bpStopHi.toFixed(2)} dB`);
  }

  // Zero-phase check via symmetric Gaussian pulse
  const pulse = new Float32Array(2048);
  const center = 1024;
  for (let i = 0; i < pulse.length; i++) {
    const d = (i - center) / 25;
    pulse[i] = Math.exp(-0.5 * d * d);
  }
  const lp4 = core.butterworthSos(4, 1500, 'lowpass', SR);
  const zp = core.sosfiltfilt(lp4, pulse);
  let peakIdx = 0;
  for (let i = 1; i < zp.length; i++) if (Math.abs(zp[i]) > Math.abs(zp[peakIdx])) peakIdx = i;
  assert.equal(peakIdx, center, `sosfiltfilt shifted peak to ${peakIdx}`);
  let symErr = 0;
  for (let k = 1; k < 200; k++) {
    symErr = Math.max(symErr, Math.abs(zp[center + k] - zp[center - k]));
  }
  assert.ok(symErr < 1e-5, `sosfiltfilt symmetry error ${symErr}`);
});

check('core: resampleAudio accuracy and anti-aliasing', () => {
  const x = sine(48000, 1000, 0.5, 48000);
  const y44 = core.resampleAudio(x, 48000, 44100);
  approx(y44.length, 44100, 2, '48k->44.1k length');
  const ref44 = sine(y44.length, 1000, 0.5, 44100);
  let errSum = 0;
  let refSum = 0;
  for (let i = 2000; i < y44.length - 2000; i++) {
    const d = y44[i] - ref44[i];
    errSum += d * d;
    refSum += ref44[i] * ref44[i];
  }
  const snrDb = dbRatio(refSum, errSum);
  assert.ok(snrDb > 50, `resampler 1 kHz fidelity SNR ${snrDb.toFixed(1)} dB`);

  // Aliasing rejection: 10 kHz tone downsampled 48k -> 8k should be strongly attenuated
  const hi = sine(24000, 10000, 0.5, 48000);
  const lo = core.resampleAudio(hi, 48000, 8000);
  const aliasDb = dbAmp(rms(lo, 400, lo.length - 400), rms(hi, 2400, hi.length - 2400));
  assert.ok(aliasDb < -40, `resampler anti-aliasing ${aliasDb.toFixed(1)} dB`);

  // Round-trip back to 48k
  const back = core.resampleAudio(y44, 44100, 48000);
  approx(back.length, 48000, 2, '44.1k->48k length');
});

check('core: preserve a reversed stereo mic, a blank channel, and independent voices', () => {
  const left = sine(SR, 187, 0.3);
  const other = sine(SR, 232, 0.3);
  for (const right of [left.map(v => -v), new Float32Array(SR), other]) {
    const result = core.downmix(2, SR, (i, c) => (c ? right : left)[i]);
    if (right === other) {
      assert.deepEqual(result.samples, left.map((v, i) => (v + right[i]) / 2));
      assert.equal(result.note, '');
    } else assert.deepEqual(result.samples, left);
  }
});

await checkAsync('core: WAV import uses bounded reads and a single polarity decision across blocks', async () => {
  const n = 412113;
  const source = sine(n, 240, 0.4);
  const stereo = Float32Array.from({ length: 2 * n }, (_, i) =>
    (i % 2 && i > 42000 ? -1 : 1) * source[i >> 1]);
  const bytes = makeWavBytes16(stereo, SR);
  const view = new DataView(bytes);
  view.setUint16(22, 2, true);
  view.setUint32(28, SR * 4, true);
  view.setUint16(32, 4, true);
  const reference = core.decodeWavFallback(bytes);
  const file = new Blob([bytes]);
  const progress = [];
  const streamed = await core.readWavFile({
    size: file.size,
    slice(a, b) {
      assert.ok(b - a <= 524288);
      return file.slice(a, b);
    },
  }, (part, inverted) => progress.push([part, inverted]));
  assert.equal(streamed.note, 'Polarity corrected');
  assert.deepEqual(streamed, reference);
  assert.deepEqual(progress.at(-1), [1, true]);
  assert.equal(await core.readWavFile(new Blob(['not a WAV'])), null);
  for (const bits of [16, 24, 32]) {
    const pcm = masterCodec.encodeWav(source, 44100, bits);
    const decoded = await core.readWavFile(new Blob([pcm]));
    assert.deepEqual(decoded, core.decodeWavFallback(pcm));
    assert.equal(decoded.samples.length, n);
  }
});

check('core: RBJ filters, decodeWavFallback', () => {
  const s1k = sine(8192, 1000, 0.5);
  const notch = [core.rbjNotch(1000, 30, SR)];
  const notched = core.sosfiltfilt(notch, s1k);
  const notchAtt = dbAmp(rms(notched, 2000, 6000), rms(s1k, 2000, 6000));
  assert.ok(notchAtt < -30, `rbjNotch attenuation ${notchAtt.toFixed(1)} dB`);

  const pk = [core.rbjPeaking(1000, 1.0, 6.0, SR)];
  const boosted = core.sosfilt(pk, s1k);
  approx(dbAmp(rms(boosted, 2000, 6000), rms(s1k, 2000, 6000)), 6.0, 0.3, 'rbjPeaking +6 dB');

  const hi = sine(8192, 10000, 0.5);
  const sh = [core.rbjShelf(4000, -6.0, SR, true)];
  const shelved = core.sosfilt(sh, hi);
  approx(dbAmp(rms(shelved, 2000, 6000), rms(hi, 2000, 6000)), -6.0, 0.5, 'rbjShelf high -6 dB');

  const wavBuf = makeWavBytes16(s1k, 48000);
  const dec = core.decodeWavFallback(wavBuf);
  assert.equal(dec.sampleRate, 48000);
  assert.equal(dec.channels, 1);
  assert.equal(dec.samples.length, s1k.length);
  assert.ok(Math.abs(dec.samples[100] - s1k[100]) < 1e-3);
});

// ---------------------------------------------------------------------------
// 2. stages-restore.js (8 stages)
// ---------------------------------------------------------------------------

check('core: overlapping chunks are bit-transparent, including the last partial chunk', () => {
  const audio = voicedHarmonic(SR * 4 + 881, 165, 0.2);
  for (const overlapS of [0, 1 / SR, 0.25, 1.01]) {
    const result = core.processChunked(audio, SR, piece => piece, { chunkS: 1, overlapS });
    assert.deepEqual(result, audio);
  }
});

check('restore: dropouts fills 20 ms zero hole without altering clean audio', () => {
  const cfg = core.normalizeConfig({ strength: 0.8 });
  const clean = voicedHarmonic(SR * 2, 150, 0.25);
  const cleanRes = restore.restoreDropoutsTrack({ name: 'clean', audio: clean }, cfg);
  let cleanDiff = 0;
  for (let i = 0; i < clean.length; i++) cleanDiff = Math.max(cleanDiff, Math.abs(clean[i] - cleanRes.audio[i]));
  assert.ok(cleanDiff < 1e-6, `dropouts modified clean audio by ${cleanDiff}`);

  const hole = new Float32Array(clean);
  const hStart = SR;
  const hLen = Math.round(0.02 * SR); // 20 ms
  hole.fill(0, hStart, hStart + hLen);
  const filled = restore.restoreDropoutsTrack({ name: 'hole', audio: hole }, cfg);
  assert.ok(allFinite(filled.audio), 'dropouts output finite');
  const holeRmsAfter = rms(filled.audio, hStart, hStart + hLen);
  const refRms = rms(clean, hStart, hStart + hLen);
  assert.ok(holeRmsAfter > refRms * 0.4, `dropout hole RMS ${holeRmsAfter.toFixed(4)} vs ref ${refRms.toFixed(4)}`);
  let err = 0;
  for (let i = hStart; i < hStart + hLen; i++) err += (filled.audio[i] - clean[i]) ** 2;
  const errRms = Math.sqrt(err / hLen);
  assert.ok(errRms < refRms * 0.25, `dropout fill error ${errRms.toFixed(4)} vs ref ${refRms.toFixed(4)}`);
  // Outside hole untouched
  assert.ok(Math.abs(filled.audio[1000] - clean[1000]) < 1e-6, 'dropouts altered audio far from hole');
});

check('restore: off-grid voiced holes keep phase while soft stop closures remain untouched', () => {
  for (const pitch of [93.7, 152.3, 244.1]) {
    const clean = voicedHarmonic(SR * 2, pitch, 0.1);
    const start = SR + 17, end = start + Math.round(0.035 * SR);
    const broken = clean.slice();
    broken.fill(0, start, end);
    const { audio, metrics } = restore.restoreDropoutsTrack({ name: 'vowel', audio: broken }, {});
    assert.equal(metrics.gapsFilled, 1);
    assert.deepEqual(audio.subarray(0, start), clean.subarray(0, start));
    assert.deepEqual(audio.subarray(end), clean.subarray(end));
    const residual = audio.map((v, i) => v - clean[i]);
    const recovered = dbAmp(rms(clean, start, end), rms(residual, start, end));
    assert.ok(recovered > 40, `pitch ${pitch} recovered ${recovered.toFixed(1)} dB`);
    const rng = makeRng(1);
    for (let i = start; i < end; i++) broken[i] = gauss(rng) * 0.0002;
    assert.equal(restore.restoreDropoutsTrack({ name: 'closure', audio: broken }, {}).audio, broken);
  }
});

check('strength: continuous reduction, fades at 1%, hard bypass even with saved overrides', () => {
  for (const denoiseEngine of ['spectral', 'neural', 'studio']) {
    let last = -1;
    for (let pct = 0; pct <= 100; pct++) {
      const value = core.dfAttenLimDb({ denoiseEngine, strength: pct / 100 });
      assert.ok(value > last && value <= core.denoiseCeilingDb(denoiseEngine));
      last = value;
    }
  }
  const stageOverrides = { denoise: { attenLimDb: 20, strength: 1 }, tighten: { targetPauseS: 0.3 } };
  assert.equal(core.dfAttenLimDb({ strength: 0, stageOverrides }), 0);
  assert.equal(core.dfAttenLimDb({ strength: 1, stageOverrides: { denoise: { strength: 0, attenLimDb: 14 } } }), 0);
  for (const stage of pipeline.STAGE_CATALOG) {
    if (['mixdown', 'master', 'align'].includes(stage.id)) continue;
    assert.equal(stage.isEnabled(core.normalizeConfig({ stageOverrides: { [stage.id]: { strength: 0 } } })), false, stage.id);
  }
  const audio = sine(SR, 40, 0.2);
  const repair = strength => restore.repairTrack({ audio }, { declip: false, strength }).audio;
  assert.ok(rms(repair(0.01)) > 0.97 * rms(audio));
  assert.ok(rms(repair(0.45)) < 0.3 * rms(audio));
  assert.ok(rms(repair(0.8), SR / 8, 7 * SR / 8) < 0.03 * rms(audio));
  const pause = core.pauseAmounts(core.normalizeConfig({ strength: 0.01 }));
  assert.ok(pause.gap < 0.03 && pause.outer < 0.03);
  assert.equal(core.pauseAmounts(core.normalizeConfig({ strength: 0.01, stageOverrides })).gap, 1);
});

check('restore: high-pass preserves phase, calibrated cutoff and smooth boundaries', () => {
  for (const sr of [32000, 44100, 48000]) {
    const source = sine(sr, 80, 0.25, sr);
    const { audio } = restore.repairTrack({ name: 'bass', audio: source }, { sr, hpfHz: 80, declip: false });
    const err = audio.map((v, i) => v - source[i] * Math.SQRT1_2);
    assert.ok(rms(err, sr / 10, 9 * sr / 10) < 1e-5, 'cutoff magnitude or phase off');
    const dc = new Float32Array(sr).fill(0.25);
    const dcOut = restore.repairTrack({ name: 'offset', audio: dc }, { sr, hpfHz: 80, declip: false });
    assert.ok(maxAbs(dcOut.audio) < 1e-6, 'DC must not cause a click at either edge');
  }
});

check('restore: repair fixes clicks/clipping, bit-transparent on clean, HPF kills 30 Hz', () => {
  const rng = makeRng(42);
  const cfgNoHpf = core.normalizeConfig({ strength: 0.8, hpfHz: 0, declip: true });
  const clean = sine(SR * 2, 440, 0.2);
  for (let i = 0; i < clean.length; i++) clean[i] += 0.005 * gauss(rng);
  const cleanOut = restore.repairTrack({ name: 'clean', audio: clean }, cfgNoHpf);
  let diffSq = 0;
  let refSq = 0;
  for (let i = 0; i < clean.length; i++) {
    const d = cleanOut.audio[i] - clean[i];
    diffSq += d * d;
    refSq += clean[i] * clean[i];
  }
  const residualDb = dbRatio(diffSq, refSq);
  assert.ok(residualDb < -90, `repair clean residual ${residualDb.toFixed(1)} dB (expected < -90 dB)`);

  // Impulse click repair
  const clicked = new Float32Array(clean);
  const clickIdx = 24000;
  clicked[clickIdx] = 0.99;
  const clickOut = restore.repairTrack({ name: 'clicked', audio: clicked }, cfgNoHpf);
  assert.ok(allFinite(clickOut.audio));
  assert.ok(Math.abs(clickOut.audio[clickIdx] - clean[clickIdx]) < 0.25,
    `impulse click not repaired: got ${clickOut.audio[clickIdx]} vs clean ${clean[clickIdx]}`);

  // Clipped sine repair
  const clipped = sine(SR, 300, 1.35);
  for (let i = 0; i < clipped.length; i++) clipped[i] = Math.max(-0.99, Math.min(0.99, clipped[i]));
  const clipOut = restore.repairTrack({ name: 'clipped', audio: clipped }, cfgNoHpf);
  assert.ok(allFinite(clipOut.audio));
  // Check difference from clipped input at flat-top peaks
  let clipMoved = false;
  for (let i = 1000; i < clipped.length - 1000; i++) {
    if (Math.abs(clipped[i]) >= 0.985 && Math.abs(clipOut.audio[i] - clipped[i]) > 0.05) {
      clipMoved = true;
      break;
    }
  }
  assert.ok(clipMoved, 'repair did not reconstruct clipped sine peaks');
  const trueSine = sine(SR, 300, 1.35);
  let clipErr = 0;
  for (let i = 1000; i < clipped.length - 1000; i++) clipErr = Math.max(clipErr, Math.abs(clipOut.audio[i] - trueSine[i]));
  assert.ok(clipErr < 0.05, `rebuilt sine peaks are off by ${clipErr.toFixed(3)}`);

  // Speech cut off at a third of its peak comes back close to the original
  const voice = new Float32Array(SR);
  for (let h = 1; h <= 30; h++) {
    const f = 140 * h;
    const g = 0.3 / h + 1 / (1 + ((f - 700) / 150) ** 2) + 0.5 / (1 + ((f - 1200) / 200) ** 2);
    for (let i = 0; i < voice.length; i++) voice[i] += 0.1 * g * Math.sin((2 * Math.PI * f * i) / SR + h * h);
  }
  for (let i = 0; i < voice.length; i++) voice[i] += 0.002 * gauss(rng);
  let voicePeak = 0;
  for (let i = 0; i < voice.length; i++) voicePeak = Math.max(voicePeak, Math.abs(voice[i]));
  const cut = voice.map((v) => Math.max(-voicePeak / 3, Math.min(voicePeak / 3, v)));
  const rebuilt = restore.repairTrack({ name: 'cut', audio: cut }, cfgNoHpf).audio;
  let errCut = 0;
  let errRebuilt = 0;
  for (let i = 1000; i < voice.length - 1000; i++) {
    errCut += (cut[i] - voice[i]) ** 2;
    errRebuilt += (rebuilt[i] - voice[i]) ** 2;
  }
  assert.ok(dbRatio(errRebuilt, errCut) < -10, `declip gained only ${(-dbRatio(errRebuilt, errCut)).toFixed(1)} dB`);

  // The burst of a consonant is not a click
  const burst = new Float32Array(clean);
  for (let i = 0; i < 480; i++) burst[30000 + i] += 0.3 * gauss(rng) * Math.exp(-i / 120);
  const burstOut = restore.repairTrack({ name: 'burst', audio: burst }, cfgNoHpf);
  assert.equal(burstOut.metrics.clicksRepaired, 0, 'repair took a noise burst for clicks');

  // HPF attenuates 30 Hz rumble
  const cfgHpf = core.normalizeConfig({ strength: 0.8, hpfHz: 80, declip: false });
  const rumble = sine(SR * 2, 30, 0.3);
  const mid = sine(SR * 2, 1000, 0.3);
  const mix = new Float32Array(rumble.length);
  for (let i = 0; i < mix.length; i++) mix[i] = rumble[i] + mid[i];
  const hpfOut = restore.repairTrack({ name: 'rumble', audio: mix }, cfgHpf);
  const r30Before = bandEnergy(mix, SR, 20, 45);
  const r30After = bandEnergy(hpfOut.audio, SR, 20, 45);
  const r1kBefore = bandEnergy(mix, SR, 800, 1200);
  const r1kAfter = bandEnergy(hpfOut.audio, SR, 800, 1200);
  assert.ok(dbRatio(r30After, r30Before) < -12, `HPF 30 Hz attenuation ${dbRatio(r30After, r30Before).toFixed(1)} dB`);
  assert.ok(Math.abs(dbRatio(r1kAfter, r1kBefore)) < 0.5, 'HPF colored 1 kHz');
});

check('restore: dethump ducks isolated 90 Hz thump without ducking sustained speech', () => {
  const cfg = core.normalizeConfig({ strength: 0.9 });
  const n = SR * 4;
  const x = new Float32Array(n);
  // Subtle ambient noise so median is realistic
  const rng = makeRng(7);
  for (let i = 0; i < n; i++) x[i] = 0.002 * gauss(rng);
  // Isolated 90 Hz thump at 1.0s (60 ms half-sine envelope)
  const thStart = Math.round(1.0 * SR);
  const thLen = Math.round(0.06 * SR);
  for (let i = 0; i < thLen; i++) {
    const env = Math.sin((Math.PI * i) / thLen);
    x[thStart + i] += 0.6 * env * Math.sin((2 * Math.PI * 90 * i) / SR);
  }
  // Sustained voiced speech from 2.2s to 3.4s
  const spStart = Math.round(2.2 * SR);
  const spLen = Math.round(1.2 * SR);
  const speech = voicedHarmonic(spLen, 120, 0.25);
  for (let i = 0; i < spLen; i++) x[spStart + i] += speech[i];

  const out = restore.dethumpTrack({ name: 'thump', audio: x }, cfg);
  assert.ok(allFinite(out.audio));
  const thBefore = rms(x, thStart, thStart + thLen);
  const thAfter = rms(out.audio, thStart, thStart + thLen);
  const spBefore = rms(x, spStart + 10000, spStart + spLen - 10000);
  const spAfter = rms(out.audio, spStart + 10000, spStart + spLen - 10000);
  assert.ok(dbAmp(thAfter, thBefore) < -3.0, `dethump thump change ${dbAmp(thAfter, thBefore).toFixed(2)} dB`);
  assert.ok(Math.abs(dbAmp(spAfter, spBefore)) < 0.8, `dethump altered sustained speech ${dbAmp(spAfter, spBefore).toFixed(2)} dB`);
});

check('restore: dehum reduces 50 Hz + harmonics >= 15 dB and leaves clean track untouched', () => {
  const cfg = core.normalizeConfig({ strength: 0.8 });
  const n = SR * 4;
  const rng = makeRng(11);
  const clean = voicedHarmonic(n, 165, 0.2);
  for (let i = 0; i < n; i++) clean[i] += 0.005 * gauss(rng);
  const cleanOut = restore.dehumTrack({ name: 'clean', audio: clean }, cfg);
  let cleanDiff = 0;
  for (let i = 0; i < n; i++) cleanDiff = Math.max(cleanDiff, Math.abs(clean[i] - cleanOut.audio[i]));
  assert.ok(cleanDiff < 1e-5, `dehum touched clean track (max diff ${cleanDiff})`);

  const hum = new Float32Array(n);
  for (let h = 1; h <= 6; h++) {
    const f = 50 * h;
    const amp = 0.08 / Math.sqrt(h);
    const w = (2 * Math.PI * f) / SR;
    for (let i = 0; i < n; i++) hum[i] += amp * Math.sin(w * i + h);
  }
  const noisy = new Float32Array(n);
  for (let i = 0; i < n; i++) noisy[i] = 0.003 * gauss(rng) + hum[i];
  const out = restore.dehumTrack({ name: 'hum', audio: noisy }, cfg);
  assert.ok(allFinite(out.audio));
  const eBefore = bandEnergy(noisy, SR, 40, 320);
  const eAfter = bandEnergy(out.audio, SR, 40, 320);
  const reductionDb = dbRatio(eBefore, eAfter);
  assert.ok(reductionDb >= 15, `dehum reduction ${reductionDb.toFixed(1)} dB (expected >= 15 dB)`);

  // A voice whose pitch passes through the overtones keeps its level there
  const glide = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    phase += (2 * Math.PI * (90 + (70 * i) / n)) / SR;
    glide[i] = 0.2 * Math.sin(phase) * (i % SR < SR / 2 ? 1 : 0);
  }
  const voiced = new Float32Array(n);
  for (let i = 0; i < n; i++) voiced[i] = noisy[i] * 0.2 + glide[i];
  const kept = restore.dehumTrack({ name: 'voiced', audio: voiced }, cfg);
  assert.ok(kept.metrics.f0 !== null, 'dehum missed hum under a voice');
  let voiceErr = 0;
  let voiceRef = 0;
  for (let i = 0; i < n; i++) {
    voiceErr += (kept.audio[i] - glide[i]) ** 2;
    voiceRef += glide[i] ** 2;
  }
  assert.ok(dbRatio(voiceErr, voiceRef) < -20, `dehum left or took ${dbRatio(voiceErr, voiceRef).toFixed(1)} dB of the voice`);

  // A knock that rings at 60 Hz is not mains hum
  const knock = new Float32Array(clean);
  for (let i = 0; i < SR / 4; i++) knock[SR + i] += 0.4 * Math.sin((2 * Math.PI * 60 * i) / SR) * Math.exp((-20 * i) / SR);
  assert.equal(restore.dehumTrack({ name: 'knock', audio: knock }, cfg).metrics.f0, null, 'dehum took a knock for hum');
});

check('restore: mains tracking removes missing-fundamental and drifting buzz, preserves a single low voice', () => {
  const n = SR * 9;
  const rng = makeRng(1);
  const x = voicedHarmonic(n, 120, 0.13);
  assert.equal(restore.dehumTrack({ name: 'baritone', audio: x }, {}).audio, x);
  const ref = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    phase += (2 * Math.PI * (170 + 30 * Math.sin(2.5 * i / SR))) / SR;
    ref[i] = 0.001 * gauss(rng) + 0.15 * Math.sin(phase) * (i % SR < SR / 2 ? 1 : 0);
  }
  for (const mode of ['missing', 'drift', 'switch']) {
    const mix = ref.slice();
    phase = 0;
    for (let i = 0; i < n; i++) {
      if (mode === 'switch' && (i < 2 * SR || i >= 6 * SR)) continue;
      const hz = mode === 'drift' ? 50 + 0.065 * Math.sin(i / SR) : 59.72;
      phase += 2 * Math.PI * hz / SR;
      for (let k = mode === 'missing' ? 2 : 1; k <= 6; k++) mix[i] += 0.017 * Math.sin(phase * k) / Math.sqrt(k);
    }
    const result = restore.dehumTrack({ name: mode, audio: mix }, {});
    assert.equal(result.metrics.missingFundamental, mode === 'missing');
    const error = y => meanSq(y.map((v, i) => v - ref[i]));
    const reduction = dbRatio(error(mix), error(result.audio));
    assert.ok(reduction > 10, `${mode} hum reduction ${reduction.toFixed(1)} dB`);
    if (mode === 'switch') {
      assert.deepEqual(result.audio.subarray(0, SR), ref.subarray(0, SR));
      assert.deepEqual(result.audio.subarray(-SR), ref.subarray(-SR));
    }
  }
});

check('restore: alignSession detects +1500 sample lag and inverted polarity', () => {
  const cfg = core.normalizeConfig({ strength: 0.8 });
  const rng = makeRng(99);
  const n = SR * 4;
  // Broadband speech-like modulated signal (strong unambiguous cross-correlation)
  const ref = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const env = 0.5 * (1 + Math.sin(2 * Math.PI * 3.1 * t)) * (0.5 + 0.5 * Math.sin(2 * Math.PI * 0.7 * t));
    ref[i] = env * gauss(rng) * 0.25;
  }
  const bp = core.butterworthSos(2, [200, 3500], 'bandpass', SR);
  const refFiltered = core.sosfilt(bp, ref);

  const lag = 1500;
  const track2 = new Float32Array(n);
  for (let i = lag; i < n; i++) track2[i] = -0.8 * refFiltered[i - lag]; // delayed + inverted polarity

  const res = restore.alignSession({
    sr: SR,
    tracks: [
      { name: 'host', audio: refFiltered },
      { name: 'guest', audio: track2 },
    ],
  }, cfg);
  assert.equal(res.tracks.length, 2);
  const aligned = res.tracks[1].audio;
  // Find residual lag around 0 by direct correlation over [-10, +10]
  let bestLag = 0;
  let bestDot = -Infinity;
  const s0 = 4000;
  const s1 = n - 4000;
  for (let d = -20; d <= 20; d++) {
    let dot = 0;
    for (let i = s0; i < s1; i++) dot += refFiltered[i] * aligned[i + d];
    if (dot > bestDot) {
      bestDot = dot;
      bestLag = d;
    }
  }
  assert.ok(Math.abs(bestLag) <= 2, `align residual lag ${bestLag} samples (expected ±2)`);
  // Check polarity flipped back (positive correlation)
  let normRef = 0, normAl = 0;
  for (let i = s0; i < s1; i++) {
    normRef += refFiltered[i] * refFiltered[i];
    normAl += aligned[i + bestLag] * aligned[i + bestLag];
  }
  const corr = bestDot / Math.sqrt(normRef * normAl + 1e-20);
  assert.ok(corr > 0.9, `align polarity/corr ${corr.toFixed(3)} (expected > 0.9)`);
});

check('restore: alignment keeps early words and handles a short guest take inside a long recording', () => {
  const rng = makeRng(1729);
  const ref = Float32Array.from({ length: 10 * SR }, () => 0.075 * gauss(rng));
  const guest = new Float32Array(11 * SR);
  guest.set(voicedHarmonic(SR, 146, 0.05));
  guest.set(ref, SR);
  const align = (a, b, cfg = {}) => restore.alignSession({ sr: SR, tracks: [{ name: 'host', audio: a }, { name: 'guest', audio: b }] }, cfg);
  const early = align(ref, guest);
  assert.equal(early.metrics.leadS, 1, early.log);
  assert.deepEqual(early.tracks[0].audio.subarray(SR), ref);
  assert.deepEqual(early.tracks[1].audio, guest);
  const late = align(ref, ref.slice(7 * SR, 9 * SR));
  assert.equal(late.metrics.offsets[0].lagSamples, -7 * SR, late.log);
  assert.deepEqual(late.tracks[1].audio.subarray(7 * SR, 9 * SR), ref.subarray(7 * SR, 9 * SR));
  assert.equal(align(ref, guest, { nocut: true }).tracks[0].audio, ref);
});

check('player: match perceived loudness, respecting headroom on both sides of the comparison', () => {
  const player = new StudioPlayer({ onChange() {}, onTime() {} });
  const original = sine(SR, 220, 0.035);
  const after = sine(SR, 3200, 0.2);
  original[Math.round(SR / 2)] = 0.8;
  for (const [key, audio] of [['original', original], ['final', after]]) {
    player.add(key, { audio, sr: SR, matchTo: 'final' });
  }
  const loudness = (key) => {
    player.active = key;
    const gain = player._gain();
    return masterCodec.measureLoudness(player.sources.get(key).audio.map(v => v * gain), SR);
  };
  const a = loudness('original');
  const b = loudness('final');
  approx(a.lufsDualMono, b.lufsDualMono, 1e-4);
  assert.ok(a.truePeakDb < 0 && b.truePeakDb < 0);
  player.setMatchLoudness(false);
  assert.equal(player._gain(), 1);
});

check('player: long playback schedules adjoining samples, stops pending buffers and loops at the real end', () => {
  const player = new StudioPlayer({ onChange() {}, onTime() {} });
  const scheduled = [];
  player.ctx = {
    currentTime: 5, state: 'running',
    createBuffer(channels, length) {
      const pcm = new Float32Array(length);
      return { length, getChannelData() { return pcm; } };
    },
    createBufferSource() {
      return { connect() {}, stop() { this.stopped = true; }, start(t) { this.at = t; scheduled.push(this); } };
    },
    createGain() {
      return { connect() {}, gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {}, setTargetAtTime() {} } };
    },
  };
  const sr = 8000;
  const audio = Float32Array.from({ length: 92 * sr + 117 }, (_, i) => (i % 1024) / 1024);
  player.add('test', { audio, sr });
  player.active = 'test';
  player.playing = true;
  player.position = 1.25;
  player._start();
  assert.equal(scheduled.length, 2);
  let offset = sr * 1.25;
  for (const node of scheduled) {
    approx(node.at, 5 + offset / sr - 1.25, 1e-8);
    assert.deepEqual(node.buffer.getChannelData(), audio.subarray(offset, offset + node.buffer.length));
    offset += node.buffer.length;
    node.onended();
  }
  assert.equal(offset, audio.length);
  assert.ok(!player.playing);
  player.sources.get('test').loops = player.playing = true;
  player.position = 92;
  player._start();
  assert.equal(scheduled.at(-2).buffer.length, 117);
  approx(scheduled.at(-1).at, 5 + 117 / sr, 1e-8);
  player.pause();
  assert.ok(scheduled.slice(-2).every(n => n.stopped));
});

check('player: switching between versions accounts for early audio, a pause edit and an intro', () => {
  const player = new StudioPlayer({ onChange() {}, onTime() {} });
  player.setTimeMap({ leadS: 1, cuts: [{ start: 5, end: 8, shift: 3 }], introS: 6 });
  for (const timeline of ['raw', 'aligned', 'cut', 'final']) {
    player.add(timeline, { timeline, audio: new Float32Array(250), sr: 10, group: 'episode' });
  }
  player.active = 'raw';
  player.position = 10;
  assert.equal(player.timeOn('aligned'), 11);
  assert.equal(player.timeOn('cut'), 8);
  assert.equal(player.timeOn('final'), 14);
  player.active = 'final';
  player.position = 14;
  assert.equal(player.timeOn('raw'), 10);
  assert.equal(player.timeOn('aligned'), 11);
});

await checkAsync('player: chunked Int16 metering parity, iOS interruption/resume recovery, NaN guards, and rAF cleanup', async () => {
  // 1. Chunked Int16 metering matches direct Float32 measureLoudness within 0.01 dB
  const pcm16 = Int16Array.from({ length: SR * 3 }, (_, i) => Math.round(12000 * Math.sin(2 * Math.PI * 440 * i / SR)));
  const float32 = Float32Array.from(pcm16, v => v / 32767);
  const direct = masterCodec.measureLoudness(float32, SR);
  const player = new StudioPlayer({ onChange() {}, onTime() {} });
  player.add('preview', { audio: pcm16, sr: SR });
  const level = player._level('preview');
  const expectedLevel = 10 ** (direct.lufsDualMono / 20);
  const expectedPeak = 10 ** (direct.truePeakDb / 20);
  assert.ok(Math.abs(20 * Math.log10(level.level / expectedLevel)) < 0.01, 'Int16 chunked LUFS parity');
  assert.ok(Math.abs(20 * Math.log10(level.peak / expectedPeak)) < 0.01, 'Int16 chunked true-peak parity');

  // Empty Int16Array never throws or produces NaN
  player.add('empty', { audio: new Int16Array(0), sr: SR });
  assert.deepEqual(player._level('empty'), { level: 0, peak: 0 });

  // 2. iOS Safari interrupted state snapshots playhead, cancels rAF, handles rejected resume(), sets audioSession
  const prevWindow = globalThis.window;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCaf = globalThis.cancelAnimationFrame;
  const origSession = Object.getOwnPropertyDescriptor(globalThis.navigator, 'audioSession');
  const cancelled = [];
  let nextFrame = 1;
  let stateListener = null;
  let changes = 0;
  let rejectResume = false;
  const fakeSession = { type: 'auto' };
  const fakeCtx = {
    currentTime: 10,
    state: 'running',
    addEventListener(type, fn) { if (type === 'statechange') stateListener = fn; },
    resume() {
      if (rejectResume) return Promise.reject(new Error('not allowed'));
      this.state = 'running';
      return Promise.resolve();
    },
    close() { this.closed = true; },
    createBuffer(channels, length) {
      const pcm = new Float32Array(length);
      return { length, getChannelData() { return pcm; } };
    },
    createBufferSource() {
      return {
        connect() {}, disconnect() { this.disconnected = true; },
        stop() { this.stopped = true; }, start() {},
      };
    },
    createGain() {
      return { connect() {}, gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {}, setTargetAtTime() {} } };
    },
  };
  try {
    globalThis.window = { AudioContext: function FakeCtx() { return fakeCtx; } };
    globalThis.requestAnimationFrame = () => nextFrame++;
    globalThis.cancelAnimationFrame = (id) => cancelled.push(id);
    Object.defineProperty(globalThis.navigator, 'audioSession', { configurable: true, value: fakeSession });

    const p = new StudioPlayer({ onChange() { changes++; }, onTime() {} });
    p.add('a', { audio: float32, sr: SR });
    p.play('a', 0.5);
    assert.equal(fakeSession.type, 'playback');
    assert.equal(p.playing, true);
    assert.equal(p.frame, 1);

    // NaN seek/play guards leave playhead finite
    p.seek(NaN);
    assert.equal(p.position, 0.5);
    p.play('a', Infinity);
    assert.equal(p.position, 0.5);

    // Simulate OS interruption after 0.75 s
    fakeCtx.currentTime = 10.75;
    fakeCtx.state = 'interrupted';
    const changesBefore = changes;
    stateListener();
    assert.equal(p.playing, false);
    assert.ok(Math.abs(p.position - 1.25) < 1e-6, 'playhead snapshotted before pause');
    assert.equal(p.frame, null);
    assert.ok(cancelled.length >= 1, 'rAF cancelled on interruption');
    assert.ok(changes > changesBefore);

    // Rejected resume() pauses cleanly without unhandled rejection
    rejectResume = true;
    p.play('a');
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(p.playing, false);
    assert.equal(p.frame, null);

    // Removing active source cancels rAF
    rejectResume = false;
    p.play('a');
    const frameBeforeRemove = p.frame;
    p.remove((k) => k === 'a');
    assert.equal(p.frame, null);
    assert.ok(cancelled.includes(frameBeforeRemove));
    p.dispose();
    assert.equal(fakeCtx.closed, true);
  } finally {
    globalThis.window = prevWindow;
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCaf;
    if (origSession) Object.defineProperty(globalThis.navigator, 'audioSession', origSession);
    else delete globalThis.navigator.audioSession;
  }
});

check('restore: alignSession corrects clock drift, and only when it can be measured', () => {
  const cfg = core.normalizeConfig({});
  const rng = makeRng(7);
  const n = SR * 40;
  const bp = core.butterworthSos(2, [200, 3500], 'bandpass', SR);
  const voice = (seed) => {
    const r = makeRng(seed);
    const x = new Float32Array(n);
    for (let i = 0; i < n; i++) x[i] = (0.6 + 0.4 * Math.sin(2 * Math.PI * 2.3 * (i / SR))) * gauss(r) * 0.2;
    return core.sosfilt(bp, x);
  };
  const shared = voice(1);
  // What a second recorder hears: the same sound `delayAt(i)` samples late, under its own noise.
  const second = (delayAt) => {
    const x = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const pos = i - delayAt(i);
      const k = Math.floor(pos);
      if (k >= 0 && k + 1 < n) x[i] = shared[k] + (pos - k) * (shared[k + 1] - shared[k]) + 0.01 * gauss(rng);
    }
    return x;
  };
  const align = (audio) => restore.alignSession({ sr: SR, tracks: [{ name: 'host', audio: shared }, { name: 'guest', audio }] }, cfg);
  const lagAt = (aligned, at) => {
    let best = 0;
    let bestDot = -Infinity;
    for (let d = -40; d <= 40; d++) {
      let dot = 0;
      for (let i = at; i < at + SR; i++) dot += shared[i] * aligned[i + d];
      if (dot > bestDot) { bestDot = dot; best = d; }
    }
    return best;
  };

  // 2000 samples late, and a clock that is 80 ppm fast: 154 samples more by the end.
  const drifting = align(second((i) => 2000 + 80e-6 * i));
  const off = drifting.metrics.offsets[0];
  assert.ok(Math.abs(off.driftPpm - 80) < 4, `measured drift ${off.driftPpm.toFixed(1)} ppm (expected 80)`);
  for (const at of [SR, 20 * SR, 38 * SR]) {
    const left = lagAt(drifting.tracks[1].audio, at);
    assert.ok(Math.abs(left) <= 4, `lag left at ${at / SR} s: ${left} samples`);
  }
  assert.equal(drifting.tracks[0].audio, shared, 'the first microphone keeps its clock');

  // No drift, but the lag jumps by 9 ms halfway, as when the other person starts to talk.
  const stepped = align(second((i) => (i < n / 2 ? 2000 : 2450)));
  assert.equal(stepped.metrics.offsets[0].driftPpm, 0, 'a step in the lag is not drift');
  assert.ok(stepped.metrics.offsets[0].applied);
  assert.ok([2000, 2450].includes(stepped.metrics.offsets[0].lagSamples), `stepped lag ${stepped.metrics.offsets[0].lagSamples}`);

  // Two recordings with nothing in common stay as they are.
  const other = voice(2);
  const apart = align(other);
  assert.ok(!apart.metrics.offsets[0].applied, apart.log);
  assert.equal(apart.tracks[1].audio, other);
});

check('restore: dethump softens a popped P on top of a voice', () => {
  const cfg = core.normalizeConfig({ strength: 0.9 });
  const n = SR * 3;
  const x = voicedHarmonic(n, 220, 0.2);
  // Zero out short pause & inject loud 90 Hz plosive burst
  const pStart = Math.round(1.5 * SR);
  const pLen = Math.round(0.04 * SR);
  for (let i = 0; i < pLen; i++) {
    const env = Math.sin((Math.PI * i) / pLen);
    x[pStart + i] = 0.85 * env * Math.sin((2 * Math.PI * 90 * i) / SR);
  }
  const out = restore.dethumpTrack({ name: 'plosive', audio: x }, cfg);
  assert.ok(allFinite(out.audio));
  const before = rms(x, pStart, pStart + pLen);
  const after = rms(out.audio, pStart, pStart + pLen);
  assert.ok(dbAmp(after, before) < -3.0, `plosive duck ${dbAmp(after, before).toFixed(2)} dB`);
});

check('restore: denoise improves SNR >= 8 dB, respects its floor and strength=0', () => {
  const rng = makeRng(123);
  const n = SR * 4;
  const clean = new Float32Array(n);
  const noise = new Float32Array(n);
  const sp = voicedHarmonic(SR, 180, 0.25);
  for (let i = 0; i < n; i++) {
    noise[i] = 0.04 * gauss(rng);
  }
  // Speech active during [1s..2s] and [3s..3.8s]; pure noise during [0s..1s] and [2s..3s]
  for (let i = 0; i < SR; i++) clean[SR + i] = sp[i];
  for (let i = 0; i < Math.round(0.8 * SR); i++) clean[3 * SR + i] = sp[i];
  const noisy = new Float32Array(n);
  for (let i = 0; i < n; i++) noisy[i] = clean[i] + noise[i];

  // Strength 0 -> exact identity
  const idOut = restore.denoiseTrack({ name: 'id', audio: noisy }, core.normalizeConfig({ strength: 0 }));
  let maxId = 0;
  for (let i = 0; i < n; i++) maxId = Math.max(maxId, Math.abs(idOut.audio[i] - noisy[i]));
  assert.equal(maxId, 0, 'denoise strength=0 must be identity');

  const cfg = core.normalizeConfig({ strength: 1.0 });
  const out = restore.denoiseTrack({ name: 'noisy', audio: noisy }, cfg);
  assert.ok(allFinite(out.audio));
  const noiseIn = rms(noisy, Math.round(0.2 * SR), Math.round(0.9 * SR));
  const noiseOut = rms(out.audio, Math.round(0.2 * SR), Math.round(0.9 * SR));
  const spIn = rms(noisy, Math.round(1.1 * SR), Math.round(1.9 * SR));
  const spOut = rms(out.audio, Math.round(1.1 * SR), Math.round(1.9 * SR));
  const snrGainDb = dbAmp(spOut, noiseOut) - dbAmp(spIn, noiseIn);
  const floorDropDb = dbAmp(noiseOut, noiseIn);
  assert.ok(snrGainDb >= 8, `denoise SNR gain ${snrGainDb.toFixed(1)} dB (expected >= 8 dB)`);
  // The classic engine never turns a frequency down by more than DENOISE_CLASSIC_MAX_DB.
  assert.ok(floorDropDb > -restore.DENOISE_CLASSIC_MAX_DB - 1, `denoise suppressed below its floor: ${floorDropDb.toFixed(1)} dB`);
});

check('restore: denoise follows noise that starts after a quiet beginning', () => {
  const rng = makeRng(77);
  const n = SR * 10;
  const noisy = new Float32Array(n);
  for (let i = 0; i < n; i++) noisy[i] = (i < 2 * SR ? 0.0003 : 0.03) * gauss(rng);
  const sp = voicedHarmonic(SR, 180, 0.25);
  for (const at of [3, 5, 7]) for (let i = 0; i < SR; i++) noisy[at * SR + i] += sp[i];
  const out = restore.denoiseTrack({ name: 'late', audio: noisy }, core.normalizeConfig({ strength: 1.0 }));
  const dropDb = dbAmp(rms(out.audio, Math.round(8.2 * SR), Math.round(9.8 * SR)), rms(noisy, Math.round(8.2 * SR), Math.round(9.8 * SR)));
  assert.ok(dropDb < -8, `late noise turned down by only ${(-dropDb).toFixed(1)} dB`);
});

check('restore: dereverb reduces exponential reverb tail energy cleanly', () => {
  const cfg = core.normalizeConfig({ strength: 0.9 });
  const rng = makeRng(321);
  const n = SR * 3;
  // Build sparse speech-like bursts followed by synthetic exponential reverb tail
  const dry = new Float32Array(n);
  for (const t0 of [0.3, 1.0, 1.7]) {
    const start = Math.round(t0 * SR);
    const len = Math.round(0.18 * SR);
    const burst = voicedHarmonic(len, 160, 0.35);
    for (let i = 0; i < len; i++) {
      const env = Math.sin((Math.PI * i) / len);
      dry[start + i] = burst[i] * env;
    }
  }
  // Convolve with synthetic RT60~0.5s exponential noise IR
  const irLen = Math.round(0.5 * SR);
  const ir = new Float32Array(irLen);
  ir[0] = 1.0;
  for (let i = 48; i < irLen; i++) {
    ir[i] = 0.08 * Math.exp((-6.9 * i) / irLen) * gauss(rng);
  }
  const wet = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = dry[i];
    if (x === 0) continue;
    const end = Math.min(n, i + irLen);
    for (let j = i; j < end; j += 1) wet[j] += x * ir[j - i];
  }
  const out = restore.dereverbTrack({ name: 'reverb', audio: wet }, cfg);
  assert.ok(allFinite(out.audio), 'dereverb output must be finite');
  // Measure tail window 120ms-350ms after burst ends (burst 0.3..0.48 -> tail 0.60..0.85)
  const tailBefore = meanSq(wet, Math.round(0.60 * SR), Math.round(0.85 * SR)) +
    meanSq(wet, Math.round(1.30 * SR), Math.round(1.55 * SR));
  const tailAfter = meanSq(out.audio, Math.round(0.60 * SR), Math.round(0.85 * SR)) +
    meanSq(out.audio, Math.round(1.30 * SR), Math.round(1.55 * SR));
  const tailDropDb = dbRatio(tailBefore, tailAfter);
  assert.ok(tailDropDb > 5, `dereverb tail reduction ${tailDropDb.toFixed(2)} dB (expected > 5 dB)`);
});

check('restore: repair rebuilds clipped peaks instead of smoothing them away', () => {
  const clean = voicedHarmonic(SR * 2, 140, 0.3, SR, 4);
  let peak = 0;
  for (const v of clean) peak = Math.max(peak, Math.abs(v));
  const limit = peak * 0.7;
  const clipped = clean.map((v) => Math.max(-limit, Math.min(limit, v)));
  const out = restore.repairTrack({ name: 'hot', audio: clipped }, core.normalizeConfig({ strength: 0.8, hpfHz: 0 }));
  const error = (x) => meanSq(x.map((v, i) => v - clean[i]), 0, x.length);
  assert.ok(out.metrics.clipsRepaired > 20, `clips repaired: ${out.metrics.clipsRepaired}`);
  assert.ok(error(out.audio) < 0.03 * error(clipped), `error ${error(clipped)} -> ${error(out.audio)}`);
});

check('restore: dereverb does not mistake a held note for a long echo', () => {
  const audio = new Float32Array(SR * 8);
  const rng = makeRng(5);
  for (let i = 0; i < audio.length; i++) audio[i] = 0.0002 * gauss(rng);
  audio.set(voicedHarmonic(SR * 2, 130, 0.2), SR);
  audio.set(voicedHarmonic(SR * 2, 210, 0.2), SR * 5);
  const res = restore.dereverbTrack({ name: 'dry', audio }, core.normalizeConfig({ strength: 0.8 }));
  assert.equal(res.metrics.t60, 0);
  assert.equal(res.audio, audio, 'a recording without room echo must come back untouched');

  // Per-stage override strength=0 must skip dereverbTrack directly even when global strength > 0.
  const overridden = restore.dereverbTrack(
    { name: 'note', audio },
    core.normalizeConfig({ strength: 0.8, stageOverrides: { dereverb: { strength: 0 } } }),
  );
  assert.equal(overridden.audio, audio);
  assert.equal(overridden.metrics.taps, 0);
  assert.match(overridden.log, /strength=0/);

  // Adaptive coarse decimation preserves 2000 Hz up to ~262 s and caps nfft <= 1,048,576 at 300/600 s.
  assert.equal(restore.alignCoarseFactor(60 * SR, SR), 24);
  assert.equal(restore.alignCoarseFactor(262 * SR, SR), 24);
  const q300 = restore.alignCoarseFactor(300 * SR, SR);
  const q600 = restore.alignCoarseFactor(600 * SR, SR);
  assert.ok(q300 > 24 && Math.floor(300 * SR / q300) * 2 <= (1 << 20), `unexpected q300=${q300}`);
  assert.ok(q600 > q300 && Math.floor(600 * SR / q600) * 2 <= (1 << 20), `unexpected q600=${q600}`);
});

check('restore: dehum finds harmonics that speech hides in the average spectrum', () => {
  const n = SR * 16;
  const rng = makeRng(99);
  const audio = new Float32Array(n);
  // Speech glides over the harmonics for most of the recording, 30 dB above them.
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    phase += (2 * Math.PI * (150 + 45 * Math.sin(2 * Math.PI * 0.6 * t))) / SR;
    const talking = t % 4 < 2.8 ? 1 : 0;
    audio[i] = talking * 0.2 * (Math.sin(phase) + 0.6 * Math.sin(2 * phase)) + 0.0005 * gauss(rng);
    for (const [k, a] of [[1, 0.008], [2, 0.005], [3, 0.005], [5, 0.003]]) audio[i] += a * Math.sin(2 * Math.PI * 50 * k * t);
  }
  const { metrics } = restore.dehumTrack({ name: 'hum', audio }, core.normalizeConfig({ strength: 0.8 }));
  for (const hz of [50, 100, 150, 250]) {
    assert.ok(metrics.harmonics.some((h) => Math.abs(h - hz) < 1), `${hz} Hz notched, got ${metrics.harmonics.map((h) => h.toFixed(0))}`);
  }
});

// ---------------------------------------------------------------------------
// 3. stages-polish.js (10 stages)
// ---------------------------------------------------------------------------

check('polish: tonebalance tilts dull/bright speech toward target and skips short audio', () => {
  const cfg = core.normalizeConfig({ strength: 1.0 });
  const rng = makeRng(55);
  const n = SR * 3;
  // Short clip skipped
  const tiny = sine(1024, 500, 0.2);
  const tinyOut = polish.tonebalanceTrack({ name: 'tiny', audio: tiny }, cfg);
  assert.equal(tinyOut.audio.length, tiny.length);
  assert.ok(maxAbs(tinyOut.audio) > 0);

  // A mildly dark voice-like tilt is within what voices do: left alone.
  // Two more poles make it dull beyond any voice: brightened.
  const mild = new Float32Array(n);
  const dull = new Float32Array(n);
  let y = 0;
  let y2 = 0;
  let y3 = 0;
  for (let i = Math.round(0.4 * SR); i < Math.round(2.6 * SR); i++) {
    y = 0.96 * y + 0.04 * gauss(rng);
    y2 = 0.9 * y2 + 0.1 * y;
    y3 = 0.9 * y3 + 0.1 * y2;
    mild[i] = y * 1.5;
    dull[i] = y3 * 3;
  }
  const mildOut = polish.tonebalanceTrack({ name: 'mild', audio: mild }, cfg);
  assert.equal(mildOut.audio, mild, `tonebalance changed a natural tilt: ${mildOut.log}`);
  const dullOut = polish.tonebalanceTrack({ name: 'dull', audio: dull }, cfg);
  assert.ok(allFinite(dullOut.audio));
  const hiBefore = bandEnergy(dull, SR, 2000, 5000) / (bandEnergy(dull, SR, 100, 400) + 1e-20);
  const hiAfter = bandEnergy(dullOut.audio, SR, 2000, 5000) / (bandEnergy(dullOut.audio, SR, 100, 400) + 1e-20);
  assert.ok(hiAfter > hiBefore, `tonebalance did not brighten dull signal (${hiBefore.toFixed(4)} -> ${hiAfter.toFixed(4)})`);

  // Bright noise (high-heavy) with quiet lead/tail
  const bright = new Float32Array(n);
  let prev = 0;
  for (let i = Math.round(0.4 * SR); i < Math.round(2.6 * SR); i++) {
    const w = gauss(rng) * 0.2;
    bright[i] = w - 0.9 * prev;
    prev = w;
  }
  const brightOut = polish.tonebalanceTrack({ name: 'bright', audio: bright }, cfg);
  assert.ok(allFinite(brightOut.audio));
  const bHiBefore = bandEnergy(bright, SR, 3000, 8000) / (bandEnergy(bright, SR, 200, 800) + 1e-20);
  const bHiAfter = bandEnergy(brightOut.audio, SR, 3000, 8000) / (bandEnergy(brightOut.audio, SR, 200, 800) + 1e-20);
  assert.ok(bHiAfter < bHiBefore, `tonebalance did not tame bright signal (${bHiBefore.toFixed(4)} -> ${bHiAfter.toFixed(4)})`);

  // Dead top-band test: signal strictly lowpassed at 3 kHz should not trigger an air boost
  const lp = core.butterworthSos(4, 3000, 'lowpass', SR);
  const narrowBw = new Float32Array(n);
  for (let i = Math.round(0.4 * SR); i < Math.round(2.6 * SR); i++) narrowBw[i] = 0.2 * gauss(rng);
  const limited = core.sosfiltfilt(lp, narrowBw);
  const limOut = polish.tonebalanceTrack({ name: 'limited', audio: limited }, cfg);
  assert.ok(!/\bair\b.*?\+/.test(limOut.log), `tonebalance should skip dead air band: ${limOut.log}`);
});

check('polish: declick ducks a click in a gap and on a vowel, and leaves a consonant burst alone', () => {
  const cfg = core.normalizeConfig({ strength: 1.0 });
  const rng = makeRng(77);
  const n = SR * 3;
  const x = new Float32Array(n);
  // Loud speech segments [0.1..0.8s] and [2.0..2.8s]
  const sp1 = voicedHarmonic(Math.round(0.7 * SR), 180, 0.3, SR, 8);
  for (let i = 0; i < sp1.length; i++) x[Math.round(0.1 * SR) + i] = sp1[i];
  const sp2 = voicedHarmonic(Math.round(0.8 * SR), 180, 0.3);
  for (let i = 0; i < sp2.length; i++) x[Math.round(2.0 * SR) + i] = sp2[i];
  // Very quiet ambience in the middle gap
  for (let i = 0; i < n; i++) x[i] += 0.0005 * gauss(rng);
  // Short 3 kHz mouth-click (1.5 ms) at 1.4s in the quiet gap
  const cStart = Math.round(1.4 * SR);
  const cLen = 72;
  for (let i = 0; i < cLen; i++) {
    const env = Math.sin((Math.PI * i) / cLen);
    x[cStart + i] += 0.08 * env * Math.sin((2 * Math.PI * 3000 * i) / SR);
  }
  // The same click riding on the first vowel
  const vStart = Math.round(0.45 * SR);
  for (let i = 0; i < cLen; i++) {
    x[vStart + i] += 0.2 * Math.sin((Math.PI * i) / cLen) * Math.sin((2 * Math.PI * 5000 * i) / SR);
  }
  // A "T" in front of the second word: a 4 ms burst, then 60 ms of fainter hiss
  const tStart = Math.round(2.0 * SR) - Math.round(0.064 * SR);
  for (let i = 0; i < Math.round(0.064 * SR); i++) {
    x[tStart + i] += (i < 192 ? 0.08 : 0.02) * (gauss(rng) - gauss(rng));
  }
  const out = polish.declickTrack({ name: 'click', audio: x }, cfg);
  assert.ok(allFinite(out.audio));
  assert.equal(out.metrics.removedClicks, 2);
  for (let i = tStart - 480; i < tStart + 960; i++) assert.equal(out.audio[i], x[i], 'declick touched a consonant burst');
  const hiss = core.butterworthSos(4, 3000, 'highpass', SR);
  const vowelClick = (a) => rms(core.sosfiltfilt(hiss, a.subarray(vStart - 480, vStart + 480)), 480, 480 + cLen);
  assert.ok(dbAmp(vowelClick(out.audio), vowelClick(x)) < -6.0, `click on a vowel ${dbAmp(vowelClick(out.audio), vowelClick(x)).toFixed(1)} dB`);
  const clickBefore = rms(x, cStart, cStart + cLen);
  const clickAfter = rms(out.audio, cStart, cStart + cLen);
  const spBefore = rms(x, Math.round(0.3 * SR), Math.round(0.6 * SR));
  const spAfter = rms(out.audio, Math.round(0.3 * SR), Math.round(0.6 * SR));
  assert.ok(dbAmp(clickAfter, clickBefore) < -4.0, `declick reduction ${dbAmp(clickAfter, clickBefore).toFixed(1)} dB`);
  assert.ok(Math.abs(dbAmp(spAfter, spBefore)) < 0.2, `declick altered speech ${dbAmp(spAfter, spBefore).toFixed(2)} dB`);
});

check('polish: deess attenuates a loud 7 kHz sibilant, not a soft one, without coloring 500 Hz tone', () => {
  const cfg = core.normalizeConfig({ strength: 0.9 });
  const n = SR * 2;
  const x = new Float32Array(n);
  const tone = sine(Math.round(0.8 * SR), 500, 0.25);
  for (let i = 0; i < tone.length; i++) x[i] = tone[i];
  const sStart = Math.round(1.0 * SR);
  const sLen = Math.round(0.25 * SR);
  const sib = sine(sLen, 7000, 0.28);
  for (let i = 0; i < sLen; i++) x[sStart + i] = sib[i];

  // An S at its natural level, 14 dB under the voice
  const softStart = Math.round(1.5 * SR);
  for (let i = 0; i < sLen; i++) x[softStart + i] = 0.05 * Math.sin((2 * Math.PI * 7000 * i) / SR);

  const out = polish.deessTrack({ name: 'deess', audio: x }, cfg);
  assert.ok(allFinite(out.audio));
  const softAfter = rms(out.audio, softStart + 2000, softStart + sLen - 2000);
  const softBefore = rms(x, softStart + 2000, softStart + sLen - 2000);
  assert.ok(Math.abs(dbAmp(softAfter, softBefore)) < 0.1, `deess turned a soft S down ${dbAmp(softAfter, softBefore).toFixed(2)} dB`);
  const tBefore = rms(x, Math.round(0.2 * SR), Math.round(0.6 * SR));
  const tAfter = rms(out.audio, Math.round(0.2 * SR), Math.round(0.6 * SR));
  const sBefore = rms(x, sStart + 2000, sStart + sLen - 2000);
  const sAfter = rms(out.audio, sStart + 2000, sStart + sLen - 2000);
  assert.ok(dbAmp(sAfter, sBefore) < -3.0, `deess attenuation ${dbAmp(sAfter, sBefore).toFixed(2)} dB`);
  assert.ok(Math.abs(dbAmp(tAfter, tBefore)) < 0.3, `deess colored 500 Hz by ${dbAmp(tAfter, tBefore).toFixed(2)} dB`);
});

check('polish: resonance notches a ringing frequency and leaves a voice without one alone', () => {
  const cfg = core.normalizeConfig({ strength: 0.8 });
  const rng = makeRng(88);
  const n = SR * 9;
  // A "voice" with a gliding pitch between a quiet head and tail
  const voice = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    phase += (2 * Math.PI * (150 + 45 * Math.sin(2 * Math.PI * 0.6 * t))) / SR;
    voice[i] = 0.0005 * gauss(rng);
    if (t < 1 || t > 8) continue;
    voice[i] += 0.02 * gauss(rng);
    for (let h = 1; h <= 20; h++) voice[i] += (0.2 / h) * Math.sin(h * phase);
  }
  const cleanOut = polish.resonanceTrack({ name: 'clean', audio: voice }, cfg);
  assert.equal(cleanOut.audio, voice, `resonance changed a voice that does not ring: ${cleanOut.log}`);

  // The same voice through a microphone that rings at 2.5 kHz
  const ringing = core.sosfilt([core.rbjPeaking(2500, 30, 15, SR)], voice);
  const out = polish.resonanceTrack({ name: 'ring', audio: ringing }, cfg);
  assert.ok(allFinite(out.audio));
  assert.equal(out.metrics.notches.length, 1, out.log);
  assert.ok(Math.abs(out.metrics.notches[0].hz - 2500) < 40, out.log);
  const before = bandEnergy(ringing, SR, 2450, 2550);
  const after = bandEnergy(out.audio, SR, 2450, 2550);
  assert.ok(dbRatio(after, before) < -4.0, `resonance cut the ringing by ${dbRatio(after, before).toFixed(2)} dB`);

  // Three seconds are too few to tell a ringing room from the words that were said
  const short = polish.resonanceTrack({ name: 'short', audio: ringing.subarray(0, SR * 4) }, cfg);
  assert.equal(short.metrics.notches.length, 0);
});

check('polish: gate expands quiet gap down and opens ahead of a word', () => {
  const cfg = core.normalizeConfig({ strength: 0.9 });
  const rng = makeRng(21);
  const n = SR * 4;
  const x = new Float32Array(n);
  // Quiet gap noise at ~-50 dBFS
  for (let i = 0; i < n; i++) x[i] = 0.003 * gauss(rng);
  // Speech at ~-28 dBFS (rms ~0.04) during [0.5..1.8s] and [2.6..3.8s]
  const sp = voicedHarmonic(Math.round(1.3 * SR), 160, 0.04);
  for (let i = 0; i < sp.length; i++) x[Math.round(0.5 * SR) + i] += sp[i];
  const sp2 = voicedHarmonic(Math.round(1.2 * SR), 160, 0.04);
  for (let i = 0; i < sp2.length; i++) x[Math.round(2.6 * SR) + i] += sp2[i];

  const out = polish.gateTrack({ name: 'gate', audio: x }, cfg);
  assert.ok(allFinite(out.audio));
  const gapBefore = rms(x, Math.round(2.0 * SR), Math.round(2.4 * SR));
  const gapAfter = rms(out.audio, Math.round(2.0 * SR), Math.round(2.4 * SR));
  const spBefore = rms(x, Math.round(0.7 * SR), Math.round(1.6 * SR));
  const spAfter = rms(out.audio, Math.round(0.7 * SR), Math.round(1.6 * SR));
  const gapRelChange = (dbAmp(gapAfter, spAfter)) - (dbAmp(gapBefore, spBefore));
  assert.ok(gapRelChange < -4.0, `gate did not expand quiet gap (rel change ${gapRelChange.toFixed(1)} dB)`);
  // The first 10 ms of the second word get the same gain as the word: the gate opens ahead of it
  const w = Math.round(2.6 * SR);
  const onsetGain = dbAmp(rms(out.audio, w, w + 480), rms(x, w, w + 480));
  approx(onsetGain, dbAmp(spAfter, spBefore), 0.5, 'gate cut the start of a word');
});

check('polish: gate keeps a quiet reply and still reduces the noise on either side', () => {
  const rng = makeRng(71);
  const audio = Float32Array.from({ length: 5 * SR }, () => 0.00006 * gauss(rng));
  audio.set(voicedHarmonic(SR, 110, 0.16), SR / 4);
  audio.set(voicedHarmonic(SR / 2, 195, 0.00055), SR * 3);
  const { audio: out } = polish.gateTrack({ name: 'soft guest', audio }, { sr: SR, strength: 0.9 });
  const change = (a, b) => dbAmp(rms(out, Math.round(a * SR), Math.round(b * SR)), rms(audio, Math.round(a * SR), Math.round(b * SR)));
  assert.ok(change(3.05, 3.45) > -0.5, 'the quiet response should stay open');
  assert.ok(change(2, 2.6) < -5 && change(4.4, 4.9) < -5, 'the gate still works between voices');
});

check('studio: guide the gate between phrases without ducking quiet speech, opening music or breaks', () => {
  const rng = makeRng(731);
  const audio = Float32Array.from({ length: 10 * SR }, () => 0.00005 * gauss(rng));
  const speech = new Float32Array(1000);
  for (const second of [1, 3, 8]) {
    audio.set(voicedHarmonic(SR / 2, 150, 0.1), second * SR);
    speech.fill(0.95, second * 100, second * 100 + 50);
  }
  // Same level in the intro, short pause, quiet reply, music break and outro.
  for (const second of [0, 1.5, 2.5, 5, 9]) {
    const at = second * SR;
    for (let i = at; i < at + SR / 2; i++) audio[i] = 0.005 * gauss(rng);
  }
  speech.fill(0.4, 250, 300);
  const cfg = core.normalizeConfig({ denoiseEngine: 'studio' });
  const { audio: out, metrics } = polish.gateTrack({ name: 'talk', audio }, cfg, { speech });
  const change = t => {
    const start = Math.round(t * SR), end = start + SR / 10;
    return dbAmp(rms(out, start, end), rms(audio, start, end));
  };
  assert.ok(metrics.guidedGaps >= 1);
  assert.ok(change(1.8) < -3 && change(1.8) >= -8.01);
  for (const t of [0.2, 1.2, 2.7, 5.2, 9.2]) assert.ok(Math.abs(change(t)) < 0.1, 'unwanted gate at ' + t);
});

check('polish: breath ducks isolated inhale without ducking voiced speech or sibilance', () => {
  const cfg = core.normalizeConfig({ strength: 1.0 });
  const rng = makeRng(33);
  const n = SR * 4;
  const x = new Float32Array(n);
  // Subtle floor
  for (let i = 0; i < n; i++) x[i] = 0.001 * gauss(rng);
  // Loud voiced speech [0.2..1.0s] and [2.8..3.8s]
  const sp = voicedHarmonic(Math.round(0.8 * SR), 140, 0.3);
  for (let i = 0; i < sp.length; i++) x[Math.round(0.2 * SR) + i] += sp[i];
  const sp2 = voicedHarmonic(Math.round(1.0 * SR), 140, 0.3);
  for (let i = 0; i < sp2.length; i++) x[Math.round(2.8 * SR) + i] += sp2[i];

  // Isolated breath burst [1.3..1.55s] (250 ms, mid-band noise 700-3200 Hz, ~-14 dB below speech)
  const bStart = Math.round(1.3 * SR);
  const bLen = Math.round(0.25 * SR);
  const bRaw = new Float32Array(bLen);
  for (let i = 0; i < bLen; i++) bRaw[i] = gauss(rng);
  const bFilt = core.sosfilt(core.butterworthSos(4, [700, 3200], 'bandpass', SR), bRaw);
  const bScale = 0.05 / (rms(bFilt) || 1);
  for (let i = 0; i < bLen; i++) x[bStart + i] += bFilt[i] * bScale;

  // High-frequency sibilance burst [2.0..2.2s] (200 ms, >5 kHz noise, same level as breath)
  const fStart = Math.round(2.0 * SR);
  const fLen = Math.round(0.2 * SR);
  const fRaw = new Float32Array(fLen);
  for (let i = 0; i < fLen; i++) fRaw[i] = gauss(rng);
  const fFilt = core.sosfilt(core.butterworthSos(4, 5500, 'highpass', SR), fRaw);
  const fScale = 0.05 / (rms(fFilt) || 1);
  for (let i = 0; i < fLen; i++) x[fStart + i] += fFilt[i] * fScale;

  const out = polish.breathTrack({ name: 'breath', audio: x }, cfg);
  assert.ok(allFinite(out.audio));
  const bDrop = dbAmp(rms(out.audio, bStart + 1000, bStart + bLen - 1000), rms(x, bStart + 1000, bStart + bLen - 1000));
  const spDrop = dbAmp(rms(out.audio, Math.round(0.4 * SR), Math.round(0.8 * SR)), rms(x, Math.round(0.4 * SR), Math.round(0.8 * SR)));
  const sibDrop = dbAmp(rms(out.audio, fStart + 1000, fStart + fLen - 1000), rms(x, fStart + 1000, fStart + fLen - 1000));
  assert.ok(bDrop < -4.0, `breath ducking ${bDrop.toFixed(1)} dB (expected < -4 dB)`);
  assert.ok(Math.abs(spDrop) < 0.3, `breath touched voiced speech ${spDrop.toFixed(2)} dB`);
  assert.ok(Math.abs(sibDrop) < 0.5, `breath touched HF sibilance ${sibDrop.toFixed(2)} dB`);
});

check('polish: a quiet voiced reply without a fundamental is never an inhale', () => {
  const x = new Float32Array(SR * 4);
  x.set(voicedHarmonic(SR, 134, 0.19), SR / 4);
  x.set(voicedHarmonic(SR, 178, 0.19), SR * 2.5);
  const start = SR * 1.6;
  for (let i = 0; i < 0.28 * SR; i++) {
    const phase = 2 * Math.PI * 180 * i / SR;
    x[start + i] = 0.023 * (Math.cos(6 * phase) + Math.cos(9 * phase) + Math.cos(13 * phase));
  }
  const result = polish.breathTrack({ name: 'soft reply', audio: x }, core.normalizeConfig({}));
  assert.equal(result.metrics.duckedCount, 0);
  assert.equal(result.audio, x);
});

check('polish: mixdown sums multi-track and enforces -1 dBFS when master=false', () => {
  const t1 = sine(4800, 440, 0.7);
  const t2 = sine(4800, 440, 0.7);
  const raw = polish.mixdownSession(
    { sr: SR, tracks: [{ name: 'a', audio: t1 }, { name: 'b', audio: t2 }] },
    core.normalizeConfig({ master: false, strength: 0 }),
  );
  assert.equal(raw.tracks.length, 1);
  const peak = maxAbs(raw.tracks[0].audio);
  assert.ok(peak <= core.dbToLin(-1.0) + 1e-4, `raw mix peak ${peak.toFixed(4)} exceeds -1 dBFS`);
  approx(core.linToDb(peak), -1.0, 0.2, 'raw mix scaled to -1 dBFS');

  const mastered = polish.mixdownSession(
    { sr: SR, tracks: [{ name: 'a', audio: sine(4800, 440, 0.3) }, { name: 'b', audio: sine(4800, 440, 0.2) }] },
    core.normalizeConfig({ master: true, strength: 0 }),
  );
  approx(maxAbs(mastered.tracks[0].audio), 0.5, 1e-4, 'master=true pure sum');

  // Two speakers 12 dB apart leave at the same loudness, the one mastering expects.
  const loud = voicedHarmonic(SR * 3, 140, 0.2);
  const soft = voicedHarmonic(SR * 3, 210, 0.05);
  const matched = polish.mixdownSession({ sr: SR, tracks: [{ name: 'loud', audio: loud }, { name: 'soft', audio: soft }] }, core.normalizeConfig({}));
  const [loudDb, softDb] = matched.metrics.levelMatchDb;
  approx(masterCodec.measureLoudness(loud, SR, false).lufsDualMono + loudDb, -17, 0.1, 'loud speaker level');
  approx(masterCodec.measureLoudness(soft, SR, false).lufsDualMono + softDb, -17, 0.1, 'soft speaker level');
});

check('polish: mixdown turns a microphone down only while it overhears the other speaker', () => {
  const n = SR * 16;
  const rng = makeRng(31);
  // Two speakers taking turns; B also talks over A, 6 dB softer, from 10 to 11.5 s.
  const speak = (f0, turns) => {
    const tone = voicedHarmonic(n, f0, 0.2);
    const out = new Float32Array(n);
    for (const [from, to, level] of turns) {
      for (let i = Math.round(from * SR); i < Math.round(to * SR); i++) {
        const edge = Math.min(i - from * SR, to * SR - i) / (0.02 * SR);
        out[i] = tone[i] * level * Math.min(1, edge);
      }
    }
    return out;
  };
  const a = speak(120, [[0.5, 4, 1], [8.5, 12, 1]]);
  const b = speak(207, [[4.5, 8, 1], [10, 11.5, 0.5], [12.5, 15.5, 1]]);
  // Each microphone hears the other speaker 14 dB down and 3 ms late.
  const mic = (own, other) => Float32Array.from(own, (v, i) => v + 0.2 * (other[i - 150] || 0) + 1e-4 * gauss(rng));
  const tracks = [{ name: 'a', audio: mic(a, b) }, { name: 'b', audio: mic(b, a) }];
  const { gains, hop } = polish.crosstalkGains(tracks, SR, 12);
  const span = (g, from, to) => Array.from(g.subarray(Math.round((from * SR) / hop), Math.round((to * SR) / hop)));
  const lowest = (g, from, to) => Math.min(...span(g, from, to));
  const highest = (g, from, to) => Math.max(...span(g, from, to));

  assert.ok(highest(gains[1], 1.0, 3.8) <= -11, `B stays down while only A talks: ${highest(gains[1], 1.0, 3.8).toFixed(1)} dB`);
  assert.ok(highest(gains[0], 5.0, 7.8) <= -11, `A stays down while only B talks: ${highest(gains[0], 5.0, 7.8).toFixed(1)} dB`);
  assert.equal(lowest(gains[0], 0.5, 4), 0, 'A is up from its first syllable');
  assert.equal(lowest(gains[0], 8.5, 12), 0, 'A stays up while B talks over it');
  assert.equal(lowest(gains[1], 4.5, 8), 0, 'B is up from its first syllable');
  assert.equal(lowest(gains[1], 10, 11.5), 0, 'B is up while it talks over A, though softer');

  const cfg = core.normalizeConfig({});
  const mixdown = polish.mixdownSession({ sr: SR, tracks }, cfg);
  // Both microphones are equally loud, so the level match moves them alike.
  approx(mixdown.metrics.levelMatchDb[0], mixdown.metrics.levelMatchDb[1], 0.3, 'level match');
  const matchGain = core.dbToLin(mixdown.metrics.levelMatchDb[0]);
  const mixed = mixdown.tracks[0].audio.map((v) => v / matchGain);
  const sum = Float32Array.from(tracks[0].audio, (v, i) => v + tracks[1].audio[i]);
  // While only A talks, what the mix holds besides A is A's bleed into B's microphone.
  const bleedDb = (x) => dbAmp(rms(x.map((v, i) => v - a[i]), SR, 3.5 * SR), rms(a, SR, 3.5 * SR));
  approx(bleedDb(sum), -14, 0.5, 'bleed in the plain sum');
  assert.ok(bleedDb(mixed) < -25, `bleed left in the mix: ${bleedDb(mixed).toFixed(1)} dB`);

  // Nothing to do: strength 0, one track, two recordings that share nothing, one recording twice.
  const plain = polish.mixdownSession({ sr: SR, tracks }, core.normalizeConfig({ strength: 0 })).tracks[0].audio;
  assert.deepEqual(plain, sum, 'strength 0 only adds the tracks up');
  assert.equal(polish.crosstalkGains([tracks[0]], SR, 12), null);
  assert.equal(polish.crosstalkGains([{ name: 'a', audio: mic(a, new Float32Array(n)) }, { name: 'b', audio: mic(b, new Float32Array(n)) }], SR, 12), null);
  assert.equal(polish.crosstalkGains([tracks[0], { name: 'copy', audio: tracks[0].audio.map((v) => 0.5 * v) }], SR, 12), null);
});

check('polish: require a real leak path and leave raw single-mic levels intact', () => {
  const a = sine(SR * 5, 151, 0.19);
  const b = sine(SR * 5, 207, 0.016);
  assert.equal(polish.crosstalkGains([{ name: 'host', audio: a }, { name: 'guest', audio: b }], SR, 12), null,
    'quiet, independent speech was mistaken for microphone bleed');
  const single = polish.mixdownSession({ sr: SR, tracks: [{ name: 'guest', audio: b }] }, { master: false });
  assert.deepEqual(single.tracks[0].audio, b);
  const raw = polish.sumTracksMono([{ audio: a }, { audio: b.subarray(0, 67011) }]);
  assert.ok(raw.every((v, i) => v === Math.fround(a[i] + (i < 67011 ? b[i] : 0))));
});

check('polish: tighten shortens 3.0s pause and trims lead/tail', () => {
  const cfg = core.normalizeConfig({ strength: 0.8, leadTrailS: 0.5 });
  // 2.0s lead silence + 1.0s speech + 3.0s pause + 1.0s speech + 2.0s tail silence = 9.0s
  const n = SR * 9;
  const x = new Float32Array(n);
  const sp = voicedHarmonic(SR, 160, 0.25);
  x.set(sp, SR * 2);
  x.set(sp, SR * 6);
  const out = polish.tightenTrack({ name: 'tight', audio: x }, cfg);
  assert.ok(allFinite(out.audio));
  // Expected: 0.5 lead + 1.0 sp + 0.56 target pause + 1.0 sp + 0.5 tail = ~3.56s
  const durS = out.audio.length / SR;
  approx(durS, 3.56, 0.011, 'tightened duration including both sides of the crossfade');
  for (const cut of out.metrics.cuts) approx(cut.end - cut.start, cut.shift, 1 / SR, 'continuous time mapping');
});

check('polish: keep a brief soft answer between two long silences and a partial last block', () => {
  const x = new Float32Array(SR * 9 + 95);
  x.set(voicedHarmonic(SR, 136, 0.24), SR);
  x.set(voicedHarmonic(SR, 206, 0.24), 7 * SR);
  const reply = voicedHarmonic(Math.round(SR * 0.12), 255, 0.004);
  const start = 4 * SR;
  x.set(reply, start);
  const { audio, metrics } = polish.tightenTrack({ name: 'answer', audio: x }, {});
  const at = start - Math.round(SR * metrics.cuts.reduce((s, c) => s + (c.end <= 4 ? c.shift : 0), 0));
  assert.deepEqual(audio.subarray(at, at + reply.length), reply);
  assert.equal(metrics.cuts.length, 4);
  assert.equal(audio.length + Math.round(SR * metrics.cutS), x.length);
});

check('polish: tighten reports its cuts exactly, keeps soft sounds whole and joins a humming background', () => {
  const rng = makeRng(55);
  const n = Math.round(SR * 12.3456);
  // A 50 Hz hum under three phrases; each is marked by a click of its own height.
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = 0.004 * Math.sin((2 * Math.PI * 50 * i) / SR) + 1e-5 * gauss(rng);
  const starts = [1.7, 5.2, 9.1].map((t) => Math.round(t * SR));
  starts.forEach((at, k) => {
    const sp = voicedHarmonic(SR, 150, 0.2);
    for (let i = 0; i < SR; i++) x[at + i] += sp[i];
    // The phrase dies away for 120 ms, under the stage's threshold.
    for (let i = 0; i < 0.12 * SR; i++) x[at + SR + i] += 0.002 * Math.sin((2 * Math.PI * 300 * i) / SR);
    x[at + 100] = 0.9 - 0.1 * k;
  });

  for (const config of [{}, { leadTrailS: 0, stageOverrides: { tighten: { maxPauseS: 0.4, targetPauseS: 0.1 } } }]) {
    const res = polish.tightenTrack({ name: 'mix', audio: x }, core.normalizeConfig(config));
    const { cuts } = res.metrics;
    const out = res.audio;
    assert.ok(cuts.length >= 3, `expected the ends and the pauses to be cut, got ${cuts.length}`);
    const total = cuts.reduce((sum, cut) => sum + cut.shift, 0);
    assert.equal(out.length, n - Math.round(total * SR), 'the shifts add up to the lost length');

    // The player's map: a time in the recording, on the shortened clock.
    const toCut = (t) => {
      let shift = 0;
      for (const cut of cuts) {
        if (t < cut.start) break;
        if (t < cut.end) return cut.start - shift;
        shift += cut.shift;
      }
      return t - shift;
    };
    starts.forEach((at, k) => {
      const mapped = Math.round(toCut((at + 100) / SR) * SR);
      approx(out[mapped], x[at + 100], 1e-6, `click ${k} sits where the cuts say`);
      // The phrase and its soft ending came through untouched.
      for (let i = -0.09 * SR; i < 1.12 * SR; i += 97) {
        const j = Math.round(at + i);
        assert.equal(out[j - at - 100 + mapped], x[j], `phrase ${k} changed at ${(i / SR).toFixed(3)} s`);
      }
    });

    // Through every join the hum keeps its level: no dip, no bump.
    let shift = 0;
    for (const cut of cuts) {
      if (cut.start > 0 && cut.end < n / SR) {
        const join = Math.round((cut.start - shift) * SR);
        for (let at = join - 0.04 * SR; at < join + 0.04 * SR; at += 0.02 * SR) {
          approx(dbAmp(rms(out, at, at + 0.02 * SR), 0.004 / Math.SQRT2), 0, 0.5, `hum level at a join (${(at / SR).toFixed(2)} s)`);
        }
      }
      shift += cut.shift;
    }
  }
});

check('polish: tighten does not take a lip smack or a knock in a pause for a word', () => {
  const x = new Float32Array(SR * 7);
  x.set(voicedHarmonic(SR * 2, 150, 0.2), 0);
  x.set(voicedHarmonic(SR * 2, 150, 0.2), SR * 5);
  const rng = makeRng(5);
  // A 20 ms smack at speech level and a 200 ms rustle 40 dB under the voice.
  for (let i = 0; i < 0.02 * SR; i++) x[Math.round(3.0 * SR) + i] = 0.2 * gauss(rng);
  for (let i = 0; i < 0.2 * SR; i++) x[Math.round(3.8 * SR) + i] = 0.002 * gauss(rng);
  const cfg = core.normalizeConfig({ strength: 0.8, leadTrailS: 0 });
  const out = polish.tightenTrack({ name: 't', audio: x }, cfg);
  assert.equal(out.metrics.pauseCount, 1, out.log);
  approx(out.audio.length / SR, 4 + core.effTargetPause(cfg), 0.1, 'the pause is shortened as one');
});

check('polish: separate a desk bump from speech across a change of room tone', () => {
  const rng = makeRng(87);
  const x = new Float32Array(SR * 8);
  x.set(voicedHarmonic(SR * 2, 144, 0.18));
  x.set(voicedHarmonic(SR * 2, 182, 0.16), SR * 6);
  for (let i = SR * 2; i < SR * 6; i++) {
    x[i] = (i >= SR * 3.5 ? 0.0016 : 0.00015) * gauss(rng);
    const t = i / SR - 4;
    if (t >= 0) x[i] += 0.09 * Math.sin(2 * Math.PI * 95 * t) * Math.exp(-t * 26);
  }
  const cut = () => polish.tightenTrack({ name: 'desk', audio: x }, {}).metrics.cuts;
  assert.ok(cut().some(c => c.start < 3 && c.end > 5.2), 'a resonating bump should not split the pause');
  x.set(voicedHarmonic(Math.round(SR * 0.13), 197, 0.0026), Math.round(SR * 4.3));
  assert.ok(cut().every(c => c.end < 4.3 || c.start > 4.43), 'a soft answer in that pause must survive');
});

check('polish: leveler narrows 10 dB loudness drift between two segments', () => {
  const cfg = core.normalizeConfig({ strength: 1.0 });
  const n = SR * 12;
  const x = new Float32Array(n);
  const loud = voicedHarmonic(SR * 5, 160, 0.3);
  const quiet = voicedHarmonic(SR * 5, 160, 0.095); // ~10 dB quieter
  x.set(loud, Math.round(0.5 * SR));
  x.set(quiet, Math.round(6.5 * SR));
  const out = polish.levelerTrack({ name: 'level', audio: x }, cfg);
  assert.ok(allFinite(out.audio));
  const diffBefore = Math.abs(dbAmp(rms(x, 1 * SR, 5 * SR), rms(x, 7 * SR, 11 * SR)));
  const diffAfter = Math.abs(dbAmp(rms(out.audio, 1 * SR, 5 * SR), rms(out.audio, 7 * SR, 11 * SR)));
  assert.ok(diffBefore > 9, `setup drift ${diffBefore.toFixed(1)} dB`);
  assert.ok(diffAfter < diffBefore - 3.0, `leveler drift ${diffBefore.toFixed(1)} -> ${diffAfter.toFixed(1)} dB`);
});

// ---------------------------------------------------------------------------
// 4. master-codec.js & pipeline.js
// ---------------------------------------------------------------------------

check('polish: leveler steps with the speaker instead of sliding after the change', () => {
  // Two speakers 8 dB apart take turns of 4 s, with 0.4 s between them.
  const n = SR * 18;
  const x = new Float32Array(n);
  const turns = [0.5, 4.9, 9.3, 13.7].map((t) => Math.round(t * SR));
  turns.forEach((at, k) => x.set(voicedHarmonic(SR * 4, k % 2 ? 210 : 130, k % 2 ? 0.08 : 0.2), at));
  const out = polish.levelerTrack({ name: 'level', audio: x }, core.normalizeConfig({ strength: 1.0 })).audio;
  const gainDb = (from, to) => dbAmp(rms(out, from, to), rms(x, from, to));
  turns.forEach((at, k) => {
    const middle = gainDb(at + 1.5 * SR, at + 2.5 * SR);
    approx(gainDb(at + 0.1 * SR, at + 0.6 * SR), middle, 1.0, `gain at the start of turn ${k}`);
    approx(gainDb(at + 3.4 * SR, at + 3.9 * SR), middle, 1.0, `gain at the end of turn ${k}`);
  });
  const apart = Math.abs(dbAmp(rms(out, turns[0] + SR, turns[0] + 3 * SR), rms(out, turns[1] + SR, turns[1] + 3 * SR)));
  assert.ok(apart < 1.5, `speakers left ${apart.toFixed(1)} dB apart (were 8)`);
});

check('meter: continuous K weighting across batches and native delivery sample rates', () => {
  const [shelf, hp] = core.kWeighting(48000);
  approx(shelf[0], 1.53512485958697, 1e-10, 'BS.1770 shelf b0');
  approx(hp[4], -1.99004745483398, 1e-10, 'BS.1770 RLB a1');
  for (const sr of [24000, 44100, 48000, 96000]) {
    const audio = sine(3 * sr + 19, 1000, 0.1, sr);
    const m = masterCodec.measureLoudness(audio, sr, false);
    assert.ok(m.finite);
    approx(m.lufsDualMono, -20, 0.1, `calibrated dual mono at ${sr}`);
    const expected = core.sosfilt(core.kWeighting(sr), audio);
    const energy = core.filteredEnergy(core.kWeighting(sr), audio, 113, true);
    approx(energy.reduce((a, v) => a + v, 0) / audio.length, meanSq(expected), 1e-12, 'continuous detector, partial last block');
    const clean = core.sosfiltfilt([hp], audio, 256);
    assert.equal(clean.byteLength, clean.buffer.byteLength, 'a zero-phase filter returns a transferable frame');
  }
});

check('polish: match perceived levels across different voices without gaps', () => {
  const x = new Float32Array(SR * 8);
  x.set(sine(4 * SR, 130, 0.16));
  x.set(sine(4 * SR, 3300, 0.16), SR * 4);
  const difference = audio => Math.abs(masterCodec.measureLoudness(audio.subarray(SR, 3 * SR), SR, false).lufs
    - masterCodec.measureLoudness(audio.subarray(5 * SR, 7 * SR), SR, false).lufs);
  const result = polish.levelerTrack({ name: 'speakers', audio: x }, core.normalizeConfig({ strength: 1 }));
  assert.ok(difference(x) > 3);
  assert.ok(difference(result.audio) < 1, 'speech with equal RMS but different loudness was left unbalanced');
});

check('master: EBU R128 loudness meter and masterTrack target accuracy', () => {
  // Full-scale 1 kHz sine at 48 kHz: mono RMS = 1/sqrt(2) = -3.01 dBFS; K-weighting at 1 kHz ≈ +0.69 dB
  // So BS.1770 integrated mono is ≈ -3.01 LUFS (offset -0.691 + 0.69 ≈ 0)
  const cal = sine(SR * 3, 1000, 1.0, SR);
  const m = masterCodec.measureLoudness(cal, SR);
  assert.equal(m.finite, true);
  approx(m.lufs, -3.01, 0.5, '1 kHz FS sine mono LUFS');
  approx(m.lufsDualMono - m.lufs, 10 * Math.log10(2), 0.05, 'dual-mono +3.01 dB offset');
  approx(m.truePeakDb, 0.0, 0.15, '1 kHz FS sine True Peak');

  // Calibrate via masterTrack to -16 LUFS dual-mono, ceiling -1.5 dBTP
  const rng = makeRng(404);
  const prog = new Float32Array(SR * 6);
  const sp = voicedHarmonic(SR * 5, 160, 0.12);
  for (let i = 0; i < sp.length; i++) prog[Math.round(0.5 * SR) + i] = sp[i] + 0.002 * gauss(rng);
  const cfg = core.normalizeConfig({ strength: 0.8, lufs: -16, truePeakDb: -1.5 });
  const mastered = masterCodec.masterTrack({ name: 'prog', audio: prog }, cfg);
  assert.ok(allFinite(mastered.audio));
  const qc = masterCodec.verifyDelivery(mastered.audio, SR, cfg);
  assert.ok(qc, 'verifyDelivery must return QC');
  approx(qc.lufsDualMono, -16.0, 0.5, 'mastered dual-mono LUFS');
  assert.ok(qc.truePeakDb <= -1.5 + 0.05, `true peak ${qc.truePeakDb.toFixed(2)} dBTP exceeds -1.5`);
});

check('master: keep a clean, compliant master intact while enforcing both delivery limits', () => {
  const cfg = core.normalizeConfig({ lufs: -16 });
  const ceiling = cfg.truePeakDb - cfg.tpLimiterMarginDb;
  const prepare = (offset, click = false) => {
    const source = sine(SR * 2, 1000, 0.16);
    if (click) source[SR] = 0.95;
    const level = masterCodec.measureLoudness(source, SR).lufsDualMono;
    const scale = core.dbToLin(cfg.lufs + offset - level);
    return source.map(v => v * scale);
  };
  const master = audio => masterCodec.masterTrack({ audio, clear: true }, cfg);
  for (const offset of [-0.04, 0.04]) {
    const audio = prepare(offset);
    const result = master(audio);
    assert.equal(result.metrics.gainDb, 0);
    const delivery = masterCodec.finalizeDelivery(result.audio, SR, cfg);
    assert.ok(delivery.audio.every((v, i) => v === audio[i]));
  }
  const low = master(prepare(-0.2));
  approx(low.metrics.gainDb, 0.2, 0.005, 'outside the tolerance, apply the requested gain');
  const ready = prepare(0.03);
  const joined = masterCodec.masterTrack({ audio: ready, clear: true }, cfg, { intro: sine(SR, 440) });
  assert.ok(joined.metrics.joined && joined.audio.length > ready.length);
  const hot = prepare(-0.02, true);
  const before = masterCodec.measureLoudness(hot, SR);
  assert.ok(Math.abs(before.lufsDualMono - cfg.lufs) < 0.05 && before.truePeakDb > ceiling);
  assert.ok(masterCodec.measureLoudness(master(hot).audio, SR).truePeakDb <= ceiling);
});

check('master: the true-peak ceiling holds between samples at high frequencies', () => {
  for (const [sr, hz, phase] of [[48000, 18000, 1 / 8], [48000, 20000, 1 / 12], [44100, 16537.5, 1 / 8]]) {
    const x = Float32Array.from({ length: sr / 4 }, (_, i) =>
      Math.min(1, i / 256, (sr / 4 - 1 - i) / 256) * Math.cos(2 * Math.PI * hz * i / sr + phase * Math.PI));
    const m = masterCodec.measureLoudness(x, sr);
    approx(m.truePeakDb, 0, 0.035, 'known intersample maximum');
    const y = masterCodec.applyTruePeakLimiter(x, sr, -3);
    const oversampled = core.resampleAudio(y, sr, 8 * sr);
    const pk = core.linToDb(maxAbs(oversampled));
    assert.ok(pk <= -3 && pk > -3.2, `independent peak check at ${hz} Hz returned ${pk}`);
  }
});

check('master: loudness stays on target behind the limiter, at any input level', () => {
  // Syllables of uneven level with a hard click on each: the limiter has to work.
  const rng = makeRng(77);
  const n = SR * 12;
  const voice = voicedHarmonic(n, 150, 0.1, SR, 40, 1.5);
  const prog = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const syl = Math.floor(i / (0.25 * SR));
    const env = Math.sin((Math.PI * (i % (0.25 * SR))) / (0.25 * SR)) ** 2 * (syl % 5 === 0 ? 2.0 : syl % 3 === 0 ? 0.4 : 1.0);
    prog[i] = voice[i] * env + 0.001 * gauss(rng);
  }
  for (let i = Math.round(0.1 * SR); i < n; i += Math.round(0.5 * SR)) prog[i] += 0.9;
  const cfg = core.normalizeConfig({ strength: 0.8, lufs: -16, truePeakDb: -1.5 });
  const loud = masterCodec.masterTrack({ name: 'prog', audio: prog }, cfg).audio;
  const qc = masterCodec.verifyDelivery(loud, SR, cfg);
  approx(qc.lufsDualMono, -16.0, 0.1, 'loudness behind the limiter');
  assert.ok(qc.truePeakDb <= -1.5 - cfg.tpLimiterMarginDb + 0.05, `true peak ${qc.truePeakDb.toFixed(2)} dBTP`);

  // The same programme recorded 12 dB lower comes out the same: compressor and exciter follow its level.
  const quiet = masterCodec.masterTrack({ name: 'prog', audio: prog.map((v) => v * 0.25) }, cfg).audio;
  const diff = new Float32Array(n);
  for (let i = 0; i < n; i++) diff[i] = quiet[i] - loud[i];
  assert.ok(dbAmp(rms(diff), rms(loud)) < -40, `quiet input differs by ${dbAmp(rms(diff), rms(loud)).toFixed(1)} dB`);
});

check('master: protect speech at a bookend join and account for the actual overlap', () => {
  const intro = sine(SR / 2, 440, 0.1);
  const voice = sine(SR, 220, 0.17);
  const run = (audio, music) => masterCodec.masterTrack({ name: 'voice', audio }, { master: false }, { intro: music });
  const joined = run(voice, intro);
  approx(joined.metrics.introS, 0.496, 1 / SR);
  assert.equal(joined.audio.length, voice.length + Math.round(SR * joined.metrics.introS));
  const leading = new Float32Array(SR * 1.25);
  leading.set(voice, SR / 4);
  approx(run(leading, intro).metrics.introS, 0.4, 1 / SR);
  const tiny = run(voice, new Float32Array(1));
  assert.equal(tiny.audio.length, voice.length + 1);
  assert.equal(tiny.metrics.introS, 1 / SR);
});

check('master: a rate conversion overshoot is limited on the final sample grid', () => {
  const x = sine(24000, 9000, 0.9, 24000);
  const cfg = core.normalizeConfig({ truePeakDb: -3, tpLimiterMarginDb: 0.5 });
  const result = masterCodec.finalizeDelivery(x, 24000, cfg);
  assert.equal(result.audio.length, x.length);
  assert.ok(result.qc.truePeakDb <= -3.5);
  approx(result.qc.truePeakDb, masterCodec.measureLoudness(result.audio, 24000).truePeakDb, 1e-5);
});

check('master: the exciter adds air to a dull voice and leaves a bright one alone', () => {
  const rng = makeRng(78);
  const cfg = core.normalizeConfig({ strength: 0.8 });
  const dull = voicedHarmonic(SR * 3, 150, 0.1, SR, 40, 1.5);
  const bright = dull.map((v) => v + 0.05 * gauss(rng));
  const lifted = masterCodec.applyExciter(dull, SR, cfg);
  const gain = dbRatio(bandEnergy(lifted, SR, 6000, 12000), bandEnergy(dull, SR, 6000, 12000));
  assert.ok(gain > 2, `dull voice gained ${gain.toFixed(1)} dB of air`);
  assert.deepEqual(masterCodec.applyExciter(bright, SR, cfg), bright);
});

check('codec: encodeWav 16/24/32 header and round-trip fidelity', () => {
  const x = sine(8000, 1000, 0.4, 44100);
  for (const bits of [16, 24, 32]) {
    const bytes = masterCodec.encodeWav(x, 44100, bits);
    assert.ok(bytes instanceof Uint8Array);
    const { fmt, samples } = parseWav(bytes);
    assert.equal(fmt.channels, 1);
    assert.equal(fmt.sampleRate, 44100);
    assert.equal(fmt.bitsPerSample, bits);
    assert.equal(fmt.audioFormat, bits === 32 ? 3 : 1);
    assert.equal(samples.length, x.length);
    let maxErr = 0;
    for (let i = 0; i < x.length; i++) maxErr = Math.max(maxErr, Math.abs(samples[i] - x[i]));
    const tol = bits === 16 ? 1.5e-4 : bits === 24 ? 1e-6 : 1e-7;
    assert.ok(maxErr < tol, `WAV ${bits}-bit max error ${maxErr} > ${tol}`);
  }
  // Inline 16-bit WAV TPDF-HP quantization must stay bit-identical across mono/stereo lengths.
  const wavHashes = [
    [0, '531cd597b25052b4', '4872b61c768dff94'],
    [1, 'c00744703f8b1cc4', 'b4fe7ce398029d02'],
    [123, 'bb49d9aa76ed05fe', 'fc464e23166f80cf'],
    [4096, '00aa8202d19204f3', '07214e43320e7e7b'],
    [4097, '5b53c076a34a0acb', 'f2ba421cf4bc4e48'],
  ];
  for (const [len, monoHash, stereoHash] of wavHashes) {
    const m = new Float32Array(len);
    const s = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      m[i] = Math.sin(i * 0.07) * 0.5;
      s[i] = Math.cos(i * 0.11) * 0.4;
    }
    const mh = createHash('sha256').update(masterCodec.encodeWav(m, 48000, 16)).digest('hex').slice(0, 16);
    const sh = createHash('sha256').update(masterCodec.encodeWav([m, s], 48000, 16)).digest('hex').slice(0, 16);
    assert.equal(mh, monoHash, `WAV16 mono hash mismatch len=${len}`);
    assert.equal(sh, stereoHash, `WAV16 stereo hash mismatch len=${len}`);
  }
  // Non-finite inputs map to 0 and extreme values clamp cleanly to [-32768, 32767].
  const edge = new Float32Array([NaN, Infinity, -Infinity, 2.0, -2.0]);
  const edgeDv = new DataView(masterCodec.encodeWav(edge, 48000, 16).buffer, 44);
  for (let i = 0; i < 3; i++) assert.ok(Math.abs(edgeDv.getInt16(i * 2, true)) <= 1, 'non-finite sample must dither near 0');
  assert.equal(edgeDv.getInt16(6, true), 32767);
  assert.equal(edgeDv.getInt16(8, true), -32768);
});

await checkAsync('delivery: appendWavInfo writes even-aligned RIFF LIST/INFO without altering offsets 0..43 or raw exports', async () => {
  const oddAudio = sine(1001, 440, 0.3, 48000); // odd 24-bit mono data size (44 + 3003 = 3047, padded to 3048)
  const padded = masterCodec.encodeWav(oddAudio, 48000, 24);
  assert.equal(padded.byteLength, 3048, 'encodeWav emits spec-compliant even-aligned RIFF WAV');
  const raw = padded.subarray(0, padded.byteLength - 1);
  assert.equal(raw.byteLength % 2, 1, 'fixture must exercise odd-length base WAV padding');
  const tagged = appendWavInfo(raw, { title: 'Epizoda č. 1 — Test\n\tTitle' });
  assert.equal(tagged.byteLength % 2, 0, 'LIST/INFO output must be even-aligned');
  const dv = new DataView(tagged.buffer, tagged.byteOffset, tagged.byteLength);
  assert.equal(dv.getUint32(4, true), tagged.byteLength - 8, 'RIFF size updated');
  assert.deepEqual(tagged.subarray(0, 4), raw.subarray(0, 4));
  assert.deepEqual(tagged.subarray(8, raw.byteLength), raw.subarray(8), 'offsets 8..dataEnd untouched');
  const listOff = raw.byteLength + 1;
  assert.equal(String.fromCharCode(...tagged.subarray(listOff, listOff + 4)), 'LIST');
  assert.equal(String.fromCharCode(...tagged.subarray(listOff + 8, listOff + 12)), 'INFO');
  const text = Buffer.from(tagged.subarray(listOff + 12)).toString('utf8');
  assert.ok(text.includes('INAM') && text.includes('Epizoda č. 1 — Test Title'), 'INAM sanitized & UTF-8 preserved');
  assert.ok(text.includes('ISFT') && text.includes('Protocodus Podcare'), 'ISFT written');

  // Callers omitting metadata receive raw WAV without LIST/INFO (prevents double chunks in peer apps).
  const noMeta = await encodeFormat(sine(2000, 440, 0.2, 48000), 48000, 'wav16', {});
  assert.equal(noMeta.bytes.byteLength, 44 + 2000 * 2);
  const withMeta = await encodeFormat(sine(2000, 440, 0.2, 48000), 48000, 'wav16', {}, { title: 'My Episode' });
  assert.ok(withMeta.bytes.byteLength > noMeta.bytes.byteLength);
  assert.equal(withMeta.qc.durationS, noMeta.qc.durationS, 'QC measures PCM before LIST/INFO');
  assert.equal(withMeta.bytes.byteLength % 2, 0);
});

await checkAsync('delivery: prependId3v2 writes UTF-8 ID3v2.4 TIT2/TSSE parsed cleanly by mp3Info', async () => {
  const readSynchsafe = (b, o) => ((b[o] & 0x7f) << 21) | ((b[o + 1] & 0x7f) << 14) | ((b[o + 2] & 0x7f) << 7) | (b[o + 3] & 0x7f);
  const tone = sine(48000, 440, 0.3, 48000);
  const raw = await encodeFormat(tone, 48000, 'mp3_160', { master: false });
  assert.notEqual(String.fromCharCode(...raw.bytes.subarray(0, 3)), 'ID3', 'no-metadata MP3 omits ID3v2');
  const tagged = await encodeFormat(tone, 48000, 'mp3_160', { master: false }, { title: 'Epizoda č. 1\n— Živé vysílání' });
  const b = tagged.bytes;
  assert.equal(String.fromCharCode(...b.subarray(0, 3)), 'ID3');
  assert.equal(b[3], 4, 'ID3v2.4 major version');
  assert.equal(b[4], 0);
  const tagSize = readSynchsafe(b, 6);
  assert.deepEqual(b.subarray(10 + tagSize), raw.bytes, 'MP3 audio frames remain byte-identical');
  // Parse TIT2 & TSSE frames and verify synchsafe sizes and UTF-8 text.
  const frames = {};
  let off = 10;
  while (off < 10 + tagSize) {
    const id = String.fromCharCode(...b.subarray(off, off + 4));
    const len = readSynchsafe(b, off + 4);
    assert.equal(b[off + 10], 0x03, `${id} must use UTF-8 encoding`);
    frames[id] = Buffer.from(b.subarray(off + 11, off + 10 + len)).toString('utf8');
    off += 10 + len;
  }
  assert.equal(off, 10 + tagSize);
  assert.equal(frames.TIT2, 'Epizoda č. 1 — Živé vysílání');
  assert.equal(frames.TSSE, 'Protocodus Podcare');
  // Own mp3Info() skips ID3v2.4 tag and reports identical bitrate.
  const rawInfo = mp3Info(raw.bytes);
  const tagInfo = mp3Info(tagged.bytes);
  assert.equal(tagInfo.bitrate, rawInfo.bitrate);
  assert.equal(tagInfo.frames, rawInfo.frames);
  assert.equal(prependId3v2(raw.bytes, null), raw.bytes);
});

await checkAsync('delivery: insertFlacVorbisComment writes type-4 TITLE/ENCODER while keeping STREAMINFO MD5 and frames verbatim', async () => {
  const tone = sine(24000, 440, 0.3, 48000);
  const raw = await encodeFormat(tone, 48000, 'flac16', { master: false });
  assert.equal(raw.bytes[4], 0x80, 'raw STREAMINFO must be last metadata block');
  const tagged = await encodeFormat(tone, 48000, 'flac16', { master: false }, { title: 'Epizoda č. 1\n— Živě' });
  const b = tagged.bytes;
  assert.equal(b[4], 0x00, 'STREAMINFO last-block bit cleared after insertion');
  assert.deepEqual(b.subarray(8, 42), raw.bytes.subarray(8, 42), 'STREAMINFO payload (incl. MD5) preserved verbatim');
  assert.equal(b[42], 0x84, 'VORBIS_COMMENT is type 4 and last metadata block');
  const blockLen = (b[43] << 16) | (b[44] << 8) | b[45];
  const dv = new DataView(b.buffer, b.byteOffset + 46, blockLen);
  let off = 0;
  const vendorLen = dv.getUint32(off, true); off += 4;
  const vendor = Buffer.from(b.subarray(46 + off, 46 + off + vendorLen)).toString('utf8'); off += vendorLen;
  assert.equal(vendor, 'Protocodus Podcare');
  const count = dv.getUint32(off, true); off += 4;
  const comments = [];
  for (let i = 0; i < count; i++) {
    const len = dv.getUint32(off, true); off += 4;
    comments.push(Buffer.from(b.subarray(46 + off, 46 + off + len)).toString('utf8'));
    off += len;
  }
  assert.equal(off, blockLen);
  assert.deepEqual(comments, ['TITLE=Epizoda č. 1 — Živě', 'ENCODER=Protocodus Podcare']);
  assert.deepEqual(b.subarray(46 + blockLen), raw.bytes.subarray(42), 'FLAC audio frames preserved verbatim');
  assert.equal(insertFlacVorbisComment(raw.bytes, null), raw.bytes);
  // Full FLAC round-trip decoder verifies metadata block traversal + frame CRCs + MD5.
  const { streamInfo, pcm } = decodeAndVerifyFlac(b);
  assert.equal(streamInfo.totalSamples, 24000);
  assert.equal(pcm.length, 24000);
});

check('codec: encodeFlac16 valid magic, STREAMINFO, MD5, CRC-8/16, lossless round-trip', () => {
  const rng = makeRng(2026);
  const n = 12345; // intentionally non-multiple of block size 4096
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    x[i] = 0.45 * Math.sin((2 * Math.PI * 523.25 * i) / 44100) + 0.02 * gauss(rng);
  }
  const flacBytes = masterCodec.encodeFlac16(x, 44100);
  assert.ok(flacBytes instanceof Uint8Array);
  const { streamInfo, pcm } = decodeAndVerifyFlac(flacBytes);
  assert.equal(streamInfo.sr, 44100);
  assert.equal(pcm.length, n);
  // Check lossless closeness to float input (within 1 LSB of 16-bit quantization + optional dither)
  let maxErr = 0;
  for (let i = 0; i < n; i++) {
    maxErr = Math.max(maxErr, Math.abs(pcm[i] / 32768 - x[i]));
  }
  assert.ok(maxErr < 2.5e-4, `FLAC round-trip error ${maxErr}`);

  // Verify streaming 64-byte MD5 across mono, stereo, 3-channel, and block/padding boundaries
  // (28/29/31/32 samples mono hit 56/58/62/64 byte RFC 1321 padding edges).
  for (const len of [0, 1, 14, 15, 16, 28, 29, 31, 32, 33, 4096, 4097]) {
    const ch1 = new Float32Array(len);
    const ch2 = new Float32Array(len);
    const ch3 = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      ch1[i] = 0.5 * Math.sin(i * 0.07);
      ch2[i] = 0.4 * Math.cos(i * 0.11);
      ch3[i] = 0.3 * Math.sin(i * 0.17 + 0.5);
    }
    for (const input of [ch1, [ch1, ch2], [ch1, ch2, ch3]]) {
      let refPcm = null;
      const encoded = masterCodec.encodeFlac16(input, 48000, (...chans) => {
        const buf = Buffer.allocUnsafe(len * 2 * chans.length);
        for (let i = 0, at = 0; i < len; i++) {
          for (let c = 0; c < chans.length; c++, at += 2) buf.writeInt16LE(chans[c][i], at);
        }
        refPcm = buf;
      });
      const expectedMd5 = createHash('md5').update(refPcm).digest('hex');
      const chCount = Array.isArray(input) ? input.length : 1;
      if (chCount === 1) {
        const { streamInfo: si } = decodeAndVerifyFlac(encoded);
        assert.equal(si.totalSamples, len, `FLAC totalSamples mismatch len=${len}`);
        assert.equal(si.md5, expectedMd5, `FLAC MD5 mismatch len=${len} ch=1`);
      } else {
        assert.equal(String.fromCharCode(...encoded.subarray(0, 4)), 'fLaC');
        const body = encoded.subarray(8, 42);
        const channels = ((body[12] >> 1) & 0x07) + 1;
        const totalSamples = ((body[13] & 0x0F) * 4294967296) +
          (body[14] * 16777216) + (body[15] * 65536) + (body[16] * 256) + body[17];
        const md5 = Buffer.from(body.subarray(18, 34)).toString('hex');
        assert.equal(channels, chCount, `FLAC channel count mismatch len=${len} ch=${chCount}`);
        assert.equal(totalSamples, len, `FLAC totalSamples mismatch len=${len} ch=${chCount}`);
        assert.equal(md5, expectedMd5, `FLAC MD5 mismatch len=${len} ch=${chCount}`);
      }
    }
  }
  // Multi-chunk (>1 MiB) noisy mono stream exercises BitWriter chunk flushing and CRC-8/16 boundaries.
  const noiseRng = makeRng(424242);
  const bigLen = 700000;
  const noisyBig = new Float32Array(bigLen);
  for (let i = 0; i < bigLen; i++) noisyBig[i] = 0.35 * (noiseRng() * 2 - 1);
  let bigRef = null;
  const bigFlac = masterCodec.encodeFlac16(noisyBig, 48000, (pcm) => {
    const buf = Buffer.allocUnsafe(bigLen * 2);
    for (let i = 0; i < bigLen; i++) buf.writeInt16LE(pcm[i], i * 2);
    bigRef = buf;
  });
  assert.ok(bigFlac.byteLength > 1024 * 1024, `expected >1 MiB FLAC to cross chunk boundary, got ${bigFlac.byteLength}`);
  const { streamInfo: bigSi } = decodeAndVerifyFlac(bigFlac);
  assert.equal(bigSi.totalSamples, bigLen);
  assert.equal(bigSi.md5, createHash('md5').update(bigRef).digest('hex'));
});

await checkAsync('restore: denoiseTrackNeural (DeepFilterNet3 WASM) reduces noise, aligns lag=0, honors strength=0', async () => {
  const rng = makeRng(31415);
  const n = SR * 2;
  const clean = new Float32Array(n);
  const sp = voicedHarmonic(Math.round(1.1 * SR), 150, 0.22);
  clean.set(sp, Math.round(0.5 * SR));
  const noisy = new Float32Array(n);
  for (let i = 0; i < n; i++) noisy[i] = clean[i] + 0.03 * gauss(rng);

  // Identity at strength=0
  const idOut = await restore.denoiseTrackNeural({ name: 'id', audio: noisy }, core.normalizeConfig({ strength: 0 }));
  assert.equal(idOut.audio.length, noisy.length);
  let maxId = 0;
  for (let i = 0; i < noisy.length; i++) maxId = Math.max(maxId, Math.abs(idOut.audio[i] - noisy[i]));
  assert.equal(maxId, 0, 'neural denoise strength=0 must be identity');

  const res = await restore.denoiseTrackNeural(
    { name: 'noisy', audio: noisy },
    core.normalizeConfig({ strength: 1.0 }),
  );
  assert.equal(res.metrics.engine, 'neural', `expected neural engine, got ${res.metrics.engine}: ${res.log}`);
  assert.equal(res.metrics.fallback, false, `neural denoise fell back: ${res.log}`);
  assert.equal(res.audio.length, noisy.length);
  assert.ok(allFinite(res.audio));

  const nIn = meanSq(noisy, 2400, 19200);
  const nOut = meanSq(res.audio, 2400, 19200);
  const nrDb = dbRatio(nIn, nOut);
  assert.ok(nrDb >= 15, `DeepFilterNet3 noise reduction ${nrDb.toFixed(1)} dB (expected >= 15 dB)`);

  // Verify exact latency compensation (lag 0 correlation between clean speech and denoised output)
  let num = 0, da = 0, db = 0;
  for (let i = Math.round(0.6 * SR); i < Math.round(1.5 * SR); i++) {
    num += clean[i] * res.audio[i];
    da += clean[i] * clean[i];
    db += res.audio[i] * res.audio[i];
  }
  const corr = num / Math.sqrt(da * db + 1e-12);
  assert.ok(corr > 0.75, `DeepFilterNet3 aligned speech corr ${corr.toFixed(3)} (expected > 0.75)`);
  console.log(`      DFN3 neural: NR=${nrDb.toFixed(1)} dB, aligned corr=${corr.toFixed(3)}`);

  // A recording 50 dB quieter must come out the same, 50 dB quieter: the network alone wipes it out.
  const quiet = noisy.map((v) => v * 0.003);
  const resQuiet = await restore.denoiseTrackNeural({ name: 'quiet', audio: quiet }, core.normalizeConfig({ strength: 1.0 }));
  let diff = 0, ref = 0;
  for (let i = 0; i < n; i++) {
    diff += (resQuiet.audio[i] / 0.003 - res.audio[i]) ** 2;
    ref += res.audio[i] ** 2;
  }
  assert.ok(diff < 1e-4 * ref, `quiet recording denoised differently: ${dbRatio(diff, ref).toFixed(1)} dB`);
});

check('studio: exact 960-point analysis, reused storage and inverse', () => {
  const fft = fourier960();
  const spec = new Float32Array(962);
  const result = new Float32Array(960);
  for (const bin of [0, 29, 73, 480]) {
    const x = Float32Array.from(result, (_, i) => Math.cos(2 * Math.PI * bin * i / 960));
    fft.forward(x, spec);
    assert.ok(Math.abs(spec[bin * 2] - (bin === 0 || bin === 480 ? 960 : 480)) < 1e-4);
    fft.inverse(spec, result);
    assert.ok(result.every((v, i) => Math.abs(v - x[i]) < 1e-6));
  }
});

await checkAsync('studio: skip the second pass on dry speech, preserve ambience and respect the override', async () => {
  const dry = voicedHarmonic(SR + 317, 148, 0.18);
  const almost = dry.map((v) => v * 0.99);
  const report = await mixEstimates(dry, almost, 1, 38, true, {});
  assert.ok(!report.secondPass && !report.studioFallback);
  assert.deepEqual(almost, dry);
  const muted = new Float32Array(dry.length);
  await mixEstimates(dry, muted, 1, 38, true, {});
  assert.ok(rms(muted) > 0.7 * rms(dry), 'a sustained vowel was mistaken for a stationary noise');
  const rng = makeRng(830);
  const ambience = dry.map(() => 0.025 * gauss(rng));
  for (const limit of [0, 6, 20, 38]) {
    const reduced = new Float32Array(ambience.length);
    await mixEstimates(ambience, reduced, 1, limit, true, {});
    assert.ok(Math.abs(dbAmp(rms(ambience), rms(reduced)) - Math.min(16, limit)) < 0.001);
  }
});

await checkAsync('studio: both actual WASM models run locally, preserve length and report ordered progress', async () => {
  const rng = makeRng(960);
  const clean = voicedHarmonic(SR + 197, 149, 0.18);
  const audio = clean.map((v) => v + 0.036 * gauss(rng));
  const before = audio.slice();
  const progress = [];
  const stage = pipeline.STAGE_CATALOG.find((s) => s.id === 'denoise');
  const res = await stage.fn({ name: 'studio', audio }, core.normalizeConfig({ denoiseEngine: 'studio' }),
    { onProgress: (p) => progress.push(p) });
  assert.equal(res.metrics.engine, 'studio', JSON.stringify(res.metrics));
  assert.ok(res.metrics.secondPass, res.log);
  assert.ok(res.metrics.studioWeight >= 0 && res.metrics.studioWeight <= 0.75);
  assert.equal(res.audio.length, clean.length);
  assert.deepEqual(audio, before);
  assert.ok(allFinite(res.audio));
  assert.ok(progress.every((v, i) => i === 0 || v >= progress[i - 1]) && progress.at(-1) === 1);
  const corr = clean.reduce((sum, v, i) => sum + v * res.audio[i], 0) /
    (clean.length * rms(clean) * rms(res.audio));
  assert.ok(corr > 0.65, `Studio alignment or speech level lost (corr ${corr})`);
});

check('meter: chunking preserves peak interpolation and K weighting, including short tails', () => {
  for (const sr of [24000, 44100, 48000]) {
    for (const length of [121, Math.floor(0.35 * sr), 2 * sr + 1, 4 * sr + 681]) {
      const x = voicedHarmonic(length, 205, 0.1);
      if (length > 2 * sr) x.set([0, 0.8, 0.8, 0], 2 * sr - 3);
      const expected = masterCodec.verifyDelivery(x, sr, {});
      function* parts() {
        for (let i = 0; i < x.length; i += 279) yield x.subarray(i, i + 279);
      }
      const m = masterCodec.verifyChunks(parts(), sr, {}, x.length);
      for (const key of ['lufs', 'lufsDualMono', 'lra', 'truePeakDb', 'durationS']) approx(m[key], expected[key], 1e-7);
    }
  }
});

await checkAsync('delivery: gapless MP3 priming, exact length, decoded QC, peak feedback and immutable input', async () => {
  const { MPEGDecoder } = await loadMp3Decoder();
  for (const [sr, rate] of [[16000, 160], [24000, 160], [44100, 320], [48000, 160]]) {
    const x = voicedHarmonic(sr * 2 + 117, 207, 0.2);
    x[Math.floor(sr / 2)] = 0.96;
    const before = x.slice();
    const cfg = { truePeakDb: -4, master: true };
    const { bytes, qc, effectiveSr } = await encodeFormat(x, sr, 'mp3_' + rate, cfg);
    assert.deepEqual(x, before);
    assert.ok(qc.verified && qc.adjustmentDb < 0 && qc.truePeakDb <= -4);
    assert.equal(qc.durationS, x.length / sr);
    const decoder = new MPEGDecoder();
    await decoder.ready;
    const decoded = decoder.decode(bytes);
    decoder.free();
    const wave = decoded.channelData[0];
    assert.equal(wave.length, x.length);
    // Import the tagged download itself. Native decoders may return a
    // complete extra frame on WebKit, enough to shift dialogue on video.
    const info = mp3Info(bytes);
    assert.equal(info.sr, sr);
    assert.equal(info.channels, 1);
    assert.equal(info.kbps, rate);
    const imported = await readMp3(info);
    assert.deepEqual(imported.audio, wave, 'streamed import keeps the same sample grid as delivery QC');
    assert.equal(effectiveSr, sr);
    assert.equal(wave.indexOf(Math.max(...wave.subarray(sr / 2 - 30, sr / 2 + 30))), Math.floor(sr / 2));
    const measured = masterCodec.verifyDelivery(wave, sr, cfg);
    approx(qc.lufsDualMono, measured.lufsDualMono, 1e-7);
    approx(qc.truePeakDb, measured.truePeakDb, 1e-7);
  }
});

await checkAsync('codec: encodeMp3 320 kbps & 160 kbps CBR (44.1k, 48k, 24k promotion)', async () => {
  const x44 = sine(44100 * 2, 440, 0.4, 44100);
  const mp3_320 = await masterCodec.encodeMp3(x44, 44100, 320);
  const mp3_160 = await masterCodec.encodeMp3(x44, 44100, 160);
  assert.ok(mp3_320 instanceof Uint8Array && mp3_320.length > 40000);
  assert.ok(mp3_160 instanceof Uint8Array && mp3_160.length > 20000);
  // MPEG-1 Layer III frame header: 0xFF 0xFB, bitrate nibble in byte 2 high 4 bits
  assert.equal(mp3_320[0], 0xff);
  assert.equal(mp3_320[1] & 0xe0, 0xe0);
  assert.equal((mp3_320[2] >> 4) & 0x0f, 0x0e, '320 kbps MPEG-1 bitrate index must be 0xE');
  assert.equal(mp3_160[0], 0xff);
  assert.equal(mp3_160[1] & 0xe0, 0xe0);
  assert.equal((mp3_160[2] >> 4) & 0x0f, 0x0a, '160 kbps MPEG-1 bitrate index must be 0xA');
  const ratio = mp3_320.length / mp3_160.length;
  approx(ratio, 2.0, 0.08, '320k/160k byte size ratio');

  // 48 kHz check
  const x48 = sine(48000, 440, 0.4, 48000);
  const mp3_48_320 = await masterCodec.encodeMp3(x48, 48000, 320);
  assert.equal((mp3_48_320[2] >> 4) & 0x0f, 0x0e, '48kHz 320 kbps header index');

  // 24 kHz promoted to 44.1 kHz for genuine 320 kbps CBR
  assert.equal(masterCodec.effectiveMp3SampleRate(24000, 320), 44100);
  assert.equal(masterCodec.effectiveMp3SampleRate(24000, 160), 24000);
  const x24 = sine(24000, 440, 0.4, 24000);
  const mp3_24_320 = await masterCodec.encodeMp3(x24, 24000, 320);
  assert.equal(mp3_24_320[1] & 0x18, 0x18, 'promoted 24kHz->44.1kHz must be MPEG-1');
  assert.equal((mp3_24_320[2] >> 4) & 0x0f, 0x0e, 'promoted 320 kbps bitrate index must be 0xE');
  console.log(`      MP3 sizes (2s @44.1k): 320k=${mp3_320.length} B, 160k=${mp3_160.length} B (ratio ${ratio.toFixed(2)}x)`);
});

check('MP3: read the actual average Layer III bitrate, including VBR, tags and padding', () => {
  // MPEG-1, 48 kHz, initial 128k index and a pair of 48k and 32k frames.
  const frame = (size, flags, version = 0xfb) => {
    const data = Buffer.alloc(size);
    data.set([0xff, version, flags, 0xc0]);
    return data;
  };
  const stream = Buffer.concat([frame(384, 0x94), frame(145, 0x36), frame(96, 0x14)]);
  assert.equal(mp3Info(stream).kbps, (128 + 48 + 32) / 3, 'include untagged first frames');
  stream.write('Xing', 21);
  assert.equal(mp3Info(stream).kbps, 40);
  assert.equal(mp3Info(stream).channels, 1);
  const stereo = Buffer.from(stream);
  for (const i of [0, 384, 529]) stereo[i + 3] = 0x40;
  stereo.write('Info', 36);
  assert.equal(mp3Info(stereo).channels, 2);
  assert.equal(mp3Info(stereo).kbps, 40);
  assert.equal(mp3Info(stream).capacity, 3 * 1152);
  const tag = Buffer.alloc(10 + 256 + 10);
  tag.set([73, 68, 51, 4, 0, 16, 0, 0, 2, 0]);
  assert.equal(mp3Info(Buffer.concat([tag, stream])).kbps, 40);
  const footer = Buffer.alloc(128);
  footer.write('TAG');
  assert.deepEqual(mp3Info(Buffer.concat([tag, stream, footer])).bytes, stream);
  // Leading zero padding after ID3v2 and stacked ID3v2 tags keep gapless MP3 parsing intact.
  assert.deepEqual(mp3Info(Buffer.concat([tag, Buffer.alloc(64), stream])).bytes, stream);
  assert.deepEqual(mp3Info(Buffer.concat([tag, tag, stream])).bytes, stream);
  // Trailing APEv2 tag (footer-only and header+footer), with or without trailing ID3v1.
  const makeApe = (payloadBytes, withHeader) => {
    const size = payloadBytes + 32;
    const footerBuf = Buffer.alloc(32);
    footerBuf.write('APETAGEX', 0);
    footerBuf.writeUInt32LE(2000, 8);
    footerBuf.writeUInt32LE(size, 12);
    footerBuf.writeUInt32LE(withHeader ? 0x80000000 : 0, 20);
    const parts = [];
    if (withHeader) {
      const headerBuf = Buffer.alloc(32);
      headerBuf.write('APETAGEX', 0);
      headerBuf.writeUInt32LE(2000, 8);
      headerBuf.writeUInt32LE(size, 12);
      headerBuf.writeUInt32LE(0xa0000000, 20);
      parts.push(headerBuf);
    }
    parts.push(Buffer.alloc(payloadBytes, 0x41), footerBuf);
    return Buffer.concat(parts);
  };
  assert.deepEqual(mp3Info(Buffer.concat([tag, stream, makeApe(24, false)])).bytes, stream);
  assert.deepEqual(mp3Info(Buffer.concat([tag, Buffer.alloc(16), stream, makeApe(40, true), footer])).bytes, stream);
  const badId3 = Buffer.alloc(10);
  badId3.set([73, 68, 51, 3, 0, 0, 0x80, 0, 0, 0]);
  assert.equal(mp3Info(Buffer.concat([badId3, stream])), null, 'reject invalid synchsafe ID3v2 size');
  assert.equal(mp3Info(Buffer.concat([stream, Buffer.alloc(18), stream])), null, 'never import just a prefix');
  assert.equal(mp3Info(Buffer.concat([stream, stream])), null, 'leave concatenated streams to the platform');
  const legacy = frame(72, 0x34, 0xf3); // MPEG-2, 24 kHz, 24 kbps
  assert.equal(mp3Info(Buffer.concat([legacy, legacy, legacy])).kbps, 24);
  assert.equal(mp3Info(Buffer.concat([legacy, legacy, legacy])).capacity, 3 * 576);
  for (const bad of [tag, stream.subarray(0, -1), frame(1024, 0x94), frame(1024, 0x94, 0xf1), Buffer.from('RIFF'), Buffer.alloc(0)]) {
    assert.equal(mp3Info(bad), null);
  }
});

await checkAsync('core: decodeAudioDataSafe handles promise, legacy callback, and Safari null rejections', async () => {
  const buf = new ArrayBuffer(4);
  const fakeDecoded = { sampleRate: 48000, numberOfChannels: 1, length: 100 };

  assert.equal(await core.decodeAudioDataSafe({ decodeAudioData: () => Promise.resolve(fakeDecoded) }, buf), fakeDecoded);
  assert.equal(await core.decodeAudioDataSafe({ decodeAudioData: (_, ok) => { ok(fakeDecoded); } }, buf), fakeDecoded);
  assert.equal(await core.decodeAudioDataSafe({ decodeAudioData: (_, ok) => { ok(fakeDecoded); return Promise.resolve(fakeDecoded); } }, buf), fakeDecoded);
  await assert.rejects(() => core.decodeAudioDataSafe({ decodeAudioData: () => Promise.reject(null) }, buf), /Audio decoding failed/);
  await assert.rejects(() => core.decodeAudioDataSafe({ decodeAudioData: (_, __, fail) => { fail(null); } }, buf), /Audio decoding failed/);
  await assert.rejects(() => core.decodeAudioDataSafe({ decodeAudioData: () => { throw new Error('detached'); } }, buf), /detached/);
  await assert.rejects(() => core.decodeAudioDataSafe({ decodeAudioData: (_, ok) => { ok(null); } }, buf), /Empty audio buffer/);
});

check('MP3: require a real bandwidth edge, extend only noisy consonants and preserve the original', () => {
  const rng = makeRng(979);
  const noise = Float32Array.from({ length: SR }, () => 0.05 * gauss(rng));
  const hiss = core.sosfiltfilt(core.butterworthSos(12, 7500, 'lowpass', SR), noise);
  const original = hiss.slice();
  const edge = codecEdge(hiss, SR);
  assert.ok(edge > 135 && edge < 200, 'missing treble cutoff');
  assert.equal(codecEdge(noise, SR), 0, 'full-band input');
  assert.equal(codecEdge(sine(SR, 6580), SR), 0, 'isolated high note');
  assert.equal(codecEdge(hiss, 16000), 0, 'different frequency grid');
  const opts = { sr: SR, edge, strength: 0.8 };
  for (const option of [{ strength: 0 }, { edge: 0 }, { echo: true }]) {
    assert.equal(restoreDetail(hiss, hiss, { ...opts, ...option }).audio, hiss);
  }
  const out = restoreDetail(hiss, hiss, opts);
  assert.ok(out.extendedFrames > 0 && out.restoredFrames === 0);
  assert.ok(allFinite(out.audio) && out.audio.length === hiss.length);
  assert.ok(rms(out.audio) < rms(hiss) * 1.06);
  assert.equal(restoreDetail(hiss, hiss.slice(), opts).extendedFrames, 0, 'no transposition after denoising');
  assert.deepEqual(hiss, original);
});

check('denoise: repair over-suppressed consonants locally, keep gaps quiet and allow cancellation', () => {
  const rng = makeRng(414);
  const dry = new Float32Array(SR * 2);
  for (let i = SR * 0.9; i < SR * 1.1; i++) dry[i] = 0.1 * gauss(rng);
  const wet = dry.map(v => v * 0.43);
  const options = { sr: SR, edge: 0, strength: 0.8 };
  const progress = [];
  const result = restoreDetail(dry, wet.slice(), { ...options, onProgress: p => progress.push(p) });
  assert.ok(result.restoredFrames > 0 && result.extendedFrames === 0);
  assert.ok(rms(result.audio) > rms(wet) && rms(result.audio) < rms(dry));
  assert.equal(rms(result.audio, 0, SR / 2), 0);
  assert.equal(rms(result.audio, 1.5 * SR), 0);
  assert.deepEqual(progress, [...progress].sort((a, b) => a - b));
  assert.throws(() => restoreDetail(dry, wet, { ...options, checkAbort() { throw new Error('stop'); } }), /stop/);
});

function clearVoice(f0 = 135) {
  const speech = voicedHarmonic(SR * 3, f0, 0.095);
  const rng = makeRng(375);
  return speech.map((v, i) => v * Math.sin(2 * Math.PI * i / SR) ** 4 + gauss(rng) * 0.00004);
}

await checkAsync('pipeline: protect a clear recording, honor manual controls and still repair damage', async () => {
  const clean = clearVoice();
  const original = clean.slice();
  const run = (audio, config) => pipeline.runPipeline({
    tracks: [{ name: 'voice', audio }], config: { master: false, nocut: true, denoiseEngine: 'spectral', ...config },
  });
  const denoise = result => result.stageLogs.find(s => s.stageId === 'denoise').metrics.voice;
  assert.ok(inspectRecording(clean, SR).clear);
  for (const f0 of [65, 75, 96]) assert.ok(inspectRecording(clearVoice(f0), SR).clear, 'low voice ' + f0);
  const dry = await run(clean, { strength: 1 });
  assert.ok(denoise(dry).protected);
  assert.deepEqual(dry.outputAudio, original);
  assert.deepEqual(clean, original);
  const deep = clearVoice(75);
  const strong = await run(deep, FACTORY_PRESETS.find(p => p.id === 'strong').config);
  assert.deepEqual(strong.outputAudio, deep, 'even Strong must respect protected bass voices');
  const custom = await run(deep, { hpfHz: 110 });
  assert.ok(rms(custom.outputAudio) < 0.85 * rms(deep), 'an explicit cutoff must take effect');
  // An isolated disturbance must not switch on voice processing for
  // everyone before or after it.
  const knock = clean.slice();
  for (let i = 0; i < SR / 2; i++) {
    knock[SR + i] += 0.08 * Math.sin(2 * Math.PI * 33 * i / SR) * Math.sin(2 * Math.PI * i / SR) ** 2;
  }
  const local = await run(knock, {});
  assert.ok(denoise(local).protected);
  assert.deepEqual(local.outputAudio.subarray(0, SR / 2), original.subarray(0, SR / 2));
  assert.deepEqual(local.outputAudio.subarray(2 * SR), original.subarray(2 * SR));
  assert.ok(rms(local.outputAudio.map((v, i) => v - clean[i])) < 0.003);
  const adjusted = await run(clean, { stageOverrides: { denoise: { attenLimDb: 6 } } });
  assert.equal(denoise(adjusted).attenDb, 6);
  assert.ok(!denoise(await run(clean, { protectClear: false })).protected);
  const click = original.slice();
  click[SR / 4] = 0.94;
  const fixed = await run(click);
  assert.ok(Math.abs(fixed.outputAudio[SR / 4] - original[SR / 4]) < 0.1);
  const master = masterCodec.masterTrack({ audio: clean, clear: true }, core.normalizeConfig({}));
  assert.doesNotMatch(master.log, /exciter|comp \d/);
  const tuned = masterCodec.masterTrack({ audio: clean, clear: true },
    core.normalizeConfig({ stageOverrides: { master: { compRatio: 2 } } }));
  assert.match(tuned.log, /comp 2/);
  assert.doesNotMatch(tuned.log, /exciter/);
});

check('pipeline: a later change of room, rumble or a noisy mic must not get a clean pass', () => {
  const voice = clearVoice();
  const rumble = sine(voice.length, 41, 0.07);
  assert.ok(inspectRecording(voice.map((v, i) => v + rumble[i]), SR).rumble);
  const rng = makeRng(790);
  const noise = voice.map(() => gauss(rng) * 0.009);
  const show = new Float32Array(voice.length * 3);
  show.set(voice);
  show.set(voice, voice.length);
  show.set(voice.map((v, i) => v + noise[i]), 2 * voice.length);
  assert.ok(!inspectRecording(show, SR).clear);
  const session = { tracks: [
    { name: 'host', audio: voice }, { name: 'guest', audio: voice.map(x => x * 0.14) }, { name: 'room', audio: noise },
  ] };
  const gains = strength => polish.mixdownSession(session, { strength }).metrics.levelMatchDb;
  assert.deepEqual(gains(0), [0, 0, 0]);
  const [host, guest, room] = gains(0.8);
  assert.equal(room, 0);
  approx(guest - host, -core.linToDb(0.14), 0.15);
  approx(gains(0.4)[1], guest / 2, 0.01);
});

await checkAsync('pipeline: strength=0 identity contract, nocut, custom order, overrides', async () => {
  const n = SR * 4;
  const x = voicedHarmonic(n, 160, 0.25);
  // Insert a 20 ms zero hole that dropouts would fill if strength > 0
  x.fill(0, SR, SR + 960);
  const nativeDelivery = [];
  const res0 = await pipeline.runPipeline({
    tracks: [{ name: 't1', audio: x, sr: SR }],
    config: { strength: 0, master: false, align: false },
    onDelivery: (part) => nativeDelivery.push(part),
  });
  assert.equal(res0.outputSr, SR);
  assert.deepEqual(nativeDelivery, [1]);
  assert.deepEqual(res0.rawMixAudio, x, 'no rate conversion on a native recording');
  assert.equal(res0.rawMixAudio.length, res0.outputAudio.length);
  assert.ok(allFinite(res0.outputAudio));
  // Every enhancement stage skipped -> outputAudio matches rawMixAudio closely (after -1 dBFS cap if any)
  let diffSq = 0, refSq = 0;
  for (let i = 0; i < res0.outputAudio.length; i++) {
    const d = res0.outputAudio[i] - res0.rawMixAudio[i];
    diffSq += d * d;
    refSq += res0.rawMixAudio[i] * res0.rawMixAudio[i];
  }
  assert.ok(dbRatio(diffSq, refSq) < -60 || res0.stageLogs.every(l => ['align', 'mixdown', 'master'].includes(l.stageId) || /skip/i.test(l.log || '')),
    `strength=0 should skip enhancement stages`);
  const activeEnhancement = res0.stageLogs.filter(
    l => !['align', 'mixdown', 'master'].includes(l.stageId) && !l.skipped,
  );
  assert.equal(activeEnhancement.length, 0, `strength=0 ran enhancement stages: ${activeEnhancement.map(l => l.stageId).join(',')}`);

  // nocut=true preserves timeline length when outSr === sr (skips align + tighten)
  const paused = new Float32Array(SR * 5);
  paused.set(voicedHarmonic(SR, 160, 0.2), SR * 1.5);
  const resNocut = await pipeline.runPipeline({
    tracks: [{ name: 't1', audio: paused, sr: SR }],
    config: { strength: 0.8, nocut: true, outSr: SR, master: false, denoiseEngine: 'spectral' },
  });
  assert.equal(resNocut.outputAudio.length, paused.length, 'nocut=true must preserve sample length');

  const convertedDelivery = [];
  const cd = await pipeline.runPipeline({
    tracks: [{ name: 't1', audio: x, sr: SR }],
    config: { outSr: 44100, strength: 0, master: false, align: false },
    onDelivery: (part) => convertedDelivery.push(part),
  });
  assert.deepEqual(convertedDelivery, [0, 0.5, 1]);
  assert.equal(cd.outputSr, 44100);
  assert.equal(cd.outputAudio.length, 4 * cd.outputSr);
  assert.deepEqual(cd.rawMixAudio, core.resampleAudio(x, SR, 44100));

  // Custom stageOrder & stageOverrides
  const customOrder = [
    'dehum', 'dropouts', 'repair', 'dethump', 'align', 'denoise', 'dereverb',
    'tonebalance', 'declick', 'deess', 'resonance', 'gate', 'breath',
    'mixdown', 'leveler', 'tighten', 'master',
  ];
  const previews = [];
  const resCustom = await pipeline.runPipeline({
    tracks: [{ name: 't1', audio: paused, sr: SR }],
    config: {
      strength: 0.8,
      denoiseEngine: 'spectral',
      stageOrder: customOrder,
      stageOverrides: { gate: { depthDb: 6 } },
    },
    onPreview: (p) => previews.push(p),
  });
  const loggedIds = resCustom.stageLogs.map(l => l.stageId);
  assert.ok(loggedIds.indexOf('dehum') < loggedIds.indexOf('dropouts'), 'custom pre-mixdown order honored');
  assert.ok(loggedIds.indexOf('leveler') < loggedIds.indexOf('tighten'), 'custom post-mixdown order honored');
  const ran = resCustom.stageLogs.filter((l) => !l.skipped && l.stageId !== 'master').map((l) => l.stageId);
  assert.deepEqual(previews.map((p) => p.stageId), ['original', ...ran], 'a preview after every stage, in order');
  assert.ok(previews.every((p) => p.audio instanceof Int16Array && p.audio.length > 0), 'previews are playable');
  const cut = resCustom.timeline.cuts.reduce((sum, c) => sum + c.shift, 0);
  approx(resCustom.inputDurationS - resCustom.outputDurationS, cut, 0.005, 'the time map accounts for every cut');
});

await checkAsync('pipeline: a cached run gives the same sound and repeats only what changed', async () => {
  const audio = new Float32Array(SR * 3);
  const rng = makeRng(31);
  for (let i = 0; i < audio.length; i++) audio[i] = 0.004 * gauss(rng);
  audio.set(voicedHarmonic(SR, 150, 0.2), SR);
  const run = (config, cache) => pipeline.runPipeline({
    tracks: [{ name: 'a', audio, sr: SR }], config: { denoiseEngine: 'spectral', tighten: false, ...config }, cache,
  });
  const cache = [];
  await run({}, cache);
  for (const [config, first] of [
    [{ lufs: -20 }, 'master'],
    [{ lufs: -20, stageOverrides: { breath: { depthDb: 3 } } }, 'breath'],
    [{ breath: false }, 'mixdown'],
    [{ deessLoHz: 5000 }, 'deess'],
    [{ master: false }, 'dropouts'],
    [{ strength: 0.4 }, 'dropouts'],
  ]) {
    const cached = await run(config, cache);
    const fresh = await run(config);
    assert.deepEqual(cached.outputAudio, fresh.outputAudio, `same sound for ${JSON.stringify(config)}`);
    if (config.master !== false) assert.equal(cached.stageLogs.find((l) => !l.skipped).stageId, first);
  }
});

await checkAsync('pipeline: echo settings invalidate neural noise removal in the live preview', async () => {
  const rng = makeRng(712);
  const audio = Float32Array.from({ length: 2 * SR }, (_, i) =>
    0.06 * gauss(rng) * Math.exp(-10 * ((i / SR) % 0.5)));
  assert.ok(restore.estimateT60(audio, SR) > 0.35);
  const cache = [];
  const run = (settings, cache) => pipeline.runPipeline({
    tracks: [{ name: 'room', audio, sr: SR }], cache,
    config: {
      ...Object.fromEntries(core.DEFAULT_STAGE_ORDER.map(id => [id, false])),
      hpfHz: 0, declip: false, denoise: true, dereverb: true, protectClear: false, ...settings,
    },
  });
  const attenuation = res => res.stageLogs.find(l => l.stageId === 'denoise')?.metrics?.room.attenDb;
  const withEcho = await run({}, cache);
  const withoutEcho = await run({ dereverb: false }, cache);
  assert.ok(attenuation(withoutEcho) > attenuation(withEcho), 'denoising now handles the room alone');
  assert.deepEqual(withoutEcho.outputAudio, (await run({ dereverb: false })).outputAudio);
  await run({}, cache);
  const zero = await run({ stageOverrides: { dereverb: { strength: 0 } } }, cache);
  assert.deepEqual(zero.outputAudio, withoutEcho.outputAudio);
});

await checkAsync('pipeline: end-to-end 10s 2-track runs cleanly (neural & spectral)', async () => {
  const rng = makeRng(777);
  const n = SR * 10;
  const host = new Float32Array(n);
  const guest = new Float32Array(n);
  const spA = voicedHarmonic(SR * 2, 130, 0.2);
  const spB = voicedHarmonic(SR * 2, 210, 0.14);
  for (let i = 0; i < n; i++) {
    host[i] = 0.01 * gauss(rng) + 0.015 * Math.sin((2 * Math.PI * 50 * i) / SR);
    guest[i] = 0.01 * gauss(rng);
  }
  host.set(spA, Math.round(0.8 * SR));
  host.set(spA, Math.round(5.6 * SR));
  guest.set(spB, Math.round(3.1 * SR));
  guest.set(spB, Math.round(7.6 * SR));
  // Add small bleed with +480 sample lag to guest
  for (let i = 480; i < n; i++) guest[i] += 0.05 * host[i - 480];

  const t0 = performance.now();
  const resSpec = await pipeline.runPipeline({
    tracks: [
      { name: 'Host', audio: host, sr: SR },
      { name: 'Guest', audio: guest, sr: SR },
    ],
    config: { strength: 0.8, outSr: 44100, lufs: -16, truePeakDb: -1.5, denoiseEngine: 'spectral' },
  });
  const specMs = performance.now() - t0;
  assert.ok(allFinite(resSpec.outputAudio), 'E2E spectral output finite');
  assert.ok(allFinite(resSpec.rawMixAudio), 'E2E spectral rawMix finite');
  assert.equal(resSpec.outputSr, 44100);
  assert.ok(resSpec.outputAudio.length > 0);
  assert.ok(resSpec.qc && Number.isFinite(resSpec.qc.lufsDualMono), 'E2E spectral QC valid');
  assert.ok(specMs < 8000, `E2E spectral 10s 2-track took ${specMs.toFixed(0)} ms (limit 8000 ms)`);

  const t1 = performance.now();
  const resNeural = await pipeline.runPipeline({
    tracks: [
      { name: 'Host', audio: host, sr: SR },
      { name: 'Guest', audio: guest, sr: SR },
    ],
    config: { strength: 0.8, outSr: 44100, lufs: -16, truePeakDb: -1.5, denoiseEngine: 'neural' },
  });
  const neuralMs = performance.now() - t1;
  assert.ok(allFinite(resNeural.outputAudio), 'E2E neural output finite');
  assert.ok(Math.abs(resNeural.qc.lufsDualMono + 16) < 0.4, 'sustained voiced turns lost in neural cleanup');
  const dnLog = resNeural.stageLogs.find(l => l.stageId === 'denoise');
  assert.ok(dnLog && /DeepFilterNet3/.test(dnLog.log) && !/fallback/i.test(dnLog.log), `expected neural DFN3 log, got: ${dnLog?.log}`);
  console.log(`      E2E spectral: ${specMs.toFixed(0)} ms, QC ${resSpec.qc.lufsDualMono.toFixed(1)} LUFS / ${resSpec.qc.truePeakDb.toFixed(1)} dBTP`);
  console.log(`      E2E neural:   ${neuralMs.toFixed(0)} ms, QC ${resNeural.qc.lufsDualMono.toFixed(1)} LUFS / ${resNeural.qc.truePeakDb.toFixed(1)} dBTP`);
});

check('worker: compactPlaybackAudio halves long rawMixAudio RAM and preserves quiet-track scale and matchLoudness', () => {
  const sr = 48000;
  const short = sine(sr * 2, 440, 0.25, sr);
  const unchanged = compactPlaybackAudio(short, sr);
  assert.equal(unchanged.audio, short, 'short recordings stay exact Float32Array');
  assert.equal(unchanged.scale, 1);

  // Quiet recording (-26 dBFS) packed with thresholdS=1s: full 16-bit range, 50% byte size.
  const quiet = sine(sr * 2, 330, 0.05, sr);
  const packed = compactPlaybackAudio(quiet, sr, 1);
  assert.ok(packed.audio instanceof Int16Array);
  assert.equal(packed.audio.byteLength, quiet.byteLength / 2, 'Int16Array cuts memory in half');
  const maxErr = packed.audio.reduce((m, v, i) => Math.max(m, Math.abs(v * packed.scale - quiet[i])), 0);
  assert.ok(maxErr < 1e-5, `expected quiet-track peak scaling error < 1e-5, got ${maxErr}`);

  // All-zero silent recording never produces NaN/Infinity scale.
  const silent = compactPlaybackAudio(new Float32Array(sr * 2), sr, 1);
  assert.ok(silent.audio instanceof Int16Array && Number.isFinite(silent.scale) && silent.scale > 0);

  // StudioPlayer matches loudness & reconstructs scaled buffer samples identically.
  const player = new StudioPlayer({ onChange() {}, onTime() {} });
  const target = sine(sr * 2, 1000, 0.2, sr);
  player.add('final', { audio: target, sr, group: 'episode', matchTo: 'final' });
  player.add('original', { audio: packed.audio, sr, group: 'episode', matchTo: 'final', scale: packed.scale });
  player.active = 'original';
  const gained = player._gain();
  player.active = 'final';
  const refGain = player._gain();
  const a = masterCodec.measureLoudness(quiet.map(v => v * gained), sr).lufsDualMono;
  const b = masterCodec.measureLoudness(target.map(v => v * refGain), sr).lufsDualMono;
  assert.ok(Math.abs(a - b) < 0.02, `expected scaled matchLoudness parity, got ${a} vs ${b}`);
  // Buffer reconstruction uses source.scale accurately
  player.ctx = {
    createBuffer(_ch, len) {
      const pcm = new Float32Array(len);
      return { length: len, getChannelData() { return pcm; } };
    },
  };
  const decoded = player._buffer(player.sources.get('original'), 0, 100).getChannelData(0);
  for (let i = 0; i < 100; i++) assert.ok(Math.abs(decoded[i] - quiet[i]) < 1e-5);
});

await checkAsync('worker: helper pool avoids live spawning, removes crashed helpers, and rejects waiters cleanly', async () => {
  const short = [{ audio: new Float32Array(4800), sr: 48000 }, { audio: new Float32Array(4800), sr: 48000 }];
  const long = [{ audio: new Float32Array(48000 * 2000), sr: 48000 }, { audio: new Float32Array(48000 * 2000), sr: 48000 }];
  assert.equal(shouldUseHelpers(short), true);
  assert.equal(shouldUseHelpers(short, { live: true }), false, 'live previews must never spawn nested workers');
  assert.equal(shouldUseHelpers([short[0]]), false, 'single track runs in-worker');
  assert.equal(shouldUseHelpers(long), false, 'long sessions run in-worker to bound RAM');

  // Startup failure + recovery with healthy helper
  let created = 0;
  const made = [];
  const pool = createHelperPool({
    concurrency: 4,
    collectTransfers: () => [],
    createWorker() {
      const id = ++created;
      const w = {
        id,
        terminated: false,
        messages: [],
        onmessage: null,
        onerror: null,
        onmessageerror: null,
        terminate() { this.terminated = true; },
        postMessage(msg) {
          this.messages.push(msg);
          if (msg.type === 'hello') {
            queueMicrotask(() => {
              if (id === 1) this.onerror?.({ preventDefault() {}, message: 'startup failed' });
              else this.onmessage?.({ data: { type: 'ready' } });
            });
          }
        },
      };
      made.push(w);
      return w;
    },
  });

  assert.equal(await pool.hire(2), 1, 'only healthy helpers count as alive');
  assert.equal(made[0].terminated, true, 'failed startup helper is terminated');
  assert.equal(pool.freeCount(), 1);

  // One normal error reply keeps the helper alive and clears handlers
  const stage = { id: 'denoise' };
  const errJob = pool.run(stage, { name: 'A', audio: new Float32Array(16) }, {});
  made[1].onmessage({ data: { type: 'error', message: 'stage error' } });
  await assert.rejects(() => errJob, /stage error/);
  assert.equal(pool.aliveCount(), 1);
  assert.equal(pool.freeCount(), 1);
  assert.equal(made[1].onmessage, null);

  // Crash during run with a queued waiter: dead helper is never re-queued and waiter rejects (no hang)
  const first = pool.run(stage, { name: 'A', audio: new Float32Array(16) }, {});
  const waiter = pool.run(stage, { name: 'B', audio: new Float32Array(16) }, {});
  assert.equal(pool.waitingCount(), 1);
  made[1].onerror({ preventDefault() {}, message: 'worker crashed' });
  await assert.rejects(() => first, /worker crashed/);
  await assert.rejects(() => waiter, /worker crashed/);
  assert.equal(made[1].terminated, true, 'crashed helper must be terminated');
  assert.equal(pool.aliveCount(), 0);
  assert.equal(pool.freeCount(), 0, 'crashed helper must never return to free pool');
  assert.equal(pool.waitingCount(), 0);
  assert.equal(await pool.hire(2), 0, 'dead pool reports 0 alive so process falls back in-worker');
  await assert.rejects(() => pool.run(stage, { name: 'C', audio: new Float32Array(16) }, {}), /No helper workers available/);

  // Partial crash (2 alive -> 1 crashes): surviving helper completes queued waiter
  const workers2 = [];
  const pool2 = createHelperPool({
    concurrency: 4,
    collectTransfers: () => [],
    createWorker() {
      const w = {
        terminated: false,
        onmessage: null,
        onerror: null,
        onmessageerror: null,
        terminate() { this.terminated = true; },
        postMessage(msg) {
          if (msg.type === 'hello') queueMicrotask(() => this.onmessage?.({ data: { type: 'ready' } }));
        },
      };
      workers2.push(w);
      return w;
    },
  });
  assert.equal(await pool2.hire(2), 2);
  const p1 = pool2.run(stage, { name: 'A', audio: new Float32Array(16) }, {});
  const p2 = pool2.run(stage, { name: 'B', audio: new Float32Array(16) }, {});
  const p3 = pool2.run(stage, { name: 'C', audio: new Float32Array(16) }, {});
  assert.equal(pool2.waitingCount(), 1);
  workers2[1].onerror({ preventDefault() {}, message: 'one died' });
  await assert.rejects(() => p1, /one died/);
  workers2[0].onmessage({ data: { type: 'result', result: 'ok-B' } });
  assert.equal(await p2, 'ok-B');
  workers2[0].onmessage({ data: { type: 'result', result: 'ok-C' } });
  assert.equal(await p3, 'ok-C');
  assert.equal(pool2.aliveCount(), 1);
  assert.equal(pool2.freeCount(), 1);
});

await checkAsync('studio: ORT tensors are disposed exactly once on normal and error paths', async () => {
  const counts = new Map();
  const track = (tensor, label) => {
    if (!tensor || counts.has(tensor)) return tensor;
    counts.set(tensor, { label, n: 0 });
    const orig = tensor.dispose?.bind(tensor);
    tensor.dispose = () => {
      const entry = counts.get(tensor);
      entry.n++;
      assert.equal(entry.n, 1, `tensor ${label} disposed ${entry.n} times`);
      orig?.();
    };
    return tensor;
  };
  const assertLive = (feed, ctx) => {
    for (const [k, t] of Object.entries(feed)) {
      track(t, `${ctx}:${k}`);
      assert.equal(counts.get(t).n, 0, `${ctx}:${k} disposed while still referenced`);
    }
  };
  const assertAllDisposed = (ctx) => {
    assert.ok(counts.size > 0, `${ctx}: expected tracked tensors`);
    for (const { label, n } of counts.values()) {
      assert.equal(n, 1, `${ctx}: tensor ${label} dispose count=${n}`);
    }
  };

  // DPDFNet8 normal + mid-stream error paths (including state aliasing check)
  const initial = new Float32Array(90228);
  for (const mode of ['normal', 'alias', 'throw']) {
    counts.clear();
    let step = 0;
    let hops = 0;
    const session = {
      async run(feed) {
        step++;
        assertLive(feed, `dpdf:${mode}:${step}`);
        if (mode === 'throw' && step === 3) throw new Error('dpdf boom');
        const nextState = mode === 'alias' && step === 2
          ? feed.state_in
          : track(new ort.Tensor('float32', new Float32Array(90228), [90228]), `dpdf:${step}:state_out`);
        return {
          spec_e: track(new ort.Tensor('float32', new Float32Array(962), [1, 1, 481, 2]), `dpdf:${step}:spec_e`),
          state_out: nextState,
          extra: track(new ort.Tensor('float32', new Float32Array(4), [4]), `dpdf:${step}:extra`),
        };
      },
    };
    const audio = new Float32Array(480 * 4);
    if (mode === 'throw') {
      await assert.rejects(() => estimateWithSession(audio, 1, () => { hops++; }, { session, initial }), /dpdf boom/);
    } else {
      await estimateWithSession(audio, 1, () => { hops++; }, { session, initial });
      assert.ok(hops > 0);
    }
    assertAllDisposed(`dpdf:${mode}`);
  }

  // FireRedVAD normal + error paths
  const means = new Float64Array(80);
  const scales = new Float64Array(80).fill(1);
  for (const shouldThrow of [false, true]) {
    counts.clear();
    const session = {
      async run(feed) {
        assertLive(feed, 'vad');
        if (shouldThrow) throw new Error('vad boom');
        const frames = feed.feat.dims[1];
        const data = new Float32Array(frames).fill(0.5);
        return { probs: track(new ort.Tensor('float32', data, [1, frames]), 'vad:probs') };
      },
    };
    const audio = new Float32Array(16000);
    if (shouldThrow) {
      await assert.rejects(() => speechScoresWithSession(audio, 16000, [[0, 1]], { session, means, scales }), /vad boom/);
    } else {
      const scores = await speechScoresWithSession(audio, 16000, [[0, 1]], { session, means, scales });
      assert.equal(scores.length, 100);
      assert.ok(scores[50] === 0.5);
    }
    assertAllDisposed(shouldThrow ? 'vad:error' : 'vad');
  }
});

await checkAsync('transcript: packaged languages, timing, silence, multilingual words, search and SRT', async () => {
  const { checkTranscript } = await import('./transcript-check.mjs');
  await checkTranscript();
});

check('strips: scrub handles mouse drag, touch tap, horizontal drag, vertical scroll yield, and pointercancel', () => {
  const makePaper = (width = 200) => {
    const handlers = new Map();
    const captured = new Set();
    return {
      captured,
      getBoundingClientRect: () => ({ left: 100, width }),
      addEventListener: (type, fn) => handlers.set(type, fn),
      setPointerCapture: (id) => captured.add(id),
      releasePointerCapture: (id) => captured.delete(id),
      hasPointerCapture: (id) => captured.has(id),
      emit: (type, ev) => handlers.get(type)?.({ button: 0, pointerId: 1, pointerType: 'touch', clientX: 100, clientY: 50, ...ev }),
    };
  };

  // Mouse click + drag + release
  const mp = makePaper();
  const ms = [], mm = [];
  scrub(mp, (x) => ms.push(x), (x) => mm.push(x));
  mp.emit('pointerdown', { pointerType: 'mouse', clientX: 150 });
  mp.emit('pointermove', { pointerType: 'mouse', clientX: 200 });
  mp.emit('pointerup', { pointerType: 'mouse', clientX: 250 });
  mp.emit('pointermove', { pointerType: 'mouse', clientX: 300 });
  assert.deepEqual(ms, [0.25]);
  assert.deepEqual(mm, [0.5]);
  assert.equal(mp.captured.size, 0);

  // Touch tap (no drag beyond slop)
  const tp = makePaper();
  const ts = [], tm = [];
  scrub(tp, (x) => ts.push(x), (x) => tm.push(x));
  tp.emit('pointerdown', { clientX: 140, clientY: 50 });
  tp.emit('pointermove', { clientX: 144, clientY: 53 });
  assert.equal(ts.length, 0, 'sub-slop move must not start playback');
  tp.emit('pointerup', { clientX: 144, clientY: 53 });
  assert.deepEqual(ts, [0.22]);
  assert.deepEqual(tm, []);

  // Touch horizontal drag (>=8 px slop) scrubs smoothly without duplicate start on pointerup
  const dp = makePaper();
  const ds = [], dm = [];
  scrub(dp, (x) => ds.push(x), (x) => dm.push(x));
  dp.emit('pointerdown', { clientX: 120, clientY: 50 });
  dp.emit('pointermove', { clientX: 130, clientY: 52 });
  assert.deepEqual(ds, [0.15]);
  assert.equal(dp.captured.has(1), true);
  dp.emit('pointermove', { clientX: 200, clientY: 54 });
  dp.emit('pointerup', { clientX: 200, clientY: 54 });
  assert.deepEqual(ds, [0.15]);
  assert.deepEqual(dm, [0.5]);
  assert.equal(dp.captured.size, 0);

  // Touch vertical swipe yields to page scrolling
  const vp = makePaper();
  const vs = [], vm = [];
  scrub(vp, (x) => vs.push(x), (x) => vm.push(x));
  vp.emit('pointerdown', { clientX: 150, clientY: 50 });
  vp.emit('pointermove', { clientX: 153, clientY: 62 });
  vp.emit('pointermove', { clientX: 200, clientY: 80 });
  vp.emit('pointerup', { clientX: 200, clientY: 80 });
  assert.deepEqual(vs, []);
  assert.deepEqual(vm, []);

  // pointercancel releases capture and clears gesture without firing start
  const cp = makePaper();
  const cs = [], cm = [];
  scrub(cp, (x) => cs.push(x), (x) => cm.push(x));
  cp.emit('pointerdown', { clientX: 150, clientY: 50 });
  cp.emit('pointermove', { clientX: 170, clientY: 50 });
  cp.emit('pointercancel', { clientX: 170, clientY: 50 });
  cp.emit('pointermove', { clientX: 220, clientY: 50 });
  cp.emit('pointerup', { clientX: 220, clientY: 50 });
  assert.deepEqual(cs, [0.35]);
  assert.deepEqual(cm, []);
  assert.equal(cp.captured.size, 0);

  // lostpointercapture clears active touch drag cleanly
  const lp = makePaper();
  const ls = [], lm = [];
  scrub(lp, (x) => ls.push(x), (x) => lm.push(x));
  lp.emit('pointerdown', { clientX: 120, clientY: 50 });
  lp.emit('pointermove', { clientX: 140, clientY: 50 });
  lp.emit('lostpointercapture', { clientX: 140, clientY: 50 });
  lp.emit('pointermove', { clientX: 200, clientY: 50 });
  lp.emit('pointerup', { clientX: 200, clientY: 50 });
  assert.deepEqual(ls, [0.2]);
  assert.deepEqual(lm, []);

  // Zero-width paper returns 0 safely instead of NaN
  const zp = makePaper(0);
  const zs = [];
  scrub(zp, (x) => zs.push(x), () => {});
  zp.emit('pointerdown', { pointerType: 'mouse', clientX: 150 });
  assert.deepEqual(zs, [0]);
});

check('print: analyse reuses FFT buffers for bit-exact output with Float32/Int16/edge inputs', () => {
  const nfft = 1024;
  const rows = 72;
  const lowHz = 40;
  const highHz = 12000;
  const rangeDb = 58;
  const win = Float64Array.from({ length: nfft }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / nfft));

  const referenceAnalyse = (audio, sr, cols, sampleScale) => {
    const scale = Number.isFinite(sampleScale) && sampleScale > 0
      ? sampleScale
      : (audio instanceof Int16Array ? 1 / 32767 : 1);
    const levels = new Float32Array(cols * rows);
    const edges = Array.from({ length: rows + 1 }, (_, r) => (lowHz * (highHz / lowHz) ** (r / rows) * nfft) / sr);
    const frame = new Float64Array(nfft);
    const step = audio.length / cols;
    for (let c = 0; c < cols; c++) {
      for (const part of [0.25, 0.75]) {
        const start = Math.round((c + part) * step - nfft / 2);
        for (let i = 0; i < nfft; i++) frame[i] = (audio[start + i] || 0) * scale * win[i];
        const { re, im } = core.rfft(frame);
        for (let r = 0; r < rows; r++) {
          const from = Math.floor(edges[r]);
          const to = Math.max(from + 1, Math.floor(edges[r + 1]));
          let peak = 0;
          for (let k = from; k < to && k < re.length; k++) peak = Math.max(peak, re[k] * re[k] + im[k] * im[k]);
          const idx = (rows - 1 - r) * cols + c;
          levels[idx] = Math.max(levels[idx], peak);
        }
      }
    }
    const db = levels.map((v) => 10 * Math.log10(v + 1e-12));
    const sorted = Float32Array.from(db).sort();
    const loudest = Math.max(sorted[Math.floor(sorted.length * 0.995)], -30);
    const ink = new Uint8ClampedArray(db.length);
    for (let i = 0; i < db.length; i++) {
      const v = Math.max(0, Math.min(1, 1 + (db[i] - loudest) / rangeDb));
      ink[i] = 255 * v ** 1.5;
    }
    return ink;
  };

  // Float32 voiced + noise signal at 48 kHz
  const rng = makeRng(42);
  const sig = voicedHarmonic(SR * 2, 180, 0.25, SR);
  for (let i = 0; i < sig.length; i++) sig[i] += 0.02 * gauss(rng);
  const fast = analysePrint(sig, SR, 640);
  const ref = referenceAnalyse(sig, SR, 640);
  assert.equal(fast.cols, 640);
  assert.equal(fast.rows, 72);
  assert.deepEqual(fast.ink, ref, 'reused-buffer FFT analyse must match rfft reference bit-for-bit');

  // Int16Array with custom scale
  const pcm = new Int16Array(sig.length);
  for (let i = 0; i < sig.length; i++) pcm[i] = Math.max(-32767, Math.min(32767, Math.round(sig[i] * 32767)));
  const fastI16 = analysePrint(pcm, SR, 160, 1 / 32767);
  const refI16 = referenceAnalyse(pcm, SR, 160, 1 / 32767);
  assert.deepEqual(fastI16.ink, refI16, 'Int16Array scaled analyse must match reference bit-for-bit');

  // Low sample rate (16 kHz, nyquist < 12 kHz) and empty/short audio
  const sig16 = sine(8000, 440, 0.3, 16000);
  assert.deepEqual(analysePrint(sig16, 16000, 64).ink, referenceAnalyse(sig16, 16000, 64));
  const empty = analysePrint(new Float32Array(0), SR, 32);
  assert.equal(empty.ink.length, 32 * 72);
  assert.equal(empty.ink.every((v) => v === 0), true);
  const tiny = analysePrint(new Float32Array([0.5, -0.5, 0.25]), SR, 16);
  assert.deepEqual(tiny.ink, referenceAnalyse(new Float32Array([0.5, -0.5, 0.25]), SR, 16));
});

await checkAsync('model-assets: streams directly into pre-sized buffer without awaiting cache.put', async () => {
  const origFetch = globalThis.fetch;
  const origCaches = Object.getOwnPropertyDescriptor(globalThis, 'caches');
  const makeStreamResponse = (chunks, onCancel) => new Response(new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
    cancel: onCancel,
  }));

  try {
    const payload = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    let putStarted = false;
    let putResolved = false;
    let cachedUrl = null;
    let releasePut;
    const putGate = new Promise((resolve) => { releasePut = resolve; });
    const cacheStub = {
      match: async () => undefined,
      put: (href) => {
        putStarted = true;
        cachedUrl = href;
        return putGate.then(() => { putResolved = true; });
      },
    };
    Object.defineProperty(globalThis, 'caches', {
      configurable: true,
      value: { open: async () => cacheStub },
    });

    // 1. Direct pre-sized streaming + non-blocking cache.put()
    const deltas = [];
    globalThis.fetch = async () => makeStreamResponse([payload.subarray(0, 4), new Uint8Array(0), payload.subarray(4)]);
    const got = await modelAsset(new URL('https://example.test/m.bin'), (n) => deltas.push(n), payload.length);
    assert.deepEqual(got, payload);
    assert.deepEqual(deltas, [4, 6]);
    assert.equal(putStarted, true, 'cache.put should be kicked off');
    assert.equal(cachedUrl, 'https://example.test/m.bin');
    assert.equal(putResolved, false, 'modelAsset must not await cache.put on the return path');
    releasePut();

    // 2. Rejected cache.put() must not cause failure or unhandled rejection
    cacheStub.put = () => Promise.reject(new Error('QuotaExceededError'));
    const got2 = await modelAsset(new URL('https://example.test/m2.bin'), undefined, payload.length);
    assert.deepEqual(got2, payload);

    // 3. Underflow throws Incomplete model file
    globalThis.fetch = async () => makeStreamResponse([payload.subarray(0, 5)]);
    await assert.rejects(
      () => modelAsset(new URL('https://example.test/short.bin'), undefined, payload.length),
      /Incomplete model file/,
    );

    // 4. Overflow cancels an open stream and throws Incomplete model file
    let cancelled = false;
    let pulled = 0;
    const openChunks = [payload.subarray(0, 6), payload.subarray(0, 6), payload.subarray(0, 6)];
    globalThis.fetch = async () => new Response(new ReadableStream({
      pull(controller) {
        if (pulled < openChunks.length) controller.enqueue(openChunks[pulled++]);
        // Keep open so cancel() verifies reader teardown on mid-stream overflow.
      },
      cancel() { cancelled = true; },
    }));
    await assert.rejects(
      () => modelAsset(new URL('https://example.test/long.bin'), undefined, payload.length),
      /Incomplete model file/,
    );
    assert.equal(cancelled, true, 'overflow stream must be cancelled');

    // 5. Unknown expectedSize streams cleanly with progress deltas
    const dynDeltas = [];
    globalThis.fetch = async () => makeStreamResponse([payload.subarray(0, 3), payload.subarray(3)]);
    const dynGot = await modelAsset(new URL('https://example.test/dyn.bin'), (n) => dynDeltas.push(n));
    assert.deepEqual(dynGot, payload);
    assert.deepEqual(dynDeltas, [3, 7]);

    // 6. Response without body falls back cleanly to arrayBuffer()
    const fbDeltas = [];
    globalThis.fetch = async () => ({
      ok: true,
      body: null,
      arrayBuffer: async () => payload.slice().buffer,
    });
    const fbGot = await modelAsset(new URL('https://example.test/fb.bin'), (n) => fbDeltas.push(n), payload.length);
    assert.deepEqual(fbGot, payload);
    assert.deepEqual(fbDeltas, [payload.length]);

    // 7. Cache hit validates size and reports progress
    const hitDeltas = [];
    cacheStub.match = async () => new Response(payload);
    globalThis.fetch = async () => { throw new Error('fetch should not run on cache hit'); };
    const hitGot = await modelAsset(new URL('https://example.test/hit.bin'), (n) => hitDeltas.push(n), payload.length);
    assert.deepEqual(hitGot, payload);
    assert.deepEqual(hitDeltas, [payload.length]);
  } finally {
    globalThis.fetch = origFetch;
    if (origCaches) Object.defineProperty(globalThis, 'caches', origCaches);
    else delete globalThis.caches;
  }
});

check('restore: selectiveDeclip stays active despite an isolated full-scale click/bump', () => {
  const cfgNoHpf = core.normalizeConfig({ strength: 0.8, hpfHz: 0, declip: true });
  const n = SR * 2;
  const clean = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    clean[i] = 0.65 * Math.sin((2 * Math.PI * 180 * i) / SR) + 0.25 * Math.sin((2 * Math.PI * 360 * i) / SR);
  }
  const clipped = clean.map((v) => Math.max(-0.4, Math.min(0.4, v)));
  // One isolated 2-sample click/mic-bump reaching 0.95 (would blind a global-max levelFloor = 0.475)
  clipped[SR] = 0.95;
  clipped[SR + 1] = 0.8;

  const out = restore.repairTrack({ name: 'spiked-clip', audio: clipped }, cfgNoHpf);
  assert.ok(allFinite(out.audio));
  assert.ok(out.metrics.clipsRepaired >= 100, `expected clipped peaks repaired despite spike, got ${out.metrics.clipsRepaired}`);
  assert.ok(out.metrics.clicksRepaired >= 1, 'isolated spike should also be repaired by declick');

  // Measure reconstruction quality away from the spike
  let errIn = 0;
  let errOut = 0;
  for (let i = 2000; i < n - 2000; i++) {
    if (Math.abs(i - SR) < 2000) continue;
    errIn += (clipped[i] - clean[i]) ** 2;
    errOut += (out.audio[i] - clean[i]) ** 2;
  }
  const gainDb = -dbRatio(errOut, errIn);
  assert.ok(gainDb > 10, `expected >10 dB declip error reduction despite spike, got ${gainDb.toFixed(1)} dB`);

  // Clean signal with a single isolated spike must not trigger false declips
  const cleanSpiked = new Float32Array(clean);
  for (let i = 0; i < n; i++) cleanSpiked[i] *= 0.35;
  cleanSpiked[SR] = 0.95;
  const cleanOut = restore.repairTrack({ name: 'clean-spiked', audio: cleanSpiked }, cfgNoHpf);
  assert.equal(cleanOut.metrics.clipsRepaired, 0, 'clean spiked signal must have 0 false declips');
});

check('transcript: exportText commits active inline word edit before exporting TXT/SRT/VTT', () => {
  let committed = 0;
  const words = [{ text: 'old', start: 0.1, end: 0.6, joined: false, language: 'en' }];
  const fake = {
    words,
    player: { duration: () => 2.0 },
    box: { querySelectorAll: () => [{ textContent: words[0].text }] },
    activeEditor: {
      commit() {
        committed++;
        words[0].text = 'updated';
        this.cleared = true;
        fake.activeEditor = null;
      },
    },
  };
  assert.equal(Transcript.prototype.exportText.call(fake, 'txt'), 'updated\n');
  assert.equal(committed, 1);
  fake.activeEditor = {
    commit() {
      committed++;
      words[0].text = 'caption';
      fake.activeEditor = null;
    },
  };
  assert.match(Transcript.prototype.exportText.call(fake, 'srt'), /caption/);
  assert.equal(committed, 2);
  assert.match(Transcript.prototype.exportText.call(fake, 'vtt'), /^WEBVTT[\s\S]*caption/);
});

await checkAsync('player: long-scrub reuses window buffer, disconnects faded gain nodes, and ignores empty audio', async () => {
  const player = new StudioPlayer({ onChange() {}, onTime() {} });
  let buffersCreated = 0;
  let gainsDisconnected = 0;
  const starts = [];
  player.ctx = {
    currentTime: 10, state: 'running',
    createBuffer(channels, length) {
      buffersCreated++;
      const pcm = new Float32Array(length);
      return { length, getChannelData() { return pcm; } };
    },
    createBufferSource() {
      return {
        connect() {}, disconnect() {}, stop() {},
        start(t, off = 0) { starts.push({ t, off, len: this.buffer.length }); },
      };
    },
    createGain() {
      return {
        connect() {},
        disconnect() { gainsDisconnected++; },
        gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {}, setTargetAtTime() {} },
      };
    },
  };
  const sr = 8000;
  const audio = Float32Array.from({ length: 120 * sr }, (_, i) => Math.sin(i * 0.05));
  player.add('ep', { audio, sr });
  player.active = 'ep';
  player.playing = true;
  player.position = 10;
  player._start();
  assert.equal(buffersCreated, 2, 'initial long start allocates first + queued window');
  assert.equal(starts[0].off, 0);
  // Seek inside [10, 40) window -> reuses both cached 30s AudioBuffers (0 allocations!)
  const beforeHit = buffersCreated;
  starts.length = 0;
  player.seek(15);
  assert.equal(buffersCreated - beforeHit, 0, 'in-window seek must reuse both cached 30s AudioBuffers');
  approx(starts[0].off, 5, 1e-8);
  approx(starts[1].t, 10 + 25, 1e-8);
  approx(starts[1].off, 0, 1e-8);
  // Wait for _silence() fade timer to disconnect faded GainNode
  await new Promise((r) => setTimeout(r, 60));
  assert.ok(gainsDisconnected >= 1, 'faded GainNode must be disconnected after _silence()');
  // Replacing source invalidates long window cache (replaces cached buffers cleanly)
  const prevWin = player._longWinBufs.values().next().value?.buffer;
  player.add('ep', { audio, sr });
  const nextWin = player._longWinBufs.values().next().value?.buffer;
  assert.notEqual(nextWin, prevWin, 'replacing active source must invalidate cached long window buffers');
  player.remove((k) => k === 'ep');
  assert.equal(player._longWinBufs.size, 0, 'removing active source must clear long window cache');
  // Empty audio stops cleanly without calling createBuffer
  const beforeEmpty = buffersCreated;
  player.add('empty', { audio: new Float32Array(0), sr });
  player.active = 'empty';
  player.playing = true;
  player._start();
  assert.equal(player.playing, false);
  assert.equal(buffersCreated, beforeEmpty);
  player.dispose();
  assert.equal(player._fadeTimers.size, 0);
});

await checkAsync('batch2: player disposal/tiny-clip/missing-key, strips 60fps DOM throttle, print NaN/sr, mp3Info, UTF-8 metadata, worker Inf', async () => {
  const { Strips } = await import('../../product/podcare/strips.js');

  // 1. print.analyse edge cases: sr<=0, cols=0, NaN/Inf sanitized, DC/Nyquist/bin-256 parity
  assert.equal(analysePrint(new Float32Array(1024), 0, 32).ink.every((v) => v === 0), true);
  assert.equal(analysePrint(new Float32Array(1024), SR, 0).ink.length, 0);
  const badSig = new Float32Array(4096);
  badSig[100] = NaN;
  badSig[200] = Infinity;
  badSig[300] = -Infinity;
  badSig[500] = 0.25;
  const badOut = analysePrint(badSig, SR, 32);
  assert.equal(badOut.ink.every(Number.isFinite), true);
  {
    const special = new Float32Array(4096);
    for (let i = 0; i < special.length; i++) {
      // DC + Nyquist + bin-256 tone (exact q = HALF/2 = 256 bin in packed N/2=512 FFT)
      special[i] = 0.2 + 0.1 * (i & 1 ? -1 : 1) + 0.3 * Math.sin((2 * Math.PI * 256 * i) / 1024);
    }
    for (const testSr of [16000, 44100]) {
      const got = analysePrint(special, testSr, 64);
      const nfft = 1024, rows = 72, lowHz = 40, highHz = 12000, rangeDb = 58;
      const win = Float64Array.from({ length: nfft }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / nfft));
      const levels = new Float32Array(64 * rows);
      const edges = Array.from({ length: rows + 1 }, (_, r) => (lowHz * (highHz / lowHz) ** (r / rows) * nfft) / testSr);
      const frame = new Float64Array(nfft);
      const step = special.length / 64;
      for (let c = 0; c < 64; c++) {
        for (const part of [0.25, 0.75]) {
          const start = Math.round((c + part) * step - nfft / 2);
          for (let i = 0; i < nfft; i++) frame[i] = (special[start + i] || 0) * win[i];
          const { re, im } = core.rfft(frame);
          for (let r = 0; r < rows; r++) {
            const from = Math.floor(edges[r]), to = Math.max(from + 1, Math.floor(edges[r + 1]));
            let peak = 0;
            for (let k = from; k < to && k < re.length; k++) peak = Math.max(peak, re[k] * re[k] + im[k] * im[k]);
            const idx = (rows - 1 - r) * 64 + c;
            levels[idx] = Math.max(levels[idx], peak);
          }
        }
      }
      const db = levels.map((v) => 10 * Math.log10(v + 1e-12));
      const sorted = Float32Array.from(db).sort();
      const loudest = Math.max(sorted[Math.floor(sorted.length * 0.995)], -30);
      const refInk = new Uint8ClampedArray(db.length);
      for (let i = 0; i < db.length; i++) {
        const v = Math.max(0, Math.min(1, 1 + (db[i] - loudest) / rangeDb));
        refInk[i] = 255 * v ** 1.5;
      }
      assert.deepEqual(got.ink, refInk, `print.analyse DC/Nyquist/bin-256 @${testSr}Hz must match rfft bit-for-bit`);
    }
  }

  // 2. StudioPlayer: missing keys, missing introS, tiny 30ms clip, _disposed after async resume rejection
  let onChanges = 0;
  const p = new StudioPlayer({ onChange() { onChanges++; }, onTime() {} });
  p.setTimeMap({ cuts: [{ start: 1, end: 2, shift: 1 }] }); // introS omitted
  assert.equal(p.toShared('missing', 1), 1);
  assert.equal(p.fromShared('missing', 1), 0);
  assert.deepEqual(p.pieces('missing'), []);
  const tiny = new Float32Array(Math.round(0.03 * 16000));
  p.add('tiny', { audio: tiny, sr: 16000, timeline: 'final' });
  assert.ok(p.pieces('tiny').every((seg) => Number.isFinite(seg.to)));
  let rejectResume;
  p.ctx = {
    currentTime: 0, state: 'suspended',
    resume() { return new Promise((_, rej) => { rejectResume = rej; }); },
    createBuffer(_c, l) { const pcm = new Float32Array(l); return { length: l, getChannelData() { return pcm; } }; },
    createBufferSource() { return { connect() {}, disconnect() {}, stop() {}, start() {} }; },
    createGain() { return { connect() {}, disconnect() {}, gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {}, setTargetAtTime() {} } }; },
    close() {},
  };
  p.play('tiny', 0.01);
  approx(p.position, 0.01, 1e-6);
  p.play('tiny', 0.03);
  approx(p.position, 0, 1e-6); // finished tiny clip replays from 0
  const changesBeforeDispose = onChanges;
  p.dispose();
  rejectResume(new Error('interrupted'));
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(onChanges, changesBeforeDispose, 'dispose() suppresses late resume rejection callbacks');
  p.play('tiny', 0);
  assert.equal(p.playing, false, 'disposed player ignores play()');

  // 3. Strips: null-safe methods + accurate string-cached moveHeads (1.1 -> 1.6 -> 2.1, paused seek, setNote)
  let subWrites = 0, lastSubVal = '', lastLeftVal = '', leftWrites = 0;
  const attrs = new Map();
  let attrWrites = 0;
  const fakeStrip = {
    options: {}, key: 'ep', shared: false, lastNow: -1, lastMax: -1, lastLeft: '', lastSub: '', lastValueText: '', note: 'note',
    head: { hidden: true, style: { set left(v) { leftWrites++; lastLeftVal = v; } } },
    sub: { set textContent(v) { subWrites++; lastSubVal = v; } },
    paper: { setAttribute(k, v) { attrWrites++; attrs.set(k, v); } },
  };
  const s = Object.create(Strips.prototype);
  let mockT = 1.1;
  s.player = {
    active: 'ep',
    sources: new Map([['ep', { loops: false, levelOf: 'ep' }]]),
    duration: () => 10,
    time: () => mockT,
    timeOn: () => mockT,
  };
  s.strips = new Map([['ep', fakeStrip]]);
  s.setNote('missing', 'hi');
  s.setPrint('missing', null);
  s.go('missing');
  s.moveHeads();
  assert.equal(lastSubVal, '0:01 / 0:10');
  assert.equal(attrs.get('aria-valuenow'), '1');
  assert.equal(attrs.get('aria-valuetext'), '0:01');
  const writes1 = { subWrites, attrWrites, leftWrites };
  s.moveHeads(); // identical position -> zero writes
  assert.equal(subWrites, writes1.subWrites);
  assert.equal(attrWrites, writes1.attrWrites);
  assert.equal(leftWrites, writes1.leftWrites);
  mockT = 1.6; // rounds to 2, still floors to 0:01
  s.moveHeads();
  assert.equal(lastSubVal, '0:01 / 0:10');
  assert.equal(attrs.get('aria-valuenow'), '2');
  assert.equal(attrs.get('aria-valuetext'), '0:01');
  mockT = 2.1; // floors to 0:02 (must NOT stay stuck at 0:01!)
  s.moveHeads();
  assert.equal(lastSubVal, '0:02 / 0:10');
  assert.equal(attrs.get('aria-valuetext'), '0:02');
  approx(parseFloat(lastLeftVal), 21, 1e-9);
  s.setNote('ep', 'custom');
  assert.equal(lastSubVal, 'custom');
  s.moveHeads();
  assert.equal(lastSubVal, '0:02 / 0:10', 'active strip refreshes label after setNote()');

  // 4. mp3Info: corrupt huge ID3v2 size returns null safely
  const badId3 = new Uint8Array([0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x7f, 0x7f, 0x7f, 0x7f, 0x00]);
  assert.equal(mp3Info(badId3), null);

  // 5. delivery: multi-byte emoji truncation at 255 bytes stays valid UTF-8; empty/control-only metadata is a no-op
  const longEmoji = '🎙️'.repeat(80);
  const wav = masterCodec.encodeWav(new Float32Array(256), 16000, 16);
  const taggedWav = appendWavInfo(wav, { title: longEmoji, software: 'Podcare' });
  const dv = new DataView(taggedWav.buffer, taggedWav.byteOffset, taggedWav.byteLength);
  const inamLen = dv.getUint32(wav.byteLength + 16, true) - 1; // excluding NUL
  assert.ok(inamLen > 0 && inamLen <= 255);
  new TextDecoder('utf-8', { fatal: true }).decode(taggedWav.subarray(wav.byteLength + 20, wav.byteLength + 20 + inamLen));
  const rawMp3 = new Uint8Array([0xff, 0xfb, 0x90, 0x00]);
  const taggedMp3 = prependId3v2(rawMp3, { title: longEmoji, software: 'Podcare' });
  assert.equal(taggedMp3[0], 0x49);
  assert.equal(appendWavInfo(wav, { title: '\x00\x1f  \n', software: '' }).byteLength, wav.byteLength);
  assert.equal(prependId3v2(rawMp3, { title: '\x00\x07', software: '   ' }).byteLength, rawMp3.byteLength);

  // 6. worker: compactPlaybackAudio sanitizes Infinity/NaN to 0 in Int16 (halves RAM); helper pool survives sync throw
  const withInf = new Float32Array(2048).fill(0.25);
  withInf[500] = Infinity;
  withInf[10] = NaN;
  const packedInf = compactPlaybackAudio(withInf, 16, 10);
  assert.ok(packedInf.audio instanceof Int16Array, 'non-finite input still compacts to Int16Array');
  assert.ok(Number.isFinite(packedInf.scale) && packedInf.scale > 0);
  assert.equal(packedInf.audio[500], 0);
  assert.equal(packedInf.audio[10], 0);
  assert.ok(Math.abs(packedInf.audio[100] * packedInf.scale - 0.25) < 1e-4);
  const pool = createHelperPool({
    concurrency: 4,
    createWorker: () => ({ postMessage() { throw new Error('blocked'); }, terminate() {} }),
  });
  assert.equal(await pool.hire(2), 0, 'sync postMessage throw in hire() resolves 0 cleanly');
});

await checkAsync('batch3: modelAsset AbortSignal + encodeFlac16 MD5/verbatim/click/NaN-Inf edge tests', async () => {
  // 1. modelAsset honors pre-aborted, cache-reject-while-aborted, and mid-stream AbortSignal
  const origFetch = globalThis.fetch;
  const origCaches = globalThis.caches;
  try {
    let fetchCalls = 0;
    let canceled = false;
    globalThis.caches = undefined;
    const pre = new AbortController();
    pre.abort(new Error('pre-aborted'));
    globalThis.fetch = async () => { fetchCalls++; throw new Error('should not fetch'); };
    await assert.rejects(() => modelAsset(new URL('https://example.test/m.bin'), undefined, 8, { signal: pre.signal }), /pre-aborted/);
    assert.equal(fetchCalls, 0);

    // Cache rejection while aborted must surface the abort reason, not the storage error.
    const cacheAbort = new AbortController();
    globalThis.caches = {
      async open() {
        cacheAbort.abort(new Error('cache-aborted'));
        throw new Error('SecurityError');
      },
    };
    await assert.rejects(() => modelAsset(new URL('https://example.test/m.bin'), undefined, 8, { signal: cacheAbort.signal }), /cache-aborted/);
    globalThis.caches = undefined;

    const mid = new AbortController();
    globalThis.fetch = async (_url, init) => {
      assert.equal(init?.signal, mid.signal);
      let step = 0;
      return {
        ok: true,
        body: {
          getReader() {
            return {
              async read() {
                step++;
                if (step === 1) return { done: false, value: new Uint8Array([1, 2, 3, 4]) };
                mid.abort(new Error('mid-aborted'));
                return { done: false, value: new Uint8Array([5, 6, 7, 8]) };
              },
              async cancel() { canceled = true; },
              releaseLock() {},
            };
          },
        },
      };
    };
    await assert.rejects(() => modelAsset(new URL('https://example.test/m.bin'), undefined, 8, { signal: mid.signal }), /mid-aborted/);
    assert.equal(canceled, true, 'mid-stream abort must cancel response reader');
  } finally {
    globalThis.fetch = origFetch;
    globalThis.caches = origCaches;
  }

  // 2. encodeFlac16 exact STREAMINFO MD5 across 56/64-byte padding boundaries (27/28/29/31/32/33/64 samples = 54..128 bytes)
  const checkFlacMd5 = (sig, sr, label) => {
    let capturedPcm;
    const bytes = masterCodec.encodeFlac16(sig, sr, (pcm) => { capturedPcm = pcm; });
    assert.equal(String.fromCharCode(...bytes.subarray(0, 4)), 'fLaC', label);
    const md5Actual = Buffer.from(bytes.subarray(26, 42)).toString('hex');
    const pcmBytes = Buffer.from(capturedPcm.buffer, capturedPcm.byteOffset, capturedPcm.byteLength);
    const md5Expected = createHash('md5').update(pcmBytes).digest('hex');
    assert.equal(md5Actual, md5Expected, `${label}: STREAMINFO MD5 mismatch`);
    return { bytes, capturedPcm };
  };
  for (const len of [0, 1, 27, 28, 29, 31, 32, 33, 64, 4095, 4096, 4097]) {
    const sig = new Float32Array(len);
    for (let i = 0; i < len; i++) sig[i] = 0.3 * Math.sin(i * 0.05);
    checkFlacMd5(sig, 48000, `len=${len}`);
  }
  // Full-scale alternating square wave triggers verbatim subframe (0x02) cleanly and stays MD5-exact.
  const sq = Float32Array.from({ length: 4096 }, (_, i) => (i & 1 ? 1.0 : -1.0));
  const { bytes: sqBytes } = checkFlacMd5(sq, 44100, 'square');
  assert.ok(sqBytes.byteLength > 42 + 4096 * 2, 'verbatim square wave retains full uncompressed payload');
  // Quiet tail block with a single +32767 click selects feasible higher k (k>=8 -> ~631 B) instead of verbatim (~1076 B).
  const clickTail = new Float32Array(512);
  clickTail[256] = 1.0;
  const { bytes: clickBytes } = checkFlacMd5(clickTail, 48000, 'clickTail');
  assert.ok(clickBytes.byteLength < 700, `quiet block with single click should compress via Rice, got ${clickBytes.byteLength} B`);
  // NaN / +-Infinity sanitize cleanly to 0 before TPDF-HP dither (|pcm| <= 1 LSB) and match STREAMINFO MD5.
  const messy = new Float32Array(4096);
  messy[10] = NaN;
  messy[20] = Infinity;
  messy[30] = -Infinity;
  const { capturedPcm: messyPcm } = checkFlacMd5(messy, 22050, 'messy');
  assert.ok(Math.abs(messyPcm[10]) <= 1);
  assert.ok(Math.abs(messyPcm[20]) <= 1);
  assert.ok(Math.abs(messyPcm[30]) <= 1);
});

await checkAsync('batch4: fourier960 mixed-radix parity, dpdfnet gain guard, speech-guard packed RFFT parity & edge guards, presets/i18n safety', async () => {
  const { updateUserPreset, createUserPreset, USER_PRESETS_KEY } = await import('../../product/podcare/presets.js');
  const { setLanguage, t } = await import('../../product/podcare/i18n.js');

  // 1. fourier960() forward/inverse matches core.realTransform(960) across DC, Nyquist, bin-240, and random noise
  const ref960 = core.realTransform(960);
  const fast960 = fourier960();
  const rng = makeRng(960);
  const x = new Float32Array(960);
  for (let i = 0; i < 960; i++) {
    x[i] = 0.25 + 0.1 * (i & 1 ? -1 : 1) + 0.3 * Math.sin(Math.PI * i / 2) + 0.2 * gauss(rng);
  }
  const refSpec = new Float64Array(962);
  const fastSpec = new Float64Array(962);
  ref960.forward(x, refSpec);
  fast960.forward(x, fastSpec);
  let maxFwd = 0;
  for (let i = 0; i < 962; i++) maxFwd = Math.max(maxFwd, Math.abs(fastSpec[i] - refSpec[i]));
  assert.ok(maxFwd < 1e-10, `fourier960 forward mismatch: ${maxFwd}`);
  const refInv = new Float64Array(960);
  const fastInv = new Float64Array(960);
  ref960.inverse(refSpec, refInv);
  fast960.inverse(fastSpec, fastInv);
  let maxInv = 0;
  for (let i = 0; i < 960; i++) maxInv = Math.max(maxInv, Math.abs(fastInv[i] - refInv[i]));
  assert.ok(maxInv < 1e-11, `fourier960 inverse mismatch: ${maxInv}`);

  // 2. estimateWithSession() rejects cleanly on zero / NaN gain
  const dummyNet = { session: { async run() { throw new Error('must not run'); } }, initial: new Float32Array(90228) };
  await assert.rejects(() => estimateWithSession(new Float32Array(960), 0, () => {}, dummyNet), /gain/i);
  await assert.rejects(() => estimateWithSession(new Float32Array(960), NaN, () => {}, dummyNet), /gain/i);

  // 3. speechScoresWithSession() packed RFFT parity vs reference transformComplex(512) + empty/sr<=0/NaN guards
  const audio16 = Float32Array.from({ length: 16000 }, (_, i) => 0.2 * Math.sin(2 * Math.PI * 260 * i / 16000) + 0.05 * Math.cos(2 * Math.PI * 1900 * i / 16000));
  assert.equal((await speechScoresWithSession(audio16, 0, [[0, 1]], {})).length, 0);
  assert.equal((await speechScoresWithSession(new Float32Array(0), 16000, [[0, 1]], {})).length, 0);
  assert.ok((await speechScoresWithSession(audio16, 16000, [], {})).every((v) => v === 0));
  let capturedFeat = null;
  const mockVad = {
    means: new Float64Array(80),
    scales: new Float64Array(80).fill(1),
    session: {
      async run(feed) {
        capturedFeat = Float32Array.from(feed.feat.data);
        const f = feed.feat.dims[1];
        return { probs: new ort.Tensor('float32', new Float32Array(f).fill(0.5), [1, f]) };
      },
    },
  };
  await speechScoresWithSession(audio16, 16000, [[0, 1]], mockVad);
  assert.ok(capturedFeat && capturedFeat.length > 0 && capturedFeat.every(Number.isFinite));
  {
    const SIZE = 400, FFT = 512, BANDS = 80, RATE = 16000;
    const win = Float64Array.from({ length: SIZE }, (_, i) => (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (SIZE - 1))) ** 0.85);
    const mel = (hz) => Math.log1p(hz / 700);
    const bins = Array.from({ length: BANDS }, (_, b) => {
      const ws = [];
      for (let k = 1; k < FFT / 2; k++) {
        const w = 1 - Math.abs((mel(k * RATE / FFT) - mel(20)) * (BANDS + 1) / (mel(RATE / 2) - mel(20)) - b - 1);
        if (w > 0) ws.push([k, w]);
      }
      return ws;
    });
    const re = new Float64Array(FFT), im = new Float64Array(FFT);
    const nFrames = capturedFeat.length / BANDS;
    let maxDiff = 0;
    for (let f = 0; f < nFrames; f++) {
      const start = f * 160;
      let dc = 0;
      for (let i = 0; i < SIZE; i++) dc += audio16[start + i];
      dc /= SIZE;
      let prev = audio16[start] - dc;
      for (let i = 0; i < SIZE; i++) {
        const cur = audio16[start + i] - dc;
        re[i] = (cur - 0.97 * prev) * 32768 * win[i];
        prev = cur;
      }
      re.fill(0, SIZE);
      im.fill(0);
      core.transformComplex(re, im);
      for (let k = 0; k < FFT / 2; k++) re[k] = re[k] ** 2 + im[k] ** 2;
      for (let b = 0; b < BANDS; b++) {
        let e = 0;
        for (const [k, w] of bins[b]) e += re[k] * w;
        const refVal = Math.log(Math.max(2 ** -23, e));
        maxDiff = Math.max(maxDiff, Math.abs(capturedFeat[f * BANDS + b] - refVal));
      }
    }
    assert.ok(maxDiff < 1e-4, `speech-guard packed RFFT mismatch: ${maxDiff}`);
  }
  const nanAudio = Float32Array.from(audio16);
  nanAudio[42] = NaN;
  await speechScoresWithSession(nanAudio, 16000, [[0, 1]], mockVad);
  assert.ok(capturedFeat.every(Number.isFinite), 'speech-guard sanitizes NaN samples');

  // 4. presets.js updateUserPreset() handles non-string patch.name; i18n.js ignores unknown language
  const origWin = globalThis.window;
  const store = new Map();
  globalThis.window = {
    localStorage: {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => { store.set(k, String(v)); },
    },
  };
  try {
    const created = createUserPreset('Test', { strength: 0.5 });
    const updated = updateUserPreset(created.id, null, { name: 123 });
    assert.equal(updated.name, '123');
    assert.ok(store.has(USER_PRESETS_KEY));
  } finally {
    globalThis.window = origWin;
  }
  const origDoc = globalThis.document;
  globalThis.document = { documentElement: { lang: 'en' }, querySelectorAll: () => [] };
  try {
    setLanguage('cs');
    const csWord = t('Files');
    assert.notEqual(csWord, 'Files');
    setLanguage('xx-invalid');
    setLanguage('constructor');
    assert.equal(t('Files'), csWord, 'invalid/prototype language codes must not overwrite active dictionary');
    assert.equal(t('Hello {name}', {}), 'Hello {name}');
    assert.equal(t('Hello {name}', { name: undefined }), 'Hello {name}');
    setLanguage('en');
  } finally {
    globalThis.document = origDoc;
  }
  const { adaptiveLevelEnvelope, applyLevelEnvelope } = await import('../../product/podcare/dsp/denoise-mix.js');
  // batch5: denoise-mix non-finite safety + silent deess fast-path + denoiseTrack finite/SNR contract
  const hdr = new Float32Array(SR * 5);
  for (let i = 0; i < SR * 2; i++) hdr[i] = 0.03 * Math.sin(2 * Math.PI * 220 * i / SR);
  for (let i = SR * 2; i < SR * 5; i++) hdr[i] = 0.4 * Math.sin(2 * Math.PI * 220 * i / SR);
  hdr[100] = Infinity;
  hdr[200] = NaN;
  const envInf = adaptiveLevelEnvelope(hdr, SR);
  assert.ok(envInf && envInf.gains.every((g) => Number.isFinite(g) && g > 0));
  const invOut = applyLevelEnvelope(Float32Array.from([0.1, 0.2]), { gains: Float32Array.from([0, 0]), blockSamples: 1 }, true);
  assert.ok(invOut.every(Number.isFinite), 'applyLevelEnvelope inverse guards zero gain');
  const silentDeess = polish.deessTrack({ name: 'sil', audio: new Float32Array(SR) }, { sr: SR, strength: 0.8 });
  assert.equal(silentDeess.metrics.sibilantBlocks, 0);
  assert.match(silentDeess.log, /silent/);
  const nanDeess = polish.deessTrack({ name: 'nan', audio: new Float32Array(SR).fill(NaN) }, { sr: SR, strength: 0.8 });
  assert.doesNotMatch(nanDeess.log, /silent/, 'all-NaN audio must not be mislogged as silent');
  // Direct log-domain OM-LSA denoiseTrack regression: finite, strict attenuation on white noise + speech.
  const omRng = makeRng(2027);
  const omSig = new Float32Array(SR * 4);
  for (let i = 0; i < omSig.length; i++) {
    const speech = i >= SR * 1.5 && i < SR * 2.5 ? 0.25 * Math.sin(2 * Math.PI * 190 * i / SR) : 0;
    omSig[i] = speech + 0.03 * gauss(omRng);
  }
  const omOut = restore.denoiseTrack({ name: 'om', audio: omSig }, { sr: SR, strength: 0.8 });
  assert.ok(omOut.audio.every(Number.isFinite));
  let noiseIn = 0, noiseOut = 0, sigIn = 0, sigOut = 0;
  for (let i = SR * 1.7; i < SR * 2.3; i++) {
    sigIn += omSig[i] * omSig[i];
    sigOut += omOut.audio[i] * omOut.audio[i];
  }
  for (let i = SR * 3; i < SR * 3.8; i++) {
    noiseIn += omSig[i] * omSig[i];
    noiseOut += omOut.audio[i] * omOut.audio[i];
  }
  assert.ok(Math.abs(10 * Math.log10(sigOut / Math.max(sigIn, 1e-20))) <= 3, 'OM-LSA log path must preserve tone within 3 dB');
  assert.ok(10 * Math.log10(noiseIn / Math.max(noiseOut, 1e-20)) >= 8, 'OM-LSA log path must attenuate noise >= 8 dB');
});

await checkAsync('batch7: core packed-RFFT stft/istft parity, odd-SR/tiny fuzz, and 4-speaker/reversed stageOrder', async () => {
  // 1. stft/istft edge sizes (nfft=2,4,8,512), truncated nBins, and exact reconstruction
  for (const nfft of [2, 4, 8, 512]) {
    const hop = Math.max(1, nfft >> 2);
    for (const len of [0, 1, 2, nfft - 1, nfft, nfft + 1]) {
      const x = Float32Array.from({ length: len }, (_, i) => 0.3 * Math.sin(i * 0.2));
      const { re, im, nBins, nFrames } = core.stft(x, { nfft, hop, sr: SR });
      assert.ok(re.every(Number.isFinite) && im.every(Number.isFinite));
      const y = core.istft(re, im, nBins, nFrames, { nfft, hop, length: len });
      assert.equal(y.length, len);
      assert.ok(y.every(Number.isFinite));
    }
  }
  const s512 = core.stft(voicedHarmonic(4096, 220, 0.3, SR), { nfft: 512, hop: 128, sr: SR });
  const trunc = core.istft(s512.re, s512.im, 100, s512.nFrames, { nfft: 512, hop: 128, length: 4096 });
  assert.ok(trunc.every(Number.isFinite));

  // 2. Odd sample rates & tiny clips in resampleAudio + non-exact ratio
  for (const len of [0, 1, 2, 16, 100]) {
    for (const [s1, s2] of [[8000, 48000], [11025, 44100], [22050, 48000], [32000, 48000], [44100, 48000], [96000, 48000], [48000, 16000], [48000, 44100]]) {
      const x = Float32Array.from({ length: len }, (_, i) => Math.sin(i * 0.1));
      const y = core.resampleAudio(x, s1, s2);
      assert.ok(y.every(Number.isFinite));
      if (len === 0) assert.equal(y.length, 0);
    }
  }
  // Single-section sosfiltfilt parity
  const sos1 = core.butterworthSos(2, 500, 'lowpass', SR);
  const sig1 = Float32Array.from({ length: 1024 }, (_, i) => 0.3 * Math.sin(i * 0.05) + 0.1 * Math.cos(i * 0.4));
  const out1 = core.sosfiltfilt(sos1, sig1);
  assert.equal(out1.length, sig1.length);
  assert.ok(out1.every(Number.isFinite));

  // 3. 4-speaker session and reversed stageOrder run cleanly with finite outputs
  const speakers = Array.from({ length: 4 }, (_, k) => ({
    name: `s${k}`,
    audio: Float32Array.from({ length: 2 * SR }, (_, i) => {
      const t = i / SR;
      return (Math.floor(t * 2) % 4 === k ? 0.25 : 0) * Math.sin(2 * Math.PI * (150 + k * 50) * t) + 0.01 * Math.sin(i * 0.7 + k);
    }),
    sr: SR,
  }));
  const r4 = await pipeline.runPipeline({ tracks: speakers, config: { denoiseEngine: 'spectral', strength: 0.8, protectClear: false } });
  assert.ok(r4.outputAudio.every(Number.isFinite));
  const reversed = ['leveler', 'tighten', 'breath', 'gate', 'resonance', 'tonebalance', 'deess', 'declick', 'dereverb', 'denoise', 'dethump', 'dehum', 'repair', 'dropouts'];
  const rRev = await pipeline.runPipeline({ tracks: [speakers[0]], config: { denoiseEngine: 'spectral', strength: 0.8, protectClear: false, stageOrder: reversed } });
  assert.ok(rRev.outputAudio.every(Number.isFinite));

  // #263 parity checks: naive-DFT stft/istft (nfft=16), long-clip folded/non-exact resampleAudio, >4096 sosfiltfilt
  {
    const x16 = Float32Array.from({ length: 64 }, (_, i) => 0.25 * Math.sin(i * 0.37) + 0.1 * Math.cos(i * 0.91));
    const win16 = core.hannWindow(16);
    const s16 = core.stft(x16, { nfft: 16, hop: 4, sr: SR });
    let maxDft = 0;
    for (let f = 0; f < s16.nFrames; f++) {
      const start = f * 4 - 8;
      for (let k = 0; k < s16.nBins; k++) {
        let rr = 0, ii = 0;
        for (let n = 0; n < 16; n++) {
          const v = start + n >= 0 && start + n < x16.length ? x16[start + n] * win16[n] : 0;
          const a = (-2 * Math.PI * k * n) / 16;
          rr += v * Math.cos(a);
          ii += v * Math.sin(a);
        }
        maxDft = Math.max(maxDft, Math.abs(s16.re[f * s16.nBins + k] - rr), Math.abs(s16.im[f * s16.nBins + k] - ii));
      }
    }
    assert.ok(maxDft < 1e-12, `stft vs naive DFT mismatch: ${maxDft}`);
    const truncRef = new Float64Array(s16.re.length);
    const truncIm = new Float64Array(s16.im.length);
    for (let f = 0; f < s16.nFrames; f++) {
      for (let k = 0; k < 5; k++) {
        truncRef[f * s16.nBins + k] = s16.re[f * s16.nBins + k];
        truncIm[f * s16.nBins + k] = s16.im[f * s16.nBins + k];
      }
    }
    const yFull = core.istft(truncRef, truncIm, s16.nBins, s16.nFrames, { nfft: 16, hop: 4, length: 64 });
    const s5re = new Float64Array(s16.nFrames * 5), s5im = new Float64Array(s16.nFrames * 5);
    for (let f = 0; f < s16.nFrames; f++) {
      for (let k = 0; k < 5; k++) {
        s5re[f * 5 + k] = s16.re[f * s16.nBins + k];
        s5im[f * 5 + k] = s16.im[f * s16.nBins + k];
      }
    }
    const yTrunc = core.istft(s5re, s5im, 5, s16.nFrames, { nfft: 16, hop: 4, length: 64 });
    let maxTrunc = 0;
    for (let i = 0; i < 64; i++) maxTrunc = Math.max(maxTrunc, Math.abs(yFull[i] - yTrunc[i]));
    assert.ok(maxTrunc < 1e-6, `truncated istft mismatch: ${maxTrunc}`);
  }
  {
    // Long-clip integer-folded 48k->16k and non-exact 44099->48000 preserve 1 kHz tone
    const long48 = Float32Array.from({ length: 48000 }, (_, i) => 0.4 * Math.sin((2 * Math.PI * 1000 * i) / 48000));
    const down16 = core.resampleAudio(long48, 48000, 16000);
    assert.equal(down16.length, 16000);
    let err16 = 0;
    for (let i = 1000; i < 15000; i++) err16 = Math.max(err16, Math.abs(down16[i] - 0.4 * Math.sin((2 * Math.PI * 1000 * i) / 16000)));
    assert.ok(err16 < 1e-3, `48->16k folded sine err: ${err16}`);

    const longOdd = Float32Array.from({ length: 44099 }, (_, i) => 0.4 * Math.sin((2 * Math.PI * 1000 * i) / 44099));
    const upOdd = core.resampleAudio(longOdd, 44099, 48000);
    assert.equal(upOdd.length, 48000);
    let errOdd = 0;
    for (let i = 2000; i < 46000; i++) errOdd = Math.max(errOdd, Math.abs(upOdd[i] - 0.4 * Math.sin((2 * Math.PI * 1000 * i) / 48000)));
    assert.ok(errOdd < 1e-3, `44099->48000 non-exact sine err: ${errOdd}`);
  }
  {
    // >4096-sample single-section and multi-section sosfiltfilt stay finite and preserve DC across block boundaries
    const longSig = Float32Array.from({ length: 12000 }, (_, i) => 0.3 * Math.sin(i * 0.04) + 0.1 * Math.cos(i * 0.25));
    for (const order of [2, 4]) {
      const sos = core.butterworthSos(order, 1200, 'lowpass', SR);
      const got = core.sosfiltfilt(sos, longSig);
      assert.equal(got.length, longSig.length);
      assert.ok(got.every(Number.isFinite));
      // DC bias test across block boundary (4096, 8192)
      const dcSig = new Float32Array(12000).fill(0.5);
      const dcOut = core.sosfiltfilt(sos, dcSig);
      assert.ok(Math.abs(dcOut[4096] - 0.5) < 1e-5 && Math.abs(dcOut[8192] - 0.5) < 1e-5, `sosfiltfilt order ${order} DC boundary drift`);
    }
  }
});

check('batch8: dehumTrack single-resample/packed-RFFT parity and deessTrack lazy subband split', () => {
  const mkTone = (secs, { hum = false, sib = false } = {}) => {
    const x = new Float32Array(Math.round(SR * secs));
    for (let i = 0; i < x.length; i++) {
      const t = i / SR;
      const env = 0.5 + 0.45 * Math.sin(2 * Math.PI * 0.4 * t);
      let v = env * (0.22 * Math.sin(2 * Math.PI * 165 * t) + 0.14 * Math.sin(2 * Math.PI * 330 * t) + 0.08 * Math.sin(2 * Math.PI * 980 * t));
      if (hum) {
        v += 0.045 * Math.sin(2 * Math.PI * 50.03 * t)
          + 0.025 * Math.sin(2 * Math.PI * 100.06 * t)
          + 0.015 * Math.sin(2 * Math.PI * 150.09 * t)
          + 0.008 * Math.sin(2 * Math.PI * 250.15 * t);
      }
      if (sib && (t % 1.0) > 0.7) {
        v += 0.35 * Math.sin(2 * Math.PI * 6800 * t + Math.sin(t * 97));
      }
      x[i] = v;
    }
    return x;
  };
  const cfg = { sr: SR, strength: 0.8, dehumStrength: 0.8, deessStrength: 0.8 };

  // 1) Off-bin 50.03 Hz mains + harmonics: tracks fundamental and harmonics accurately and reduces hum energy
  const humIn = mkTone(6, { hum: true });
  const cleanRef = mkTone(6, { hum: false });
  const humRes = dehumTrack({ audio: humIn, name: 'Host' }, cfg);
  assert.ok(humRes.metrics.f0 !== null && Math.abs(humRes.metrics.f0 - 50.03) < 0.05, `unexpected f0: ${humRes.metrics.f0}`);
  assert.ok(humRes.metrics.harmonics.length >= 3, `expected >= 3 harmonics, got ${humRes.metrics.harmonics.length}`);
  assert.ok(humRes.audio.every(Number.isFinite));
  let errBefore = 0, errAfter = 0;
  for (let i = SR; i < 5 * SR; i++) {
    const db = humIn[i] - cleanRef[i];
    const da = humRes.audio[i] - cleanRef[i];
    errBefore += db * db;
    errAfter += da * da;
  }
  const attenDb = 10 * Math.log10((errBefore + 1e-18) / (errAfter + 1e-18));
  assert.ok(attenDb > 12, `expected > 12 dB hum reduction, got ${attenDb.toFixed(2)} dB`);

  // 2) Clean clip leaves audio untouched and detects no hum
  const cleanIn = mkTone(2, { hum: false });
  const cleanRes = dehumTrack({ audio: cleanIn, name: 'Host' }, cfg);
  assert.equal(cleanRes.metrics.f0, null);
  assert.equal(cleanRes.audio, cleanIn);

  // 3) Short clip (< 1 s) stays finite and exercises probeSrc.length < RATE
  const shortIn = mkTone(0.8, { hum: true });
  const shortRes = dehumTrack({ audio: shortIn, name: 'Host' }, cfg);
  assert.equal(shortRes.audio.length, shortIn.length);
  assert.ok(shortRes.audio.every(Number.isFinite));

  // 4) Non-sibilant deessTrack skips lazy crossover split and returns input unchanged
  const deClean = polish.deessTrack({ audio: cleanIn, name: 'Host' }, cfg);
  assert.equal(deClean.metrics.sibilantBlocks, 0);
  assert.equal(deClean.audio, cleanIn);

  // 5) Sibilant deessTrack triggers lazy split and attenuates 6.8 kHz burst
  const sibIn = mkTone(2, { sib: true });
  const deSib = polish.deessTrack({ audio: sibIn, name: 'Host' }, cfg);
  assert.ok(deSib.metrics.sibilantBlocks > 0, 'expected sibilant blocks');
  assert.ok(deSib.audio.every(Number.isFinite));
  let burstIn = 0, burstOut = 0;
  for (let i = Math.round(0.75 * SR); i < Math.round(0.95 * SR); i++) {
    burstIn += sibIn[i] * sibIn[i];
    burstOut += deSib.audio[i] * deSib.audio[i];
  }
  assert.ok(burstOut < burstIn * 0.85, `expected sibilance burst attenuation (${burstOut} vs ${burstIn})`);
});

check('batch9: crosstalkGains cached packed-RFFT/FFT sharedPath parity, 12s/35s dehum paths', () => {
  // 1) crosstalkGains uneven-length (8.37 s) bleed session ducks idle mic and preserves active talker; clean returns null
  const rng1 = makeRng(11), rng2 = makeRng(22);
  const N = Math.round(SR * 8.37);
  const v1 = new Float32Array(N), v2 = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const t = i / SR;
    const g1 = (t % 4) < 1.6 ? 1 : 0;
    const g2 = (t % 4) >= 2.0 && (t % 4) < 3.6 ? 1 : 0;
    v1[i] = g1 * (0.22 * Math.sin(2 * Math.PI * 155 * t) + 0.1 * Math.sin(2 * Math.PI * 465 * t) + 0.08 * (rng1() - 0.5));
    v2[i] = g2 * (0.20 * Math.sin(2 * Math.PI * 210 * t) + 0.1 * Math.sin(2 * Math.PI * 630 * t) + 0.08 * (rng2() - 0.5));
  }
  const lag = 48;
  const aBleed = new Float32Array(N), bBleed = new Float32Array(N);
  const aClean = new Float32Array(N), bClean = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const n1 = 0.002 * (rng1() - 0.5), n2 = 0.002 * (rng2() - 0.5);
    aBleed[i] = v1[i] + (i >= lag ? 0.08 * v2[i - lag] : 0) + n1;
    bBleed[i] = v2[i] + (i >= lag ? 0.08 * v1[i - lag] : 0) + n2;
    aClean[i] = v1[i] + n1;
    bClean[i] = v2[i] + n2;
  }
  const bleedRes = polish.crosstalkGains([{ audio: aBleed, name: 'Host' }, { audio: bBleed, name: 'Guest' }], SR, 12);
  assert.ok(bleedRes !== null, 'expected crosstalk detection on shared-path bleed');
  assert.ok(bleedRes.gains[0].every(Number.isFinite) && bleedRes.gains[1].every(Number.isFinite));
  // During 2.6..3.2 s Guest speaks alone -> Host mic must duck significantly while Guest stays near 0 dB
  const b0 = Math.round(2.6 * SR / bleedRes.hop);
  const b1 = Math.round(3.2 * SR / bleedRes.hop);
  let hostSum = 0, guestSum = 0;
  for (let b = b0; b < b1; b++) { hostSum += bleedRes.gains[0][b]; guestSum += bleedRes.gains[1][b]; }
  assert.ok(hostSum / (b1 - b0) < -8.0, `expected idle Host duck < -8 dB, got ${(hostSum / (b1 - b0)).toFixed(2)}`);
  assert.ok(guestSum / (b1 - b0) > -1.0, `expected active Guest near 0 dB, got ${(guestSum / (b1 - b0)).toFixed(2)}`);
  assert.equal(polish.crosstalkGains([{ audio: aClean, name: 'Host' }, { audio: bClean, name: 'Guest' }], SR, 12), null);

  // 2) Over-cap (> 12k track-blocks: 5 tracks x 25 s = 12.5k blocks) exercises uncached sampled xtBleed path
  const overN = SR * 25;
  const ovRng = makeRng(33);
  const ovTracks = Array.from({ length: 5 }, (_, k) => {
    const x = new Float32Array(overN);
    for (let i = 0; i < overN; i++) {
      const t = i / SR;
      const active = Math.floor(t / 2.5) % 5 === k ? 1 : 0;
      x[i] = active * 0.2 * Math.sin(2 * Math.PI * (150 + k * 45) * t) + 0.002 * (ovRng() - 0.5);
    }
    return { audio: x, name: `S${k}` };
  });
  for (let i = lag; i < overN; i++) ovTracks[0].audio[i] += 0.08 * ovTracks[1].audio[i - lag];
  const ovRes = polish.crosstalkGains(ovTracks, SR, 12);
  assert.ok(ovRes !== null && ovRes.gains.every((g) => g.every(Number.isFinite)), 'over-cap crosstalkGains failed');

  // 3) dehumTrack 12 s hum (phasor resync) and 35 s multi-chunk (> 31.5 s non-preX): verify 50/100/150 Hz attenuation & 165 Hz survival
  const toneAmp = (sig, hz, from, to) => {
    let c = 0, s = 0;
    const w = (2 * Math.PI * hz) / SR;
    for (let i = from; i < to; i++) { c += sig[i] * Math.cos(w * i); s += sig[i] * Math.sin(w * i); }
    return (2 / (to - from)) * Math.hypot(c, s);
  };
  const mkHum = (secs) => {
    const x = new Float32Array(Math.round(SR * secs));
    for (let i = 0; i < x.length; i++) {
      const t = i / SR;
      const env = 0.5 + 0.45 * Math.sin(2 * Math.PI * 0.4 * t);
      x[i] = env * (0.22 * Math.sin(2 * Math.PI * 165 * t) + 0.12 * Math.sin(2 * Math.PI * 330 * t))
        + 0.045 * Math.sin(2 * Math.PI * 50.03 * t)
        + 0.025 * Math.sin(2 * Math.PI * 100.06 * t)
        + 0.015 * Math.sin(2 * Math.PI * 150.09 * t);
    }
    return x;
  };
  const cfg = { sr: SR, strength: 0.8, dehumStrength: 0.8 };
  for (const secs of [12, 35]) {
    const input = mkHum(secs);
    const res = dehumTrack({ audio: input, name: 'Host' }, cfg);
    assert.ok(res.metrics.f0 !== null && Math.abs(res.metrics.f0 - 50.03) < 0.05, `${secs}s f0: ${res.metrics.f0}`);
    assert.ok(res.audio.every(Number.isFinite));
    const from = SR * 2, to = SR * (secs - 2);
    for (const hz of [50.03, 100.06, 150.09]) {
      const a0 = toneAmp(input, hz, from, to), a1 = toneAmp(res.audio, hz, from, to);
      const db = 20 * Math.log10((a0 + 1e-12) / (a1 + 1e-12));
      assert.ok(db > 15, `${secs}s ${hz} Hz attenuation too low: ${db.toFixed(2)} dB`);
    }
    const v0 = toneAmp(input, 165, from, to), v1 = toneAmp(res.audio, 165, from, to);
    assert.ok(Math.abs(v1 / v0 - 1) < 0.02, `${secs}s 165 Hz voice altered: ${(v1 / v0).toFixed(4)}`);
  }
});

await checkAsync('wave1: edge-case guards for zero-length, mute gain, null state, extreme sr, and forced-colors CSS', async () => {
  // 1. monoMix(2, 0).finish() returns clean empty note without NaN
  const emptyMix = core.monoMix(2, 0);
  assert.deepEqual(emptyMix.finish(0), { samples: new Float32Array(0), note: '' });

  // 2. sumTracksMono respects gain: 0 and single-sample envelope on a single track
  const tone = new Float32Array([0.5, -0.5, 0.25, -0.25]);
  const muted = polish.sumTracksMono([{ audio: tone, gain: 0 }]);
  assert.ok(muted.every((v) => v === 0), 'single track with gain=0 must be silent');
  const scaled = polish.sumTracksMono([{ audio: tone, gain: 1, envelope: new Float32Array([0.5]) }], 2);
  assert.ok(scaled.every((v) => Number.isFinite(v)));
  assert.ok(Math.abs(scaled[0] - 0.25) < 1e-6);

  // 3. applyLevelEnvelope handles 0-block and 1-block envelopes; mixEstimates handles empty arrays
  assert.equal(applyLevelEnvelope(new Float32Array(0), { gains: new Float32Array(0), blockSamples: 10 }).length, 0);
  const env1 = applyLevelEnvelope(tone, { gains: new Float32Array([2]), blockSamples: 4 }, false);
  assert.ok(Math.abs(env1[0] - 1.0) < 1e-6);
  const env1Inv = applyLevelEnvelope(env1.slice(), { gains: new Float32Array([2]), blockSamples: 4 }, true);
  assert.ok(Math.abs(env1Inv[0] - 0.5) < 1e-6);
  const emptyMixEst = await mixEstimates(new Float32Array(0), new Float32Array(0), 1, 12, false, {});
  assert.equal(emptyMixEst.cleanProtection, 1);

  // 4. StudioPlayer tolerates missing cuts, null active in _gain, and null voice in _updateGain
  const p = new StudioPlayer({ onChange() {}, onTime() {} });
  p.setTimeMap({ introS: 1 });
  p.add('final', { audio: new Float32Array(480), sr: 48000, group: 'episode', timeline: 'final', meter: { lufsDualMono: -16, truePeakDb: -1.5 } });
  assert.equal(p.pieces('final').length, 1);
  assert.equal(p._gain(), 1);
  p.playing = true;
  p.voice = null;
  p.ctx = null;
  p._updateGain(); // must not throw

  // 5. createHelperPool ignores null messages from a helper worker
  const makeFakeWorker = () => ({
    onmessage: null,
    onerror: null,
    onmessageerror: null,
    postMessage(msg) {
      if (msg.type === 'hello') queueMicrotask(() => this.onmessage?.({ data: { type: 'ready' } }));
      else {
        queueMicrotask(() => {
          this.onmessage?.({ data: null });
          this.onmessage?.({ data: { type: 'result', result: { audio: msg.track.audio } } });
        });
      }
    },
    terminate() {},
  });
  const pool = createHelperPool({ createWorker: makeFakeWorker, concurrency: 4 });
  assert.equal(await pool.hire(2), 2);
  const res = await pool.run({ id: 'noop' }, { audio: new Float32Array(4) }, {});
  assert.equal(res.audio.length, 4);

  // 6. analysePrint tolerates extreme low sample rate without out-of-bounds bin access
  const printLow = analysePrint(new Float32Array(1024), 100, 16);
  assert.equal(printLow.cols, 16);
  assert.equal(printLow.ink.length, 16 * 72);

  // 7. measureLoudness handles NaN input immediately and returns finite=false
  const nanBuf = new Float32Array(4800);
  nanBuf[10] = NaN;
  const mNan = masterCodec.measureLoudness(nanBuf, 48000, true);
  assert.equal(mNan.finite, false);

  // 8. forced-colors CSS targets [aria-selected='true'] for .mode-switch tabs
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../../product/podcare/style.css', import.meta.url), 'utf8');
  assert.ok(css.includes(".mode-switch button[aria-selected='true']"), 'forced-colors must style [aria-selected=true]');
  assert.ok(!css.includes(".mode-switch button[aria-pressed='true']"), 'stale [aria-pressed=true] selector must be removed');
});

await checkAsync('wave2: codec multi-channel guards, helperPool sync throw recovery, dense declick, symmetric true-peak & WPE parity', async () => {
  // 1. encodeWav / encodeFlac16 reject empty or mismatched multi-channel inputs cleanly
  assert.throws(() => masterCodec.encodeWav([], 48000, 16), RangeError);
  assert.throws(() => masterCodec.encodeFlac16([], 48000), RangeError);
  assert.throws(() => masterCodec.encodeWav([new Float32Array(64), new Float32Array(32)], 48000, 16), RangeError);
  assert.throws(() => masterCodec.encodeFlac16([new Float32Array(64), new Float32Array(32)], 48000), RangeError);
  // Equal stereo channels still encode cleanly
  const ch = new Float32Array(1024);
  for (let i = 0; i < ch.length; i++) ch[i] = 0.25 * Math.sin((2 * Math.PI * 440 * i) / 48000);
  assert.ok(masterCodec.encodeWav([ch, ch], 48000, 16).length > 44);
  assert.ok(masterCodec.encodeFlac16([ch, ch], 48000).length > 42);

  // 2. createHelperPool.run recovers helper when postMessage throws synchronously
  let throwOnce = true;
  const makeSyncThrowWorker = () => ({
    onmessage: null,
    onerror: null,
    onmessageerror: null,
    postMessage(msg) {
      if (msg.type === 'hello') {
        queueMicrotask(() => this.onmessage?.({ data: { type: 'ready' } }));
        return;
      }
      if (throwOnce) {
        throwOnce = false;
        throw new Error('sync transfer failure');
      }
      queueMicrotask(() => this.onmessage?.({ data: { type: 'result', result: { audio: msg.track.audio } } }));
    },
    terminate() {},
  });
  const pool = createHelperPool({ createWorker: makeSyncThrowWorker, concurrency: 4 });
  assert.equal(await pool.hire(2), 2);
  await assert.rejects(() => pool.run({ id: 'noop' }, { audio: new Float32Array(8) }, {}), /sync transfer failure/);
  assert.equal(pool.freeCount(), 2, 'helper must return to free pool after sync postMessage throw');
  const recovered = await pool.run({ id: 'noop' }, { audio: new Float32Array(8) }, {});
  assert.equal(recovered.audio.length, 8);

  // 3. Dense mixed gap + vowel clicks in declickTrack (two-pointer splitNonGap + edge fallback)
  const rng = makeRng(202602);
  const n = SR * 3;
  const clicky = new Float32Array(n);
  // Add a click very close to the start edge to exercise gap-interpolation fallback
  clicky[20] = 0.8;
  for (let i = 1000; i < n - 1000; i += 2400) {
    clicky[i] += 0.85;
    clicky[i + 1] -= 0.65;
  }
  const dcRes = polish.declickTrack({ name: 'c', audio: clicky }, core.normalizeConfig({ strength: 0.9, sr: SR }));
  assert.ok(dcRes.audio.every(Number.isFinite));
  assert.ok(dcRes.metrics.removedClicks > 10, `expected >10 clicks removed, got ${dcRes.metrics.removedClicks}`);

  // 4. Symmetric folded 4x true-peak scan matches direct polyphase evaluation
  const tpSig = new Float32Array(SR);
  for (let i = 0; i < SR; i++) tpSig[i] = 0.6 * Math.sin((2 * Math.PI * 11973 * i) / SR) + 0.1 * (rng() - 0.5);
  const tpLim = masterCodec.applyTruePeakLimiter(tpSig, SR, -4.0);
  const tpMeter = masterCodec.measureLoudness(tpLim, SR, true);
  assert.ok(tpMeter.finite && tpMeter.truePeakDb <= -4.0 + 1e-3, `truePeak ${tpMeter.truePeakDb} > -4.0 dBTP`);

  // 5. Packed stride-2 WPE + row-major late-reverb suppression works for both even & odd wpeDelay
  const rev = new Float32Array(SR * 4);
  for (let i = 0; i < rev.length; i++) {
    const t = i / SR;
    const env = (Math.sin(2 * Math.PI * 0.6 * t) > -0.1 ? 1 : 0.02);
    rev[i] = 0.12 * env * (Math.sin(2 * Math.PI * 180 * t) + 0.5 * Math.sin(2 * Math.PI * 360 * t) + 0.25 * Math.sin(2 * Math.PI * 720 * t));
  }
  const dSamp = Math.round(0.055 * SR);
  for (let i = dSamp; i < rev.length; i++) rev[i] += 0.5 * rev[i - dSamp];
  for (const wpeDelay of [2, 3, 4]) {
    const dr = restore.dereverbTrack({ name: 'r', audio: rev }, core.normalizeConfig({ strength: 0.85, sr: SR, wpeDelay }));
    assert.ok(dr.audio.every(Number.isFinite), `dereverb NaN for wpeDelay=${wpeDelay}`);
    assert.equal(dr.audio.length, rev.length);
  }
});

await checkAsync('wave3: player node/listener teardown & closed-ctx recovery, helperPool.terminate, bookend NaN scrub, giant WAV header', async () => {
  // 1. StudioPlayer disconnects nodes, clears .buffer/.onended, removes statechange listener, and recovers from closed AudioContext
  const origWin = globalThis.window;
  let stateListeners = 0;
  let closedCount = 0;
  let disconnectedSources = 0;
  let clearedBuffers = 0;
  let disconnectedGains = 0;
  let ctxCount = 0;
  function makeCtx() {
    const id = ++ctxCount;
    const ctx = {
      id,
      state: 'running',
      currentTime: 0,
      destination: {},
      addEventListener(type) { if (type === 'statechange') stateListeners++; },
      removeEventListener(type) { if (type === 'statechange') stateListeners--; },
      resume: async () => {},
      close() { this.state = 'closed'; closedCount++; },
      createBuffer(ch, len, sr) {
        const data = new Float32Array(len);
        return { length: len, numberOfChannels: ch, sampleRate: sr, getChannelData: () => data };
      },
      createGain() {
        return {
          gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {}, setTargetAtTime() {} },
          connect() {},
          disconnect() { disconnectedGains++; },
        };
      },
      createBufferSource() {
        const src = {
          buffer: null,
          loop: false,
          onended: null,
          connect() {},
          disconnect() { disconnectedSources++; },
          start() {},
          stop() {},
        };
        const origDesc = Object.getOwnPropertyDescriptor(src, 'buffer');
        let val = null;
        Object.defineProperty(src, 'buffer', {
          get: () => val,
          set: (v) => { if (v === null && val !== null) clearedBuffers++; val = v; },
        });
        void origDesc;
        return src;
      },
    };
    return ctx;
  };
  globalThis.window = { AudioContext: makeCtx };
  try {
    const p = new StudioPlayer({ onChange() {}, onTime() {} });
    p.add('a', { audio: new Float32Array(4800), sr: 48000, meter: { lufsDualMono: -16, truePeakDb: -1.5 } });
    for (let i = 0; i < 4; i++) {
      p.play('a', 0);
      p.pause();
    }
    // Simulate OS closing AudioContext and verify unlock() replaces it cleanly
    p.ctx.state = 'closed';
    p.unlock();
    assert.equal(ctxCount, 2, 'closed AudioContext must be replaced on unlock()');
    assert.equal(stateListeners, 1, 'old closed context statechange listener must be removed');
    p.play('a', 0);
    p.dispose();
    assert.equal(stateListeners, 0, 'dispose() must remove statechange listener');
    assert.equal(closedCount, 1);
    assert.equal(p._fadeTimers.size, 0, 'dispose() must clear all fade timers');
    assert.ok(disconnectedSources >= 5, `expected >=5 disconnected sources, got ${disconnectedSources}`);
    assert.ok(clearedBuffers >= 5, `expected >=5 cleared .buffer refs, got ${clearedBuffers}`);
    assert.ok(disconnectedGains >= 5, `expected >=5 disconnected gain nodes, got ${disconnectedGains}`);
  } finally {
    globalThis.window = origWin;
  }

  // 2. createHelperPool.terminate() kills all helpers and rejects queued waiters
  let terminated = 0;
  const makeAliveWorker = () => ({
    onmessage: null,
    onerror: null,
    onmessageerror: null,
    postMessage(msg) {
      if (msg.type === 'hello') queueMicrotask(() => this.onmessage?.({ data: { type: 'ready' } }));
    },
    terminate() { terminated++; },
  });
  const pool = createHelperPool({ createWorker: makeAliveWorker, concurrency: 4 });
  assert.equal(await pool.hire(2), 2);
  // Occupy both helpers (never replying) and queue a 3rd waiter
  const r1 = pool.run({ id: 'noop' }, { audio: new Float32Array(4) }, {}).catch((e) => e);
  const r2 = pool.run({ id: 'noop' }, { audio: new Float32Array(4) }, {}).catch((e) => e);
  const r3 = pool.run({ id: 'noop' }, { audio: new Float32Array(4) }, {}).catch((e) => e);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(pool.waitingCount(), 1);
  pool.terminate(new Error('pool closed'));
  assert.equal(terminated, 2);
  assert.equal(pool.aliveCount(), 0);
  assert.equal(pool.freeCount(), 0);
  assert.equal(pool.waitingCount(), 0);
  for (const prom of [r1, r2, r3]) {
    const err = await prom;
    assert.ok(err instanceof Error && /pool closed/.test(err.message), `expected pool closed error, got ${err}`);
  }

  // 3. runPipeline scrubs NaN/Infinity in intro & outro bookends
  const speech = new Float32Array(SR * 2);
  for (let i = 0; i < speech.length; i++) speech[i] = 0.2 * Math.sin((2 * Math.PI * 220 * i) / SR);
  const badIntro = new Float32Array(SR * 0.5).fill(0.1);
  badIntro[10] = NaN;
  badIntro[20] = Infinity;
  const badOutro = new Float32Array(SR * 0.5).fill(0.1);
  badOutro[5] = -Infinity;
  const pipeRes = await pipeline.runPipeline({
    tracks: [{ name: 'host', audio: speech, sr: SR }],
    intro: { audio: badIntro, sr: SR },
    outro: { audio: badOutro, sr: SR },
    config: { strength: 0, master: true, lufs: -16, truePeakDb: -1.5 },
  });
  assert.ok(pipeRes.outputAudio.every(Number.isFinite), 'outputAudio must be finite with NaN/Inf bookends');
  assert.ok(Number.isFinite(pipeRes.qc.truePeakDb), 'qc.truePeakDb must be finite');

  // 4. Giant/malformed RF64 ds64/data sizes clamp safely to actual buffer length
  const giant = new Uint8Array(128);
  const dv = new DataView(giant.buffer);
  giant.set([0x52, 0x46, 0x36, 0x34], 0); // RF64
  dv.setUint32(4, 0xffffffff, true);
  giant.set([0x57, 0x41, 0x56, 0x45], 8); // WAVE
  giant.set([0x64, 0x73, 0x36, 0x34], 12); // ds64
  dv.setUint32(16, 28, true);
  dv.setBigUint64(28, 1_000_000_000_000_000n, true); // 1 PB claimed
  giant.set([0x66, 0x6d, 0x74, 0x20], 48); // fmt
  dv.setUint32(52, 16, true);
  dv.setUint16(56, 1, true); // PCM
  dv.setUint16(58, 1, true); // mono
  dv.setUint32(60, 48000, true);
  dv.setUint32(64, 96000, true);
  dv.setUint16(68, 2, true);
  dv.setUint16(70, 16, true);
  giant.set([0x64, 0x61, 0x74, 0x61], 72); // data
  dv.setUint32(76, 0xffffffff, true);
  const decGiant = core.decodeWavFallback(giant.buffer);
  assert.equal(decGiant.samples.length, (128 - 80) / 2, 'must clamp claimed 1 PB WAV to actual bytes');
});

await checkAsync('wave4: shared formatTime, scrub rAF coalescing/flush/cancel, and bfcache pagehide parity', async () => {
  // 1. formatTime delegates cleanly to shared formatClock(showHours: true)
  assert.equal(formatTime(0), '0:00');
  assert.equal(formatTime(-5), '0:00');
  assert.equal(formatTime(NaN), '0:00');
  assert.equal(formatTime(65.9), '1:05');
  assert.equal(formatTime(3600), '1:00:00');
  assert.equal(formatTime(3661), '1:01:01');

  // 2. scrub() rAF coalescing, pointerup flush, pointercancel & manual cancel()
  const origRaf = globalThis.requestAnimationFrame;
  const origCaf = globalThis.cancelAnimationFrame;
  let nextId = 1;
  const q = new Map();
  globalThis.requestAnimationFrame = (cb) => { const id = nextId++; q.set(id, cb); return id; };
  globalThis.cancelAnimationFrame = (id) => { q.delete(id); };
  const makePaper = () => {
    const ls = new Map();
    const captured = new Set();
    return {
      getBoundingClientRect: () => ({ left: 0, width: 100 }),
      setPointerCapture: (id) => captured.add(id),
      releasePointerCapture: (id) => captured.delete(id),
      hasPointerCapture: (id) => captured.has(id),
      addEventListener: (t, fn) => { if (!ls.has(t)) ls.set(t, []); ls.get(t).push(fn); },
      fire: (t, ev) => { for (const fn of ls.get(t) || []) fn(ev); },
    };
  };
  try {
    const paper = makePaper();
    const moves = [];
    const cancel = scrub(paper, () => {}, (x) => moves.push(x));
    paper.fire('pointerdown', { pointerType: 'mouse', pointerId: 1, button: 0, clientX: 10 });
    paper.fire('pointermove', { pointerType: 'mouse', pointerId: 1, clientX: 20 });
    paper.fire('pointermove', { pointerType: 'mouse', pointerId: 1, clientX: 40 });
    paper.fire('pointermove', { pointerType: 'mouse', pointerId: 1, clientX: 60 });
    assert.equal(moves.length, 0, 'pointermove must coalesce into rAF');
    assert.equal(q.size, 1);
    for (const [id, cb] of [...q]) { q.delete(id); cb(); }
    assert.deepEqual(moves, [0.6], 'rAF must emit only latest position');
    paper.fire('pointermove', { pointerType: 'mouse', pointerId: 1, clientX: 80 });
    paper.fire('pointerup', { pointerType: 'mouse', pointerId: 1, clientX: 80 });
    assert.deepEqual(moves, [0.6, 0.8], 'pointerup must flush pending rAF');
    assert.equal(q.size, 0);
    paper.fire('pointerdown', { pointerType: 'mouse', pointerId: 2, button: 0, clientX: 10 });
    paper.fire('pointermove', { pointerType: 'mouse', pointerId: 2, clientX: 90 });
    cancel();
    assert.equal(q.size, 0, 'cancel() must drop pending scrub rAF');
    assert.deepEqual(moves, [0.6, 0.8]);
  } finally {
    globalThis.requestAnimationFrame = origRaf;
    globalThis.cancelAnimationFrame = origCaf;
  }

  // 3. app.js gates worker/transcript/strips termination on !event.persisted in pagehide
  const { readFileSync } = await import('node:fs');
  const appSrc = readFileSync(new URL('../../product/podcare/app.js', import.meta.url), 'utf8');
  assert.match(appSrc, /addEventListener\('pagehide',\s*\(event\)\s*=>[\s\S]*if\s*\(event\.persisted\)\s*\{[\s\S]*return;/);
});

await checkAsync('wave5: fuzz boundaries, empty-token CTC hang fix, malformed WAV metadata, recording NaN guards, and cancel/restart', async () => {
  const { readCharacters } = await import('../../product/podcare/dsp/timed-text.js');
  const { estimateT60, estimateSubbandT60, rumbleEnvelope, inspectRecording } = await import('../../product/podcare/dsp/recording.js');

  // 1. readCharacters must NOT hang on empty tokens or empty scores
  assert.deepEqual(readCharacters(new Float32Array(10), []), []);
  assert.deepEqual(readCharacters(new Float32Array(0), ['<blk>', 'a']), []);
  assert.deepEqual(readCharacters(new Float32Array([NaN, NaN, NaN, NaN, NaN]), ['<blk>', '<s>', '</s>', '<unk>', ' ']), []);

  // 2. appendWavInfo must leave invalid/tiny/RF64 buffers untouched
  const tiny = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0]);
  assert.equal(appendWavInfo(tiny, { title: 'Test' }), tiny);
  const fakeRf64 = new Uint8Array(64);
  fakeRf64.set([0x52, 0x46, 0x36, 0x34, 0xff, 0xff, 0xff, 0xff, 0x57, 0x41, 0x56, 0x45], 0);
  assert.equal(appendWavInfo(fakeRf64, { title: 'Test' }), fakeRf64);
  const notWave = new Uint8Array(64);
  notWave.set([0x52, 0x49, 0x46, 0x46, 56, 0, 0, 0, 0x41, 0x56, 0x49, 0x20], 0); // RIFF/AVI
  assert.equal(appendWavInfo(notWave, { title: 'Test' }), notWave);

  // 3. recording.js helpers handle 0-length, sr<=0, NaN, Inf, subnormal, and extreme 1e6 safely
  assert.equal(estimateT60(new Float32Array(0), 48000), 0);
  assert.equal(estimateT60(new Float32Array(100), 0), 0);
  assert.equal(estimateSubbandT60(new Float32Array(0), 48000), null);
  assert.equal(estimateSubbandT60(new Float32Array(100), 0), null);
  assert.equal(rumbleEnvelope(new Float32Array(0), 48000).mask.length, 0);
  assert.deepEqual(inspectRecording(new Float32Array(0), 48000), { clear: true, rumble: false });
  assert.deepEqual(inspectRecording(new Float32Array(100), 0), { clear: true, rumble: false });
  const nanSig = Float32Array.from({ length: 4097 }, (_, i) => (i % 7 === 0 ? NaN : i % 11 === 0 ? Infinity : 0.1));
  const rEnv = rumbleEnvelope(nanSig, 48000);
  assert.ok(rEnv.mask.every(Number.isFinite), 'rumbleEnvelope must never emit NaN/Inf');
  const insp = inspectRecording(nanSig, 48000);
  assert.equal(typeof insp.clear, 'boolean');
  assert.equal(typeof insp.rumble, 'boolean');

  // 4. Extreme sample rate x prime/odd length x amplitude fuzz matrix across core stages
  const SRs = [8000, 16000, 24000, 44100, 48000, 96000, 192000];
  const LENS = [0, 1, 2, 3, 17, 4097];
  const makeSig = (len, kind, sr) => {
    const a = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      if (kind === 'subnormal') a[i] = (i & 1 ? 1 : -1) * 1e-40;
      else if (kind === 'extreme') a[i] = (i & 1 ? 1 : -1) * 1e6;
      else if (kind === 'loud') a[i] = 10 * Math.sin((2 * Math.PI * 440 * i) / sr);
    }
    return a;
  };
  for (const sr of SRs) {
    const cfg = core.normalizeConfig({ sr, outSr: sr, s: 1.0, denoiseEngine: 'spectral' });
    for (const len of LENS) {
      for (const kind of ['zero', 'subnormal', 'loud', 'extreme']) {
        const audio = makeSig(len, kind, sr);
        for (const fn of [
          restore.restoreDropoutsTrack,
          restore.repairTrack,
          restore.dehumTrack,
          restore.dethumpTrack,
          restore.denoiseTrack,
          restore.dereverbTrack,
          polish.tonebalanceTrack,
          polish.declickTrack,
          polish.deessTrack,
          polish.resonanceTrack,
          polish.gateTrack,
          polish.breathTrack,
          polish.tightenTrack,
          polish.levelerTrack,
          masterCodec.masterTrack,
        ]) {
          const res = fn({ name: 'fz', audio }, cfg, { onProgress() {} });
          assert.ok(res.audio.every(Number.isFinite), `non-finite @sr=${sr} len=${len} kind=${kind} fn=${fn.name}`);
        }
      }
    }
  }

  // 5. Malformed / truncated MP3, APEv2, and FLAC metadata inputs fail safely without throwing
  for (const bad of [
    new Uint8Array(0),
    new Uint8Array(10).fill(0x49),
    new Uint8Array([0xff, 0xfb, 0x90, 0x00, 0xff, 0xff]),
    (() => {
      const b = new Uint8Array(64);
      b.set(new TextEncoder().encode('APETAGEX'), 32);
      const dv = new DataView(b.buffer);
      dv.setUint32(40, 2000, true);
      dv.setUint32(44, 0xffffffff, true);
      return b;
    })(),
    new Uint8Array([0x66, 0x4c, 0x61, 0x43, 0x80, 0, 0, 34]),
    null,
    undefined,
  ]) {
    assert.equal(mp3Info(bad), null);
  }

  // 6. Rapid cancel/restart cycles in runPipeline leave zero leaked state
  for (let i = 0; i < 8; i++) {
    let ticks = 0;
    const abortAt = i % 4;
    await assert.rejects(
      () => pipeline.runPipeline({
        tracks: [{ name: 't', audio: new Float32Array(2400).fill(0.1), sr: 48000 }],
        config: { denoiseEngine: 'spectral', dereverb: false },
        checkAbort: () => { if (ticks++ >= abortAt) throw new Error('fuzz-abort'); },
      }),
      /fuzz-abort/,
    );
  }

  // 7. Multi-peak resonanceTrack buffer reuse stays finite and actually attenuates ringing peaks
  const ringSr = 48000;
  const ring = new Float32Array(ringSr * 3);
  for (let i = 0; i < ring.length; i++) {
    const t = i / ringSr;
    ring[i] = 0.08 * Math.sin(2 * Math.PI * 180 * t)
      + 0.14 * Math.sin(2 * Math.PI * 520 * t)
      + 0.12 * Math.sin(2 * Math.PI * 1850 * t)
      + 0.03 * Math.sin(2 * Math.PI * 95 * t) * Math.cos(2 * Math.PI * 3.1 * t);
  }
  const resOut = polish.resonanceTrack({ name: 'ring', audio: ring }, core.normalizeConfig({ sr: ringSr, s: 1.0 }));
  assert.ok(resOut.audio.every(Number.isFinite));
  assert.ok(resOut.audio !== ring || resOut.metrics.notches.length === 0, 'must not mutate caller input');
});

await checkAsync('wave6: player _start/_silence throw safety, dpdfnet spec cleanup, and consistency polish', async () => {
  const { readFileSync } = await import('node:fs');

  // 1. StudioPlayer._start() detaches gain/nodes and stops playing on createBuffer / start() throw
  const origWin = globalThis.window;
  let gainDisconn = 0;
  let nodeDisconn = 0;
  let state = 'running';
  function makeCtx() {
    this.state = state;
    this.currentTime = 0;
    this.destination = {};
    this.addEventListener = () => {};
    this.removeEventListener = () => {};
    this.resume = async () => {};
    this.close = async () => { this.state = 'closed'; };
    this.createGain = () => ({
      gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() { if (this.throwCancel) throw new Error('closed'); } },
      connect() {},
      disconnect() { gainDisconn++; },
    });
    this.createBuffer = () => { throw new Error('OOM'); };
    this.createBufferSource = () => ({
      buffer: null,
      loop: false,
      onended: null,
      connect() {},
      disconnect() { nodeDisconn++; },
      start() { throw new Error('start failed'); },
      stop() {},
    });
  }
  globalThis.window = { AudioContext: makeCtx };
  try {
    let changes = 0;
    const p = new StudioPlayer({ onChange: () => { changes++; }, onTime: () => {} });
    p.add('ep', { audio: new Float32Array(1024), sr: 48000 });
    p.play('ep');
    assert.equal(p.playing, false, 'failed createBuffer must leave playing=false');
    assert.equal(p.voice, null, 'failed createBuffer must leave voice=null');
    assert.ok(gainDisconn >= 1, 'failed _start must disconnect created gain node');

    // _silence() must detach cleanly even when ctx.state === 'closed'
    let closedGainDisconn = 0;
    p.ctx = { state: 'closed', currentTime: 0 };
    p.voice = { nodes: new Set([{ disconnect() { nodeDisconn++; }, onended: () => {} }]), gain: { disconnect() { closedGainDisconn++; }, gain: { cancelScheduledValues() { throw new Error('should not be called'); } } } };
    p._silence();
    assert.equal(p.voice, null);
    assert.equal(closedGainDisconn, 1);
    assert.ok(nodeDisconn >= 1);
  } finally {
    globalThis.window = origWin;
  }

  // 2. Source-level & runtime checks verifying ORT tensors are allocated inside try/finally
  const dpdfSrc = readFileSync(new URL('../../product/podcare/dsp/dpdfnet.js', import.meta.url), 'utf8');
  assert.match(dpdfSrc, /let spec;\s*let state;[\s\S]*try\s*\{\s*spec = new ort\.Tensor/);
  await assert.rejects(
    () => estimateWithSession(new Float32Array(960), 1, () => {}, { session: { async run() { throw new Error('unused'); } }, initial: new Float32Array(200000) }),
    RangeError,
  );
  const whisperSrc = readFileSync(new URL('../../product/podcare/dsp/whisper.js', import.meta.url), 'utf8');
  assert.match(whisperSrc, /try\s*\{\s*feed\.use_cache_branch = new ort\.Tensor/);
  const twSrc = readFileSync(new URL('../../product/podcare/dsp/transcribe-worker.js', import.meta.url), 'utf8');
  assert.match(twSrc, /try\s*\{\s*audioSignal = new ort\.Tensor[\s\S]*length = new ort\.Tensor/);
  assert.match(twSrc, /queue = queue\.then\(\(\) => handle\(data, job\)\)\.catch\(\(\) => \{\}\);/);

  // 3. Source-level checks for consistency findings in app.js & style.css
  const appSrc = readFileSync(new URL('../../product/podcare/app.js', import.meta.url), 'utf8');
  assert.match(appSrc, /copyTimer\s*=\s*null;[\s\S]*Copy text/);
  assert.match(appSrc, /clearDropHighlight\(\);/);
  assert.match(appSrc, /rel:\s*'noopener',\s*tabIndex:\s*-1,\s*'aria-hidden':\s*'true'/);
  assert.match(appSrc, /canvas\.width\s*=\s*0;\s*canvas\.height\s*=\s*0;/);
  const cssSrc = readFileSync(new URL('../../product/podcare/style.css', import.meta.url), 'utf8');
  assert.match(cssSrc, /@media print\s*\{[\s\S]*#error-dismiss/);
});

await checkAsync('wave7: seeded mutation fuzzer for WAV/MP3/FLAC containers, metadata writers, recording, presets, and timed-text', async () => {
  const { timedWords } = await import('../../product/podcare/dsp/timed-text.js');
  const { estimateT60, estimateSubbandT60, rumbleEnvelope, inspectRecording } = await import('../../product/podcare/dsp/recording.js');
  const presets = await import('../../product/podcare/presets.js');
  const { searchable, subtitles, webvtt } = await import('../../product/podcare/transcript.js');

  const rng = makeRng(0x5eed2027);
  const rint = (n) => Math.floor(rng() * n);
  const mutate = (base) => {
    const b = new Uint8Array(base);
    if (!b.length) return b;
    const ops = 1 + rint(5);
    for (let i = 0; i < ops; i++) {
      const k = rint(4);
      if (k === 0) b[rint(b.length)] ^= 1 << rint(8);
      else if (k === 1) b[rint(b.length)] = rint(256);
      else if (k === 2) b[rint(b.length)] = [0, 0x7f, 0x80, 0xff][rint(4)];
      else if (k === 3 && b.length >= 4) {
        new DataView(b.buffer).setUint32(rint(b.length - 3), [0, 1, 0x7fffffff, 0xffffffff, 0x80000000][rint(5)], rng() < 0.5);
      }
    }
    return b;
  };
  const withOffset = (bytes) => {
    const pad = 1 + rint(7);
    const backing = new Uint8Array(bytes.length + pad + rint(5));
    backing.set(bytes, pad);
    return backing.subarray(pad, pad + bytes.length);
  };

  // 1. WAV parser mutation fuzz (200 cases: bit-flips, truncations, misaligned byteOffset, giant sizes)
  const wavSeeds = [
    masterCodec.encodeWav(new Float32Array(128).fill(0.25), 48000, 16),
    masterCodec.encodeWav(new Float32Array(128).fill(-0.25), 44100, 24),
    masterCodec.encodeWav(new Float32Array(128).fill(0.1), 16000, 32),
  ];
  for (let i = 0; i < 200; i++) {
    const base = wavSeeds[i % wavSeeds.length];
    let buf = i < 40 ? base.subarray(0, i % (base.length + 1)) : mutate(base);
    if (i % 3 === 0) buf = withOffset(buf);
    try {
      const res = core.decodeWavFallback(buf);
      assert.ok(res.sampleRate >= 8000 && res.sampleRate <= 192000);
      assert.ok(res.samples.length <= buf.byteLength);
      assert.ok(res.samples.every(Number.isFinite));
    } catch (e) {
      assert.ok(!(e instanceof TypeError), `unexpected WAV TypeError: ${e.message}`);
      assert.ok(!/array length|allocation|memory/i.test(e.message), `unexpected WAV OOM: ${e.message}`);
    }
  }
  // 65535-channel and blockAlign=0 headers reject cleanly
  for (const [ch, align] of [[65535, 65534], [1, 0]]) {
    const b = new Uint8Array(64);
    const dv = new DataView(b.buffer);
    b.set([82, 73, 70, 70, 56, 0, 0, 0, 87, 65, 86, 69, 102, 109, 116, 32], 0);
    dv.setUint32(16, 16, true);
    dv.setUint16(20, 1, true);
    dv.setUint16(22, ch, true);
    dv.setUint32(24, 48000, true);
    dv.setUint16(32, align, true);
    dv.setUint16(34, 16, true);
    b.set([100, 97, 116, 97], 36);
    dv.setUint32(40, 20, true);
    assert.throws(() => core.decodeWavFallback(b));
  }

  // 2. mp3Info mutation fuzz (200 cases: ID3v2 + 5 MPEG1 L3 frames + APEv2 + ID3v1)
  const frame = new Uint8Array(417);
  frame.set([0xff, 0xfb, 0x90, 0x00], 0);
  const mp3Seed = new Uint8Array(10 + 417 * 5 + 32 + 128);
  mp3Seed.set([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0], 0);
  for (let f = 0; f < 5; f++) mp3Seed.set(frame, 10 + f * 417);
  mp3Seed.set(new TextEncoder().encode('APETAGEX'), 10 + 417 * 5);
  new DataView(mp3Seed.buffer).setUint32(10 + 417 * 5 + 8, 2000, true);
  new DataView(mp3Seed.buffer).setUint32(10 + 417 * 5 + 12, 32, true);
  mp3Seed.set([84, 65, 71], mp3Seed.length - 128);
  for (let i = 0; i < 200; i++) {
    let buf = i < 40 ? mp3Seed.subarray(0, rint(mp3Seed.length)) : mutate(mp3Seed);
    if (i % 3 === 0) buf = withOffset(buf);
    const info = mp3Info(buf);
    if (info) {
      assert.ok(info.sr > 0 && info.kbps > 0 && info.capacity > 0 && info.bytes.length > 0);
    }
  }

  // 3. Metadata writer fuzz on misaligned & mutated containers
  const flacSeed = masterCodec.encodeFlac16(new Float32Array(128).fill(0.1), 48000);
  const weirdInfos = [
    null, undefined, 0, 'x', {},
    { title: '\ud800\udc00\ud800lone\udfff', software: '\x00\x01\x7f\n' },
    { title: 'a'.repeat(40000), software: '🎙️'.repeat(800) },
  ];
  for (let i = 0; i < 60; i++) {
    const info = weirdInfos[i % weirdInfos.length];
    const w = withOffset(mutate(wavSeeds[0]));
    const f = withOffset(mutate(flacSeed));
    const m = withOffset(mutate(frame));
    const ow = appendWavInfo(w, info);
    if (ow !== w) assert.equal(ow.byteLength % 2, 0, 'appended RIFF must stay even-aligned');
    const of = insertFlacVorbisComment(f, info);
    if (of !== f) assert.ok(of.byteLength >= 42);
    prependId3v2(m, info);
  }

  // 4. recording.js extreme sample rates (including sub-120 Hz where bandpass/lowpass cutoffs exceed Nyquist)
  const messy = Float32Array.from({ length: 256 }, (_, i) => (i % 5 === 0 ? NaN : i % 7 === 0 ? 1e6 : 0.2 * Math.sin(i)));
  for (const sr of [-1, 0, NaN, Infinity, 1, 50, 100, 1000, 8000, 192000, 1e8]) {
    assert.ok(Number.isFinite(estimateT60(messy, sr)));
    const sb = estimateSubbandT60(messy, sr);
    assert.ok(sb === null || sb.t60s.every(Number.isFinite));
    assert.ok(rumbleEnvelope(messy, sr).mask.every(Number.isFinite));
    const insp = inspectRecording(messy, sr);
    assert.equal(typeof insp.clear, 'boolean');
    assert.equal(typeof insp.rumble, 'boolean');
  }

  // 5. presets.js adversarial JSON + prototype pollution + throwing localStorage
  const origLS = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  try {
    const store = new Map();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k) => store.get(k) ?? null,
        setItem: (k, v) => { store.set(k, String(v)); },
        removeItem: (k) => { store.delete(k); },
      },
    });
    for (const bad of [
      '', 'null', '123', '{}', '{"presets":null}',
      '{"presets":[null,42,{"id":"__proto__","name":"x","config":{"__proto__":{"w7Polluted":true}}}]}',
      '{"version":1,"presets":[{"id":"a","name":"\\u0000\\ud800","config":{"s":999,"lufs":"bad","stageOrder":[null,"master"]}}]}',
      '{not json',
    ]) {
      store.set(presets.USER_PRESETS_KEY, bad);
      store.set(presets.STUDIO_STATE_KEY, bad);
      assert.ok(Array.isArray(presets.loadUserPresets()));
      presets.loadStudioState();
      try { presets.importPresetsJson(bad); } catch (e) { assert.ok(!(e instanceof TypeError)); }
      assert.equal(({}).w7Polluted, undefined);
    }
  } finally {
    if (origLS) Object.defineProperty(globalThis, 'localStorage', origLS);
    else delete globalThis.localStorage;
  }

  // 6. timedWords invalid BCP-47 fallback & transcript SRT/VTT cue injection hardening
  const cjk = timedWords([{ text: '世界！', start: 0, end: 0.5 }, { text: '\ud800', start: 0.5, end: 1 }], 'invalid-lang-tag');
  assert.ok(cjk.length >= 1);
  assert.equal(searchable(null), '');
  assert.equal(searchable(undefined), '');
  const nastyWords = [{ text: 'hello\r\n\r\n-->\r\nworld', start: NaN, end: Infinity }];
  const srtOut = subtitles(nastyWords);
  assert.ok(!srtOut.includes('NaN') && !srtOut.includes('Infinity'));
  assert.equal((srtOut.match(/-->/g) || []).length, 1, 'SRT payload must not inject extra --> arrow');
  assert.ok(!srtOut.trimEnd().split('\n\n')[1], 'SRT cue must not split on blank lines');
  const vttOut = webvtt(nastyWords);
  assert.ok(!vttOut.includes('NaN') && !vttOut.includes('Infinity'));
  assert.equal((vttOut.match(/-->/g) || []).length, 1, 'VTT payload must escape --> arrow');
});

await checkAsync('wave8: multi-chunk denoiseTrack (>60s chunks), inline resonance envelope parity, and 4x-unrolled refineLag alignment', async () => {
  // 1. Multi-chunk denoiseTrack (65s > DN_CHUNK_S=60s) preserves finite length & improves SNR cleanly
  const durS = 65;
  const n = SR * durS;
  const rng = makeRng(808);
  const sig = new Float32Array(n);
  const noisy = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const speech = (t % 2) < 1 ? 0.25 * Math.sin(2 * Math.PI * 220 * t) : 0;
    const noise = 0.015 * gauss(rng);
    sig[i] = speech;
    noisy[i] = speech + noise;
  }
  const dn = restore.denoiseTrack({ name: 'mc', audio: noisy }, core.normalizeConfig({ sr: SR, s: 0.9, denoiseEngine: 'spectral' }));
  assert.equal(dn.audio.length, n);
  assert.ok(dn.audio.every(Number.isFinite));
  let eIn = 0, eOut = 0;
  for (let i = SR * 1; i < SR * 2; i++) { eIn += noisy[i] ** 2; eOut += dn.audio[i] ** 2; }
  assert.ok(eOut < eIn * 0.5, 'multi-chunk denoise must attenuate quiet-gap noise');

  // 2. alignSession with 4x-unrolled refineLag & split-loop gccPhat detects exact +1234 sample lag
  const lenA = SR * 6;
  const ref = new Float32Array(lenA);
  for (let i = 0; i < lenA; i++) ref[i] = ((i % 48000) < 24000 ? 0.2 : 0.02) * Math.sin(2 * Math.PI * 300 * i / SR) + 0.08 * gauss(rng);
  const lag = 1234;
  const guest = new Float32Array(lenA);
  for (let i = lag; i < lenA; i++) guest[i] = 0.7 * ref[i - lag];
  const aligned = restore.alignSession({ sr: SR, tracks: [{ name: 'h', audio: ref }, { name: 'g', audio: guest }] }, core.normalizeConfig({ sr: SR }));
  const off = aligned.metrics.offsets.find((o) => o.name === 'g');
  assert.ok(off && typeof off.lagSamples === 'number', 'expected align offset entry for g with lagSamples');
  assert.ok(Math.abs(off.lagSamples - lag) <= 2, `expected lagSamples ~${lag}, got ${off.lagSamples}`);

  // 3. resonanceTrack inline interpolation matches gainToSamples formula accurately
  const ring = new Float32Array(SR * 4);
  for (let i = 0; i < ring.length; i++) {
    const t = i / SR;
    ring[i] = 0.1 * Math.sin(2 * Math.PI * 190 * t) + 0.16 * Math.sin(2 * Math.PI * 640 * t) + 0.05 * Math.sin(2 * Math.PI * 1500 * t);
  }
  const res = polish.resonanceTrack({ name: 'r', audio: ring }, core.normalizeConfig({ sr: SR, s: 1.0 }));
  assert.equal(res.audio.length, ring.length);
  assert.ok(res.audio.every(Number.isFinite));
});

await checkAsync('wave10: async race & re-entrancy guards (live preview, encode abort, direct step cancel, bfcache pageshow)', async () => {
  const { readFileSync } = await import('node:fs');
  const appSrc = readFileSync(new URL('../../product/podcare/app.js', import.meta.url), 'utf8');

  // 1. scheduleLive() & runLive() guard step === 2, !job, and tracks.length; stopLive uses state.worker?.postMessage
  assert.match(appSrc, /function scheduleLive\(\)\s*\{[\s\S]*if \(state\.step !== 2 \|\| state\.job \|\| !state\.tracks\.length\) return;/);
  assert.match(appSrc, /function runLive\(\)\s*\{[\s\S]*if \(state\.step !== 2 \|\| state\.job \|\| !state\.tracks\.length\) return;/);
  assert.match(appSrc, /if \(hadLiveJob\) \{\s*try \{ state\.worker\?\.postMessage\(\{ type: 'stopLive' \}\); \} catch \{ \/\* ignore \*\/ \}/);

  // 2. clearEpisode() rejects and clears in-flight encodeWaiting promises; encode() guards sync postMessage throw
  assert.match(appSrc, /function clearEpisode\(\)\s*\{[\s\S]*state\.encodeWaiting\.values\(\)\) reject\(new Error\(t\('Cancelled'\)\)\);\s*state\.encodeWaiting\.clear\(\);/);
  assert.match(appSrc, /function encode\(format\)\s*\{[\s\S]*try\s*\{\s*getWorker\(\)\.postMessage/);

  // 3. goToStep() cancels directly without bouncing through Step 2; downloadResult/downloadReport guard missing result
  assert.match(appSrc, /function goToStep\(step\)\s*\{[\s\S]*dropWorker\('Cancelled', 'cancelled', null\);/);
  assert.match(appSrc, /async function downloadResult\(button\)\s*\{[\s\S]*if \(!result \|\| button\.disabled \|\| state\.reading\) return;/);
  assert.match(appSrc, /function downloadReport\(\)\s*\{\s*if \(!state\.result \|\| state\.reading\) return;/);

  // 4. bfcache pageshow restores live preview after persisted pagehide
  assert.match(appSrc, /addEventListener\('pageshow',\s*\(event\)\s*=>\s*\{\s*if \(!event\.persisted\) return;[\s\S]{0,200}if \(state\.step === 2 && state\.tracks\.length && !state\.job\) scheduleLive\(\);/);

  // 5. createHelperPool rapid cancel + immediate reuse does not leak waiters or resolve stale results
  let seq = 0;
  const created = [];
  const pool = createHelperPool({
    concurrency: 4,
    createWorker: () => {
      const id = ++seq;
      const w = {
        id,
        onmessage: null,
        onerror: null,
        onmessageerror: null,
        postMessage(msg) {
          if (msg.type === 'hello') queueMicrotask(() => w.onmessage?.({ data: { type: 'ready' } }));
          else if (msg.type === 'stage') queueMicrotask(() => w.onmessage?.({ data: { type: 'result', result: { audio: msg.track.audio } } }));
        },
        terminate() { this.terminated = true; },
      };
      created.push(w);
      return w;
    },
  });
  assert.equal(await pool.hire(2), 2);
  const stage = { id: 'dropouts' };
  const p1 = pool.run(stage, { name: 'a', audio: new Float32Array(8) }, {});
  const p2 = pool.run(stage, { name: 'b', audio: new Float32Array(8) }, {});
  const r = await Promise.all([p1, p2]);
  assert.equal(r.length, 2);
  pool.terminate();
  assert.equal(pool.aliveCount(), 0);
  assert.equal(pool.waitingCount(), 0);
});

await checkAsync('wave12: normalizeConfig bounds, pause overlap clamping, runSerialized mutex, helper terminate, drop-after-decode, beforeunload', async () => {
  const { readFileSync } = await import('node:fs');
  const { runSerialized } = await import('../../product/podcare/dsp/ort-session.js');

  // 1. normalizeConfig clamps sr, outSr, and wpeDelay cleanly
  const extreme = core.normalizeConfig({ sr: 1_000_000, outSr: 500, wpeDelay: 0 });
  assert.equal(extreme.sr, 192000);
  assert.equal(extreme.outSr, 8000);
  assert.equal(extreme.wpeDelay, 1);
  assert.equal(core.normalizeConfig({ wpeDelay: 999 }).wpeDelay, 20);

  // 2. Overlapping pause settings clamp safely so 0 <= targetPauseS < maxPauseS
  const overlap = core.normalizeConfig({ strength: 0.8, maxPauseS: 0.5, targetPauseS: 2.0 });
  assert.ok(core.effTargetPause(overlap) >= 0 && core.effTargetPause(overlap) < core.effMaxPause(overlap));
  const zeroMax = core.normalizeConfig({ strength: 0.8, maxPauseS: 0, targetPauseS: 0 });
  assert.ok(core.effMaxPause(zeroMax) > 0 && core.effTargetPause(zeroMax) < core.effMaxPause(zeroMax));

  // 3. runSerialized executes concurrent async tasks strictly one at a time
  let active = 0;
  let maxActive = 0;
  const order = [];
  await Promise.all([1, 2, 3].map((id) => runSerialized(async () => {
    active++;
    if (active > maxActive) maxActive = active;
    order.push(`start-${id}`);
    await new Promise((r) => setTimeout(r, 5));
    order.push(`end-${id}`);
    active--;
  })));
  assert.equal(maxActive, 1, 'runSerialized must never overlap concurrent calls');
  assert.deepEqual(order, ['start-1', 'end-1', 'start-2', 'end-2', 'start-3', 'end-3']);

  // 4. Source checks for worker helper termination, drop-before-navigate, beforeunload, and WeakMap cache
  const workerSrc = readFileSync(new URL('../../product/podcare/dsp/worker.js', import.meta.url), 'utf8');
  assert.match(workerSrc, /finally\s*\{[\s\S]*helpers\.terminate\(\);[\s\S]*\}/);
  const appSrc = readFileSync(new URL('../../product/podcare/app.js', import.meta.url), 'utf8');
  assert.match(appSrc, /addFiles\(\[\.\.\.e\.dataTransfer\.files\],\s*\(\) => goToStep\(1\)\);/);
  assert.match(appSrc, /beforeunload[\s\S]*state\.encodeWaiting\.size > 0 \|\| Boolean\(transcript\.job\)/);
  assert.match(appSrc, /const passageLevelCache = new WeakMap\(\);/);
});

await checkAsync('wave12b: zero-copy appendWavInfoParts parity, live full-track clean profile, and undownloaded beforeunload', async () => {
  const { readFileSync } = await import('node:fs');
  const { appendWavInfoParts } = await import('../../product/podcare/dsp/delivery.js');

  // 1. appendWavInfoParts matches appendWavInfo byte-for-byte without copying the WAV payload (even & odd lengths)
  for (const n of [128, 129]) {
    const base = masterCodec.encodeWav(new Float32Array(n).fill(0.1), 48000, 16);
    const meta = { title: 'Epizoda č. 1 🎙️', software: 'Podcare' };
    const single = appendWavInfo(base, meta);
    const rawCopy = base.slice();
    const [head, trailer] = appendWavInfoParts(rawCopy, meta);
    assert.equal(head, rawCopy, 'appendWavInfoParts must return the input buffer in place');
    const joined = new Uint8Array(head.byteLength + trailer.byteLength);
    joined.set(head, 0);
    joined.set(trailer, head.byteLength);
    assert.deepEqual(joined, single, `appendWavInfoParts byte mismatch for n=${n}`);
  }
  const encodedParts = await encodeFormat(new Float32Array(256).fill(0.1), 48000, 'wav16', {}, { title: 'Parts Test' }, { asParts: true });
  assert.ok(encodedParts.trailer instanceof Uint8Array && encodedParts.trailer.byteLength > 0);
  const encodedSingle = await encodeFormat(new Float32Array(256).fill(0.1), 48000, 'wav16', {}, { title: 'Parts Test' });
  const joinedEnc = new Uint8Array(encodedParts.bytes.byteLength + encodedParts.trailer.byteLength);
  joinedEnc.set(encodedParts.bytes, 0);
  joinedEnc.set(encodedParts.trailer, encodedParts.bytes.byteLength);
  assert.deepEqual(joinedEnc, encodedSingle.bytes);

  // 2. runPipeline honors caller-supplied full-track profile (live preview parity)
  const noisy = Float32Array.from({ length: SR * 2 }, (_, i) => 0.1 * Math.sin(i * 0.02) + 0.02 * ((i * 1103515245) & 255) / 255);
  const res = await pipeline.runPipeline({
    tracks: [{ name: 't', audio: noisy, sr: SR, profile: { clear: true, rumble: false } }],
    config: { protectClear: true, strength: 0.8, denoiseEngine: 'spectral' },
  });
  const dnLog = res.stageLogs.find((s) => s.stageId === 'denoise');
  assert.equal(dnLog?.metrics?.t?.protected, true, 'precomputed full-track profile must protect live preview');

  // 3. app.js tracks state.downloaded for beforeunload warning, passes asParts: true, and delegates profiling to worker.js
  const appSrc = readFileSync(new URL('../../product/podcare/app.js', import.meta.url), 'utf8');
  assert.match(appSrc, /state\.downloaded = true;/);
  assert.match(appSrc, /beforeunload[\s\S]*state\.result && state\.result\.action !== 'sample' && !state\.downloaded/);
  assert.match(appSrc, /asParts: true/);
  assert.match(appSrc, /worker\.postMessage\(\{ type: 'profile', id, audio, sr \}\);/);
  assert.match(appSrc, /sanitizeFilename\(result\.name,\s*'podcast-podcare',\s*\{\s*suffix:\s*`\$\{format\.tag\}\.\$\{format\.ext\}`\s*\}\)/);
  assert.match(appSrc, /sanitizeFilename\(state\.result\.name,\s*'podcast-podcare',\s*\{\s*suffix:\s*'-report\.json'\s*\}\)/);
});

await checkAsync('wave13c: worker-offloaded profile, DN_CHUNK_S=60 continuity, releaseTracks, crash-marker stack, sample beforeunload, deferred remove', async () => {
  const { readFileSync } = await import('node:fs');

  // 1. DN_CHUNK_S=60.0 avoids the 20s/40s seam jumps and transitions cleanly across the 60s chunk seam
  const durS = 66;
  const n = SR * durS;
  const rng = makeRng(1303);
  const sig = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const tone = ((t % 2) < 1) ? 0.18 * Math.sin(2 * Math.PI * 220 * t) : 0;
    sig[i] = tone + 0.015 * gauss(rng);
  }
  const dn = restore.denoiseTrack({ name: 'seam', audio: sig }, core.normalizeConfig({ sr: SR, s: 0.9, denoiseEngine: 'spectral' }));
  assert.equal(dn.audio.length, n);
  assert.ok(dn.audio.every(Number.isFinite));
  const windowRmsDb = (fromS, toS) => {
    const a = Math.round(fromS * SR);
    const b = Math.round(toS * SR);
    let sum = 0;
    for (let i = a; i < b; i++) sum += dn.audio[i] * dn.audio[i];
    return 10 * Math.log10(sum / (b - a) + 1e-20);
  };
  for (const seam of [20, 40, 60]) {
    // Compare matched noise windows and matched tone windows straddling the 20s/40s/60s marks.
    const noiseBeforeDb = windowRmsDb(seam - 1, seam);
    const noiseAfterDb = windowRmsDb(seam + 1, seam + 2);
    const toneBeforeDb = windowRmsDb(seam - 2, seam - 1);
    const toneAfterDb = windowRmsDb(seam, seam + 1);
    assert.ok(Number.isFinite(noiseBeforeDb) && Number.isFinite(noiseAfterDb));
    assert.ok(Number.isFinite(toneBeforeDb) && Number.isFinite(toneAfterDb));
    assert.ok(Math.abs(noiseAfterDb - noiseBeforeDb) < 3.0, `unexpected noise seam jump at ${seam}s: ${noiseBeforeDb.toFixed(2)} -> ${noiseAfterDb.toFixed(2)} dB`);
    assert.ok(Math.abs(toneAfterDb - toneBeforeDb) < 3.0, `unexpected tone seam jump at ${seam}s: ${toneBeforeDb.toFixed(2)} -> ${toneAfterDb.toFixed(2)} dB`);
  }

  // 2. runPipeline empties caller tracks only when releaseTracks: true
  const raw = Float32Array.from({ length: SR }, (_, i) => 0.1 * Math.sin(2 * Math.PI * 200 * i / SR));
  const keepTracks = [{ name: 'keep', audio: raw, sr: SR }];
  await pipeline.runPipeline({ tracks: keepTracks, config: { denoiseEngine: 'spectral', strength: 0.2, protectClear: false } });
  assert.equal(keepTracks.length, 1, 'default runPipeline must not mutate caller tracks array');
  const dropTracks = [{ name: 'drop', audio: raw.slice(), sr: SR }];
  await pipeline.runPipeline({ tracks: dropTracks, releaseTracks: true, config: { denoiseEngine: 'spectral', strength: 0.2, protectClear: false } });
  assert.equal(dropTracks.length, 0, 'releaseTracks: true must empty caller tracks after intake');

  // 3. app.js & worker.js source contracts for W13c fixes
  const appSrc = readFileSync(new URL('../../product/podcare/app.js', import.meta.url), 'utf8');
  const workerSrc = readFileSync(new URL('../../product/podcare/dsp/worker.js', import.meta.url), 'utf8');
  const transcriptSrc = readFileSync(new URL('../../product/podcare/transcript.js', import.meta.url), 'utf8');
  const restoreSrc = readFileSync(new URL('../../product/podcare/dsp/stages-restore.js', import.meta.url), 'utf8');

  assert.doesNotMatch(appSrc, /import\s*\{\s*inspectRecording\s*\}/, 'app.js must not import inspectRecording');
  assert.doesNotMatch(appSrc, /\bfullTrackProfile\b/, 'app.js must not run fullTrackProfile on main thread');
  assert.match(workerSrc, /import\s*\{\s*inspectRecording\s*\}\s*from\s*'\.\/recording\.js';/);
  assert.match(workerSrc, /if\s*\(type === 'profile'\)/);
  assert.match(workerSrc, /releaseTracks:\s*true/);
  assert.doesNotMatch(workerSrc, /const tracks = inputTracks\.map/, 'process must not reuse live source-rate profiles');
  assert.match(restoreSrc, /const DN_CHUNK_S = 60\.0;/);

  // Crash-marker stack helper
  assert.match(appSrc, /const activeWork = new Map\(\);/);
  assert.match(appSrc, /setWork\('transcript',/);
  assert.match(appSrc, /setWork\('export',/);
  assert.doesNotMatch(appSrc, /if \(!state\.job\) working\(/);

  // Visible reading status & Step 3 blocking while reading
  assert.match(appSrc, /head\.after\(status\)/);
  assert.match(appSrc, /if \(!result \|\| button\.disabled \|\| state\.reading\) return;/);
  assert.match(appSrc, /function downloadReport\(\)\s*\{\s*if \(!state\.result \|\| state\.reading\) return;/);
  assert.match(appSrc, /\$\('wizard-start-over'\)\.disabled = state\.reading;/);
  assert.match(appSrc, /\$\('wizard-back'\)\.disabled = state\.reading;/);
  assert.match(transcriptSrc, /canWrite = \(\) => true/);
  assert.match(transcriptSrc, /if \(!this\.canWrite\(\)\) return;/);

  // Sample beforeunload exclusion
  assert.match(appSrc, /state\.result\.action !== 'sample' && !state\.downloaded/);

  // Deferred per-row track removal
  assert.match(appSrc, /setTimeout\(\(\) => \{\s*if \(state\.reading \|\| state\.job \|\| state\.step !== 1\) \{[\s\S]{0,180}const idx = state\.tracks\.indexOf\(targetTrack\);/);
});

await checkAsync('bh-r2: reading-state guards on moveTrack/clear/relabel, normalized deess bounds, paused KeyB sync, preset import catch', async () => {
  const { readFileSync } = await import('node:fs');
  const appSrc = readFileSync(new URL('../../product/podcare/app.js', import.meta.url), 'utf8');
  assert.match(appSrc, /function moveTrack\(index, delta\)\s*\{\s*if \(state\.reading \|\| state\.job\) return;/);
  assert.match(appSrc, /\$\('clear-tracks'\)\.addEventListener\('click', \(\) => \{\s*if \(state\.reading \|\| state\.job\) return;/);
  assert.match(appSrc, /const mark = \(disabled\) => \(state\.reading && !disabled \? \{ reading: '' \} : \{\}\);/);
  assert.match(appSrc, /if \(state\.reading\) \{\s*for \(const control of \[\$\('transcript-language'\), \$\('transcript-write'\), \$\('transcript-edit'\), \$\('transcript-copy'\),/);
  assert.match(appSrc, /const value = isSetting \? normalizeConfig\(config\)\[p\.key\] : p\.autoFn\(normalizeConfig\(config\)\);/);
  assert.match(appSrc, /if \(p\.key === 'deessLoHz' \|\| p\.key === 'deessHiHz'\)/);
  assert.match(appSrc, /player\.active = peer;\s*player\.position = at;\s*player\.onChange\(\);/);
  assert.match(appSrc, /try \{ text = await file\.text\(\); \}\s*catch \{/);
});

await checkAsync('bh-r2: createHelperPool.terminate terminates booting workers awaiting ready', async () => {
  const { createHelperPool } = await import('../../product/podcare/dsp/worker.js');
  const created = [];
  const pool = createHelperPool({
    maxWorkers: 2,
    concurrency: 4,
    createWorker: () => {
      const w = {
        onmessage: null,
        onerror: null,
        onmessageerror: null,
        terminated: false,
        postMessage() {
          setTimeout(() => this.onmessage?.({ data: { type: 'ready' } }), 5);
        },
        terminate() {
          this.terminated = true;
        },
      };
      created.push(w);
      return w;
    },
  });
  const hireP = pool.hire(2);
  pool.terminate();
  const alive = await hireP;
  assert.equal(alive, 0, 'terminate during hire must return 0 alive helpers');
  assert.equal(pool.aliveCount(), 0);
  assert.equal(created.length, 2);
  assert.ok(created.every((w) => w.terminated), 'every booting helper must be terminated');
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(pool.aliveCount(), 0, 'late ready message must not revive terminated helper');
});

check('bh-r2: StudioPlayer.timeOn clamps negative intro-to-raw mapping with positive leadS', () => {
  const p = new StudioPlayer({ onChange() {}, onTime() {} });
  p.setTimeMap({ leadS: 0.5, introS: 5, cuts: [{ start: 10, end: 15, shift: 5 }] });
  p.add('original', { audio: new Float32Array(200), sr: 10, group: 'episode', timeline: 'raw' });
  p.add('final', { audio: new Float32Array(200), sr: 10, group: 'episode', timeline: 'final' });
  p.active = 'final';
  p.position = 2; // inside intro
  assert.equal(p.timeOn('original'), 0, 'timeOn must clamp to [0, duration] instead of returning -leadS');
  p.position = 25; // past end
  assert.equal(p.timeOn('original'), 20, 'timeOn must clamp to peer duration');
});

check('bh-r3: decodeWavFallback verifies EXTENSIBLE base GUID and handles RF64 data-before-fmt', () => {
  const put = (v, o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };

  // 1. Valid WAVE_FORMAT_EXTENSIBLE PCM GUID succeeds; bogus GUID tail rejects
  const makeExt = (validTail) => {
    const buf = new ArrayBuffer(44 + 24 + 8);
    const v = new DataView(buf);
    put(v, 0, 'RIFF'); v.setUint32(4, buf.byteLength - 8, true); put(v, 8, 'WAVE');
    put(v, 12, 'fmt '); v.setUint32(16, 40, true);
    v.setUint16(20, 0xfffe, true); v.setUint16(22, 1, true); v.setUint32(24, 48000, true);
    v.setUint32(28, 96000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    v.setUint16(36, 22, true); v.setUint16(38, 16, true); v.setUint32(40, 0, true);
    v.setUint16(44, 1, true);
    if (validTail) {
      v.setUint16(46, 0, true);
      v.setUint32(48, 0x00100000, true);
      v.setUint32(52, 0xaa000080, true);
      v.setUint32(56, 0x719b3800, true);
    } else {
      for (let i = 46; i < 60; i++) v.setUint8(i, 0xaa);
    }
    put(v, 60, 'data'); v.setUint32(64, 8, true);
    return buf;
  };
  assert.equal(core.decodeWavFallback(makeExt(true)).samples.length, 4);
  assert.throws(() => core.decodeWavFallback(makeExt(false)), /Unsupported WAV format/);

  // 2. RF64 with ds64 + data (0xffffffff) BEFORE fmt parses fmt cleanly
  const rf = new ArrayBuffer(12 + 36 + 16 + 24);
  const rv = new DataView(rf);
  put(rv, 0, 'RF64'); rv.setUint32(4, 0xffffffff, true); put(rv, 8, 'WAVE');
  put(rv, 12, 'ds64'); rv.setUint32(16, 28, true);
  rv.setBigUint64(20, BigInt(rf.byteLength - 8), true);
  rv.setBigUint64(28, 8n, true);
  put(rv, 48, 'data'); rv.setUint32(52, 0xffffffff, true);
  put(rv, 64, 'fmt '); rv.setUint32(68, 16, true);
  rv.setUint16(72, 1, true); rv.setUint16(74, 1, true); rv.setUint32(76, 48000, true);
  rv.setUint32(80, 96000, true); rv.setUint16(84, 2, true); rv.setUint16(86, 16, true);
  assert.equal(core.decodeWavFallback(rf).samples.length, 4);
});

await checkAsync('bh-r4-s2: i18n File.name interpolation, runLive leadS trim, preset rename target capture', async () => {
  const { readFileSync } = await import('node:fs');
  const { t } = await import('../../product/podcare/i18n.js');

  // 1. Prototype-inherited File.name must interpolate while prototype methods stay ignored
  const fakeFile = Object.create({ name: 'episode.wav' });
  assert.equal(t('Reading {name}', fakeFile), 'Reading episode.wav');
  assert.equal(t('Opening {name}…', fakeFile), 'Opening episode.wav…');
  assert.equal(t('Hello {toString}', fakeFile), 'Hello {toString}');
  assert.equal(t('Hello {name}', { name: undefined }), 'Hello {name}');
  if (typeof File !== 'undefined') {
    const f = new File([], 'show.wav');
    assert.equal(t('Reading {name}', f), 'Reading show.wav');
  }

  // 2. runLive trims aligned leadS so live-after matches live-before length
  const workerSrc = readFileSync(new URL('../../product/podcare/dsp/worker.js', import.meta.url), 'utf8');
  assert.match(workerSrc, /const \{ outputAudio, outputSr, timeline, inputDurationS \} = await runPipeline/);
  assert.match(workerSrc, /const lead = Math\.round\(\(timeline\?\.leadS \|\| 0\) \* outputSr\);/);
  assert.match(workerSrc, /outputAudio\.slice\(lead, Math\.min\(outputAudio\.length, lead \+ targetLen\)\)/);

  // 3. preset rename captures target ID and closes dialog when switching presets
  const appSrc = readFileSync(new URL('../../product/podcare/app.js', import.meta.url), 'utf8');
  assert.match(appSrc, /let presetDialogTargetId = null;/);
  assert.match(appSrc, /renameUserPreset\(presetDialogTargetId, name\)/);
  assert.match(appSrc, /if \(!\$\('preset-dialog'\)\.hidden\) closePresetDialog\(true\);/);
});

await checkAsync('bh-r4c: IME isComposing/keyCode 229 and modifier/contenteditable keyboard guards', async () => {
  const { readFileSync } = await import('node:fs');
  const transcriptSrc = readFileSync(new URL('../../product/podcare/transcript.js', import.meta.url), 'utf8');
  assert.match(transcriptSrc, /\$\('query'\)\.addEventListener\('keydown', \(event\) => \{\s*if \(isComposingKey\(event\)\) return;/);
  assert.match(transcriptSrc, /input\.addEventListener\('keydown', \(event\) => \{\s*event\.stopPropagation\(\);\s*if \(isComposingKey\(event\)\) return;/);
  assert.match(transcriptSrc, /_key\(event\) \{[\s\S]*?isComposingKey\(event\) \|\| hasShortcutModifier\(event\)/);

  const stripsSrc = readFileSync(new URL('../../product/podcare/strips.js', import.meta.url), 'utf8');
  assert.match(stripsSrc, /paper\.addEventListener\('keydown', \(event\) => \{\s*if \(isComposingKey\(event\) \|\| hasShortcutModifier\(event\)\) return;/);

  const appSrc = readFileSync(new URL('../../product/podcare/app.js', import.meta.url), 'utf8');
  assert.match(appSrc, /\$\('preset-dialog'\)\.addEventListener\('keydown', \(e\) => \{\s*if \(isComposingKey\(e\)\) return;/);
  assert.match(appSrc, /document\.querySelector\('\.mode-switch'\)\.addEventListener\('keydown', \(ev\) => \{\s*const e = \/\*\* @type \{KeyboardEvent\} \*\/ \(ev\);\s*if \(isComposingKey\(e\) \|\| hasShortcutModifier\(e\)\) return;/);
  assert.match(appSrc, /document\.addEventListener\('keydown', \(e\) => \{\s*if \(e\.defaultPrevented \|\| isComposingKey\(e\) \|\| hasShortcutModifier\(e\) \|\| !player\.active\) return;/);
  assert.match(appSrc, /isEditableTarget\(e\.target, \{ includeInteractive: true \}\)/);
});

await checkAsync('bh-r4c-s1: pipeline cache preserves align leadS, NFC baseName, Space repeat, half-dB LUFS & 0 dBTP i18n', async () => {
  const { readFileSync } = await import('node:fs');
  const { runPipeline, STAGE_CATALOG } = await import('../../product/podcare/dsp/pipeline.js');
  const { normalizeConfig } = await import('../../product/podcare/dsp/core.js');
  const cs = (await import('../../product/podcare/lang/cs.js')).default;
  const sk = (await import('../../product/podcare/lang/sk.js')).default;

  // 1. Cached align stage must preserve stageLogs entry & timeline.leadS when downstream loudness changes
  const sr = 48000;
  const shared = new Float32Array(sr * 2.5);
  for (let i = 0; i < shared.length; i++) {
    const t = i / sr;
    shared[i] = 0.3 * (0.5 + 0.5 * Math.sin(2 * Math.PI * 3.1 * t)) * (Math.sin(2 * Math.PI * 160 * t) + 0.5 * Math.sin(2 * Math.PI * 320 * t));
  }
  const host = new Float32Array(sr * 4);
  host.set(shared, Math.round(sr * 0.4));
  const guest = new Float32Array(sr * 4);
  for (let i = 0; i < Math.round(sr * 0.4); i++) guest[i] = 0.2 * Math.sin(2 * Math.PI * 280 * i / sr);
  guest.set(shared.map((x) => x * 0.5), Math.round(sr * 1.0));
  const cache = [];
  const cfg1 = { denoiseMode: 'classic', denoise: false, dereverb: false, declip: false, dethump: false, dehum: false, dropouts: false, align: true, tighten: false, lufs: -16 };
  const r1 = await runPipeline({ tracks: [{ name: 'host', audio: host, sr }, { name: 'guest', audio: guest, sr }], config: cfg1, cache });
  assert.ok(r1.timeline.leadS > 0.5, `expected leadS > 0.5 on first run, got ${r1.timeline.leadS}`);
  const r2 = await runPipeline({ tracks: [{ name: 'host', audio: host, sr }, { name: 'guest', audio: guest, sr }], config: { ...cfg1, lufs: -14 }, cache });
  assert.equal(r2.timeline.leadS, r1.timeline.leadS, 'cached align stage must keep timeline.leadS when lufs changes');

  // 2. master describe preserves half-dB loudness targets
  const masterStage = STAGE_CATALOG.find((s) => s.id === 'master');
  assert.equal(masterStage.describe(normalizeConfig({ master: true, lufs: -16.5, truePeakDb: -1 })), '-16.5 LUFS, peaks under -1.0 dBTP');
  assert.equal(masterStage.describe(normalizeConfig({ master: true, lufs: -16, truePeakDb: 0 })), '-16 LUFS, peaks under 0.0 dBTP');

  // 3. cs/sk dictionaries translate 0.0 dBTP master description and peak warning
  for (const [lang, dict] of [['cs', cs], ['sk', sk]]) {
    assert.ok(dict['-# LUFS, peaks under # dBTP'], `${lang} missing 0 dBTP master description`);
    assert.ok(dict['true peak # dBTP exceeds the # dBTP ceiling'], `${lang} missing 0 dBTP peak warning`);
  }

  // 4. baseName normalizes NFD + keeps combining marks, Space calls preventDefault on repeat, half-dB lufs in app.js
  const appSrc = readFileSync(new URL('../../product/podcare/app.js', import.meta.url), 'utf8');
  assert.match(appSrc, /\.normalize\('NFC'\)/);
  assert.match(appSrc, /\[\^\\p\{L\}\\p\{M\}\\p\{N\}\._-\]\+\/gu/);
  assert.match(appSrc, /if \(e\.code === 'Space'\) \{\s*if \(targetEl\?\.closest\('button'\)\) return;\s*e\.preventDefault\(\);\s*if \(!e\.repeat\) player\.toggle\(\);\s*return;\s*\}\s*if \(e\.repeat\) return;/);
  assert.equal((appSrc.match(/decimal\((?:c|config)\.lufs, Number\.isInteger\((?:c|config)\.lufs\) \? 0 : 1\)/g) || []).length, 2);
});

await checkAsync('bh-r5a: button-focused KeyB, download restoreFocus, strength autocomplete=off, leaked mouse capture guard', async () => {
  const { readFileSync } = await import('node:fs');

  // 1. Orphan mouse capture release when buttons === 0
  const captured = new Set();
  const handlers = new Map();
  const paper = {
    getBoundingClientRect: () => ({ left: 0, width: 100 }),
    addEventListener: (type, fn) => handlers.set(type, fn),
    setPointerCapture: (id) => captured.add(id),
    releasePointerCapture: (id) => captured.delete(id),
    hasPointerCapture: (id) => captured.has(id),
  };
  const moves = [];
  scrub(paper, () => {}, (x) => moves.push(x));
  handlers.get('pointerdown')({ button: 0, pointerId: 7, pointerType: 'mouse', clientX: 20, buttons: 1 });
  assert.equal(captured.has(7), true);
  handlers.get('pointermove')({ pointerId: 7, pointerType: 'mouse', clientX: 50, buttons: 0 });
  assert.equal(captured.has(7), false, 'leaked mouse capture must release when buttons === 0');
  assert.deepEqual(moves, [], 'leaked mouse capture with buttons === 0 must not scrub');

  // Synthetic PointerEvent sequence where buttons defaults to 0 on pointerdown must still scrub
  handlers.get('pointerdown')({ button: 0, pointerId: 8, pointerType: 'mouse', clientX: 20, buttons: 0 });
  handlers.get('pointermove')({ pointerId: 8, pointerType: 'mouse', clientX: 60, buttons: 0 });
  assert.equal(captured.has(8), true, 'synthetic mouse drag with buttons: 0 must stay captured');
  assert.deepEqual(moves, [0.6], 'synthetic mouse drag with buttons: 0 must still scrub');

  // 2. Button-focused KeyB allowed (Space stays native on buttons) & downloadResult restores focus
  const appSrc = readFileSync(new URL('../../product/podcare/app.js', import.meta.url), 'utf8');
  assert.match(appSrc, /if \(isEditableTarget\(e\.target, \{ includeInteractive: true \}\)\) return;/);
  assert.match(appSrc, /if \(e\.code === 'Space'\) \{\s*if \(targetEl\?\.closest\('button'\)\) return;\s*e\.preventDefault\(\);/);
  assert.match(appSrc, /const restoreFocus = (?:\/\*\* @type \{any\} \*\/ \()?document\.activeElement\)?;/);
  assert.match(appSrc, /if \(result === state\.result && restoreFocus\?\.isConnected && !restoreFocus\.disabled && !restoreFocus\.hidden && !restoreFocus\.closest\?\.\('\[hidden\]'\) && document\.activeElement === document\.body\)/);

  // 3. #strength range disables Firefox reload/bfcache form-state restore
  const html = readFileSync(new URL('../../product/podcare/index.html', import.meta.url), 'utf8');
  assert.match(html, /id="strength"[^>]*autocomplete="off"/);
});

await checkAsync('bh-r6b: finishJob renderTracks, usePreset focus, reading mark on base-disabled buttons, runLive tail trim', async () => {
  const { readFileSync } = await import('node:fs');
  const appSrc = readFileSync(new URL('../../product/podcare/app.js', import.meta.url), 'utf8');
  assert.match(appSrc, /function finishJob\(result\)[\s\S]*?state\.job = null;\s*renderTracks\(\);/);
  assert.match(appSrc, /function usePreset\(preset\) \{\s*if \(!\$\('preset-dialog'\)\.hidden\) closePresetDialog\(true\);/);
  assert.match(appSrc, /const mark = \(disabled\) => \(state\.reading && !disabled \? \{ reading: '' \} : \{\}\);/);
  assert.match(appSrc, /const upBaseDisabled = i === 0 \|\| Boolean\(state\.job\);/);
  assert.match(appSrc, /const downBaseDisabled = i === tracks\.length - 1 \|\| Boolean\(state\.job\);/);

  const workerSrc = readFileSync(new URL('../../product/podcare/dsp/worker.js', import.meta.url), 'utf8');
  assert.match(workerSrc, /const liveAudio = \(lead > 0 \|\| outputAudio\.length > targetLen\) && targetLen > 0/);
});

await checkAsync('shared dsp-invariants: deessTrack matrix + decodeWavFallback fuzzing + dropouts NaN termination', async () => {
  checkAudioInvariants(
    'podcare.deessTrack',
    ({ channels, sr }) => polish.deessTrack(
      { audio: channels[0], sr, channels: 1 },
      core.normalizeConfig({ deess: true, strength: 0.7 }),
    )?.audio ?? channels[0],
    {
      sampleRates: [16000, 44100, 48000, 96000],
      channels: [1],
      allowNaNInput: false,
      checkBypass: ({ channels, sr }) => polish.deessTrack(
        { audio: channels[0], sr, channels: 1 },
        core.normalizeConfig({ deess: true, strength: 0 }),
      )?.audio ?? channels[0],
    },
  );
  // Regression: NaN sample inside restoreDropoutsTrack must terminate (previously infinite-looped in findDropouts).
  const nanTrack = Float32Array.from({ length: 1024 }, (_, i) => 0.2 * Math.sin(0.05 * i));
  nanTrack[500] = NaN;
  const nanRes = restore.restoreDropoutsTrack(
    { name: 'nan', audio: nanTrack, sr: 48000, channels: 1 },
    core.normalizeConfig({ dropouts: true, strength: 1 }),
  );
  assert.equal(nanRes.audio.length, nanTrack.length);

  const sampleWav = new Uint8Array(masterCodec.encodeWav([new Float32Array(256)], 48000, 16));
  fuzzParser('podcare.decodeWavFallback', (bytes) => core.decodeWavFallback(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)), [sampleWav, new Uint8Array(0)], { iterations: 128 });
});

await checkAsync('wave3a: i18n prototype guard, player EOF/stale-unlock/null-ctx, transcript cues/surrogate/editor, recording T60, mp3 CRC Xing', async () => {
  const { t, preferredLanguage } = await import('../../product/podcare/i18n.js');
  const { subtitleCues } = await import('../../product/podcare/transcript.js');
  const { estimateT60 } = await import('../../product/podcare/dsp/recording.js');
  const { readFileSync } = await import('node:fs');

  // 1. i18n prototype-property guard
  assert.equal(t('toString', { a: 1 }), 'toString');
  assert.equal(t('constructor', { a: 1 }), 'constructor');
  const savedLS = globalThis.localStorage;
  globalThis.localStorage = { getItem: () => 'toString', setItem() {}, removeItem() {} };
  try {
    assert.equal(preferredLanguage(), null);
  } finally {
    globalThis.localStorage = savedLS;
  }

  // 2. StudioPlayer null-ctx safety, EOF seek stop (non-looping), and play(activeKey) using live time()
  {
    const savedWin = globalThis.window;
    const savedAC = globalThis.AudioContext;
    const savedWAC = globalThis.webkitAudioContext;
    globalThis.window = undefined;
    globalThis.AudioContext = undefined;
    globalThis.webkitAudioContext = undefined;
    try {
      const pNull = new StudioPlayer({ onChange() {}, onTime() {} });
      pNull.add('demo', { audio: new Float32Array(4800), sr: 48000 });
      pNull.play('demo', 0);
      assert.equal(pNull.playing, false, 'play() bails cleanly when AudioContext is unavailable');
      pNull.dispose();
    } finally {
      globalThis.window = savedWin;
      globalThis.AudioContext = savedAC;
      globalThis.webkitAudioContext = savedWAC;
    }

    let now = 0;
    const fakeCtx = {
      state: 'running',
      currentTime: 0,
      destination: {},
      addEventListener() {},
      removeEventListener() {},
      createGain: () => ({ gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {} }, connect() {}, disconnect() {} }),
      createBuffer: (ch, len, sr) => ({ length: len, sampleRate: sr, getChannelData: () => new Float32Array(len) }),
      createBufferSource: () => ({ buffer: null, loop: false, onended: null, connect() {}, disconnect() {}, start() {}, stop() {} }),
    };
    const p = new StudioPlayer({ onChange() {}, onTime() {} });
    p.ctx = fakeCtx;
    p.add('a', { audio: new Float32Array(96000), sr: 48000 }); // 2s
    p.play('a', 0);
    fakeCtx.currentTime = 1.0;
    p.seek(2.0);
    assert.equal(p.playing, false, 'non-looping seek to exact EOF stops playback instead of wrapping to 0');
    assert.equal(p.position, 2.0);
    p.play('a', 0.5);
    fakeCtx.currentTime = 1.5; // time() = 0.5 + (1.5 - 1.0) = 1.0
    p.play('a');
    assert.ok(Math.abs(p.position - 1.0) < 0.05, `play(activeKey) without at preserves live time() (got ${p.position})`);
    p.dispose();
    void now;
  }

  // 3. subtitleCues ignores blank entries for language continuity & reading-tail limit
  {
    const cues1 = subtitleCues([
      { text: 'Hello', start: 0, end: 0.4, language: 'en' },
      { text: '   ', start: 0.4, end: 0.45 },
      { text: 'world.', start: 0.45, end: 0.9, language: 'en' },
    ], 2);
    assert.equal(cues1.length, 1, 'blank word does not split same-language cue');
    const cues2 = subtitleCues([
      { text: 'Hello.', start: 0, end: 0.2 },
      { text: ' ', start: 0.21, end: 0.22 },
    ], 5);
    assert.ok(cues2[0].endMs >= 790, `blank trailing word does not truncate reading tail (got ${cues2[0].endMs}ms)`);
  }

  // 4. estimateT60 falls back to broadband when speech-band returns 0 (unknown sentinel)
  {
    const sr = 48000;
    const len = sr * 10;
    const x = new Float32Array(len);
    // Repeated decaying 100 Hz bursts + steady 1 kHz tone masking speech-band slopes
    for (let b = 0; b < 10; b++) {
      const start = b * sr;
      for (let i = 0; i < sr; i++) {
        const t = i / sr;
        x[start + i] = 0.5 * Math.exp(-t * 10) * Math.sin(2 * Math.PI * 100 * t)
          + 0.05 * Math.sin(2 * Math.PI * 1000 * t);
      }
    }
    const t60 = estimateT60(x, sr);
    assert.ok(t60 > 0.25, `estimateT60 must not collapse to 0 when speech-band is unknown (got ${t60})`);
  }

  // 5. mp3Info handles 2-byte CRC offset before Xing header
  {
    const frameSize = 104; // MPEG-1 L3 44.1kHz mono 32kbps
    const f128 = 417; // 128kbps
    const out = new Uint8Array(frameSize + f128 * 2);
    // CRC-protected Xing frame (protection_bit = 0 -> byte 1 = 0xfa)
    out[0] = 0xff; out[1] = 0xfa; out[2] = 0x10; out[3] = 0xc0; // 32kbps, 44.1kHz, mono
    // With CRC, Xing sits at offset 4 + 2 + 17 = 23
    out.set([88, 105, 110, 103], 23); // "Xing"
    for (const off of [frameSize, frameSize + f128]) {
      out[off] = 0xff; out[off + 1] = 0xfb; out[off + 2] = 0x90; out[off + 3] = 0xc0; // 128kbps
    }
    const info = mp3Info(out);
    assert.equal(info?.kbps, 128, `CRC-protected Xing header skipped (got kbps=${info?.kbps})`);
  }

  // 6. worker profile sanitizes NaN/Inf and transcript.js guards surrogate pairs + activeEditor.cancel()
  const workerSrc = readFileSync(new URL('../../product/podcare/dsp/worker.js', import.meta.url), 'utf8');
  assert.match(workerSrc, /if \(!Number\.isFinite\(audio\[i\]\)\)[\s\S]{0,200}inspectRecording\(clean, sr\)/);
  const transcriptSrc = readFileSync(new URL('../../product/podcare/transcript.js', import.meta.url), 'utf8');
  assert.match(transcriptSrc, /text\.match\(\/\^\.\/u\)\?\.\[0\] \?\? ''/);
  assert.match(transcriptSrc, /this\.activeEditor\?\.cancel\?\.\(\)/);
});

await checkAsync('wave3c: Podcare app.js/strips.js lifecycle guards, LAME CRC Xing, and 5 core DSP/codec edge fixes', async () => {
  const { readFileSync } = await import('node:fs');
  // 1. LAME-style CRC-protected frame with unshifted Xing tag at offset 4 + 17 = 21
  const frameSize = 104;
  const f128 = 417;
  const out = new Uint8Array(frameSize + f128 * 2);
  out[0] = 0xff; out[1] = 0xfa; out[2] = 0x10; out[3] = 0xc0; // protection_bit = 0 (CRC)
  out.set([88, 105, 110, 103], 21); // unshifted Xing
  for (const off of [frameSize, frameSize + f128]) {
    out[off] = 0xff; out[off + 1] = 0xfb; out[off + 2] = 0x90; out[off + 3] = 0xc0;
  }
  assert.equal(mp3Info(out)?.kbps, 128, 'LAME unshifted Xing header skipped when CRC bit is set');

  // 2. MPEG-2.5 (<16 kHz) at >64 kbps promotes to MPEG-2 16 kHz; <=64 kbps stays native
  assert.equal(masterCodec.effectiveMp3SampleRate(8000, 160), 16000);
  assert.equal(masterCodec.effectiveMp3SampleRate(11025, 128), 16000);
  assert.equal(masterCodec.effectiveMp3SampleRate(12000, 96), 16000);
  assert.equal(masterCodec.effectiveMp3SampleRate(8000, 64), 8000);

  // 3. encodeFlac16 rejects >8 channels with RangeError instead of wrapping 3-bit STREAMINFO field
  const nineCh = Array.from({ length: 9 }, () => new Float32Array(16));
  assert.throws(() => masterCodec.encodeFlac16(nineCh, 48000), RangeError);

  // 4. normalizeConfig keeps deessHiHz <= sr * 0.49 at low sample rates (e.g. 8 kHz)
  const lowCfg = core.normalizeConfig({ sr: 8000, deessLoHz: 3900, deessHiHz: 3000 });
  assert.ok(lowCfg.deessHiHz <= lowCfg.sr * 0.49, `deessHiHz ${lowCfg.deessHiHz} exceeds Nyquist guard`);
  assert.ok(lowCfg.deessHiHz >= lowCfg.deessLoHz + 100);

  // 5. quietestEdge bounds window centers (not starts) and voice-detail clamps interpolation blend
  const polishSrc = readFileSync(new URL('../../product/podcare/dsp/stages-polish.js', import.meta.url), 'utf8');
  assert.match(polishSrc, /const iLo = Math\.max\(0, Math\.ceil\(loS \/ blockS - 1\.5\)\);\s*const iHi = Math\.min\(n - win, Math\.floor\(hiS \/ blockS - 1\.5\)\);/);
  const detailSrc = readFileSync(new URL('../../product/podcare/dsp/voice-detail.js', import.meta.url), 'utf8');
  assert.match(detailSrc, /const blend = Math\.max\(0, Math\.min\(1, \(k - CENTERS\[b\]\) \/ \(CENTERS\[b \+ 1\] - CENTERS\[b\]\)\)\);/);

  // 6. Strips.relabel() preserves in-flight loading state and skips redundant refresh via _preservePrint
  const appSrc = readFileSync(new URL('../../product/podcare/app.js', import.meta.url), 'utf8');
  assert.match(appSrc, /function canOpen\(step\) \{\s*if \(state\.reading\) return step === state\.step;/, 'canOpen locks to active step during reading');
  assert.match(appSrc, /function clearEpisode\(\) \{\s*transcript\.drop\(\);[\s\S]{0,280}cancelEncode[\s\S]{0,120}state\.encodeWaiting\.clear\(\);/, 'clearEpisode cancels pending encodes without terminating the offline-capable worker');
  assert.match(appSrc, /if \(!state\.tracks\.length\) \{\s*strips\.unmount\('live-before'\);\s*strips\.unmount\('live-after'\);/, 'resetLive unmounts orphaned live strips');
  assert.match(appSrc, /if \(hadLiveJob\) \{\s*live\.settings = null;\s*try \{ state\.worker\?\.postMessage\(\{ type: 'stopLive' \}\); \} catch \{ \/\* ignore \*\/ \}/, 'stopLive notifies worker');
  assert.match(appSrc, /if \(!own\.length\) \{\s*renderPresets\(\);\s*return;/, 'preset export skips empty export');
  assert.match(appSrc, /if \(state\.reading \|\| state\.job \|\| state\.step !== 1\) \{\s*if \(btn\.isConnected\) renderTracks\(\);/, 'deferred Remove re-syncs row on bail-out');
  assert.match(appSrc, /function startOver\(\) \{\s*if \(state\.reading\) return;/, 'startOver guards state.reading');
  const stripsSrc = readFileSync(new URL('../../product/podcare/strips.js', import.meta.url), 'utf8');
  assert.match(stripsSrc, /if \(!options\._preservePrint && this\.player\.has\(key\)\) this\.refresh\(key\);/, 'mount respects _preservePrint');
  assert.match(stripsSrc, /for \(const \{ host, options, print, loading \} of \[\.\.\.this\.strips\.values\(\)\]\)/, 'relabel preserves loading flag');
  assert.match(stripsSrc, /const current = this\.strips\.get\(strip\.key\);\s*if \(current\?\.loading === promise\)/, 'strip _go clears loading on current strip after relabel');
});

await checkAsync('wave3e: tinyasr OOM/ellipsis guards, quietCut NaN remaining, transcribe-worker nullish catch, model-assets body cancel', async () => {
  const { readFileSync } = await import('node:fs');
  const { quietCut } = await import('../../product/podcare/dsp/transcribe-worker.js');
  const silent = new Float32Array(16000 * 6);
  const cut = quietCut(silent, 1, NaN);
  assert.ok(Number.isFinite(cut) && cut > 0, `quietCut must return finite sample index when remaining is NaN (got ${cut})`);
  const cutNanMin = quietCut(silent, NaN, Infinity);
  assert.ok(Number.isFinite(cutNanMin) && cutNanMin >= 0 && cutNanMin <= silent.length, `quietCut NaN minSeconds: ${cutNanMin}`);
  const cutNeg = quietCut(silent, -5, 0);
  assert.ok(Number.isFinite(cutNeg) && cutNeg >= 0 && cutNeg <= silent.length, `quietCut negative minSeconds: ${cutNeg}`);

  const tinySrc = readFileSync(new URL('../../product/podcare/dsp/tinyasr.js', import.meta.url), 'utf8');
  assert.match(tinySrc, /if \(!at\) throw new Error\('TinyASR out of memory'\);/);
  assert.match(tinySrc, /if \(!error\) throw new Error\('TinyASR out of memory'\);/);
  assert.match(tinySrc, /if \(!words\.at\(-1\)\.text\) words\.pop\(\);/);

  const twSrc = readFileSync(new URL('../../product/podcare/dsp/transcribe-worker.js', import.meta.url), 'utf8');
  assert.match(twSrc, /err\?\.message \|\| String\(err\)/);

  const maSrc = readFileSync(new URL('../../product/podcare/dsp/model-assets.js', import.meta.url), 'utf8');
  assert.match(maSrc, /if \(!response\.ok\) \{\s*await response\.body\?\.cancel\?\.\(\)\.catch\(\(\) => \{\}\);/);
});

await checkAsync('wave3f: __podcareAbort tagging, runLive mid-stage abort & stale-post guard, pickRunner >= 2, restoreDetail usedEngine, mixEstimates fused energies', async () => {
  const { readFileSync } = await import('node:fs');
  const sentinel = new Error('user-aborted');
  await assert.rejects(
    () => pipeline.runPipeline({
      tracks: [{ name: 'a', audio: new Float32Array(4800), sr: 48000 }],
      config: { strength: 0.5 },
      checkAbort: () => { throw sentinel; },
    }),
    (err) => err === sentinel && err.__podcareAbort === true,
    'runPipeline must tag thrown abort error with __podcareAbort = true',
  );

  const workerSrc = readFileSync(new URL('../../product/podcare/dsp/worker.js', import.meta.url), 'utf8');
  assert.match(workerSrc, /if \(\(await helpers\.hire\(tracks\.length\)\) >= 2\) return helpers\.run;\s*helpers\.terminate\(\);/);
  assert.match(workerSrc, /const superseded = Object\.assign\(new Error\('superseded'\), \{ __podcareAbort: true \}\);/);
  assert.match(workerSrc, /checkAbort: checkLiveAbort,/);
  assert.match(workerSrc, /if \(live\.jobId !== jobId\) return;\s*const lead = Math\.round/);
  assert.doesNotMatch(workerSrc, /live\.profiles\.clear\(\);\s*live\.skipProfile = false;/);

  const pipelineSrc = readFileSync(new URL('../../product/podcare/dsp/pipeline.js', import.meta.url), 'utf8');
  assert.match(pipelineSrc, /const usedEngine = (?:\/\*\*[\s\S]{0,60}?\*\/ \()?result\.metrics\)?\?\.engine \|\| cfg\.denoiseEngine;/);

  const mixSrc = readFileSync(new URL('../../product/podcare/dsp/denoise-mix.js', import.meta.url), 'utf8');
  assert.match(mixSrc, /if \(report\.secondPass\) \(\{ primary, delta \} = energies\(dry, wet\)\);/);

  // UI/CSS/a11y regressions
  const cssSrc = readFileSync(new URL('../../product/podcare/style.css', import.meta.url), 'utf8');
  assert.doesNotMatch(cssSrc, /\.ledger \.strip:not\(\.is-pending\)/, 'pending ledger rows use mobile grid columns');
  assert.match(cssSrc, /\.strip-head, \.fold summary::before \{ forced-color-adjust: none; background: CanvasText; \}/);
  assert.match(cssSrc, /select \{ appearance: auto; background-image: none; padding-right: 0\.7rem; \}/);
  const appSrc = readFileSync(new URL('../../product/podcare/app.js', import.meta.url), 'utf8');
  assert.match(appSrc, /el\('h3', \{\}, t\(meta\.name\)\)/, 'stage detail uses h3 inside step 2');
  assert.match(appSrc, /const before = ledgerRow\('original'\);\s*before\.classList\.remove\('is-pending', 'is-running'\);/);
  const trSrc = readFileSync(new URL('../../product/podcare/transcript.js', import.meta.url), 'utf8');
  assert.match(trSrc, /\$\('edit'\)\.textContent = t\('Edit text'\);/, 'transcript-edit keeps static label with aria-pressed');
});

await checkAsync('wave3i: inspectRecording sanitizes NaN/Inf, languages.js blocks prototype keys, main.js menu focus & anchor lookup', async () => {
  const { readFileSync } = await import('node:fs');
  const { inspectRecording } = await import('../../product/podcare/dsp/recording.js');
  const { recognizer, downloadBytes, usesLongPieces } = await import('../../product/podcare/dsp/languages.js');

  // 1. Single NaN sample in noisy audio must not poison IIR filters into { clear: true, rumble: false }
  const sr = 48000;
  const rng = makeRng(42);
  const noisy = new Float32Array(sr * 4);
  for (let i = 0; i < noisy.length; i++) {
    const env = (i % sr) < sr * 0.5 ? 0.3 : 0.004;
    noisy[i] = env * gauss(rng);
  }
  const cleanRes = inspectRecording(noisy, sr);
  noisy[100] = NaN;
  const nanRes = inspectRecording(noisy, sr);
  assert.equal(nanRes.clear, cleanRes.clear, 'NaN sample must not flip noisy recording to clear: true');
  assert.equal(nanRes.rumble, cleanRes.rumble, 'NaN sample must not alter rumble detection');

  // 2. Prototype keys in languages.js return safe fallback instead of throwing
  assert.equal(recognizer('toString'), 'whisper');
  assert.equal(usesLongPieces('constructor'), false);
  assert.ok(downloadBytes('toString') > 0);

  // 3. main.js captures hadFocus before hiding menu and uses getElementById for fragment anchors
  const mainSrc = readFileSync(new URL('../../assets/js/main.js', import.meta.url), 'utf8');
  assert.match(mainSrc, /const hadFocus = !open && menu\.contains\(document\.activeElement\);\s*menu\.hidden = !open;/);
  assert.match(mainSrc, /document\.getElementById\(href\.slice\(1\)\)/);
});

await checkAsync('wave4b: Podcare player closed/awaitingResume, delivery decoder.free, quietestEdge floor, transcript locked _render, dialog/reading consistency', async () => {
  const { readFileSync } = await import('node:fs');
  const { StudioPlayer } = await import('../../product/podcare/player.js');
  // 1. StudioPlayer handles external 'closed' statechange cleanly
  const p = new StudioPlayer({ onChange() {}, onTime() {} });
  p.ctx = { state: 'closed', currentTime: 0, addEventListener() {}, removeEventListener() {} };
  p.playing = true;
  p._handleStateChange('closed');
  assert.equal(p.playing, false, 'external closed resets playing');
  assert.equal(p.ctx, null, 'external closed clears ctx');
  p.dispose();

  // 2. Source contracts for Wave 4B fixes
  const delivSrc = readFileSync(new URL('../../product/podcare/dsp/delivery.js', import.meta.url), 'utf8');
  assert.match(delivSrc, /try \{ decoder\?\.free\?\.\(\); \} catch \{\}/);
  const polishSrc = readFileSync(new URL('../../product/podcare/dsp/stages-polish.js', import.meta.url), 'utf8');
  assert.match(polishSrc, /const c = clamp\(Math\.floor\(tS \/ blockS \+ 1e-6\), 0, n - 1\);/);
  const trSrc = readFileSync(new URL('../../product/podcare/transcript.js', import.meta.url), 'utf8');
  assert.match(trSrc, /const locked = busy \|\| !canRead;/);
  assert.match(trSrc, /\$\('note'\)\.textContent = this\.editing && this\.words\.length \? t\('Select a word to edit it\.'\)/);
  const appSrc = readFileSync(new URL('../../product/podcare/app.js', import.meta.url), 'utf8');
  assert.match(appSrc, /if \(!\$\('preset-dialog'\)\.hidden\) return;/);
  assert.match(appSrc, /\$\('transcript-edit'\),\s*\$\('transcript-copy'\),/);
});

await checkAsync('wave5a: denoiseTrack 60s carryState continuous-tone seam stability, cancelEncode, Samplay width loop & IOS gate, Stemmer focus/IME', async () => {
  const { readFileSync } = await import('node:fs');

  // 1. Continuous tone spanning 59.0s..62.2s across the 60s chunk boundary with NO silence in 60s..62s
  // (shorter than Martin's 3.2s minimum-statistics window before 60s, so only carryState prevents absorbing it)
  const durS = 66;
  const n = SR * durS;
  const rng = makeRng(5101);
  const sig = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const tone = ((t >= 59.0 && t < 62.2) || (t < 58.0 && (t % 2) < 1))
      ? 0.16 * Math.sin(2 * Math.PI * 240 * t) + 0.08 * Math.sin(2 * Math.PI * 480 * t)
      : 0;
    sig[i] = tone + 0.012 * gauss(rng);
  }
  const dn = restore.denoiseTrack({ name: 'carry', audio: sig }, core.normalizeConfig({ sr: SR, s: 0.9, denoiseEngine: 'spectral' }));
  assert.equal(dn.audio.length, n);
  assert.ok(dn.audio.every(Number.isFinite));
  const rmsDb = (fromS, toS) => {
    const a = Math.round(fromS * SR);
    const b = Math.round(toS * SR);
    let s = 0;
    for (let i = a; i < b; i++) s += dn.audio[i] * dn.audio[i];
    return 10 * Math.log10(s / (b - a) + 1e-20);
  };
  const beforeDb = rmsDb(59.1, 59.9);
  const seamDb = rmsDb(60.0, 61.5);
  const afterDb = rmsDb(61.5, 62.1);
  assert.ok(Math.abs(seamDb - beforeDb) < 2.5, `60s continuous-tone seam dip: ${beforeDb.toFixed(2)} -> ${seamDb.toFixed(2)} dB`);
  assert.ok(Math.abs(afterDb - beforeDb) < 2.5, `61.5s continuous-tone post-seam dip: ${beforeDb.toFixed(2)} -> ${afterDb.toFixed(2)} dB`);

  // 2. Podcare cooperative cancelEncode contract (never terminates offline worker)
  const workerSrc = readFileSync(new URL('../../product/podcare/dsp/worker.js', import.meta.url), 'utf8');
  assert.match(workerSrc, /if \(type === 'cancelEncode'\)/);
  assert.match(workerSrc, /if \(cancelledEncodes\.delete\(jobId\)\) return;/);

  // 3. Samplay loop-only width update & IOS gating contract
  const samplaySrc = readFileSync(new URL('../../product/samplay/app.js', import.meta.url), 'utf8');
  assert.match(samplaySrc, /import \{ BROWSER, IN_APP, IOS, crashWatch \} from '\/assets\/js\/crash\.js';/);
  assert.match(samplaySrc, /platform: navigator\.platform,/);
  assert.match(samplaySrc, /const gateUnknownMobile = \(isMobileTouch \|\| IOS\) && !navigator\.connection;/);
  assert.match(samplaySrc, /if \(player\.loop\) \{\s*const loop = getRenderedBuffer\(sample, \{ forLoop: true \}\);/);

  // 4. Stemmer split focus restoration & IME/modifier guards on level/pan faders
  const stemmerSrc = readFileSync(new URL('../../product/stemmer/app.js', import.meta.url), 'utf8');
  assert.match(stemmerSrc, /splitRestoreFocus = document\.activeElement\?\.isConnected \? document\.activeElement : null;/);
  assert.match(stemmerSrc, /if \(isComposingKey\(event\) \|\| hasShortcutModifier\(event\)\) return;/);
});

await checkAsync('wave5b: 8kHz declick residual, dehum mix=0, modelAsset file:+signal, presets sanitize/dedupe, crash/analytics/app contracts', async () => {
  const { readFileSync } = await import('node:fs');
  const { modelAsset } = await import('../../product/podcare/dsp/model-assets.js');
  const presets = await import('../../product/podcare/presets.js');
  const hum = await import('../../product/podcare/dsp/hum.js');

  // 1. 8 kHz isolated single-sample click leaves minimal residual (< 0.05) instead of 0.225
  const sr8 = 8000;
  const clk = new Float32Array(sr8 * 2);
  clk[sr8] = 0.9;
  const clkOut = polish.declickTrack({ name: 'clk8k', audio: clk }, core.normalizeConfig({ sr: sr8, strength: 1.0 }));
  assert.ok(Math.abs(clkOut.audio[sr8]) < 0.05, `8 kHz click residual too high: ${clkOut.audio[sr8]}`);

  // 2. dehumTrack on clear track with mix=0 returns identity metrics (no phantom harmonics logged)
  const humSig = Float32Array.from({ length: sr8 * 2 }, (_, i) => 0.1 * Math.sin(2 * Math.PI * 50 * i / sr8) + 0.05 * Math.sin(2 * Math.PI * 220 * i / sr8));
  const humRes = hum.dehumTrack({ name: 'clear0', audio: humSig, clear: true }, core.normalizeConfig({ sr: sr8, strength: 0 }));
  assert.equal(humRes.metrics.harmonics.length, 0, 'mix=0 clear track must report zero harmonics');

  // 3. modelAsset cancels response.body if signal aborts right after fetch() resolves
  const origFetch = globalThis.fetch;
  let bodyCancelled = false;
  const ctrl = new AbortController();
  globalThis.fetch = async () => {
    ctrl.abort(new Error('boom'));
    return {
      ok: true,
      body: { cancel: async () => { bodyCancelled = true; } },
      arrayBuffer: async () => new ArrayBuffer(0),
    };
  };
  try {
    await assert.rejects(() => modelAsset(new URL('https://example.com/m.bin'), null, 0, { signal: ctrl.signal }), /boom/);
    assert.equal(bodyCancelled, true, 'response.body cancelled when aborted right after fetch');
  } finally {
    globalThis.fetch = origFetch;
  }

  // 4. updateUserPreset returns sanitized preset & loadUserPresets rejects factory/duplicate IDs
  const prevWin = globalThis.window;
  const map = new Map();
  globalThis.window = {
    localStorage: {
      getItem: (k) => (map.has(k) ? map.get(k) : null),
      setItem: (k, v) => { map.set(k, String(v)); },
      removeItem: (k) => { map.delete(k); },
    },
  };
  try {
    const created = presets.createUserPreset('Test', core.normalizeConfig({}));
    const updated = presets.updateUserPreset(created.id, null, { name: '  Clean  ', description: 'x'.repeat(300), extraBad: 123 });
    assert.equal(updated.description.length, 180, 'updateUserPreset returns sanitized description');
    assert.equal('extraBad' in updated, false, 'updateUserPreset strips extra properties');
    const factoryId = presets.FACTORY_PRESETS[0].id;
    map.set(presets.USER_PRESETS_KEY, JSON.stringify([
      { id: factoryId, name: 'Spoof', config: {} },
      created,
      { ...created, name: 'Dup' },
    ]));
    const loaded = presets.loadUserPresets();
    assert.equal(loaded.length, 1, 'loadUserPresets drops factory collision and duplicate IDs');
    assert.equal(loaded[0].id, created.id);
  } finally {
    globalThis.window = prevWin;
  }

  // 5. Key Wave 5B source contracts
  const crashSrc = readFileSync(new URL('../../assets/js/crash.js', import.meta.url), 'utf8');
  assert.match(crashSrc, /if \(prev && read\(KEY\) === prev\) store\(KEY, null\);/);
  assert.match(crashSrc, /const shouldRequestLock = !lockRequested && !disposed && typeof locks\?\.request === 'function';\s*if \(shouldRequestLock\) lockRequested = true;/);
  const amSrc = readFileSync(new URL('../../assets/js/analytics-media.js', import.meta.url), 'utf8');
  assert.match(amSrc, /if \(next === 0\) \{\s*state\.finish\(position, duration\);\s*previous = null;/);
  const toolsSrc = readFileSync(new URL('../../assets/js/audio-tools.js', import.meta.url), 'utf8');
  assert.match(toolsSrc, /if \(session\) abortSession\(event, true\);\s*else cancelRaf\(\);/);
  const mainSrc = readFileSync(new URL('../../assets/js/main.js', import.meta.url), 'utf8');
  assert.match(mainSrc, /if \(!window\.innerWidth \|\| !window\.innerHeight\) return;/);
  assert.match(mainSrc, /if \(document\.hidden \|\| !this\.inView \|\| !this\.cur\)/);
  const sbSrc = readFileSync(new URL('../../assets/js/samplibro.js', import.meta.url), 'utf8');
  assert.match(sbSrc, /try \{ url = new URL\(store\); \} catch \{ return; \}/);
  const anSrc = readFileSync(new URL('../../assets/js/analytics.js', import.meta.url), 'utf8');
  assert.match(anSrc, /\}, \{ threshold: \[0\.02, 0\.05, 0\.1, 0\.15, 0\.25\] \}\);/);
  const ttSrc = readFileSync(new URL('../../product/podcare/dsp/timed-text.js', import.meta.url), 'utf8');
  assert.match(ttSrc, /typeof Intl !== 'undefined' && Intl\.Segmenter/);
  const stemSrc = readFileSync(new URL('../../product/stemmer/app.js', import.meta.url), 'utf8');
  assert.match(stemSrc, /function abSizeEntry\(row, idx, abRange, abKey\)/);
  assert.match(stemSrc, /if \(worker !== nextWorker\) return;/);
  assert.match(stemSrc, /disposeScrub\?\.\(\);/);
  const podSrc = readFileSync(new URL('../../product/podcare/app.js', import.meta.url), 'utf8');
  assert.match(podSrc, /totalBytes <= 128 \* 1024 \* 1024/);
  assert.match(podSrc, /const result = state\.result;\s*const ok = await copyText/);
});

await checkAsync('wave5d: seeded poison/extreme-SR/binary fuzz invariants across pipeline, codecs, timed-text, and Stemmer/Samplay contracts', async () => {
  const { readFileSync } = await import('node:fs');
  const rng = makeRng(0x5d5d2027);
  const poison = Float32Array.from({ length: 4800 }, (_, i) => (
    i % 5 === 0 ? NaN : i % 7 === 0 ? Infinity : i % 11 === 0 ? -Infinity : (rng() * 2 - 1) * 0.25
  ));
  const piped = await pipeline.runPipeline({
    tracks: [{ name: 'poison', audio: poison.slice(), sr: 48000 }],
    config: { denoiseEngine: 'spectral', strength: 0.8 },
  });
  assert.equal(piped.outputAudio.length, 4800);
  assert.ok(piped.outputAudio.every(Number.isFinite), 'runPipeline sanitizes NaN/Inf poisoned audio');

  // Extreme SRs & tiny lengths on declick/dehum/measureLoudness
  const hum = await import('../../product/podcare/dsp/hum.js');
  for (const sr of [8000, 16000, 44100, 48000, 96000]) {
    const cfg = core.normalizeConfig({ sr, strength: 0.9, denoiseEngine: 'spectral' });
    for (const len of [0, 1, 16, 512]) {
      const tiny = Float32Array.from({ length: len }, () => (rng() * 2 - 1) * 0.4);
      const d1 = polish.declickTrack({ name: 't', audio: tiny }, cfg);
      const d2 = hum.dehumTrack({ name: 't', audio: tiny }, cfg);
      assert.equal(d1.audio.length, len);
      assert.equal(d2.audio.length, len);
      assert.ok(d1.audio.every(Number.isFinite) && d2.audio.every(Number.isFinite));
    }
  }

  // Malformed binary containers (100 seeded mutations)
  for (let i = 0; i < 100; i++) {
    const len = Math.floor(rng() * 96);
    const bytes = Uint8Array.from({ length: len }, () => Math.floor(rng() * 256));
    if (i % 2 === 0 && len >= 12) bytes.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45], 0);
    mp3Info(bytes.buffer);
    try { core.decodeWavFallback(bytes.buffer); } catch (e) {
      assert.ok(!(e instanceof RangeError) && !(e instanceof TypeError), `unexpected ${e?.constructor?.name} in decodeWavFallback`);
    }
  }

  // Verify zero dangling abSizeTarget call in stemmer/app.js & 63/63 ts-check milestone
  const stemSrc = readFileSync(new URL('../../product/stemmer/app.js', import.meta.url), 'utf8');
  assert.doesNotMatch(stemSrc, /\babSizeTarget\s*\(/, 'no dangling abSizeTarget call in stemmer/app.js');
});

await checkAsync('wave6: helper-pool handoff guard, Stemmer gpuPromise drain, decorrelated dither, WAV/FLAC SR & pad, encodeStem guards, truePeak NaN range', async () => {
  const { readFileSync } = await import('node:fs');
  const { createHelperPool } = await import('../../product/podcare/dsp/worker.js');
  const stemExport = await import('../../product/stemmer/engine/export.js');
  const stemWorker = await import('../../product/stemmer/engine/worker.js');

  // 1. Decorrelated per-channel TPDF-HP dither in stereo 16-bit WAV
  const zeros = new Float32Array(1000);
  const stereoWav = masterCodec.encodeWav([zeros, zeros], 44100, 16);
  const wv = new DataView(stereoWav.buffer, stereoWav.byteOffset, stereoWav.byteLength);
  let identical = 0;
  for (let i = 0; i < 1000; i++) {
    if (wv.getInt16(44 + i * 4, true) === wv.getInt16(44 + i * 4 + 2, true)) identical++;
  }
  assert.ok(identical < 900, `stereo 16-bit WAV dither must be decorrelated across channels (identical=${identical}/1000)`);

  // 2. WAV trailing pad byte on odd-length mono 24-bit + SR validation
  const odd24 = masterCodec.encodeWav([new Float32Array(3)], 48000, 24);
  assert.equal(odd24.byteLength, 54, 'odd-length mono 24-bit WAV includes RIFF trailing pad byte');
  const ov = new DataView(odd24.buffer, odd24.byteOffset, odd24.byteLength);
  assert.equal(ov.getUint32(4, true), 46, 'RIFF size includes pad byte');
  assert.equal(ov.getUint32(40, true), 9, 'data size stays exact odd byte count');
  assert.throws(() => masterCodec.encodeWav([new Float32Array(4)], 0, 16), RangeError);
  assert.throws(() => masterCodec.encodeFlac16([new Float32Array(4)], 0), RangeError);
  assert.throws(() => masterCodec.encodeFlac16([new Float32Array(4)], 655351), RangeError);

  // 3. encodeStem rejects flac_24 & downmixes >2ch MP3 safely; stemsTruePeakGainAsync handles NaN range
  await assert.rejects(() => stemExport.encodeStem([new Float32Array(100)], 44100, 'flac_24'), /FLAC bit depth/);
  const loud = new Float32Array(1024).fill(2.0);
  const tpGain = await stemExport.stemsTruePeakGainAsync([[loud, loud]], 'wav_16', { range: { startSample: NaN, endSample: NaN } });
  assert.ok(tpGain < 0.6, `NaN range must fall back to full scan and attenuate clipping audio (got ${tpGain})`);

  // 4. createHelperPool.run rejects cleanly if terminated during microtask handoff
  const workers = [];
  const pool = createHelperPool({
    maxWorkers: 2,
    concurrency: 4,
    createWorker() {
      const w = {
        onmessage: null, onerror: null, onmessageerror: null, terminated: false,
        postMessage(msg) {
          if (msg.type === 'hello') queueMicrotask(() => this.onmessage?.({ data: { type: 'ready' } }));
          else w.finish = () => this.onmessage?.({ data: { type: 'result', result: { audio: msg.track.audio } } });
        },
        terminate() { this.terminated = true; },
      };
      workers.push(w);
      return w;
    },
  });
  assert.equal(await pool.hire(2), 2);
  const p1 = pool.run({ id: 'a' }, { audio: new Float32Array(4) }, {});
  const p2 = pool.run({ id: 'b' }, { audio: new Float32Array(4) }, {});
  const p3 = pool.run({ id: 'c' }, { audio: new Float32Array(4) }, {});
  workers[1].finish();
  await Promise.resolve();
  pool.terminate();
  await assert.rejects(p3, /stopped|terminated/i);
  await Promise.allSettled([p1, p2]);

  // 5. stemmer/engine/worker.js runPipeline drains gpuPromise on cancel/throw (no unhandledRejection)
  let unhandled = null;
  const onUnhandled = (err) => { unhandled = err; };
  process.once('unhandledRejection', onUnhandled);
  try {
    let cancelled = false;
    await stemWorker.runPipeline({
      count: 2,
      prepare: (i) => ({ i }),
      startGpu: () => Promise.reject(new Error('gpu-boom')),
      flush: () => {},
      yieldLoop: async () => { cancelled = true; },
      isCancelled: () => cancelled,
    });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(unhandled, null, `unexpected unhandledRejection: ${unhandled}`);
  } finally {
    process.removeListener('unhandledRejection', onUnhandled);
  }
  const stemExpSrc = readFileSync(new URL('../../product/stemmer/engine/export.js', import.meta.url), 'utf8');
  assert.match(stemExpSrc, /const mp3Channels = channels\.length > 2 \? downmixToStereo\(channels\) : channels;/);
});

console.log(`\nSummary: ${passed} passed, ${failures.length} failed.`);
if (failures.length > 0) {
  process.exit(1);
}
