# Context Pulse (Antigravity Plugin) v2.2.0

Streamlined real-time context window monitor and one-click `/compact` / handoff controller for Google Antigravity.

Repository: https://github.com/RE-666/ContextPulseSidebar

## Features
- **Comfort-First Dynamic Context Bar**: Defaults to the model's recommended comfort threshold (`200K`) in `Auto` mode and automatically expands to the true hard ceiling (`512K` for Gemini 4 Neon, `1M` / `2M` for other Gemini models, `200K` for Claude/o-series) once exceeded.
- **Zero-Scroll Side Pane**: Single-line header with live status and per-conversation binding badge, compact core metrics (`缓存命中率`, `压缩次数`, `最近耗时`), and one-click **✨ 一键摘要接力** / **📋 复制 `/compact`**.
- **On-Demand Diagnostics**: Collapsible **详情** drawer featuring an interactive context growth SVG chart, a step delta (`+Δ`) table to spot sudden token spikes, and multi-model collaboration breakdown when multiple models are used.
- **Global Session Switcher**: Open from the left sidebar to inspect and switch across all active local conversations.

## Usage
- Open from the conversation header **`+`** menu → **Context Pulse** (or let the auto-open rule bind it automatically).
- Or open from the left sidebar → **Context Pulse** for the multi-session overview.
