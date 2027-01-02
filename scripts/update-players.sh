#!/usr/bin/env bash
# Bring the browser instruments up to the engines on dsp-product-lib's main.
# Rebuilds only the players whose sources changed there and compares each with
# a native build of the same engine. A player that fails goes back to its
# published build, so the others can still be published, and the script exits 1.
set -euo pipefail
cd "$(dirname "$0")/.."
cache=${XDG_CACHE_HOME:-$HOME/.cache}/protocodus-players
mkdir -p "$cache"

# The READMEs in scripts/<player>/ name these versions. Others change the output.
if [[ -z ${WASI_SDK_PATH:-} ]]; then
    [[ $(uname -sm) == "Linux x86_64" ]] || { echo "Set WASI_SDK_PATH to WASI SDK 25.0 and put Binaryen 120 on PATH" >&2; exit 1; }
    install_tool() {
        local folder=$1 url=$2 sum=$3
        [[ -d $cache/$folder ]] && return
        curl -fsSL --retry 3 -o "$cache/$folder.tar.gz" "$url"
        echo "$sum  $cache/$folder.tar.gz" | sha256sum --check --quiet
        mkdir -p "$cache/$folder.part"
        tar -xzf "$cache/$folder.tar.gz" -C "$cache/$folder.part" --strip-components=1
        mv "$cache/$folder.part" "$cache/$folder"
        rm "$cache/$folder.tar.gz"
    }
    releases=https://github.com/WebAssembly
    install_tool wasi-sdk-25.0 "$releases/wasi-sdk/releases/download/wasi-sdk-25/wasi-sdk-25.0-x86_64-linux.tar.gz" \
        52640dde13599bf127a95499e61d6d640256119456d1af8897ab6725bcf3d89c
    install_tool binaryen-120 "$releases/binaryen/releases/download/version_120/binaryen-version_120-x86_64-linux.tar.gz" \
        ddb097af51d1bdb17300d986b0de7d97422f1933dedb4c9eda3510e0bf4076cc
    export WASI_SDK_PATH="$cache/wasi-sdk-25.0" PATH="$cache/binaryen-120/bin:$PATH"
fi

# The source check needs the history, which a shallow working clone lacks.
products="$cache/dsp-product-lib"
fetch() {
    [[ -d $2/.git ]] || git clone -q --no-checkout --filter=blob:none --single-branch --branch main "https://github.com/protocodus/$1" "$2"
    git -C "$2" fetch -q origin main
}
fetch dsp-product-lib "$products"
fetch dsp-shared-lib "$products/External/ProtocodusDSP"

stale=$(node tests/player-sources.mjs "$products" --stale)
[[ -n $stale ]] || { echo "Every browser instrument matches dsp-product-lib's main."; exit 0; }
revision=$(git -C "$products" rev-parse origin/main)

# A failed player is restored from Git, which would also drop unsaved work.
for id in $stale; do
    [[ -z $(git status --porcelain -- "fun/$id" "scripts/$id/revision.txt") ]] || { echo "Commit the changes to $id first" >&2; exit 1; }
done

update() {
    echo "$revision" > "scripts/$1/revision.txt"
    bash "scripts/$1/build-dsp.sh" "$products" && node "tests/$1/parity.mjs" "$products"
}
declare -A jobs
for id in $stale; do
    update "$id" > "$cache/$id.log" 2>&1 &
    jobs[$id]=$!
done
failed=0
for id in $stale; do
    if wait "${jobs[$id]}"; then
        echo "$id: rebuilt from ${revision:0:12}, matches the native engine"
    else
        failed=1
        git checkout -q -- "fun/$id" "scripts/$id/revision.txt"
        echo "$id: FAILED, still the published build. $cache/$id.log ends:" >&2
        tail -n 20 "$cache/$id.log" >&2
    fi
done
((failed)) || node tests/player-sources.mjs "$products"
exit "$failed"
