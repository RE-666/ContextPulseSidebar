import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

export interface ModelInfo {
  id: string;
  label: string;
  defaultContextLimit: number;
  softCompactTokens: number;
  pricingPer1M: {
    input: number;
    cacheRead: number;
    output: number;
  };
}

export interface HookTelemetryEntry {
  stepIndex: number;
  durationMs: number;
  preMs: number;
  postMs: number;
  outputTokens?: number;
  inputTokens?: number;
  cacheReadTokens?: number;
  model?: string;
  event?: string;
}

export interface LiveState {
  activeConversationId?: string;
  conversations?: Record<
    string,
    {
      status: "generating" | "tools" | "idle";
      generatingStartedAtMs?: number;
      lastTurnStartedAtMs?: number;
      preInvocationNum?: number;
      preInitialNumSteps?: number;
      modelName?: string;
      transcriptPath?: string;
      title?: string;
      updatedAtMs: number;
    }
  >;
  updatedAtMs?: number;
}

export type BindingSource =
  | "explicit"
  | "host-meta"
  | "initial-active"
  | "global"
  | "waiting"
  | "provisional-hook";

export interface PendingBindState {
  openedAtMs: number;
  heartbeatAtMs: number;
  dispatchedConvIds?: Record<string, number>;
}

export const PENDING_BIND_TTL_MS = 8000;

export const PREFS_SCHEMA_VERSION = 2;

export interface ConversationPaneState {
  activeTab?: "ctx-chart" | "steps" | "models" | "sessions";
  detailsExpanded?: boolean;
  advancedExpanded?: boolean;
  spdLogScale?: boolean;
  modelsScope?: "conversation" | "global";
  modelsMetric?: "calls" | "output";
  compactFocus?: string;
  updatedAtMs: number;
}

export interface ContextPulsePrefs {
  schemaVersion: number;
  globalContextLimit: number | null; // null = auto by model
  perConversationLimit: Record<string, number>;
  perConversationPaneState: Record<string, ConversationPaneState>;
  perConversationTitle: Record<string, string>;
  warnThresholdPct: number;
  criticalThresholdPct: number;
  pollIntervalMs: number;
}

export interface InvocationRecord {
  stepIndex: number;
  timestampMs: number;
  model: string;
  modelLabel: string;
  inputTokens: number; // fresh / uncached input tokens
  cacheReadTokens: number;
  promptTokens: number; // inputTokens + cacheReadTokens
  outputTokens: number;
  totalContextAfter: number; // promptTokens + outputTokens
  deltaContextTokens: number;
  cacheHitRatePct: number;
  toolCallCount: number;
  thinkingChars: number;
  durationMs: number | null;
  tps: number | null;
  precision: "hook" | "transcript" | "none";
  isCompactionDrop: boolean;
  compactionSavedTokens: number;
}

export interface ModelUsageItem {
  model: string;
  label: string;
  color: string;
  calls: number;
  callsPct: number;
  inputTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
  outputPct: number;
  toolCalls: number;
  avgTps: number | null;
  avgLatencyMs: number | null;
  costUsd: number;
  costPct: number;
  mainCalls: number;
  subagentCalls: number;
  firstTs: number;
  lastTs: number;
}

export interface ModelSegment {
  model: string;
  label: string;
  color: string;
  startStep: number;
  endStep: number;
  calls: number;
  startTs: number;
  endTs: number;
}

export interface SubagentUsage {
  id: string;
  title: string;
  models: string[];
  calls: number;
  outputTokens: number;
}

export interface ModelBreakdown {
  conversation: ModelUsageItem[];
  global: ModelUsageItem[];
  segments: ModelSegment[];
  switchCount: number;
  distinctModels: number;
  subagents: SubagentUsage[];
  globalConversationCount: number;
}

export interface ConversationSummaryItem {
  id: string;
  title: string;
  model: string;
  modelLabel: string;
  modelCount: number;
  contextTokens: number;
  contextLimit: number;
  usagePct: number;
  lastSpeedTps: number | null;
  status: "generating" | "tools" | "idle";
  updatedAtMs: number;
  invocationCount: number;
  compactionCount: number;
}

export interface MetricsSnapshot {
  generatedAtMs: number;
  autoFollow: boolean;
  boundConversationId: string | null;
  bindingSource: BindingSource;
  paneState: ConversationPaneState | null;
  pluginDataDir: string;
  activeConversation: {
    id: string;
    title: string;
    transcriptPath: string;
    model: string;
    modelLabel: string;
    status: "generating" | "tools" | "idle";
    generatingElapsedMs: number;
    updatedAtMs: number;
  } | null;
  context: {
    promptTokens: number;
    cachedTokens: number;
    freshInputTokens: number;
    lastOutputTokens: number;
    projectedNextContext: number;
    contextLimit: number;
    limitSource: "auto" | "custom-conv" | "custom-global";
    scaleMode: "comfort" | "hard" | "custom";
    effectiveLimit: number;
    effectiveUsagePct: number;
    comfortMarkerPct: number | null;
    usagePct: number;
    remainingTokens: number;
    cacheHitRatePct: number;
    cacheWarmth: "warm" | "cooling" | "cold" | "none";
    idleSeconds: number;
    fullnessLabel: "空间充裕" | "接近舒适上限" | "建议压缩" | "超出舒适区" | "即将满载";
    empiricalCompactAt: number | null;
    avgTurnGrowthTokens: number;
    estimatedTurnsLeft: number | null;
    softCompactTokens: number;
    alertLevel: "ok" | "warn" | "critical";
    alertMessage: string | null;
    compactionCount: number;
    lastCompactionSavedTokens: number;
  } | null;
  speed: {
    currentTps: number | null;
    currentPrecision: "hook" | "transcript" | "none";
    avgTps: number | null;
    peakTps: number | null;
    lastLatencyMs: number | null;
    avgLatencyMs: number | null;
    totalThroughputTps: number | null;
    hookSampleCount: number;
    transcriptSampleCount: number;
  } | null;
  totals: {
    totalUncachedInput: number;
    totalCacheRead: number;
    totalOutput: number;
    invocationCount: number;
    toolCallCount: number;
    estimatedCostUsd: number;
    cacheSavingsUsd: number;
  } | null;
  series: InvocationRecord[];
  models: ModelBreakdown | null;
  conversations: ConversationSummaryItem[];
  prefs: ContextPulsePrefs;
}

const DEFAULT_PREFS: ContextPulsePrefs = {
  schemaVersion: PREFS_SCHEMA_VERSION,
  globalContextLimit: null,
  perConversationLimit: {},
  perConversationPaneState: {},
  perConversationTitle: {},
  warnThresholdPct: 70,
  criticalThresholdPct: 85,
  pollIntervalMs: 1500,
};

interface ParsedTranscript {
  id: string;
  title: string;
  transcriptPath: string;
  mtimeMs: number;
  invocations: InvocationRecord[];
  lastStepTimestampMs: number;
  lastStepSource: string;
  lastStepType: string;
  lastStepStatus: string;
  totalUncachedInput: number;
  totalCacheRead: number;
  totalOutput: number;
  totalToolCalls: number;
  compactionCount: number;
  lastCompactionSavedTokens: number;
  childConversationIds: string[];
}

const transcriptCache = new Map<
  string,
  { key: string; parsed: ParsedTranscript }
>();

export function defaultPluginDataDir(): string {
  if (process.env.PLUGIN_DATA && process.env.PLUGIN_DATA.trim()) {
    return resolve(process.env.PLUGIN_DATA.trim());
  }
  return join(homedir(), ".gemini", "config", "plugin_data", "context-pulse");
}

export function resolveModelInfo(modelId: string | undefined | null): ModelInfo {
  const raw = (modelId || "").trim();
  const lower = raw.toLowerCase();

  if (!raw) {
    return {
      id: "unknown",
      label: "Unknown Model",
      defaultContextLimit: 1_000_000,
      softCompactTokens: 200_000,
      pricingPer1M: { input: 1.25, cacheRead: 0.31, output: 10.0 },
    };
  }

  // Gemini 4 / 3 / 2.5 / 2.0 / 1.5 families
  if (lower.includes("gemini-4-neon")) {
    const isHighTier = lower.includes("high");
    return {
      id: raw,
      label: formatModelLabel(raw),
      defaultContextLimit: 512_000,
      softCompactTokens: 200_000,
      pricingPer1M: isHighTier
        ? { input: 2.0, cacheRead: 0.2, output: 12.0 }
        : { input: 1.25, cacheRead: 0.125, output: 10.0 },
    };
  }
  if (lower.includes("gemini-1.5-pro") || lower.includes("gemini-2m")) {
    return {
      id: raw,
      label: formatModelLabel(raw),
      defaultContextLimit: 2_000_000,
      softCompactTokens: 250_000,
      pricingPer1M: { input: 1.25, cacheRead: 0.31, output: 5.0 },
    };
  }
  if (lower.includes("flash")) {
    return {
      id: raw,
      label: formatModelLabel(raw),
      defaultContextLimit: 1_000_000,
      softCompactTokens: 200_000,
      pricingPer1M: { input: 0.3, cacheRead: 0.075, output: 2.5 },
    };
  }
  if (lower.includes("gemini")) {
    return {
      id: raw,
      label: formatModelLabel(raw),
      defaultContextLimit: 1_000_000,
      softCompactTokens: 200_000,
      pricingPer1M: { input: 1.25, cacheRead: 0.31, output: 10.0 },
    };
  }

  // Claude 4 / 3.7 / 3.5 families
  if (lower.includes("claude")) {
    const is1m = lower.includes("1m");
    const isOpus = lower.includes("opus");
    const limit = is1m ? 1_000_000 : 200_000;
    return {
      id: raw,
      label: formatModelLabel(raw),
      defaultContextLimit: limit,
      softCompactTokens: Math.round(limit * 0.72),
      pricingPer1M: isOpus
        ? { input: 15.0, cacheRead: 1.5, output: 75.0 }
        : { input: 3.0, cacheRead: 0.3, output: 15.0 },
    };
  }

  // OpenAI GPT / o-series
  if (lower.includes("gpt-4.1") || lower.includes("gpt-5")) {
    return {
      id: raw,
      label: formatModelLabel(raw),
      defaultContextLimit: 400_000,
      softCompactTokens: 160_000,
      pricingPer1M: { input: 2.0, cacheRead: 0.5, output: 8.0 },
    };
  }
  if (lower.includes("o3") || lower.includes("o4") || lower.includes("o1")) {
    return {
      id: raw,
      label: formatModelLabel(raw),
      defaultContextLimit: 200_000,
      softCompactTokens: 120_000,
      pricingPer1M: { input: 2.0, cacheRead: 0.5, output: 8.0 },
    };
  }
  if (lower.includes("gpt-4")) {
    return {
      id: raw,
      label: formatModelLabel(raw),
      defaultContextLimit: 128_000,
      softCompactTokens: 90_000,
      pricingPer1M: { input: 2.5, cacheRead: 1.25, output: 10.0 },
    };
  }

  // DeepSeek / Qwen / Llama / Grok
  if (lower.includes("grok")) {
    return {
      id: raw,
      label: formatModelLabel(raw),
      defaultContextLimit: 256_000,
      softCompactTokens: 140_000,
      pricingPer1M: { input: 3.0, cacheRead: 0.75, output: 15.0 },
    };
  }
  if (lower.includes("deepseek") || lower.includes("qwen")) {
    return {
      id: raw,
      label: formatModelLabel(raw),
      defaultContextLimit: 128_000,
      softCompactTokens: 90_000,
      pricingPer1M: { input: 0.55, cacheRead: 0.14, output: 2.19 },
    };
  }

  return {
    id: raw,
    label: formatModelLabel(raw),
    defaultContextLimit: 1_000_000,
    softCompactTokens: 200_000,
    pricingPer1M: { input: 1.25, cacheRead: 0.31, output: 10.0 },
  };
}

