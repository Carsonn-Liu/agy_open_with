# agy-open-with

[English](README.md) · **简体中文**

为 **Google Antigravity** 打造的跨平台 **「打开方式（Open With）」** 插件——让任意工作区文件（如 `.pdf`、`.psd`、`.docx`、图片、设计稿等）可以直接用系统里已安装的外部桌面应用打开（例如 **PdfCraft**、**Preview**、**PhotoCraft**、**Word** 等），不再局限于代码编辑器。

本项目采用 **「共享零依赖核心 + 两种可选使用模式」** 架构，你可以按自己的习惯与安全边界自由选择：

| 模式 | 安全边界 | 使用体验 | 适用人群 |
| :--- | :---: | :--- | :--- |
| **模式一（默认）**<br>官方 MCP App 插件 | 🟢 **Standard Sandboxed**<br>零 CDP、零监听端口、纯官方协议 | 在右侧 `+` 菜单打开 **Open With** 面板浏览文件树并右键选任意外部 App；同时给 Agent 提供 `open_file_externally` 等 MCP 工具 | 希望 100% 遵循官方协议、零侵入、不想开调试端口的用户 |
| **模式二（可选）**<br>原生右键 `Open In >` 菜单增强 | 🔵 **Extended Scope**<br>通过本机 `DevToolsActivePort` 注入，零改包、零端口 | 直接在 AGY（及船板主题）**原生的文件右键 `Open In >`** 菜单里追加「系统打开方式」列表（含 macOS 真实应用图标、默认标记、`选择其他应用…`） | 习惯直接在对话/原生文件链接上右键打开外部 App、且已开启 CDP（如船板用户）的用户 |

---

## 核心特性

- **系统原生「打开方式」自动发现（非写死列表）**：
  - **macOS**：调用 AppKit `NSWorkspace.URLsForApplicationsToOpenURL`，与 Finder 右键「打开方式」一致，自动带出 `PdfCraft`、`Preview`、`PhotoCraft`、`Word` 等并提取缓存 32×32 原生应用图标。
  - **Windows**：读取注册表 `OpenWithProgids` / `UserChoice`，并支持拉起原生 `OpenAs_RunDLL`「选择其他应用」窗口。
  - **Linux**：基于 `xdg-mime` 与 `.desktop` 文件解析。
- **严格安全边界**：
  - 全链路使用 `execFile`（零 shell 字符串拼接，防文件名命令注入）。
  - 服务端严格维护已发现应用的白名单，拒绝执行未授权的任意可执行文件。
  - 符号链接规范化校验，阻断目录穿越。
- **零运行时依赖**：构建好的单文件 `dist/app.html` 已内置，MCP 服务端与核心引擎仅依赖 Node.js 20+ 内置模块。

---

## 安装方式

### 一、安装模式一（🟢 官方零 CDP 插件，推荐所有用户）

将仓库复制到 Antigravity 插件目录即可（首次源码安装如需自行构建 UI，可执行 `npm install && npm run build`）：

```bash
git clone <your-repo-url> ~/.gemini/config/plugins/agy-open-with
# 如仓库未包含预构建产物 dist/app.html，再运行：
cd ~/.gemini/config/plugins/agy-open-with && npm install && npm run build
```

然后重启或重载一次 Antigravity：
- 在右侧边栏 `+` 菜单打开 **Open With**，右键任意文件即可选择系统里所有可用外部应用；
- 也可以在对话里直接让 Agent 调用 `open_file_externally`（例如：“用 PdfCraft 打开这份 PDF”）。

### 二、按需开启模式二（🔵 原生右键 `Open In >` 菜单增强）

> 前置条件：Antigravity 已通过 `DevToolsActivePort` 开启本地调试端口（如果你已经装了船板主题补丁，默认已就绪）。

**macOS 一键安装后台桥接服务（LaunchAgent）：**

```bash
node ~/.gemini/config/plugins/agy-open-with/extras/native-menu/install.mjs install --json
```

安装完成后无需重启 Antigravity，几秒内生效：
- **配合船板主题**：右键任意文件链接 → 悬停 **`Open In >`（打开方式）**，下方自动追加 **「系统打开方式」** 分区（如 `PdfCraft（默认）`、`Preview`、`选择其他应用…`）。
- **无船板主题**：右键对话中的 `file://` 文件链接时自动弹出独立「打开方式」菜单。

**查看状态 / 无损卸载模式二：**

```bash
node ~/.gemini/config/plugins/agy-open-with/extras/native-menu/install.mjs status --json
node ~/.gemini/config/plugins/agy-open-with/extras/native-menu/install.mjs uninstall --json
```

---

## 开发与测试

```bash
npm install
npm run build   # 打包单文件 CSP-safe MCP App (dist/app.html)
npm test        # 运行核心引擎、安全边界与 MCP 协议测试
```
