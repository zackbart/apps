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
- Pairing with Zack's real desktop store, and sync across networks through iroh relays (both peers here were on one Mac). The `0.0.0-dev-278` binary itself was tested with a throwaway store; see the 1.0 (3) record.
- Face ID unlock on hardware. The simulator can't prove biometric Keychain access.
- Import through the Files picker with real exports.
- AutoFill and Credential Exchange, which this build doesn't include.

## TestFlight 1.0 (3), December 5

| Release field | Verified value |
| --- | --- |
| Team | Cursor Kittens LLC, `F2J8ZU2NQJ` |
| App | Deadbolt iOS, `6835505284`, bundle `com.cursorkittens.deadbolt` |
| Version / build | `1.0` / `3` (highest earlier build was 2) |
| Source | `deadbolt-ios-revival` at `4c86866` (later commits are docs only), engine `86f1e5b` |
| ASC build ID | `6d94dc7d-4239-4a67-b6a7-f96a66701596` |
| Processing / internal state | `VALID` / `IN_BETA_TESTING`, `usesNonExemptEncryption=false` |
| Internal group | `Internal Testing`, `b2142106-60cf-4908-9f41-1d33ba4a9737` |
| What to Test | English notes: v2 engine, the build 2 upgrade, pairing with five-word codes, vault management, AutoFill and credential exchange removed |

```sh
sh scripts/asc.sh apps view --id 6835505284
sh scripts/asc.sh builds list --app 6835505284 --processing-state all
./scripts/run.sh build --archive --build-number 3 --export-options Configuration/TestFlightExportOptions.plist --out build/testflight-3 --json
sh scripts/asc.sh publish testflight --app 6835505284 --ipa build/testflight-3/Deadbolt.ipa --upload-only --wait
sh scripts/asc.sh builds update --build-id <id> --uses-non-exempt-encryption=false
sh scripts/asc.sh builds test-notes create --build-id <id> --locale en-US --whats-new "..."
sh scripts/asc.sh builds add-groups --build-id <id> --group b2142106-60cf-4908-9f41-1d33ba4a9737
```

App Store Connect strips `<` from What to Test notes, so the notes write `deadbolt approve CODE --vault VAULT`.

**Signing.** The exported IPA holds only `Deadbolt.app` (no `PlugIns`), signed by Apple Distribution: Cursor Kittens LLC (`F2J8ZU2NQJ`) with the App Store profile `iOS Team Store Provisioning Profile: com.cursorkittens.deadbolt` (expires August 21, 2027). Entitlements: `application-identifier` `F2J8ZU2NQJ.com.cursorkittens.deadbolt`, App Group `group.dev.zackbart.deadbolt`, Keychain group `F2J8ZU2NQJ.dev.zackbart.deadbolt.shared`, the AutoFill provider entitlement (kept on the app, as in build 2), `beta-reports-active`, `get-task-allow=false`. All are covered by the profile. The App Group and Keychain group match build 2, so the old data directory stays readable. `CFBundleVersion` 3, `DeadboltEngineRevision` 86f1e5b, and the binary contains `deadbolt/pair/3` and the v1 migrator.

**Upgrade over build 2.** One stocked runbp simulator (medium, iPhone 17, iOS 27.2), in a throwaway checkout under the session scratch directory. Build 2's source (`4a8c6d4`, engine `11a5694`) was installed, a vault created through its onboarding with three logins, device unlock enabled and the vault locked. The new build was then installed over it with `runbp refresh` (same bundle, no delete). Build 2 keeps `Vault/store.redb` in the App Group, the directory the v2 daemon reads.

| Check | Result |
| --- | --- |
| New build launches over build 2 | Passed; it reports the device as set up and locked |
| Upgrade guidance | Unlock screen explains the move while a v1 store waits (`upgrade-notice`) |
| Wrong master password | "Wrong passphrase. Try again."; `store.redb` untouched |
| Migration on first unlock | Passed; recovery kit sheet says the vault moved, `store.redb` became `store.redb.v1.bak`, v2 store in `Vault/device` and `Vault/v/` |
| Items survive | All three logins listed; a password revealed exactly |
| Relaunch | Reopens the v2 store with the same passphrase, no second migration |