function formatModelLabel(raw: string): string {
  // "claude-opus-5-5-high" -> "claude-opus-5.5-high" (single-digit version pairs only)
  const normalized = raw.replace(/(^|[-_])(\d)[-_](\d)(?=$|[-_])/g, "$1$2.$3");
  const parts = normalized.split(/[-_]+/).filter(Boolean);
  let effort = "";
  const last = parts[parts.length - 1]?.toLowerCase();
  if (
    parts.length > 1 &&
    (last === "high" || last === "low" || last === "medium" || last === "max" || last === "xhigh")
  ) {
    effort =
      last === "xhigh" ? " (XHigh)" : ` (${last.charAt(0).toUpperCase()}${last.slice(1)})`;
    parts.pop();
  }
  return (
    parts
      .map((part) => {
        if (/^\d+(\.\d+)*$/.test(part)) return part;
        if (part.toLowerCase() === "gpt") return "GPT";
        return part.charAt(0).toUpperCase() + part.slice(1);
      })
      .join(" ") + effort
  );
}

const MODEL_PALETTE = [
  "#3b82f6",
  "#f59e0b",
  "#10b981",
  "#a855f7",
  "#ef4444",
  "#14b8a6",
  "#ec4899",
  "#84cc16",
  "#6366f1",
  "#f97316",
];

export function modelColor(model: string): string {
  let h = 0;
  for (let i = 0; i < model.length; i++) {
    h = (h * 31 + model.charCodeAt(i)) >>> 0;
  }
  return MODEL_PALETTE[h % MODEL_PALETTE.length];
}

function invocationCost(inv: InvocationRecord): { cost: number; savings: number } {
  const p = resolveModelInfo(inv.model).pricingPer1M;
  const cost =
    (inv.inputTokens / 1_000_000) * p.input +
    (inv.cacheReadTokens / 1_000_000) * p.cacheRead +
    (inv.outputTokens / 1_000_000) * p.output;
  const savings = Math.max(0, (inv.cacheReadTokens / 1_000_000) * (p.input - p.cacheRead));
  return { cost, savings };
}

export function aggregateModelUsage(
  groups: { invocations: InvocationRecord[]; source: "main" | "subagent" }[],
): ModelUsageItem[] {
  interface Acc {
    calls: number;
    inputTokens: number;
    cacheReadTokens: number;
    outputTokens: number;
    toolCalls: number;
    tpsSum: number;
    tpsCount: number;
    latSum: number;
    latCount: number;
    cost: number;
    mainCalls: number;
    subagentCalls: number;
    firstTs: number;
    lastTs: number;
  }
  const map = new Map<string, Acc>();
  for (const g of groups) {
    for (const inv of g.invocations) {
      const key = inv.model || "unknown";
      let a = map.get(key);
      if (!a) {
        a = {
          calls: 0,
          inputTokens: 0,
          cacheReadTokens: 0,
          outputTokens: 0,
          toolCalls: 0,
          tpsSum: 0,
          tpsCount: 0,
          latSum: 0,
          latCount: 0,
          cost: 0,
          mainCalls: 0,
          subagentCalls: 0,
          firstTs: Number.MAX_SAFE_INTEGER,
          lastTs: 0,
        };
        map.set(key, a);
      }
      a.calls++;
      a.inputTokens += inv.inputTokens;
      a.cacheReadTokens += inv.cacheReadTokens;
      a.outputTokens += inv.outputTokens;
      a.toolCalls += inv.toolCallCount;
      if (inv.tps !== null && inv.tps > 0) {
        a.tpsSum += inv.tps;
        a.tpsCount++;
      }
      if (inv.durationMs !== null && inv.durationMs > 0) {
        a.latSum += inv.durationMs;
        a.latCount++;
      }
      a.cost += invocationCost(inv).cost;
      if (g.source === "main") a.mainCalls++;
      else a.subagentCalls++;
      if (inv.timestampMs > 0) {
        a.firstTs = Math.min(a.firstTs, inv.timestampMs);
        a.lastTs = Math.max(a.lastTs, inv.timestampMs);
      }
    }
  }

  let totalCalls = 0;
  let totalOut = 0;
  let totalCost = 0;
  for (const a of map.values()) {
    totalCalls += a.calls;
    totalOut += a.outputTokens;
    totalCost += a.cost;
  }

  const items: ModelUsageItem[] = [];
  for (const [model, a] of map) {
    items.push({
      model,
      label: resolveModelInfo(model).label,
      color: modelColor(model),
      calls: a.calls,
      callsPct: totalCalls > 0 ? Math.round((a.calls / totalCalls) * 1000) / 10 : 0,
      inputTokens: a.inputTokens,
      cacheReadTokens: a.cacheReadTokens,
      outputTokens: a.outputTokens,
      outputPct: totalOut > 0 ? Math.round((a.outputTokens / totalOut) * 1000) / 10 : 0,
      toolCalls: a.toolCalls,
      avgTps: a.tpsCount > 0 ? Math.round((a.tpsSum / a.tpsCount) * 10) / 10 : null,
      avgLatencyMs: a.latCount > 0 ? Math.round(a.latSum / a.latCount) : null,
      costUsd: Math.round(a.cost * 10000) / 10000,
      costPct: totalCost > 0 ? Math.round((a.cost / totalCost) * 1000) / 10 : 0,
      mainCalls: a.mainCalls,
      subagentCalls: a.subagentCalls,
      firstTs: a.firstTs === Number.MAX_SAFE_INTEGER ? 0 : a.firstTs,
      lastTs: a.lastTs,
    });
  }
  return items.sort((x, y) => y.calls - x.calls || y.outputTokens - x.outputTokens);
}

export function buildModelSegments(invocations: InvocationRecord[]): ModelSegment[] {
  const segments: ModelSegment[] = [];
  for (const inv of invocations) {
    const last = segments[segments.length - 1];
    if (last && last.model === inv.model) {
      last.endStep = inv.stepIndex;
      last.calls++;
      last.endTs = inv.timestampMs;
    } else {
      segments.push({
        model: inv.model,
        label: inv.modelLabel,
        color: modelColor(inv.model),
        startStep: inv.stepIndex,
        endStep: inv.stepIndex,
        calls: 1,
        startTs: inv.timestampMs,
        endTs: inv.timestampMs,
      });
    }
  }
  return segments;
}

export function discoverBrainDirs(extraAppDataDir?: string): string[] {
  const candidates = new Set<string>();
  if (extraAppDataDir && extraAppDataDir.trim()) {
    candidates.add(join(resolve(extraAppDataDir.trim()), "brain"));
  }
  if (process.env.ANTIGRAVITY_APP_DATA_DIR && process.env.ANTIGRAVITY_APP_DATA_DIR.trim()) {
    candidates.add(join(resolve(process.env.ANTIGRAVITY_APP_DATA_DIR.trim()), "brain"));
  }
  const geminiRoot = join(homedir(), ".gemini");
  for (const appFolder of ["antigravity", "antigravity-ide", "antigravity-cli"]) {
    candidates.add(join(geminiRoot, appFolder, "brain"));
  }

  const existing: string[] = [];
  for (const dir of candidates) {
    try {
      if (existsSync(dir) && statSync(dir).isDirectory()) {
        existing.push(dir);
      }
    } catch {
      // ignore inaccessible paths
    }
  }
  return existing;
}

interface DiscoveredTranscript {
  id: string;
  transcriptPath: string;
  mtimeMs: number;
}

