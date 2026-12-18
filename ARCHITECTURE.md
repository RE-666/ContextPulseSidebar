# Context Pulse 架构与二次开发导航 (`v2.2.1`)

本文档用于在不扫描全仓源码的情况下，快速定位侧边栏（`bound`）与全局插件页（`global`）的模块边界、关键函数、DOM ID 与数据流。

---

## 1. 改需求直达速查表（改哪里看哪里）

| 修改需求 | 直接打开的文件 | 关键函数 / 区域 |
| :--- | :--- | :--- |
| **修改模型硬上限、舒适上限或显示名称** | [`src/metrics.ts`](src/metrics.ts) | `resolveModelInfo()`、`formatModelLabel()` |
| **调整舒适区/警戒线阈值与标尺切换规则** | [`src/metrics.ts`](src/metrics.ts) | `getMetricsSnapshot()` 中 `scaleMode` / `alertLevel` 计算 |
| **调整进度条外观、标尺文本或单行副指标** | [`src/ui/headerAndContext.ts`](src/ui/headerAndContext.ts) | `renderContextCard()`、`formatLatencySummary()` |
| **修改顶栏状态点、绑定角标或全局下拉选择器** | [`src/ui/headerAndContext.ts`](src/ui/headerAndContext.ts) | `renderHeader()`、`renderStatusBadge()` |
| **调整「一键摘要接力」「复制 /compact」或高级选项** | [`src/ui/handoff.ts`](src/ui/handoff.ts) | `bindHandoffEvents()`、`syncAdvancedPanelDom()`、`syncCapPills()` |
| **修改接力摘要 Prompt 提炼规则** | [`src/metrics.ts`](src/metrics.ts) | `buildHandoffPrompt()` |
| **修改底部折叠抽屉、趋势折线图、步骤增量或模型分布** | [`src/ui/analytics.ts`](src/ui/analytics.ts) | `renderContextChart()`、`renderStepsTable()`、`renderModelsTab()` |
| **排查侧边栏绑定、`waiting` 占位页或 800ms 轮询** | [`src/ui/binding.ts`](src/ui/binding.ts) | `registerHostHandlers()`、`refreshMetrics()`、`applyPaneState()` |
| **调整 UI 全局状态或格式化工具 (`fmtTokens`/`fmtDelta`)** | [`src/ui/state.ts`](src/ui/state.ts) | `state`、`fmtTokens()`、`fmtDelta()`、`fmtDuration()` |
| **修改 HTML 骨架或 DOM ID** | [`src/ui/app.html`](src/ui/app.html) | 见第 4 节 DOM 地图 |
| **修改主题变量、卡片间距、配色或字体** | [`src/ui/styles.css`](src/ui/styles.css) | 顶部 8 段注释分区 |
| **调整 MCP Tool Schema 或请求元信息提取** | [`src/server.ts`](src/server.ts) | `ListToolsRequestSchema`、`CallToolRequestSchema` |
| **调整 Antigravity 生命周期 Hook 耗时采集与预切** | [`src/hook.ts`](src/hook.ts) | `main()`（`SessionStart`/`PreInvocation`/`PostInvocation`/`Stop`/`PreToolUse`） |
| **同步左侧栏原生会话标题（LS RPC）** | [`src/lsTitles.ts`](src/lsTitles.ts) | `fetchConversationTitle()`、`fetchConversationTitleMap()` |

---

## 2. 系统架构与数据流

```mermaid
flowchart LR
  subgraph Sources["宿主与本地日志"]
    T["transcript.jsonl"]
    HK["Antigravity Lifecycle Hooks"]
    LS["Antigravity LS RPC"]
  end

  subgraph Backend["Node.js MCP & Hook 进程"]
    H["src/hook.ts\n写入 live_state.json & telemetry/*.jsonl"]
    L["src/lsTitles.ts\n会话标题缓存"]
    M["src/metrics.ts\n解析、标尺计算、prefs v2、接力摘要"]
    S["src/server.ts\nMCP stdio server & ui://app.html"]
  end

  subgraph UI["单文件前端 src/ui/ -> dist/app.html"]
    ST["state.ts\n版本号、共享状态、格式化"]
    BD["binding.ts\nbound/global 识别、waiting-bind、轮询"]
    HC["headerAndContext.ts\n顶栏、预警、动态进度条"]
    HO["handoff.ts\n一键接力、/compact、高级选项"]
    AN["analytics.ts\n折叠抽屉、趋势图、+Δ表、模型分布"]
    MN["main.ts\n组合渲染与初始化"]
  end

  HK --> H
  T --> M
  H --> M
  LS --> L --> S
  M --> S
  S <--> BD
  ST --> BD & HC & HO & AN
  BD & HC & HO & AN --> MN
```

