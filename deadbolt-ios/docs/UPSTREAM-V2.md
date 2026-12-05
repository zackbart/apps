# Moving to Deadbolt v2

December 5, 2026. The app was pinned to upstream `11a5694` (November 11). It now builds upstream `dev` at `86f1e5b` ("Add MIT license"), the revision behind `deadbolt 0.0.0-dev-278`.

## What changed upstream

105 commits, almost all of them the v2 rewrite (#285 to #314) and its hardening:

- **Storage and crypto.** Vaults are signed `DBF2` frames with epoch keys wrapped to each member's `D_kem` and to a 24-word recovery kit per vault (`class = 0`). The redb `deadbolt-store` crate is gone; `deadbolt-pack` writes append-only logs and checkpoint packs under `v/<vault>/`. v1 stores move to v2 on unlock (#314) and each migrated vault returns its recovery kit once.
- **Engine split.** `deadbolt-engine` is the sans-IO vault engine. Everything with IO (sealed device state, Argon2 slots, pairing glue, sync loop, membership) lives in the daemon inside the `deadbolt-cli` binary crate. There is no library entry point for the daemon.
- **Pairing.** `deadbolt/pair/3`: five BIP-39 words, Argon2id rendezvous over pkarr, SPAKE2 bound to the iroh TLS exporter. `deadbolt approve <code> --vault <name>` admits a device to one vault; on a desktop holding more than one vault, `--vault` is required even for the default. A device holds any number of vaults; the default is per device.
- **Protocol.** Daemon protocol 38 (`crates/proto`): `setup`, `unlock`, `vault-create/list/rename/default`, `devices`, `device-remove`, `join` (streams `code`, then `joined`), `pair`, `sync`, `item-*`, `import` (Apple Passwords, Bitwarden, 1Password, generic CSV), `generate`, `passkey-*`, `autofill-*` (macOS extension only).
- **Items.** 18 typed kinds, nested tags (`Work/AWS`), favorites, soft delete with restore, TOTP computed by the daemon (`item-code`).
- **New crates.** `deadbolt-ffi` is the macOS AutoFill extension's UniFFI client of the daemon socket. `deadbolt-viewer` is a zero-KDF reader of one checkpoint pack, meant for mobile AutoFill extensions, with offline saves sealed to the app's `D_kem` in `outbox/`. `deadbolt-remote` adds optional blind S3/R2/WebDAV sync.
- **License.** `LICENSE` is MIT as of today; the workspace manifest still says `UNLICENSED`.

Upstream has no v2 mobile app. The `ci/mobile` and `feat/mobile-proof` branches (October 31 and November 8) hold a v1 iOS/Android proof built on a `mobile-core` crate over the deleted redb store; nothing there carries over.

## Bridge approach

The old bridge reimplemented a vault host on top of v1 `core`/`store`/`net`: about 1,800 lines of Rust plus a custom JSON op set. Redoing that for v2 would mean rewriting the daemon's sealed device state, Argon2 slots, pairing welcome flow, sync loop and migration, and keeping them wire-compatible by hand.

Instead the app runs upstream's own daemon in-process:

- `RustBridge/patches/deadbolt-ios.patch` (12 added lines in four files) gives `deadbolt-cli` a library target that re-exports `daemon::serve`, and turns on the macOS `LOCAL_PEERCRED` peer-uid lookup for iOS in `deadbolt-os` and `deadbolt-client`. Without the second part the daemon refuses every socket connection on iOS, because it can't identify the caller.
- `RustBridge/src/lib.rs` (about 100 lines) starts `serve` on a Tokio runtime with explicit paths in the App Group and returns once the socket accepts connections. It also exports the protocol version.
- Swift talks protocol 38 over that Unix socket, exactly as `deadbolt-ui` and the CLI do. It names vaults by id, because the daemon refuses a name that more than one held vault shares. Pairing, sync, membership, migration, import and item rules are upstream's code paths, so the phone stays compatible with the current desktop build by construction.

The netdev 0.46.3 and netwatch 0.19.3 Cargo patches are unchanged and still required: iroh 1.3 pulls the same versions, and their Darwin routing code still assumes macOS-only libc items. Nothing else in upstream needed changes to build and run on `aarch64-apple-ios` and `aarch64-apple-ios-sim`. The daemon sees iOS callers as unverified (like Linux), so the desktop-only gates (Touch ID helper, macOS AutoFill socket, code-signature caller classes) stay off. Updates checks are disabled with `DEADBOLT_NO_UPDATE_CHECK`, and `DEADBOLT_TEAM_ID` stays unset so the daemon never binds an App Group AutoFill socket.

## What the app changed

- Rewritten Swift layer: `Shared/Daemon.swift` (socket client), `Shared/Models.swift` (protocol 38 shapes), `App/VaultStore.swift` (state), and new screens.
- Onboarding: create (device name, vault name, passphrase, then the recovery kit) or join (device name, passphrase, five-word code and the exact `deadbolt approve` command).
- Main list across all vaults, with a vault switcher in the navigation title menu. Vault labels show only when more than one vault is visible.
- Manage Vaults: list, create (shows its recovery kit), rename, make default, devices per vault with online state, remove a device, approve a new device into a vault, and join another vault from a desktop.
- Items of every creatable kind, typed fields, favorites, daemon-computed TOTP, generated passwords from upstream's generator, import through upstream's importer.
- Face ID unlock stores the passphrase in the Keychain (`.biometryCurrentSet`, this device only). Upstream's quick-unlock slot is a macOS Secure Enclave helper and has no iOS equivalent yet.
- The data directory stays at `group.dev.zackbart.deadbolt/Vault`, so a v1 store left by the old app is migrated by upstream on first unlock. The unlock screen says so while a v1 store is waiting, each moved vault's recovery kit is shown once, and the old build's Face ID key is deleted afterward. Tested on the simulator over a 1.0 (2) install; see [validation](VALIDATION.md).

## Not carried over

- **AutoFill extension.** Upstream's intended mobile design is the viewer: the app repacks each vault, puts a `ViewerKeyBundle` (pack-scoped keys) in the Keychain, and the extension reads the pack with no KDF and no network. Upstream ships the reader but no host side, and the inputs (epoch keys, folded vault state) exist only inside the daemon's session, not in protocol 38. The alternative, running the daemon in the extension, needs a 64 MiB Argon2 unlock and an iroh node inside an extension's memory budget, and the passkey commands that take a client-data hash (`autofill-passkey-*`) are restricted to the macOS extension. Either needs a larger local patch or upstream work.
- **Credential Exchange import** (iOS 26). It wrote passkeys and TOTP through the old bridge. The daemon's importer covers Apple Passwords CSV; a CXF path would need item-by-item writes and passkey key formats checked against upstream.
- **Old custom features**: in-app CSV parser, TOTP implementation, request admission and optimistic edit conflicts. Upstream now owns parsing, codes and write validation.
- **Leaving a vault from the phone, recovery from a kit, blind remotes, Send, health, tags editing.** The protocol has most of these; they are left for later to keep the UI small.
