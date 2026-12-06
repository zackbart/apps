#!/bin/sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
REV=86f1e5b6dd9be643c8ceb1c6d41709382287ba5c
DEST="$ROOT/vendor/deadbolt"
PATCH="$ROOT/RustBridge/patches/deadbolt-ios.patch"
if [ ! -d "$DEST/.git" ]; then
  mkdir -p "$ROOT/vendor"
  git clone https://github.com/anomalyco/deadbolt.git "$DEST"
fi
if [ "$(git -C "$DEST" rev-parse HEAD)" != "$REV" ]; then
  git -C "$DEST" fetch origin
  git -C "$DEST" checkout --force --detach "$REV"
fi
if ! git -C "$DEST" apply --reverse --check "$PATCH" 2>/dev/null; then
  git -C "$DEST" checkout -- .
  git -C "$DEST" apply "$PATCH"
fi