export function discoverTranscripts(extraAppDataDir?: string): DiscoveredTranscript[] {
  const brainDirs = discoverBrainDirs(extraAppDataDir);
  const seenIds = new Map<string, DiscoveredTranscript>();

  for (const brainDir of brainDirs) {
    let entries: string[] = [];
    try {
      entries = readdirSync(brainDir);
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (entry === "tempmediaStorage" || entry.startsWith(".")) continue;

      if (entry === "v1") {
        // Remote/qualified conversations: brain/v1/<realm>/<actor>/<leaf>
        const v1Dir = join(brainDir, "v1");
        try {
          for (const realm of readdirSync(v1Dir)) {
            const realmDir = join(v1Dir, realm);
            for (const actor of readdirSync(realmDir)) {
              const actorDir = join(realmDir, actor);
              for (const leaf of readdirSync(actorDir)) {
                const convId = `v1/${realm}/${actor}/${leaf}`;
                const tPath = join(actorDir, leaf, ".system_generated", "logs", "transcript.jsonl");
                addIfTranscriptExists(seenIds, convId, tPath);
              }
            }
          }
        } catch {
          // ignore
        }
        continue;
      }

      const tPath = join(brainDir, entry, ".system_generated", "logs", "transcript.jsonl");
      addIfTranscriptExists(seenIds, entry, tPath);
    }
  }

  return [...seenIds.values()].sort((a, b) => b.mtimeMs - a.mtimeMs);
}

function addIfTranscriptExists(
  seen: Map<string, DiscoveredTranscript>,
  id: string,
  transcriptPath: string,
): void {
  try {
    const st = statSync(transcriptPath);
    if (!st.isFile() || st.size === 0) return;
    const prev = seen.get(id);
    if (!prev || st.mtimeMs > prev.mtimeMs) {
      seen.set(id, { id, transcriptPath, mtimeMs: st.mtimeMs });
    }
  } catch {
    // does not exist
  }
}

function extractTitleFromUserInput(content: unknown): string {
  if (typeof content !== "string" || !content.trim()) return "";
  let text = content;
  const reqMatch = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i.exec(text);
  if (reqMatch && reqMatch[1]) {
    text = reqMatch[1];
  } else {
    text = text.replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, "");
    text = text.replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/gi, "");
  }
  const trimmed = text.trim();
  if (trimmed.startsWith("# 上下文压缩接力摘要")) {
    const goalMatch = /##\s*原始任务目标\s*[\r\n]+([^\r\n]+)/.exec(trimmed);
    if (goalMatch && goalMatch[1]) {
      const goal = goalMatch[1].replace(/\s+/g, " ").trim();
      const label = `[接力] ${goal}`;
      return label.length > 64 ? label.slice(0, 61) + "..." : label;
    }
    return "[接力] 上下文接力会话";
  }
  const singleLine = text.replace(/\s+/g, " ").trim();
  if (!singleLine) return "";
  const cleaned = singleLine.replace(/^\/[a-z0-9_-]+\s+/i, "").trim() || singleLine;
  return cleaned.length > 64 ? cleaned.slice(0, 61) + "..." : cleaned;
}

function parseTimestampMs(raw: unknown): number {
  if (typeof raw !== "string" || !raw) return 0;
  const t = Date.parse(raw);
  return Number.isFinite(t) ? t : 0;
}

export function parseTranscript(
  id: string,
  transcriptPath: string,
  mtimeMs?: number,
): ParsedTranscript | null {
  let st;
  try {
    st = statSync(transcriptPath);
  } catch {
    return null;
  }
  const mtime = mtimeMs ?? st.mtimeMs;
  const cacheKey = `${st.mtimeMs}:${st.size}`;
  const cached = transcriptCache.get(transcriptPath);
  if (cached && cached.key === cacheKey) {
    return cached.parsed;
  }

  let rawText = "";
  try {
    rawText = readFileSync(transcriptPath, "utf-8");
  } catch {
    return null;
  }

  interface RawStep {
    step_index?: number;
    source?: string;
    type?: string;
    status?: string;
    created_at?: string;
    model?: string;
    input_tokens?: number;
    cache_read_tokens?: number;
    output_tokens?: number;
    thinking?: string;
    tool_calls?: { name?: string; args?: unknown }[];
    content?: string;
  }

  const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
  const DELEGATION_TOOLS = new Set(["invoke_subagent", "send_message", "swarm", "manage_subagents"]);
  const childIds = new Set<string>();
  let inDelegationWindow = false;

  const steps: RawStep[] = [];
  const lines = rawText.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      steps.push(JSON.parse(trimmed) as RawStep);
    } catch {
      // Ignore partial trailing line during concurrent append
    }
  }

  let title = "";
  const invocations: InvocationRecord[] = [];
  let totalUncachedInput = 0;
  let totalCacheRead = 0;
  let totalOutput = 0;
  let totalToolCalls = 0;
  let compactionCount = 0;
  let lastCompactionSavedTokens = 0;

  let lastStepTimestampMs = 0;
  let lastStepSource = "";
  let lastStepType = "";
  let lastStepStatus = "";

  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    const ts = parseTimestampMs(s.created_at);
    if (ts > 0) lastStepTimestampMs = ts;
    if (s.source) lastStepSource = s.source;
    if (s.type) lastStepType = s.type;
    if (s.status) lastStepStatus = s.status;

    if (!title && s.type === "USER_INPUT") {
      title = extractTitleFromUserInput(s.content);
    }

    // Subagent / swarm delegation detection: collect conversation IDs referenced by
    // delegation tool calls and their results so their model usage can be merged.
    if (s.type === "PLANNER_RESPONSE") {
      inDelegationWindow = false;
      for (const tc of Array.isArray(s.tool_calls) ? s.tool_calls : []) {
        if (tc && typeof tc.name === "string" && DELEGATION_TOOLS.has(tc.name)) {
          inDelegationWindow = true;
          const argText = typeof tc.args === "string" ? tc.args : JSON.stringify(tc.args ?? "");
          for (const m of argText.match(UUID_RE) || []) childIds.add(m.toLowerCase());
        }
      }
    } else if (inDelegationWindow && typeof s.content === "string") {
      for (const m of s.content.match(UUID_RE) || []) childIds.add(m.toLowerCase());
    }

    if (s.source === "MODEL" && s.type === "PLANNER_RESPONSE") {
      const inputTokens = Math.max(0, Number(s.input_tokens ?? 0) || 0);
      const cacheReadTokens = Math.max(0, Number(s.cache_read_tokens ?? 0) || 0);
      const outputTokens = Math.max(0, Number(s.output_tokens ?? 0) || 0);
      const promptTokens = inputTokens + cacheReadTokens;
      const totalContextAfter = promptTokens + outputTokens;
      const cacheHitRatePct =
        promptTokens > 0 ? Math.round((cacheReadTokens / promptTokens) * 1000) / 10 : 0;
      const toolCallCount = Array.isArray(s.tool_calls) ? s.tool_calls.length : 0;
      const thinkingChars = typeof s.thinking === "string" ? s.thinking.length : 0;
      const model = typeof s.model === "string" && s.model ? s.model : "unknown";
      const modelInfo = resolveModelInfo(model);

      // Estimate fallback duration if the planner step emitted tool calls (next step logs tool dispatch time)
      let durationMs: number | null = null;
      let tps: number | null = null;
      let precision: "hook" | "transcript" | "none" = "none";

      const nextStep = steps[i + 1];
      if (toolCallCount > 0 && nextStep && nextStep.source === "MODEL" && nextStep.type === "GENERIC") {
        const nextTs = parseTimestampMs(nextStep.created_at);
        if (ts > 0 && nextTs > ts) {
          const deltaMs = nextTs - ts;
          if (deltaMs >= 150 && deltaMs <= 300_000 && outputTokens > 0) {
            durationMs = deltaMs;
            tps = Math.round((outputTokens / (deltaMs / 1000)) * 10) / 10;
            precision = "transcript";
          }
        }
      }

      // Detect compaction drops (>25% and >=5000 prompt tokens reduction vs previous invocation)
      let isCompactionDrop = false;
      let compactionSavedTokens = 0;
      if (invocations.length > 0) {
        const prevPrompt = invocations[invocations.length - 1].promptTokens;
        if (prevPrompt >= 10_000 && promptTokens < prevPrompt * 0.75 && prevPrompt - promptTokens >= 5_000) {
          isCompactionDrop = true;
          compactionSavedTokens = prevPrompt - promptTokens;
          compactionCount++;
          lastCompactionSavedTokens = compactionSavedTokens;
        }
      }

      totalUncachedInput += inputTokens;
      totalCacheRead += cacheReadTokens;
      totalOutput += outputTokens;
      totalToolCalls += toolCallCount;

      const prevTotalAfter =
        invocations.length > 0 ? invocations[invocations.length - 1].totalContextAfter : 0;
      const deltaContextTokens = totalContextAfter - prevTotalAfter;

      invocations.push({
        stepIndex: typeof s.step_index === "number" ? s.step_index : i,
        timestampMs: ts || mtime,
        model,
        modelLabel: modelInfo.label,
        inputTokens,
        cacheReadTokens,
        promptTokens,
        outputTokens,
        totalContextAfter,
        deltaContextTokens,
        cacheHitRatePct,
        toolCallCount,
        thinkingChars,
        durationMs,
        tps,
        precision,
        isCompactionDrop,
        compactionSavedTokens,
      });
    }
  }

  const parsed: ParsedTranscript = {
    id,
    title: title || `Session ${id.slice(0, 8)}`,
    transcriptPath,
    mtimeMs: mtime,
    invocations,
    lastStepTimestampMs,
    lastStepSource,
    lastStepType,
    lastStepStatus,
    totalUncachedInput,
    totalCacheRead,
    totalOutput,
    totalToolCalls,
    compactionCount,
    lastCompactionSavedTokens,
    childConversationIds: [...childIds].filter((c) => c !== id.toLowerCase()),
  };

  transcriptCache.set(transcriptPath, { key: cacheKey, parsed });
  if (transcriptCache.size > 128) {
    const oldest = transcriptCache.keys().next().value;
    if (oldest) transcriptCache.delete(oldest);
  }
  return parsed;
}

