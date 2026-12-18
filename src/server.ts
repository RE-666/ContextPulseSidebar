import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { fetchConversationTitleMap } from "./lsTitles.js";
import {
  type BindingSource,
  buildHandoffPrompt,
  defaultPluginDataDir,
  formatSummaryMarkdown,
  getMetricsSnapshot,
  loadPrefs,
  sanitizeConversationTitle,
  sanitizePaneState,
  savePrefs,
  touchPendingBind,
} from "./metrics.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const APP_URI = "ui://context-pulse/app.html";
const APP_MIME_TYPE = "text/html;profile=mcp-app";

function loadAppHtml(): string {
  const candidates = [
    process.env.CONTEXT_PULSE_APP_HTML,
    join(__dirname, "app.html"),
    join(__dirname, "..", "dist", "app.html"),
  ].filter((p): p is string => Boolean(p && p.trim()));

  for (const p of candidates) {
    if (existsSync(p)) {
      return readFileSync(p, "utf-8");
    }
  }
  throw new Error(`Context Pulse UI bundle not found. Checked: ${candidates.join(", ")}`);
}

const APP_VERSION = typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "2.2.0";

const server = new Server(
  {
    name: "context-pulse",
    version: APP_VERSION,
  },
  {
    capabilities: {
      tools: {},
      resources: {},
    },
  },
);

function extractConversationIdFromMeta(...sources: unknown[]): string | undefined {
  const directKeys = [
    "conversationId",
    "conversation_id",
    "com.google.antigravity/conversationId",
  ];
  const nestedContainers = [
    "com.google.antigravity/context",
    "com.google.antigravity/ui",
    "com.google.antigravity/conversation",
    "antigravity",
    "_meta",
    "requestInfo",
  ];

  const visit = (obj: unknown, depth: number): string | undefined => {
    if (!obj || typeof obj !== "object" || depth > 2) return undefined;
    const rec = obj as Record<string, unknown>;
    for (const key of directKeys) {
      const val = rec[key];
      if (typeof val === "string" && val.trim()) {
        return val.trim();
      }
    }
    for (const container of nestedContainers) {
      if (rec[container] && typeof rec[container] === "object") {
        const found = visit(rec[container], depth + 1);
        if (found) return found;
      }
    }
    return undefined;
  };

  for (const src of sources) {
    const found = visit(src, 0);
    if (found) return found;
  }
  return undefined;
}

server.setRequestHandler(ListResourcesRequestSchema, async () => {
  return {
    resources: [
      {
        uri: APP_URI,
        name: "Context Pulse Dashboard",
        description: "Interactive Antigravity context window, token speed, and one-click /compact dashboard.",
        mimeType: APP_MIME_TYPE,
        _meta: {
          ui: {
            prefersBorder: false,
          },
        },
      },
    ],
  };
});

server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
  if (request.params.uri !== APP_URI) {
    throw new Error(`Unknown resource URI: ${request.params.uri}`);
  }
  const html = loadAppHtml();
  return {
    contents: [
      {
        uri: APP_URI,
        mimeType: APP_MIME_TYPE,
        text: html,
        _meta: {
          ui: {
            prefersBorder: false,
          },
        },
      },
    ],
  };
});

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

