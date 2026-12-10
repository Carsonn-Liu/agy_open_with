<div align="center">

<img src="assets/logo.svg" width="96" height="96" alt="agy-open-with logo" />

<h1>agy-open-with</h1>

<p><b>让 Google Antigravity 里的任意文件，一键用你真正想用的桌面应用打开。</b><br/>
PDF 用「预览」，PSD 用 Photoshop，DOCX 用 Word，在对话或右侧栏里直接打开。</p>

[![Mentioned in Awesome Antigravity Plugins](https://img.shields.io/badge/Awesome-Antigravity%20Plugins-6366f1?logo=google&logoColor=white)](https://github.com/biTQ-m/awesome-antigravity-plugins)
[![License: MIT](https://img.shields.io/badge/license-MIT-2563eb.svg)](LICENSE)
[![Node.js >= 18](https://img.shields.io/badge/node-%3E%3D18-339933?logo=node.js&logoColor=white)](package.json)
[![Zero dependencies](https://img.shields.io/badge/dependencies-0-16a34a.svg)](package.json)
[![Platform](https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-6366f1.svg)](#平台支持)
[![Tests](https://github.com/Carsonn-Liu/agy_open_with/actions/workflows/test.yml/badge.svg)](https://github.com/Carsonn-Liu/agy_open_with/actions/workflows/test.yml)

[English](README.md) · **简体中文**

</div>

---

Antigravity 自带的 **Open In** 菜单里只有代码编辑器。**agy-open-with** 是一个 Antigravity 插件，它会把系统里能打开当前文件的应用（带真实图标、`默认` 标记和「选择其他应用…」）加到你平时就会用的两个菜单里：

| 入口 | 效果 |
| :--- | :--- |
| **对话中右键文件链接** | 弹出打开方式菜单，列出所有能打开该文件的应用（装了船板时，则加在它的 `Open In >` 里） |
| **右侧栏文件预览 → 右上角 `⋮`** | 在「在访达中显示」下方多出 **打开方式** 分组（超过 6 个应用会折叠成「显示其余 N 个应用…」） |

不加侧栏面板，不往模型上下文里塞 MCP 工具，不改 `.asar`，也不用 `npm install`。装上就能用，装了船板右键菜单也能兼容。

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

- 🧩 **正式的 Antigravity 插件**：放进 `~/.gemini/config/plugins/` 就装好了。由 `SessionStart` 钩子自动启动后台进程。插件不带任何 MCP 工具、技能或规则，不占模型上下文。
- 🔍 **实时查询系统**：按文件类型向系统查询能打开它的应用，没有写死的应用列表。macOS 上调用的是 `NSWorkspace.URLsForApplicationsToOpenURL`。
- 🖼️ **原生观感**：显示真实的 32×32 应用图标（缓存在磁盘），默认应用排在第一位，样式跟随 Antigravity 的明暗主题。
- 🧭 **装不装船板都能用**：装了[船板](https://github.com/Anarcadia/chuanban-antigravity-theme-patch)右键菜单时，会在它的 `Open In >` 子菜单里加一个 **系统打开方式** 分组。没装时，右键文件链接会弹出一个风格一致的打开方式菜单（按住 Shift 再右键，仍然是 Antigravity 自带的菜单）。右侧栏 `⋮` 菜单两种情况都能用。
- ⚡ **资源占用低**：不在页面根节点上挂 `subtree` 级的 MutationObserver，后台进程 CPU 接近 0%；禁用或卸载插件后自动撤掉页面注入并退出；Antigravity 关闭 2 分钟后自己退出。
- 🛡️ **启动加固**：只用 `execFile`（不经过 shell），应用白名单在服务端校验，路径检查会解析符号链接，拒绝启动可执行文件和脚本，出错时右下角给出轻提示。
- 📦 **零依赖**：只用 Node.js 内置模块（兼容 Node 18+），不用 `npm install`。

## 快速开始

**前置条件**

- **Node.js ≥ 18**，并且能在 `PATH` 里直接用 `node` 调到（Node 22+ 用内置 `WebSocket`，Node 18–21 自动回退到零依赖 RFC 6455 客户端）
- 启动 Antigravity 时要打开**远程调试**，这样它才会生成 `DevToolsActivePort` 文件：

  ```bash
  # macOS：先完全退出 Antigravity，然后执行
  open -a Antigravity --args --remote-debugging-port=0
  ```

  > 如果你装了船板主题补丁，这一步已经替你做好了。

**安装**

```bash
git clone https://github.com/Carsonn-Liu/agy_open_with.git ~/.gemini/config/plugins/agy-open-with
```

然后新建一个对话。插件的 `SessionStart` 钩子会启动后台进程，几秒钟后菜单就会更新。之后可以在 **Customizations → Plugins** 里随时开关这个插件。

> Windows 上请克隆到 `%USERPROFILE%\.gemini\config\plugins\agy-open-with`。

**更新**

```bash
git -C ~/.gemini/config/plugins/agy-open-with pull
```

下一个对话会自动用上新版本（钩子发现版本变了会重启后台进程）。

**卸载**

在 **Customizations → Plugins** 里禁用或移除插件，或者直接删除 `~/.gemini/config/plugins/agy-open-with`。几秒钟内后台进程会自动清理页面注入并退出；想在仓库目录里马上停掉并卸载，运行 `npm run uninstall:local`。

> 从 v0.1.x 升级？插件第一次启动时，会自动删掉旧的 LaunchAgent 和 `~/.local/share/agy-open-with`。

## 工作原理

1. 每次新建对话时，插件的 `SessionStart` 钩子会运行 `ensure_daemon.mjs`。它确保系统里只有一个最新版本的后台进程在跑，然后只输出 `{}`，不往对话里加任何内容。
2. 后台进程（`bridge_daemon.mjs`）读取 Antigravity 的 `DevToolsActivePort` 文件，**主动连接**它已经开着的调试端口。它自己不监听任何端口。
3. 它往 Antigravity 主窗口里注入 `menu_enhancer.js` 和 `.css`，外加一个调用接口 `__agOpenWithRpc`。
4. 你打开文件菜单时，注入的脚本会问后台进程：哪些应用能打开这个文件？后台进程去问系统（macOS 用 NSWorkspace，Windows 查注册表，Linux 用 `xdg-mime`），再把应用名和图标传回来。
5. 你点了某个应用后，后台进程先核对它在不在系统刚才返回的列表里，然后用 `execFile` 启动（macOS 上就是 `open -a <应用> <文件>`）。

后台进程只接受来自**主窗口默认执行上下文**的调用。iframe、MCP App、Sidecar 和内置浏览器里的网页都调不到这个接口。

## 平台支持

| 平台 | 应用发现 | 启动方式 | 系统选择器 | 状态 |
| :--- | :--- | :--- | :--- | :--- |
| **macOS** | JXA 调用 `NSWorkspace` | `open -a` | `choose application` | ✅ 已实机测试 |
| **Windows** | 注册表 `OpenWithProgids` / `UserChoice` | 独立子进程启动 | `OpenAs_RunDLL` | 🧪 仅单元测试 |
| **Linux** | `xdg-mime` + `mimeinfo.cache` | `gtk-launch` / `xdg-open` | — | 🧪 仅单元测试 |

所有平台上，后台进程都由插件钩子自动启动。

> 如果你在 Windows 或 Linux 上试过，欢迎[提 Issue](https://github.com/Carsonn-Liu/agy_open_with/issues) 说说效果。

## 安全与隐私

agy-open-with 用的是**运行时 CDP 注入**，超出了普通插件的能力范围，所以下面把它碰到的所有东西都列出来：

| 范围 | 说明 |
| :--- | :--- |
| **插件钩子** | 只有一个 `SessionStart` 钩子：`node ./src/bridge/ensure_daemon.mjs`。它只输出 `{}`，不读也不改对话内容。 |
| **CDP 连接** | 读取 `DevToolsActivePort`，只连接 Antigravity 主窗口（本地回环地址且标题以 "Antigravity" 结尾，或者 `vscode-file://`）。 |
| **会启动的进程** | 后台进程本身；macOS 上还有 `osascript` / `open`，Windows 上是 `powershell.exe` / `rundll32.exe`，Linux 上是 `xdg-mime` / `gtk-launch` / `xdg-open`。一律用 `execFile` 加参数数组调用，不拼 shell 字符串。 |
| **启动策略** | 只能启动系统为这个文件报告的应用，或你在系统对话框里亲手选的应用。可执行文件和脚本（`.app`、`.command`、`.sh`、`.exe`、`.bat`、`.ps1`、`.desktop` 等）一律拒绝。 |
| **读写的文件** | 只读检查 `~/.gemini/config/config.json`（仅用于判断插件是否被禁用）；图标缓存放在 `$TMPDIR/agy-open-with-icons`，锁文件和限制大小（512 KB）的日志放在 `~/.gemini/cache/agy-open-with/`。 |
| **网络** | 不联网，没有遥测，也不调用任何远程服务。 |

> [!WARNING]
> Antigravity 带着 `--remote-debugging-port` 运行时，**本机任何进程**都能通过 CDP 控制它。这是 Chromium 调试端口本身的特性，跟本项目无关。只有在你信任本机运行的软件时才建议打开。

## 常用命令

开发时在仓库目录里使用：

```bash
npm run dev:sync         # 把插件目录软链到本仓库，并重启后台进程
npm run install:local    # 把插件干净复制到 ~/.gemini/config/plugins，并重启后台进程
npm run status           # 查看插件安装和后台进程状态（JSON）
npm run diagnose         # 查看 CDP 连接目标、注入版本、接口状态（JSON）
npm run uninstall:local  # 停止后台进程并删除已安装的插件
npm test                 # 跑单元测试（node --test，零依赖）
```

## 常见问题

<details>
<summary><b>菜单里没有出现系统应用</b></summary>

1. 先新建一个对话。后台进程是由插件的 `SessionStart` 钩子启动的。
2. 运行 `npm run diagnose`。如果 `ports` 是空的，说明 Antigravity 启动时没带 `--remote-debugging-port`。如果 `daemon` 是 `null`，说明钩子没把后台进程拉起来（见下一条）。
3. 找一个 `"matched": true` 的连接目标，看它的 `enhancerVersion` 是不是 `null`。
4. 查看 `~/.gemini/cache/agy-open-with/bridge.err.log`。

</details>

<details>
<summary><b>我用的是 nvm / fnm / volta</b></summary>

钩子直接运行 `node`，用的是 Antigravity 进程看到的 `PATH`。从程序坞启动的应用，可能找不到版本管理器装的 Node。如果后台进程一直起不来，可以全局装一个 Node ≥ 18（比如 `brew install node`），或者在 `node -v` 显示 18 以上的终端里启动 Antigravity。

</details>

<details>
<summary><b>提示 "Refusing to launch an executable or script file"</b></summary>

这是故意的。Open With 不会把可执行文件或脚本交给系统去启动。需要的话，用「在访达中显示」找到文件，自己手动打开。

</details>

<details>
<summary><b>想用回 Antigravity 自带的右键菜单</b></summary>

右键文件链接时按住 **Shift**，或者在 **Customizations → Plugins** 里关掉这个插件。

</details>

## 项目结构

```text
agy-open-with/
├── plugin.json                   # Antigravity 插件清单
├── hooks.json                    # SessionStart 钩子 -> ensure_daemon.mjs
├── src/
│   ├── core/open_with.mjs        # 系统应用发现、图标缓存、白名单、安全启动
│   └── bridge/
│       ├── ensure_daemon.mjs     # 钩子入口：启动或升级唯一的后台进程
│       ├── bridge_daemon.mjs     # CDP 桥接（不监听端口）+ --diagnose
│       ├── ws_client.mjs         # 零依赖 RFC 6455 WebSocket 回退实现（Node 18–21）
│       ├── runtime.mjs           # 锁文件、禁用/卸载检测、日志限额、旧版迁移
│       ├── menu_enhancer.js      # 右键菜单、船板 "Open In >"、右侧栏 ⋮ 菜单
│       └── menu_enhancer.css     # 跟随主题的菜单与提示样式
├── .github/workflows/test.yml    # 三平台 CI（macOS / Linux / Windows × Node 18/20/22）
├── scripts/install.mjs           # 开发用安装 / --link 同步 / 卸载命令
├── tests/open_with.test.mjs      # 零依赖测试
└── assets/logo.svg
```

## 参与贡献

欢迎提 Issue 和 PR，尤其欢迎 **Windows 和 Linux 上的实机测试反馈**。

```bash
npm run dev:sync   # 把插件软链到本仓库；修改 src/ 后重新运行一次
npm test
```

## 许可证

[MIT](LICENSE) © 2026 agy-open-with contributors
