// Desktop shell for sondergraph.
//
// A remote workspace uses only the hosted HTTPS origin. A local workspace starts the
// bundled ASP.NET sidecar and waits for its loopback address.
//
// Why a sidecar rather than in-process hosting: the backend is .NET and this shell is Rust,
// so they cannot share a process. The seam between them is HTTP, which is the same seam the
// browser version uses (ADR 0001, ADR 0002).
//
// The sidecar is the API SERVER, never the CLI. Shelling out to `sg` and parsing its console
// output is the failure mode ADR 0001 rejects.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::{BufRead, BufReader};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant};

use serde::Deserialize;
use tauri::menu::{Menu, MenuItem};
use tauri::{AppHandle, Manager, RunEvent, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

/// Port used in development, so the window has a stable address.
///
/// A release build deliberately uses an ephemeral port: the kernel picks a free one, which
/// avoids colliding with anything else the user is running. During development a fixed port
/// is more useful than collision-avoidance, because it means the same URL works in a browser,
/// in curl, and after a reload - and can be hard-coded in the dev config below.
#[cfg(debug_assertions)]
const DEV_PORT: u16 = 15190;

/// How long to wait for the backend to report a listening port.
///
/// Generous because a cold start of a self-contained .NET binary reads ~80 MB from disk,
/// and a first run may be scanned by antivirus. Ten seconds is well beyond a healthy start
/// on any machine, so reaching it means something is genuinely wrong.
const READY_TIMEOUT: Duration = Duration::from_secs(if cfg!(feature = "live") { 90 } else { 10 });

/// One line of the backend's stdout handshake.
#[derive(Debug, Deserialize)]
#[serde(tag = "event")]
enum HandshakeEvent {
    #[serde(rename = "server.listening")]
    Listening {
        addr: String,
        pid: u32,
        protocol: u32,
    },

    #[serde(rename = "server.ready")]
    #[serde(rename_all = "camelCase")]
    Ready {
        url: String,
        workspace_ok: bool,
        workspace_error: Option<String>,
    },

    #[serde(rename = "server.error")]
    Error { code: String, message: String },
}

/// The running backend, kept so it can be killed on exit.
struct Backend {
    child: Mutex<Option<Child>>,
}

impl Backend {
    /// Terminates the sidecar and waits for it to actually die.
    ///
    /// Waiting matters: returning immediately would let this process exit while the child
    /// is still shutting down, and on some platforms the child then survives. The classic
    /// symptom of getting this wrong is a stray `sondergraph-server` holding a port after
    /// every launch, and users eventually accumulating dozens of them.
    fn shutdown(&self) {
        if let Ok(mut guard) = self.child.lock() {
            if let Some(mut child) = guard.take() {
                log_line(&format!("stopping backend (pid {})", child.id()));

                // The live supervisor owns Vite and dotnet watch. Closing the pipe asks it
                // to clean up both, including on a sudden exit of this window.
                if cfg!(feature = "live") {
                    drop(child.stdin.take());
                } else {
                    let _ = child.kill();
                }

                // Bound the wait so a wedged backend cannot hang the shutdown forever.
                let deadline = Instant::now() + Duration::from_secs(5);
                loop {
                    match child.try_wait() {
                        Ok(Some(_)) => break,
                        Ok(None) if Instant::now() < deadline => {
                            thread::sleep(Duration::from_millis(50));
                        }
                        _ => break,
                    }
                }

                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}

fn log_line(message: &str) {
    // stderr rather than stdout: when launched from a terminal, stdout may be piped.
    eprintln!("[sondergraph] {message}");
}

/// Resolves the sidecar binary that Tauri placed next to this executable.
///
/// Tauri's `externalBin` copies bundled binaries beside the main executable and STRIPS the
/// `-<target-triple>` suffix, so the runtime name is plain `sondergraph-server`, while the
/// source file in `desktop/binaries/` must be `sondergraph-server-<triple>`.
fn sidecar_path() -> std::path::PathBuf {
    let exe = std::env::current_exe().expect("cannot resolve the current executable");
    let dir = exe.parent().expect("executable has no parent directory");

    let name = if cfg!(windows) {
        "sondergraph-server.exe"
    } else {
        "sondergraph-server"
    };

    dir.join(name)
}

/// Locates the built web UI in the repository, for development.
///
/// Walks up from this executable looking for `src/Sondergraph.Api/wwwroot`, which is where
/// `vite build` writes. Returns None when the UI has not been built, so the caller can warn
/// with the exact command rather than showing a blank window.
#[cfg(debug_assertions)]
fn dev_web_root() -> Option<std::path::PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let mut directory = exe.parent()?;

    // target/debug -> target -> src-tauri -> desktop -> repo root.
    for _ in 0..6 {
        let candidate = directory
            .join("src")
            .join("Sondergraph.Api")
            .join("wwwroot");

        if candidate.join("index.html").exists() {
            return Some(candidate);
        }

        directory = directory.parent()?;
    }

    None
}

/// Warns when the sidecar is older than the API source it was published from.
///
/// The sidecar and this shell are built separately, so a backend change is invisible until
/// `build-sidecar.sh` is re-run. That produced a genuinely confusing failure: the shell passed
/// `--port 15190`, a stale binary ignored the unknown flag and bound an ephemeral port, and
/// the window pointed at nothing. A warning at startup is cheaper than that debugging session.
#[cfg(debug_assertions)]
fn warn_if_sidecar_stale(sidecar: &std::path::Path) {
    let Some(web_root) = dev_web_root() else {
        return;
    };

    // <repo>/src/Sondergraph.Api/wwwroot -> <repo>/src/Sondergraph.Api
    let Some(api_dir) = web_root.parent() else {
        return;
    };
    let Ok(sidecar_modified) = sidecar.metadata().and_then(|m| m.modified()) else {
        return;
    };

    // The newest .cs directly in the API project is a good proxy for "the source changed".
    let mut newest_source: Option<std::time::SystemTime> = None;

    let Ok(entries) = std::fs::read_dir(api_dir) else {
        return;
    };

    for entry in entries.flatten() {
        let path = entry.path();

        if path.extension().and_then(|e| e.to_str()) != Some("cs") {
            continue;
        }

        let Ok(modified) = entry.metadata().and_then(|m| m.modified()) else {
            continue;
        };

        if newest_source.is_none_or(|current| modified > current) {
            newest_source = Some(modified);
        }
    }

    if let Some(newest) = newest_source {
        if newest > sidecar_modified {
            log_line("warning: the sidecar is older than the API source.");
            log_line(
                "warning: re-run desktop/build-sidecar.sh, or the backend may ignore new flags.",
            );
        }
    }
}

/// Starts the backend and returns it along with where to point the webview.
///
/// Only the bundled path is implemented. The Tauri shell plugin's `<dev>` fallback was
/// removed deliberately: its spawned process is owned by the plugin, not by us, so it
/// cannot go through the same kill path. Shipping a launcher that half-supervises its
/// backend is how orphaned servers happen, so the copy step is mandatory instead (see
/// `build-sidecar.sh`).
fn start_backend(
    resources: &std::path::Path,
    folder: &std::path::Path,
    recent_file: &std::path::Path,
) -> Result<(Child, String), String> {
    if cfg!(feature = "live") {
        let web = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../web");
        let mut command = Command::new("node");
        command.env("SONDERGRAPH_RECENT_FILE", recent_file);
        command.current_dir(web).arg("desktop.mjs").arg(folder).stdin(Stdio::piped());
        return launch(command);
    }
    let path = sidecar_path();

    if !path.exists() {
        return Err(format!(
            "the server component is missing.\n\nExpected it at:\n  {}\n\n             Publish it with desktop/build-sidecar.sh before building the desktop app.",
            path.display()
        ));
    }

    log_line(&format!("starting sidecar at {}", path.display()));

    #[cfg(debug_assertions)]
    warn_if_sidecar_stale(&path);

    let mut command = Command::new(&path);
    command.env("SONDERGRAPH_RECENT_FILE", recent_file);
    command
        .arg("--handshake")
        .arg("--desktop-workspace")
        .arg(folder);

    // On macOS and Linux the resource directory can differ from the executable directory.
    let web_root = resources.join("wwwroot");
    #[cfg(debug_assertions)]
    let web_root = dev_web_root().unwrap_or(web_root);
    if !web_root.join("index.html").is_file() {
        return Err("Web UI missing. Rebuild the desktop package with its wwwroot folder.".into());
    }
    // Windows packages wwwroot beside the sidecar. Use .NET's own base directory
    // there: Tauri returns a verbatim Windows path, which breaks nested asset URLs.
    #[cfg(any(not(windows), debug_assertions))]
    command.arg("--web-root").arg(web_root);

    #[cfg(debug_assertions)]
    command.arg("--port").arg(DEV_PORT.to_string());

    launch(command)
}

fn launch(mut command: Command) -> Result<(Child, String), String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    let mut child = command
        .stdout(Stdio::piped())
        // Inherit stderr so backend warnings reach the terminal when launched from one,
        // instead of vanishing into a pipe nobody reads.
        .stderr(Stdio::inherit())
        .spawn()
        .map_err(|e| format!("could not start the server: {e}"))?;

    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "the server produced no stdout to read the handshake from".to_string())?;

    // Keep draining stdout after readiness. Closing the pipe at the first ready
    // message loses backend diagnostics and can leave a writer with a broken pipe.
    let (sender, receiver) = std::sync::mpsc::channel();
    thread::spawn(move || {
        let mut reader = BufReader::new(stdout);
        let _ = sender.send(read_handshake(&mut reader));
        for line in reader.lines().map_while(Result::ok) {
            if checking_local() || cfg!(feature = "live") {
                log_line(&line);
            }
        }
    });
    let result = receiver.recv_timeout(READY_TIMEOUT).unwrap_or_else(|_| {
        Err(format!("The backend did not report a ready state within {} seconds.", READY_TIMEOUT.as_secs()))
    });
    match result {
        Ok(url) => Ok((child, url)),
        Err(e) => {
            // Do not leak a half-started backend if the handshake fails.
            if cfg!(feature = "live") {
                drop(child.stdin.take());
            } else {
                let _ = child.kill();
            }
            let _ = child.wait();
            Err(e)
        }
    }
}

/// Reads handshake lines from a child process's stdout.
fn read_handshake(reader: impl BufRead) -> Result<String, String> {
    for line in reader.lines() {
        let Ok(line) = line else { continue };

        if let Some(result) = interpret(&line)? {
            return Ok(result);
        }
    }

    Err("the backend exited before reporting a ready state".into())
}

/// Interprets one handshake line.
///
/// Returns `Ok(None)` for lines that are not handshake events (the backend may also log
/// there), and `Err` for a reported failure so the caller can show it verbatim.
fn interpret(line: &str) -> Result<Option<String>, String> {
    let trimmed = line.trim();

    if !trimmed.starts_with('{') {
        // Not JSON: backend logging. Show it so a failure is diagnosable.
        log_line(trimmed);
        return Ok(None);
    }

    let event: HandshakeEvent = match serde_json::from_str(trimmed) {
        Ok(event) => event,
        Err(_) => return Ok(None),
    };

    match event {
        HandshakeEvent::Listening {
            addr,
            pid,
            protocol,
        } => {
            log_line(&format!(
                "backend listening on {addr} (pid {pid}, protocol {protocol})"
            ));
            Ok(None)
        }

        HandshakeEvent::Ready {
            url,
            workspace_ok,
            workspace_error,
        } => {
            if !workspace_ok {
                return Err(workspace_error.unwrap_or_else(|| "Cannot open this workspace.".into()));
            }
            log_line(&format!("backend ready at {url}"));
            Ok(Some(url))
        }

        HandshakeEvent::Error { code, message } => {
            Err(format!("the backend failed to start ({code}): {message}"))
        }
    }
}

/// Installs handlers so the backend is killed even on an abrupt signal.
///
/// Tauri's `RunEvent::Exit` covers a normal window close, but SIGTERM or SIGINT bypasses the
/// run loop entirely - which is how a desktop shell is usually terminated (the session
/// manager, a terminal Ctrl-C, or a package upgrade). Without this the sidecar is orphaned
/// and keeps holding its port. This was observed happening before it was added.
#[cfg(unix)]
fn install_signal_handlers(backend: std::sync::Arc<Backend>) {
    // Only async-signal-safe work is permitted inside a handler, so it just records that a
    // signal arrived; a thread does the actual shutdown.
    static SIGNALLED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

    extern "C" fn on_signal(_signal: libc::c_int) {
        SIGNALLED.store(true, std::sync::atomic::Ordering::SeqCst);
    }

    unsafe {
        libc::signal(libc::SIGTERM, on_signal as *const () as libc::sighandler_t);
        libc::signal(libc::SIGINT, on_signal as *const () as libc::sighandler_t);
        libc::signal(libc::SIGHUP, on_signal as *const () as libc::sighandler_t);
    }

    thread::spawn(move || loop {
        if SIGNALLED.load(std::sync::atomic::Ordering::SeqCst) {
            log_line("signal received; shutting down the backend");
            backend.shutdown();
            std::process::exit(0);
        }

        thread::sleep(Duration::from_millis(200));
    });
}

#[cfg(not(unix))]
fn install_signal_handlers(_backend: std::sync::Arc<Backend>) {
    // On Windows the console control handler and job object cover this; Tauri's runtime
    // exits through the normal path.
}

// The workspace may be remote. Only hand browser URLs to the OS, never local
// files, app protocols, credentials or the embedded launcher's origin.
fn browser_link(url: &tauri::Url) -> bool {
    matches!(url.scheme(), "https" | "http")
        && url.host_str().is_some_and(|host| !matches!(host, "tauri.localhost" | "ipc.localhost"))
        && url.username().is_empty()
        && url.password().is_none()
}

fn server_origin(address: &str) -> Result<tauri::Url, String> {
    let invalid = "Enter an HTTPS server or a Sondergraph workspace address.";
    let url = tauri::Url::parse(address).map_err(|_| invalid)?;
    let path = url.path().trim_end_matches('/');
    let valid_path = matches!(path, "" | "/hub" | "/community") ||
        path.strip_prefix("/community/").or_else(|| path.strip_prefix("/workspace/"))
            .is_some_and(|slug| (3..=48).contains(&slug.len()) &&
                slug.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-'));
    if url.scheme() != "https"
        || url.host_str().is_none()
        || url.host_str() == Some("tauri.localhost")
        || !url.username().is_empty()
        || url.password().is_some()
        || !valid_path
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(invalid.into());
    }
    Ok(url)
}

fn checking_local() -> bool {
    std::env::args_os().any(|arg| arg == "--check-local")
}

fn recent_file(window: &WebviewWindow) -> Result<std::path::PathBuf, String> {
    if window.label() != "launcher" {
        return Err("Only the launcher can manage the recent workspace.".into());
    }
    let dir = if checking_local() {
        std::path::PathBuf::from(std::env::var_os("SONDERGRAPH_WORKSPACE").ok_or("No test folder")?)
            .join("data/.sondergraph/cache")
    } else {
        window.path().app_local_data_dir().map_err(|e| e.to_string())?
    };
    if !checking_local() && !dir.exists() {
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    }
    Ok(dir.join("last-workspace.txt"))
}

#[tauri::command]
fn recent_workspace(window: WebviewWindow, forget: bool) -> Result<Option<String>, String> {
    let file = recent_file(&window)?;
    if forget && file.is_file() {
        std::fs::remove_file(&file).map_err(|e| e.to_string())?;
    }
    Ok(std::fs::read_to_string(file).ok())
}

async fn choose_folder(window: &WebviewWindow, resume: bool) -> Result<Option<std::path::PathBuf>, String> {
    let recent = std::fs::read_to_string(recent_file(window)?).ok().map(std::path::PathBuf::from);
    if resume {
        return recent.filter(|path| path.is_absolute() && path.join("data/.sondergraph").is_dir())
            .map(Some).ok_or_else(|| "This workspace is unavailable. Choose a local folder.".into());
    }
    // The hidden terminal check supplies a test directory instead of opening Explorer.
    if checking_local() {
        return std::env::var_os("SONDERGRAPH_WORKSPACE")
            .map(std::path::PathBuf::from)
            .map(Some)
            .ok_or_else(|| "Set SONDERGRAPH_WORKSPACE to a test folder for --check-local.".into());
    }

    let mut dialog = rfd::AsyncFileDialog::new()
        .set_parent(window)
        .set_title("Choose a Sondergraph workspace or empty folder");
    if let Some(path) = recent.filter(|p| p.is_dir())
        .or_else(|| std::env::var_os("SONDERGRAPH_WORKSPACE").map(std::path::PathBuf::from)) {
        dialog = dialog.set_directory(path);
    }
    Ok(dialog
        .pick_folder()
        .await
        .map(|folder| folder.path().to_owned()))
}

// Keep this action native so it also works during sign-in and on network error pages.
fn workspace_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let back = MenuItem::with_id(
        app,
        "setup",
        "Exit workspace",
        true,
        Some("CmdOrCtrl+Shift+O"),
    )?;
    #[cfg(not(target_os = "macos"))]
    return Menu::with_items(app, &[&back]);
    #[cfg(target_os = "macos")]
    {
        let menu = Menu::default(app)?;
        menu.append(&tauri::menu::Submenu::with_items(
            app,
            "Workspace",
            true,
            &[&back],
        )?)?;
        Ok(menu)
    }
}