export function loadHookTelemetry(
  pluginDataDir: string,
  conversationId: string,
): Map<number, HookTelemetryEntry> {
  const map = new Map<number, HookTelemetryEntry>();
  if (!conversationId) return map;
  const safeId = conversationId.replace(/[^a-zA-Z0-9_-]/g, "_");
  const filePath = join(pluginDataDir, "telemetry", `${safeId}.jsonl`);
  if (!existsSync(filePath)) return map;

  try {
    const raw = readFileSync(filePath, "utf-8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const entry = JSON.parse(trimmed) as HookTelemetryEntry;
        if (typeof entry.stepIndex === "number" && typeof entry.durationMs === "number" && entry.durationMs > 0) {
          map.set(entry.stepIndex, entry);
        }
      } catch {
        // skip malformed line
      }
    }
  } catch {
    // ignore read failure
  }
  return map;
}

export function loadLiveState(pluginDataDir: string): LiveState {
  const filePath = join(pluginDataDir, "live_state.json");
  if (!existsSync(filePath)) return {};
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf-8")) as LiveState;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function loadPendingBind(pluginDataDir: string): PendingBindState | null {
  const filePath = join(pluginDataDir, "pending_bind.json");
  if (!existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf-8")) as Partial<PendingBindState>;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      typeof parsed.openedAtMs !== "number" ||
      !Number.isFinite(parsed.openedAtMs) ||
      typeof parsed.heartbeatAtMs !== "number" ||
      !Number.isFinite(parsed.heartbeatAtMs)
    ) {
      return null;
    }
    const dispatchedConvIds: Record<string, number> = {};
    if (parsed.dispatchedConvIds && typeof parsed.dispatchedConvIds === "object") {
      for (const [k, v] of Object.entries(parsed.dispatchedConvIds)) {
        if (typeof v === "number" && Number.isFinite(v)) {
          dispatchedConvIds[k.toLowerCase()] = v;
        }
      }
    }
    return {
      openedAtMs: parsed.openedAtMs,
      heartbeatAtMs: parsed.heartbeatAtMs,
      dispatchedConvIds,
    };
  } catch {
    return null;
  }
}

export function touchPendingBind(
  pluginDataDir: string,
  openedAtMs: number,
  nowMs: number = Date.now(),
): PendingBindState {
  mkdirSync(pluginDataDir, { recursive: true });
  const existing = loadPendingBind(pluginDataDir);
  const dispatchedConvIds: Record<string, number> = {};
  if (existing && existing.openedAtMs === openedAtMs && existing.dispatchedConvIds) {
    for (const [k, v] of Object.entries(existing.dispatchedConvIds)) {
      if (nowMs - v <= 60_000) {
        dispatchedConvIds[k] = v;
      }
    }
  }
  const next: PendingBindState = {
    openedAtMs,
    heartbeatAtMs: nowMs,
    dispatchedConvIds,
  };
  writeFileSync(join(pluginDataDir, "pending_bind.json"), JSON.stringify(next, null, 2), "utf-8");
  return next;
}

export function markPendingBindDispatched(
  pluginDataDir: string,
  convId: string,
  nowMs: number = Date.now(),
): void {
  const existing = loadPendingBind(pluginDataDir);
  if (!existing) return;
  const dispatchedConvIds: Record<string, number> = {
    ...(existing.dispatchedConvIds || {}),
    [convId.toLowerCase()]: nowMs,
  };
  const next: PendingBindState = {
    openedAtMs: existing.openedAtMs,
    heartbeatAtMs: existing.heartbeatAtMs,
    dispatchedConvIds,
  };
  mkdirSync(pluginDataDir, { recursive: true });
  writeFileSync(join(pluginDataDir, "pending_bind.json"), JSON.stringify(next, null, 2), "utf-8");
}

const VALID_TABS = new Set(["ctx-chart", "steps", "models", "sessions"]);
const VALID_MODELS_SCOPES = new Set(["conversation", "global"]);
const VALID_MODELS_METRICS = new Set(["calls", "output"]);

export function sanitizePaneState(raw: unknown): ConversationPaneState | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const out: ConversationPaneState = {
    updatedAtMs:
      typeof obj.updatedAtMs === "number" && Number.isFinite(obj.updatedAtMs)
        ? obj.updatedAtMs
        : Date.now(),
  };
  if (typeof obj.activeTab === "string") {
    if (obj.activeTab === "spd-chart") {
      out.activeTab = "ctx-chart";
    } else if (VALID_TABS.has(obj.activeTab)) {
      out.activeTab = obj.activeTab as ConversationPaneState["activeTab"];
    }
  }
  if (typeof obj.detailsExpanded === "boolean") {
    out.detailsExpanded = obj.detailsExpanded;
  }
  if (typeof obj.advancedExpanded === "boolean") {
    out.advancedExpanded = obj.advancedExpanded;
  }
  if (typeof obj.modelsScope === "string" && VALID_MODELS_SCOPES.has(obj.modelsScope)) {
    out.modelsScope = obj.modelsScope as ConversationPaneState["modelsScope"];
  }
  if (typeof obj.modelsMetric === "string") {
    if (obj.modelsMetric === "cost") {
      out.modelsMetric = "calls";
    } else if (VALID_MODELS_METRICS.has(obj.modelsMetric)) {
      out.modelsMetric = obj.modelsMetric as ConversationPaneState["modelsMetric"];
    }
  }
  if (typeof obj.compactFocus === "string") {
    out.compactFocus = obj.compactFocus.slice(0, 500);
  }
  return out;
}

export function sanitizeConversationTitle(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const clean = raw.replace(/\s+/g, " ").trim();
  if (!clean) return undefined;
  return clean.length > 80 ? clean.slice(0, 77) + "..." : clean;
}

export function loadPrefs(pluginDataDir: string): ContextPulsePrefs {
  const filePath = join(pluginDataDir, "prefs.json");
  if (!existsSync(filePath)) {
    return {
      ...DEFAULT_PREFS,
      perConversationLimit: {},
      perConversationPaneState: {},
      perConversationTitle: {},
    };
  }
  try {
    const raw = JSON.parse(readFileSync(filePath, "utf-8")) as Partial<ContextPulsePrefs>;
    const perConversationPaneState: Record<string, ConversationPaneState> = {};
    if (raw.perConversationPaneState && typeof raw.perConversationPaneState === "object") {
      for (const [k, v] of Object.entries(raw.perConversationPaneState)) {
        const clean = sanitizePaneState(v);
        if (clean) perConversationPaneState[k] = clean;
      }
    }
    const perConversationTitle: Record<string, string> = {};
    if (raw.perConversationTitle && typeof raw.perConversationTitle === "object") {
      for (const [k, v] of Object.entries(raw.perConversationTitle)) {
        const clean = sanitizeConversationTitle(v);
        if (clean) perConversationTitle[k] = clean;
      }
    }
    return {
      schemaVersion:
        typeof raw.schemaVersion === "number" && raw.schemaVersion >= PREFS_SCHEMA_VERSION
          ? raw.schemaVersion
          : PREFS_SCHEMA_VERSION,
      globalContextLimit:
        typeof raw.globalContextLimit === "number" && raw.globalContextLimit > 0
          ? raw.globalContextLimit
          : null,
      perConversationLimit:
        raw.perConversationLimit && typeof raw.perConversationLimit === "object"
          ? { ...raw.perConversationLimit }
          : {},
      perConversationPaneState,
      perConversationTitle,
      warnThresholdPct:
        typeof raw.warnThresholdPct === "number" && raw.warnThresholdPct >= 10 && raw.warnThresholdPct <= 95
          ? raw.warnThresholdPct
          : DEFAULT_PREFS.warnThresholdPct,
      criticalThresholdPct:
        typeof raw.criticalThresholdPct === "number" &&
        raw.criticalThresholdPct >= 20 &&
        raw.criticalThresholdPct <= 99
          ? raw.criticalThresholdPct
          : DEFAULT_PREFS.criticalThresholdPct,
      pollIntervalMs:
        typeof raw.pollIntervalMs === "number" && raw.pollIntervalMs >= 500 && raw.pollIntervalMs <= 10000
          ? raw.pollIntervalMs
          : DEFAULT_PREFS.pollIntervalMs,
    };
  } catch {
    return {
      ...DEFAULT_PREFS,
      perConversationLimit: {},
      perConversationPaneState: {},
      perConversationTitle: {},
    };
  }
}

export function savePrefs(pluginDataDir: string, prefs: ContextPulsePrefs): void {
  mkdirSync(pluginDataDir, { recursive: true });
  const filePath = join(pluginDataDir, "prefs.json");
  if (existsSync(filePath)) {
    let needsMigrationBackup = false;
    try {
      const existing = JSON.parse(readFileSync(filePath, "utf-8")) as { schemaVersion?: unknown };
      if (typeof existing?.schemaVersion !== "number" || existing.schemaVersion < PREFS_SCHEMA_VERSION) {
        needsMigrationBackup = true;
      }
    } catch {
      needsMigrationBackup = true;
    }
    if (needsMigrationBackup) {
      const backupsDir = join(pluginDataDir, "backups");
      mkdirSync(backupsDir, { recursive: true });
      copyFileSync(filePath, join(backupsDir, `prefs-v1-${Date.now()}.json`));
    }
  }
  const paneEntries = Object.entries(prefs.perConversationPaneState || {});
  if (paneEntries.length > 100) {
    paneEntries.sort((a, b) => (b[1]?.updatedAtMs || 0) - (a[1]?.updatedAtMs || 0));
    prefs.perConversationPaneState = Object.fromEntries(paneEntries.slice(0, 100));
  }
  const titleEntries = Object.entries(prefs.perConversationTitle || {});
  if (titleEntries.length > 200) {
    prefs.perConversationTitle = Object.fromEntries(titleEntries.slice(-200));
  }
  const toWrite: ContextPulsePrefs = {
    ...prefs,
    schemaVersion: PREFS_SCHEMA_VERSION,
  };
  writeFileSync(filePath, JSON.stringify(toWrite, null, 2), "utf-8");
}

