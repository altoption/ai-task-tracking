# app-win/: the Windows desktop app (Rust + Tauri v2 + WebView2)

- **Logic goes in `crates/aitt-core`** (pure Rust, zero OS/GUI deps, covered by unit tests); `src-tauri`
  is the Windows shell (system tray, WebView2 main window, dialogs, engine supervision, Win32 lifecycle).
  Any new behavior that can be tested belongs in `aitt-core`.
- **Gate:** `cd app-win && cargo test --workspace` (runs on any OS) and `cargo build --release` (on Windows CI).
- **Portability:** Never use the old single-word product name (except `"TrackerApp/1"` in the User-Agent), absolute
  user paths, or employer names (`tests/portability.test.ts`).
- **Shared install/runtime contract** (keep in step with `src/setup/uninstallWin.ts`, `install.ps1`,
  `uninstall.ps1`, and `app-win/scripts/build-win.ps1`):
  - Identifier: `io.github.altoption.ai-task-tracking`, product name: `AI Task Tracking`, binary: `AITaskTracking.exe`.
  - Bundled engine: `bin\aitt.exe` (relative to the executable directory; staged at `src-tauri/resources/bin/aitt.exe` before build).
  - Settings file: `%LOCALAPPDATA%\AI Task Tracking\settings.json` (atomic temp + rename).
  - Log file: `%LOCALAPPDATA%\AI Task Tracking\logs\engine.log` (trimmed at 5 MB on launch).
  - Named quit event: `Local\AITT-Quit-<sha256_hex_lowercase(canonical_lowercase_install_dir_without_trailing_backslash)>`.
- **Icons:** Regenerate `src-tauri/icons/*` from `app/Resources/source/*.svg` with `bun app-win/scripts/make-icons.ts`.
