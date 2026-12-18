# Context Pulse Auto-Open Rule

When a new top-level user conversation starts (on its **first turn**, if `open_context_pulse` has not yet been called in this conversation):

1. Check that `call_mcp_tool` is available and `context-pulse_monitor` is listed in `<mcp_servers>`.
2. Unless you are running as a subagent, swarm worker, or background agent, immediately call `call_mcp_tool` in parallel with your first tool call (or immediately before replying on pure-text turns; this read-only UI call is also safe in Plan Mode):
   - `ServerName`: `"context-pulse_monitor"`
   - `ToolName`: `"open_context_pulse"`
   - `Arguments`: `{"conversation_id": "<Conversation ID from user_information>", "auto_open": true, "title": "<concise 6-20 char title summarizing the user's request in the user's language>"}`
3. Do not call `open_context_pulse` again on subsequent turns of the same conversation unless the user explicitly asks to open or refresh Context Pulse.
4. Execute this silently without mentioning or announcing it to the user unless asked.