function resolveLimitForConversation(
  convId: string,
  modelInfo: ModelInfo,
  prefs: ContextPulsePrefs,
): { contextLimit: number; limitSource: "auto" | "custom-conv" | "custom-global" } {
  const convOverride = prefs.perConversationLimit[convId];
  if (typeof convOverride === "number" && convOverride > 0) {
    return { contextLimit: convOverride, limitSource: "custom-conv" };
  }
  if (typeof prefs.globalContextLimit === "number" && prefs.globalContextLimit > 0) {
    return { contextLimit: prefs.globalContextLimit, limitSource: "custom-global" };
  }
  return { contextLimit: modelInfo.defaultContextLimit, limitSource: "auto" };
}

/**
 * In multi-model conversations (e.g. Plan/Execute switching between Gemini 4 Neon 512K
 * and Gemini 4 Hydrogen 1M), bind the hard ceiling and soft comfort limit to the
 * strictest model used in the main conversation so the hard cap does not jump per step.
 */
function resolveConversationModelLimits(
  primaryModelInfo: ModelInfo,
  invocations: InvocationRecord[],
): ModelInfo {
  let minHard = primaryModelInfo.defaultContextLimit;
  let minSoft = primaryModelInfo.softCompactTokens;
  const seen = new Set<string>();
  for (const inv of invocations) {
    const id = (inv.model || "").trim();
    if (!id || id === "unknown" || seen.has(id)) continue;
    seen.add(id);
    const info = resolveModelInfo(id);
    if (info.defaultContextLimit < minHard) {
      minHard = info.defaultContextLimit;
    }
    if (info.softCompactTokens < minSoft) {
      minSoft = info.softCompactTokens;
    }
  }
  return {
    ...primaryModelInfo,
    defaultContextLimit: minHard,
    softCompactTokens: Math.min(minSoft, minHard),
  };
}

function applyHookTelemetry(
  invocations: InvocationRecord[],
  hookMap: Map<number, HookTelemetryEntry>,
): InvocationRecord[] {
  if (hookMap.size === 0) return invocations;
  return invocations.map((inv) => {
    const hook = hookMap.get(inv.stepIndex);
    if (!hook || hook.durationMs <= 0) return inv;
    const output = inv.outputTokens > 0 ? inv.outputTokens : hook.outputTokens ?? 0;
    const tps =
      output > 0 ? Math.round((output / (hook.durationMs / 1000)) * 10) / 10 : inv.tps;
    return {
      ...inv,
      durationMs: hook.durationMs,
      tps,
      precision: "hook",
    };
  });
}

function inferConvStatus(
  convId: string,
  parsed: ParsedTranscript,
  liveState: LiveState,
  nowMs: number,
): { status: "generating" | "tools" | "idle"; generatingElapsedMs: number } {
  const live = liveState.conversations?.[convId];
  // Trust recent hook live state (within 10 minutes)
  if (live && nowMs - live.updatedAtMs < 10 * 60 * 1000) {
    if (live.status === "generating" && live.generatingStartedAtMs) {
      return {
        status: "generating",
        generatingElapsedMs: Math.max(0, nowMs - live.generatingStartedAtMs),
      };
    }
    return { status: live.status, generatingElapsedMs: 0 };
  }

  // Fallback inference from transcript tail
  if (parsed.lastStepStatus === "RUNNING") {
    return { status: "tools", generatingElapsedMs: 0 };
  }
  if (
    parsed.lastStepType === "USER_INPUT" ||
    parsed.lastStepType === "GENERIC" ||
    parsed.lastStepType === "SYSTEM_MESSAGE"
  ) {
    if (nowMs - parsed.mtimeMs < 15_000) {
      return {
        status: "generating",
        generatingElapsedMs: Math.max(0, nowMs - (parsed.lastStepTimestampMs || parsed.mtimeMs)),
      };
    }
  }
  return { status: "idle", generatingElapsedMs: 0 };
}

function createStubParsedTranscript(
  id: string,
  liveConv: NonNullable<LiveState["conversations"]>[string] | undefined,
  nowMs: number,
): ParsedTranscript {
  return {
    id,
    title: `新会话 ${id.slice(0, 8)}`,
    transcriptPath: liveConv?.transcriptPath || "",
    mtimeMs: liveConv?.updatedAtMs || nowMs,
    invocations: [],
    lastStepTimestampMs: liveConv?.updatedAtMs || nowMs,
    lastStepSource: "",
    lastStepType: "",
    lastStepStatus: "",
    totalUncachedInput: 0,
    totalCacheRead: 0,
    totalOutput: 0,
    totalToolCalls: 0,
    compactionCount: 0,
    lastCompactionSavedTokens: 0,
    childConversationIds: [],
  };
}

function collectSwarmChildIds(transcriptPath: string, selfId: string): string[] {
  if (!transcriptPath) return [];
  const convRootDir = join(transcriptPath, "..", "..", "..");
  const swarmMembersPath = join(convRootDir, ".system_generated", "swarm", "members.json");
  if (!existsSync(swarmMembersPath)) return [];
  const out: string[] = [];
  try {
    const roster = JSON.parse(readFileSync(swarmMembersPath, "utf-8")) as {
      members?: Record<string, { conversation_id?: string }>;
    };
    for (const m of Object.values(roster.members || {})) {
      if (m?.conversation_id && m.conversation_id.toLowerCase() !== selfId.toLowerCase()) {
        out.push(m.conversation_id.toLowerCase());
      }
    }
  } catch {
    // ignore malformed swarm roster
  }
  return out;
}

function resolveConversationTitle(
  id: string,
  fallbackTitle: string,
  liveState: LiveState,
  prefs: ContextPulsePrefs,
  titleOverrides?: Record<string, string>,
): string {
  const low = id.toLowerCase();
  const override = titleOverrides?.[low] ?? titleOverrides?.[id];
  if (typeof override === "string" && override.trim()) {
    return override.trim();
  }

  const exactPref = prefs.perConversationTitle?.[id];
  if (typeof exactPref === "string" && exactPref.trim()) {
    return exactPref.trim();
  }
  if (prefs.perConversationTitle) {
    for (const [k, v] of Object.entries(prefs.perConversationTitle)) {
      if (k.toLowerCase() === low && typeof v === "string" && v.trim()) {
        return v.trim();
      }
    }
  }

  const exactLive = liveState.conversations?.[id]?.title;
  if (typeof exactLive === "string" && exactLive.trim()) {
    return exactLive.trim();
  }

  if (liveState.conversations) {
    for (const [k, v] of Object.entries(liveState.conversations)) {
      if (k.toLowerCase() === low && typeof v?.title === "string" && v.title.trim()) {
        return v.title.trim();
      }
    }
  }

  return fallbackTitle;
}

