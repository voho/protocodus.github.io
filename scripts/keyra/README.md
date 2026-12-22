# Keyra browser DSP

The three renderers compile the C++17 physical piano model and action from the revision in `revision.txt`. They share the instrument's factory bank, microphone mix, pedal logic and output stage. The SIMD WebAssembly worklet runs the native four-lane arithmetic. The scalar WebAssembly and JavaScript worklets are generated from one scalar module. Binaryen optimizes the WebAssembly for execution and limits inlining when generating JavaScript. The three builds share the runtime and acoustic notices in the DSP directory. Each instrument can render at the host's sample rate.

To reproduce the published modules, install the official WASI SDK 25.0 (Clang/LLD 19.1.5) and Binaryen 120. Put both `wasm-opt` and `wasm2js` from that release on `PATH` and set `WASI_SDK_PATH` to the SDK installation. The exporter also needs a native C++17 compiler and Python 3. The build and native comparison read `Products/Keyra` at the pinned commit directly from a `protocodus/dsp-product-lib` checkout, and the shared Protocodus DSP library at the revision the product library's `External/ProtocodusDSP` gitlink selects, so initialize that submodule first. `fun/keyra/dsp/SOURCE.txt` records both revisions.

```sh
export WASI_SDK_PATH=/path/to/wasi-sdk-25.0
bash scripts/keyra/build-dsp.sh /path/to/dsp-product-lib
node tests/keyra/parity.mjs /path/to/dsp-product-lib
```

`scalar-bank.patch` keeps the sympathetic string loop in a separate function so JavaScript engines can optimize it independently. The SIMD build retains the native function layout. The parity scores include prepared strings, historical tuning, pedals, repeated strikes and microphone controls. `node tests/keyra/benchmark.mjs` measures the real-time cost of a sustained chord progression at 48 kHz. The JavaScript-only fallback exceeds the 128-frame deadline for that workload on an Apple M1 Max; both WebAssembly renderers sustain the progression.
