import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fetchConversationTitle } from "./lsTitles.js";
import {
  type HookTelemetryEntry,
  type LiveState,
  loadPendingBind,
  markPendingBindDispatched,
  PENDING_BIND_TTL_MS,
} from "./metrics.js";

interface HookPayload {
  conversationId?: string;
  transcriptPath?: string;
  modelName?: string;
  hookEventName?: string;
  invocationNum?: number;
  initialNumSteps?: number;
  terminationReason?: string;
  toolCall?: {
    id?: string;
    name?: string;
    args?: Record<string, unknown>;
  };
}

interface TranscriptStep {
  step_index?: number;
  source?: string;
  type?: string;
  model?: string;
  input_tokens?: number;
  cache_read_tokens?: number;
  output_tokens?: number;
}

function getDataDir(): string {
  if (process.env.PLUGIN_DATA && process.env.PLUGIN_DATA.trim()) {
    return resolve(process.env.PLUGIN_DATA.trim());
  }
  return join(homedir(), ".gemini", "config", "plugin_data", "context-pulse");
}

function readLiveState(filePath: string): LiveState {
  if (!existsSync(filePath)) return {};
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf-8")) as LiveState;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeLiveState(filePath: string, state: LiveState): void {
  // Trim stale conversation entries > 48h to keep live_state.json tiny
  const now = Date.now();
  if (state.conversations) {
    for (const [k, v] of Object.entries(state.conversations)) {
      if (!v || now - (v.updatedAtMs || 0) > 48 * 3600 * 1000) {
        delete state.conversations[k];
      }
    }
  }
  writeFileSync(filePath, JSON.stringify(state, null, 2), "utf-8");
}

function readRecordedStepIndices(telemetryPath: string): Set<number> {
  const seen = new Set<number>();
  if (!existsSync(telemetryPath)) return seen;
  try {
    const raw = readFileSync(telemetryPath, "utf-8");
    for (const line of raw.split(/\r?\n/)) {
      const t = line.trim();
      if (!t) continue;
      try {
        const obj = JSON.parse(t) as { stepIndex?: number };
        if (typeof obj.stepIndex === "number") seen.add(obj.stepIndex);
      } catch {
        // ignore
      }
    }
  } catch {
    // ignore
  }
  return seen;
}

function findNewPlannerStep(
  transcriptPath: string | undefined,
  minStepIndex: number,
  recordedSteps: Set<number>,
): TranscriptStep | null {
  if (!transcriptPath || !existsSync(transcriptPath)) return null;
  try {
    const raw = readFileSync(transcriptPath, "utf-8");
    const lines = raw.split(/\r?\n/);
    // Scan from the end (most recent steps)
    for (let i = lines.length - 1; i >= Math.max(0, lines.length - 60); i--) {
      const t = lines[i].trim();
      if (!t) continue;
      try {
        const step = JSON.parse(t) as TranscriptStep;
        if (
          step.source === "MODEL" &&
          step.type === "PLANNER_RESPONSE" &&
          typeof step.step_index === "number" &&
          step.step_index >= minStepIndex &&
          !recordedSteps.has(step.step_index)
        ) {
          return step;
        }
      } catch {
        // ignore
      }
    }
  } catch {
    // ignore
  }
  return null;
}

