<div align="center">

<img src="assets/logo.svg" width="96" height="96" alt="agy-open-with logo" />

<h1>agy-open-with</h1>

<p><b>Open any file from Google Antigravity in the desktop app you actually want.</b><br/>
PDFs in Preview, PSDs in Photoshop, DOCX in Word, right from the chat or the side pane.</p>

[![License: MIT](https://img.shields.io/badge/license-MIT-2563eb.svg)](LICENSE)
[![Node.js >= 22](https://img.shields.io/badge/node-%3E%3D22-339933?logo=node.js&logoColor=white)](package.json)
[![Zero dependencies](https://img.shields.io/badge/dependencies-0-16a34a.svg)](package.json)
[![Platform](https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-6366f1.svg)](#platform-support)
[![Tests](https://img.shields.io/badge/tests-node%20--test-0ea5e9.svg)](tests/open_with.test.mjs)

**English** · [简体中文](README.zh-CN.md)

</div>

---

Antigravity's **Open In** menu only lists code editors. **agy-open-with** adds the apps your OS has registered for each file (with real icons, a `Default` badge, and **Choose Other App…**) to the two places you already look:

| Where | What you get |
| :--- | :--- |
| **Right-click a file link in chat → `Open In >`** | A **System Apps** section listing every app that can open the file |
| **Side-pane file viewer → `⋮` menu** | An **Open With** section directly under *Reveal in Finder* (more than 6 apps collapse behind *Show N more…*) |

There's no extra sidebar, no MCP tools taking up model context, no `.asar` patching, and no `npm install`.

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

- 🔍 **Live app discovery**: asks the OS which apps handle each file type, so there is no hard-coded app list. On macOS that's `NSWorkspace.URLsForApplicationsToOpenURL`.
- 🖼️ **Native look**: real 32×32 app icons (cached on disk), the default app listed first, and styles that follow Antigravity's light and dark themes.
- 🧭 **Two entry points**: the chat right-click `Open In >` submenu and the side-pane `⋮` menu. If you don't use the Chuanban context menu, a native-style menu appears instead.
- ⚡ **Light on resources**: no `subtree` MutationObserver on the app root, and the daemon sits near 0% CPU when idle.
- 🛡️ **Hardened launching**: `execFile` only (no shell), a server-side app allowlist, symlink-aware path checks, and a refusal to launch executables or scripts.
- 📦 **Zero dependencies**: only Node.js built-ins. `git clone` and you're done.

## Quick Start

**Requirements**

- **Node.js ≥ 22** (the daemon needs Node's built-in global `WebSocket`)
- Antigravity started with **remote debugging** turned on, so that it writes a `DevToolsActivePort` file:

  ```bash
  # macOS: quit Antigravity first, then
  open -a Antigravity --args --remote-debugging-port=0
  ```

  > The Chuanban theme patch turns this on already.

**Install (macOS)**

```bash
git clone https://github.com/Carsonn-Liu/agy_open_with.git
cd agy_open_with
npm run install:local
```

This copies the runtime to `~/.local/share/agy-open-with` and starts the `com.agy-open-with.native-menu-bridge` LaunchAgent. You don't need to restart Antigravity; the menus pick up the change within a few seconds.

**Windows / Linux**

The auto-start installer is macOS-only for now. On other platforms, run the daemon yourself (or add it to your startup manager):

```bash
node src/bridge/bridge_daemon.mjs
```

**Uninstall**

```bash
npm run uninstall:local   # stops the LaunchAgent and removes ~/.local/share/agy-open-with
```

## How It Works

1. A small Node daemon (`bridge_daemon.mjs`) reads Antigravity's `DevToolsActivePort` file and **connects out** to the existing DevTools port. It doesn't open a listening port of its own.
2. It injects `menu_enhancer.js` and `.css` into Antigravity's main window, along with a single RPC function, `__agOpenWithRpc`.
3. When you open `Open In >` or the side-pane `⋮` menu, the enhancer asks the daemon which apps can open the file. The daemon asks the OS (NSWorkspace on macOS, the registry on Windows, `xdg-mime` on Linux) and sends back names and icons.
4. When you click an app, the daemon checks it against the list the OS just returned and launches it with `execFile` (on macOS that's `open -a <app> <file>`).

The daemon only accepts calls from the **main window's default execution context**. Iframes, MCP Apps, sidecars, and pages in the built-in browser can't reach the RPC function.

## Platform Support

| Platform | App discovery | Launch | System picker | Auto-start | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **macOS** | `NSWorkspace` via JXA | `open -a` | `choose application` | LaunchAgent | ✅ Tested live |
| **Windows** | Registry `OpenWithProgids` / `UserChoice` | Detached spawn | `OpenAs_RunDLL` | Manual | 🧪 Unit-tested only |
| **Linux** | `xdg-mime` + `mimeinfo.cache` | `gtk-launch` / `xdg-open` | — | Manual | 🧪 Unit-tested only |

> If you've tried it on Windows or Linux, please [open an issue](https://github.com/Carsonn-Liu/agy_open_with/issues) and tell us how it went.

## Security & Privacy

agy-open-with uses **runtime CDP injection**. That puts it outside the plugin sandbox, so here is everything it touches:

| Surface | Details |
| :--- | :--- |
| **CDP connection** | Reads `DevToolsActivePort` and attaches only to Antigravity's main windows (loopback URL whose title ends in "Antigravity", or `vscode-file://`). |
| **Processes started** | `osascript` / `open` (macOS), `powershell.exe` / `rundll32.exe` (Windows), `xdg-mime` / `gtk-launch` / `xdg-open` (Linux). Always `execFile` with an argument array, never a shell string. |
| **Launch policy** | Only apps the OS reported for that file (or that you picked in the system dialog) can be launched. Executables and scripts (`.app`, `.command`, `.sh`, `.exe`, `.bat`, `.ps1`, `.desktop`, …) are refused. |
| **Files written** | Icon cache in `$TMPDIR/agy-open-with-icons`, logs in `~/.gemini/cache/agy-open-with/`, and the LaunchAgent plist in `~/Library/LaunchAgents/`. |
| **Network** | None. No telemetry and no remote calls. |

> [!WARNING]
> While Antigravity runs with `--remote-debugging-port`, **any local process** can control it over CDP. That comes from Chromium's debugging port, not from this project. Only turn it on if you trust the software running on your machine.

## Commands

```bash
npm run install:local    # Clean-copy runtime + install/restart LaunchAgent
npm run dev:sync         # Symlink runtime -> this repo for live development
npm run status           # Install & LaunchAgent status (JSON)
npm run diagnose         # CDP targets, enhancer version, binding state (JSON)
npm run uninstall:local  # Stop LaunchAgent and remove runtime files
npm test                 # Unit tests (node --test, zero deps)
```

## Troubleshooting

<details>
<summary><b>The menus don't show any system apps</b></summary>

1. Run `npm run diagnose`. If `ports` is empty, Antigravity wasn't started with `--remote-debugging-port`.
2. Look for a target with `"matched": true` whose `enhancerVersion` isn't `null`.
3. Check `~/.gemini/cache/agy-open-with/bridge.err.log`. A `Node.js >= 22 is required` line means the LaunchAgent picked up an old Node. Upgrade Node and run `npm run install:local` again.

</details>

<details>
<summary><b>"Refusing to launch an executable or script file"</b></summary>

This is on purpose. Open With won't hand executables or scripts to the OS launcher. Use **Reveal in Finder** and open the file yourself.

</details>

<details>
<summary><b>I use nvm / fnm / volta</b></summary>

The installer prefers `/opt/homebrew/bin/node` or `/usr/local/bin/node` when either one is ≥ 22. Otherwise it writes the path of the Node you ran it with into the LaunchAgent. If you later remove that Node version, run `npm run install:local` again.

</details>

## Project Layout

```text
agy-open-with/
├── src/
│   ├── core/open_with.mjs        # OS app discovery, icon cache, allowlist, safe launcher
│   └── bridge/
│       ├── bridge_daemon.mjs     # CDP bridge (no listening port) + --diagnose
│       ├── menu_enhancer.js      # Hooks "Open In >" and the side-pane ⋮ menu
│       ├── menu_enhancer.css     # Theme-aware menu styles
│       └── install.mjs           # macOS LaunchAgent install / restart / status / uninstall
├── scripts/install.mjs           # Local install & --link dev sync CLI
├── tests/open_with.test.mjs      # Zero-dependency test suite
└── assets/logo.svg
```

## Contributing

Issues and PRs are welcome, especially **live testing reports from Windows and Linux**.

```bash
npm run dev:sync   # edit src/, then reload the Antigravity window
npm test
```

## License

[MIT](LICENSE) © 2026 agy-open-with contributors
