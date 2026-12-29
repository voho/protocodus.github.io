/**
 * Zero-build ES module wrapper for the vendored LAME MP3 WebAssembly encoder
 * (`./mp3.wasm` from wasm-media-encoders v0.7.0, MIT + LGPL LAME).
 *
 * Works identically in browser Web Workers (fetch) and Node.js (fs/promises).
 */

const VALID_CBR_BITRATES = new Set([8, 16, 24, 32, 40, 48, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]);
const VALID_SAMPLE_RATES = new Set([8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000]);
const CHUNK_SAMPLES = 11520; // 10 MPEG-1 Layer III frames per call

// LAME's audio and tag checksums use the reflected CRC-16/ARC polynomial.
const CHECKSUM = Uint16Array.from({ length: 256 }, (_, k) => {
  for (let bit = 0; bit < 8; bit++) k = (k >>> 1) ^ ((k & 1) ? 0xa001 : 0);
  return k;
});

function checksum(data) {
  let value = 0;
  for (let i = 0; i < data.length; i++) value = (value >>> 8) ^ CHECKSUM[(value ^ data[i]) & 255];
  return value;
}

/**
 * The WASM streaming API can't seek back to write a LAME tag after flushing.
 * Prefix the completed CBR stream with an Info frame. Timing-aware decoders
 * remove the codec priming and tail instead of shifting the whole episode.
 * See libmp3lame/VbrTag.c and libavformat/mp3enc.c.
 */
