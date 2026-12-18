# Context Pulse Repository Guidelines

## Before Editing Code
1. **Read `ARCHITECTURE.md` first.** Use Section 1 ("改需求直达速查表") to jump directly to the relevant source file instead of scanning the entire repository.
2. Keep frontend UI changes strictly scoped to the dedicated module under `src/ui/` (`state.ts`, `binding.ts`, `headerAndContext.ts`, `handoff.ts`, `analytics.ts`, `main.ts`) without introducing circular imports.

## Critical Invariants
- **Waiting-Bind & Provisional Hook Flow**: Never remove or regress `waiting-bind-view`, `paneOpenedAtMs`, `provisionalSinceMs`, `wait_for_bind` polling (800ms), or `pending_bind.json` heartbeat handling in `src/ui/binding.ts`, `src/metrics.ts`, `src/server.ts`, and `src/hook.ts`.
- **Dual-Surface Isolation**: `bound` (side pane) must stay locked to its single conversation and keep its bottom details drawer collapsed by default; `global` (left sidebar) owns multi-session switching and the all-sessions table.
- **Single Version Source of Truth**: `package.json` `version` drives `__APP_VERSION__` via `scripts/build.mjs`. Keep `plugin-template/plugin.json` `version` in sync and record changes in `CHANGELOG.md`.
- **Backward-Compatible Telemetry**: Do not strip fields from `MetricsSnapshot` that tests or MCP consumers expect (`cacheWarmth`, `estimatedCostUsd`, `cacheSavingsUsd`, `title` overrides); keep UI simplification in the `src/ui/` presentation layer.

## Verification & Deployment (Windows PowerShell)
Run in `ContextPulseSidebar/` (use `;` instead of `&&` in PowerShell 5.1):
- `node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json`
- `npm run build`
- `npm test`
- `npm run package` (builds `release/context-pulse-v<version>.zip` + `SHA256SUMS.txt`)
- `npm run deploy` (or `scripts/install.ps1` / `scripts/install.sh` / `scripts/uninstall.ps1` / `scripts/uninstall.sh`)
