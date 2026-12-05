# Deadbolt iOS

Keep `MARKETING_VERSION` at `1.0` and bump only `CURRENT_PROJECT_VERSION` unless Zack changes this policy.

Team Cursor Kittens (`F2J8ZU2NQJ`), App Store Connect app `6835505284`; `scripts/asc.sh` selects the Cursor Kittens ASC profile. Upload to TestFlight only when Zack asks.

The engine is upstream Deadbolt's daemon, run in-process. Change upstream behavior only through `RustBridge/patches/`, keep that set small, and record every patch in `RustBridge/PROVENANCE.md`. When bumping the pin, update `scripts/bootstrap-deadbolt.sh`, `DEADBOLT_ENGINE_REVISION` in `project.yml`, `RustBridge/Cargo.lock` (start from upstream's) and `docs/UPSTREAM-V2.md`.

Use runbp for builds and simulator checks, one simulator at a time, closed when done. For pairing tests use a throwaway desktop daemon built from `vendor/deadbolt` with its own `DEADBOLT_HOME`, never the Mac's real store or its signed `deadbolt` binary (a signed daemon binds the real App Group AutoFill socket). Never commit vault data, recovery kits, signing keys, ASC credentials or build artifacts.
