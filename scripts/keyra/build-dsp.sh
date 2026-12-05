#!/usr/bin/env bash
# Build the browser renderers and the catalog from one pinned native tree.
set -euo pipefail
site=$(cd "$(dirname "$0")/../.." && pwd)
tools="$site/scripts/keyra"
target="$site/fun/keyra"
source_checkout=${1:?Pass the path to a Keyra checkout}
read -r revision < "$tools/revision.txt"
build=$(mktemp -d)
trap 'rm -rf "$build"' EXIT
mkdir -p "$target/dsp"
reference=Experiments/Research/GrandPianoV2/reference
git -C "$source_checkout" archive "$revision" Source/DSP LICENSE THIRD_PARTY_NOTICES.md \
    "$reference/ATTRIBUTION.md" "$reference/upstream/LICENSE-CC-BY-3.0.txt" | tar -xC "$build"
git -C "$build" apply "$tools/scalar-bank.patch"

if [[ -n ${WASI_SDK_PATH:-} ]]; then
    WASI_CXX=${WASI_CXX:-$WASI_SDK_PATH/bin/clang++}
    WASI_SYSROOT=${WASI_SYSROOT:-$WASI_SDK_PATH/share/wasi-sysroot}
fi
# Link the regular WASI runtime even under LTO. The SDK's alternate LTO libc
# requests host entropy during startup, which the audio worklet does not expose.
sysroot=${WASI_SYSROOT:-/usr}
command -v wasm-opt >/dev/null || { echo "Keyra requires Binaryen 120 wasm-opt on PATH" >&2; exit 1; }
compile() {
    local output=$1
    shift
    "${WASI_CXX:-clang++-19}" --target=wasm32-wasi --sysroot="$sysroot" \
        -L"$sysroot/lib/wasm32-wasi" -ffile-prefix-map="$build/"= \
        -mexec-model=reactor -std=c++17 -fno-exceptions -fno-rtti -ffp-contract=off \
        -Wl,--initial-memory=67108864 -Wl,--max-memory=67108864 -Wl,-z,stack-size=2097152 \
        -I"$build/Source/DSP" "$@" "$build/Source/DSP/PianoModel.cpp" \
        "$build/Source/DSP/KeyraEngine.cpp" "$tools/bridge.cpp" -o "$output"
}
# Optimize native code in Clang, then give each browser backend its own post-link
# pass. Inlining a function with a single caller regardless of size folds the
# sympathetic bank into a render function too large for JavaScript engines.
compile "$build/scalar.wasm" -Xclang -O2 -Wl,--strip-all -DKEYRA_FORCE_SCALAR -fno-unroll-loops -fno-vectorize -fno-slp-vectorize
features=(--enable-bulk-memory --enable-sign-ext --enable-nontrapping-float-to-int)
wasm-opt "$build/scalar.wasm" -O2 "${features[@]}" -o "$build/keyra-scalar.wasm"
install -m 644 "$build/keyra-scalar.wasm" "$target/dsp/keyra-scalar.wasm"
wasm2js "$build/scalar.wasm" -O2 "${features[@]}" --one-caller-inline-max-function-size=100 \
    --flexible-inline-max-function-size=10 -o "$build/module.js"
python3 "$tools/package-dsp.py" "$build/module.js" "$target/dsp/core.mjs"
compile "$build/simd.wasm" -O3 -msimd128 -flto -Wl,--strip-all
install -m 644 "$build/simd.wasm" "$target/dsp/keyra-simd.wasm"
"${CXX:-c++}" -std=c++17 -I"$build/Source/DSP" "$tools/export-metadata.cpp" -o "$build/export"
"$build/export" > "$target/metadata.js"
cp "$build/LICENSE" "$target/dsp/LICENSE"
cp "$build/$reference/upstream/LICENSE-CC-BY-3.0.txt" "$target/dsp/SALAMANDER-CC-BY-3.0.txt"
cp "$build/$reference/ATTRIBUTION.md" "$target/dsp/SALAMANDER-ATTRIBUTION.md"
python3 "$tools/browser-notices.py" "$build/THIRD_PARTY_NOTICES.md" "$target/dsp/THIRD_PARTY_NOTICES.md"
