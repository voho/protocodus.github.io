// Unit and benchmark checks for shared audio tool modules:
// assets/js/audio-downloads.js, assets/js/audio-tools.js, assets/js/crash.js,
// and assets/css/audio-tools.css.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';

import {
  BATCH_DOWNLOAD_DELAY_MS,
  SAMPLE_FORMATS,
  STEM_FORMATS,
  audioButton,
  audioSize,
  crc32,
  createZipBlob,
  downloadGroup,
  fileButton,
  revokeDelayForBytes,
  sanitizeFilename,
  triggerDownload,
  updateDownloads,
} from '../assets/js/audio-downloads.js';
import {
  bindAudioRecovery,
  bindShortcutsDialog,
  bindWaveformScrub,
  countToolControls,
  createDisposables,
  createJobQueue,
  createJobRunner,
  createScrubResumeTracker,
  disposeAudioNode,
  durationScale,
  formatClock,
  hasShortcutModifier,
  isComposingKey,
  isEditableTarget,
  resumeAudioContext,
  showModel,
  unlockAudioContext,
} from '../assets/js/audio-tools.js';
import { crashWatch, detectEnvironment } from '../assets/js/crash.js';

function refCrc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c ^= bytes[i];
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeFakeElement(tag = 'div') {
  const attrs = new Map();
  const listeners = new Map();
  const classes = new Set();
  const styles = new Map();
  const node = {
    tagName: tag.toUpperCase(),
    children: [],
    dataset: {},
    hidden: false,
    disabled: false,
    tabIndex: 0,
    textContent: '',
    value: '',
    className: '',
    href: '',
    download: '',
    rel: '',
    type: '',
    firstElementChild: null,
    classList: {
      add: (...names) => names.forEach(n => classes.add(n)),
      has: (n) => classes.has(n),
    },
    style: {
      width: '',
      setProperty: (k, v) => styles.set(k, v),
      getPropertyValue: (k) => styles.get(k) || '',
    },
    writes: { text: 0, attr: 0, width: 0, prop: 0 },
    setAttribute(k, v) {
      this.writes.attr++;
      attrs.set(k, String(v));
    },
    getAttribute(k) {
      return attrs.has(k) ? attrs.get(k) : null;
    },
    hasAttribute(k) {
      return attrs.has(k);
    },
    removeAttribute(k) {
      attrs.delete(k);
    },
    append(...items) {
      for (const item of items) {
        if (item && item.__isFragment) {
          this.children.push(...item.children);
        } else {
          this.children.push(item);
        }
      }
      this.firstElementChild = this.children.find(c => c && typeof c === 'object') || null;
    },
    appendChild(item) {
      this.append(item);
      return item;
    },
    replaceChildren(...items) {
      this.children = [];
      this.append(...items);
    },
    insertAdjacentHTML(_pos, html) {
      this.lastInsertedHtml = html;
    },
    remove() {
      this.removed = true;
    },
    click() {
      for (const fn of listeners.get('click') || []) fn({ target: this });
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatch(type, event = {}) {
      for (const fn of [...(listeners.get(type) || [])]) fn({ target: this, ...event });
    },
    listenerCount(type) {
      return (listeners.get(type) || []).length;
    },
  };
  let textVal = '';
  Object.defineProperty(node, 'textContent', {
    get: () => (node.children.length
      ? node.children.map(c => (typeof c === 'string' ? c : c.textContent)).join('')
      : textVal),
    set: (v) => {
      node.writes.text++;
      node.children = [];
      textVal = String(v);
    },
  });
  let widthVal = '';
  Object.defineProperty(node.style, 'width', {
    get: () => widthVal,
    set: (v) => {
      node.writes.width++;
      widthVal = String(v);
    },
  });
  return node;
}

function makeFakeDocument(ids = {}, lang = 'en') {
  const listeners = new Map();
  const body = makeFakeElement('body');
  const documentElement = { lang };
  return {
    body,
    documentElement,
    hidden: false,
    visibilityState: 'visible',
    getElementById: (id) => ids[id] || null,
    createElement: (tag) => makeFakeElement(tag),
    createDocumentFragment: () => ({
      __isFragment: true,
      children: [],
      append(...items) {
        this.children.push(...items);
      },
    }),
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatch(type, event = {}) {
      for (const fn of [...(listeners.get(type) || [])]) fn(event);
    },
    listenerCount(type) {
      return (listeners.get(type) || []).length;
    },
  };
}

// 1. Slice-by-8 CRC-32 correctness across alignments, views, and sizes.
{
  const enc = new TextEncoder();
  assert.equal(crc32(new Uint8Array(0)), 0x00000000, 'empty CRC-32');
  assert.equal(crc32(enc.encode('123456789')), 0xcbf43926, 'IEEE 802.3 vector');

  // Deterministic pseudo-random buffer spanning head, bulk 8-byte, and tail edges.
  const raw = new Uint8Array(4096 + 37);
  let seed = 0x12345678;
  for (let i = 0; i < raw.length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    raw[i] = seed >>> 24;
  }

  for (const offset of [0, 1, 2, 3, 5, 7, 13]) {
    for (const len of [0, 1, 3, 4, 7, 8, 15, 16, 17, 23, 24, 25, 31, 32, 33, 47, 48, 63, 64, 100, 1024, 2049]) {
      const slice = raw.subarray(offset, offset + len);
      assert.equal(crc32(slice), refCrc32(slice), `crc32 mismatch offset=${offset} len=${len}`);
    }
  }

  // TypedArray views and DataView / ArrayBuffer inputs.
  const i16 = new Int16Array([1, -2, 300, -4000, 12345, -32768]);
  assert.equal(crc32(i16), refCrc32(new Uint8Array(i16.buffer)));
  const f32 = new Float32Array([0, 0.5, -0.25, 1.0]);
  assert.equal(crc32(f32), refCrc32(new Uint8Array(f32.buffer)));
  const dv = new DataView(raw.buffer, 5, 99);
  assert.equal(crc32(dv), refCrc32(raw.subarray(5, 104)));
  assert.equal(crc32(raw.buffer), refCrc32(raw));

  assert.throws(() => crc32('not bytes'), TypeError);
  assert.throws(() => crc32(null), TypeError);
}

// 2. Slab-allocated STORE ZIP32 builder: UTF-8, offsets, invalid Date, errors.
{
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const backing = new Uint8Array(64);
  for (let i = 0; i < backing.length; i++) backing[i] = i;
  const sub = backing.subarray(5, 42); // unaligned byteOffset & byteLength
  const czechName = 'příliš-žluťoučký-kůň-♪.wav';
  const entry2 = enc.encode('RIFFtest-audio');

  const blob = createZipBlob([
    { name: czechName, data: sub },
    { name: 'track-2.flac', data: entry2 },
  ], new Date('invalid')); // Invalid Date must fall back gracefully instead of NaN DOS stamp.
  assert.equal(blob.type, 'application/zip');

  const archive = new Uint8Array(await blob.arrayBuffer());
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  const eocdPos = archive.length - 22;
  assert.equal(view.getUint32(eocdPos, true), 0x06054b50);
  assert.equal(view.getUint16(eocdPos + 10, true), 2);
  const cdStart = view.getUint32(eocdPos + 16, true);
  const cdSize = view.getUint32(eocdPos + 12, true);
  assert.equal(cdStart + cdSize, eocdPos);

  // Walk both central directory entries and match local headers & payloads byte-for-byte.
  const expected = [
    { name: czechName, data: sub },
    { name: 'track-2.flac', data: entry2 },
  ];
  let cdPos = cdStart;
  for (const exp of expected) {
    assert.equal(view.getUint32(cdPos, true), 0x02014b50);
    assert.equal(view.getUint16(cdPos + 8, true), 0x0800);
    const cdCrc = view.getUint32(cdPos + 16, true);
    const cdLen = view.getUint32(cdPos + 20, true);
    const cdNameLen = view.getUint16(cdPos + 28, true);
    const localOff = view.getUint32(cdPos + 42, true);
    const cdName = dec.decode(archive.subarray(cdPos + 46, cdPos + 46 + cdNameLen));
    assert.equal(cdName, exp.name);
    assert.equal(cdCrc, refCrc32(exp.data));
    assert.equal(cdLen, exp.data.length);

    assert.equal(view.getUint32(localOff, true), 0x04034b50);
    const dosDate = view.getUint16(localOff + 12, true);
    assert.ok(((dosDate >>> 5) & 0x0f) >= 1 && (dosDate & 0x1f) >= 1, 'fallback DOS date is valid');
    assert.equal(view.getUint32(localOff + 14, true), refCrc32(exp.data));
    const localNameLen = view.getUint16(localOff + 26, true);
    const payloadStart = localOff + 30 + localNameLen;
    assert.deepEqual(archive.subarray(payloadStart, payloadStart + cdLen), exp.data);
    cdPos += 46 + cdNameLen;
  }

  // DOS timestamp clamping: 1970 -> 1980, 2200 -> 2107.
  const oldZip = new Uint8Array(await createZipBlob([], new Date('1970-01-01T00:00:00Z')).arrayBuffer());
  assert.equal(oldZip.length, 22, 'empty archive is 22-byte EOCD');
  const clampedOld = new Uint8Array(await createZipBlob([{ name: 'a', data: new Uint8Array(1) }], new Date(1970, 0, 1)).arrayBuffer());
  const oldDate = new DataView(clampedOld.buffer).getUint16(12, true);
  assert.equal(((oldDate >>> 9) & 0x7f) + 1980, 1980);
  const clampedFuture = new Uint8Array(await createZipBlob([{ name: 'a', data: new Uint8Array(1) }], new Date(2200, 5, 15)).arrayBuffer());
  const futureDate = new DataView(clampedFuture.buffer).getUint16(12, true);
  assert.equal(((futureDate >>> 9) & 0x7f) + 1980, 2107);

  // Mixed ASCII + UTF-8 entries verify zero-alloc ASCII fast path and exact offsets.
  const mixedZip = new Uint8Array(await createZipBlob([
    { name: 'drums-120bpm.wav', data: enc.encode('WAVE-ascii') },
    { name: 'zpěv-♪.flac', data: enc.encode('fLaC-utf8') },
    { name: 'bass.wav', data: new Uint8Array(0) },
  ], new Date(2026, 11, 30, 12, 0, 0)).arrayBuffer());
  const mv = new DataView(mixedZip.buffer, mixedZip.byteOffset, mixedZip.byteLength);
  const mEocd = mixedZip.length - 22;
  assert.equal(mv.getUint16(mEocd + 10, true), 3);
  let mCd = mv.getUint32(mEocd + 16, true);
  for (const exp of [
    { name: 'drums-120bpm.wav', data: enc.encode('WAVE-ascii') },
    { name: 'zpěv-♪.flac', data: enc.encode('fLaC-utf8') },
    { name: 'bass.wav', data: new Uint8Array(0) },
  ]) {
    const nLen = mv.getUint16(mCd + 28, true);
    const lOff = mv.getUint32(mCd + 42, true);
    assert.equal(dec.decode(mixedZip.subarray(mCd + 46, mCd + 46 + nLen)), exp.name);
    const lnLen = mv.getUint16(lOff + 26, true);
    assert.equal(dec.decode(mixedZip.subarray(lOff + 30, lOff + 30 + lnLen)), exp.name);
    assert.deepEqual(mixedZip.subarray(lOff + 30 + lnLen, lOff + 30 + lnLen + exp.data.length), exp.data);
    mCd += 46 + nLen;
  }

  // Validation errors.
  assert.throws(() => createZipBlob('nope'), TypeError);
  assert.throws(() => createZipBlob([{ name: '', data: new Uint8Array(0) }]), TypeError);
  assert.throws(() => createZipBlob([{ name: 'bad\0name.wav', data: new Uint8Array(0) }]), TypeError);
  assert.throws(() => createZipBlob([{ name: 'x.wav', data: 'bad' }]), TypeError);
  // Streaming { name, blob, crc, size } entries produce byte-exact archives matching { name, data }.
  {
    const fixedDate = new Date(2026, 11, 30, 12, 0, 0);
    const d1 = enc.encode('WAVE-vocals-payload-12345');
    const d2 = enc.encode('fLaC-drums-payload-67890');
    const refZip = new Uint8Array(await createZipBlob([
      { name: 'song - Vocals.wav', data: d1 },
      { name: 'song - zpěv.flac', data: d2 },
    ], fixedDate).arrayBuffer());
    const blobZip = new Uint8Array(await createZipBlob([
      { name: 'song - Vocals.wav', blob: new Blob([d1], { type: 'audio/wav' }), crc: crc32(d1), size: d1.byteLength },
      { name: 'song - zpěv.flac', blob: new Blob([d2], { type: 'audio/flac' }), crc: crc32(d2), size: d2.byteLength },
    ], fixedDate).arrayBuffer());
    assert.deepEqual(blobZip, refZip, 'all-blob ZIP is byte-exact with data ZIP');
    const mixedBlobZip = new Uint8Array(await createZipBlob([
      { name: 'song - Vocals.wav', data: d1 },
      { name: 'song - zpěv.flac', blob: new Blob([d2]), crc: crc32(d2), size: d2.byteLength },
    ], fixedDate).arrayBuffer());
    assert.deepEqual(mixedBlobZip, refZip, 'mixed data+blob ZIP is byte-exact');
    // Reject invalid blob / mismatched size / invalid crc cleanly.
    assert.throws(() => createZipBlob([{ name: 'a.wav', blob: 'nope', crc: 0, size: 0 }]), TypeError);
    assert.throws(() => createZipBlob([{ name: 'a.wav', blob: new Blob([d1]), crc: crc32(d1), size: d1.byteLength + 1 }]), RangeError);
    assert.throws(() => createZipBlob([{ name: 'a.wav', blob: new Blob([d1]), crc: -1, size: d1.byteLength }]), TypeError);
    assert.throws(() => createZipBlob([{ name: 'a.wav', blob: new Blob([d1]), crc: 0x1_0000_0000, size: d1.byteLength }]), TypeError);
    assert.throws(() => createZipBlob([{ name: 'a.wav', blob: new Blob([d1]), size: d1.byteLength }]), TypeError);
    // Size omitted falls back to blob.size.
    const inferredSize = new Uint8Array(await createZipBlob([
      { name: 'song - Vocals.wav', blob: new Blob([d1]), crc: crc32(d1) },
      { name: 'song - zpěv.flac', data: d2 },
    ], fixedDate).arrayBuffer());
    assert.deepEqual(inferredSize, refZip, 'blob entry infers size from blob.size when omitted');
    // Zero-byte Blob entry + DOM-free crc32/createZipBlob safety (Web Worker import).
    const savedDocW = globalThis.document;
    try {
      globalThis.document = undefined;
      const emptyBytes = new Uint8Array(0);
      const emptyCrc = crc32(emptyBytes);
      assert.equal(emptyCrc, 0);
      const zeroBlobZip = new Uint8Array(await createZipBlob([
        { name: 'empty.wav', blob: new Blob([]), crc: emptyCrc, size: 0 },
        { name: 'song - Vocals.wav', blob: new Blob([d1]), crc: crc32(d1), size: d1.byteLength },
      ], fixedDate).arrayBuffer());
      const zeroRefZip = new Uint8Array(await createZipBlob([
        { name: 'empty.wav', data: emptyBytes },
        { name: 'song - Vocals.wav', data: d1 },
      ], fixedDate).arrayBuffer());
      assert.deepEqual(zeroBlobZip, zeroRefZip, 'DOM-free zero-byte+data Blob ZIP is byte-exact');
    } finally {
      globalThis.document = savedDocW;
    }
  }

  // ZIP32 >65,535-entry and >65,535-byte name overflow guards throw RangeError without allocating archives.
  assert.throws(() => createZipBlob(new Array(65536)), RangeError);
  assert.throws(() => createZipBlob([{ name: 'ř'.repeat(33000), data: new Uint8Array(0) }]), RangeError);
  // Boundary: crc32 on zero-length tail subarray and empty ArrayBuffer.
  assert.equal(crc32(new ArrayBuffer(0)), 0x00000000);
  assert.equal(crc32(new Uint8Array(16).subarray(16)), 0x00000000);

  // Detached ArrayBuffer must fail cleanly with TypeError instead of bogus CRC / silent 0-byte entry.
  if (typeof ArrayBuffer.prototype.transfer === 'function') {
    const ab = new ArrayBuffer(16);
    const detachedView = new Uint8Array(ab);
    ab.transfer();
    assert.throws(() => crc32(detachedView), /detached/i);
    assert.throws(() => createZipBlob([{ name: 'd.wav', data: detachedView }]), /detached/i);
  }
  // Negative/NaN/uneven audio metadata must never throw or cache poisoned sizes.
  assert.deepEqual(audioSize('wav_16', { length: -10, numberOfChannels: 2, sampleRate: 44100 }), { bytes: 0 });
  assert.deepEqual(audioSize('wav_16', { length: 100, numberOfChannels: -2, sampleRate: 44100 }), { bytes: 44 + 100 * 2 });
  const unevenEst = audioSize('flac_16', {
    length: 20000,
    numberOfChannels: 2,
    sampleRate: 44100,
    getChannelData: (c) => new Float32Array(c === 0 ? 20000 : 100), // short second channel padded safely
  });
  assert.ok(unevenEst.estimated && unevenEst.bytes > 42, 'uneven short channel returns safe estimate without throwing');
  let throwOnce = true;
  const throwingBuf = {
    length: 20000,
    numberOfChannels: 1,
    sampleRate: 44100,
    getChannelData: () => {
      if (throwOnce) { throwOnce = false; throw new RangeError('boom'); }
      return new Float32Array(20000);
    },
  };
  assert.deepEqual(audioSize('flac_16', throwingBuf), { bytes: 0, estimated: true }, 'encoder/channel throw returns 0 estimate');
  assert.ok(audioSize('flac_16', throwingBuf).bytes > 42, 'failed estimate does not poison WeakMap cache');
}

// 3. audioSize validation, FLAC sample-rate cache keying, and SSR-safe fileButton/updateDownloads.
{
  const makeBuffer = (len, rate, ch = 1) => {
    const data = Array.from({ length: ch }, () => {
      const a = new Float32Array(len);
      for (let i = 0; i < len; i++) a[i] = 0.25 * Math.sin(i * 0.05);
      return a;
    });
    return {
      length: len,
      numberOfChannels: ch,
      sampleRate: rate,
      getChannelData: (i) => data[i],
    };
  };

  const buf = makeBuffer(2000, 44100, 2);
  assert.deepEqual(audioSize('wav_16', buf), { bytes: 44 + 2000 * 2 * 2 });
  assert.deepEqual(audioSize('wav24', buf), { bytes: 44 + 2000 * 2 * 3 });
  assert.deepEqual(audioSize('wav_32', buf), { bytes: 44 + 2000 * 2 * 4 });
  assert.deepEqual(audioSize('mp3_320', buf, 44100), { bytes: Math.round(2000 / 44100 * 320 * 1000 / 8), estimated: true });

  // Invalid depths/bitrates must not return bogus sizes.
  for (const bad of ['wav_0', 'wav_8', 'wav_17', 'wav_64', 'wav_128', 'flac_8', 'flac_32', 'mp3_0', 'mp3_999', 'ogg_128', '', null]) {
    assert.deepEqual(audioSize(bad, buf), { bytes: 0, estimated: true }, `reject ${String(bad)}`);
  }

  // FLAC cache must key by sample rate (new rate re-encodes; repeat hits cache).
  let channelReads = 0;
  const rawFlac = new Float32Array(4096 * 4);
  for (let i = 0; i < rawFlac.length; i++) rawFlac[i] = 0.25 * Math.sin(i * 0.05);
  const flacBuf = {
    length: rawFlac.length,
    numberOfChannels: 1,
    sampleRate: 44100,
    getChannelData: () => {
      channelReads++;
      return rawFlac;
    },
  };
  const f44 = audioSize('flac_16', flacBuf, 44100);
  assert.equal(channelReads, 1, '44.1 kHz encodes once');
  assert.equal(audioSize('flac_16', flacBuf, 44100).bytes, f44.bytes, '44.1 kHz cache hit');
  assert.equal(channelReads, 1, '44.1 kHz repeat does not re-encode');
  const f48 = audioSize('flac_16', flacBuf, 48000);
  assert.equal(channelReads, 2, '48 kHz re-encodes for new sample rate');
  assert.equal(audioSize('flac_16', flacBuf, 48000).bytes, f48.bytes, '48 kHz cache hit');
  assert.equal(channelReads, 2, '48 kHz repeat does not re-encode');
  assert.ok(f44.bytes > 42 && f48.bytes > 42);

  assert.equal(revokeDelayForBytes(NaN), 60_000);
  assert.equal(revokeDelayForBytes(-10), 60_000);
  assert.equal(revokeDelayForBytes(1e12), 300_000);
  assert.equal(BATCH_DOWNLOAD_DELAY_MS, 400);
  assert.deepEqual(SAMPLE_FORMATS, ['wav_16', 'wav_24', 'wav_32', 'flac_16']);
  assert.ok(STEM_FORMATS.includes('mp3_320'));

  // fileButton / audioButton work with no global document (Node SSR fallback = 'en').
  const savedDoc = globalThis.document;
  try {
    // fileButton falls back to 'en' when document.documentElement is absent.
    globalThis.document = { createElement: (tag) => makeFakeElement(tag) };
    const noRootBtn = makeFakeElement('button');
    fileButton(noRootBtn, 'WAV', { bytes: 1_500_000 }, { detail: '16-bit', action: 'Download' });
    assert.match(noRootBtn.getAttribute('aria-label'), /1\.5\u00a0MB/, 'defaults to English decimal without documentElement');

    globalThis.document = makeFakeDocument({}, 'cs');
    const btn = makeFakeElement('button');
    fileButton(btn, 'WAV', { bytes: 1_500_000 }, { detail: '16-bit', action: 'Download' });
    assert.match(btn.getAttribute('aria-label'), /1,5\u00a0MB/, 'Czech comma decimal');
    globalThis.document = makeFakeDocument({}, 'en');
    audioButton(btn, 'wav_24', { bytes: 2_500_000 }, 'Save');
    assert.match(btn.getAttribute('aria-label'), /Save WAV 24-bit 2\.5\u00a0MB/);

    // 999,600 bytes must roll over to 1.0 MB instead of printing "1000 KB".
    const rolloverBtn = makeFakeElement('button');
    fileButton(rolloverBtn, 'WAV', { bytes: 999_600 }, { action: 'Download' });
    assert.match(rolloverBtn.getAttribute('aria-label'), /1\.0\u00a0MB/, 'rolls over KB -> MB cleanly');
    const subRolloverBtn = makeFakeElement('button');
    fileButton(subRolloverBtn, 'WAV', { bytes: 999_499 }, { action: 'Download' });
    assert.match(subRolloverBtn.getAttribute('aria-label'), /999\u00a0KB/, 'stays KB below 999.5 KB');

    // sanitizeFilename preserves Unicode, strips controls, replaces OS-forbidden chars, avoids reserved names,
    // collapses traversal dots, strips leading dots (hidden files), and caps UTF-8 length at 255 bytes.
    assert.equal(sanitizeFilename('  příliš:žluťoučký/kůň?.wav  '), 'příliš-žluťoučký-kůň-.wav');
    assert.equal(sanitizeFilename('track\r\n\0name.flac... '), 'trackname.flac');
    assert.equal(sanitizeFilename('CON.wav'), '_CON.wav');
    assert.equal(sanitizeFilename('CON .wav'), '_CON .wav');
    assert.equal(sanitizeFilename('COM1   .mp3'), '_COM1   .mp3');
    assert.equal(sanitizeFilename('Con te partirò - Vocals.wav'), 'Con te partirò - Vocals.wav');
    assert.equal(sanitizeFilename('Aux - Mix.wav'), 'Aux - Mix.wav');
    assert.equal(sanitizeFilename('CON ' + 'a'.repeat(247) + '.wav'), 'CON ' + 'a'.repeat(247) + '.wav');
    assert.equal(sanitizeFilename('nul'), '_nul');
    assert.equal(sanitizeFilename('COM1.mp3'), '_COM1.mp3');
    assert.equal(sanitizeFilename('LPT9.flac'), '_LPT9.flac');
    assert.equal(sanitizeFilename('...'), 'download');
    assert.equal(sanitizeFilename('.hidden.wav'), 'hidden.wav');
    assert.equal(sanitizeFilename('../../evil.wav'), '-.-evil.wav');
    assert.equal(sanitizeFilename('   ...   ', 'song.wav'), 'song.wav');
    // Exhaustive >255 UTF-8 byte names (CJK + emoji + Czech) preserve extension and stay valid UTF-8.
    const utf8Enc = new TextEncoder();
    for (const longIn of [
      `${'ř'.repeat(200)}.wav`,
      `${'🎵'.repeat(100)}.flac`,
      `${'日本語'.repeat(60)}.mp3`,
      'a'.repeat(300),
    ]) {
      const out = sanitizeFilename(longIn);
      const encoded = utf8Enc.encode(out);
      assert.ok(encoded.byteLength > 0 && encoded.byteLength <= 255, `byte len ${encoded.byteLength} <= 255`);
      assert.equal(new TextDecoder('utf-8', { fatal: true }).decode(encoded), out, 'no split UTF-8 code point');
      const m = longIn.match(/\.(wav|flac|mp3)$/);
      if (m) assert.ok(out.endsWith(m[0]), `preserves extension ${m[0]}`);
    }
    // Reserved name check applies after truncation edge case too, and preserves extensions at 255 bytes.
    assert.equal(sanitizeFilename(`${'CON'.padEnd(255, ' ')} .wav`), '_CON.wav');
    assert.equal(sanitizeFilename(`CON${' '.repeat(248)}.wav`), '_CON.wav');
    assert.equal(sanitizeFilename(`CON.${'a'.repeat(247)}.wav`), `_CON.${'a'.repeat(246)}.wav`);
    {
      const utf8Reserved = sanitizeFilename(`CON.a${'é'.repeat(123)}.wav`);
      const encReserved = utf8Enc.encode(utf8Reserved);
      assert.equal(utf8Reserved, `_CON.a${'é'.repeat(122)}.wav`);
      assert.ok(encReserved.byteLength <= 255, `utf8 reserved byte len ${encReserved.byteLength} <= 255`);
      assert.equal(new TextDecoder('utf-8', { fatal: true }).decode(encReserved), utf8Reserved);
    }
    // Suffix-preserving truncation keeps stem suffixes (e.g. ' - Vocals.wav') intact within 255 UTF-8 bytes.
    for (const [base, suffix] of [
      ['a'.repeat(300), ' - Vocals.wav'],
      ['ř'.repeat(200), ' - Vocals.wav'],
      ['🎵'.repeat(100), ' - Other (0m10-0m20).flac'],
      ['CON', '.wav'],
      ['', ' - Bass.mp3'],
      ['ok', ` - ${'x'.repeat(260)}.wav`],
    ]) {
      const out = sanitizeFilename(base, 'song', { suffix });
      const encOut = utf8Enc.encode(out);
      assert.ok(encOut.byteLength > 0 && encOut.byteLength <= 255, `suffix len ${encOut.byteLength} <= 255`);
      assert.equal(new TextDecoder('utf-8', { fatal: true }).decode(encOut), out, 'valid UTF-8 with suffix');
      if (utf8Enc.encode(suffix).byteLength <= 240) {
        assert.ok(out.endsWith(suffix), `preserves suffix ${suffix}`);
      }
    }
    assert.equal(sanitizeFilename('CON', 'song', { suffix: '.wav' }), '_CON.wav');
    assert.equal(sanitizeFilename('a/b:c?', 'song', { suffix: ' - Drums.wav' }), 'a-b-c- - Drums.wav');
    // NFD decomposed filenames (e.g. macOS Finder) normalize to NFC so combining marks survive intact.
    assert.equal(sanitizeFilename('Příběh žen.wav'.normalize('NFD')), 'Příběh žen.wav');
    assert.equal(
      sanitizeFilename('Příběh'.normalize('NFD'), 'song', { suffix: ' - Zpěv.wav'.normalize('NFD') }),
      'Příběh - Zpěv.wav',
    );
    {
      const longNfd = `${'ř'.repeat(126).normalize('NFD')}.wav`;
      const longOut = sanitizeFilename(longNfd);
      assert.equal(longOut, longOut.normalize('NFC'), 'long NFD normalized to NFC');
      assert.ok(utf8Enc.encode(longOut).byteLength <= 255);
      assert.ok(longOut.endsWith('.wav'));
      assert.ok(!/[\u0300-\u036f]/.test(longOut), 'no orphaned combining marks after truncation');
    }

    // updateDownloads must not cache { bytes: 0 } when buffer is missing or empty.
    const dynamicTrack = { buffer: null, sizes: {} };
    const dynGroup = downloadGroup(['wav_16'], 'sample', 'dl', () => {});
    updateDownloads(dynGroup, [dynamicTrack], false);
    assert.equal('wav_16' in dynamicTrack.sizes, false, 'empty buffer size is not cached');
    dynamicTrack.buffer = buf;
    updateDownloads(dynGroup, [dynamicTrack], false);
    assert.equal(dynamicTrack.sizes.wav_16.bytes, 44 + 2000 * 2 * 2, 'populates size once buffer arrives');

    // Rapid track swap with identical byte size updates aria-label when group action changes,
    // and tolerates tracks missing a `sizes` object.
    const reuseGroup = downloadGroup(['wav_16'], 'Vocals', 'dl', () => {});
    updateDownloads(reuseGroup, [{ buffer: buf, sizes: {} }], false);
    assert.match(reuseGroup.children[0].getAttribute('aria-label'), /^Download Vocals as WAV/);
    reuseGroup.setAttribute('aria-label', 'Download Drums');
    updateDownloads(reuseGroup, [{ buffer: buf }], false);
    assert.match(reuseGroup.children[0].getAttribute('aria-label'), /^Download Drums as WAV/);

    // updateDownloads handles missing aria-label and preserves untouched buttons.
    const group = downloadGroup(['wav_16', 'mp3_320'], 'mix', 'dl', () => {});
    group.removeAttribute('aria-label');
    const track = { buffer: buf, sizes: {} };
    updateDownloads(group, [track], false);
    assert.equal(group.children[0].getAttribute('aria-label').startsWith('Download as WAV'), true);
    const firstBtn = group.children[0];
    const writesBefore = firstBtn.getAttribute('aria-label');
    updateDownloads(group, [track], true);
    assert.equal(group.children[0], firstBtn, 'button identity preserved');
    assert.equal(group.children[0].disabled, true);
    assert.equal(group.children[0].getAttribute('aria-label'), writesBefore);

    // updateDownloads remembers focused button when saving transitions false -> true and restores it on true -> false.
    {
      const focusGroup = downloadGroup(['wav_16', 'flac_16'], 'Master', 'dl', () => {});
      const targetBtn = focusGroup.children[1];
      const focusCalls = [];
      targetBtn.isConnected = true;
      targetBtn.focus = (opts) => { focusCalls.push(opts); globalThis.document.activeElement = targetBtn; };
      focusGroup.contains = (el) => focusGroup.children.includes(el);
      updateDownloads(focusGroup, [track], false);
      // Case 1: focus dropped to document.body while saving -> restored with { preventScroll: true }.
      globalThis.document.activeElement = targetBtn;
      updateDownloads(focusGroup, [track], true);
      assert.equal(targetBtn.disabled, true);
      globalThis.document.activeElement = globalThis.document.body; // simulate browser blur on disable
      updateDownloads(focusGroup, [track], true); // repeated saving=true keeps remembered button
      updateDownloads(focusGroup, [track], false);
      assert.equal(targetBtn.disabled, false);
      assert.deepEqual(focusCalls, [{ preventScroll: true }], 'restores focus with preventScroll on true -> false');
      assert.equal(globalThis.document.activeElement, targetBtn);
      // Case 2: user moved focus elsewhere while saving -> do not steal focus.
      const otherEl = makeFakeElement('button');
      globalThis.document.activeElement = targetBtn;
      updateDownloads(focusGroup, [track], true);
      globalThis.document.activeElement = otherEl;
      updateDownloads(focusGroup, [track], false);
      assert.equal(focusCalls.length, 1, 'does not steal focus moved away from body');
      // Case 3: remembered button disconnected before saving finishes -> do not refocus.
      globalThis.document.activeElement = targetBtn;
      updateDownloads(focusGroup, [track], true);
      globalThis.document.activeElement = globalThis.document.body;
      targetBtn.isConnected = false;
      updateDownloads(focusGroup, [track], false);
      assert.equal(focusCalls.length, 1, 'does not refocus disconnected button');
      // Case 4: missing document/activeElement/contains/focus in Node SSR does not throw.
      const ssrGroup = downloadGroup(['wav_16'], 'SSR', 'dl', () => {});
      updateDownloads(ssrGroup, [track], false);
      const savedDocSsr = globalThis.document;
      try {
        globalThis.document = undefined;
        assert.doesNotThrow(() => {
          updateDownloads(ssrGroup, [track], true);
          updateDownloads(ssrGroup, [track], false);
        });
        globalThis.document = {};
        assert.doesNotThrow(() => {
          updateDownloads(ssrGroup, [track], true);
          updateDownloads(ssrGroup, [track], false);
        });
      } finally {
        globalThis.document = savedDocSsr;
      }
    }

    // triggerDownload sanitizes control chars, sets rel/analytics/a11y attrs,
    // schedules deferred revoke (stubbed to avoid lingering 60s timers), and revokes immediately on throw.
    const revoked = [];
    const timers = [];
    const savedCreate = URL.createObjectURL;
    const savedRevoke = URL.revokeObjectURL;
    const savedCreateEl = globalThis.document.createElement;
    const savedSetTimeout = globalThis.setTimeout;
    const savedClearTimeout = globalThis.clearTimeout;
    try {
      let lastLink;
      URL.createObjectURL = () => 'blob:mock-1';
      URL.revokeObjectURL = (u) => revoked.push(u);
      globalThis.setTimeout = (fn, ms) => {
        timers.push({ fn, ms });
        return timers.length;
      };
      globalThis.clearTimeout = () => {};
      globalThis.document.createElement = (tag) => {
        const el = makeFakeElement(tag);
        if (tag === 'a') lastLink = el;
        return el;
      };
      triggerDownload(new Uint8Array([1, 2, 3]), '  český\r\n\0soubor.wav  ', 'audio/wav');
      assert.equal(lastLink.download, 'českýsoubor.wav');
      assert.equal(lastLink.rel, 'noopener');
      assert.equal(lastLink.tabIndex, -1);
      assert.equal(lastLink.getAttribute('aria-hidden'), 'true');
      assert.equal(lastLink.getAttribute('data-analytics-ignore'), '');
      assert.equal(lastLink.removed, true);
      assert.equal(revoked.length, 0, 'successful download defers revoke');
      assert.equal(timers.length, 1);
      assert.equal(timers[0].ms, 60_000, 'minimum 60s revoke delay scheduled');
      timers[0].fn();
      assert.deepEqual(revoked, ['blob:mock-1'], 'deferred revoke callback releases URL');
      revoked.length = 0;

      // OS-forbidden chars are neutralized in triggerDownload too.
      triggerDownload(new Uint8Array([1]), 'dir/song:1*.wav', 'audio/wav');
      assert.equal(lastLink.download, 'dir-song-1-.wav');
      timers.pop().fn();
      revoked.length = 0;

      globalThis.document.createElement = (tag) => {
        const el = makeFakeElement(tag);
        if (tag === 'a') {
          el.click = () => { throw new Error('blocked'); };
          lastLink = el;
        }
        return el;
      };
      assert.throws(() => triggerDownload(new Uint8Array([1]), '\r\n', 'audio/wav'), /blocked/);
      assert.equal(lastLink.download, 'download');
      assert.equal(lastLink.removed, true);
      assert.deepEqual(revoked, ['blob:mock-1'], 'failed click revokes URL immediately');
    } finally {
      URL.createObjectURL = savedCreate;
      URL.revokeObjectURL = savedRevoke;
      globalThis.document.createElement = savedCreateEl;
      globalThis.setTimeout = savedSetTimeout;
      globalThis.clearTimeout = savedClearTimeout;
    }
  } finally {
    globalThis.document = savedDoc;
  }
}

// 4. audio-tools.js: durationScale, showModel DOM dedupe, WebAudio unlock/recovery, countToolControls.
{
  const savedDoc = globalThis.document;
  const savedAdd = globalThis.addEventListener;
  const savedRemove = globalThis.removeEventListener;
  const savedWin = globalThis.window;
  const winListeners = new Map();
  globalThis.addEventListener = (type, fn) => {
    if (!winListeners.has(type)) winListeners.set(type, []);
    winListeners.get(type).push(fn);
  };
  globalThis.removeEventListener = (type, fn) => {
    const list = winListeners.get(type);
    if (!list) return;
    const idx = list.indexOf(fn);
    if (idx >= 0) list.splice(idx, 1);
  };
  const dispatchWin = (type) => {
    for (const fn of [...(winListeners.get(type) || [])]) fn({});
  };

  try {
    const scale = makeFakeElement('div');
    const fill = makeFakeElement('i');
    const bar = makeFakeElement('div');
    bar.append(fill);
    const ids = {
      'duration-scale': scale,
      model: makeFakeElement('div'),
      'model-title': makeFakeElement('span'),
      'model-note': makeFakeElement('span'),
      'model-percent': makeFakeElement('span'),
      'model-bar': bar,
      'model-load': makeFakeElement('button'),
      'model-action': makeFakeElement('span'),
      main: makeFakeElement('main'),
    };
    const doc = makeFakeDocument(ids);
    globalThis.document = doc;

    // Missing document root in triggerDownload fails before allocating a Blob URL.
    const savedDoc2 = globalThis.document;
    const savedCreate2 = URL.createObjectURL;
    let createdCount = 0;
    try {
      globalThis.document = null;
      URL.createObjectURL = () => { createdCount++; return 'blob:never'; };
      assert.throws(() => triggerDownload(new Uint8Array([1]), 'x.wav', 'audio/wav'), /document root/i);
      assert.equal(createdCount, 0, 'no Blob URL allocated without document root');
    } finally {
      globalThis.document = savedDoc2;
      URL.createObjectURL = savedCreate2;
    }

    // durationScale guards Infinity / 0 / NaN / excessive max (hiding the scale) and is idempotent.
    for (const badMax of [Infinity, 0, -2, NaN, 1e6]) {
      scale.hidden = false;
      durationScale(badMax, 's')(5);
      assert.equal(scale.hidden, true, `durationScale(${badMax}) hides scale`);
    }
    const updateScale = durationScale(4, 's');
    assert.equal(scale.children.length, 5);
    durationScale(4, 's'); // second call must replace, not append
    assert.equal(scale.children.length, 5);
    updateScale(2);
    assert.equal(scale.style.getPropertyValue('--extent'), '50%');
    updateScale(99);
    assert.equal(scale.style.getPropertyValue('--extent'), '100%');
    updateScale(-5);
    assert.equal(scale.style.getPropertyValue('--extent'), '0%');
    updateScale(NaN);
    assert.equal(scale.hidden, true);

    // showModel skips redundant DOM writes on identical calls.
    showModel('downloading', 'Downloading', '10 MB / 20 MB', 50.4);
    assert.equal(ids['model-percent'].textContent, '50%');
    assert.equal(fill.style.width, '50.4%');
    assert.equal(bar.getAttribute('aria-valuetext'), '50%');
    const noteWrites = ids['model-note'].writes.text;
    const pctWrites = ids['model-percent'].writes.text;
    const widthWrites = fill.writes.width;
    const attrWrites = bar.writes.attr;
    showModel('downloading', 'Downloading', '10 MB / 20 MB', 50.4);
    assert.equal(ids['model-note'].writes.text, noteWrites, 'no redundant note write');
    assert.equal(ids['model-percent'].writes.text, pctWrites, 'no redundant percent write');
    assert.equal(fill.writes.width, widthWrites, 'no redundant bar width write');
    assert.equal(bar.writes.attr, attrWrites, 'no redundant aria attr write');
    showModel('ready', 'Ready', undefined, 100);
    assert.equal(ids['model-note'].textContent, '');
    assert.equal(ids.model.getAttribute('aria-busy'), 'false');

    // Rapid showModel state transitions settle cleanly with exact attributes and aria-busy.
    for (const [st, title, note, pct, busy] of [
      ['waiting', 'Load', '10 MB', 0, 'false'],
      ['downloading', 'Downloading', '5 MB / 10 MB', 50, 'true'],
      ['preparing', 'Preparing', 'GPU', 100, 'true'],
      ['failed', 'Failed', 'Retry', 0, 'false'],
      ['downloading', 'Downloading', '8 MB / 10 MB', 80, 'true'],
      ['ready', 'Ready', '', 100, 'false'],
    ]) {
      showModel(st, title, note, pct);
      assert.equal(ids.model.dataset.state, st);
      assert.equal(ids.model.getAttribute('aria-busy'), busy);
      assert.equal(ids['model-title'].textContent, title);
    }

    // Missing #model must not throw.
    globalThis.document = makeFakeDocument({});
    assert.doesNotThrow(() => showModel('ready', 'Ready', '', 100));
    assert.doesNotThrow(() => countToolControls('stemmer')());
    globalThis.document = doc;

    // resumeAudioContext must NOT cache a hung non-gesture promise: a subsequent
    // user-gesture call must issue a fresh ctx.resume() and resolve true.
    let resumeCalls = 0;
    const ctx = {
      state: 'suspended',
      listeners: new Map(),
      addEventListener(type, fn) {
        if (!this.listeners.has(type)) this.listeners.set(type, []);
        this.listeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        const list = this.listeners.get(type);
        if (!list) return;
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
      },
      dispatch(type) {
        for (const fn of [...(this.listeners.get(type) || [])]) fn();
      },
      resume() {
        resumeCalls++;
        if (resumeCalls === 1) return new Promise(() => {}); // simulates hung non-gesture resume
        this.state = 'running';
        return Promise.resolve();
      },
    };
    const p1 = resumeAudioContext(ctx, { timeoutMs: 10 });
    const p2 = resumeAudioContext(ctx);
    assert.equal(resumeCalls, 2, 'second call issues a fresh ctx.resume()');
    assert.equal(await p2, true, 'user-gesture call recovers even while first promise hung');
    await p1;

    const hungCtx = { state: 'suspended', resume: () => new Promise(() => {}) };
    assert.equal(await resumeAudioContext(hungCtx, { timeoutMs: 15 }), false, 'hung resume times out');

    // unlockAudioContext kicks a silent 1-sample buffer when suspended and disconnects it on ended.
    let unlocked = 0;
    let disconnected = 0;
    let lastSilentSrc = null;
    const unlockCtx = {
      state: 'suspended',
      destination: {},
      createBuffer: (ch, len, sr) => ({ ch, len, sr }),
      createBufferSource: () => {
        lastSilentSrc = {
          connect() {},
          disconnect() { disconnected++; },
          start() { unlocked++; },
          onended: null,
        };
        return lastSilentSrc;
      },
      resume() {
        this.state = 'running';
        return Promise.resolve();
      },
    };
    assert.equal(await unlockAudioContext(unlockCtx), true);
    assert.equal(unlocked, 1);
    lastSilentSrc.onended?.();
    assert.equal(disconnected, 1, 'silent unlock source disconnects onended');

    // formatClock handles NaN, negatives, ±Infinity, hours, decimals, carry, and huge values.
    assert.equal(formatClock(NaN), '0:00');
    assert.equal(formatClock(-5), '0:00');
    assert.equal(formatClock(-0), '0:00');
    assert.equal(formatClock(Infinity), '0:00');
    assert.equal(formatClock(-Infinity), '0:00');
    assert.equal(formatClock(65.9), '1:05');
    assert.equal(formatClock(3661, { showHours: true }), '1:01:01');
    assert.equal(formatClock(3661, { showHours: false }), '61:01');
    assert.equal(formatClock(59.96, { decimals: 1 }), '1:00.0');
    assert.equal(formatClock(3599.96, { decimals: 1, showHours: true }), '1:00:00.0');
    assert.equal(formatClock(4.25, { decimals: 1 }), '0:04.3');
    assert.equal(formatClock(5, { decimals: -2 }), '0:05');
    assert.equal(formatClock(5, { decimals: 99 }), '0:05.000');
    assert.equal(formatClock(1e9, { showHours: true }), '277777:46:40');

    // bindShortcutsDialog supports fallback open/close, toggle, backdrop click, and focus restoration.
    const dlg = makeFakeElement('dialog');
    const trig = makeFakeElement('button');
    trig.isConnected = true;
    trig.focused = 0;
    trig.focus = () => { trig.focused++; };
    const closeBtn = makeFakeElement('button');
    const shortcuts = bindShortcutsDialog(dlg, { trigger: trig, closeButton: closeBtn });
    assert.equal(shortcuts.isOpen(), false);
    trig.click();
    assert.equal(shortcuts.isOpen(), true);
    closeBtn.click();
    assert.equal(shortcuts.isOpen(), false);
    assert.equal(trig.focused, 1, 'focus returns to trigger on close');
    shortcuts.open(trig);
    dlg.dispatch('click', { target: dlg }); // backdrop click (synthetic, no detail)
    assert.equal(shortcuts.isOpen(), false);
    assert.equal(trig.focused, 2, 'focus returns on backdrop close');
    // Pointer click inside dialog padding (event.target === dialog, detail > 0) must NOT close the dialog.
    dlg.getBoundingClientRect = () => ({ left: 100, right: 500, top: 80, bottom: 400, width: 400, height: 320 });
    shortcuts.open(trig);
    dlg.dispatch('click', { target: dlg, detail: 1, clientX: 108, clientY: 160 }); // 8px inside left edge (padding)
    assert.equal(shortcuts.isOpen(), true, 'click inside dialog padding stays open');
    dlg.dispatch('click', { target: dlg, detail: 1, clientX: 100, clientY: 80 }); // on corner edge
    assert.equal(shortcuts.isOpen(), true, 'click on dialog border edge stays open');
    dlg.dispatch('click', { target: dlg, detail: 1, clientX: 92, clientY: 160 }); // outside left edge (backdrop)
    assert.equal(shortcuts.isOpen(), false, 'pointer click outside dialog rect closes it');
    shortcuts.open(trig);
    dlg.dispatch('click', { target: dlg, detail: 0, clientX: 108, clientY: 160 }); // keyboard click (detail === 0)
    assert.equal(shortcuts.isOpen(), false, 'keyboard click closes even with inner coords');
    delete dlg.getBoundingClientRect;
    shortcuts.open(trig);
    shortcuts.open(trig); // toggle closes
    assert.equal(shortcuts.isOpen(), false);
    // Rapid open/close/re-open/dispose stress on bindShortcutsDialog leaves clean state.
    const rapidDlg = makeFakeElement('dialog');
    const rapidTrig = makeFakeElement('button');
    rapidTrig.isConnected = true;
    rapidTrig.focused = 0;
    rapidTrig.focus = () => { rapidTrig.focused++; };
    const rapid = bindShortcutsDialog(rapidDlg, { trigger: rapidTrig });
    for (let i = 0; i < 10; i++) {
      rapid.open(rapidTrig);
      rapid.close();
    }
    assert.equal(rapid.isOpen(), false);
    assert.equal(rapidTrig.focused, 10);
    rapid.dispose();
    rapid.dispose();
    assert.equal(rapidTrig.listenerCount('click'), 0);

    // If opener became hidden/disabled while dialog was open, fall back to trigger.
    const hiddenOpener = makeFakeElement('button');
    hiddenOpener.isConnected = true;
    hiddenOpener.focused = 0;
    hiddenOpener.focus = () => { hiddenOpener.focused++; };
    const trigBefore = trig.focused;
    shortcuts.open(hiddenOpener);
    hiddenOpener.hidden = true;
    shortcuts.close();
    assert.equal(hiddenOpener.focused, 0, 'does not focus hidden opener');
    assert.equal(trig.focused, trigBefore + 1, 'falls back to visible connected trigger');
    shortcuts.dispose();
    assert.equal(trig.listenerCount('click'), 0);
    assert.equal(closeBtn.listenerCount('click'), 0);
    assert.equal(dlg.listenerCount('click'), 0);
    assert.equal(dlg.listenerCount('close'), 0);
    shortcuts.open(trig);
    assert.equal(shortcuts.isOpen(), false, 'open after dispose is a no-op');
    // Throwing showModal clears returnFocus cleanly without leaking or crashing.
    const throwDlg = makeFakeElement('dialog');
    throwDlg.showModal = () => { throw new Error('InvalidStateError'); };
    const throwShortcuts = bindShortcutsDialog(throwDlg, { trigger: trig });
    assert.doesNotThrow(() => throwShortcuts.open(trig));
    assert.equal(throwShortcuts.isOpen(), false);
    throwShortcuts.dispose();

    // bindAudioRecovery handles statechange, visibilitychange, and pageshow (bfcache).
    let recovered = 0;
    let interrupted = 0;
    const recCtx = {
      state: 'interrupted',
      listeners: new Map(),
      addEventListener: ctx.addEventListener,
      removeEventListener: ctx.removeEventListener,
      dispatch: ctx.dispatch,
      resume() {
        recovered++;
        this.state = 'running';
        return Promise.resolve();
      },
    };
    const disposeRec = bindAudioRecovery(recCtx, { onInterrupted: () => interrupted++ });
    recCtx.dispatch('statechange');
    assert.equal(interrupted, 1);
    doc.visibilityState = 'visible';
    dispatchWin('pageshow');
    await Promise.resolve();
    assert.equal(recovered, 1, 'pageshow triggers recovery');
    disposeRec();
    assert.equal(recCtx.listeners.get('statechange').length, 0);
    assert.equal(doc.listenerCount('visibilitychange'), 0);
    assert.equal((winListeners.get('pageshow') || []).length, 0);

    // Re-entrancy: disposing inside onStateChange must suppress subsequent onInterrupted callback.
    let reentrantInterrupted = 0;
    let disposeReentrant;
    const reentrantCtx = {
      state: 'running',
      listeners: new Map(),
      addEventListener: ctx.addEventListener,
      removeEventListener: ctx.removeEventListener,
      dispatch: ctx.dispatch,
      resume: () => Promise.resolve(),
    };
    disposeReentrant = bindAudioRecovery(reentrantCtx, {
      onStateChange: (st) => { if (st === 'interrupted') disposeReentrant(); },
      onInterrupted: () => { reentrantInterrupted++; },
    });
    reentrantCtx.state = 'interrupted';
    reentrantCtx.dispatch('statechange');
    assert.equal(reentrantInterrupted, 0, 'onInterrupted suppressed if onStateChange disposed recovery');

    // Already-closed context attaches zero listeners; closing later auto-disposes.
    const closedCtx = { state: 'closed', addEventListener() { throw new Error('must not attach'); } };
    assert.doesNotThrow(() => bindAudioRecovery(closedCtx)());
    const autoCtx = {
      state: 'running',
      listeners: new Map(),
      addEventListener: ctx.addEventListener,
      removeEventListener: ctx.removeEventListener,
      dispatch: ctx.dispatch,
      resume: () => Promise.resolve(),
    };
    bindAudioRecovery(autoCtx);
    assert.equal(doc.listenerCount('visibilitychange'), 1);
    autoCtx.state = 'closed';
    autoCtx.dispatch('statechange');
    assert.equal(doc.listenerCount('visibilitychange'), 0, 'closed state auto-disposes listeners');
    assert.equal((winListeners.get('pageshow') || []).length, 0, 'closed state removes pageshow listener');

    // disposeAudioNode safely stops, clears handlers/buffer, and disconnects without throwing.
    let nodeStopped = 0;
    let nodeDisconnected = 0;
    const fakeNode = {
      onended: () => {},
      buffer: { dummy: true },
      stop() { nodeStopped++; throw new Error('already stopped'); },
      disconnect() { nodeDisconnected++; },
    };
    assert.doesNotThrow(() => disposeAudioNode(fakeNode, { stop: true }));
    assert.equal(nodeStopped, 1);
    assert.equal(nodeDisconnected, 1);
    assert.equal(fakeNode.onended, null);
    assert.equal(fakeNode.buffer, null);
    assert.doesNotThrow(() => disposeAudioNode(null, { stop: true }));

    // countToolControls ignores aria-disabled and non-Element targets, and disposes cleanly.
    const events = [];
    globalThis.window = { protocodusAnalytics: { track: (e, p) => events.push([e, p]) } };
    const disposeControls = countToolControls('samplay');
    const slider = { id: 'wave-0', disabled: false, getAttribute: () => 'true' };
    ids.main.dispatch('click', { target: { closest: () => slider } });
    assert.equal(events.length, 0, 'aria-disabled control ignored');
    const textNode = { parentElement: { closest: () => ({ id: 'play-all', disabled: false, getAttribute: () => null }) } };
    ids.main.dispatch('click', { target: textNode });
    assert.equal(events.length, 1);
    assert.equal(events[0][1].cta_id, 'samplay_play_all');
    disposeControls();
    assert.equal(ids.main.listenerCount('click'), 0);
    assert.equal(ids.main.listenerCount('change'), 0);
  } finally {
    globalThis.document = savedDoc;
    globalThis.addEventListener = savedAdd;
    globalThis.removeEventListener = savedRemove;
    globalThis.window = savedWin;
  }
}

// 5. crash.js: iPadOS 13+, IN_APP detection, multi-tab crash mark safety, partial locks API.
{
  assert.deepEqual(
    detectEnvironment({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' }),
    { ios: true, inApp: false, browser: 'Safari' },
  );
  assert.deepEqual(
    detectEnvironment({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 5 }),
    { ios: true, inApp: false, browser: 'Safari' },
    'iPadOS 13+ detected as IOS',
  );
  assert.deepEqual(
    detectEnvironment({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 0 }),
    { ios: false, inApp: false, browser: 'Chrome' },
    'desktop macOS is not IOS',
  );
  assert.equal(detectEnvironment({ userAgent: 'FB_IAB/FB4A;FBAV/500.0' }).inApp, true);
  assert.equal(detectEnvironment({ userAgent: 'Mozilla/5.0 Instagram 300.0' }).inApp, true);
  assert.equal(detectEnvironment({ userAgent: 'Mozilla/5.0 BytedanceWebview' }).inApp, true);
  assert.deepEqual(detectEnvironment(null), { ios: false, inApp: false, browser: 'Chrome' });

  const savedDoc = globalThis.document;
  const savedLS = globalThis.localStorage;
  const savedAdd = globalThis.addEventListener;
  const savedRemove = globalThis.removeEventListener;
  const savedNav = globalThis.navigator;
  const storage = new Map();
  const winListeners = new Map();
  globalThis.localStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
  };
  globalThis.addEventListener = (t, fn) => {
    if (!winListeners.has(t)) winListeners.set(t, []);
    winListeners.get(t).push(fn);
  };
  globalThis.removeEventListener = (t, fn) => {
    const l = winListeners.get(t);
    if (!l) return;
    const i = l.indexOf(fn);
    if (i >= 0) l.splice(i, 1);
  };
  const doc = makeFakeDocument();
  globalThis.document = doc;
  let lockRequests = 0;
  let lockResolved = 0;
  let triggerLockCallback = null;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      locks: {
        query: () => Promise.resolve({}), // missing `held` must not throw
        request: (_name, _opts, cb) => {
          lockRequests++;
          if (triggerLockCallback === 'defer') {
            return new Promise(r => { triggerLockCallback = () => Promise.resolve(cb()).then(() => { lockResolved++; r(); }); });
          }
          return Promise.resolve(cb()).then(() => { lockResolved++; });
        },
      },
    },
  });

  try {
    const tabA = crashWatch('testtool');
    const tabB = crashWatch('testtool');
    tabA.working('encoding');
    assert.equal(storage.get('testtool-working'), 'encoding');
    // Disposing an active tab clears its crash mark so normal teardown never looks like a crash.
    tabA.dispose();
    assert.equal(storage.has('testtool-working'), false, 'dispose clears active crash mark');
    // Idle tab B hiding/pagehide must NOT wipe another tab's active crash mark.
    storage.set('testtool-working', 'encoding');
    doc.hidden = true;
    doc.dispatch('visibilitychange');
    for (const fn of [...(winListeners.get('pagehide') || [])]) fn();
    assert.equal(storage.get('testtool-working'), 'encoding', 'idle tabB does not erase active mark');

    assert.equal(await tabB.lastCrash(), 'encoding');
    assert.equal(storage.has('testtool-working'), false, 'crash mark cleared after reporting');
    await tabB.lastCrash();
    assert.equal(lockRequests, 1, 'lock requested only once per tab');
    assert.equal(tabB.isLight(), false);
    tabB.keepLight();
    assert.equal(tabB.isLight(), true);
    tabB.dispose();
    await new Promise(r => setImmediate(r));
    assert.equal(lockResolved, 1, 'dispose resolves held Web Lock');
    assert.equal(doc.listenerCount('visibilitychange'), 0);

    // Also verify disposing BEFORE the Web Lock callback fires resolves immediately.
    triggerLockCallback = 'defer';
    const tabC = crashWatch('testtool');
    await tabC.lastCrash();
    const fireDeferred = triggerLockCallback;
    tabC.dispose();
    fireDeferred();
    await new Promise(r => setImmediate(r));
    assert.equal(lockResolved, 2, 'dispose before lock callback resolves immediately');

    // Disposing while locks.query() is pending must NOT clear or report the crash mark.
    let resolveQuery;
    globalThis.navigator.locks.query = () => new Promise(r => { resolveQuery = r; });
    storage.set('testtool-working', 'split');
    const tabD = crashWatch('testtool');
    const pendingCrash = tabD.lastCrash();
    tabD.dispose();
    resolveQuery({ held: [] });
    assert.equal(await pendingCrash, null, 'disposed watch returns null from pending lastCrash');
    assert.equal(storage.get('testtool-working'), 'split', 'disposed watch leaves crash mark intact');

    // Race: if working() starts while lastCrash()'s locks.query() is pending, do NOT clear the new mark.
    let resolveRaceQuery;
    globalThis.navigator.locks.query = () => new Promise(r => { resolveRaceQuery = r; });
    storage.set('race-working', 'old-crash');
    const tabRace = crashWatch('race');
    const racePending = tabRace.lastCrash();
    doc.hidden = false;
    tabRace.working('new-stage');
    resolveRaceQuery({ held: [] });
    assert.equal(await racePending, null, 'lastCrash returns null once tab started working');
    assert.equal(storage.get('race-working'), 'new-stage', 'new active mark is preserved');
    // Persisted pagehide clears mark, pageshow restores it.
    for (const fn of [...(winListeners.get('pagehide') || [])]) fn();
    assert.equal(storage.has('race-working'), false, 'pagehide clears active mark');
    for (const fn of [...(winListeners.get('pageshow') || [])]) fn();
    assert.equal(storage.get('race-working'), 'new-stage', 'pageshow restores active mark');
    tabRace.dispose();

    // Race: if another tab overwrote the mark while locks.query() was pending, do NOT clobber it.
    let resolveOverwrite;
    globalThis.navigator.locks.query = () => new Promise(r => { resolveOverwrite = r; });
    storage.set('ow-working', 'old-crash');
    const tabOw = crashWatch('ow');
    const owPending = tabOw.lastCrash();
    storage.set('ow-working', 'other-tab-stage');
    resolveOverwrite({ held: [] });
    assert.equal(await owPending, 'old-crash');
    assert.equal(storage.get('ow-working'), 'other-tab-stage', 'does not clobber newer mark written by another tab');
    tabOw.dispose();

    // Synchronous throws from locks.query() / locks.request() must never reject lastCrash().
    globalThis.navigator.locks.query = () => { throw new Error('SecurityError'); };
    globalThis.navigator.locks.request = () => { throw new Error('SecurityError'); };
    const tabE = crashWatch('testtool');
    assert.equal(await tabE.lastCrash(), 'split');
    tabE.dispose();
    // Double-dispose is safe and leaves zero listeners.
    tabE.dispose();
    assert.equal(doc.listenerCount('visibilitychange'), 0);
    assert.equal((winListeners.get('pagehide') || []).length, 0);
    assert.equal((winListeners.get('pageshow') || []).length, 0);

    // QuotaExceededError / SecurityError in localStorage never crashes crashWatch.
    const savedQuotaLS = globalThis.localStorage;
    globalThis.localStorage = {
      getItem: () => { throw new Error('SecurityError'); },
      setItem: () => { throw new Error('QuotaExceededError'); },
      removeItem: () => { throw new Error('SecurityError'); },
    };
    try {
      const tabQ = crashWatch('quota');
      assert.doesNotThrow(() => tabQ.working('split'));
      assert.doesNotThrow(() => tabQ.keepLight());
      assert.equal(tabQ.isLight(), false);
      assert.equal(await tabQ.lastCrash(), null);
      assert.doesNotThrow(() => tabQ.dispose());
    } finally {
      globalThis.localStorage = savedQuotaLS;
    }
  } finally {
    globalThis.document = savedDoc;
    globalThis.localStorage = savedLS;
    globalThis.addEventListener = savedAdd;
    globalThis.removeEventListener = savedRemove;
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: savedNav });
  }
}