After a successful move the app deletes build 2's Face ID Keychain item (`dev.zackbart.deadbolt.unlock`), which could otherwise still open `store.redb.v1.bak`. The test didn't inspect the simulator Keychain to confirm the deletion. Face ID has to be turned on again in Settings.

Screenshots, session `runbp-deadbolt-ios-87838495-dda2-4441-b00c-c2d9d9b08321` under `/Users/zackbart/.runbp/projects/f7b7326aac37c7b34316/sessions/`: `runbp-1796510355344-max800.png` (build 2 vault), `runbp-1796510385388-max800.png` (build 2 locked, device authentication on), `runbp-1796510402421-max800.png` (upgrade notice), `runbp-1796510509110-max800.png` (wrong password), `runbp-1796510536585-max800.png` (moved vault's kit), `runbp-1796510573337-max800.png` (items after the move). An earlier pass on `5d0e148` (session `runbp-deadbolt-ios-fe24ad59-9252-4b5b-adea-614b1a9ec9d0`) migrated the same way before the notice existed.

**Current desktop.** A throwaway daemon of the installed `deadbolt 0.0.0-dev-278+86f1e5b6dd9b` (protocol 38, the app's engine revision) ran with its own `DEADBOLT_HOME`, `XDG_CONFIG_HOME` and `XDG_STATE_HOME` under the scratch directory, so it had its own socket. That binary has no App Group entitlement, so it binds no AutoFill socket. The real store and daemon were not touched. Continuing the upgrade session:

| Check | Result |
| --- | --- |
| Migrated phone joins the desktop's `personal` | Passed; `deadbolt approve <code> --vault personal` added "iPhone" |
| Same-named vaults | Failed first: every item disappeared, because the daemon refuses a name two vaults share and the app sent names. Fixed in `4c86866` (vault ids everywhere); both vaults then listed as `personal · f7f43c4c` and `personal · 44f94e3b` |
| Phone → desktop | Notes edit on the desktop's login showed in `deadbolt show` |
| Desktop → phone | `deadbolt new login` appeared on the phone without a manual sync |
| Rename the migrated vault | `personal-iphone`; labels drop the short id |

Screenshots in the same session: `runbp-1796510744090-max800.png` (the same-name failure), `runbp-1796510868873-max800.png` (both vaults after the fix), `runbp-1796510927604-max800.png` (desktop item on the phone), `runbp-1796510986844-max800.png` (rename).

**Not run for this build.** `./scripts/run.sh check xctest` was started after the last change but waited over ten minutes for simulator memory held by another agent's simulator and was cancelled. The app compiled for simulator and device, and the release archive exported cleanly. A physical iPhone, Face ID on hardware and a real cross-network sync are still untested.

## Duo branch: lifecycle, suspend crash and Join Several Vaults, December 5

Build 3's TestFlight crash was `EXC_CRASH (SIGKILL)`, `RUNNINGBOARD 0xdead10cc`, during pairing: iOS killed the suspended app for holding file locks in the App Group. Checked in the iPhone Duo simulator (iOS 27.2) against a throwaway desktop daemon built from `vendor/deadbolt`, with its own `DEADBOLT_HOME`, `XDG_*` and runtime directory. No real store, daemon or device was touched.

| Check | Result |
| --- | --- |
| App Group locks while unlocked | 3 held (`Vault/device/LOCK` and one per vault) |
| Locks after backgrounding | 0 within about 5 s; the background task waits for the lock reply |
| `daemon.lock` and socket | In app-private `tmp/run-app`; the simulator falls back to `/tmp` because its paths are longer than the socket limit, so a unit test covers the 96-byte device path |
| Refresh loop | Gone; vault files stay the same size over 20 s while unlocked |
| Approve another device | Shows vault, vault id, countdown, and the approved device's name and id |
| Join Several Vaults, 3 vaults | Joined in about 4.4 s from one pasted command, including a vault whose name another vault shares (addressed by id) |
| Wrong-vault approve | Halts; the row says which vault the code joined instead |
| First code expires | New codes made automatically with "Copy the command again"; the old code is refused by the desktop ("no device is waiting for that code"); the new one joins |
| Background past the 20 s grace mid-batch | Locks with 0 locks held; on unlock the batch says "Pairing stopped because Deadbolt was in the background too long." and offers new codes for the rest |

The memory-warning path and a real device's protected-data lock weren't exercised; the simulator has no command for either.

## Store and Quick Unlock out of the shared containers, December 5

The AutoFill extension shares the App Group and the shared Keychain group, so the engine store and the Quick Unlock passphrase moved to app-private storage. Tested on the iPhone Duo simulator with simulator builds of 1.0 (2) (`4a8c6d4`, engine `11a5694`) and 1.0 (3) (`9324ff1`, engine `86f1e5b`), built from throwaway checkouts in the session scratch directory and installed over with `simctl install` (no delete). Touch ID was enrolled and matched with the simulator's BiometricKit notifications; the Keychain was read from the simulator's `keychain-2-debug.db` (access groups only).

| Check | Build 2 → new | Build 3 → new | Previous Duo build → new |
| --- | --- | --- | --- |
| Before | `Vault/store.redb` (v1) in the App Group; `vault-key` in the shared Keychain group | 7 files in `Vault`/`State`; Quick Unlock passphrase in the shared group | 37 files, 7 vaults |
| Copy at first launch | Byte for byte (SHA-256) | Byte for byte | Byte for byte |
| Shared Keychain items at launch | Deleted | Deleted | — |
| App Group copy before unlock | Kept | Kept | Kept |
| First unlock | v1 migrated inside private storage; kit shown; both logins listed; `store.redb.v1.bak` now private | Item listed | All vaults' items listed |
| App Group after unlock | Only the system `Library` folder | Only `Library` | Only `Library` |
| Quick Unlock after upgrade | Off; turning it on stores the item in the app's own group | Same; survives relaunch and unlocks with Touch ID | — |

Writer locks (`Vault/device/LOCK`, one per vault) are now held under `Library/Application Support/Deadbolt/Engine`; nothing is held in the App Group. Unit tests cover a kill before the switch (staging discarded and redone), an App Group copy changed after the move (kept, not deleted), a removal interrupted after verification (finished on the next unlock), and a fresh install. A launch while protected data is unavailable waits for it before moving; the simulator can't exercise that.

## AutoFill extension (build 4 prep, `deadbolt-ios-autofill`, rebased onto `31bb0cc`)

December 5, 2026. Reworked after security review and rebased onto `main` (`31bb0cc`): dropped `mobile-export` and `deadbolt-viewer` completely so the Rust engine matches `main` (upstream `86f1e5b`, protocol 38, zero Rust/script diff). `DeadboltAutoFill` is a pure Swift + CryptoKit extension (331 KB release binary) reading an AutoFill-only AES-256-GCM store under `group.dev.zackbart.deadbolt/AutoFill/` (the only Deadbolt data in the App Group now that `EngineStorage` keeps `Vault`/`State` in app-private storage and `QuickUnlock` stays in the app-private Keychain group). Built from `item-list` + `item-get` for `kind == "login"` items only (passwords, canonical origins, and TOTP seeds; no cards, notes, backup codes, SSH keys, or passkeys). Passkeys are disabled for build 4 (`ProvidesPasskeys` omitted).

### Passed (builds, signing, tests, and live Safari smoke run)

| Check | Result |
| --- | --- |
| Simulator & device builds (`Deadbolt` + `DeadboltAutoFill`) | Passed (`./scripts/run.sh build --check`, `./scripts/run.sh build --check --device`) |
| Signed App Store Connect release archive & IPA export (not uploaded) | Passed (`./scripts/run.sh build --archive --export-options Configuration/TestFlightExportOptions.plist`). Existing App ID `Y4CM2NXN53` (`com.cursorkittens.deadbolt.autofill`) signed `Deadbolt.app` + `DeadboltAutoFill.appex` (331 KB) with `group.dev.zackbart.deadbolt`, `F2J8ZU2NQJ.dev.zackbart.deadbolt.shared`, and `com.apple.developer.authentication-services.autofill-credential-provider = true` |
| Extension binary linkage & zero-network audit | `otool -L` and `nm -u` on exported `DeadboltAutoFill`: only `Security`, `LocalAuthentication`, `AuthenticationServices`, `CryptoKit`, `Foundation`, `SwiftUI`, `UIKit`; only `_SecItemCopyMatching` (no `SecItemAdd`/`SecItemDelete`, no sockets, no Rust/daemon symbols) |
| Swift XCTest (`DeadboltTests`) | Passed (`./scripts/run.sh check xctest`): `AutoFillTests` (8 tests: strict URL parser & wrong-site matcher, RFC 6238 TOTP vectors, login-only plaintext exclusion, canonical-only `ASCredentialIdentityStore` entries, immutable generation commit/rollback/GC/7-day lease/revocation, override confirmation & direct-request destination recheck, `WipeableData` zeroization), `EngineStorageTests`, and `ModelTests` |
| Live TOTP parity vs daemon | `JBSWY3DPEHPK3PXP` at `t=1796519843` produced `565233` in both the Deadbolt daemon (`item-code`) and RFC 6238 / `AutoFillTOTP` |
| Live Safari smoke run (iOS 27.2 Simulator `B5C6C7B0-E386-48DB-8829-84E554F493E2`) | Evidence under `/Users/zackbart/.runbp/projects/3bca68e1d83dc4d6aab6/sessions/runbp-deadbolt-ios-6ae74b55-6b2e-4268-ac34-5063b683bb96/`: Settings → AutoFill & Passwords toggle + configuration sheet; App Group `AutoFill/` contained only `manifest.json` + `gen-*.enc` (`0o700`, `com_apple_backup_excludeItem`, 0 plaintext matches); failed/cancelled Face ID left Safari fields empty (`smoke-1-faceid-prompt.png`, `smoke-2-faceid-nomatch.png`, `smoke-3b-safari-still-empty.png`); matched Face ID unlocked strict match `127.0.0.1:18421` and filled `smoke@example.com` + `SmokePass-42!` in Safari (`smoke-4-picker-unlocked.png`, `smoke-5-safari-password-filled.png`); with `Deadbolt.app` terminated (cold start), `localhost:18421` showed no default matches and gated manual override behind the "Confirm Destination" screen (`smoke-6-wrong-origin-blocked.png`, `smoke-7a-manual-search.png`, `smoke-7b-override-confirm.png`) |

### Simulator limitation & remaining risks (untested on physical hardware)

- **iOS 27.2 Simulator runtime bug (`24B8117`):** `launchd_sim` fails to bootstrap `SafariFoundation.framework/XPCServices/CredentialProviderExtensionHelper.xpc` (`error = 164` → `error = 3: No such process`) for `Deadbolt`, `MobileSafari`, and `SafariViewService`. `ASCredentialIdentityStore.shared.state().isEnabled` returns `false` on this simulator runtime and Safari cannot display QuickType password/OTP bar suggestions. The live Safari smoke run used the simulator-only env flag `DEADBOLT_SIM_AUTOFILL_FORCE_ENABLED=1` (compiled out on `iphoneos`) and invoked `DeadboltAutoFill` through the keyboard Passwords button. QuickType suggestions, live Safari OTP fill, and disabled-AutoFill cleanup must be verified on a physical iPhone.
- **Physical iPhone verification:** Real Secure Enclave `.biometryCurrentSet` Keychain invalidation on biometric re-enrollment, Data Protection class A under device lock, and in-process extension memory on large vaults remain untested on hardware.
- **Passkeys:** Intentionally omitted for build 4.
