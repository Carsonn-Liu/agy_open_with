<div align="center">

<img src="assets/logo.svg" width="96" height="96" alt="agy-open-with logo" />

<h1>agy-open-with</h1>

<p><b>让 Google Antigravity 里的任意文件，一键用你真正想用的桌面应用打开。</b><br/>
PDF 用「预览」，PSD 用 Photoshop，DOCX 用 Word，在对话或右侧栏里直接打开。</p>

[![License: MIT](https://img.shields.io/badge/license-MIT-2563eb.svg)](LICENSE)
[![Node.js >= 22](https://img.shields.io/badge/node-%3E%3D22-339933?logo=node.js&logoColor=white)](package.json)
[![Zero dependencies](https://img.shields.io/badge/dependencies-0-16a34a.svg)](package.json)
[![Platform](https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-6366f1.svg)](#平台支持)
[![Tests](https://img.shields.io/badge/tests-node%20--test-0ea5e9.svg)](tests/open_with.test.mjs)

[English](README.md) · **简体中文**

</div>

---

Antigravity 自带的 **Open In** 菜单里只有代码编辑器。**agy-open-with** 会把系统里能打开当前文件的应用（带真实图标、`默认` 标记和「选择其他应用…」）加到你平时就会用的两个菜单里：

| 入口 | 效果 |
| :--- | :--- |
| **对话中右键文件链接 → `Open In >`** | 多出一个 **系统打开方式** 分组，列出所有能打开该文件的应用 |
| **右侧栏文件预览 → 右上角 `⋮`** | 在「在访达中显示」下方多出 **打开方式** 分组（超过 6 个应用会折叠成「显示其余 N 个应用…」） |

不加侧栏面板，不往模型上下文里塞 MCP 工具，不改 `.asar`，也不用 `npm install`。

<table align="center">
  <tr>
    <td align="center"><img src="assets/screenshot-open-in.png" width="400" alt="对话右键 Open In 菜单中的系统应用" /></td>
    <td align="center"><img src="assets/screenshot-side-pane.png" width="234" alt="右侧栏 ⋮ 菜单中的打开方式" /></td>
  </tr>
  <tr>
    <td align="center"><sub>对话右键 → <code>Open In ›</code> → <b>System Apps</b></sub></td>
    <td align="center"><sub>右侧栏 <code>⋮</code> → <b>Open With</b></sub></td>
  </tr>
</table>

## 目录

- [特性](#特性)
- [快速开始](#快速开始)
- [工作原理](#工作原理)
- [平台支持](#平台支持)
- [安全与隐私](#安全与隐私)
- [常用命令](#常用命令)
- [常见问题](#常见问题)
- [项目结构](#项目结构)
- [参与贡献](#参与贡献)
- [许可证](#许可证)

## 特性

- 🔍 **实时查询系统**：按文件类型向系统查询能打开它的应用，没有写死的应用列表。macOS 上调用的是 `NSWorkspace.URLsForApplicationsToOpenURL`。
- 🖼️ **原生观感**：显示真实的 32×32 应用图标（缓存在磁盘），默认应用排在第一位，样式跟随 Antigravity 的明暗主题。
- 🧭 **两个入口**：对话里右键的 `Open In >` 子菜单，以及右侧栏的 `⋮` 菜单。没装船板右键菜单时，会弹出一个原生风格的菜单代替。
- ⚡ **资源占用低**：不在页面根节点上挂 `subtree` 级的 MutationObserver，后台进程空闲时 CPU 接近 0%。
- 🛡️ **启动加固**：只用 `execFile`（不经过 shell），应用白名单在服务端校验，路径检查会解析符号链接，并且拒绝启动可执行文件和脚本。
- 📦 **零依赖**：只用 Node.js 内置模块，`git clone` 下来就能用。

## 快速开始

**前置条件**

- **Node.js ≥ 22**（后台进程要用 Node 内置的全局 `WebSocket`）
- 启动 Antigravity 时要打开**远程调试**，这样它才会生成 `DevToolsActivePort` 文件：

  ```bash
  # macOS：先完全退出 Antigravity，然后执行
  open -a Antigravity --args --remote-debugging-port=0
  ```

  > 如果你装了船板主题补丁，这一步已经替你做好了。

**安装（macOS）**

```bash
git clone https://github.com/Carsonn-Liu/agy_open_with.git
cd agy_open_with
npm run install:local
```

这条命令会把运行文件复制到 `~/.local/share/agy-open-with`，然后安装并启动 `com.agy-open-with.native-menu-bridge` 这个 LaunchAgent。不用重启 Antigravity，几秒钟后菜单就会更新。

**Windows / Linux**

自动开机启动目前只支持 macOS。其他平台请手动运行后台进程（或者自己加到开机启动项里）：

```bash
node src/bridge/bridge_daemon.mjs
```

**卸载**

```bash
npm run uninstall:local   # 停止 LaunchAgent，并删除 ~/.local/share/agy-open-with
```

## 工作原理

```mermaid
sequenceDiagram
    participant UI as Antigravity 窗口
    participant D as bridge_daemon (Node)
    participant OS as 系统启动器

    D->>UI: 通过 DevToolsActivePort 连接 (CDP)
    D->>UI: Runtime.addBinding("__agOpenWithRpc") + 注入 menu_enhancer.js/.css
    UI->>UI: 用户打开 "Open In >" 或右侧栏 ⋮ 菜单
    UI->>D: __agOpenWithRpc({ action: "listApps", path })
    D->>OS: NSWorkspace / 注册表 / xdg-mime
    D-->>UI: 应用列表 + 图标
    UI->>D: __agOpenWithRpc({ action: "open", appTarget })
    D->>OS: execFile("open", ["-a", app, file])
```

- 后台进程是**主动连接** Antigravity 已经开着的调试端口，自己不监听任何端口。
- 只接受来自**主窗口默认执行上下文**的调用。iframe、MCP App、Sidecar 和内置浏览器里的网页都调不到这个接口。

## 平台支持

| 平台 | 应用发现 | 启动方式 | 系统选择器 | 开机启动 | 状态 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **macOS** | JXA 调用 `NSWorkspace` | `open -a` | `choose application` | LaunchAgent | ✅ 已实机测试 |
| **Windows** | 注册表 `OpenWithProgids` / `UserChoice` | 独立子进程启动 | `OpenAs_RunDLL` | 手动 | 🧪 仅单元测试 |
| **Linux** | `xdg-mime` + `mimeinfo.cache` | `gtk-launch` / `xdg-open` | — | 手动 | 🧪 仅单元测试 |

> 如果你在 Windows 或 Linux 上试过，欢迎[提 Issue](https://github.com/Carsonn-Liu/agy_open_with/issues) 说说效果。

## 安全与隐私

agy-open-with 用的是**运行时 CDP 注入**，不在插件沙箱里运行，所以下面把它碰到的所有东西都列出来：

| 范围 | 说明 |
| :--- | :--- |
| **CDP 连接** | 读取 `DevToolsActivePort`，只连接 Antigravity 主窗口（本地回环地址且标题以 "Antigravity" 结尾，或者 `vscode-file://`）。 |
| **会启动的进程** | macOS 上是 `osascript` / `open`，Windows 上是 `powershell.exe` / `rundll32.exe`，Linux 上是 `xdg-mime` / `gtk-launch` / `xdg-open`。一律用 `execFile` 加参数数组调用，不拼 shell 字符串。 |
| **启动策略** | 只能启动系统为这个文件报告的应用，或你在系统对话框里亲手选的应用。可执行文件和脚本（`.app`、`.command`、`.sh`、`.exe`、`.bat`、`.ps1`、`.desktop` 等）一律拒绝。 |
| **写入的文件** | 图标缓存放在 `$TMPDIR/agy-open-with-icons`，日志放在 `~/.gemini/cache/agy-open-with/`，LaunchAgent 配置放在 `~/Library/LaunchAgents/`。 |
| **网络** | 不联网，没有遥测，也不调用任何远程服务。 |

> [!WARNING]
> Antigravity 带着 `--remote-debugging-port` 运行时，**本机任何进程**都能通过 CDP 控制它。这是 Chromium 调试端口本身的特性，跟本项目无关。只有在你信任本机运行的软件时才建议打开。

## 常用命令

```bash
npm run install:local    # 干净复制运行文件 + 安装/重启 LaunchAgent
npm run dev:sync         # 把运行目录软链到本仓库，方便开发
npm run status           # 查看安装和 LaunchAgent 状态（JSON）
npm run diagnose         # 查看 CDP 连接目标、注入版本、接口状态（JSON）
npm run uninstall:local  # 停止 LaunchAgent 并删除运行文件
npm test                 # 跑单元测试（node --test，零依赖）
```

## 常见问题

<details>
<summary><b>菜单里没有出现系统应用</b></summary>

1. 运行 `npm run diagnose`。如果 `ports` 是空的，说明 Antigravity 启动时没带 `--remote-debugging-port`。
2. 找一个 `"matched": true` 的连接目标，看它的 `enhancerVersion` 是不是 `null`。
3. 查看 `~/.gemini/cache/agy-open-with/bridge.err.log`。如果里面有 `Node.js >= 22 is required`，说明 LaunchAgent 用到了旧版 Node。升级 Node 后重新运行 `npm run install:local`。

</details>

<details>
<summary><b>提示 "Refusing to launch an executable or script file"</b></summary>

这是故意的。Open With 不会把可执行文件或脚本交给系统去启动。需要的话，用「在访达中显示」找到文件，自己手动打开。

</details>

<details>
<summary><b>我用的是 nvm / fnm / volta</b></summary>

如果 `/opt/homebrew/bin/node` 或 `/usr/local/bin/node` 存在且版本 ≥ 22，安装脚本会优先用它们。否则会把你运行安装命令时用的那个 Node 的路径写进 LaunchAgent。以后如果你删掉了这个 Node 版本，重新运行一次 `npm run install:local` 就行。

</details>

## 项目结构

```text
agy-open-with/
├── src/
│   ├── core/open_with.mjs        # 系统应用发现、图标缓存、白名单、安全启动
│   └── bridge/
│       ├── bridge_daemon.mjs     # CDP 桥接（不监听端口）+ --diagnose
│       ├── menu_enhancer.js      # 接管 "Open In >" 和右侧栏 ⋮ 菜单
│       ├── menu_enhancer.css     # 跟随主题的菜单样式
│       └── install.mjs           # macOS LaunchAgent 安装/重启/状态/卸载
├── scripts/install.mjs           # 本地安装和 --link 开发同步命令
├── tests/open_with.test.mjs      # 零依赖测试
└── assets/logo.svg
```

## 参与贡献

欢迎提 Issue 和 PR，尤其欢迎 **Windows 和 Linux 上的实机测试反馈**。

```bash
npm run dev:sync   # 修改 src/ 后刷新 Antigravity 窗口即可
npm test
```

## 许可证

[MIT](LICENSE) © 2026 agy-open-with contributors
