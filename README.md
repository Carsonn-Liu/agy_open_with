# agy-open-with

**English** · [简体中文](README.zh-CN.md)

A cross-platform **Open With (External Apps)** plugin for **Google Antigravity**—open any workspace file (`.pdf`, `.psd`, `.docx`, images, design files, etc.) in any OS-registered desktop application (such as **PdfCraft**, **Preview**, **PhotoCraft**, or **Word**), not just code editors.

Built around a **shared zero-dependency core engine** with **two opt-in modes** in one repository:

| Mode | Security Boundary | Experience | Best For |
| :--- | :---: | :--- | :--- |
| **Mode 1 (Default)**<br>Official MCP App Plugin | 🟢 **Standard Sandboxed**<br>Zero CDP, zero TCP ports, SEP-1865 | Side-pane **Open With** file explorer with right-click OS apps + `open_file_externally` / `list_open_with_apps` / `reveal_in_file_manager` MCP tools | Users who want 100% official protocol compliance and zero host injection |
| **Mode 2 (Opt-in)**<br>Native `Open In >` Menu Enhancer | 🔵 **Extended Scope**<br>Local `DevToolsActivePort` binding, zero `.asar` patching, zero open ports | Dynamically appends OS-registered apps (with real macOS icons, Default badge, and "Choose Other App…") directly into Antigravity / Chuanban's right-click **`Open In >`** menu | Users who want native right-click external launching directly on file links |

## Features

- **Dynamic OS App Discovery (Zero Hardcoded App Lists)**
  - **macOS**: AppKit `NSWorkspace.URLsForApplicationsToOpenURL` + cached 32×32 PNG icon extraction + native app picker.
  - **Windows**: Registry `OpenWithProgids` / `UserChoice` discovery + native `OpenAs_RunDLL` picker.
  - **Linux**: `xdg-mime` + `.desktop` handler discovery + `gtk-launch`.
- **Security Hardened**
  - Strict `execFile` invocations everywhere (zero shell interpolation).
  - Server-side allowlist enforcement for application launching.
  - Canonical symlink-aware workspace boundary validation.
- **Zero Runtime Dependencies**
  - `src/core/open_with.mjs` and `src/mcp/server.mjs` rely strictly on Node.js 20+ built-ins; the UI bundles into a single CSP-clean `dist/app.html`.

## Quick Start

### Mode 1: Official MCP App Plugin (Default)

```bash
git clone <your-repo-url> ~/.gemini/config/plugins/agy-open-with
cd ~/.gemini/config/plugins/agy-open-with
npm install && npm run build
```

Reload Antigravity, then open **Open With** from the auxiliary pane `+` menu (or ask the agent to open a file externally).

### Mode 2: Native `Open In >` Menu Enhancer (Optional)

Requires Antigravity running with `DevToolsActivePort` (already active if you use `chuanban-antigravity-theme-patch`).

```bash
# macOS LaunchAgent install / status / uninstall
node ~/.gemini/config/plugins/agy-open-with/extras/native-menu/install.mjs install --json
node ~/.gemini/config/plugins/agy-open-with/extras/native-menu/install.mjs status --json
node ~/.gemini/config/plugins/agy-open-with/extras/native-menu/install.mjs uninstall --json
```

## Development & Tests

```bash
npm install
npm run build
npm test
```

## License

[MIT](LICENSE)
