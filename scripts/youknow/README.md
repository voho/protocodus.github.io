# YouKnow browser DSP

Both renderers compile the C++17 YouKnow engine at the revision in `revision.txt`, with the shared Protocodus DSP library at the revision that engine's `External/ProtocodusDSP` gitlink selects. `fun/youknow/dsp/SOURCE.txt` records both. The SIMD WebAssembly worklet runs the engine's vector arithmetic; the scalar WebAssembly worklet serves browsers without WebAssembly SIMD. There is no JavaScript-only build.

`product.h` applies the circuit selections and numerical defaults of the YouKnow Rack Extension sold in the Reason Shop (Rack `Examples/YouKnow/ProductConfiguration.h`, whose engine pin has the same DSP as this revision): 1x quality, Normal circuit rate, polynomial tanh, one RK4 step, the +18 dB level alignment and 30% chorus hiss. `YOUKNOW_EMBEDDED_TARGET` selects the frozen tables the Rack build ships. The browser lowers the instrument by 6 dB and guards it with the shared true-peak limiter at -1.5 dBFS, because the Rack's hot chords rely on Reason's mixer headroom. The page offers the engine's 144 built-in tones: the 128-tone hardware memory and the 16 YouKnow basses and pads.

To reproduce the published modules, install the official WASI SDK 25.0 (Clang/LLD 19.1.5) and Binaryen 120, a native C++17 compiler and Python 3. Put `wasm-opt` on `PATH`, set `WASI_SDK_PATH`, and initialize the `External/ProtocodusDSP` submodule of a `protocodus/dsp-product-lib` checkout. The build reads `Products/YouKnow` at the pinned commit.

```sh
export WASI_SDK_PATH=/path/to/wasi-sdk-25.0
bash scripts/youknow/build-dsp.sh /path/to/dsp-product-lib
node tests/youknow/parity.mjs /path/to/dsp-product-lib
node tests/youknow/browser.mjs
```

The parity test builds the same bridge natively and requires both WebAssembly renderers to match it sample for sample. At 48 kHz a six-voice chord costs about a quarter of one Apple M1 Max core in either renderer.