fn back_to_setup(app: &AppHandle) -> tauri::Result<()> {
    let (Some(launcher), Some(main)) = (
        app.get_webview_window("launcher"),
        app.get_webview_window("main"),
    ) else {
        return Ok(());
    };
    if !checking_local() {
        launcher.show()?;
        launcher.set_focus()?;
    }
    // Destroy bypasses CloseRequested. A normal close of the workspace still quits.
    main.destroy()?;
    app.state::<std::sync::Arc<Backend>>().shutdown();
    log_line("returned to setup");
    if checking_local() {
        log_line("local check passed: workspace exit returned to setup");
        app.exit(0);
    }
    Ok(())
}

// Only the bundled launcher has this label. The application window has no capabilities.
// An async command avoids blocking the WebView2 event loop during window creation.
#[tauri::command]
async fn open_workspace(window: WebviewWindow, server: Option<String>, resume: Option<bool>) -> Result<(), String> {
    if window.label() != "launcher" {
        return Err("Only the launcher can open a workspace.".into());
    }

    let backend = window.state::<std::sync::Arc<Backend>>();
    let (url, title) = if let Some(address) = server {
        let url = server_origin(&address)?;
        let title = format!("sondergraph — {}", url.origin().ascii_serialization());
        (url, title)
    } else {
        let Some(folder) = choose_folder(&window, resume.unwrap_or(false)).await? else {
            return Ok(());
        };
        let resources = window.path().resource_dir().map_err(|e| e.to_string())?;
        let mut guard = backend.child.lock().map_err(|e| e.to_string())?;
        if guard.is_some() {
            return Err("The local server is already running.".into());
        }
        let (child, address) = start_backend(&resources, &folder, &recent_file(&window)?)?;
        *guard = Some(child);
        let url = tauri::Url::parse(&address).map_err(|e| e.to_string())?;
        (url, if cfg!(feature = "live") { "sondergraph — live development" } else { "sondergraph — local" }.into())
    };

    let origin = url.origin();
    let local_url = url.clone();
    let linked_origin = std::sync::Mutex::new(None);
    #[cfg(not(target_os = "macos"))]
    let remote = url.scheme() == "https";
    let app = window.app_handle().clone();
    let mut builder =
        WebviewWindowBuilder::new(window.app_handle(), "main", WebviewUrl::External(url))
            // Links targeting a new tab belong in the system browser. Keep the
            // workspace in place and don't give its page access to native IPC.
            .on_new_window(|target, _| {
                if browser_link(&target) {
                    thread::spawn(move || {
                        match open::that(target.as_str()) {
                            Ok(()) => log_line("sent web link to the default browser"),
                            Err(_) => log_line("could not open web link in the default browser"),
                        }
                    });
                }
                tauri::webview::NewWindowResponse::Deny
            })
            // A single same-origin navigation signal keeps native IPC unavailable
            // to both the local UI and any remote server.
            .on_navigation(move |target| {
                // A trusted local workspace can open one HTTPS family site in this
                // same window. The remote origin cannot navigate to local APIs.
                if local_url.scheme() == "http" {
                    let Ok(mut linked) = linked_origin.lock() else { return false; };
                    if let Some(allowed) = linked.as_ref() {
                        if target.origin() != *allowed { return false; }
                        if target.path() == "/__sondergraph/back-to-setup" {
                            *linked = None;
                            let handle = app.clone();
                            let home = local_url.clone();
                            thread::spawn(move || {
                                if let Some(window) = handle.get_webview_window("main") {
                                    let _ = window.navigate(home);
                                }
                            });
                            return false;
                        }
                        return true;
                    }
                    if target.scheme() == "https" && server_origin(target.as_str()).is_ok() {
                        *linked = Some(target.origin());
                        return true;
                    }
                }
                if target.origin() != origin {
                    return false;
                }
                if target.path() == "/__sondergraph/back-to-setup" {
                    let handle = app.clone();
                    thread::spawn(move || {
                        if let Err(error) = back_to_setup(&handle) {
                            log_line(&error.to_string());
                        }
                    });
                    return false;
                }
                true
            })
            .initialization_script(r#"
              window.sondergraphDesktop = true;
              addEventListener('keydown', event => {
                if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.code === 'KeyO') {
                  event.preventDefault();
                  location.assign('/__sondergraph/back-to-setup');
                }
              });
            "#)
            .title(title)
            .inner_size(1180.0, 820.0)
            .min_inner_size(720.0, 480.0);
    #[cfg(not(target_os = "macos"))]
    if remote {
        builder = builder.menu(workspace_menu(window.app_handle()).map_err(|e| e.to_string())?);
    }
    if checking_local() {
        // The workspace button appears after the Svelte bundle has read /api/health.
        builder = builder
            .visible(false)
            .focused(false)
            .initialization_script(
                r#"
                const check = setInterval(() => {
                    const exit = document.querySelector('.workspace-actions .workspace-exit');
                    if (exit && document.querySelector('.workspace-btn') && document.styleSheets.length) {
                        clearInterval(check);
                        exit.click();
                    }
                }, 100);
            "#,
            );
    }
    if let Err(error) = builder.build() {
        backend.shutdown();
        return Err(error.to_string());
    }
    window.hide().map_err(|e| e.to_string())
}

