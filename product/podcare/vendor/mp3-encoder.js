/**
 * Zero-build ES module wrapper for the vendored LAME MP3 WebAssembly encoder
 * (`./mp3.wasm` from wasm-media-encoders v0.7.0, MIT + LGPL LAME).
 *
 * Works identically in browser Web Workers (fetch) and Node.js (fs/promises).
 */

const VALID_CBR_BITRATES = new Set([8, 16, 24, 32, 40, 48, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]);
const VALID_SAMPLE_RATES = new Set([8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000]);
const CHUNK_SAMPLES = 11520; // 10 MPEG-1 Layer III frames per call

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
 * Encode a mono Float32Array to CBR MP3 bytes via LAME WebAssembly.
 *
 * Caller should promote sample rates below 32 kHz to 44.1 kHz when requesting
 * bitrates above 160 kbps (MPEG-2 Layer III caps at 160 kbps).
 *
 * @param {Float32Array} audio
 * @param {number} sr
 * @param {number} bitrateKbps
 * @returns {Promise<Uint8Array>}
 */
export async function encodeMp3Mono(audio, sr, bitrateKbps = 320) {
  const bitrate = Math.round(Number(bitrateKbps));
  const sampleRate = Math.round(Number(sr));

  if (!VALID_CBR_BITRATES.has(bitrate)) {
    throw new Error(`Unsupported MP3 bitrate: ${bitrateKbps} kbps`);
  }
  if (!VALID_SAMPLE_RATES.has(sampleRate)) {
    throw new Error(`Unsupported MP3 sample rate: ${sr} Hz`);
  }

  const samples = audio instanceof Float32Array ? audio : Float32Array.from(audio || []);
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
    view.setUint32(paramPtr + 0, 1, true);           // mono
    view.setUint32(paramPtr + 4, sampleRate, true);  // input sample rate
    view.setInt32(paramPtr + 8, bitrate, true);      // CBR bitrate (kbps)
    view.setFloat32(paramPtr + 12, -1.0, true);      // CBR mode (vbrQuality = -1)
    view.setInt32(paramPtr + 16, 0, true);           // output sample rate = input sample rate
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
    for (let offset = 0; offset < samples.length; offset += CHUNK_SAMPLES) {
      const len = Math.min(CHUNK_SAMPLES, samples.length - offset);
      const pcmPtrsAddr = wasm.enc_get_pcm(ref, len);
      if (!pcmPtrsAddr) {
        throw new Error('MP3 encoder PCM buffer allocation failed');
      }
      const ch0Ptr = new Int32Array(wasm.memory.buffer, pcmPtrsAddr, 1)[0];
      const pcmBuf = new Float32Array(wasm.memory.buffer, ch0Ptr, len);
      pcmBuf.set(samples.subarray(offset, offset + len));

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

  const result = new Uint8Array(totalBytes);
  let pos = 0;
  for (const chunk of chunks) {
    result.set(chunk, pos);
    pos += chunk.length;
  }
  return result;
}
