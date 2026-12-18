import { App } from "@modelcontextprotocol/ext-apps";
import type { HandoffSummaryResult, MetricsSnapshot } from "../metrics.js";

export const APP_VERSION =
  typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "2.2.0";

export const app = new App({ name: "Context Pulse", version: APP_VERSION }, {});

export const state = {
  snapshot: null as MetricsSnapshot | null,
  surfaceMode: "bound" as "bound" | "global",
  surfaceResolved: false,
  boundConvId: undefined as string | undefined,
  bindingSource: "pending" as
    | "pending"
    | "waiting"
    | "provisional-hook"
    | "exact"
    | "host-meta"
    | "manual"
    | "global",
  paneOpenedAtMs: Date.now(),
  provisionalSinceMs: 0,
  autoFollow: false,
  receivedToolResult: false,
  pollSeq: 0,
  appliedPaneStateForConvId: null as string | null,
  savePaneStateTimer: null as number | null,
  pollTimer: null as number | null,
  genTickTimer: null as number | null,
  activeTab: "ctx-chart",
  detailsExpanded: false,
  advancedExpanded: false,
  toastTimer: null as number | null,
  boostUntilMs: 0,
  ctxHoverIdx: null as number | null,
  resizeTimer: null as number | null,
  modelsScope: "conversation" as "conversation" | "global",
  modelsMetric: "calls" as "calls" | "output",
  lastHandoff: null as HandoffSummaryResult | null,
};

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

export function $<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

export function uiModelColor(model: string): string {
  let h = 0;
  for (let i = 0; i < model.length; i++) {
    h = (h * 31 + model.charCodeAt(i)) >>> 0;
  }
  return MODEL_PALETTE[h % MODEL_PALETTE.length];
}

export function fmtTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 100_000 ? 0 : 1)}K`;
  return String(n);
}

export function fmtDelta(n: number): string {
  if (n > 0) return `+${fmtTokens(n)}`;
  if (n < 0) return `-${fmtTokens(Math.abs(n))}`;
  return "0";
}

export function fmtDuration(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return "--";
  if (ms >= 1000) return `${(ms / 1000).toFixed(ms >= 10_000 ? 1 : 2)}s`;
  return `${Math.round(ms)}ms`;
}

export function fmtTime(ms: number): string {
  if (!ms) return "--";
  const d = new Date(ms);
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function showToast(msg: string): void {
  const el = $<HTMLDivElement>("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  if (state.toastTimer) window.clearTimeout(state.toastTimer);
  state.toastTimer = window.setTimeout(() => el.classList.add("hidden"), 3200);
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    document.body.removeChild(ta);
    return ok;
  }
}
