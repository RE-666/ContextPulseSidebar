# Context Pulse Sidebar (`v2.2.1`)

**中文** | [English](README.en.md)

适用于 **Google Antigravity** 的实时上下文窗口监控与一键 `/compact` 接力侧边栏插件（MCP App + Lifecycle Hooks）。每个对话拥有独立绑定的右侧面板，随时掌握上下文占用、舒适区警戒线、缓存命中率、单步增量与接力压缩时机。

---

## 核心特性

- **每对话独立绑定侧边栏（`bound`）**：右侧面板严格绑定当前对话（支持宿主演示元信息自动绑定，以及老会话首条新消息 `waiting-bind` → `provisional-hook` 秒级接管），多标签并行聊天互不串台。
- **动态舒适区标尺（Comfort-First Scale）**：`Auto` 模式下优先以模型推荐舒适上限（默认 `200K`）作为 100% 标尺；一旦超出自动切换至模型真实硬上限（如 Gemini 4 Neon 已校准为 `512K`，其余 Gemini 为 `1M` / `2M`，Claude/o-series 为 `200K`），并在进度条上标出蓝色舒适区刻度线与黄色/红色分级预警。
- **零滚动紧凑设计**：单行顶栏（模型名 + 实时状态点 + 绑定角标 `🔒 #shortId` + 刷新）+ 核心指标条（`缓存命中率`、`压缩次数`、`最近耗时`）+ 一键 **✨ 一键摘要接力** / **📋 复制 `/compact`**。
- **按需展开的诊断抽屉**：默认折叠且按会话持久化展开状态，展开后可查看交互式上下文趋势 SVG 图表、5 列 **步骤增量（`+Δ`）** 排查表（高亮 `≥20K` 陡增与 `⚡` 压缩点），以及多模型协作分布。
- **新对话自动静默打开**：内置 `rules/AGENTS.md` 规则，新对话首轮自动在右侧开启并绑定 Context Pulse。
- **全局总览视图（`global`）**：从 Antigravity 左侧栏打开，可切换与查看本机全部活跃会话。

---

## 环境要求

- **Google Antigravity**（支持 MCP Apps 与 Plugins）
- **Node.js `>= 20.0.0`**（Windows / macOS / Linux 均可）

---

## 快速安装

### 方式一：一行命令在线安装（推荐，无需 Git 与编译）

脚本会自动从 [GitHub Releases](https://github.com/RE-666/ContextPulseSidebar/releases) 下载预编译包、校验 `SHA256SUMS.txt`、自动备份已有旧版（最多保留最近 3 份），并安装到 `~/.gemini/config/plugins/context-pulse`。

**Windows (PowerShell)：**

```powershell
irm https://raw.githubusercontent.com/RE-666/ContextPulseSidebar/main/scripts/install.ps1 | iex
```

**macOS / Linux (Bash)：**

```bash
curl -fsSL https://raw.githubusercontent.com/RE-666/ContextPulseSidebar/main/scripts/install.sh | bash
```

> **安装指定版本：**
> - Windows：`$env:CONTEXT_PULSE_VERSION="v2.2.1"; irm https://raw.githubusercontent.com/RE-666/ContextPulseSidebar/main/scripts/install.ps1 | iex`
> - macOS / Linux：`CONTEXT_PULSE_VERSION=v2.2.1 curl -fsSL https://raw.githubusercontent.com/RE-666/ContextPulseSidebar/main/scripts/install.sh | bash`

### 方式二：离线 Release 压缩包安装

1. 前往 [Releases 页面](https://github.com/RE-666/ContextPulseSidebar/releases) 下载 `context-pulse-v*.zip`（约 1 MB，零 `node_modules` 依赖）。
2. 解压后在解压目录中运行：
   - **Windows**：右键在终端打开，执行 `powershell -ExecutionPolicy Bypass -File .\install.ps1`
   - **macOS / Linux**：执行 `bash ./install.sh`
   - 或手动将解压后的 `context-pulse/` 文件夹完整复制到 `~/.gemini/config/plugins/context-pulse/`。

### 方式三：从源码构建安装（开发者）

```bash
git clone https://github.com/RE-666/ContextPulseSidebar.git
cd ContextPulseSidebar
npm install
npm run build
npm test
npm run deploy
```

> **提示**：如果你之前已经安装过旧版，安装脚本会自动备份到 `~/.gemini/config/plugin_data/context-pulse/backups/`；升级后请在 Antigravity 的 **MCP Servers** 设置中刷新 `context-pulse_monitor`，或重启一次 Antigravity 让新版本生效。

---

## 使用与回滚 / 卸载

- **自动打开**：新建顶层对话时自动静默打开右侧栏。
- **手动打开**：点击对话右上角 **`+`** 菜单 → **Context Pulse**；或从左侧边栏打开 **Context Pulse** 全局多会话总览。

### 回滚到上一版本

安装或升级前会自动备份旧插件到 `~/.gemini/config/plugin_data/context-pulse/backups/`：

- **Windows**：
  ```powershell
  irm https://raw.githubusercontent.com/RE-666/ContextPulseSidebar/main/scripts/uninstall.ps1 -OutFile $env:TEMP\cp-uninstall.ps1; powershell -ExecutionPolicy Bypass -File $env:TEMP\cp-uninstall.ps1 -Rollback
  ```
- **macOS / Linux**：
  ```bash
  curl -fsSL https://raw.githubusercontent.com/RE-666/ContextPulseSidebar/main/scripts/uninstall.sh | bash -s -- --rollback
  ```
  *(如果本地有源码或离线解压包，直接运行 `scripts/uninstall.ps1 -Rollback` 或 `bash scripts/uninstall.sh --rollback` 即可。)*

### 卸载

默认保留 `~/.gemini/config/plugin_data/context-pulse`（用户偏好设置与备份），如需彻底清除可追加 `-Purge` / `--purge`：

- **Windows（离线包/源码目录内）**：`powershell -ExecutionPolicy Bypass -File .\scripts\uninstall.ps1`（彻底清除加 `-Purge`）
- **macOS / Linux（离线包/源码目录内）**：`bash ./scripts/uninstall.sh`（彻底清除加 `--purge`）

---

## 研发与打包说明

- 架构导航与改需求速查见 [ARCHITECTURE.md](ARCHITECTURE.md)。
- 本地生成 Release 预编译压缩包与校验文件：
  ```bash
  npm run typecheck
  npm run build
  npm test
  npm run package
  ```
  产物位于 `release/context-pulse-v<version>.zip` 与 `release/SHA256SUMS.txt`。

## 开源协议

[MIT License](LICENSE)
