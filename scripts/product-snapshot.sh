#!/usr/bin/env bash
# Extract one product's engine from a protocodus/dsp-product-lib checkout at a
# pinned revision, with the shared DSP library at the revision the product
# library's External/ProtocodusDSP gitlink selects. Reading the pinned trees
# keeps local changes in the checkout out of the published build.
set -euo pipefail
checkout=${1:?dsp-product-lib checkout with External/ProtocodusDSP initialized required}
revision=${2:?dsp-product-lib revision required}
product=${3:?Product name required, for example Keyra}
destination=${4:?Snapshot directory required}
shift 4
shared=External/ProtocodusDSP
shared_revision=$(git -C "$checkout" rev-parse "$revision:$shared")
mkdir -p "$destination"
git -C "$checkout" archive "$revision:Products/$product" Source/DSP LICENSE THIRD_PARTY_NOTICES.md "$@" | tar -xC "$destination"
if [[ $product == Oregana ]]; then
    # The organ and Churech share the nave. Take the alias from the
    # same product tree as the organ, just as its CMake build does.
    git -C "$checkout" archive "$revision:Products/Churech" Source/DSP/Nave.h | tar -xC "$destination"
fi
mkdir -p "$destination/$shared"
git -C "$checkout/$shared" archive "$shared_revision" Source/ProtocodusDSP LICENSE THIRD_PARTY_NOTICES.md | tar -xC "$destination/$shared"
