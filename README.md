<p align="center">
  <img src="assets/logo.svg" width="72" height="72" alt="agy-open-with logo" />
</p>

# agy-open-with

**English** · [简体中文](README.zh-CN.md)

A lightweight, **zero-dependency** native **Open With (External Apps)** enhancer for **Google Antigravity**—open any file produced or viewed in Antigravity (`.pdf`, `.psd`, `.docx`, images, spreadsheets, design files, etc.) directly in any OS-registered desktop application (such as **PdfCraft**, **Preview**, **PhotoCraft**, **Word**, **Keynote**) instead of being limited to code editors.

No extra sidebars, no MCP prompt/tool overhead, no `.asar` patching, no open TCP ports, and no `npm install` required.

## Two Native Entrypoints

1. **Chat & File Link Right-Click → `Open In >` (`System Apps`)**
   - Dynamically appends OS-registered desktop applications (with real macOS icons, `Default` badge, and **Choose Other App…**) directly into Antigravity / Chuanban's right-click **`Open In >`** submenu.
   - Automatically falls back to a native-styled standalone menu when Chuanban's context menu is not installed.
2. **Side-Pane File Viewer `⋮` Menu → `Open With`**
   - Open any file in Antigravity's side pane and click the top-right **`⋮`** three-dot menu: all OS-registered apps for that file appear directly below **`Reveal in Finder`** with one-click launch (lists with >6 apps neatly collapse behind `Show N more…`).

## Highlights

- **Dynamic OS App Discovery (Zero Hardcoded App Lists)**
  - **macOS** *(live-verified)*: Single-pass AppKit `NSWorkspace.URLsForApplicationsToOpenURL` + disk-cached 32×32 PNG app icons + native app picker (`osascript`).
  - **Windows** *(unit-tested)*: Registry `OpenWithProgids` / `UserChoice` discovery + native `OpenAs_RunDLL` picker.
  - **Linux** *(unit-tested)*: `xdg-mime` + `.desktop` handler discovery + `gtk-launch`.
- **Zero Overhead & Non-Intrusive**
  - Uses local `DevToolsActivePort` + `Runtime.addBinding('__agOpenWithRpc')` (zero listening ports, CSP-safe).
  - Zero `subtree: true` `MutationObserver`s on `#root`; event-driven top-bar scanning keeps idle renderer at full frame rate and daemon CPU near `0%`.
- **Security Hardened**
  - Strict `execFile` invocations everywhere (zero shell interpolation).
  - Server-side allowlist enforcement for application launching.
  - Canonical symlink-aware path validation.
- **Zero Dependencies**
  - Runs strictly on Node.js 20+ built-ins—clone and install immediately without `npm install`.

## Prerequisites

- **Node.js >= 20**
- Antigravity running with local `DevToolsActivePort` enabled (already active out of the box if you use `chuanban-antigravity-theme-patch`, or start Antigravity with `--remote-debugging-port=0`).

## Quick Start

### macOS (One-Command LaunchAgent Install)

```bash
git clone https://github.com/Carsonn-Liu/agy_open_with.git
cd agy_open_with
npm run install:local
```

This copies the runtime files into `~/.local/share/agy-open-with` and installs + starts the `com.agy-open-with.native-menu-bridge` LaunchAgent. No Antigravity restart is needed—menus are enhanced within seconds.

### Useful Commands

```bash
npm run dev:sync         # Symlink ~/.local/share/agy-open-with -> this repo for instant dev iteration
npm run status           # Check install & LaunchAgent status (JSON)
npm run diagnose         # Inspect CDP target attachment and enhancer version (JSON)
npm run uninstall:local  # Cleanly stop & remove the LaunchAgent and local runtime files
npm test                 # Run unit tests (Node built-in test runner, zero deps)
```

### Windows / Linux

Auto-service installation currently supports macOS LaunchAgent. On Windows or Linux, run the bridge daemon directly (or register it with your OS startup manager):

```bash
node src/bridge/bridge_daemon.mjs
```

## Project Layout

```text
agy-open-with/
├── src/
│   ├── core/open_with.mjs         # Cross-platform OS app discovery, icon cache & safe execFile launcher
│   └── bridge/
│       ├── bridge_daemon.mjs      # Zero-port DevToolsActivePort CDP bridge + --diagnose
│       ├── menu_enhancer.js       # Hooks (1) right-click Open In > & (2) side-pane ⋮ menu
│       ├── menu_enhancer.css      # Theme-aware styles matching Chuanban & Antigravity menus
│       └── install.mjs            # macOS LaunchAgent install / restart / status / uninstall
├── scripts/install.mjs            # Local install & --link dev sync CLI
├── tests/open_with.test.mjs       # Zero-dependency Node test suite
└── assets/logo.svg
```

## License

[MIT](LICENSE)
