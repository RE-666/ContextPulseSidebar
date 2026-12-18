# Context Pulse Sidebar (`v2.2.0`)

[中文文档](README.md) | **English**

Real-time context window monitor and one-click `/compact` / handoff sidebar plugin (MCP App + Lifecycle Hooks) for **Google Antigravity**. Each conversation gets its own independently bound side pane to track token usage, comfort thresholds, cache hit rate, per-step deltas, and handoff timing.

---

## Features

- **Per-Conversation Bound Side Pane (`bound`)**: Each conversation's side pane stays strictly locked to its own conversation (via host metadata or `waiting-bind` → `provisional-hook` fast handoff on the first new turn), preventing cross-tab interference.
- **Dynamic Comfort-First Context Scale**: In `Auto` mode, the bar defaults to the model's recommended comfort threshold (`200K`) and automatically expands to the model's true hard ceiling (`512K` calibrated for Gemini 4 Neon, `1M` / `2M` for other Gemini models, `200K` for Claude/o-series) once exceeded, with a comfort tick marker and warning/critical alerts.
- **Zero-Scroll Compact Layout**: Single-line header (model name, live status pill, binding badge `🔒 #shortId`, refresh button), core meta strip (`Cache Hit`, `Compactions`, `Last Duration`), and one-click **✨ Handoff Summary** / **📋 Copy `/compact`**.
- **On-Demand Diagnostics Drawer**: Collapsed by default in side-pane mode (persisted per conversation), providing an interactive SVG context growth chart, a 5-column **Step Delta (`+Δ`)** table highlighting `≥20K` spikes and `⚡` compactions, and multi-model collaboration stats.
- **Auto-Open on New Conversations**: Includes `rules/AGENTS.md` to silently open and bind Context Pulse on the first turn of every new top-level conversation.
- **Global Multi-Session View (`global`)**: Open from the Antigravity left sidebar to inspect and switch across all active local conversations.

---

## Requirements

- **Google Antigravity** (with MCP Apps & Plugins support)
- **Node.js `>= 20.0.0`** (Windows, macOS, or Linux)

---

## Installation

### Option 1: One-Line Online Install (Recommended, No Git or Build Required)

The installer downloads the prebuilt release archive from [GitHub Releases](https://github.com/RE-666/ContextPulseSidebar/releases), verifies `SHA256SUMS.txt`, backs up any existing installation (keeping the latest 3 backups), and installs to `~/.gemini/config/plugins/context-pulse`.

**Windows (PowerShell):**

```powershell
irm https://raw.githubusercontent.com/RE-666/ContextPulseSidebar/main/scripts/install.ps1 | iex
```

**macOS / Linux (Bash):**

```bash
curl -fsSL https://raw.githubusercontent.com/RE-666/ContextPulseSidebar/main/scripts/install.sh | bash
```

> **Install a specific version:**
> - Windows: `$env:CONTEXT_PULSE_VERSION="v2.2.0"; irm https://raw.githubusercontent.com/RE-666/ContextPulseSidebar/main/scripts/install.ps1 | iex`
> - macOS / Linux: `CONTEXT_PULSE_VERSION=v2.2.0 curl -fsSL https://raw.githubusercontent.com/RE-666/ContextPulseSidebar/main/scripts/install.sh | bash`

### Option 2: Offline Release Archive

1. Download `context-pulse-v*.zip` (~1 MB, zero `node_modules` runtime dependencies) from the [Releases page](https://github.com/RE-666/ContextPulseSidebar/releases).
2. Extract the zip and run the included installer:
   - **Windows**: `powershell -ExecutionPolicy Bypass -File .\install.ps1`
   - **macOS / Linux**: `bash ./install.sh`
   - Or manually copy the extracted `context-pulse/` directory into `~/.gemini/config/plugins/context-pulse/`.

### Option 3: Build from Source (Developers)

```bash
git clone https://github.com/RE-666/ContextPulseSidebar.git
cd ContextPulseSidebar
npm install
npm run build
npm test
npm run deploy
```

> **Note**: If upgrading from an earlier version, your previous plugin folder is automatically backed up to `~/.gemini/config/plugin_data/context-pulse/backups/`. Refresh `context-pulse_monitor` in Antigravity **MCP Servers** settings or restart Antigravity to load the updated binary.

---

## Usage, Rollback & Uninstall

- **Auto-Open**: Opens silently in the side pane on the first turn of new top-level conversations.
- **Manual Open**: Use the conversation header **`+`** menu → **Context Pulse**, or open **Context Pulse** from the left sidebar for the global multi-session overview.

### Rollback to Previous Backup

- **Windows** (from source or extracted release folder):
  ```powershell
  powershell -ExecutionPolicy Bypass -File .\scripts\uninstall.ps1 -Rollback
  ```
- **macOS / Linux** (from source or extracted release folder):
  ```bash
  bash ./scripts/uninstall.sh --rollback
  ```

### Uninstall

By default, user preferences and backups in `~/.gemini/config/plugin_data/context-pulse` are preserved. Pass `-Purge` / `--purge` to delete everything:

- **Windows**: `powershell -ExecutionPolicy Bypass -File .\scripts\uninstall.ps1` (or with `-Purge`)
- **macOS / Linux**: `bash ./scripts/uninstall.sh` (or with `--purge`)

---

## Development & Packaging

See [ARCHITECTURE.md](ARCHITECTURE.md) for module boundaries and quick lookup tables.

```bash
npm run typecheck
npm run build
npm test
npm run package
```

Outputs `release/context-pulse-v<version>.zip` and `release/SHA256SUMS.txt`.

## License

[MIT License](LICENSE)
