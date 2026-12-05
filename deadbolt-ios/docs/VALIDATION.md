# Validation

December 5, 2026, on the Mac mini with Xcode 27.2 (27B52), iPhone 17 Pro simulator (iOS 27.0) through runbp. Engine: upstream `86f1e5b` with `RustBridge/patches/deadbolt-ios.patch`, protocol 38.

The desktop peer was a debug build of the same upstream revision with its own throwaway `DEADBOLT_HOME` and daemon under the session scratch directory. The installed `deadbolt 0.0.0-dev-278` and its store were not used.

## Passed

| Check | How |
| --- | --- |
| Rust archives for `aarch64-apple-ios` and `aarch64-apple-ios-sim` | `./scripts/build-rust.sh all` |
| App build, simulator and device (unsigned) | `xcodegen generate`, `./scripts/run.sh build --check`, `./scripts/run.sh build --check --device` |
| Unit tests | `./scripts/run.sh check xctest`: 4 passed (status and item decoding, vault names, import preview) |
| Join from the desktop through onboarding (pair/3) | Phone showed a five-word code; `deadbolt approve <code> --vault personal` on the peer; the peer's login appeared on the phone |
| Join a second vault from Manage Vaults | Peer `deadbolt approve <code> --vault work`; title menu then offered All Vaults, personal, work |
| Vault labels only when several vaults are visible | All Vaults showed a vault capsule per item; filtering to one vault hid them |
| Rename a vault | `work` → `work-team` on the phone; the peer's `vault ls` showed `work-team` |
| Make default | Per device: the phone's default moved, the peer's did not |
| Create a vault on the phone | `family` created, recovery kit shown inside the New Vault sheet |
| Approve a desktop into a phone vault | Peer `deadbolt join`, code entered in family → Add a Device; peer reported joined `family` |
| Devices per vault and device removal | Vault detail listed both devices with online state; removing the peer from `family` showed as removed on the peer |
| Phone → desktop edit and create | Username edit and a new login in `work-team` both listed on the peer |
| Desktop → phone edit and create | Changes appeared on the phone without a manual sync (daemon `watch`) |
| Lock, wrong passphrase, unlock | Wrong passphrase shows "Wrong passphrase. Try again."; the right one reopens the list |
| Import preview | `import` dry run (`apply: false`) request and reply shape checked against the daemon socket; apply was not run |

Screenshots are in the runbp evidence directory for session `runbp-deadbolt-ios-e52d9457-88e5-4909-8ccb-94852d705035`.

## Not tested

- A physical iPhone. The device archive builds, but the app hasn't run on hardware.
- Pairing with a real desktop store, including Zack's `0.0.0-dev-278` install, and sync across networks through iroh relays (both peers here were on one Mac).
- Face ID unlock on hardware. The simulator can't prove biometric Keychain access.
- Migration of a v1 store left by the old app. The data directory is unchanged so upstream's v1 → v2 migration should run on first unlock, but no old store was available.
- Import through the Files picker with real exports.
- AutoFill and Credential Exchange, which this build doesn't include.
