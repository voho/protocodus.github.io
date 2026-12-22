# Oregana browser DSP build

Both renderers use the C++17 engine revision pinned in `revision.txt`. The
JavaScript module uses the original scalar pipe kernels. Its counterpart in
`fun/oregana/dsp/organ-simd.wasm` uses the original four-pipe SIMD kernels.
Both run the same pipe models, regulation, wind, action, nave, controls and
sample-rate conversion. They expose the same stereo render and note interface.

To reproduce the published modules and control metadata, install the official WASI SDK 25.0 (Clang/LLD 19.1.5), Binaryen 120, a native C++17 compiler and Python 3. Put both `wasm-opt` and `wasm2js` from that release on `PATH`, set `WASI_SDK_PATH` to the SDK installation, and initialize the `External/ProtocodusDSP` submodule of a `protocodus/dsp-product-lib` checkout. The build and native comparison both read `Products/Oregana` at the pinned commit and the shared DSP revision the product library pins.

```sh
export WASI_SDK_PATH=/path/to/wasi-sdk-25.0
git -C /path/to/dsp-product-lib submodule update --init External/ProtocodusDSP
scripts/oregana/build-dsp.sh /path/to/dsp-product-lib
node tests/oregana/parity.mjs /path/to/dsp-product-lib
```

The build takes a clean snapshot of that revision. `division-keys.patch`
extends the host input router so the on-screen manuals and pedalboard can
play alongside the routed keyboard. The final holder of each division's key
releases its pallet. `stereo-output.patch` skips empty row-delay buffers and
work on the separate division outputs and meters that the web host does not
connect. The main stereo mix keeps its original summation order.

Clang disables floating-point contraction for both builds. For the JavaScript
module, `scalar.h` selects the original single-pipe kernels. Binaryen emits
typed-array operations and explicit float rounding. The packager identifies
the flue and reed loops by content hash and annotates their typed-array reads
for browsers with asm.js acceleration. Each loop also runs as ordinary
JavaScript. To test that path on a Node version offering the flag, run
`node --no-validate-asm tests/oregana/parity.mjs /path/to/dsp-product-lib`.
