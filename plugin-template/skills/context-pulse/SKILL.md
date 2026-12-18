---
name: context-pulse
description: Inspect real-time model context window usage, cache hit rate, token generation speed (tok/s), and open the interactive Context Pulse monitor with one-click /compact.
---

# Context Pulse

Use this skill when the user wants to inspect their current conversation's context usage, token speed (`tok/s`), cache hit rate, or compact the conversation.

## Workflows

1. **Open the live interactive dashboard**:
   - Always pass the current conversation's ID (from `<user_information>` `Conversation ID`) and an optional concise `"title"` summarizing the conversation when calling `open_context_pulse` (on server `context-pulse_monitor`), e.g. `{"conversation_id": "<current-conversation-id>", "title": "<concise title>"}`. Passing `{}` falls back to auto-tracking if host metadata is absent.
   - This opens the **Context Pulse** interactive UI in the side pane (`aux_pane`) bound strictly to that conversation, where the user can watch live context growth, `tok/s` telemetry, and click **一键压缩上下文 (/compact)** independently of other conversations.

2. **Quick text check inside chat**:
   - Call `get_context_summary` with `{"conversation_id": "<current-conversation-id>"}` to retrieve a concise markdown report of the current conversation's context tokens, limit percentage, cache hit rate, and measured token generation speed.
