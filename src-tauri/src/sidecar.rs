//! Python sidecar lifecycle + JSON-RPC framing over stdio.
//!
//! One JSON object per line both ways. Requests carry a numeric id; the
//! reader thread routes responses by id and forwards everything else as a
//! `sidecar-event` to the webview.

use serde_json::Value;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

pub struct Sidecar {
    child: Mutex<Option<Child>>,
    stdin: Arc<Mutex<Option<std::process::ChildStdin>>>,
    pending: Arc<Mutex<HashMap<u64, mpsc::Sender<Value>>>>,
    seq: AtomicU64,
}

impl Sidecar {
    pub fn spawn(app: &tauri::AppHandle) -> Result<Self, String> {
        let mut cmd = sidecar_command()?;
        // Pin the data dir to the exe's own folder and spawn there —
        // without this the sidecar inherits the launch cwd and its
        // accounts/db land in a random directory while the UI shows
        // nothing (Paths() resolves relative paths from cwd).
        if let Ok(exe) = std::env::current_exe() {
            if let Some(dir) = exe.parent() {
                cmd.current_dir(dir);
                let has_home = cmd
                    .get_args()
                    .any(|a| a == std::ffi::OsStr::new("--home"));
                if !has_home {
                    cmd.arg("--home").arg(dir);
                }
            }
        }
        cmd.stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());

        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        }

        let mut child = cmd.spawn().map_err(|e| format!("spawn sidecar: {e}"))?;
        let stdin = child.stdin.take().ok_or("no stdin pipe")?;
        let stdout = child.stdout.take().ok_or("no stdout pipe")?;

        let pending: Arc<Mutex<HashMap<u64, mpsc::Sender<Value>>>> = Arc::new(Mutex::new(HashMap::new()));
        let pending_reader = Arc::clone(&pending);
        let app_handle = app.clone();

        std::thread::spawn(move || {
            let reader = BufReader::new(stdout);
            for line in reader.lines() {
                let Ok(line) = line else { break };
                let trimmed = line.trim();
                if trimmed.is_empty() {
                    continue;
                }
                let Ok(json) = serde_json::from_str::<Value>(trimmed) else {
                    continue;
                };
                if let Some(id) = json.get("id").and_then(Value::as_u64) {
                    // response — hand to the waiting caller if any
                    let sender = pending_reader.lock().ok().and_then(|mut p| p.remove(&id));
                    if let Some(tx) = sender {
                        let _ = tx.send(json);
                    }
                } else {
                    // notification — forward to webview
                    let _ = app_handle.emit("sidecar-event", &json);
                }
            }
            // sidecar stdout closed — process died
            let _ = app_handle.emit(
                "sidecar-event",
                serde_json::json!({"event": "sidecar_died", "data": {}}),
            );
        });

        Ok(Self {
            child: Mutex::new(Some(child)),
            stdin: Arc::new(Mutex::new(Some(stdin))),
            pending,
            seq: AtomicU64::new(1),
        })
    }

    /// Synchronous JSON-RPC call with a 120 s timeout.
    pub fn call(&self, method: &str, params: Value) -> Result<Value, String> {
        let id = self.seq.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = mpsc::channel::<Value>();
        self.pending
            .lock()
            .map_err(|e| e.to_string())?
            .insert(id, tx);

        let msg = serde_json::json!({"id": id, "method": method, "params": params});
        let line = serde_json::to_string(&msg).map_err(|e| e.to_string())? + "\n";

        {
            let mut guard = self.stdin.lock().map_err(|e| e.to_string())?;
            let stdin = guard.as_mut().ok_or("sidecar stdin closed")?;
            stdin
                .write_all(line.as_bytes())
                .and_then(|_| stdin.flush())
                .map_err(|e| format!("write to sidecar: {e}"))?;
        }

        match rx.recv_timeout(Duration::from_secs(120)) {
            Ok(resp) => Ok(resp),
            Err(_) => {
                if let Ok(mut p) = self.pending.lock() {
                    p.remove(&id);
                }
                Err("sidecar rpc timeout".into())
            }
        }
    }

    pub fn shutdown(&self) {
        let _ = self.call("shutdown", serde_json::json!({}));
        if let Ok(mut guard) = self.child.lock() {
            if let Some(mut child) = guard.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}

/// Resolve how to start the python sidecar:
/// 1. frozen `yangmao-tg-rpc.exe` sitting next to the app exe (release bundle)
/// 2. `python -u -m yangmao_tg_tray.rpc` from the dev venv / system python
fn sidecar_command() -> Result<Command, String> {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let frozen = dir.join("yangmao-tg-rpc.exe");
            if frozen.exists() {
                return Ok(Command::new(frozen));
            }
        }
    }
    // dev fallback: system python with the package importable.
    // `python -m <module> --home <dir>` — args appended after module path
    // are forwarded to the module, which handles --home.
    for py in ["python", "python3", "py"] {
        let mut cmd = Command::new(py);
        cmd.args(["-u", "-m", "yangmao_tg_tray.rpc"]);
        // probe spawnability cheaply: presence on PATH is enough to try
        if which_exists(py) {
            return Ok(cmd);
        }
    }
    Err("no python interpreter found for sidecar".into())
}

fn which_exists(prog: &str) -> bool {
    Command::new(prog)
        .arg("--version")
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

use tauri::Emitter;
