# Deadbolt iOS

Native SwiftUI client for [Deadbolt](https://github.com/anomalyco/deadbolt) v2. The app runs upstream's own daemon in-process (see [the bridge](RustBridge/README.md)), so vaults, pairing and sync are the same code the desktop build runs. Personal use, distributed privately through Cursor Kittens TestFlight.

## Build

Xcode 27, XcodeGen, Homebrew rustup and runbp 0.0.53 or later. iOS 18 and later, arm64 devices and Apple silicon simulators.

```sh
brew install rustup xcodegen
export PATH="/opt/homebrew/opt/rustup/bin:$PATH"
rustup toolchain install stable --profile minimal
rustup target add aarch64-apple-ios aarch64-apple-ios-sim
./scripts/build-rust.sh all
xcodegen generate
./scripts/run.sh build --check
./scripts/run.sh check xctest
```

`scripts/bootstrap-deadbolt.sh` checks out the pinned upstream revision into `vendor/` and applies the one local patch. The Xcode target rebuilds the Rust archive when its sources change. `vendor/`, `RustBridge/lib`, `RustBridge/target` and the generated project are ignored.

`./scripts/run.sh` wraps runbp with source mirroring off, since the Rust archives are ignored. Use one simulator session and reuse it.

## Signing

Team **Cursor Kittens LLC** `F2J8ZU2NQJ`, bundle `com.cursorkittens.deadbolt`, App Group `group.dev.zackbart.deadbolt`, Keychain group `$(AppIdentifierPrefix)dev.zackbart.deadbolt.shared`. App Store Connect app `6835505284`. Release builds keep marketing version 1.0 and bump `CURRENT_PROJECT_VERSION`.

## Use

- **Join a vault from a desktop** (the usual path): choose a device name and a passphrase for this iPhone, then approve the five-word code from the desktop with `deadbolt approve <code> --vault <name>` (`--vault` can be left off only when the desktop holds a single vault). See [laptop setup](docs/LAPTOP-SETUP.md).
- **Upgrading from 1.0 (2)**: unlock once with the old master password. Deadbolt moves the old vault to v2, keeps every item and shows the vault's new recovery kit. A vault the phone shared under the old build becomes a separate copy; join the desktop's vault again, and rename the phone's copy if both are called `personal`.
- **Create a vault** on the phone instead. Deadbolt shows the vault's 24-word recovery kit once; save it.
- The title menu switches between all vaults and one. **Manage Vaults** (in that menu and in Settings) lists vaults, creates, renames and sets the default, shows each vault's devices, removes a device, approves a new device into a vault, and joins this iPhone to another vault.
- Sync is direct between devices over iroh, with encrypted relays when needed. It runs while the app is open and unlocked; pull to sync, or use Settings → Sync Now. Leaving the app locks it.
- Settings imports Apple Passwords and generic CSV, Bitwarden JSON and 1Password CSV through upstream's importer, and turns on Face ID unlock.

AutoFill and Apple Passwords credential exchange are not in this build; [the upstream notes](docs/UPSTREAM-V2.md) explain why and what they need. [Validation](docs/VALIDATION.md) lists what was tested and what still needs a device.
