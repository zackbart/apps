# Sources

The engine is https://github.com/anomalyco/deadbolt at `86f1e5b6dd9be643c8ceb1c6d41709382287ba5c` (dev, December 5, 2026), MIT licensed (its `LICENSE`; the workspace manifest still reads `UNLICENSED`). `scripts/bootstrap-deadbolt.sh` checks it out into `vendor/deadbolt` and applies the patch below.

`Cargo.lock` starts from upstream's lock at that revision, so shared dependencies resolve to the versions upstream tests.

## Local changes

`patches/deadbolt-ios.patch` touches four upstream files:

- `crates/cli/Cargo.toml`, `crates/cli/src/main.rs`: a library target with the same root as the `deadbolt` binary, re-exporting `daemon::serve`.
- `crates/os/src/net.rs`, `crates/client/src/peer.rs`: read the connecting process's uid with `LOCAL_PEERCRED` on iOS as on macOS. Upstream only implements it for macOS and Linux, and the daemon closes every connection whose peer it can't identify.

`patches/netdev` is crates.io netdev 0.46.3 and `patches/netwatch` is crates.io netwatch 0.19.3, each with its original licenses, applied as Cargo patches because their Darwin routing code references libc items that exist only on macOS:

- netdev `src/os/darwin/ipv6_addr_flags.rs`: on iOS, report IPv6 address flags as unknown (libc has `in6_ifreq` only on macOS).
- netwatch `build.rs`: keep iOS out of the BSD routing-socket alias.
- netwatch `src/interfaces.rs`, `src/interfaces/ios.rs`, `src/interfaces/netdev_impl.rs`: enumerate interfaces and the default route through netdev on iOS.
- netwatch `src/netmon.rs`, `src/netmon/actor.rs`, `src/netmon/ios.rs`: poll interface state every five seconds while the node runs and notify iroh on change.

Crypto, pairing, QUIC, relays and the sync protocol are upstream's.
