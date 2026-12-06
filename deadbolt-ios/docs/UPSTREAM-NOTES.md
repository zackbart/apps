# Engine and upstream notes

These are problems found in the December 2026 lifecycle, crash and security reviews that the app can't fix by itself. The app works around each one where it can. Engine paths are under `vendor/deadbolt/crates` at `86f1e5b`.

## Lock releases file locks late

`Daemon::close_session` (`cli/src/daemon.rs`) awaits `session.node.shutdown()` before it drops the store, and the store holds the writer lock on `Vault/device/LOCK` and each `Vault/v/<id>/LOCK`. In the simulator, the three App Group locks stayed held for about four seconds after a background lock, almost all of it iroh shutdown. iOS kills a suspended app that still holds a lock in a shared container (`RUNNINGBOARD 0xdead10cc`, the build 3 crash).

The store now lives in the app's private container, where held locks don't get the app killed, and the app still locks inside a background task and waits for the reply, so the order only costs background time. Upstream fix: drop the store (and with it the writer locks) before shutting the node down, or run the two concurrently.

## Pairing can't outlive the session

On a set-up device, `pairing::join` listens on the session's node, so any lock ends the join. Releasing the writer locks while keeping the node (what an iOS app needs to survive suspension) would mean `Unlocked` reopening its `VaultDir`s on demand, which touches every store path. The app instead keeps the session alive for a 20-second grace period while a pairing is live, then locks and shows a "get a new code" state.

Upstream options, smallest first: a pairing node separate from the session node (as the not-set-up path already uses), or a "park" mode that drops every writer lock and keeps keys and the node.

## Several codes per join

The local patch adds an optional `code` to `join` so the app can hand out several codes before listening on each in turn (Join Several Vaults). The engine allows one pairing per device (`daemon.pairing`), and `approve` takes one code. Upstream candidates:

- `join --count N`: the daemon makes N codes, emits them, then listens on each in order. This is the local patch in a form that keeps code generation inside the daemon.
- Multi-vault pairing: one SPAKE2 session whose offer lists several vaults, with a consent signature per vault. It needs a new pairing protocol version and a security review.

## Recovery kits are cleared before the client shows them

`connection.rs` clears the persisted kits once the unlock reply is written (`delivered_kits`). If the app dies before the sheet appears, the kit is gone and the next unlock can't show it again. The app now keeps kits in memory until Done, hides them while locked and shows them again after unlock, but a process kill still loses them. Upstream fix: keep kits encrypted until the client acknowledges each vault id (a `kit-ack` command), and redeliver unacknowledged kits on unlock.

## Setup and the first vault are two requests

`setup` commits the device before `vault-create` runs. If the second request fails or the app dies in between, the device is set up with no vault. The app now reconciles status, opens the empty browser and says to create the vault from Manage Vaults. Upstream fix: let `setup` take an optional first vault and return its kit in the same reply.

## Protected data

The app's vault and state files use complete protection, so they are unreadable about 10 seconds after the device locks. The engine writes during lock (`settle_activity`), sync and health checks, and it treats a protected-data failure like any I/O error. The app locks as soon as protected data is about to become unavailable, but an engine that knew about it could skip or defer those writes instead of logging failures. Upstream fix: a "storage unavailable" state that pauses background writers and fails requests with a clear error.

## Migration memory

The v1 migration (`daemon/migrate_v1.rs`, `migrate_v1/store.rs`, `migrate_v1/build.rs`) holds the decrypted log, decoded entries, replayed state and v2 write batches at once, then reopens the store to verify. A large history can exceed an iPhone's memory limit; a kill before cutover leaves v1 in place, so the next unlock tries again and dies again. Upstream fix: stream the replay, write bounded batches, and emit progress events so a slow upgrade looks different from a hung unlock.

## Readiness and configuration

- `serve` binds the socket before it reaches its accept loop. The bridge now waits for a `status` reply rather than a successful connect.
- The update check is off on iOS only because the build has no channel. The bridge used to `set_var("DEADBOLT_NO_UPDATE_CHECK")` after the app was multithreaded, which is undefined behavior; it no longer does. A config field for the opt-out would make this explicit.
- A panic on the daemon thread now ends with a recorded exit reason (`deadbolt_exit_reason`). The daemon can't be restarted in-process because the runtime is started once; the app tells the person to reopen it.
