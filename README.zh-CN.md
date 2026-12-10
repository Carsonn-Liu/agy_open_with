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

- 🧩 **正式的 Antigravity 插件**：放进 `~/.gemini/config/plugins/` 就装好了。以无界面 Sidecar（`has_web_ui: false`）形式由 Antigravity 直接托管——无钩子、无 MCP 工具、无技能、无规则，不占模型上下文。
- 🔄 **生命周期 100% 跟随 Antigravity**：打开 Antigravity 立即生效（不用新建对话，旧对话也能直接用）；退出 Antigravity 或禁用插件时瞬间退出，绝不在后台残留进程。
- 🔍 **实时查询系统**：按文件类型向系统查询能打开它的应用，没有写死的应用列表。macOS 上调用的是 `NSWorkspace.URLsForApplicationsToOpenURL`。
- 🖼️ **原生观感**：显示真实的 32×32 应用图标（缓存在磁盘），默认应用排在第一位，样式跟随 Antigravity 的明暗主题。
- 🧭 **装不装船板都能用**：装了[船板](https://github.com/Anarcadia/chuanban-antigravity-theme-patch)右键菜单时，会在它的 `Open In >` 子菜单里加一个 **系统打开方式** 分组。没装时，右键文件链接会弹出一个风格一致的打开方式菜单（按住 Shift 再右键，仍然是 Antigravity 自带的菜单）。右侧栏 `⋮` 菜单两种情况都能用。
- ⚡ **资源占用低**：不在页面根节点上挂 `subtree` 级的 MutationObserver，CPU 接近 0%，直接跑在 Antigravity 内置的 Node 运行时上（无需用户另装 Node）。
- 🛡️ **启动加固**：只用 `execFile`（不经过 shell），应用白名单在服务端校验，路径检查会解析符号链接，拒绝启动可执行文件和脚本，出错时右下角给出轻提示。
- 📦 **零依赖**：只用 Node.js 内置模块，不用 `npm install`。

## 快速开始

**前置条件**

- 启动 Antigravity 时要打开**远程调试**，这样它才会生成 `DevToolsActivePort` 文件：

  ```bash
  # macOS：先完全退出 Antigravity，然后执行
  open -a Antigravity --args --remote-debugging-port=0
  ```

  > 如果你装了船板主题补丁，这一步已经替你做好了。

  没装船板？运行下面这条命令**一次**就行（它不会常驻后台，也不会自己重启 Antigravity）：

  ```bash
  node ~/.gemini/config/plugins/agy-open-with/scripts/enable_cdp.mjs
  ```

  - **macOS**：生成 `~/Applications/Antigravity (Open With).app`，以后用它（或放进程序坞）代替 Antigravity.app 启动。如果 Antigravity 已经在不带远程调试的状态下运行，它会先弹窗问你，确认后才退出并重新打开。
  - **Windows**：给桌面和开始菜单里的 Antigravity 快捷方式加上这个参数。
  - **Linux**：写一个用户级的 `antigravity.desktop` 覆盖文件。

  加 `--remove` 可以撤销。如果远程调试没开，插件会弹一条桌面通知提醒（每天最多一次，设置 `AGY_OW_NO_NOTIFY=1` 可关闭），并把轮询逐步放慢到每分钟一次。
- *（可选）*仅在跑单元测试或脱离插件手动运行桥接时才需要本机 **Node.js ≥ 18**；作为插件安装时直接使用 Antigravity 自带的 Node 运行时。

**安装**

```bash
git clone https://github.com/Carsonn-Liu/agy_open_with.git ~/.gemini/config/plugins/agy-open-with
```

Antigravity 会在 ~1 秒内自动发现插件并拉起无界面桥接 Sidecar——无需重启、也无需新建对话，打开现有对话即可使用。随时可以在 **Customizations → Plugins** 里开关。

> Windows 上请克隆到 `%USERPROFILE%\.gemini\config\plugins\agy-open-with`。

**更新**

```bash
git -C ~/.gemini/config/plugins/agy-open-with pull
```

在 **Customizations → Plugins** 里开关一次插件（或重启 Antigravity）即可加载新版本。

**卸载**

在 **Customizations → Plugins** 里禁用或移除插件，或者直接删除 `~/.gemini/config/plugins/agy-open-with`。Antigravity 会立刻终止 Sidecar，桥接在退出前自动撤掉页面注入。

> 从 v0.1–v0.3 升级？Sidecar 启动时会自动停掉旧版残留的独立后台进程并清理旧 LaunchAgent。

## 工作原理

1. Antigravity 的 `language_server` 将 `sidecars/bridge/main.mjs` 作为无界面 Sidecar（`has_web_ui: false`）直接托管，因此桥接与 Antigravity 同生共死，禁用或卸载插件时也会立即终止。
2. 桥接进程（`bridge_daemon.mjs`）读取 Antigravity 的 `DevToolsActivePort` 文件，**主动连接**它已经开着的调试端口。它自己不监听任何端口。
3. 它往 Antigravity 主窗口里注入 `menu_enhancer.js` 和 `.css`，外加一个调用接口 `__agOpenWithRpc`。
4. 你打开文件菜单时，注入的脚本会问桥接进程：哪些应用能打开这个文件？桥接去问系统（macOS 用 NSWorkspace，Windows 查注册表，Linux 用 `xdg-mime`），再把应用名和图标传回来。
5. 你点了某个应用后，桥接先核对它在不在系统刚才返回的列表里，然后用 `execFile` 启动（macOS 上就是 `open -a <应用> <文件>`）。

后台进程只接受来自**主窗口默认执行上下文**的调用。iframe、MCP App、Sidecar 和内置浏览器里的网页都调不到这个接口。

## 平台支持

| 平台 | 应用发现 | 启动方式 | 系统选择器 | 状态 |
| :--- | :--- | :--- | :--- | :--- |
| **macOS** | JXA 调用 `NSWorkspace` | `open -a` | `choose application` | ✅ 已实机测试 |
| **Windows** | 注册表 `OpenWithProgids` / `UserChoice` | 独立子进程启动 | `OpenAs_RunDLL` | 🧪 仅单元测试 |
| **Linux** | `xdg-mime` + `mimeinfo.cache` | `gtk-launch` / `xdg-open` | — | 🧪 仅单元测试 |

所有平台上，桥接都以无界面 Sidecar 由 Antigravity 直接托管启停。

> 如果你在 Windows 或 Linux 上试过，欢迎[提 Issue](https://github.com/Carsonn-Liu/agy_open_with/issues) 说说效果。

## 安全与隐私

agy-open-with 用的是**运行时 CDP 注入**，超出了普通插件的能力范围，所以下面把它碰到的所有东西都列出来：

| 范围 | 说明 |
| :--- | :--- |
| **无界面 Sidecar** | `sidecars/bridge/sidecar.json`（`has_web_ui: false`、`command: "node"`），由 Antigravity `language_server` 托管——无钩子、无 MCP 工具、无多余侧栏面板。 |
| **CDP 连接** | 读取 `DevToolsActivePort`，只连接 Antigravity 主窗口（本地回环地址且标题以 "Antigravity" 结尾，或者 `vscode-file://`）。 |
| **会启动的进程** | macOS 上是 `osascript` / `open`，Windows 上是 `powershell.exe` / `rundll32.exe`，Linux 上是 `xdg-mime` / `gtk-launch` / `xdg-open`。一律用 `execFile` 加参数数组调用，不拼 shell 字符串。 |
| **启动策略** | 只能启动系统为这个文件报告的应用，或你在系统对话框里亲手选的应用。可执行文件和脚本（`.app`、`.command`、`.sh`、`.exe`、`.bat`、`.ps1`、`.desktop` 等）一律拒绝。 |
| **写入的文件** | 图标缓存放在 `$TMPDIR/agy-open-with-icons`，锁文件放在 `~/.gemini/cache/agy-open-with/`（仅独立 CLI 模式会只读检查 `~/.gemini/config/config.json`）。 |
| **网络** | 不联网，没有遥测，也不调用任何远程服务。 |
| **远程调试辅助脚本** | `scripts/enable_cdp.mjs` 只在你手动运行时才执行，只改一处启动器或快捷方式（`--remove` 可撤销），不经你同意绝不重启 Antigravity。 |

> [!WARNING]
> Antigravity 带着 `--remote-debugging-port` 运行时，**本机任何进程**都能通过 CDP 控制它。这是 Chromium 调试端口本身的特性，跟本项目无关。只有在你信任本机运行的软件时才建议打开。

## 常用命令

开发时在仓库目录里使用：

```bash
npm run dev:sync         # 把插件目录软链到本仓库，并重启后台进程
npm run install:local    # 把插件干净复制到 ~/.gemini/config/plugins，并重启后台进程
npm run status           # 查看插件安装和后台进程状态（JSON）
npm run diagnose         # 查看 CDP 连接目标、注入版本、接口状态（JSON）
npm run enable-cdp       # 一次性：生成带远程调试的启动器/快捷方式
npm run uninstall:local  # 停止后台进程并删除已安装的插件
npm test                 # 跑单元测试（node --test，零依赖）
```

## 常见问题

<details>
<summary><b>菜单里没有出现系统应用</b></summary>

1. 确认 **Open With** 已在 **Customizations → Plugins** 里启用。
2. 运行 `npm run diagnose`。如果 `ports` 是空的，说明 Antigravity 启动时没带 `--remote-debugging-port`，运行一次 `scripts/enable_cdp.mjs` 即可（见快速开始）。
3. 确认输出里有 `"daemon": { "managedBy": "sidecar", ... }`，以及 `"matched": true` 且 `enhancerVersion` 不是 `null`。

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
├── sidecars/bridge/
│   ├── sidecar.json              # 无界面 Sidecar 清单（has_web_ui: false）
│   └── main.mjs                  # 由 Antigravity 托管的 Sidecar 入口
├── src/
│   ├── core/open_with.mjs        # 系统应用发现、图标缓存、白名单、安全启动
│   └── bridge/
│       ├── bridge_daemon.mjs     # CDP 桥接（不监听端口）+ --diagnose
│       ├── ws_client.mjs         # 零依赖 RFC 6455 WebSocket 回退实现（Node 18–21）
│       ├── runtime.mjs           # 锁文件、孤儿/禁用检测、旧版迁移
│       ├── menu_enhancer.js      # 右键菜单、船板 "Open In >"、右侧栏 ⋮ 菜单
│       └── menu_enhancer.css     # 跟随主题的菜单与提示样式
├── .github/workflows/test.yml    # 三平台 CI（macOS / Linux / Windows × Node 18/20/22）
├── scripts/install.mjs           # 开发用安装 / --link 同步 / 卸载命令
├── scripts/enable_cdp.mjs        # 一次性开启远程调试的启动器/快捷方式工具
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