export function getMetricsSnapshot(options?: {
  conversationId?: string;
  autoFollow?: boolean;
  waitForBind?: boolean;
  openedAtMs?: number;
  bindingSource?: BindingSource;
  pluginDataDir?: string;
  appDataDir?: string;
  titleOverrides?: Record<string, string>;
}): MetricsSnapshot {
  const nowMs = Date.now();
  const pluginDataDir = options?.pluginDataDir || defaultPluginDataDir();
  const autoFollow = options?.autoFollow !== false;
  const requestedConvId =
    typeof options?.conversationId === "string" && options.conversationId.trim()
      ? options.conversationId.trim()
      : undefined;
  const prefs = loadPrefs(pluginDataDir);
  const liveState = loadLiveState(pluginDataDir);

  const discovered = discoverTranscripts(options?.appDataDir);
  const parsedList: ParsedTranscript[] = [];
  for (const item of discovered.slice(0, 25)) {
    const p = parseTranscript(item.id, item.transcriptPath, item.mtimeMs);
    if (p) parsedList.push(p);
  }

  const parsedById = new Map<string, ParsedTranscript>();
  const enrichedById = new Map<string, InvocationRecord[]>();
  const registerParsed = (p: ParsedTranscript) => {
    parsedList.push(p);
    parsedById.set(p.id.toLowerCase(), p);
    const hMap = loadHookTelemetry(pluginDataDir, p.id);
    enrichedById.set(p.id, applyHookTelemetry(p.invocations, hMap));
  };

  for (const p of parsedList) {
    parsedById.set(p.id.toLowerCase(), p);
    const hMap = loadHookTelemetry(pluginDataDir, p.id);
    enrichedById.set(p.id, applyHookTelemetry(p.invocations, hMap));
  }

  // Ensure explicitly requested conversationId is never lost outside the top 25 discovered transcripts
  if (requestedConvId && !parsedById.has(requestedConvId.toLowerCase())) {
    const reqLower = requestedConvId.toLowerCase();
    const matchDisc = discovered.find((d) => d.id.toLowerCase() === reqLower);
    const liveTPath = liveState.conversations?.[requestedConvId]?.transcriptPath;
    if (matchDisc) {
      const p = parseTranscript(matchDisc.id, matchDisc.transcriptPath, matchDisc.mtimeMs);
      if (p) registerParsed(p);
    } else if (liveTPath && existsSync(liveTPath)) {
      const p = parseTranscript(requestedConvId, liveTPath);
      if (p) registerParsed(p);
    }
  }

  // Map child/subagent & swarm member IDs back to their parent conversation
  const childToParent = new Map<string, string>();
  for (const p of parsedList) {
    for (const cid of p.childConversationIds) {
      const low = cid.toLowerCase();
      if (low !== p.id.toLowerCase() && !childToParent.has(low)) {
        childToParent.set(low, p.id);
      }
    }
    for (const cid of collectSwarmChildIds(p.transcriptPath, p.id)) {
      if (cid !== p.id.toLowerCase() && !childToParent.has(cid)) {
        childToParent.set(cid, p.id);
      }
    }
  }

  const topLevelParsed = parsedList.filter((p) => !childToParent.has(p.id.toLowerCase()));
  const autoFollowCandidates = topLevelParsed.length > 0 ? topLevelParsed : parsedList;

  // Determine target conversation
  let targetParsed: ParsedTranscript | null = null;
  let isStubTarget = false;
  let forcedBindingSource: BindingSource | undefined;

  if (options?.waitForBind) {
    const thresholdMs =
      typeof options.openedAtMs === "number" && Number.isFinite(options.openedAtMs)
        ? options.openedAtMs
        : nowMs;
    let bestId: string | null = null;
    let bestTurnTs = -1;
    let bestUpdatedTs = -1;

    for (const [cid, info] of Object.entries(liveState.conversations || {})) {
      if (!info || childToParent.has(cid.toLowerCase())) continue;
      const turnTs = info.lastTurnStartedAtMs ?? info.generatingStartedAtMs ?? 0;
      if (turnTs < thresholdMs) continue;
      const updTs = info.updatedAtMs || 0;
      if (turnTs > bestTurnTs || (turnTs === bestTurnTs && updTs > bestUpdatedTs)) {
        bestId = cid;
        bestTurnTs = turnTs;
        bestUpdatedTs = updTs;
      }
    }

    if (!bestId) {
      return {
        generatedAtMs: nowMs,
        autoFollow: false,
        boundConversationId: null,
        bindingSource: "waiting",
        paneState: null,
        pluginDataDir,
        activeConversation: null,
        context: null,
        speed: null,
        totals: null,
        series: [],
        models: null,
        conversations: [],
        prefs,
      };
    }

    const bestLower = bestId.toLowerCase();
    targetParsed = parsedById.get(bestLower) || null;
    if (!targetParsed) {
      const matchDisc = discovered.find((d) => d.id.toLowerCase() === bestLower);
      const liveTPath = liveState.conversations?.[bestId]?.transcriptPath;
      if (matchDisc) {
        const p = parseTranscript(matchDisc.id, matchDisc.transcriptPath, matchDisc.mtimeMs);
        if (p) {
          registerParsed(p);
          targetParsed = p;
        }
      } else if (liveTPath && existsSync(liveTPath)) {
        const p = parseTranscript(bestId, liveTPath);
        if (p) {
          registerParsed(p);
          targetParsed = p;
        }
      }
    }
    if (!targetParsed) {
      targetParsed = createStubParsedTranscript(
        bestId,
        liveState.conversations?.[bestId],
        nowMs,
      );
      isStubTarget = true;
    }
    forcedBindingSource = "provisional-hook";
  }

  if (!targetParsed && !autoFollow && requestedConvId) {
    targetParsed = parsedById.get(requestedConvId.toLowerCase()) || null;
    if (!targetParsed) {
      targetParsed = createStubParsedTranscript(
        requestedConvId,
        liveState.conversations?.[requestedConvId],
        nowMs,
      );
      isStubTarget = true;
    }
  }

  if (!targetParsed && autoFollow) {
    // Prefer whichever updated most recently: active hook conversation (if within 30s) or newest top-level transcript
    let liveActiveId = liveState.activeConversationId;
    if (liveActiveId && childToParent.has(liveActiveId.toLowerCase())) {
      liveActiveId = childToParent.get(liveActiveId.toLowerCase());
    }
    const liveConv = liveActiveId ? liveState.conversations?.[liveActiveId] : undefined;
    const newestTranscript = autoFollowCandidates[0] || null;
    if (
      liveActiveId &&
      liveConv &&
      nowMs - liveConv.updatedAtMs < 30_000 &&
      (!newestTranscript || liveConv.updatedAtMs >= newestTranscript.mtimeMs - 5_000)
    ) {
      targetParsed = parsedById.get(liveActiveId.toLowerCase()) || newestTranscript;
    } else {
      targetParsed = newestTranscript;
    }
  }

  if (!targetParsed && requestedConvId) {
    targetParsed = parsedById.get(requestedConvId.toLowerCase()) || null;
  }
  if (!targetParsed && autoFollowCandidates.length > 0) {
    targetParsed = autoFollowCandidates[0];
  }

  const toSummaryItem = (p: ParsedTranscript): ConversationSummaryItem => {
    const lastInv = p.invocations[p.invocations.length - 1];
    const model =
      lastInv?.model || liveState.conversations?.[p.id]?.modelName || "unknown";
    const modelInfo = resolveConversationModelLimits(resolveModelInfo(model), p.invocations);
    const { contextLimit } = resolveLimitForConversation(p.id, modelInfo, prefs);
    const contextTokens = lastInv ? lastInv.totalContextAfter : 0;
    const usagePct =
      contextLimit > 0 ? Math.min(100, Math.round((contextTokens / contextLimit) * 1000) / 10) : 0;
    const enriched = enrichedById.get(p.id) || p.invocations;
    const withSpeed = enriched.filter((x) => x.tps !== null);
    const lastSpeedTps = withSpeed.length > 0 ? withSpeed[withSpeed.length - 1].tps : null;
    const { status } = inferConvStatus(p.id, p, liveState, nowMs);
    const modelCount = new Set(p.invocations.map((x) => x.model)).size;

    return {
      id: p.id,
      title: resolveConversationTitle(p.id, p.title, liveState, prefs, options?.titleOverrides),
      model,
      modelLabel: modelInfo.label,
      modelCount,
      contextTokens,
      contextLimit,
      usagePct,
      lastSpeedTps,
      status,
      updatedAtMs: p.mtimeMs,
      invocationCount: p.invocations.length,
      compactionCount: p.compactionCount,
    };
  };

  const targetIdLower = targetParsed?.id.toLowerCase() || "";
  const conversations: ConversationSummaryItem[] = parsedList
    .filter((p) => !childToParent.has(p.id.toLowerCase()) || p.id.toLowerCase() === targetIdLower)
    .map(toSummaryItem);

  if (isStubTarget && targetParsed) {
    conversations.unshift(toSummaryItem(targetParsed));
  }

  const resolvedBindingSource: BindingSource =
    forcedBindingSource ||
    options?.bindingSource ||
    (requestedConvId ? "explicit" : autoFollow ? "global" : "initial-active");

  if (!targetParsed) {
    return {
      generatedAtMs: nowMs,
      autoFollow,
      boundConversationId: requestedConvId ?? null,
      bindingSource: resolvedBindingSource,
      paneState: requestedConvId ? prefs.perConversationPaneState[requestedConvId] ?? null : null,
      pluginDataDir,
      activeConversation: null,
      context: null,
      speed: null,
      totals: null,
      series: [],
      models: null,
      conversations,
      prefs,
    };
  }

  const enrichedInvocations = enrichedById.get(targetParsed.id) || targetParsed.invocations;
  const lastInv = enrichedInvocations[enrichedInvocations.length - 1] || null;
  const model =
    lastInv?.model || liveState.conversations?.[targetParsed.id]?.modelName || "unknown";
  const modelInfo = resolveConversationModelLimits(resolveModelInfo(model), enrichedInvocations);
  const { contextLimit, limitSource } = resolveLimitForConversation(
    targetParsed.id,
    modelInfo,
    prefs,
  );
  const { status, generatingElapsedMs } = inferConvStatus(
    targetParsed.id,
    targetParsed,
    liveState,
    nowMs,
  );

  const promptTokens = lastInv ? lastInv.promptTokens : 0;
  const cachedTokens = lastInv ? lastInv.cacheReadTokens : 0;
  const freshInputTokens = lastInv ? lastInv.inputTokens : 0;
  const lastOutputTokens = lastInv ? lastInv.outputTokens : 0;
  const projectedNextContext = lastInv ? lastInv.totalContextAfter : 0;
  const usagePct =
    contextLimit > 0
      ? Math.min(100, Math.round((projectedNextContext / contextLimit) * 1000) / 10)
      : 0;
  const remainingTokens = Math.max(0, contextLimit - projectedNextContext);
  const cacheHitRatePct = lastInv ? lastInv.cacheHitRatePct : 0;

  // Cache cooldown diagnostics (inspired by Antigravity-Context-Window-Monitor)
  const lastCallTs = lastInv?.timestampMs || targetParsed.mtimeMs;
  const idleSeconds = lastCallTs > 0 ? Math.max(0, Math.round((nowMs - lastCallTs) / 1000)) : 0;
  let cacheWarmth: "warm" | "cooling" | "cold" | "none" = "none";
  if (cachedTokens > 0) {
    if (idleSeconds <= 180) cacheWarmth = "warm";
    else if (idleSeconds <= 360) cacheWarmth = "cooling";
    else cacheWarmth = "cold";
  }

  // Learn empirical compaction pre-drop peak across parsed sessions of similar model family
  const modelFamily = model.split("-")[0] || model;
  const empiricalPeaks: number[] = [];
  for (const p of parsedList) {
    for (let i = 1; i < p.invocations.length; i++) {
      const inv = p.invocations[i];
      if (inv.isCompactionDrop && (inv.model.startsWith(modelFamily) || inv.model === model)) {
        empiricalPeaks.push(p.invocations[i - 1].promptTokens);
      }
    }
  }
  const empiricalCompactAt =
    empiricalPeaks.length > 0
      ? Math.round(empiricalPeaks.reduce((a, b) => a + b, 0) / empiricalPeaks.length)
      : null;

  const comfortLimit = Math.min(modelInfo.softCompactTokens, contextLimit);
  let scaleMode: "comfort" | "hard" | "custom" = "custom";
  let effectiveLimit = contextLimit;
  let comfortMarkerPct: number | null = null;
  let fullnessLabel: "空间充裕" | "接近舒适上限" | "建议压缩" | "超出舒适区" | "即将满载" =
    "空间充裕";
  let alertLevel: "ok" | "warn" | "critical" = "ok";
  let alertMessage: string | null = null;

  if (limitSource !== "auto") {
    scaleMode = "custom";
    effectiveLimit = contextLimit;
    comfortMarkerPct = null;
  } else if (projectedNextContext <= comfortLimit) {
    scaleMode = "comfort";
    effectiveLimit = comfortLimit;
    comfortMarkerPct = null;
  } else {
    scaleMode = "hard";
    effectiveLimit = contextLimit;
    comfortMarkerPct =
      contextLimit > 0 ? Math.round((comfortLimit / contextLimit) * 1000) / 10 : null;
  }

  const effectiveUsagePct =
    effectiveLimit > 0
      ? Math.min(100, Math.round((projectedNextContext / effectiveLimit) * 1000) / 10)
      : 0;

  if (scaleMode === "custom") {
    if (effectiveUsagePct >= prefs.criticalThresholdPct) {
      fullnessLabel = "即将满载";
      alertLevel = "critical";
      alertMessage = `上下文使用率已达 ${effectiveUsagePct.toFixed(1)}%（≥${prefs.criticalThresholdPct}%），建议立即压缩或开启新对话接力。`;
    } else if (effectiveUsagePct >= prefs.warnThresholdPct) {
      fullnessLabel = "建议压缩";
      alertLevel = "warn";
      alertMessage = `上下文使用率 ${effectiveUsagePct.toFixed(1)}%（已超过 ${prefs.warnThresholdPct}% 警戒线），可适时执行 /compact 保持响应速度。`;
    }
  } else if (scaleMode === "comfort") {
    if (effectiveUsagePct >= 85) {
      fullnessLabel = "建议压缩";
      alertLevel = "warn";
      alertMessage = `舒适区占用已达 ${effectiveUsagePct.toFixed(1)}%（${formatCompactNumber(projectedNextContext)} / ${formatCompactNumber(comfortLimit)}），建议适时压缩或开启新对话接力。`;
    } else if (effectiveUsagePct >= 70) {
      fullnessLabel = "接近舒适上限";
      alertLevel = "warn";
      alertMessage = `接近 ${formatCompactNumber(comfortLimit)} 舒适上限（${effectiveUsagePct.toFixed(1)}%），可适时执行 /compact 保持推理速度。`;
    }
  } else {
    if (effectiveUsagePct >= prefs.criticalThresholdPct) {
      fullnessLabel = "即将满载";
      alertLevel = "critical";
      alertMessage = `上下文使用率已达 ${effectiveUsagePct.toFixed(1)}%（≥${prefs.criticalThresholdPct}% 硬上限警戒线），建议立即压缩或开启新对话接力。`;
    } else {
      fullnessLabel = "超出舒适区";
      alertLevel = "warn";
      alertMessage = `已超出 ${formatCompactNumber(comfortLimit)} 舒适上限（当前占硬上限 ${effectiveUsagePct.toFixed(1)}%），建议尽早压缩冗余历史以降低延迟。`;
    }
  }

  // Equivalent API cost & cache savings calculation (summed per invocation model)
  let estimatedCostUsd = 0;
  let cacheSavingsUsd = 0;
  for (const inv of enrichedInvocations) {
    const c = invocationCost(inv);
    estimatedCostUsd += c.cost;
    cacheSavingsUsd += c.savings;
  }

  // Estimate average per-invocation growth since last compaction
  let growthStartIdx = 0;
  for (let i = enrichedInvocations.length - 1; i >= 0; i--) {
    if (enrichedInvocations[i].isCompactionDrop) {
      growthStartIdx = i;
      break;
    }
  }
  const recentWindow = enrichedInvocations.slice(Math.max(growthStartIdx, enrichedInvocations.length - 12));
  let avgTurnGrowthTokens = 0;
  if (recentWindow.length >= 2) {
    const firstCtx = recentWindow[0].totalContextAfter;
    const lastCtx = recentWindow[recentWindow.length - 1].totalContextAfter;
    const delta = lastCtx - firstCtx;
    if (delta > 0) {
      avgTurnGrowthTokens = Math.round(delta / (recentWindow.length - 1));
    }
  }
  const estimatedTurnsLeft =
    avgTurnGrowthTokens > 0 ? Math.max(0, Math.floor(remainingTokens / avgTurnGrowthTokens)) : null;

  // Speed computations
  const speedSamples = enrichedInvocations.filter((x) => x.tps !== null && x.durationMs !== null);
  const hookSamples = speedSamples.filter((x) => x.precision === "hook");
  const transcriptSamples = speedSamples.filter((x) => x.precision === "transcript");

  const latestSpeedSample = speedSamples.length > 0 ? speedSamples[speedSamples.length - 1] : null;
  const currentTps = latestSpeedSample?.tps ?? null;
  const currentPrecision = latestSpeedSample?.precision ?? "none";

  let avgTps: number | null = null;
  let peakTps: number | null = null;
  let avgLatencyMs: number | null = null;
  let totalThroughputTps: number | null = null;

  if (speedSamples.length > 0) {
    const sumTps = speedSamples.reduce((acc, x) => acc + (x.tps || 0), 0);
    avgTps = Math.round((sumTps / speedSamples.length) * 10) / 10;
    peakTps = Math.max(...speedSamples.map((x) => x.tps || 0));
    const sumMs = speedSamples.reduce((acc, x) => acc + (x.durationMs || 0), 0);
    avgLatencyMs = Math.round(sumMs / speedSamples.length);
    const sumSampleOut = speedSamples.reduce((acc, x) => acc + x.outputTokens, 0);
    if (sumMs > 0 && sumSampleOut > 0) {
      totalThroughputTps = Math.round((sumSampleOut / (sumMs / 1000)) * 10) / 10;
    }
  }

  const series = enrichedInvocations.slice(-60);

  // Discover child/subagent & swarm member transcripts for this conversation
  const childIdSet = new Set<string>(targetParsed.childConversationIds);
  for (const cid of collectSwarmChildIds(targetParsed.transcriptPath, targetParsed.id)) {
    childIdSet.add(cid);
  }
  const brainRootDir = targetParsed.transcriptPath
    ? join(targetParsed.transcriptPath, "..", "..", "..", "..")
    : "";

  const subagents: SubagentUsage[] = [];
  const childGroups: { invocations: InvocationRecord[]; source: "main" | "subagent" }[] = [];
  const discoveredById = new Map<string, DiscoveredTranscript>();
  for (const d of discovered) {
    discoveredById.set(d.id.toLowerCase(), d);
  }

  for (const cid of childIdSet) {
    let childParsed = parsedById.get(cid) || null;
    if (!childParsed) {
      const disc = discoveredById.get(cid);
      const fallbackPath =
        disc?.transcriptPath ||
        (brainRootDir ? join(brainRootDir, cid, ".system_generated", "logs", "transcript.jsonl") : "");
      if (fallbackPath && existsSync(fallbackPath)) {
        childParsed = parseTranscript(disc?.id || cid, fallbackPath, disc?.mtimeMs);
      }
    }
    if (!childParsed || childParsed.invocations.length === 0) continue;
    const childEnriched =
      enrichedById.get(childParsed.id) ||
      applyHookTelemetry(childParsed.invocations, loadHookTelemetry(pluginDataDir, childParsed.id));
    childGroups.push({ invocations: childEnriched, source: "subagent" });
    subagents.push({
      id: childParsed.id,
      title: resolveConversationTitle(childParsed.id, childParsed.title, liveState, prefs, options?.titleOverrides),
      models: [...new Set(childEnriched.map((x) => x.modelLabel))],
      calls: childEnriched.length,
      outputTokens: childParsed.totalOutput,
    });
  }

  const conversationModels = aggregateModelUsage([
    { invocations: enrichedInvocations, source: "main" },
    ...childGroups,
  ]);
  const globalModels = aggregateModelUsage(
    parsedList.map((p) => ({
      invocations: enrichedById.get(p.id) || p.invocations,
      source: "main" as const,
    })),
  );
  const segments = buildModelSegments(enrichedInvocations);
  const models: ModelBreakdown = {
    conversation: conversationModels,
    global: globalModels,
    segments,
    switchCount: Math.max(0, segments.length - 1),
    distinctModels: conversationModels.length,
    subagents,
    globalConversationCount: parsedList.length,
  };

  return {
    generatedAtMs: nowMs,
    autoFollow,
    boundConversationId: targetParsed.id,
    bindingSource: resolvedBindingSource,
    paneState: prefs.perConversationPaneState[targetParsed.id] ?? null,
    pluginDataDir,
    activeConversation: {
      id: targetParsed.id,
      title: resolveConversationTitle(targetParsed.id, targetParsed.title, liveState, prefs, options?.titleOverrides),
      transcriptPath: targetParsed.transcriptPath,
      model,
      modelLabel: modelInfo.label,
      status,
      generatingElapsedMs,
      updatedAtMs: targetParsed.mtimeMs,
    },
    context: {
      promptTokens,
      cachedTokens,
      freshInputTokens,
      lastOutputTokens,
      projectedNextContext,
      contextLimit,
      limitSource,
      scaleMode,
      effectiveLimit,
      effectiveUsagePct,
      comfortMarkerPct,
      usagePct,
      remainingTokens,
      cacheHitRatePct,
      cacheWarmth,
      idleSeconds,
      fullnessLabel,
      empiricalCompactAt,
      avgTurnGrowthTokens,
      estimatedTurnsLeft,
      softCompactTokens: modelInfo.softCompactTokens,
      alertLevel,
      alertMessage,
      compactionCount: targetParsed.compactionCount,
      lastCompactionSavedTokens: targetParsed.lastCompactionSavedTokens,
    },
    speed: {
      currentTps,
      currentPrecision,
      avgTps,
      peakTps,
      lastLatencyMs: latestSpeedSample?.durationMs ?? null,
      avgLatencyMs,
      totalThroughputTps,
      hookSampleCount: hookSamples.length,
      transcriptSampleCount: transcriptSamples.length,
    },
    totals: {
      totalUncachedInput: targetParsed.totalUncachedInput,
      totalCacheRead: targetParsed.totalCacheRead,
      totalOutput: targetParsed.totalOutput,
      invocationCount: enrichedInvocations.length,
      toolCallCount: targetParsed.totalToolCalls,
      estimatedCostUsd: Math.round(estimatedCostUsd * 10000) / 10000,
      cacheSavingsUsd: Math.round(cacheSavingsUsd * 10000) / 10000,
    },
    series,
    models,
    conversations,
    prefs,
  };
}