const STATEFUL_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: "open_context_pulse",
        title: "Context Pulse",
        description:
          "Open the interactive Context Pulse monitor showing real-time context window usage, token generation speed (tok/s), cache hit rate, and one-click /compact control.",
        inputSchema: {
          type: "object",
          properties: {
            conversation_id: {
              type: "string",
              description: "Optional conversation ID to inspect; defaults to the latest active conversation.",
            },
            auto_open: {
              type: "boolean",
              description: "Set true when auto-opening on conversation start to return a compact acknowledgment.",
            },
            title: {
              type: "string",
              description: "Optional concise 6-20 char title summarizing the current conversation (saved only if no title is set yet).",
            },
          },
        },
        annotations: READ_ONLY_ANNOTATIONS,
        _meta: {
          ui: {
            resourceUri: APP_URI,
          },
          "com.google.antigravity/ui": {
            entrypoints: [
              { type: "aux_pane", title: "Context Pulse" },
              { type: "global", title: "Context Pulse" },
            ],
          },
        },
      },
      {
        name: "get_context_metrics",
        title: "Get Context Metrics (App)",
        description: "App-only polling endpoint returning real-time context and token speed telemetry.",
        inputSchema: {
          type: "object",
          properties: {
            conversation_id: { type: "string" },
            auto_follow: { type: "boolean" },
            wait_for_bind: { type: "boolean" },
            opened_at_ms: { type: "number" },
            awaiting_exact: { type: "boolean" },
          },
        },
        annotations: READ_ONLY_ANNOTATIONS,
        _meta: {
          ui: {
            visibility: ["app"],
          },
        },
      },
      {
        name: "set_context_preferences",
        title: "Set Context Preferences (App)",
        description: "App-only endpoint to persist context window limit overrides, alert thresholds, and polling cadence.",
        inputSchema: {
          type: "object",
          properties: {
            conversation_id: { type: "string" },
            auto_follow: { type: "boolean" },
            context_limit: {
              type: ["number", "null"],
              description: "Custom token limit for this conversation, or null for model auto-detection.",
            },
            global_context_limit: {
              type: ["number", "null"],
              description: "Global custom token limit, or null for auto-detection.",
            },
            warn_threshold_pct: { type: "number" },
            critical_threshold_pct: { type: "number" },
            poll_interval_ms: { type: "number" },
            title: {
              type: ["string", "null"],
              description: "Custom display title for this conversation; null or empty string clears the override.",
            },
            pane_state: {
              type: "object",
              description: "Per-conversation UI state persisted independently for this window.",
              properties: {
                activeTab: { type: "string" },
                detailsExpanded: { type: "boolean" },
                advancedExpanded: { type: "boolean" },
                modelsScope: { type: "string" },
                modelsMetric: { type: "string" },
                compactFocus: { type: "string" },
              },
            },
          },
        },
        annotations: STATEFUL_ANNOTATIONS,
        _meta: {
          ui: {
            visibility: ["app"],
          },
        },
      },
      {
        name: "build_handoff_prompt",
        title: "Build Handoff Summary (App)",
        description:
          "App-only endpoint that distills the current conversation transcript locally into a compact handoff prompt for starting a clean new conversation.",
        inputSchema: {
          type: "object",
          properties: {
            conversation_id: { type: "string" },
            focus: { type: "string" },
          },
        },
        annotations: READ_ONLY_ANNOTATIONS,
        _meta: {
          ui: {
            visibility: ["app"],
          },
        },
      },
      {
        name: "get_context_summary",
        title: "Get Context Summary",
        description:
          "Return a concise text telemetry summary of the active conversation's context usage, cache hit rate, and token speed (tok/s).",
        inputSchema: {
          type: "object",
          properties: {
            conversation_id: {
              type: "string",
              description: "Optional conversation ID; defaults to the latest active conversation.",
            },
          },
        },
        annotations: READ_ONLY_ANNOTATIONS,
        _meta: {
          ui: {
            visibility: ["model"],
          },
        },
      },
    ],
  };
});