---

## 3. 双模式表面矩阵（`bound` 侧边栏 vs `global` 全局视图）

判断逻辑位于 [`src/ui/binding.ts`](src/ui/binding.ts) 的 `syncSurfaceFromCapabilities()`：宿主具备 `caps.message || caps.updateModelContext` 时判定为 `bound`，否则为 `global`。

| 功能区块 | 右侧对话侧边栏 (`bound`) | 左侧全局插件页 (`global`) |
| :--- | :--- | :--- |
| **绑定方式** | 仅锁定当前对话（`explicit` / `host-meta` / `waiting` -> `provisional-hook`） | 默认全局跟随最新活动对话，支持下拉/点击列表手动锁定 |
| **顶栏控件** | 模型名 + 状态点 + 多模型徽标 + 微小角标 `🔒 #shortId` + `↻` | 品牌名 + 模型名 + 状态点 + `🌐 跟随全局`/`🔒 锁定查看` + `↻` |
| **会话选择器** | 隐藏（单行零标题编辑） | 显示 `#global-conv-bar`（`#conv-select`） |
| **上下文核心卡** | 动态标尺（舒适上限 → 硬上限）+ 单条进度条 + 单行副指标 | 同左 |
| **操作区** | `✨ 一键摘要接力`（直启新对话）+ `📋 复制 /compact` + `选项 ▾` | 同左（点击接力自动复制摘要并提示手动新建对话） |
| **底部详情抽屉** | **默认折叠**（按会话持久化 `detailsExpanded`）；含趋势图、步骤增量；仅多模型时显示「模型分布」 | **默认展开**；额外显示「全部会话」Tab（`#tab-btn-sessions`）与全局范围模型统计 |

---

## 4. DOM 结构与关键元素 ID 速查（[`src/ui/app.html`](src/ui/app.html)）

```text
#app (.cp-shell)
├── #loading-view                          初始连接加载动画
├── #waiting-bind-view                     未获会话 ID 时的纯等待占位页（#btn-waiting-refresh）
└── #main-view
    ├── #main-header                       单行顶栏：#brand-logo, #brand-title, #model-name, #status-badge,
    │                                      #multi-model-badge, #binding-badge, #btn-autofollow, #btn-refresh
    ├── #global-conv-bar                   全局模式下拉栏：#global-bind-badge, #conv-select
    ├── #alert-banner                      超阈值预警条
    ├── #context-card                      上下文核心卡：#ctx-used, #ctx-limit, #ctx-scale-tag, #ctx-pct,
    │                                      #ctx-bar-track (#bar-used, #bar-comfort-tick, #bar-warn-tick),
    │                                      #ctx-meta-strip (#meta-cache-hit, #meta-compactions, #meta-latency)
    ├── #action-card                       操作区：#btn-handoff-new, #btn-copy-compact, #btn-toggle-advanced
    │   ├── #advanced-panel                可折叠高级选项：#compact-focus, #compact-presets,
    │   │                                  #btn-preview-handoff, #cap-pills (Auto/128K..2M)
    │   └── #handoff-preview-box           摘要预览框：#handoff-stats, #btn-copy-handoff, #btn-close-handoff, #handoff-preview-text
    ├── #details-card                      底部详情抽屉：#btn-toggle-details (#details-step-count, #details-model-pill)
    │   └── #details-body                  Tab 栏：ctx-chart | steps | #tab-btn-models | #tab-btn-sessions
    │       ├── #tab-ctx-chart             #svg-ctx-wrap（悬停十字准线 + 压缩标记 + 本步增量）
    │       ├── #tab-steps                 #steps-tbody（5 列：# / 上下文 / 增量 +Δ / 缓存 / 耗时）
    │       ├── #tab-models                #models-panel-body（调用次数 / 输出 Token 分布）
    │       └── #tab-sessions              #sessions-tbody（4 列：会话 / 模型 / 上下文 / 状态）
    └── .cp-footer                         #footer-version (Context Pulse v2.1.0), #footer-hint
```

