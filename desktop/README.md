# sondergraph desktop shell

## Using the app

The embedded launcher offers two choices.

- **Connect to server** opens the HTTPS origin of your [self-hosted instance](../deploy/README.md).
  Enter the domain and optional port, for example `https://contacts.example.com`.
  The default is `sondergraph.lenerva.com`. You can also paste an HTTPS link ending in
  `/community/<slug>/` or `/workspace/<slug>/`. The [hub](../deploy/hub.md) uses WhatsApp
  verification. The Vasaikers shortcut opens `https://vasaikers.com/`.
  From a local workspace choose **My workspaces** to save family network addresses.
  **Exit workspace** at the top right of a linked site returns to the original local workspace.
  Check the origin in the window title before entering your API key on the server's sign-in page.
  The launcher remembers the address only. The server issues a session cookie. Use **Sign out**
  to clear it. No local API starts, and edits go directly to the server. There is no offline
  copy, automatic upload, sync or local fallback.
- **Choose local folder…** opens the system folder picker. Select a workspace or its
  `data` directory, or choose an empty folder to initialize a new workspace. Cancel to
  stay in setup. A nonempty folder outside a workspace is left alone. Set
  `SONDERGRAPH_WORKSPACE` to suggest a starting directory.

Web links that request a new tab, including the **Sondergraph** footer, WhatsApp
and Messenger, open in your default browser. Your workspace stays open.

The upper-left arrow returns from Network, Party planner and Family community to Home.
On Home, use **Exit workspace** beside the dropdown at the top right
or press **Ctrl+Shift+O** (Cmd+Shift+O on macOS)
to change modes. Returning to setup stops the local backend. To end a remote session, use **Sign out**
before returning. Only the bundled launcher can invoke the workspace command.

The launcher remembers the most recent successful local selection in
`last-workspace.txt` in the application's local data directory. **Reopen workspace**
opens that folder after a restart. The × beside it forgets the path and keeps the
workspace intact. A missing or moved workspace must be picked again.

## Live desktop development

After the initial portable build has staged the Tauri sidecar and assets, run this
from the repository root on Windows with PowerShell 7.4+, the .NET SDK, Node, Rust
and the web dependencies installed.

```powershell
./desktop/dev.ps1
```

The script reuses a running development window. On startup it opens your last local
workspace if available. Pass `-Setup` to start at the folder picker and server choices.
Keep the window open while editing. Read the terminal log with
`Get-Content desktop/dist/live-latest/desktop.log -Tail 20 -Wait`.

Vite serves the UI on loopback starting at port 15191 and hot
reloads Svelte and CSS changes. The API restarts on C# changes under `dotnet watch`.
Requests can briefly fail during a restart.
Returning to setup closes both processes. Rebuild the shell for Rust or launcher changes.
Remote mode always displays the deployed server's UI. The live executable depends
on this source checkout and is only for development.

## Windows portable build

Install PowerShell 7.4+, the .NET 10 SDK (see `global.json`), Node 24, Rust stable MSVC
and the Visual Studio C++ build tools for your Rust host architecture. Run from the repo root.

```powershell
./desktop/build-windows.ps1
```

Launch `desktop/dist/sondergraph-win-arm64/sondergraph-desktop.exe` on a Windows ARM64
build, or use `sondergraph-win-x64` on an x64 build. Keep the EXEs, `wwwroot` and
`LICENSE` together. End users need WebView2 and the .NET runtime is included.
Use `-PackageSuffix update` to build alongside an older, running version.

To smoke-test a package without interacting with the Windows desktop, run the hidden
startup check from PowerShell. It substitutes a test directory for the interactive
picker, starts the sidecar, waits for the Svelte workspace control and returns to setup.
Check stderr and the exit code.

```powershell
$previous = $env:SONDERGRAPH_WORKSPACE
try {
    $env:SONDERGRAPH_WORKSPACE = (New-Item -ItemType Directory -Path (Join-Path $env:TEMP ([guid]::NewGuid()))).FullName
    & ./desktop/dist/sondergraph-win-arm64/sondergraph-desktop.exe --check-local 2>&1 | Out-Host
    $LASTEXITCODE
} finally {
    $env:SONDERGRAPH_WORKSPACE = $previous
}
```

## Why a sidecar rather than in-process hosting

The backend is .NET and the shell is Rust, so they cannot share a process. The alternative —
hosting the backend in-process — is what Photino.NET would give, and it needs no sidecar at
all. Tauri was chosen for its cross-platform bundling, which is worth having; the sidecar is
the cost.

## Layout

```
desktop/
├── flake.nix                  # build environment (WebKitGTK 4.1 without sudo)
├── build-sidecar.sh           # publishes the backend into binaries/ with the triple suffix
├── build-windows.ps1          # builds a native Windows portable package
├── dist/                      # generated Windows packages
└── src-tauri/
    ├── Cargo.toml
    ├── tauri.conf.json        # declares externalBin and bundle metadata
    ├── capabilities/          # permissions granted to the window
    ├── binaries/              # generated sidecar and web assets
    ├── launcher/              # embedded workspace choice
    └── src/main.rs            # the supervisor
```

