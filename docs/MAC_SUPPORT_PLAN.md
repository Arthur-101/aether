# Aether macOS Support Plan

Phased roadmap for bringing Aether (`v1.2.0`+) to **macOS (Apple Silicon `arm64` first, optional Intel `x86_64` later)** while keeping Windows behavior untouched.

## What Already Works Cross-Platform (~70–75%)
- **Frontend UI:** Entire React 19 + Vite + Tailwind dashboard, Notch/Island, Quick Chat, Notes, Shelf UI, Calculator, Clock/Tasks, Media Frame shapes/reposition, Settings, and Universal Input.
- **Backend Core:** FastAPI daemon, WebSocket event bus, LLM/cloud/Ollama routing, RAG/vector memory, Notes vault, Link Downloads API, Spotify auth, and `What's New` sync.
- **Companion Packs:** `dictionary` pack is pure JSON and works unchanged on macOS.
- **Wallper Integration:** Wallper already supports macOS — only path discovery (`~/Library/Application Support/Wallper`) and `.dmg`/macOS installer asset selection need updating.

---

## Architecture Principles
- Keep all OS-specific Rust code behind `#[cfg(target_os = "macos")]` / `#[cfg(windows)]` modules — zero behavioral change on Windows.
- Keep all Python OS hooks behind platform checks in `backend/os_hooks/`.
- Target **WKWebView** (native on macOS, much lower RAM floor than WebView2/Chromium).
- Use the **Notch** layout as the natural macOS default (aligns directly with MacBook hardware notches and the menu bar; no `SHAppBarMessage` equivalent exists on macOS).

---

## Phase 0 — Cross-Platform Foundation & CI Build
**Goal:** Compile and launch an unsigned `Aether.dmg` on GitHub Actions `macos-14` (`arm64`) without crashes.

- [x] **Storage & data paths:** Replaced `%APPDATA%` / `%LOCALAPPDATA%` with shared cross-platform `frontend/src-tauri/src/paths.rs`:
  - `config.rs` → `~/Library/Application Support/Aether/config.json`
  - `shelf.rs` → `~/Library/Application Support/Aether/shelf.json`
  - `dictionary.rs` → `~/Library/Application Support/Aether/dictionary_cache.json` + components dir (built-in `curl` already works)
  - `lib.rs` → `~/Library/Logs/Aether`
  - `temp_clean.rs` → `std::env::temp_dir()` (`$TMPDIR` on macOS)
  - `backend/config_manager.py` → already uses `platformdirs` (`user_data_dir`, `user_log_dir`)
- [x] **Safe stubs for Windows-only Rust modules** under `#[cfg(not(windows))]`:
  - `external_window.rs` (wrapped Win32 code under `#[cfg(windows)]` + `open` / `xdg-open` fallback)
  - `backend.rs` (cross-platform `BACKEND_EXE`: `aether-backend` without `.exe` on macOS/Linux)
  - `webview_memory.rs`, `appbar.rs`, `windows_bar.rs`, `taskbar.rs` (already gated cleanly)
- [x] **PyInstaller sidecar (`aether-backend`):**
  - Added `sys_platform == 'win32'` markers in `backend/requirements.txt` for Windows-only packages.
  - Added `build_sidecar.sh` alongside `build_sidecar.ps1`.
- [x] **GitHub Actions CI (`.github/workflows/macos-build.yml`):**
  - Added standalone `macos-latest` (`aarch64-apple-darwin`) workflow building the sidecar + unsigned `Aether.dmg` artifact (keeps Windows `release.yml` undisturbed until Phase 1 is verified).

**Exit criteria:** Clean `Aether.dmg` built by CI (`Aether-macos-arm64-dmg`, run `51289134283` passed on `macos-latest`), launches on macOS, opens Settings/Chat/Notes/Shelf/Dictionary/Calculator with zero crashes.

---

## Phase 1 — Core Desktop Integration (MVP)
**Goal:** Make Aether genuinely usable day-to-day on macOS.

- [ ] **Overlay window (`overlay.rs`):**
  - Use `NSPanel` / `NSWindow` with `nonactivatingPanel` style mask so clicking controls never steals focus from the active app.
  - Float cleanly above normal windows and fullscreen Spaces (`NSWindowCollectionBehaviorCanJoinAllSpaces | FullScreenAuxiliary`).
  - Position cleanly around the macOS menu bar / MacBook notch safe area (`NSScreen.safeAreaInsets` / `auxiliaryTopLeftArea`).
- [x] **Cursor tracking (`mouse_tracker.rs`):**
  - CoreGraphics `CGEventGetLocation` (zero new crates, no Accessibility permission required) polling at 40 ms and emitting `aether:mouse-position`.
- [x] **Autostart (`autostart.rs`):**
  - Write/remove `~/Library/LaunchAgents/com.aether.assistant.plist` (`RunAtLoad` only, no `KeepAlive`; dev builds skipped).
- [x] **File/folder picker (`picker.rs`):**
  - Native `osascript` `choose file` / `choose folder` dialog supporting all 8 filter keys and proper AppleScript escaping.
- [x] **Power actions (`power.rs`):**
  - `lock` → `pmset displaysleepnow`
  - `sleep` → `pmset sleepnow`
  - `restart` / `shutdown` → `osascript` (`System Events`) with `confirm: true` guard.
