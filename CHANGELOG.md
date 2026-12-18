# Changelog

All notable changes to **Context Pulse** (`antigravity-context-pulse`) are documented in this file.

## [2.1.0] - 2026-12-18

### Added
- **Dynamic Comfort-First Context Scale**: In `Auto` mode, progress bar defaults to the model's recommended comfort threshold (`200K`) and automatically expands to the model's true hard ceiling (`512K` / `1M` / `2M`) once exceeded, displaying a comfort-zone marker (`#bar-comfort-tick`) and unified threshold alerts.
- **Step Context Delta (`+Δ`)**: Added `deltaContextTokens` to `InvocationRecord` and a streamlined 5-column `步骤增量` table (`# / 上下文 / 增量 / 缓存 / 耗时`) highlighting ≥20K context spikes and compaction drops (`⚡`).
- **Collapsible Action Options & Details Drawer**: Added `#advanced-panel` (`选项 ▾`) for focus presets/preview/limit overrides and `#details-body` (`详情 · 趋势 / 步骤增量`) collapsed by default in side-pane (`bound`) mode, persisted per conversation (`detailsExpanded`, `advancedExpanded`).
- **Modular Frontend & Architecture Docs**: Split `src/ui/main.ts` into `state.ts`, `binding.ts`, `headerAndContext.ts`, `handoff.ts`, `analytics.ts`, and `main.ts`; added `ARCHITECTURE.md` and `AGENTS.md`.
- **Version Injection & Rollback Safeguards**: Injected `__APP_VERSION__` from `package.json` via `scripts/build.mjs`, added `prefs.json` `schemaVersion: 2` auto-backup on migration, and added pre-deploy backup rotation (latest 3 copies) in `scripts/deploy.mjs`.

### Changed
- **Gemini 4 Neon Calibration**: Updated `resolveModelInfo` so `gemini-4-neon` variants use Antigravity's actual **`512K`** hard context ceiling (plus `512K` preset pill) and formatted `(XHigh)` labels via `formatModelLabel`.
- **Streamlined Single-Line Header**: Merged model name, live status pill, multi-model badge, binding badge (`🔒 #shortId` / `⏳ #shortId`), and refresh button into one compact header row.
- **Lean Global & Summary Output**: Removed pseudo-precise USD cost estimates, heuristic cache warmth badges, remaining-step guesses, and speed charts from both `bound` and `global` UI surfaces and `formatSummaryMarkdown`, while keeping multi-session switching and global model breakdown in `global` view.

### Removed
- Removed 4-tile Speed Telemetry card, `spd-chart` tab (with log-scale / 3-point MA controls), pause button, inline title editor bar, 4-item bar legend, capability note banner, instruction hint text, and `📎 附加诊断` button from the UI.

## [2.0.0-baseline] - 2026-12-18
- Initial baseline tagged prior to v2.1.0 streamline refactor: per-conversation independent side-pane binding, `waiting-bind` placeholder with `wait_for_bind` + `provisional-hook` rebinding, local handoff prompt builder, multi-model collaboration breakdown, and full telemetry dashboard.