## Building on Linux and macOS

### 1. Publish the backend

Tauri's `externalBin` requires the binary to be named with the target triple appended:

```bash
npm --prefix web ci
npm --prefix web run build
bash desktop/build-sidecar.sh         # infers the host triple
```

The bundler strips the `-<triple>` suffix when it copies the file next to the app executable,
so at runtime it is plain `sondergraph-server` (or `sondergraph-server.exe`).

**Getting this name wrong fails silently**: the build succeeds and the app then reports a
missing server at launch. That is why the script, not a human, constructs the name.

The binary is **self-contained**, not framework-dependent: a desktop user must not have to
install the .NET runtime first (`docs/architecture-precedents.md` §5).

### 2. Provide the Linux system libraries

Tauri 2 on Linux links against **WebKitGTK 4.1** and **libsoup 3**. These are not present in
a stock Fedora 44 install and would normally need `sudo dnf install webkit2gtk4.1-devel
libsoup3-devel`.

There are two ways to get them:

**With Nix (no root required):**

```bash
nix develop ./desktop
cd src-tauri && cargo build
```

**With system packages (needs root):**

```bash
sudo dnf install webkit2gtk4.1-devel libsoup3-devel
```

### 3. Build

**Development uses a fixed URL: `http://127.0.0.1:15190/`.**

For local workspaces a debug build passes `--port 15190` and `--web-root <repo>/src/Sondergraph.Api/wwwroot` to the
sidecar, then opens the window on that fixed address. Two consequences worth knowing:

- The backend serves the UI **straight from the repository's build output**, so no copy of
  `wwwroot` is needed next to the sidecar. That copy was a manual step which any rebuild
  silently invalidated — the window then reported "no web UI is built" while the build output
  was perfectly fine.
- The port is fixed rather than ephemeral, so the same URL works in a browser, in `curl`, and
  after reloading.

A release build deliberately keeps the ephemeral port from the handshake: the kernel picks a
free one, so it cannot collide with anything else the user is running.

If the window shows a startup error, the usual cause is a stale sidecar — the binary is
published separately from the Rust shell, so `./build-sidecar.sh` must be re-run after any
backend change.


```bash
nix develop ./desktop --command bash -c 'cd desktop/src-tauri && cargo build --release'
```

Release builds enable LTO and strip symbols; the shell itself is a few MB, because the
weight is in the sidecar.

## How the sidecar is supervised

The backend prints one JSON object per line on stdout when started with `--handshake`:

```json
{"event":"server.listening","addr":"127.0.0.1:42181","pid":575332,"protocol":1}
{"event":"server.ready","url":"http://127.0.0.1:42181","workspace":"/home/…","workspaceOk":true,"workspaceError":null}
```

Three events, so a launch that fails can say **how far it got** instead of leaving a blank
window:

| Event | Meaning |
|---|---|
| `server.listening` | Bound; the kernel chose the port. |
| `server.ready` | Safe to navigate the webview here. |
| `server.error` | Failed, with a code and a message shown verbatim. |

The port is ephemeral by design — the kernel picks a free one, because a fixed port would
collide with whatever else is running (`docs/architecture-precedents.md` §3).

### Killing it on exit

**Tauri does not kill sidecars automatically.** This is the classic orphaned-backend bug:
each launch leaves a server holding a port, and users accumulate them. The shell handles it
explicitly:

- the `Child` handle is kept in shared state,
- `RunEvent::ExitRequested` and `RunEvent::Exit` both trigger shutdown,
- shutdown calls `kill()`, then **waits** for the process to actually exit (bounded at 5s),
  because returning early lets the child outlive us,
- if the handshake fails, the half-started child is killed before reporting the error.

### Failure is visible

The launcher displays sidecar startup and address validation errors. Network and TLS
failures are handled by the platform webview. Reopen the launcher to correct a URL.

## Cross-platform notes

| Platform | Consideration |
|---|---|
| Linux | WebKitGTK 4.1 is a real package dependency; it is the main packaging risk. |
| Windows | WebView2 Evergreen is preinstalled on modern Windows; include the ~2 MB bootstrapper as fallback. |
| macOS | **Every executable in `Contents/MacOS/` must be signed and notarized.** `IncludeNativeLibrariesForSelfExtract=true` means there is one file to sign. Test notarization early — this surfaces late otherwise. |

## Publishing

```bash
# after build-sidecar.sh has run for the target
nix develop ./desktop --command bash -c 'cd desktop/src-tauri && cargo tauri build'
```

## Why not Photino.NET

`docs/architecture-precedents.md` §6 recommends Photino, because it hosts the backend
in-process and removes this entire class of problem. Tauri was chosen instead for its
cross-platform bundling. That is a reasonable trade; the cost is exactly the supervision
work above.
