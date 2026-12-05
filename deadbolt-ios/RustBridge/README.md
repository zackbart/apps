# Deadbolt iOS bridge

A static library that runs upstream Deadbolt's daemon inside the app process. Swift then speaks the daemon's own protocol (`crates/proto`, version 38) over a Unix socket, the same way `deadbolt-ui` and the `deadbolt` CLI do.

```c
char *deadbolt_start(const char *data_dir, const char *runtime_dir, const char *state_dir);
void deadbolt_free(char *message);
unsigned int deadbolt_protocol_version(void);
```

`deadbolt_start` starts the daemon once per process and returns `NULL` when `runtime_dir/daemon.sock` accepts connections, or an error message for `deadbolt_free`. Later calls report the first result. `data_dir` holds the vaults (`device/`, `v/<vault>/`), `state_dir` holds `config.toml` and logs, and `runtime_dir` holds the socket and daemon lock; the socket path must stay under 104 bytes.

Each request is one JSON line, `{"v":38,"cmd":"<kebab-case command>",...fields}`, answered by `{"type":"ok","reply":{...}}` or `{"type":"error","code":"...","message":"..."}`. `join` first streams `{"type":"event","event":{"event":"code",...}}` and `{"event":"joined",...}` and reads an answer line; `watch` streams `{"type":"change",...}` until the client hangs up. See `vendor/deadbolt/crates/proto/src/daemon/command.rs` and `wire.rs`.

Build with `scripts/build-rust.sh [all|iphoneos|iphonesimulator]`. Archives land in `lib/<sdk>/libdeadbolt_ios.a`; link Security, SystemConfiguration, Network, z and iconv.
