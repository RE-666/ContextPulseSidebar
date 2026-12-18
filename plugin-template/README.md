# Context Pulse (Antigravity Plugin)

Real-time context window monitor, token generation speed telemetry (`tok/s`), and one-click `/compact` controller for Google Antigravity.

## Features
- **Live Context Breakdown**: Tracks cached prefix tokens, fresh input tokens, output tokens, cache hit rate %, remaining headroom, and estimated remaining steps.
- **Real-Time Token Speed**: Combines Antigravity lifecycle hooks (`PreInvocation` / `PostInvocation` / `Stop`) with `transcript.jsonl` step parsing for millisecond-accurate `tok/s` telemetry.
- **One-Click `/compact`**: Sends `/compact` (with optional focus note) directly into the active conversation from the side pane (`aux_pane`), with clipboard fallback in global view.
- **Visual Analytics**: Inline SVG context growth & compaction chart, `tok/s` speed history bar chart, per-step breakdown table, and multi-session switcher.

## Usage
- Open from the conversation header **`+`** menu → **Context Pulse**.
- Or open from the left sidebar → **Context Pulse**.
