#!/usr/bin/env bash
# Build the browser renderers and the catalog from one pinned native tree.
set -euo pipefail
site=$(cd "$(dirname "$0")/../.." && pwd)
tools="$site/scripts/streng"
target="$site/fun/streng"
source_checkout=${1:?Pass the path to a dsp-product-lib checkout with External/ProtocodusDSP initialized}
read -r revision < "$tools/revision.txt"
build=$(mktemp -d)
trap 'rm -rf "$build"' EXIT
mkdir -p "$target/dsp"
bash "$site/scripts/product-snapshot.sh" "$source_checkout" "$revision" Streng "$build"
shared=External/ProtocodusDSP

if [[ -n ${WASI_SDK_PATH:-} ]]; then
    WASI_CXX=${WASI_CXX:-$WASI_SDK_PATH/bin/clang++}
    WASI_SYSROOT=${WASI_SYSROOT:-$WASI_SDK_PATH/share/wasi-sysroot}
fi
sysroot=${WASI_SYSROOT:-/usr}
# Match the product's control values and its floating-point contract.
compile() {
    local output=$1
    shift
    "${WASI_CXX:-clang++-19}" --target=wasm32-wasi --sysroot="$sysroot" \
        -L"$sysroot/lib/wasm32-wasi" -ffile-prefix-map="$build/"= \
        -std=c++17 -O3 -fno-builtin -fno-rtti -fno-exceptions -DNDEBUG -ffp-contract=off -Wall -Wextra -Werror \
        -I"$build/Source/DSP" -I"$build/$shared/Source" \
        "$tools/bridge.cpp" "$build/Source/DSP/StrengEngine.cpp" "$@" \
        -mexec-model=reactor -Wl,--strip-all -Wl,--export-memory -Wl,-z,stack-size=524288 \
        -Wl,--initial-memory=33554432 -Wl,--max-memory=33554432 -o "$build/$output"
    install -m 644 "$build/$output" "$target/dsp/$output"
}
compile streng-scalar.wasm
compile streng-simd.wasm -msimd128

"${CXX:-c++}" -std=c++17 -O1 -DNDEBUG -I"$build/Source/DSP" -I"$build/$shared/Source" \
    "$tools/export-metadata.cpp" -o "$build/export"
"$build/export" > "$target/metadata.js"
cp "$build/LICENSE" "$target/dsp/LICENSE"
cp "$build/$shared/LICENSE" "$target/dsp/PROTOCODUS-DSP-LICENSE.txt"
python3 "$tools/browser-notices.py" "$build/THIRD_PARTY_NOTICES.md" "$build/$shared/THIRD_PARTY_NOTICES.md" "$target/dsp/THIRD_PARTY_NOTICES.md"
# The footer names the engine that plays. The version in saved patches is the
# Rack device's and stays as app.js has it: Reason must accept those patches.
version=$(git -C "$source_checkout" show "$revision:Products/Streng/CMakeLists.txt" | sed -nE 's/^project\(Streng VERSION ([0-9.]+).*/\1/p')
version=${version:?} perl -pi -e 's/ · [0-9.]+(d\d+)? · (?=<button id="attributions")/ · $ENV{version} · /' "$target/index.html"
shared_pin=$(git -C "$source_checkout" rev-parse "$revision:External/ProtocodusDSP")
printf 'Built by scripts/streng/build-dsp.sh from protocodus/dsp-product-lib %s (Products/Streng)\nwith protocodus/dsp-shared-lib %s (the product library'"'"'s External/ProtocodusDSP gitlink).\n' "$revision" "$shared_pin" > "$site/fun/streng/dsp/SOURCE.txt"
