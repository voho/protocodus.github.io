#!/usr/bin/env bash
# Build the browser renderers and the catalog from one pinned native tree.
set -euo pipefail
site=$(cd "$(dirname "$0")/../.." && pwd)
tools="$site/scripts/youknow"
target="$site/fun/youknow"
source_checkout=${1:?Pass the path to a YouKnow checkout with External/ProtocodusDSP initialized}
read -r revision < "$tools/revision.txt"
build=$(mktemp -d)
trap 'rm -rf "$build"' EXIT
mkdir -p "$target/dsp"
# YOUKNOW_EMBEDDED_TARGET selects the frozen tables and exception-free paths
# the Rack Extension build uses.
# Read the pinned trees so local changes in the checkout cannot change the build.
git -C "$source_checkout" archive "$revision" Source/DSP LICENSE THIRD_PARTY_NOTICES.md | tar -xC "$build"
shared=External/ProtocodusDSP
shared_revision=$(git -C "$source_checkout" rev-parse "$revision:$shared")
mkdir -p "$build/$shared"
git -C "$source_checkout/$shared" archive "$shared_revision" Source/ProtocodusDSP LICENSE THIRD_PARTY_NOTICES.md | tar -xC "$build/$shared"

if [[ -n ${WASI_SDK_PATH:-} ]]; then
    WASI_CXX=${WASI_CXX:-$WASI_SDK_PATH/bin/clang++}
    WASI_SYSROOT=${WASI_SYSROOT:-$WASI_SDK_PATH/share/wasi-sysroot}
fi
# Link the regular WASI runtime even under LTO. The SDK's alternate LTO libc
# requests host entropy during startup, which the audio worklet does not expose.
sysroot=${WASI_SYSROOT:-/usr}
command -v wasm-opt >/dev/null || { echo "YouKnow requires Binaryen 120 wasm-opt on PATH" >&2; exit 1; }
sources=("$build"/Source/DSP/*.cpp)
compile() {
    local output=$1
    shift
    "${WASI_CXX:-clang++-19}" --target=wasm32-wasi --sysroot="$sysroot" \
        -L"$sysroot/lib/wasm32-wasi" -ffile-prefix-map="$build/"= \
        -mexec-model=reactor -std=c++17 -fno-exceptions -fno-rtti -ffp-contract=off -DNDEBUG -DYOUKNOW_EMBEDDED_TARGET \
        -Wl,--initial-memory=67108864 -Wl,--max-memory=67108864 -Wl,-z,stack-size=2097152 \
        -I"$build/Source/DSP" -I"$build/Source" -I"$build/$shared/Source" "$@" "${sources[@]}" "$tools/bridge.cpp" -o "$output"
}
features=(--enable-bulk-memory --enable-sign-ext --enable-nontrapping-float-to-int)
compile "$build/scalar.wasm" -O2 -Wl,--strip-all
wasm-opt "$build/scalar.wasm" -O2 "${features[@]}" -o "$build/youknow-scalar.wasm"
install -m 644 "$build/youknow-scalar.wasm" "$target/dsp/youknow-scalar.wasm"
compile "$build/simd.wasm" -O3 -msimd128 -flto -Wl,--strip-all
install -m 644 "$build/simd.wasm" "$target/dsp/youknow-simd.wasm"
"${CXX:-c++}" -std=c++17 -O1 -DNDEBUG -I"$build/Source/DSP" -I"$build/Source" -I"$build/$shared/Source" \
    "$tools/export-metadata.cpp" "$build/Source/DSP/YouKnowPresets.cpp" "$build/Source/DSP/YouKnowSysEx.cpp" -o "$build/export"
"$build/export" > "$target/metadata.js"
cp "$build/LICENSE" "$target/dsp/LICENSE"
cp "$build/$shared/LICENSE" "$target/dsp/PROTOCODUS-DSP-LICENSE.txt"
python3 "$tools/browser-notices.py" "$build/THIRD_PARTY_NOTICES.md" "$build/$shared/THIRD_PARTY_NOTICES.md" "$target/dsp/THIRD_PARTY_NOTICES.md"
shared_pin=$(git -C "$source_checkout" rev-parse "$revision:External/ProtocodusDSP")
printf 'Built by scripts/youknow/build-dsp.sh from protocodus/virtual-instrument-youknow %s\nwith protocodus/dsp-shared-lib %s (the instrument'"'"'s External/ProtocodusDSP gitlink).\n' "$revision" "$shared_pin" > "$site/fun/youknow/dsp/SOURCE.txt"
