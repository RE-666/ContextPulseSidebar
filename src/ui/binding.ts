import { applyDocumentTheme, applyHostStyleVariables } from "@modelcontextprotocol/ext-apps";
import type { ConversationPaneState, MetricsSnapshot } from "../metrics.js";
import { $, app, state } from "./state.js";

export interface BindingLifecycleHooks {
  onRender: (snap: MetricsSnapshot) => void;
  onPaneApplied: () => void;
  onSurfaceChanged: () => void;
  onConversationChanged: () => void;
}

export function extractHostConversationId(ctx: unknown): string | undefined {
  if (!ctx || typeof ctx !== "object") return undefined;
  const directKeys = ["conversationId", "conversation_id", "com.google.antigravity/conversationId"];
  const nestedContainers = [
    "conversation",
    "context",
    "com.google.antigravity/context",
    "com.google.antigravity/ui",
    "com.google.antigravity/conversation",
    "antigravity",
  ];
  const visit = (obj: unknown, depth: number): string | undefined => {
    if (!obj || typeof obj !== "object" || depth > 2) return undefined;
    const rec = obj as Record<string, unknown>;
    for (const k of directKeys) {
      const v = rec[k];
      if (typeof v === "string" && v.trim()) return v.trim();
    }
    for (const c of nestedContainers) {
      if (rec[c] && typeof rec[c] === "object") {
        const found = visit(rec[c], depth + 1);
        if (found) return found;
      }
    }
    return undefined;
  };
  return visit(ctx, 0);
}

export function applyThemeFromContext(): void {
  const ctx = app.getHostContext();
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
}

export function applySurfaceChrome(): void {
  const isGlobal = state.surfaceMode === "global";
  $<HTMLSpanElement>("brand-title").classList.toggle("hidden", !isGlobal);
  $<HTMLSpanElement>("binding-badge").classList.toggle("hidden", isGlobal);
  $<HTMLButtonElement>("btn-autofollow").classList.toggle("hidden", !isGlobal);
  $<HTMLDivElement>("global-conv-bar").classList.toggle("hidden", !isGlobal);
  $<HTMLSelectElement>("conv-select").classList.toggle("hidden", !isGlobal);
  $<HTMLButtonElement>("tab-btn-sessions").classList.toggle("hidden", !isGlobal);
  $<HTMLSpanElement>("footer-hint").classList.toggle("hidden", isGlobal);

  if (!isGlobal) {
    state.autoFollow = false;
    state.modelsScope = "conversation";
    if (state.activeTab === "sessions") {
      state.activeTab = "ctx-chart";
    }
  }
}

export function syncSurfaceFromCapabilities(hooks: BindingLifecycleHooks): void {
  const caps = app.getHostCapabilities();
  if (!caps) return;
  const firstResolve = !state.surfaceResolved;
  state.surfaceResolved = true;
  const isConversationPane = Boolean(caps.message || caps.updateModelContext);
  state.surfaceMode = isConversationPane ? "bound" : "global";
  applySurfaceChrome();
  if (firstResolve && state.surfaceMode === "global") {
    state.detailsExpanded = true;
    state.activeTab = "sessions";
    hooks.onSurfaceChanged();
  }
}

export function applyPaneState(
  convId: string,
  paneState: ConversationPaneState | null | undefined,
  hooks: BindingLifecycleHooks,
): void {
  if (state.appliedPaneStateForConvId === convId) return;
  state.appliedPaneStateForConvId = convId;

  const focusInput = document.getElementById("compact-focus") as HTMLInputElement | null;
  if (focusInput && document.activeElement !== focusInput) {
    focusInput.value = paneState?.compactFocus ?? "";
  }

  state.advancedExpanded = Boolean(paneState?.advancedExpanded);
  state.modelsMetric = paneState?.modelsMetric === "output" ? "output" : "calls";

  if (state.surfaceMode === "global") {
    state.detailsExpanded = true;
    hooks.onPaneApplied();
    return;
  }

  const validTabs = new Set(["ctx-chart", "steps", "models"]);
  state.activeTab =
    paneState?.activeTab && validTabs.has(paneState.activeTab) ? paneState.activeTab : "ctx-chart";
  state.detailsExpanded = Boolean(paneState?.detailsExpanded);
  state.modelsScope = "conversation";
  hooks.onPaneApplied();
}

export function schedulePersistPaneState(): void {
  if (state.surfaceMode !== "bound") return;
  if (state.savePaneStateTimer) window.clearTimeout(state.savePaneStateTimer);
  state.savePaneStateTimer = window.setTimeout(async () => {
    const targetConvId = state.boundConvId || state.snapshot?.activeConversation?.id;
    if (!targetConvId) return;
    const focusInput = document.getElementById("compact-focus") as HTMLInputElement | null;
    try {
      await app.callServerTool({
        name: "set_context_preferences",
        arguments: {
          conversation_id: targetConvId,
          auto_follow: false,
          pane_state: {
            activeTab: state.activeTab,
            detailsExpanded: state.detailsExpanded,
            advancedExpanded: state.advancedExpanded,
            modelsScope: "conversation",
            modelsMetric: state.modelsMetric,
            compactFocus: focusInput ? focusInput.value.trim() : "",
          },
        },
      });
    } catch {
      // Ignore transient persist failures
    }
  }, 250);
}

export function renderWaitingBind(): void {
  $<HTMLDivElement>("loading-view").classList.add("hidden");
  $<HTMLDivElement>("main-view").classList.add("hidden");
  $<HTMLDivElement>("waiting-bind-view").classList.remove("hidden");
  document.title = "待绑定 — Context Pulse";
}

