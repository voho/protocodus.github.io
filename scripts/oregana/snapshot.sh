#!/usr/bin/env bash
# Prefer the exact shared-library tree selected by the instrument's gitlink.
set -euo pipefail
checkout=${1:?Oregana checkout with initialized submodules required}
revision=${2:?Oregana revision required}
destination=${3:?Snapshot directory required}
shared=External/ProtocodusDSP
shared_revision=$(git -C "$checkout" rev-parse "$revision:$shared")
git -C "$checkout" archive "$revision" Source/DSP LICENSE THIRD_PARTY_NOTICES.md | tar -xC "$destination"
mkdir -p "$destination/$shared"
git -C "$checkout/$shared" archive "$shared_revision" Source/ProtocodusDSP/Math LICENSE THIRD_PARTY_NOTICES.md | tar -xC "$destination/$shared"