fn main() {
    let backend = std::sync::Arc::new(Backend {
        child: Mutex::new(None),
    });
    install_signal_handlers(backend.clone());

    let builder = tauri::Builder::default();
    #[cfg(feature = "live")]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| {
        // Setup stays hidden while the workspace is open. Restore only the active view.
        if let Some(window) = app
            .get_webview_window("main")
            .or_else(|| app.get_webview_window("launcher"))
        {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
    }));

    let app = builder
        .manage(backend.clone())
        .invoke_handler(tauri::generate_handler![open_workspace, recent_workspace])
        .on_menu_event(|app, event| {
            if event.id() == "setup" {
                if let Err(error) = back_to_setup(app) {
                    log_line(&error.to_string());
                }
            }
        })
        .setup(|app| {
            #[cfg(target_os = "macos")]
            app.set_menu(workspace_menu(app.handle())?)?;
            let mut launcher = WebviewWindowBuilder::new(app, "launcher", WebviewUrl::App("index.html".into()))
                .on_navigation(|url| {
                    matches!(
                        (url.scheme(), url.host_str()),
                        ("tauri", Some("localhost")) | ("http" | "https", Some("tauri.localhost"))
                    )
                })
                .title(if cfg!(feature = "live") { "sondergraph — live development" } else { "sondergraph" })
                .inner_size(560.0, 680.0)
                .min_inner_size(400.0, 420.0)
                .center();
            if checking_local() {
                log_line("checking local startup in hidden windows");
                launcher = launcher.visible(false).focused(false).initialization_script(
                    "addEventListener('DOMContentLoaded', () => document.getElementById('local').click())"
                );
                let handle = app.handle().clone();
                thread::spawn(move || {
                    thread::sleep(READY_TIMEOUT + Duration::from_secs(15));
                    log_line("local check timed out before the workspace UI appeared");
                    handle.exit(1);
                });
            } else if cfg!(feature = "live") && std::env::args_os().any(|arg| arg == "--resume") {
                launcher = launcher.initialization_script("window.resumeLocalWorkspace = true");
            }
            launcher.build()?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("failed to build the sondergraph desktop shell");

    app.run(move |handle, event| match event {
        RunEvent::WindowEvent {
            label,
            event: tauri::WindowEvent::CloseRequested { .. },
            ..
        } if label == "main" => handle.exit(0),
        RunEvent::ExitRequested { .. } | RunEvent::Exit => backend.shutdown(),
        _ => {}
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn handshake_returns_real_loopback_address() {
        let lines = "log message\n{\"event\":\"server.ready\",\"url\":\"http://127.0.0.1:1234\",\"workspaceOk\":true}\n";
        assert_eq!(
            read_handshake(lines.as_bytes()).unwrap(),
            "http://127.0.0.1:1234"
        );
        assert!(read_handshake("".as_bytes()).is_err());
    }

    #[test]
    fn invalid_folder_reports_the_problem_to_setup() {
        let line = r#"{"event":"server.ready","url":"http://127.0.0.1:1234","workspaceOk":false,"workspaceError":"Choose another folder"}"#;
        assert_eq!(interpret(line).unwrap_err(), "Choose another folder");
    }

    #[test]
    fn browser_links_are_distinct_from_workspace_navigation() {
        for address in [
            "https://github.com/elibroftw/sondergraph",
            "https://wa.me/15550100000",
            "https://example.org/a?x=1&y=2#section",
            "http://example.org/",
        ] {
            assert!(browser_link(&tauri::Url::parse(address).unwrap()), "{address}");
        }
        for address in [
            "file:///C:/contacts.vcf",
            "about:blank",
            "data:text/html,test",
            "javascript:alert(1)",
            "custom:open",
            "https://user:secret@example.org/",
            "http://tauri.localhost/",
            "https://ipc.localhost/",
        ] {
            assert!(!browser_link(&tauri::Url::parse(address).unwrap()), "{address}");
        }
    }

    #[test]
    fn accepts_only_https_origins() {
        assert!(server_origin("https://contacts.example.org:8443/").is_ok());
        assert!(server_origin("https://sondergraph.lenerva.com/community/vasaikers/").is_ok());
        assert!(server_origin("https://sondergraph.lenerva.com/workspace/personal/").is_ok());
        for address in [
            "http://contacts.example.org",
            "https://user:secret@contacts.example.org",
            "https://contacts.example.org/api",
            "https://contacts.example.org?key=test",
            "https://contacts.example.org/#test",
            "file:///contacts",
            "https://tauri.localhost/",
        ] {
            assert!(server_origin(address).is_err(), "{address}");
        }
    }
}
