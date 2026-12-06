#!/bin/sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
export PATH="/opt/homebrew/opt/rustup/bin:$HOME/.cargo/bin:$PATH"
unset DEADBOLT_TEAM_ID DEADBOLT_BUILD_CHANNEL
"$ROOT/scripts/bootstrap-deadbolt.sh"
MODE=${1:-all}
current() {
  [ "${DEADBOLT_FORCE_RUST_BUILD:-0}" != 1 ] || return 1
  ARCHIVE="$ROOT/RustBridge/lib/$1/libdeadbolt_ios.a"
  [ -f "$ARCHIVE" ] || return 1
  [ "$ARCHIVE" -nt "$ROOT/RustBridge/Cargo.toml" ] || return 1
  [ "$ARCHIVE" -nt "$ROOT/RustBridge/Cargo.lock" ] || return 1
  [ -z "$(find "$ROOT/RustBridge/src" "$ROOT/RustBridge/patches" "$ROOT/vendor/deadbolt/crates" "$ROOT/vendor/deadbolt/Cargo.toml" -type f -newer "$ARCHIVE" -print -quit)" ]
}
build() {
  TARGET=$1
  SDK=$2
  if ! current "$SDK"; then
    SDKROOT=$(xcrun --sdk "$SDK" --show-sdk-path)
    IPHONEOS_DEPLOYMENT_TARGET=18.0 SDKROOT="$SDKROOT" cargo build --locked --release --manifest-path "$ROOT/RustBridge/Cargo.toml" --target "$TARGET"
    mkdir -p "$ROOT/RustBridge/lib/$SDK"
    cp "$ROOT/RustBridge/target/$TARGET/release/libdeadbolt_ios.a" "$ROOT/RustBridge/lib/$SDK/"
  fi
}
case "$MODE" in
  all) build aarch64-apple-ios iphoneos; build aarch64-apple-ios-sim iphonesimulator ;;
  iphoneos) build aarch64-apple-ios iphoneos ;;
  iphonesimulator) build aarch64-apple-ios-sim iphonesimulator ;;
  *) echo "usage: $0 [all|iphoneos|iphonesimulator]" >&2; exit 2 ;;
esac
