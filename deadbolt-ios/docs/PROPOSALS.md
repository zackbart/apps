# Proposals waiting on Zack

None of these are implemented. Each needs a yes before anyone changes it.

## Daemon socket and lock file (done, recorded here for history)

Moved in this branch with Zack's OK: `daemon.lock` and `daemon.sock` now live in the app's private `tmp/run-app` (written as `/var/mobile/...` on a device to stay under the 103-byte socket limit), not in the App Group. Nothing else connects to the socket: the AutoFill extension being built separately reads exported packs from the App Group's `AutoFill/` folder. On launch, the app removes the old `run-app` directory from the App Group.

## Entitlements, App Group and Keychain group

Keep all three as they are: the AutoFill credential-provider entitlement, `group.dev.zackbart.deadbolt` and `F2J8ZU2NQJ.dev.zackbart.deadbolt.shared`. The AutoFill extension needs them, and build 2's data and Keychain items depend on the group names. The earlier idea of dropping the spare AutoFill entitlement is withdrawn.

Third-party keyboards are now refused in code (`application(_:shouldAllowExtensionPointIdentifier:)`), which needs no entitlement.

## Build from freshly verified source

`scripts/bootstrap-deadbolt.sh` reuses `vendor/deadbolt` when its HEAD matches the pin and only checks that the patch reverses cleanly. Edits elsewhere in the tree would survive into a build, and `scripts/build-rust.sh` decides freshness from file times, so a stale archive can ship.

Proposal:

1. Bootstrap fails unless `git -C vendor/deadbolt status --porcelain` lists exactly the files the patch touches and `git diff` equals the patch byte for byte. Otherwise it resets the tree and reapplies.
2. Release archives (`run.sh build --archive`) bootstrap into a fresh clone under the build directory, fetched by the pinned commit hash, and build the Rust archive there with `cargo build --locked`.
3. `build-rust.sh` records a hash of `Cargo.lock`, `RustBridge/src`, the patch set and the pin next to each archive and rebuilds when it differs, instead of comparing file times.
4. The archive step prints the engine revision, patch hash and archive hashes into the build log and the validation record.

## Retiring the v1 store backup

The v1 migration renames `Vault/store.redb` to `store.redb.v1.bak`, or to `store.redb.v1.bak.1`, `.2`… when one already exists (`migrate_v1.rs`, `BACKUP_FILE`), and never deletes it. The backup opens with the old master password, so it keeps every pre-upgrade secret readable to anyone who later learns that password, even after the vault's passphrase changes.

Proposal, without deleting anything until Zack approves:

1. After a successful v2 unlock, the app checks for both the unnumbered and numbered backups.
2. Settings shows "Remove old engine backup" once all of these hold: the v2 store has unlocked at least three times, every migrated vault's recovery kit was confirmed with Done, and the newest backup is at least 14 days old.
3. Removing asks for the passphrase, verifies it, then deletes every `store.redb.v1.bak*` file in `Vault/`. The app never deletes them on its own.
4. A later build can make removal automatic after a longer period (90 days), announced in the release notes first.