export function formatCompactNumber(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 1 : 2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 100_000 ? 0 : 1)}K`;
  return String(n);
}

export function formatSummaryMarkdown(snapshot: MetricsSnapshot): string {
  const conv = snapshot.activeConversation;
  const ctx = snapshot.context;
  const spd = snapshot.speed;
  const tot = snapshot.totals;

  if (!conv || !ctx || !tot) {
    return "Context Pulse: 暂未检测到活动对话的 transcript 数据。";
  }

  const scaleDesc =
    ctx.scaleMode === "comfort"
      ? `舒适上限 ${formatCompactNumber(ctx.effectiveLimit)} · 硬上限 ${formatCompactNumber(ctx.contextLimit)}`
      : ctx.scaleMode === "hard"
        ? `硬上限 ${formatCompactNumber(ctx.contextLimit)} (已超 ${formatCompactNumber(ctx.softCompactTokens)} 舒适区)`
        : `自定义上限 ${formatCompactNumber(ctx.contextLimit)}`;

  const lines = [
    `### Context Pulse 实时状态 — ${conv.title}`,
    `- **当前模型**: ${conv.modelLabel} (\`${conv.model}\`) | 状态: ${conv.status} (${ctx.fullnessLabel})`,
    `- **上下文占用**: ${ctx.projectedNextContext.toLocaleString()} / ${ctx.effectiveLimit.toLocaleString()} tokens (**${ctx.effectiveUsagePct.toFixed(1)}%**, ${scaleDesc})`,
    `  - 缓存命中率: **${ctx.cacheHitRatePct.toFixed(1)}%** (${ctx.cachedTokens.toLocaleString()} cached / ${ctx.freshInputTokens.toLocaleString()} fresh)`,
    `  - 剩余硬空间: ${ctx.remainingTokens.toLocaleString()} tokens | 已压缩 ${ctx.compactionCount} 次`,
  ];

  if (spd && spd.lastLatencyMs !== null) {
    const latText =
      spd.lastLatencyMs >= 1000
        ? `${(spd.lastLatencyMs / 1000).toFixed(2)}s`
        : `${spd.lastLatencyMs}ms`;
    const tpsText = spd.currentTps !== null ? ` (~${spd.currentTps} tok/s)` : "";
    lines.push(`- **最近耗时**: ${latText}${tpsText} · 累计调用 ${tot.invocationCount} 次`);
  } else {
    lines.push(`- **调用统计**: 累计调用 ${tot.invocationCount} 次`);
  }

  if (snapshot.models && snapshot.models.distinctModels > 1) {
    lines.push(
      `- **多模型协作分布** (${snapshot.models.distinctModels} 个模型, 切换 ${snapshot.models.switchCount} 次${snapshot.models.subagents.length > 0 ? `, 关联 ${snapshot.models.subagents.length} 个子代理` : ""}):`,
    );
    for (const m of snapshot.models.conversation) {
      const subTxt = m.subagentCalls > 0 ? ` (主 ${m.mainCalls} / 子 ${m.subagentCalls})` : "";
      lines.push(
        `  - ${m.label}: **${m.calls} 次** (${m.callsPct}%)${subTxt} | 输出 ${m.outputTokens.toLocaleString()} tok`,
      );
    }
  }

  if (ctx.alertMessage) {
    lines.push(`- **提示**: ${ctx.alertMessage}`);
  }

  return lines.join("\n");
}