---

## 5. 动态舒适区标尺规则（以 Gemini 4 Neon 为例）

- **真实硬上限校准**：Antigravity 中 `gemini-4-neon` 系列模型真实硬上限已校准为 **`512K`**（推荐长对话舒适上限 `softCompactTokens = 200K`）。当同一主对话出现多模型协作切换（如 `Gemini 4 Neon` 512K 规划 + `Gemini 4 Hydrogen` 1M 执行）时，`resolveConversationModelLimits()` 会按主对话中出现过的**最小瓶颈硬上限**锁定为 `512K`，避免随单步执行模型在 `512K` 与 `1.00M` 之间跳变。
- **三种标尺模式（`context.scaleMode`）**：
  1. **`comfort`（默认，且当前占用 ≤ `200K`）**：进度条 100% 对应 **`200K`**，显示 `舒适上限 · 硬上限 512K`。达到 `70%`（140K）起标黄温和提醒，达到 `85%`（170K）提示建议压缩。
  2. **`hard`（`Auto` 下占用 > `200K`）**：进度条自动切换至真实硬上限 **`512K`**，在 `39.1%` 处亮起蓝色舒适区刻度线 `#bar-comfort-tick`，标签变为 `硬上限 · 已超 200K 舒适区`；达到硬上限 `85%`（435K）升级为红色严重预警。
  3. **`custom`（用户在 `#cap-pills` 手动锁定具体上限）**：按所选上限（如 `128K` / `400K` / `512K` / `1M`）固定展示，按 `warnThresholdPct` (70%) / `criticalThresholdPct` (85%) 预警。

---

## 6. 本地持久化数据目录（`~/.gemini/config/plugin_data/context-pulse/`）

| 文件 / 目录 | 读写方 | 用途 |
| :--- | :--- | :--- |
| `prefs.json` | `metrics.ts` (`loadPrefs` / `savePrefs`) | `schemaVersion: 2`，保存上限覆盖、各会话 `pane_state`（含 `detailsExpanded` / `advancedExpanded`）、自定义标题 |
| `live_state.json` | `hook.ts` 写 / `metrics.ts` 读 | 实时生成状态（`generating`/`tools`/`idle`）、最近一次 Turn 启动时间戳 |
| `pending_bind.json` | `server.ts` 心跳 / `hook.ts` 读取 | `waiting-bind` 状态下的心跳租约，用于老会话首条新消息触发秒级绑定 |
| `telemetry/<convId>.jsonl` | `hook.ts` 写 / `metrics.ts` 读 | 按 `stepIndex` 记录 Hook 实测生成耗时与 token 数 |
| `backups/` | `deploy.mjs` & `metrics.ts` | 部署前插件目录备份（保留最近 3 份）及 `prefs.json` schema 升级备份 |

---

## 7. 构建、验证、部署与回滚命令

工作目录：`ContextPulseSidebar/`

```powershell
# 1. 类型检查（若 PowerShell 禁用 .ps1 脚本，用 node 直接运行 tsc）
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json

# 2. 构建产物的单文件打包（注入 package.json version 到 __APP_VERSION__）
npm run build

# 3. 运行单元测试、Hook 集成测试与 MCP E2E 测试
npm test

# 4. 生成跨平台离线发布包（release/context-pulse-v<version>.zip + SHA256SUMS.txt）
npm run package

# 5. 安全部署到本地 Antigravity 插件目录（自动备份旧版本到 plugin_data/backups/）
npm run deploy
# 或使用跨平台安装/卸载/回滚脚本：
# scripts/install.ps1 / scripts/install.sh / scripts/uninstall.ps1 / scripts/uninstall.sh
```

> **版本回滚**：如需回滚源码，使用 `git checkout v2.1.0`（或 `v2.0.0-baseline`）并重跑 `npm run build; npm run deploy`；或运行 `powershell -ExecutionPolicy Bypass -File scripts/uninstall.ps1 -Rollback`（macOS/Linux：`bash scripts/uninstall.sh --rollback`）直接从 `~/.gemini/config/plugin_data/context-pulse/backups/` 还原上一版本。
