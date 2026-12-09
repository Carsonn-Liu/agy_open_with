<p align="center">
  <img src="assets/logo.svg" width="72" height="72" alt="agy-open-with logo" />
</p>

# agy-open-with

[English](README.md) · **简体中文**

为 **Google Antigravity** 打造的极简、**零依赖**原生 **「打开方式（Open With）」** 增强工具——让对话里产出或右侧栏预览的任意文件（`.pdf`、`.psd`、`.docx`、图片、表格、设计稿等），都可以直接调用系统里已安装的外部桌面应用打开（如 **PdfCraft**、**Preview**、**PhotoCraft**、**Word** 等），不再局限于代码编辑器。

无多余侧栏面板、无 Agent MCP 工具/上下文开销、零改 `.asar`、零监听端口、无需 `npm install`。

## 两大原生入口

1. **对话文件链接右键 → `Open In >`（系统打开方式 / System Apps）**
   - 直接在 Antigravity / 船板主题原生的文件右键 **`Open In >`** 子菜单下追加系统可用应用（带真实 macOS 应用图标、`Default` 默认标记、`选择其他应用…`）。
   - 未安装船板主题时，右键 `file://` 文件链接会自动弹出原生风格独立菜单。
2. **右侧栏文件预览顶部 `⋮` 三点菜单 → `Open With`**
   - 在右侧栏打开任意 PDF / 图片 / Markdown / 代码文件后，点击右上角 **`⋮`**，直接在 **`Reveal in Finder`** 下方展示本机可打开该文件的全部应用，一键唤起（超过 6 个应用时自动折叠为 `Show N more…`）。

## 核心特性

- **系统原生「打开方式」自动发现（非写死列表）**
  - **macOS**（已实机验证）：单次 JXA 调用 AppKit `NSWorkspace.URLsForApplicationsToOpenURL`，同步提取并磁盘缓存 32×32 PNG 原生图标，支持系统「选择其他应用」弹窗。
  - **Windows**（已通过命令构建单测）：读取注册表 `OpenWithProgids` / `UserChoice`，支持拉起原生 `OpenAs_RunDLL`。
  - **Linux**（已通过命令构建单测）：基于 `xdg-mime` + `.desktop` 解析与 `gtk-launch`。
- **低开销、不卡顿**
  - 基于本机 `DevToolsActivePort` + `Runtime.addBinding('__agOpenWithRpc')` 通信，零开放端口、不触发 CSP 拦截。
  - 页面主体 `#root` 零 `subtree: true` 监听；侧栏 `⋮` 菜单采用顶部栏事件驱动按需扫描，后台进程 CPU 接近 `0%`。
- **安全边界**
  - 全链路严格使用 `execFile`（零 shell 拼接，防文件名注入）。
  - 服务端维护已发现应用白名单，拒绝执行未授权可执行文件。
  - 符号链接规范化校验，支持路径边界检查。
- **零外部依赖**
  - 仅使用 Node.js 20+ 内置模块，克隆后无需 `npm install` 即可直接安装与运行测试。

## 前置条件

- **Node.js >= 20**
- Antigravity 已生成 `DevToolsActivePort`（如果你已使用船板主题补丁，默认已开启；否则启动 Antigravity 时加上 `--remote-debugging-port=0`）。

## 快速安装

### macOS（一键安装 LaunchAgent 后台服务）

```bash
git clone https://github.com/Carsonn-Liu/agy_open_with.git
cd agy_open_with
npm run install:local
```

脚本会将运行文件同步至 `~/.local/share/agy-open-with` 并注册启动 `com.agy-open-with.native-menu-bridge` 后台服务。**无需重启 Antigravity**，几秒内自动热生效。

### 常用命令

```bash
npm run dev:sync         # 开发软链模式（~/.local/share/agy-open-with -> 当前仓库）并重启服务
npm run status           # 查看安装状态与后台服务 PID（JSON）
npm run diagnose         # 诊断 CDP 连接目标与注入版本（JSON）
npm run uninstall:local  # 无损停止并卸载 LaunchAgent 与本地运行文件
npm test                 # 运行零依赖单元测试（Node 内置 test runner）
```

### Windows / Linux

目前自动托管服务支持 macOS LaunchAgent；在 Windows 或 Linux 上可直接前台/开机自启运行桥接进程：

```bash
node src/bridge/bridge_daemon.mjs
```

## 目录结构

```text
agy-open-with/
├── src/
│   ├── core/open_with.mjs         # 跨平台应用发现、图标缓存与安全 execFile 启动核心
│   └── bridge/
│       ├── bridge_daemon.mjs      # 零端口 DevToolsActivePort 桥接守护进程 + --diagnose
│       ├── menu_enhancer.js       # 增强 (1) 右键 Open In > 与 (2) 侧栏 ⋮ 菜单
│       ├── menu_enhancer.css      # 适配船板与 Antigravity 原生暗/亮色主题样式
│       └── install.mjs            # macOS LaunchAgent 安装 / 重启 / 状态 / 卸载
├── scripts/install.mjs            # 本地安装与 --link 开发同步脚本
├── tests/open_with.test.mjs       # 零依赖 Node 单元测试
└── assets/logo.svg
```

## 开源协议

[MIT](LICENSE)