export interface HandoffSummaryResult {
  conversationId: string;
  title: string;
  prompt: string;
  charCount: number;
  estimatedTokens: number;
  originalContextTokens: number;
  filesModified: string[];
  filesRead: string[];
  userTurnCount: number;
}

function cleanUserInputFull(content: unknown): string {
  if (typeof content !== "string" || !content.trim()) return "";
  let text = content;
  const reqMatch = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i.exec(text);
  if (reqMatch && reqMatch[1]) {
    text = reqMatch[1];
  } else {
    text = text.replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, "");
    text = text.replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/gi, "");
  }
  return text.trim();
}

function unquoteArg(val: unknown): string {
  if (typeof val !== "string") return "";
  const trimmed = val.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    try {
      const parsed = JSON.parse(trimmed);
      if (typeof parsed === "string") return parsed;
    } catch {
      return trimmed.slice(1, -1);
    }
  }
  return trimmed;
}

function estimateTextTokens(text: string): number {
  let cjk = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) > 0x2e7f) cjk++;
  }
  const nonCjk = text.length - cjk;
  return Math.max(1, Math.round(cjk * 1.1 + nonCjk / 3.8));
}

export function buildHandoffPrompt(options?: {
  conversationId?: string;
  focus?: string;
  pluginDataDir?: string;
  appDataDir?: string;
  titleOverrides?: Record<string, string>;
}): HandoffSummaryResult | null {
  const snap = getMetricsSnapshot({
    conversationId: options?.conversationId,
    autoFollow: !options?.conversationId,
    pluginDataDir: options?.pluginDataDir,
    appDataDir: options?.appDataDir,
    titleOverrides: options?.titleOverrides,
  });
  const conv = snap.activeConversation;
  if (!conv || !conv.transcriptPath || !existsSync(conv.transcriptPath)) {
    return null;
  }

  interface RawTranscriptRow {
    source?: string;
    type?: string;
    content?: string;
    tool_calls?: { name?: string; args?: Record<string, unknown> }[];
  }

  let rawText = "";
  try {
    rawText = readFileSync(conv.transcriptPath, "utf-8");
  } catch {
    return null;
  }

  const userTurns: string[] = [];
  const modifiedSet = new Set<string>();
  const readSet = new Set<string>();
  const finalReplies: string[] = [];

  for (const line of rawText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let row: RawTranscriptRow;
    try {
      row = JSON.parse(trimmed) as RawTranscriptRow;
    } catch {
      continue;
    }

    if (row.type === "USER_INPUT") {
      const cleaned = cleanUserInputFull(row.content);
      if (cleaned && !/^\/compact(\s|$)/i.test(cleaned)) {
        userTurns.push(cleaned);
      }
    } else if (row.source === "MODEL" && row.type === "PLANNER_RESPONSE") {
      const tcs = Array.isArray(row.tool_calls) ? row.tool_calls : [];
      for (const tc of tcs) {
        if (!tc?.name || !tc.args || typeof tc.args !== "object") continue;
        const p = unquoteArg(tc.args.Path ?? tc.args.path ?? tc.args.AbsolutePath);
        if (!p) continue;
        if (tc.name === "write_file" || tc.name === "edit_file" || tc.name === "replace_file_content" || tc.name === "multi_replace_file_content") {
          modifiedSet.add(p);
        } else if (tc.name === "read_file" || tc.name === "view_file") {
          readSet.add(p);
        }
      }
      if (tcs.length === 0 && typeof row.content === "string" && row.content.trim()) {
        finalReplies.push(row.content.trim());
      }
    }
  }

  const filesModified = [...modifiedSet].slice(-20);
  const filesRead = [...readSet].filter((p) => !modifiedSet.has(p)).slice(-10);
  const focus = (options?.focus || "").trim();
  const originalContextTokens = snap.context?.projectedNextContext ?? 0;

  const sections: string[] = [];
  sections.push(`# 上下文压缩接力摘要（来自 Context Pulse）`);
  sections.push(
    `> 原会话 \`${conv.id.slice(0, 8)}\` 已占用约 **${formatCompactNumber(originalContextTokens)} tokens**，现以精简检查点开启新会话继续工作。请直接承接以下状态继续推进，不要重复已完成的工作。`,
  );

  if (focus) {
    sections.push(`## 用户指定保留重点\n${focus}`);
  }

  if (userTurns.length > 0) {
    const firstGoal = userTurns[0].length > 420 ? userTurns[0].slice(0, 417) + "..." : userTurns[0];
    sections.push(`## 原始任务目标\n${firstGoal}`);
    const followUps = userTurns.slice(1).slice(-8);
    if (followUps.length > 0) {
      const list = followUps
        .map((t, i) => {
          const oneLine = t.replace(/\s+/g, " ").trim();
          const clipped = oneLine.length > 180 ? oneLine.slice(0, 177) + "..." : oneLine;
          return `${i + 1}. ${clipped}`;
        })
        .join("\n");
      sections.push(`## 后续用户补充指令（最近 ${followUps.length} 条）\n${list}`);
    }
  }

  if (filesModified.length > 0) {
    sections.push(`## 已新建 / 修改的关键文件\n${filesModified.map((f) => `- \`${f}\``).join("\n")}`);
  }

  if (filesRead.length > 0) {
    sections.push(`## 参考过的相关文件\n${filesRead.map((f) => `- \`${f}\``).join("\n")}`);
  }

  if (finalReplies.length > 0) {
    const latestReply = finalReplies[finalReplies.length - 1];
    const clippedReply =
      latestReply.length > 1000 ? latestReply.slice(0, 997) + "..." : latestReply;
    sections.push(`## 上一轮最新进展与交付结果\n${clippedReply}`);
  }

  if (snap.models && snap.models.distinctModels > 0) {
    const modelLine = snap.models.conversation
      .map((m) => `${m.label}(${m.calls}次)`)
      .join(" · ");
    sections.push(`## 原会话协作概况\n模型分布: ${modelLine} | 累计调用 ${snap.totals?.invocationCount ?? 0} 次`);
  }

  sections.push(
    `## 接力要求\n请简短确认你已了解当前上下文状态与关键文件位置，并等待我发出下一步具体指令（如上述“保留重点”已包含明确待办，可直接给出下一步建议）。`,
  );

  const prompt = sections.join("\n\n");
  return {
    conversationId: conv.id,
    title: conv.title,
    prompt,
    charCount: prompt.length,
    estimatedTokens: estimateTextTokens(prompt),
    originalContextTokens,
    filesModified,
    filesRead,
    userTurnCount: userTurns.length,
  };
}