function packFrames(chunks, size, samples, channels) {
  const first = chunks[0];
  if (!first || first.length < 4) throw new Error('Empty MP3 stream');
  const mpeg = (first[1] >> 3) & 3;
  const framesize = mpeg === 3 ? 1152 : 576;
  const rates = [44100, 48000, 32000];
  const rate = rates[first[2] >> 2 & 3] / (mpeg === 3 ? 1 : mpeg === 2 ? 2 : 4);
  const kbps = (mpeg === 3
    ? [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
    : [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160])[first[2] >>> 4];
  const frameBytes = Math.floor(framesize * kbps * 125 / rate);
  const offset = 4 + (mpeg === 3 ? 17 : 9) + (channels > 1 ? (mpeg === 3 ? 15 : 8) : 0); // MPEG header and side information
  // The app always supplies 160 or 320 kbps. Preserve raw streams for low
  // bitrates whose first frame can't hold the full tag.
  const prefix = frameBytes >= offset + 156 ? frameBytes : 0;
  const result = new Uint8Array(size + prefix);
  let pos = prefix;
  for (const chunk of chunks) {
    result.set(chunk, pos);
    pos += chunk.length;
  }
  if (!prefix) return result;

  let frames = 0;
  for (let i = prefix; i < result.length;) {
    if (result[i] !== 0xff || result[i + 1] !== first[1] || (result[i + 2] & 0xfc) !== (first[2] & 0xfc)) {
      throw new Error('Unexpected MP3 frame header');
    }
    i += frameBytes + (result[i + 2] >> 1 & 1);
    if (i > result.length) throw new Error('Truncated MP3 frame');
    frames++;
  }
  const delay = 576; // LAME encoder latency only, the player handles its own delay
  const padding = frames * framesize - samples - delay;
  if (padding < 0 || padding > 4095) throw new Error('Unexpected MP3 padding');

  result.set(first.subarray(0, 4));
  result[2] &= ~2; // The Info frame has no extra padding byte.
  const view = new DataView(result.buffer);
  const ascii = new TextEncoder();
  result.set(ascii.encode('Info'), offset);
  view.setUint32(offset + 4, 15); // frames, bytes, seek table and quality
  view.setUint32(offset + 8, frames);
  view.setUint32(offset + 12, result.length);
  for (let i = 1; i < 100; i++) result[offset + 16 + i] = Math.floor(256 * i / 100);
  const tag = offset + 120;
  result.set(ascii.encode('LAME3.100'), tag);
  result[tag + 9] = 1; // revision 0, CBR
  result[tag + 20] = Math.min(kbps, 255);
  result[tag + 21] = delay >> 4;
  result[tag + 22] = ((delay & 15) << 4) | (padding >> 8);
  result[tag + 23] = padding & 255;
  result[tag + 24] = rate <= 32000 ? 0 : rate === 44100 ? 64 : 128;
  view.setUint32(tag + 28, result.length);
  view.setUint16(tag + 32, checksum(result.subarray(prefix)));
  view.setUint16(tag + 34, checksum(result.subarray(0, tag + 34)));
  return result;
}

let cachedModulePromise = null;

export async function loadMp3WasmModule() {
  if (cachedModulePromise) return cachedModulePromise;

  cachedModulePromise = (async () => {
    const url = new URL('./mp3.wasm', import.meta.url);
    let bytes;
    if (url.protocol === 'file:' && typeof process !== 'undefined' && process.versions?.node) {
      const { readFile } = await import('node:fs/promises');
      bytes = await readFile(url);
    } else {
      const res = await fetch(url);
      if (!res.ok) {
        throw new Error(`Failed to load MP3 encoder WASM (HTTP ${res.status})`);
      }
      bytes = await res.arrayBuffer();
    }
    return WebAssembly.compile(bytes);
  })().catch((err) => {
    cachedModulePromise = null;
    throw err;
  });

  return cachedModulePromise;
}

/**
 * Instantiate a fresh mp3.wasm encoder instance from the cached compiled module.
 */
async function createMp3Instance() {
  const module = await loadMp3WasmModule();
  const imports = {
    wasi_snapshot_preview1: {
      proc_exit(code) {
        throw new Error(`MP3 WASM fatal exit(${code})`);
      },
    },
    env: {
      emscripten_notify_memory_growth() {},
    },
  };
  const instance = await WebAssembly.instantiate(module, imports);
  const exports = instance.exports;
  if (typeof exports._initialize === 'function') {
    exports._initialize();
  }
  return exports;
}

/**
 * Encode one or two channels to CBR MP3 bytes via LAME WebAssembly.
 *
 * Caller should promote sample rates below 32 kHz to 44.1 kHz when requesting
 * bitrates above 160 kbps (MPEG-2 Layer III caps at 160 kbps).
 *
 * @param {Float32Array[]} channels
 * @param {number} sr
 * @param {number} bitrateKbps
 * @param {number} gain linear input gain
 * @returns {Promise<Uint8Array>}
 */
export async function encodeMp3Cbr(channels, sr, bitrateKbps = 320, gain = 1) {
  const bitrate = Math.round(Number(bitrateKbps));
  const sampleRate = Math.round(Number(sr));

  if (!VALID_CBR_BITRATES.has(bitrate)) {
    throw new Error(`Unsupported MP3 bitrate: ${bitrateKbps} kbps`);
  }
  if (!VALID_SAMPLE_RATES.has(sampleRate)) {
    throw new Error(`Unsupported MP3 sample rate: ${sr} Hz`);
  }

  const { length } = channels[0];
  const wasm = await createMp3Instance();

  // Parameter struct layout matching wasm-media-encoders v0.7.0:
  // [uint32 channels, uint32 sampleRate, int32 bitrate, float32 vbrQuality (-1 for CBR), int32 outputSampleRate (0 = same)]
  const paramBytes = 5 * 4;
  const paramPtr = wasm.malloc(paramBytes);
  if (!paramPtr) {
    throw new Error('Failed to allocate MP3 encoder parameter buffer');
  }

  let ref = 0;
  try {
    const view = new DataView(wasm.memory.buffer);
    view.setUint32(paramPtr + 0, channels.length, true);
    view.setUint32(paramPtr + 4, sampleRate, true);  // input sample rate
    view.setInt32(paramPtr + 8, bitrate, true);      // CBR bitrate (kbps)
    view.setFloat32(paramPtr + 12, -1.0, true);      // CBR mode (vbrQuality = -1)
    view.setInt32(paramPtr + 16, sampleRate, true);  // lock the rate used for the sample count
    ref = wasm.enc_init(paramPtr);
  } finally {
    wasm.free(paramPtr);
  }

  if (!ref) {
    throw new Error('MP3 encoder initialization failed');
  }

  const chunks = [];
  let totalBytes = 0;

  try {
    for (let offset = 0; offset < length; offset += CHUNK_SAMPLES) {
      const len = Math.min(CHUNK_SAMPLES, length - offset);
      const pcmPtrsAddr = wasm.enc_get_pcm(ref, len);
      if (!pcmPtrsAddr) {
        throw new Error('MP3 encoder PCM buffer allocation failed');
      }
      const pointers = new Int32Array(wasm.memory.buffer, pcmPtrsAddr, channels.length);
      channels.forEach((samples, c) => {
        const pcmBuf = new Float32Array(wasm.memory.buffer, pointers[c], len);
        if (gain === 1) pcmBuf.set(samples.subarray(offset, offset + len));
        else for (let i = 0; i < len; i++) pcmBuf[i] = gain * samples[offset + i];
      });

      const outLen = wasm.enc_encode(ref, len);
      if (outLen < 0) {
        throw new Error(`MP3 encode failed with status ${outLen}`);
      }
      if (outLen > 0) {
        const outPtr = wasm.enc_get_out_buf(ref);
        const copy = new Uint8Array(wasm.memory.buffer, outPtr, outLen).slice();
        chunks.push(copy);
        totalBytes += copy.length;
      }
    }

    const flushLen = wasm.enc_flush(ref);
    if (flushLen < 0) {
      throw new Error(`MP3 flush failed with status ${flushLen}`);
    }
    if (flushLen > 0) {
      const outPtr = wasm.enc_get_out_buf(ref);
      const copy = new Uint8Array(wasm.memory.buffer, outPtr, flushLen).slice();
      chunks.push(copy);
      totalBytes += copy.length;
    }
  } finally {
    wasm.enc_free(ref);
  }

  return packFrames(chunks, totalBytes, length, channels.length);
}