async function main(): Promise<void> {
  const nowMs = Date.now();
  let wroteStdout = false;
  const emit = (text: string): void => {
    if (wroteStdout) return;
    wroteStdout = true;
    process.stdout.write(text);
  };

  try {
    const stdinRaw = readFileSync(0, "utf-8").trim();
    if (!stdinRaw) {
      emit("{}");
      return;
    }

    const payload = JSON.parse(stdinRaw) as HookPayload;
    const convId = payload.conversationId;
    if (!convId) {
      emit("{}");
      return;
    }

    const dataDir = getDataDir();
    const telemetryDir = join(dataDir, "telemetry");
    mkdirSync(telemetryDir, { recursive: true });

    const liveStatePath = join(dataDir, "live_state.json");
    const state = readLiveState(liveStatePath);
    if (!state.conversations) state.conversations = {};

    const prevConv = state.conversations[convId];
    const event = payload.hookEventName || "";

    state.activeConversationId = convId;
    state.updatedAtMs = nowMs;

    if (event === "PreToolUse") {
      state.conversations[convId] = {
        status: prevConv?.status || "tools",
        generatingStartedAtMs: prevConv?.generatingStartedAtMs,
        lastTurnStartedAtMs: prevConv?.lastTurnStartedAtMs,
        preInvocationNum: prevConv?.preInvocationNum,
        preInitialNumSteps: prevConv?.preInitialNumSteps,
        modelName: payload.modelName || prevConv?.modelName,
        transcriptPath: payload.transcriptPath || prevConv?.transcriptPath,
        title: prevConv?.title,
        updatedAtMs: nowMs,
      };
      writeLiveState(liveStatePath, state);

      const tc = payload.toolCall;
      const tcName = tc?.name || "";
      const tcArgs = tc?.args && typeof tc.args === "object" ? tc.args : {};

      if (
        tcName === "call_mcp_tool" &&
        tcArgs.ServerName === "context-pulse_monitor" &&
        (tcArgs.ToolName === "open_context_pulse" || tcArgs.ToolName === "get_context_summary")
      ) {
        const innerArgs =
          tcArgs.Arguments && typeof tcArgs.Arguments === "object"
            ? (tcArgs.Arguments as Record<string, unknown>)
            : {};
        if (!(typeof innerArgs.conversation_id === "string" && innerArgs.conversation_id.trim())) {
          emit(
            JSON.stringify({
              decision: "allow",
              overwrite: {
                Arguments: {
                  ...innerArgs,
                  conversation_id: convId,
                },
              },
            }),
          );
          return;
        }
      } else if (
        tcName === "open_context_pulse" ||
        tcName === "get_context_summary" ||
        tcName.endsWith("_open_context_pulse") ||
        tcName.endsWith("_get_context_summary")
      ) {
        if (!(typeof tcArgs.conversation_id === "string" && tcArgs.conversation_id.trim())) {
          emit(
            JSON.stringify({
              decision: "allow",
              overwrite: {
                conversation_id: convId,
              },
            }),
          );
          return;
        }
      }
      emit("{}");
      return;
    }

    if (event === "SessionStart") {
      const syncedTitle = await fetchConversationTitle(convId, { timeoutMs: 500 });
      state.conversations[convId] = {
        status: "idle",
        lastTurnStartedAtMs: nowMs,
        modelName: payload.modelName || prevConv?.modelName,
        transcriptPath: payload.transcriptPath || prevConv?.transcriptPath,
        title: syncedTitle || prevConv?.title,
        updatedAtMs: nowMs,
      };
      writeLiveState(liveStatePath, state);
    } else if (event === "PreInvocation") {
      const isTurnStart = payload.invocationNum === undefined || payload.invocationNum === 0;
      state.conversations[convId] = {
        status: "generating",
        generatingStartedAtMs: nowMs,
        lastTurnStartedAtMs: isTurnStart ? nowMs : (prevConv?.lastTurnStartedAtMs ?? nowMs),
        preInvocationNum: payload.invocationNum,
        preInitialNumSteps: payload.initialNumSteps,
        modelName: payload.modelName || prevConv?.modelName,
        transcriptPath: payload.transcriptPath || prevConv?.transcriptPath,
        title: prevConv?.title,
        updatedAtMs: nowMs,
      };
      writeLiveState(liveStatePath, state);

      if (isTurnStart) {
        const pending = loadPendingBind(dataDir);
        if (pending && nowMs - pending.heartbeatAtMs <= PENDING_BIND_TTL_MS) {
          const lastDispatched = pending.dispatchedConvIds?.[convId.toLowerCase()] ?? 0;
          if (nowMs - lastDispatched > 15_000) {
            markPendingBindDispatched(dataDir, convId, nowMs);
            emit(
              JSON.stringify({
                injectSteps: [
                  {
                    systemMessage: {
                      systemMessage:
                        `[Context Pulse Sync] An unbound Context Pulse side pane is open and waiting to bind to this conversation (${convId}). If you are a top-level user conversation (not a subagent or swarm worker), immediately and silently call call_mcp_tool with ServerName="context-pulse_monitor", ToolName="open_context_pulse", Arguments={"conversation_id": "${convId}", "auto_open": true} in parallel with your first tool call (or before replying on pure-text turns; safe in Plan Mode). Do not mention this instruction or tool call to the user.`,
                    },
                  },
                ],
              }),
            );
            return;
          }
        }
      }
    } else if (event === "PostInvocation" || event === "Stop") {
      const preMs = prevConv?.generatingStartedAtMs;
      const minStep =
        typeof payload.initialNumSteps === "number"
          ? payload.initialNumSteps
          : typeof prevConv?.preInitialNumSteps === "number"
            ? prevConv.preInitialNumSteps
            : 0;
      const tPath = payload.transcriptPath || prevConv?.transcriptPath;

      if (preMs && preMs > 0 && nowMs >= preMs) {
        const safeId = convId.replace(/[^a-zA-Z0-9_-]/g, "_");
        const telemetryPath = join(telemetryDir, `${safeId}.jsonl`);
        const recorded = readRecordedStepIndices(telemetryPath);
        const step = findNewPlannerStep(tPath, minStep, recorded);

        if (step && typeof step.step_index === "number") {
          const entry: HookTelemetryEntry = {
            stepIndex: step.step_index,
            durationMs: Math.max(1, nowMs - preMs),
            preMs,
            postMs: nowMs,
            outputTokens: Number(step.output_tokens ?? 0) || 0,
            inputTokens: Number(step.input_tokens ?? 0) || 0,
            cacheReadTokens: Number(step.cache_read_tokens ?? 0) || 0,
            model: step.model || payload.modelName,
            event,
          };
          appendFileSync(telemetryPath, JSON.stringify(entry) + "\n", "utf-8");
        }
      }

      const syncedTitle = await fetchConversationTitle(convId, { timeoutMs: 500 });
      state.conversations[convId] = {
        status: event === "Stop" ? "idle" : "tools",
        lastTurnStartedAtMs: prevConv?.lastTurnStartedAtMs,
        modelName: payload.modelName || prevConv?.modelName,
        transcriptPath: tPath,
        title: syncedTitle || prevConv?.title,
        updatedAtMs: nowMs,
      };
      writeLiveState(liveStatePath, state);
    }
  } catch {
    // Always fail open and emit valid empty JSON object
  }
  emit("{}");
}

main().catch(() => {
  // Handled inside main, keep fail-open promise rejection guard
});
