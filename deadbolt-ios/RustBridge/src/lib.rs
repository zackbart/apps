use std::ffi::{CStr, CString, c_char};
use std::os::unix::net::UnixStream;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use deadbolt_client::paths::Paths;

const READY_TIMEOUT: Duration = Duration::from_secs(10);

static DAEMON: OnceLock<Result<PathBuf, String>> = OnceLock::new();
static EXITED: Mutex<Option<String>> = Mutex::new(None);

fn path_arg(value: *const c_char, name: &str) -> Result<PathBuf, String> {
    if value.is_null() {
        return Err(format!("{name} is missing"));
    }
    let text = unsafe { CStr::from_ptr(value) }
        .to_str()
        .map_err(|_| format!("{name} is not UTF-8"))?;
    if text.is_empty() {
        return Err(format!("{name} is empty"));
    }
    Ok(PathBuf::from(text))
}

fn paths(data: PathBuf, runtime: PathBuf, state: PathBuf) -> Paths {
    Paths {
        data,
        config: state.join("config.toml"),
        socket: runtime.join("daemon.sock"),
        lock: runtime.join("daemon.lock"),
        log: state.join("daemon.log"),
    }
}

fn spawn(paths: Paths) -> Result<PathBuf, String> {
    let socket = paths.socket.clone();
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(4)
        .thread_name("deadbolt-daemon")
        .enable_all()
        .build()
        .map_err(|e| format!("starting the daemon runtime: {e}"))?;
    std::thread::Builder::new()
        .name("deadbolt-daemon".into())
        .spawn(move || {
            let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                runtime.block_on(deadbolt_cli::serve(paths, false))
            }));
            let message = match outcome {
                Ok(Ok(())) => "the daemon stopped".to_owned(),
                Ok(Err(error)) => format!("{error:#}"),
                Err(_) => "the daemon panicked".to_owned(),
            };
            *EXITED.lock().unwrap_or_else(|e| e.into_inner()) = Some(message);
        })
        .map_err(|e| format!("starting the daemon thread: {e}"))?;
    let deadline = Instant::now() + READY_TIMEOUT;
    loop {
        if UnixStream::connect(&socket).is_ok() {
            return Ok(socket);
        }
        if let Some(message) = EXITED.lock().unwrap_or_else(|e| e.into_inner()).clone() {
            return Err(message);
        }
        if Instant::now() >= deadline {
            return Err("the daemon did not start in time".to_owned());
        }
        std::thread::sleep(Duration::from_millis(20));
    }
}

fn into_c(message: String) -> *mut c_char {
    CString::new(message.replace('\0', " "))
        .map(CString::into_raw)
        .unwrap_or(std::ptr::null_mut())
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn deadbolt_start(
    data_dir: *const c_char,
    runtime_dir: *const c_char,
    state_dir: *const c_char,
) -> *mut c_char {
    let started = DAEMON.get_or_init(|| {
        let data = path_arg(data_dir, "data_dir")?;
        let runtime = path_arg(runtime_dir, "runtime_dir")?;
        let state = path_arg(state_dir, "state_dir")?;
        std::panic::catch_unwind(|| spawn(paths(data, runtime, state)))
            .unwrap_or_else(|_| Err("the daemon panicked while starting".to_owned()))
    });
    match started {
        Ok(_) => match EXITED.lock().unwrap_or_else(|e| e.into_inner()).clone() {
            Some(message) => into_c(message),
            None => std::ptr::null_mut(),
        },
        Err(message) => into_c(message.clone()),
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn deadbolt_exit_reason() -> *mut c_char {
    match EXITED.lock().unwrap_or_else(|e| e.into_inner()).clone() {
        Some(message) => into_c(message),
        None => std::ptr::null_mut(),
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn deadbolt_pairing_code() -> *mut c_char {
    deadbolt_net::PairingCode::generate()
        .map(|code| into_c(code.to_string()))
        .unwrap_or(std::ptr::null_mut())
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn deadbolt_free(message: *mut c_char) {
    if !message.is_null() {
        drop(unsafe { CString::from_raw(message) });
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn deadbolt_protocol_version() -> u32 {
    deadbolt_proto::DAEMON_PROTOCOL_VERSION
}