- [x] **Shelf essentials (`shelf.rs`):**
  - Clipboard copy → `osascript` `POSIX file` list.
  - Reveal in Finder → `open -R "<path>"`.
- [x] **Wallper macOS integration:**
  - `backend/wallpaper_service.py`: discover Wallper via `~/Library/Application Support/Wallper/install.json` and `state.json`.
  - `frontend/src/components/SettingsModal/tabs/ComponentsSettings.tsx`: pick the `.dmg` asset on macOS when querying `Arthur-101/Wallper/releases/latest`.
- [ ] **Components manifest (`aether-packs`):**
  - Reuse `dictionary` pack as-is; add `darwin-arm64` entries for `yt-dlp` and `ffmpeg`.

**Exit criteria:** Notch + hover/click-through + autostart + picker + Shelf copy/reveal + Dictionary + Link Downloads + Wallper all work smoothly on macOS.

---

## Phase 2 — Native macOS Polish & Parity
**Goal:** Bring full feature parity with Windows `v1.2.0`.

- [x] **Telemetry (`telemetry.rs`):**
  - CPU & RAM via Mach `host_statistics64` / `sysctlbyname` (handles 16 KB Apple Silicon pages + `u32`/`u64` sysctl).
  - Disk free space via cached `df -k /` (30 s TTL).
  - Uptime via `kern.boottime`.
  - GPU & temperature stay `None` gracefully until IOKit integration is added.
- [ ] **Global hotkeys (`backend/os_hooks/hotkeys.py`):**
  - Support macOS modifiers (`Cmd` / `Option` / `Ctrl` / `Shift`) and prompt gracefully for **Accessibility** permission if missing.
  - Ensure `Option+Space` (or `Cmd+Shift+Space`) opens Universal Input without leaking keystrokes.
- [ ] **Screen & window capture (`region_capture.py`, `window_capture.py`):**
  - Use `ScreenCaptureKit` (macOS 12.3+) or `screencapture -x` fallback for Region to Ask and window list capture.
  - Handle **Screen Recording** TCC permission prompt cleanly with an in-app Settings hint.
- [ ] **Media playback & controls (`media_service.py`, `audio_devices.py`):**
  - Integrate macOS NowPlaying / `MediaRemote` or AppleScript bridge (Spotify / Apple Music / browser).
  - CoreAudio output device listing & volume controls.
- [ ] **System controls (`system_controls.py`, `brightness_controls.py`, `network_controls.py`):**
  - Volume/mute via `osascript` / CoreAudio, Wi-Fi via `networksetup`, Dark Mode toggle via `System Events`.
- [ ] **Native Shelf drag-out (`shelf.rs`):**
  - Replace Windows OLE `DoDragDrop` with AppKit `NSDraggingSession` + `NSURL` file promises so dragging collapses the overlay and drops directly into Finder, Discord, browsers, etc.
- [ ] **Desktop widgets (`widgets.rs`):**
  - Configure desktop-pinned widgets at `kCGDesktopWindowLevel` (visible on desktop, behind normal windows) and floating widgets above normal apps with `NSWindowStyleMaskNonActivatingPanel`.
- [ ] **Open windows & Dock bar (`windows_bar.rs`, `taskbar.rs`):**
  - List active apps/windows via `NSWorkspace.runningApplications` + `CGWindowListCopyWindowInfo`.
  - Read pinned Dock apps from `~/Library/Preferences/com.apple.dock.plist` (`persistent-apps`).

**Exit criteria:** Full Top Bar, widgets, hotkeys, screenshots, media controls, telemetry, and Shelf drag-out match Windows `v1.2.0`.

---

## Phase 3 — Local AI & Speech Packs (Apple Silicon)
**Goal:** First-class offline AI and dictation on M-series Macs.

- [ ] **Local LLM Engine (`aether-packs`):**
  - Build `engine-metal` (`llama-server` compiled with **Metal** backend, `darwin-arm64`) — typically faster and lower memory than Windows Vulkan on unified memory Macs.
- [ ] **Voice & Speech packs:**
  - Add `darwin-arm64` builds for `espeak-ng` and `stt-phonon2` (verify MPS/CPU runtime packaging).
- [ ] **Distribution & Trust:**
  - Apple Developer ID code signing + notarization (`APPLE_CERTIFICATE`, `APPLE_ID`, `APPLE_TEAM_ID`, `APPLE_PASSWORD` in GitHub Actions) to eliminate Gatekeeper warnings.
  - Enable macOS auto-updater entries in `latest.json`.

**Exit criteria:** Notarized universal/arm64 `.dmg` with Metal local LLM, offline STT/TTS, and seamless auto-updates.

---

## Key Risks & Decisions
| Area | Decision / Mitigation |
| :--- | :--- |
| **No `SHAppBarMessage`** | Default to **Notch** mode on macOS; keep **Full Top Bar** as a floating/auto-hide bar instead of reserving screen height. |
| **TCC Permissions** | Never crash when denied — surface clear onboarding links to *System Settings → Privacy & Security* for **Accessibility**, **Screen Recording**, and **Microphone**. |
| **Wallper updates** | Query the same `Arthur-101/Wallper` latest release API and pick `.dmg` on macOS vs `.exe` on Windows. |
| **Testing hardware** | Use GitHub Actions `macos-14` for CI builds; schedule a real-Mac pass before promoting Phase 1/2 to non-beta. |