export async function refreshMetrics(hooks: BindingLifecycleHooks): Promise<void> {
  const seq = ++state.pollSeq;
  try {
    if (state.surfaceMode === "bound" && state.bindingSource === "waiting") {
      const res = await app.callServerTool({
        name: "get_context_metrics",
        arguments: {
          wait_for_bind: true,
          opened_at_ms: state.paneOpenedAtMs,
        },
      });
      if (seq !== state.pollSeq) return;
      if (res.structuredContent) {
        const snap = res.structuredContent as unknown as MetricsSnapshot;
        if (snap.bindingSource === "provisional-hook" && snap.activeConversation?.id) {
          state.boundConvId = snap.activeConversation.id;
          state.bindingSource = "provisional-hook";
          state.provisionalSinceMs = Date.now();
          state.autoFollow = false;
          state.appliedPaneStateForConvId = null;
          state.boostUntilMs = Date.now() + 10_000;
          applyPaneState(snap.activeConversation.id, snap.paneState, hooks);
          hooks.onRender(snap);
        } else {
          renderWaitingBind();
        }
      }
      return;
    }

    const awaitingExact =
      state.surfaceMode === "bound" &&
      state.bindingSource === "provisional-hook" &&
      state.provisionalSinceMs > 0 &&
      Date.now() - state.provisionalSinceMs < 15_000;

    const res = await app.callServerTool({
      name: "get_context_metrics",
      arguments: {
        conversation_id: state.autoFollow ? undefined : state.boundConvId,
        auto_follow: state.autoFollow,
        ...(awaitingExact
          ? { awaiting_exact: true, opened_at_ms: state.paneOpenedAtMs }
          : {}),
      },
    });
    if (seq !== state.pollSeq) return;
    if (res.structuredContent) {
      const snap = res.structuredContent as unknown as MetricsSnapshot;
      if (
        snap.activeConversation?.id &&
        state.appliedPaneStateForConvId !== snap.activeConversation.id
      ) {
        applyPaneState(snap.activeConversation.id, snap.paneState, hooks);
      }
      hooks.onRender(snap);
    }
  } catch {
    // Keep last good render if a poll overlaps teardown
  }
}

export function scheduleNextPoll(hooks: BindingLifecycleHooks): void {
  if (state.pollTimer) window.clearTimeout(state.pollTimer);
  const now = Date.now();
  const interval =
    state.surfaceMode === "bound" && state.bindingSource === "waiting"
      ? 800
      : now < state.boostUntilMs
        ? 650
        : state.snapshot?.prefs.pollIntervalMs ?? 1500;
  state.pollTimer = window.setTimeout(async () => {
    await refreshMetrics(hooks);
    scheduleNextPoll(hooks);
  }, interval);
}

export function registerHostHandlers(hooks: BindingLifecycleHooks): void {
  app.ontoolinput = ({ arguments: args }) => {
    const argConvId =
      args &&
      typeof args === "object" &&
      typeof (args as Record<string, unknown>).conversation_id === "string"
        ? ((args as Record<string, unknown>).conversation_id as string).trim()
        : "";
    if (argConvId) {
      if (state.boundConvId !== argConvId) {
        state.appliedPaneStateForConvId = null;
        hooks.onConversationChanged();
      }
      state.boundConvId = argConvId;
      state.bindingSource = "exact";
      state.autoFollow = false;
      state.provisionalSinceMs = 0;
      state.pollSeq++;
    }
  };

  app.ontoolresult = (result) => {
    state.receivedToolResult = true;
    syncSurfaceFromCapabilities(hooks);
    if (result?.structuredContent) {
      const snap = result.structuredContent as unknown as MetricsSnapshot;
      const snapBoundId = snap.boundConversationId || snap.activeConversation?.id;

      if (snap.bindingSource === "explicit" || snap.bindingSource === "host-meta") {
        if (snapBoundId && snapBoundId !== state.boundConvId) {
          state.appliedPaneStateForConvId = null;
          hooks.onConversationChanged();
        }
        if (snapBoundId) state.boundConvId = snapBoundId;
        state.bindingSource = snap.bindingSource === "host-meta" ? "host-meta" : "exact";
        state.autoFollow = false;
        state.provisionalSinceMs = 0;
        state.pollSeq++;
        if (snap.activeConversation?.id) {
          applyPaneState(snap.activeConversation.id, snap.paneState, hooks);
        }
        hooks.onRender(snap);
      } else if (state.surfaceMode === "bound") {
        if (!state.boundConvId) {
          state.bindingSource = "waiting";
          state.autoFollow = false;
          renderWaitingBind();
          void refreshMetrics(hooks);
        }
      } else if (state.surfaceMode === "global") {
        if (!state.boundConvId) {
          state.autoFollow = true;
          state.bindingSource = "global";
        }
        if (snap.activeConversation?.id) {
          applyPaneState(snap.activeConversation.id, snap.paneState, hooks);
        }
        hooks.onRender(snap);
      }
    }
  };

  app.onhostcontextchanged = (ctx) => {
    if (ctx.theme) applyDocumentTheme(ctx.theme);
    if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
    const hostConvId = extractHostConversationId(ctx);
    if (hostConvId && state.bindingSource !== "manual" && hostConvId !== state.boundConvId) {
      state.boundConvId = hostConvId;
      state.bindingSource = "host-meta";
      state.autoFollow = false;
      state.provisionalSinceMs = 0;
      state.appliedPaneStateForConvId = null;
      hooks.onConversationChanged();
      void refreshMetrics(hooks);
    }
  };
}