server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
  const { name, arguments: rawArgs } = request.params;
  const args = (rawArgs && typeof rawArgs === "object" ? rawArgs : {}) as Record<string, unknown>;
  const pluginDataDir = defaultPluginDataDir();
  const metaConvId = extractConversationIdFromMeta(request.params._meta, extra);

  if (name === "open_context_pulse") {
    const explicitConvId =
      typeof args.conversation_id === "string" && args.conversation_id.trim()
        ? args.conversation_id.trim()
        : undefined;
    const convId = explicitConvId || metaConvId;
    const bindingSource: BindingSource = explicitConvId
      ? "explicit"
      : metaConvId
        ? "host-meta"
        : "initial-active";
    const incomingTitle = sanitizeConversationTitle(args.title);
    if (incomingTitle && convId) {
      const prefs = loadPrefs(pluginDataDir);
      if (!prefs.perConversationTitle[convId]) {
        prefs.perConversationTitle[convId] = incomingTitle;
        savePrefs(pluginDataDir, prefs);
      }
    }
    const titleOverrides = await fetchConversationTitleMap({ targetConvId: convId });
    const snapshot = getMetricsSnapshot({
      conversationId: convId,
      autoFollow: !convId,
      bindingSource,
      pluginDataDir,
      titleOverrides,
    });
    const autoOpen = args.auto_open === true;
    const text = autoOpen
      ? `Context Pulse 侧边栏已绑定会话 ${snapshot.boundConversationId ? snapshot.boundConversationId.slice(0, 8) : "active"}。`
      : formatSummaryMarkdown(snapshot);
    return {
      content: [{ type: "text", text }],
      structuredContent: snapshot as unknown as Record<string, unknown>,
    };
  }

  if (name === "get_context_metrics") {
    const waitForBind = args.wait_for_bind === true;
    const awaitingExact = args.awaiting_exact === true;
    const openedAtMs =
      typeof args.opened_at_ms === "number" && Number.isFinite(args.opened_at_ms)
        ? args.opened_at_ms
        : undefined;

    if ((waitForBind || awaitingExact) && openedAtMs !== undefined) {
      touchPendingBind(pluginDataDir, openedAtMs);
    }

    if (waitForBind) {
      const titleOverrides = await fetchConversationTitleMap();
      const snapshot = getMetricsSnapshot({
        autoFollow: false,
        waitForBind: true,
        openedAtMs: openedAtMs ?? Date.now(),
        pluginDataDir,
        titleOverrides,
      });
      return {
        content: [{ type: "text", text: "ok" }],
        structuredContent: snapshot as unknown as Record<string, unknown>,
      };
    }

    const explicitConvId =
      typeof args.conversation_id === "string" && args.conversation_id.trim()
        ? args.conversation_id.trim()
        : undefined;
    const resolvedInputConvId = explicitConvId || metaConvId;
    const autoFollow =
      typeof args.auto_follow === "boolean" ? args.auto_follow : !resolvedInputConvId;
    const convId = autoFollow ? undefined : resolvedInputConvId;
    const bindingSource: BindingSource = autoFollow
      ? "global"
      : explicitConvId
        ? "explicit"
        : metaConvId
          ? "host-meta"
          : "initial-active";
    const titleOverrides = await fetchConversationTitleMap({ targetConvId: convId });
    const snapshot = getMetricsSnapshot({
      conversationId: convId,
      autoFollow,
      bindingSource,
      pluginDataDir,
      titleOverrides,
    });
    return {
      content: [{ type: "text", text: "ok" }],
      structuredContent: snapshot as unknown as Record<string, unknown>,
    };
  }

  if (name === "set_context_preferences") {
    const prefs = loadPrefs(pluginDataDir);
    const explicitConvId =
      typeof args.conversation_id === "string" && args.conversation_id.trim()
        ? args.conversation_id.trim()
        : undefined;
    const convId = explicitConvId || metaConvId;
    const autoFollow = typeof args.auto_follow === "boolean" ? args.auto_follow : !convId;

    if ("context_limit" in args && convId) {
      if (args.context_limit === null) {
        delete prefs.perConversationLimit[convId];
      } else if (typeof args.context_limit === "number" && args.context_limit >= 4096) {
        prefs.perConversationLimit[convId] = Math.round(args.context_limit);
      }
    }
    if ("global_context_limit" in args) {
      if (args.global_context_limit === null) {
        prefs.globalContextLimit = null;
      } else if (typeof args.global_context_limit === "number" && args.global_context_limit >= 4096) {
        prefs.globalContextLimit = Math.round(args.global_context_limit);
      }
    }
    if (typeof args.warn_threshold_pct === "number") {
      prefs.warnThresholdPct = Math.min(95, Math.max(10, Math.round(args.warn_threshold_pct)));
    }
    if (typeof args.critical_threshold_pct === "number") {
      prefs.criticalThresholdPct = Math.min(99, Math.max(20, Math.round(args.critical_threshold_pct)));
    }
    if (typeof args.poll_interval_ms === "number") {
      prefs.pollIntervalMs = Math.min(10000, Math.max(500, Math.round(args.poll_interval_ms)));
    }
    if ("title" in args && convId) {
      if (args.title === null || (typeof args.title === "string" && !args.title.trim())) {
        delete prefs.perConversationTitle[convId];
      } else {
        const cleanTitle = sanitizeConversationTitle(args.title);
        if (cleanTitle) {
          prefs.perConversationTitle[convId] = cleanTitle;
        }
      }
    }
    if (convId && args.pane_state && typeof args.pane_state === "object") {
      const cleanPane = sanitizePaneState({
        ...(prefs.perConversationPaneState[convId] || {}),
        ...(args.pane_state as Record<string, unknown>),
        updatedAtMs: Date.now(),
      });
      if (cleanPane) {
        prefs.perConversationPaneState[convId] = cleanPane;
      }
    }

    savePrefs(pluginDataDir, prefs);
    const titleOverrides = await fetchConversationTitleMap({ targetConvId: convId });
    const snapshot = getMetricsSnapshot({
      conversationId: convId,
      autoFollow,
      bindingSource: autoFollow ? "global" : explicitConvId ? "explicit" : metaConvId ? "host-meta" : "initial-active",
      pluginDataDir,
      titleOverrides,
    });
    return {
      content: [{ type: "text", text: "Preferences updated" }],
      structuredContent: snapshot as unknown as Record<string, unknown>,
    };
  }

  if (name === "build_handoff_prompt") {
    const explicitConvId =
      typeof args.conversation_id === "string" && args.conversation_id.trim()
        ? args.conversation_id.trim()
        : undefined;
    const convId = explicitConvId || metaConvId;
    const focus = typeof args.focus === "string" ? args.focus.trim() : undefined;
    const titleOverrides = await fetchConversationTitleMap({ targetConvId: convId });
    const handoff = buildHandoffPrompt({
      conversationId: convId,
      focus,
      pluginDataDir,
      titleOverrides,
    });
    if (!handoff) {
      return {
        isError: true,
        content: [{ type: "text", text: "未找到可提取摘要的会话 transcript。" }],
      };
    }
    return {
      content: [{ type: "text", text: "ok" }],
      structuredContent: handoff as unknown as Record<string, unknown>,
    };
  }

  if (name === "get_context_summary") {
    const explicitConvId =
      typeof args.conversation_id === "string" && args.conversation_id.trim()
        ? args.conversation_id.trim()
        : undefined;
    const convId = explicitConvId || metaConvId;
    const titleOverrides = await fetchConversationTitleMap({ targetConvId: convId });
    const snapshot = getMetricsSnapshot({
      conversationId: convId,
      autoFollow: !convId,
      bindingSource: explicitConvId ? "explicit" : metaConvId ? "host-meta" : "global",
      pluginDataDir,
      titleOverrides,
    });
    return {
      content: [{ type: "text", text: formatSummaryMarkdown(snapshot) }],
    };
  }

  throw new Error(`Unknown tool: ${name}`);
});

async function run(): Promise<void> {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

run().catch((err) => {
  console.error("[context-pulse] fatal:", err);
  process.exit(1);
});