// 6. CSS static invariants for GPU-composited progress animation, focus-visible, and balanced braces.
{
  const css = await readFile(new URL('../assets/css/audio-tools.css', import.meta.url), 'utf8');
  let depth = 0;
  for (const ch of css) {
    if (ch === '{') depth++;
    else if (ch === '}') depth--;
    assert.ok(depth >= 0, 'balanced CSS braces');
  }
  assert.equal(depth, 0, 'balanced CSS braces at EOF');
  assert.match(css, /@keyframes audio-shimmer\s*\{\s*to\s*\{\s*transform:\s*translateX\(100%\)/, 'composited transform shimmer');
  assert.match(css, /@keyframes audio-flow\s*\{\s*to\s*\{\s*background-position-x:\s*-200%/, 'audio-flow preserved for Samplay pending paper');
  assert.match(css, /\.model\[data-state='preparing'\]\s*\.progress-track\s+i::after[\s\S]*?animation:\s*audio-shimmer/, 'preparing bar uses composited shimmer');
  assert.match(css, /:is\(button,\s*input,\s*select,\s*textarea,\s*summary,\s*a,\s*\.file-download\):focus-visible/, 'form controls, summaries, and links have focus-visible ring');
  assert.match(css, /\.tool-panel\s*>\s*\.notice\s*\{[^}]*overflow-wrap:\s*anywhere;/, 'notice wraps long filenames/URLs on 375px mobile');
  assert.match(css, /\.tool-panel\s*>\s*\.notice\s*>\s*button\s*\{[^}]*min-height:\s*2\.75rem;/, 'notice dismiss button meets 44px touch target');
  assert.match(css, /@media \(forced-colors: active\)[\s\S]*?\.save-zip :is\(select, button\)/, 'forced-colors covers save-zip borders');
  assert.match(css, /\.tool-studio summary/, 'disclosure summaries opt into touch-action manipulation');
  assert.match(css, /contain:\s*layout style;/, 'row layout/style containment enabled');
  assert.match(css, /\.tool-studio\s+\[role='slider'\]\s*\{[^}]*touch-action:\s*pan-y pinch-zoom;/, 'sliders allow vertical scroll and pinch-zoom');
  assert.doesNotMatch(css, /\.similar\b/, 'stale .similar selector replaced with .variations');
  assert.match(css, /@media \(prefers-contrast: more\)[\s\S]*?\.variations button/, 'prefers-contrast covers .variations button');
  assert.match(css, /@media \(forced-colors: active\)[\s\S]*?\[aria-pressed='true'\]:focus-visible[\s\S]*?outline-color:\s*CanvasText/, 'forced-colors pressed buttons keep visible focus ring');
  assert.match(css, /@media print[\s\S]*?\.variations/, 'print hides .variations');
  assert.match(css, /@media print[\s\S]*?\.shortcuts-dialog/, 'print hides .shortcuts-dialog');
  assert.match(css, /@media print\s*\{[\s\S]*?^\s*\.shortcuts-dialog,/m, '.shortcuts-dialog hidden at top level in print (outside .tool-studio)');
  assert.match(css, /@media \(forced-colors: active\)[\s\S]*?\.shortcuts-dialog :is\(button, \.btn-text\):focus-visible/, 'forced-colors covers shortcuts-dialog close focus ring');
  assert.match(css, /@media print[\s\S]*?\.save-zip/, 'print hides .save-zip');
  assert.match(css, /\.shortcuts-dialog\s*\{/, 'shared shortcuts-dialog rule present');
  assert.match(css, /\.save-zip\s*\{/, 'shared save-zip rule present');
}

// 7. Wave 7 deterministic seeded mutation fuzzing (crc32, createZipBlob, audioSize, sanitizeFilename, formatClock, crashWatch).
{
  let fseed = 0xcafebabe;
  const fnext = () => (fseed = (Math.imul(fseed, 1664525) + 1013904223) >>> 0);
  const frand = (n) => fnext() % n;
  const fuzzSlab = new Uint8Array(2048);
  for (let i = 0; i < fuzzSlab.length; i++) fuzzSlab[i] = fnext() & 255;

  // 250 random misaligned crc32 slices match reference exactly.
  for (let t = 0; t < 250; t++) {
    const off = frand(fuzzSlab.length);
    const len = frand(fuzzSlab.length - off + 1);
    const sub = fuzzSlab.subarray(off, off + len);
    assert.equal(crc32(sub), refCrc32(sub), `fuzz crc32 off=${off} len=${len}`);
  }

  // 80 random ZIP archives with ASCII, Czech, emoji, lone surrogates, and wild Dates.
  for (let t = 0; t < 80; t++) {
    const n = frand(7);
    const entries = [];
    for (let i = 0; i < n; i++) {
      const len = 1 + frand(36);
      let name = '';
      for (let j = 0; j < len; j++) {
        const pick = frand(5);
        name += pick === 0 ? String.fromCharCode(1 + frand(126))
          : pick === 1 ? 'řžšč♪'[frand(5)]
          : pick === 2 ? '🎵'
          : pick === 3 ? '\uD800'
          : String.fromCharCode(0x80 + frand(0x7f));
      }
      const dLen = frand(80);
      const start = frand(fuzzSlab.length - dLen + 1);
      entries.push({ name, data: fuzzSlab.subarray(start, start + dLen) });
    }
    const stamp = new Date((frand(2) ? 1 : -1) * frand(4e12));
    const arr = new Uint8Array(await createZipBlob(entries, stamp).arrayBuffer());
    const dv = new DataView(arr.buffer, arr.byteOffset, arr.byteLength);
    const eocd = arr.length - 22;
    assert.equal(dv.getUint32(eocd, true), 0x06054b50);
    assert.equal(dv.getUint16(eocd + 10, true), n);
  }
  assert.throws(() => createZipBlob([{ name: Object.create(null), data: new Uint8Array(1) }]), TypeError);

  // Huge channel count (1e9) must NOT OOM Array.from() in flacSize; extreme lengths stay finite.
  assert.deepEqual(audioSize('flac_16', { length: 100, numberOfChannels: 1e9, sampleRate: 48000 }), { bytes: 0, estimated: true });
  assert.deepEqual(audioSize('wav_16', { length: 100, numberOfChannels: 1e9, sampleRate: 48000 }), { bytes: 0, estimated: true });
  assert.deepEqual(audioSize('wav_16', { length: 1e308, numberOfChannels: 2, sampleRate: 48000 }), { bytes: 0, estimated: true });
  assert.deepEqual(audioSize('mp3_320', { length: 1e308, numberOfChannels: 1, sampleRate: 1 }), { bytes: 0, estimated: true });

  // sanitizeFilename strips bidi overrides, handles Object.create(null), and resists ReDoS on 50k inputs.
  assert.equal(sanitizeFilename('\u202Egpj.wav'), 'gpj.wav');
  assert.equal(sanitizeFilename(Object.create(null), 'fallback.wav'), 'fallback.wav');
  const redosStart = performance.now();
  for (const s of [' '.repeat(50000) + 'a', '.'.repeat(50000), `${'a'.repeat(50000)}.wav`, `${'\0'.repeat(10000)}CON`]) {
    const out = sanitizeFilename(s);
    assert.ok(out.length > 0 && new TextEncoder().encode(out).byteLength <= 255);
  }
  assert.ok(performance.now() - redosStart < 250, 'sanitizeFilename stays linear on adversarial inputs');

  // formatClock avoids scientific notation overflow on huge finite values.
  assert.equal(formatClock(1e308), '0:00');
  assert.equal(formatClock(1e308, { decimals: 3 }), '0:00');
  assert.equal(formatClock(-1e-9), '0:00');

  // detectEnvironment & crashWatch survive throwing getters on navigator.
  assert.deepEqual(detectEnvironment({ get userAgent() { throw new Error('boom'); } }), { ios: false, inApp: false, browser: 'Chrome' });
  assert.deepEqual(detectEnvironment({ userAgent: 'Macintosh', get maxTouchPoints() { throw new Error('boom'); } }), { ios: false, inApp: false, browser: 'Chrome' });
  const savedNavFuzz = globalThis.navigator;
  try {
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      get() { throw new Error('SecurityError'); },
    });
    const w = crashWatch('fuzznav');
    assert.equal(await w.lastCrash(), null);
    w.dispose();
  } finally {
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: savedNavFuzz });
  }
}

// 7b. Shared keyboard guards, bindWaveformScrub, createScrubResumeTracker, createJobQueue/Runner, createDisposables.
{
  // Keyboard guards.
  assert.equal(isComposingKey(null), true);
  assert.equal(isComposingKey({ isComposing: true }), true);
  assert.equal(isComposingKey({ keyCode: 229 }), true);
  assert.equal(isComposingKey({ isComposing: false, keyCode: 65 }), false);

  assert.equal(hasShortcutModifier(null), false);
  assert.equal(hasShortcutModifier({ ctrlKey: true }), true);
  assert.equal(hasShortcutModifier({ metaKey: true }), true);
  assert.equal(hasShortcutModifier({ altKey: true }), true);
  assert.equal(hasShortcutModifier({ altKey: true }, { allowAlt: true }), false);
  assert.equal(hasShortcutModifier({ ctrlKey: true, altKey: true }, { allowAlt: true }), true);

  const mkTarget = (matches) => ({ closest: (sel) => (sel.split(',').some((s) => matches.includes(s.trim())) ? {} : null) });
  assert.equal(isEditableTarget(mkTarget(['input'])), true);
  assert.equal(isEditableTarget(mkTarget(['a'])), false);
  assert.equal(isEditableTarget(mkTarget(['a']), { includeInteractive: true }), true);
  assert.equal(isEditableTarget(mkTarget(['summary']), { includeInteractive: true }), true);
  assert.equal(isEditableTarget({ parentElement: mkTarget(['textarea']) }), true);
  assert.equal(isEditableTarget(mkTarget(['[contenteditable]:not([contenteditable="false"])'])), true);
  assert.equal(isEditableTarget(mkTarget(['[contenteditable="false"]'])), false);

  // bindWaveformScrub — helper mock paper.
  const makeMockPaper = (width = 100) => {
    const handlers = new Map();
    const captured = new Set();
    const classes = new Set();
    return {
      handlers,
      captured,
      classes,
      getBoundingClientRect: () => ({ left: 0, width }),
      addEventListener: (type, fn) => {
        if (!handlers.has(type)) handlers.set(type, []);
        handlers.get(type).push(fn);
      },
      removeEventListener: (type, fn) => {
        const list = handlers.get(type);
        if (!list) return;
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
      },
      emit: (type, ev) => {
        for (const fn of [...(handlers.get(type) || [])]) fn(ev);
      },
      setPointerCapture: (id) => captured.add(id),
      releasePointerCapture: (id) => captured.delete(id),
      hasPointerCapture: (id) => captured.has(id),
      classList: {
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
      },
    };
  };

  // Immediate mouse mode (Podcare): sawButtons orphan release, synthetic buttons:0 drag, touch scroll/drag/tap, dispose.
  const savedRaf = globalThis.requestAnimationFrame;
  const savedCancelRaf = globalThis.cancelAnimationFrame;
  const rafQueue = [];
  let nextRafId = 1;
  globalThis.requestAnimationFrame = (cb) => {
    const id = nextRafId++;
    rafQueue.push({ id, cb });
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => {
    const idx = rafQueue.findIndex((item) => item.id === id);
    if (idx >= 0) rafQueue.splice(idx, 1);
  };
  const flushRafQueue = () => {
    const batch = rafQueue.splice(0, rafQueue.length);
    for (const item of batch) item.cb();
  };
  try {
    const pPaper = makeMockPaper(100);
    const pStarts = [];
    const pMoves = [];
    const pCtrl = bindWaveformScrub(pPaper, {
      slopPx: 8,
      immediateMouse: true,
      captureMouseOnDown: true,
      onStart: (x) => pStarts.push(x),
      onMove: (x) => pMoves.push(x),
    });
    // Real mouse drag -> orphan buttons:0 releases capture without moving.
    pPaper.emit('pointerdown', { button: 0, pointerId: 1, pointerType: 'mouse', clientX: 20, buttons: 1 });
    assert.deepEqual(pStarts, [0.2]);
    assert.equal(pPaper.captured.has(1), true);
    pPaper.emit('pointermove', { pointerId: 1, pointerType: 'mouse', clientX: 50, buttons: 0 });
    flushRafQueue();
    assert.equal(pPaper.captured.has(1), false);
    assert.deepEqual(pMoves, []);

    // Synthetic mouse drag (buttons:0 from down) still scrubs.
    pPaper.emit('pointerdown', { button: 0, pointerId: 2, pointerType: 'mouse', clientX: 10, buttons: 0 });
    pPaper.emit('pointermove', { pointerId: 2, pointerType: 'mouse', clientX: 60, buttons: 0 });
    pPaper.emit('pointermove', { pointerId: 2, pointerType: 'mouse', clientX: 70, buttons: 0 });
    assert.equal(rafQueue.length, 1, 'moves coalesce into one rAF');
    flushRafQueue();
    assert.deepEqual(pMoves, [0.7], 'coalesced rAF uses latest coordinate');
    pPaper.emit('pointerup', { pointerId: 2, pointerType: 'mouse', clientX: 70 });

    // Touch vertical scroll passes through (no start).
    pStarts.length = 0;
    pPaper.emit('pointerdown', { button: 0, pointerId: 3, pointerType: 'touch', clientX: 30, clientY: 10 });
    pPaper.emit('pointermove', { pointerId: 3, pointerType: 'touch', clientX: 31, clientY: 25 });
    pPaper.emit('pointerup', { button: 0, pointerId: 3, pointerType: 'touch', clientX: 31, clientY: 25 });
    assert.deepEqual(pStarts, []);

    // Touch tap fires onStart on pointerup.
    pPaper.emit('pointerdown', { button: 0, pointerId: 4, pointerType: 'touch', clientX: 40, clientY: 10 });
    pPaper.emit('pointerup', { button: 0, pointerId: 4, pointerType: 'touch', clientX: 40, clientY: 10 });
    assert.deepEqual(pStarts, [0.4]);

    // Synthetic PointerEvent (isPrimary: false, isTrusted: false) works; real secondary touch is ignored.
    pStarts.length = 0;
    pMoves.length = 0;
    pPaper.emit('pointerdown', { button: 0, pointerId: 5, pointerType: 'touch', isPrimary: false, isTrusted: true, clientX: 40, clientY: 10 });
    pPaper.emit('pointerup', { button: 0, pointerId: 5, pointerType: 'touch', isPrimary: false, isTrusted: true, clientX: 40, clientY: 10 });
    assert.deepEqual(pStarts, [], 'trusted secondary pointer is ignored');
    pPaper.emit('pointerdown', { button: 0, pointerId: 6, pointerType: 'mouse', isPrimary: false, isTrusted: false, clientX: 20, buttons: 0 });
    pPaper.emit('pointermove', { pointerId: 6, pointerType: 'mouse', isPrimary: false, isTrusted: false, clientX: 60, buttons: 0 });
    flushRafQueue();
    pPaper.emit('pointerup', { pointerId: 6, pointerType: 'mouse', isPrimary: false, isTrusted: false, clientX: 60 });
    assert.deepEqual(pStarts, [0.2], 'synthetic PointerEvent with isPrimary:false starts');
    assert.deepEqual(pMoves, [0.6], 'synthetic PointerEvent with isPrimary:false scrubs');
    // Stray move with no active session does not schedule rAF.
    pPaper.emit('pointermove', { pointerId: 99, pointerType: 'mouse', clientX: 80, buttons: 0 });
    assert.equal(rafQueue.length, 0, 'stray mouse move without session queues no rAF');

    // Dispose removes all listeners cleanly.
    pCtrl.dispose();
    for (const list of pPaper.handlers.values()) assert.equal(list.length, 0);

    // Slop-gated mode (Samplay/Stemmer): slop, activeClass, suppressClick, tap click, isBlocked abort, pointercancel/lostcapture.
    const sPaper = makeMockPaper(200);
    let blocked = false;
    const sEvents = [];
    const sCtrl = bindWaveformScrub(sPaper, {
      slopPx: 8,
      activeClass: 'is-scrubbing',
      isBlocked: () => blocked,
      onStart: (x) => sEvents.push(['start', x]),
      onMove: (x) => sEvents.push(['move', x]),
      onEnd: (cancelled) => sEvents.push(['end', cancelled]),
      onClick: (x) => sEvents.push(['click', x]),
    });
    // Tap (within slop) triggers click, not drag.
    sPaper.emit('pointerdown', { button: 0, pointerId: 10, pointerType: 'mouse', clientX: 50, clientY: 0, buttons: 1 });
    sPaper.emit('pointermove', { pointerId: 10, pointerType: 'mouse', clientX: 53, clientY: 0, buttons: 1 });
    sPaper.emit('pointerup', { pointerId: 10, pointerType: 'mouse', clientX: 53, clientY: 0 });
    sPaper.emit('click', { button: 0, clientX: 53 });
    assert.deepEqual(sEvents, [['click', 0.265]]);

    // Drag past slop activates, suppresses click, flushes final release coordinate.
    sEvents.length = 0;
    sPaper.emit('pointerdown', { button: 0, pointerId: 11, pointerType: 'mouse', clientX: 20, clientY: 0, buttons: 1 });
    sPaper.emit('pointermove', { pointerId: 11, pointerType: 'mouse', clientX: 100, clientY: 0, buttons: 1 });
    assert.equal(sPaper.classes.has('is-scrubbing'), true);
    sPaper.emit('pointerup', { pointerId: 11, pointerType: 'mouse', clientX: 150, clientY: 0 });
    sPaper.emit('click', { button: 0, clientX: 150 });
    assert.equal(sPaper.classes.has('is-scrubbing'), false);
    assert.deepEqual(sEvents, [['start', 0.5], ['move', 0.75], ['end', false]]);

    // isBlocked() aborts active drag.
    sEvents.length = 0;
    sPaper.emit('pointerdown', { button: 0, pointerId: 12, pointerType: 'mouse', clientX: 20, clientY: 0, buttons: 1 });
    sPaper.emit('pointermove', { pointerId: 12, pointerType: 'mouse', clientX: 100, clientY: 0, buttons: 1 });
    blocked = true;
    sPaper.emit('pointermove', { pointerId: 12, pointerType: 'mouse', clientX: 120, clientY: 0, buttons: 1 });
    assert.deepEqual(sEvents, [['start', 0.5], ['end', true]]);
    assert.equal(sPaper.classes.has('is-scrubbing'), false);
    blocked = false;

    // pointercancel and lostpointercapture cancel pending rAF cleanly.
    sEvents.length = 0;
    sPaper.emit('pointerdown', { button: 0, pointerId: 13, pointerType: 'mouse', clientX: 20, clientY: 0, buttons: 1 });
    sPaper.emit('pointermove', { pointerId: 13, pointerType: 'mouse', clientX: 80, clientY: 0, buttons: 1 });
    sPaper.emit('lostpointercapture', { pointerId: 13, pointerType: 'mouse' });
    flushRafQueue();
    assert.deepEqual(sEvents, [['start', 0.4], ['end', true]]);
    // Synthetic PointerEvent (isPrimary: false, isTrusted: false) also works in slop-gated mode.
    sEvents.length = 0;
    sPaper.emit('pointerdown', { button: 0, pointerId: 14, pointerType: 'mouse', isPrimary: false, isTrusted: false, clientX: 20, clientY: 0, buttons: 0 });
    sPaper.emit('pointermove', { pointerId: 14, pointerType: 'mouse', isPrimary: false, isTrusted: false, clientX: 100, clientY: 0, buttons: 0 });
    sPaper.emit('pointerup', { pointerId: 14, pointerType: 'mouse', isPrimary: false, isTrusted: false, clientX: 140, clientY: 0 });
    assert.deepEqual(sEvents, [['start', 0.5], ['move', 0.7], ['end', false]]);

    // Second primary pointerdown after a missed pointerup replaces the stale session.
    sEvents.length = 0;
    sPaper.emit('pointerdown', { button: 0, pointerId: 15, pointerType: 'touch', isPrimary: true, isTrusted: true, clientX: 20, clientY: 0 });
    sPaper.emit('pointermove', { pointerId: 15, pointerType: 'touch', isPrimary: true, isTrusted: true, clientX: 80, clientY: 0 });
    // Missed pointerup for 15; new primary pointer 16 starts cleanly.
    sPaper.emit('pointerdown', { button: 0, pointerId: 16, pointerType: 'touch', isPrimary: true, isTrusted: true, clientX: 20, clientY: 0 });
    sPaper.emit('pointermove', { pointerId: 16, pointerType: 'touch', isPrimary: true, isTrusted: true, clientX: 100, clientY: 0 });
    sPaper.emit('pointerup', { pointerId: 16, pointerType: 'touch', isPrimary: true, isTrusted: true, clientX: 120, clientY: 0 });
    assert.deepEqual(sEvents, [['start', 0.4], ['end', true], ['start', 0.5], ['move', 0.6], ['end', false]]);

    // Bubbled lostpointercapture from a child element does not abort the active drag.
    sEvents.length = 0;
    const childEl = {};
    sPaper.emit('pointerdown', { button: 0, pointerId: 17, pointerType: 'touch', isPrimary: true, isTrusted: true, clientX: 20, clientY: 0 });
    sPaper.emit('pointermove', { pointerId: 17, pointerType: 'touch', isPrimary: true, isTrusted: true, clientX: 80, clientY: 0 });
    sPaper.emit('lostpointercapture', { pointerId: 17, pointerType: 'touch', target: childEl });
    sPaper.emit('pointerup', { pointerId: 17, pointerType: 'touch', isPrimary: true, isTrusted: true, clientX: 140, clientY: 0 });
    assert.deepEqual(sEvents, [['start', 0.4], ['move', 0.7], ['end', false]]);
    sCtrl.dispose();

    // onPress fires at pointerdown before slop (Stemmer natural-EOF-before-slop fix).
    const pressEvents = [];
    const ePaper = makeMockPaper(200);
    const eCtrl = bindWaveformScrub(ePaper, {
      slopPx: 6,
      captureMouseOnDown: true,
      onPress: (x) => pressEvents.push(['press', x]),
      onStart: (x) => pressEvents.push(['start', x]),
      onEnd: () => pressEvents.push(['end']),
    });
    ePaper.emit('pointerdown', { button: 0, pointerId: 20, pointerType: 'mouse', isPrimary: true, isTrusted: true, clientX: 40, clientY: 0, buttons: 1 });
    assert.deepEqual(pressEvents, [['press', 0.2]]);
    ePaper.emit('pointermove', { pointerId: 20, pointerType: 'mouse', isPrimary: true, isTrusted: true, clientX: 100, clientY: 0, buttons: 1 });
    ePaper.emit('pointerup', { pointerId: 20, pointerType: 'mouse', isPrimary: true, isTrusted: true, clientX: 100, clientY: 0 });
    assert.deepEqual(pressEvents, [['press', 0.2], ['start', 0.5], ['end']]);
    eCtrl.dispose();
  } finally {
    globalThis.requestAnimationFrame = savedRaf;
    globalThis.cancelAnimationFrame = savedCancelRaf;
  }

  // createScrubResumeTracker: all 4 core state transitions + looping guard.
  {
    let playing = true;
    const ops = [];
    const tracker = createScrubResumeTracker({ endGuard: 0.05 });
    const step = (pos, extra = {}) => tracker.step({
      playing,
      duration: 4,
      pos,
      seek: (p) => { ops.push(['seek', p]); if (p >= 3.95) playing = false; },
      play: (p) => { ops.push(['play', p]); playing = true; },
      isPlaying: () => playing,
      ...extra,
    });
    // 1. Playing -> drag to EOF stops -> drag back resumes.
    tracker.begin(true);
    assert.equal(step(3.98), 'seek');
    assert.equal(playing, false);
    assert.equal(step(2.0), 'play');
    assert.equal(playing, true);

    // 2. Manual mid-drag pause (Space) stays paused.
    ops.length = 0;
    tracker.begin(true);
    playing = false;
    assert.equal(step(1.5), 'seek');
    assert.equal(playing, false);
    assert.deepEqual(ops, [['seek', 1.5]]);

    // 3. Natural EOF mid-drag (ended: true) resumes on drag back.
    ops.length = 0;
    playing = true;
    tracker.begin(true);
    playing = false;
    assert.equal(step(2.5, { ended: true }), 'play');
    assert.equal(playing, true);

    // 4. Started while paused never auto-plays.
    ops.length = 0;
    playing = false;
    tracker.begin(false);
    assert.equal(step(3.98), 'seek');
    assert.equal(step(1.0, { ended: true }), 'seek');
    assert.equal(playing, false);

    // 5. Looping mode never marks stoppedAtEnd.
    ops.length = 0;
    playing = true;
    tracker.begin(true);
    step(3.98, { looping: true });
    playing = false;
    assert.equal(step(1.0, { looping: true }), 'seek');
    assert.equal(playing, false);
  }

  // createJobQueue: FIFO serialization + recovers from rejection.
  {
    const queue = createJobQueue();
    const order = [];
    const p1 = queue.enqueue(async () => { order.push('a1'); await Promise.resolve(); order.push('a2'); return 1; });
    const p2 = queue.enqueue(async () => { order.push('b'); throw new Error('boom'); });
    const p3 = queue.enqueue(async () => { order.push('c'); return 3; });
    assert.equal(await p1, 1);
    await assert.rejects(p2, /boom/);
    assert.equal(await p3, 3);
    assert.deepEqual(order, ['a1', 'a2', 'b', 'c']);
  }

  // createJobRunner: monotonic IDs and aborting previous signal.
  {
    const runner = createJobRunner();
    const r1 = runner.begin();
    assert.equal(runner.isCurrent(r1.id), true);
    assert.equal(r1.signal.aborted, false);
    const r2 = runner.begin();
    assert.ok(r2.id > r1.id);
    assert.equal(runner.isCurrent(r1.id), false);
    assert.equal(r1.signal.aborted, true);
    assert.equal(runner.isCurrent(r2.id), true);
    runner.cancel();
    assert.equal(runner.isCurrent(r2.id), false);
    assert.equal(r2.signal.aborted, true);
    assert.equal(runner.currentId, 0);
  }

  // createDisposables: LIFO order, dedup+keep(), WebAudio nodes, async close(), fault isolation, idempotency.
  {
    const log = [];
    const stack = createDisposables();
    stack.add(() => log.push('fn1'));
    const kept = stack.track({ dispose: () => log.push('kept') });
    stack.track(kept); // duplicate ignored
    stack.track({ close: () => { log.push('async-close'); return Promise.reject(new Error('close err')); } });
    stack.add(() => { log.push('throws'); throw new Error('cleanup failure'); });
    stack.track({ disconnect: () => log.push('node-disc'), stop: () => log.push('node-stop') });
    stack.track({ terminate: () => log.push('term') });
    stack.track({ abort: () => log.push('abort') });
    stack.keep(kept);
    assert.equal(stack.size, 6);
    stack.dispose();
    await Promise.resolve();
    assert.equal(stack.size, 0);
    assert.deepEqual(log, ['abort', 'term', 'node-stop', 'node-disc', 'throws', 'async-close', 'fn1']);
    stack.dispose();
    assert.deepEqual(log, ['abort', 'term', 'node-stop', 'node-disc', 'throws', 'async-close', 'fn1']);
  }
}

// 7b. Wave 3E regressions: crash.js cross-tab clearOwn, flac_24 rejection, bindWaveformScrub capture/detail guards.
{
  const { readFileSync } = await import('node:fs');
  const { crashWatch } = await import('../assets/js/crash.js');

  // flac_24 is rejected until a 24-bit encoder exists (never returns cached 16-bit byte count).
  const flacBuf = { length: 4096, numberOfChannels: 2, sampleRate: 48000, getChannelData: () => new Float32Array(4096) };
  assert.ok(audioSize('flac_16', flacBuf, 48000).bytes > 0);
  assert.deepEqual(audioSize('flac_24', flacBuf, 48000), { bytes: 0, estimated: true });

  // crash.js does not wipe another tab's stage on pagehide/visibilitychange/dispose.
  const storeMap = new Map();
  const savedLs = globalThis.localStorage;
  try {
    globalThis.localStorage = {
      getItem: (k) => (storeMap.has(k) ? storeMap.get(k) : null),
      setItem: (k, v) => storeMap.set(k, String(v)),
      removeItem: (k) => storeMap.delete(k),
    };
    const tabA = crashWatch('podcare-test');
    const tabB = crashWatch('podcare-test');
    tabA.working('transcode');
    tabB.working('master'); // overwrites shared mark
    tabA.dispose();
    assert.equal(storeMap.get('podcare-test-working'), 'master', 'Tab A dispose must not clear Tab B mark');
    tabB.dispose();
    assert.equal(storeMap.has('podcare-test-working'), false, 'Tab B dispose clears its own mark');
  } finally {
    globalThis.localStorage = savedLs;
  }

  // bindWaveformScrub: immediateMouse move works when setPointerCapture threw; keyboard click (detail=0) not swallowed.
  {
    const paper = makeFakeElement('div');
    paper.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 40 });
    paper.setPointerCapture = () => { throw new Error('denied'); };
    paper.hasPointerCapture = () => false;
    const moves = [];
    const scrub = bindWaveformScrub(paper, {
      immediateMouse: true,
      onMove: (x) => moves.push(x),
    });
    paper.dispatch('pointerdown', { pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1, clientX: 20, clientY: 10 });
    paper.dispatch('pointermove', { pointerId: 1, pointerType: 'mouse', buttons: 1, clientX: 100, clientY: 10 });
    paper.dispatch('pointerup', { pointerId: 1, pointerType: 'mouse', button: 0, clientX: 100, clientY: 10 });
    assert.ok(moves.length >= 1, 'immediateMouse drag works when setPointerCapture throws');
    scrub.dispose();
  }
  {
    const paper = makeFakeElement('div');
    paper.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 40 });
    let clicks = 0;
    const scrub = bindWaveformScrub(paper, { onClick: () => { clicks++; } });
    paper.dispatch('pointerdown', { pointerId: 1, pointerType: 'touch', button: 0, clientX: 20, clientY: 10 });
    paper.dispatch('pointermove', { pointerId: 1, pointerType: 'touch', clientX: 100, clientY: 10 });
    paper.dispatch('pointerup', { pointerId: 1, pointerType: 'touch', button: 0, clientX: 100, clientY: 10 });
    paper.dispatch('click', { button: 0, detail: 0, clientX: 100, clientY: 10 }); // keyboard activation
    assert.equal(clicks, 1, 'keyboard click (detail=0) is not swallowed by sticky suppressClick');
    scrub.dispose();
  }

  // worker/samplibro.mjs cancels response.body on non-ok fetch.
  const workerSrc = readFileSync(new URL('../worker/samplibro.mjs', import.meta.url), 'utf8');
  assert.match(workerSrc, /if \(!response\.ok\) \{\s*await response\.body\?\.cancel\?\.\(\)\.catch\(\(\) => \{\}\);\s*throw new Error\('Unavailable'\);/);
}

// 8. Quick benchmark (slice-by-8 CRC-32 vs reference byte-at-a-time + ZIP builder).
{
  const size = 16 * 1024 * 1024;
  const buf = new Uint8Array(size);
  for (let i = 0; i < size; i += 4096) buf[i] = (i * 31) & 255;

  crc32(buf.subarray(0, 65536));
  const t0 = performance.now();
  let h = 0;
  for (let r = 0; r < 4; r++) h = crc32(buf);
  const t1 = performance.now();
  assert.equal(h >>> 0, 0xa47ca14a, 'benchmark CRC matches pre-change baseline');

  const stems = Array.from({ length: 4 }, (_, i) => ({
    name: `stem-${i}-vocals-český.wav`,
    data: new Uint8Array(4 * 1024 * 1024).fill(i + 17),
  }));
  const z0 = performance.now();
  const zblob = createZipBlob(stems);
  const z1 = performance.now();

  const tiny = Array.from({ length: 2000 }, (_, i) => ({
    name: `slice-${i}-žluťoučký.wav`,
    data: new Uint8Array(64).fill(i & 255),
  }));
  const m0 = performance.now();
  const tblob = createZipBlob(tiny);
  const m1 = performance.now();

  console.log(
    `platform-audio-tools-check: ALL PASS | crc32 16MBx4=${(t1 - t0).toFixed(2)} ms (${((size * 4 / 1e6) / ((t1 - t0) / 1000)).toFixed(1)} MB/s) | zip 4x4MB=${(z1 - z0).toFixed(2)} ms (${zblob.size} B) | zip 2000=${(m1 - m0).toFixed(2)} ms (${tblob.size} B)`,
  );
}
