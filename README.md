<div align="center">

<img src="assets/logo.svg" width="96" height="96" alt="agy-open-with logo" />

<h1>agy-open-with</h1>

<p><b>Open any file from Google Antigravity in the desktop app you actually want.</b><br/>
PDFs in Preview, PSDs in Photoshop, DOCX in Word, right from the chat or the side pane.</p>

[![Mentioned in Awesome Antigravity Plugins](https://img.shields.io/badge/Awesome-Antigravity%20Plugins-6366f1?logo=google&logoColor=white)](https://github.com/biTQ-m/awesome-antigravity-plugins)
[![License: MIT](https://img.shields.io/badge/license-MIT-2563eb.svg)](LICENSE)
[![Node.js >= 18](https://img.shields.io/badge/node-%3E%3D18-339933?logo=node.js&logoColor=white)](package.json)
[![Zero dependencies](https://img.shields.io/badge/dependencies-0-16a34a.svg)](package.json)
[![Platform](https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-6366f1.svg)](#platform-support)
[![Tests](https://github.com/Carsonn-Liu/agy_open_with/actions/workflows/test.yml/badge.svg)](https://github.com/Carsonn-Liu/agy_open_with/actions/workflows/test.yml)

**English** · [简体中文](README.zh-CN.md)

</div>

---

Antigravity's **Open In** menu only lists code editors. **agy-open-with** is an Antigravity plugin that adds the apps your OS has registered for each file (with real icons, a `Default` badge, and **Choose Other App…**) to the two places you already look:

| Where | What you get |
| :--- | :--- |
| **Right-click a file link in chat** | An Open With menu listing every app that can open the file (or a **System Apps** section in Chuanban's `Open In >`) |
| **Side-pane file viewer → `⋮` menu** | An **Open With** section directly under *Reveal in Finder* (more than 6 apps collapse behind *Show N more…*) |

There's no extra sidebar, no MCP tools taking up model context, no `.asar` patching, and no `npm install`. It works out of the box, and works with the Chuanban context menu if you have it.

<table align="center">
  <tr>
    <td align="center"><img src="assets/screenshot-open-in.png" width="400" alt="Chat right-click Open In menu with System Apps" /></td>
    <td align="center"><img src="assets/screenshot-side-pane.png" width="234" alt="Side-pane ⋮ menu with Open With section" /></td>
  </tr>
  <tr>
    <td align="center"><sub>Chat right-click → <code>Open In ›</code> → <b>System Apps</b></sub></td>
    <td align="center"><sub>Side-pane <code>⋮</code> → <b>Open With</b></sub></td>
  </tr>
</table>

## Contents

- [Features](#features)
- [Quick Start](#quick-start)
- [How It Works](#how-it-works)
- [Platform Support](#platform-support)
- [Security & Privacy](#security--privacy)
- [Commands](#commands)
- [Troubleshooting](#troubleshooting)
- [Project Layout](#project-layout)
- [Contributing](#contributing)
- [License](#license)

## Features

- 🧩 **A real Antigravity plugin**: drop it into `~/.gemini/config/plugins/` and you're done. It runs as a headless sidecar (`has_web_ui: false`) managed directly by Antigravity—no hooks, no MCP tools, no skills, no rules, and zero model context used.
- 🔄 **Exact lifecycle sync**: starts automatically when Antigravity opens (works immediately even on existing chats) and exits the moment Antigravity quits or you disable the plugin—zero lingering background processes.
- 🔍 **Live app discovery**: asks the OS which apps handle each file type, so there is no hard-coded app list. On macOS that's `NSWorkspace.URLsForApplicationsToOpenURL`.
- 🖼️ **Native look**: real 32×32 app icons (cached on disk), the default app listed first, and styles that follow Antigravity's light and dark themes.
- 🧭 **Works with or without Chuanban**: if the [Chuanban](https://github.com/Anarcadia/chuanban-antigravity-theme-patch) context menu is installed, a **System Apps** section is added to its `Open In >` submenu. If not, right-clicking a file link opens a matching Open With menu (Shift+right-click still shows Antigravity's own menu). The side-pane `⋮` menu works either way.
- ⚡ **Light on resources**: no `subtree` MutationObserver on the app root, near 0% CPU, and runs on Antigravity's built-in Node runtime (no system Node installation needed).
- 🛡️ **Hardened launching**: `execFile` only (no shell), a server-side app allowlist, symlink-aware path checks, and a refusal to launch executables or scripts (with a brief toast on errors).
- 📦 **Zero dependencies**: only Node.js built-ins, no `npm install`.

## Quick Start

**Requirements**

- Antigravity started with **remote debugging** turned on, so that it writes a `DevToolsActivePort` file:

  ```bash
  # macOS: quit Antigravity first, then
  open -a Antigravity --args --remote-debugging-port=0
  ```

  > The Chuanban theme patch turns this on already.

  Not using Chuanban? Run this **once** (it never runs in the background and never restarts Antigravity on its own):

  ```bash
  node ~/.gemini/config/plugins/agy-open-with/scripts/enable_cdp.mjs
  ```

  - **macOS** creates `~/Applications/Antigravity (Open With).app`. Open it (or put it in the Dock) instead of Antigravity.app. If Antigravity is already running without remote debugging, it asks before quitting and reopening it.
  - **Windows** adds the flag to your Antigravity shortcuts on the Desktop and in the Start Menu.
  - **Linux** writes a user-level `antigravity.desktop` override.

  Undo with `--remove`. If remote debugging is off, the plugin shows one desktop notification (at most once a day; set `AGY_OW_NO_NOTIFY=1` to silence it) and backs off its polling to once a minute.
- *(Optional)* **Node.js ≥ 18** is only needed if you run unit tests or start the bridge standalone outside Antigravity. As a plugin, it runs on Antigravity's own built-in Node runtime.

**Install**

```bash
git clone https://github.com/Carsonn-Liu/agy_open_with.git ~/.gemini/config/plugins/agy-open-with
```

Antigravity detects the plugin and starts its headless bridge sidecar automatically within ~1 second—no restart and no new conversation required. Turn it on or off any time from **Customizations → Plugins**.

> Windows: clone into `%USERPROFILE%\.gemini\config\plugins\agy-open-with` instead.

**Update**

```bash
git -C ~/.gemini/config/plugins/agy-open-with pull
```

Then toggle the plugin off and on in **Customizations → Plugins** (or restart Antigravity) to reload the sidecar.

**Uninstall**

Remove or disable the plugin in **Customizations → Plugins**, or delete `~/.gemini/config/plugins/agy-open-with`. Antigravity stops the sidecar immediately, which cleans up its injected page hooks and exits.

> Upgrading from v0.1–v0.3? Any leftover detached daemon or legacy LaunchAgent is stopped and cleaned up automatically when the sidecar starts.

## How It Works

1. Antigravity launches `sidecars/bridge/main.mjs` as a headless sidecar (`has_web_ui: false`) owned by its `language_server`, so the bridge starts and exits strictly with Antigravity (and stops immediately if you disable or remove the plugin).
2. The bridge (`bridge_daemon.mjs`) reads Antigravity's `DevToolsActivePort` file and **connects out** to the existing DevTools port. It doesn't open a listening port of its own.
3. It injects `menu_enhancer.js` and `.css` into Antigravity's main window, along with a single RPC function, `__agOpenWithRpc`.
4. When you open a file's menu, the enhancer asks the bridge which apps can open the file. The bridge asks the OS (NSWorkspace on macOS, the registry on Windows, `xdg-mime` on Linux) and sends back names and icons.
5. When you click an app, the bridge checks it against the list the OS just returned and launches it with `execFile` (on macOS that's `open -a <app> <file>`).

The daemon only accepts calls from the **main window's default execution context**. Iframes, MCP Apps, sidecars, and pages in the built-in browser can't reach the RPC function.

## Platform Support

| Platform | App discovery | Launch | System picker | Status |
| :--- | :--- | :--- | :--- | :--- |
| **macOS** | `NSWorkspace` via JXA | `open -a` | `choose application` | ✅ Tested live |
| **Windows** | Registry `OpenWithProgids` / `UserChoice` | Detached spawn | `OpenAs_RunDLL` | 🧪 Unit-tested only |
| **Linux** | `xdg-mime` + `mimeinfo.cache` | `gtk-launch` / `xdg-open` | — | 🧪 Unit-tested only |

The bridge is managed by Antigravity as a headless sidecar on every platform.

> If you've tried it on Windows or Linux, please [open an issue](https://github.com/Carsonn-Liu/agy_open_with/issues) and tell us how it went.

## Security & Privacy

agy-open-with uses **runtime CDP injection**. That goes beyond what plugins normally do, so here is everything it touches:

| Surface | Details |
| :--- | :--- |
| **Headless sidecar** | `sidecars/bridge/sidecar.json` (`has_web_ui: false`, `command: "node"`). Managed by Antigravity's `language_server`—zero hooks, zero MCP tools, zero sidebar panels. |
| **CDP connection** | Reads `DevToolsActivePort` and attaches only to Antigravity's main windows (loopback URL whose title ends in "Antigravity", or `vscode-file://`). |
| **Processes started** | `osascript` / `open` (macOS), `powershell.exe` / `rundll32.exe` (Windows), `xdg-mime` / `gtk-launch` / `xdg-open` (Linux). Always `execFile` with an argument array, never a shell string. |
| **Launch policy** | Only apps the OS reported for that file (or that you picked in the system dialog) can be launched. Executables and scripts (`.app`, `.command`, `.sh`, `.exe`, `.bat`, `.ps1`, `.desktop`, …) are refused. |
| **Files written** | Icon cache in `$TMPDIR/agy-open-with-icons`, plus a lock file in `~/.gemini/cache/agy-open-with/` (standalone CLI mode also checks `~/.gemini/config/config.json` read-only). |
| **Network** | None. No telemetry and no remote calls. |
| **Remote-debugging helper** | `scripts/enable_cdp.mjs` only runs when you start it. It writes one launcher / shortcut change, which `--remove` undoes, and never restarts Antigravity without asking. |

> [!WARNING]
> While Antigravity runs with `--remote-debugging-port`, **any local process** can control it over CDP. That comes from Chromium's debugging port, not from this project. Only turn it on if you trust the software running on your machine.

## Commands

For development, from a clone of the repo:

```bash
npm run dev:sync         # Symlink the plugin folder -> this repo and restart the bridge
npm run install:local    # Clean-copy the plugin into ~/.gemini/config/plugins and restart the bridge
npm run status           # Plugin install & bridge status (JSON)
npm run diagnose         # CDP targets, enhancer version, binding state (JSON)
npm run enable-cdp       # One-time: launcher/shortcut that starts Antigravity with remote debugging
npm run uninstall:local  # Stop the bridge and remove the installed plugin
npm test                 # Unit tests (node --test, zero deps)
```

## Troubleshooting

<details>
<summary><b>The menus don't show any system apps</b></summary>

1. Check that **Open With** is enabled in **Customizations → Plugins**.
2. Run `npm run diagnose`. If `ports` is empty, Antigravity wasn't started with `--remote-debugging-port` — run `scripts/enable_cdp.mjs` once (see Quick Start).
3. Look for `"daemon": { "managedBy": "sidecar", ... }` and a target with `"matched": true` whose `enhancerVersion` isn't `null`.

</details>

<details>
<summary><b>"Refusing to launch an executable or script file"</b></summary>

This is on purpose. Open With won't hand executables or scripts to the OS launcher. Use **Reveal in Finder** and open the file yourself.

</details>

<details>
<summary><b>I want Antigravity's own right-click menu back</b></summary>

Hold **Shift** while right-clicking a file link, or turn the plugin off in **Customizations → Plugins**.

</details>

## Project Layout

```text
agy-open-with/
├── plugin.json                   # Antigravity plugin manifest
├── sidecars/bridge/
│   ├── sidecar.json              # Headless sidecar manifest (has_web_ui: false)
│   └── main.mjs                  # Sidecar entry managed by Antigravity
├── src/
│   ├── core/open_with.mjs        # OS app discovery, icon cache, allowlist, safe launcher
│   └── bridge/
│       ├── bridge_daemon.mjs     # CDP bridge (no listening port) + --diagnose
│       ├── ws_client.mjs         # Zero-dependency RFC 6455 WebSocket fallback (Node 18–21)
│       ├── runtime.mjs           # Lock file, orphan/disable checks, legacy migration
│       ├── menu_enhancer.js      # Right-click menu, Chuanban "Open In >", side-pane ⋮ menu
│       └── menu_enhancer.css     # Theme-aware menu & toast styles
├── .github/workflows/test.yml    # Cross-platform CI (macOS / Linux / Windows × Node 18/20/22)
├── scripts/install.mjs           # Dev install / --link sync / uninstall CLI
├── scripts/enable_cdp.mjs        # One-time remote-debugging launcher / shortcut helper
├── tests/open_with.test.mjs      # Zero-dependency test suite
└── assets/logo.svg
```

## Contributing

Issues and PRs are welcome, especially **live testing reports from Windows and Linux**.

```bash
npm run dev:sync   # symlink the plugin to this repo; re-run after editing src/
npm test
```

## License

[MIT](LICENSE) © 2026 agy-open-with contributors
