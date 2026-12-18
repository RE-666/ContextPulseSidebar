import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";
import type {
  ConversationPaneState,
  HandoffSummaryResult,
  InvocationRecord,
  MetricsSnapshot,
  ModelUsageItem,
} from "../metrics.js";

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

function uiModelColor(model: string): string {
  let h = 0;
  for (let i = 0; i < model.length; i++) {
    h = (h * 31 + model.charCodeAt(i)) >>> 0;
  }
  return MODEL_PALETTE[h % MODEL_PALETTE.length];
}

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const state = {
  snapshot: null as MetricsSnapshot | null,
  surfaceMode: "bound" as "bound" | "global",
  surfaceResolved: false,
  editingTitle: false,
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
  paused: false,
  pollTimer: null as number | null,
  genTickTimer: null as number | null,
  activeTab: "ctx-chart",
  toastTimer: null as number | null,
  boostUntilMs: 0,
  ctxHoverIdx: null as number | null,
  spdHoverIdx: null as number | null,
  spdLogScale: false,
  resizeTimer: null as number | null,
  modelsScope: "conversation" as "conversation" | "global",
  modelsMetric: "calls" as "calls" | "output" | "cost",
  lastHandoff: null as HandoffSummaryResult | null,
};

const app = new App({ name: "Context Pulse", version: "1.0.0" }, {});

function extractHostConversationId(ctx: unknown): string | undefined {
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

function syncActiveTabDom(target: string): void {
  state.activeTab = target;
  document.querySelectorAll<HTMLButtonElement>(".cp-tab").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === target);
  });
  document.querySelectorAll(".cp-tab-panel").forEach((p) => {
    p.classList.toggle("active", p.id === `tab-${target}`);
  });
}

function applySurfaceChrome(): void {
  const isGlobal = state.surfaceMode === "global";
  $<HTMLButtonElement>("btn-autofollow").classList.toggle("hidden", !isGlobal);
  $<HTMLSelectElement>("conv-select").classList.toggle("hidden", !isGlobal);
  $<HTMLDivElement>("conv-title-wrap").classList.toggle("hidden", isGlobal);
  $<HTMLButtonElement>("tab-btn-sessions").classList.toggle("hidden", !isGlobal);

  if (isGlobal && state.editingTitle) {
    state.editingTitle = false;
    $<HTMLInputElement>("conv-title-input").classList.add("hidden");
    $<HTMLDivElement>("conv-readonly").classList.remove("hidden");
    $<HTMLButtonElement>("btn-edit-title").classList.remove("hidden");
  }

  if (!isGlobal) {
    state.autoFollow = false;
    state.modelsScope = "conversation";
    if (state.activeTab === "sessions") {
      syncActiveTabDom("ctx-chart");
    }
  }
}

function syncSurfaceFromCapabilities(): void {
  const caps = app.getHostCapabilities();
  if (!caps) return;
  const firstResolve = !state.surfaceResolved;
  state.surfaceResolved = true;
  const isConversationPane = Boolean(caps.message || caps.updateModelContext);
  state.surfaceMode = isConversationPane ? "bound" : "global";
  applySurfaceChrome();
  if (firstResolve && state.surfaceMode === "global") {
    syncActiveTabDom("sessions");
  }
}

function applyPaneState(convId: string, paneState: ConversationPaneState | null | undefined): void {
  if (state.appliedPaneStateForConvId === convId) return;
  state.appliedPaneStateForConvId = convId;

  if (state.surfaceMode === "global") {
    state.spdLogScale = Boolean(paneState?.spdLogScale);
    state.modelsMetric =
      paneState?.modelsMetric === "output" || paneState?.modelsMetric === "cost"
        ? paneState.modelsMetric
        : "calls";

    const focusInput = document.getElementById("compact-focus") as HTMLInputElement | null;
    if (focusInput && document.activeElement !== focusInput) {
      focusInput.value = paneState?.compactFocus ?? "";
    }
    return;
  }

  const validTabs = new Set(["ctx-chart", "spd-chart", "models", "steps"]);
  const nextTab = paneState?.activeTab && validTabs.has(paneState.activeTab) ? paneState.activeTab : "ctx-chart";
  syncActiveTabDom(nextTab);

  state.spdLogScale = Boolean(paneState?.spdLogScale);
  state.modelsScope = "conversation";
  state.modelsMetric =
    paneState?.modelsMetric === "output" || paneState?.modelsMetric === "cost"
      ? paneState.modelsMetric
      : "calls";

  const focusInput = document.getElementById("compact-focus") as HTMLInputElement | null;
  if (focusInput && document.activeElement !== focusInput) {
    focusInput.value = paneState?.compactFocus ?? "";
  }
}

function schedulePersistPaneState(): void {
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
            spdLogScale: state.spdLogScale,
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

function fmtTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 100_000 ? 0 : 1)}K`;
  return String(n);
}

function fmtTime(ms: number): string {
  if (!ms) return "--";
  const d = new Date(ms);
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function showToast(msg: string): void {
  const el = $<HTMLDivElement>("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  if (state.toastTimer) window.clearTimeout(state.toastTimer);
  state.toastTimer = window.setTimeout(() => el.classList.add("hidden"), 3200);
}

function applyThemeFromContext(): void {
  const ctx = app.getHostContext();
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
}

function updateCapabilityBadges(): void {
  const caps = app.getHostCapabilities();
  const noteEl = $<HTMLSpanElement>("cap-capability-note");
  const attachBtn = $<HTMLButtonElement>("btn-attach-diag");

  if (caps?.message) {
    noteEl.textContent = "支持一键新对话接力";
  } else {
    noteEl.textContent = "全局视图 (复制模式)";
  }

  if (caps?.updateModelContext) {
    attachBtn.classList.remove("hidden");
  } else {
    attachBtn.classList.add("hidden");
  }
}

function renderStatusBadge(snap: MetricsSnapshot): void {
  const badge = $<HTMLSpanElement>("status-badge");
  const textEl = $<HTMLSpanElement>("status-text");
  const conv = snap.activeConversation;
  badge.classList.remove("cp-badge-generating", "cp-badge-tools", "cp-badge-idle");

  if (!conv) {
    badge.classList.add("cp-badge-idle");
    textEl.textContent = "NO DATA";
    return;
  }

  if (conv.status === "generating") {
    badge.classList.add("cp-badge-generating");
    const elapsedSec = (conv.generatingElapsedMs / 1000).toFixed(1);
    textEl.textContent = `生成中 ${elapsedSec}s`;
  } else if (conv.status === "tools") {
    badge.classList.add("cp-badge-tools");
    textEl.textContent = "工具执行中";
  } else {
    badge.classList.add("cp-badge-idle");
    textEl.textContent = state.paused ? "已暂停" : "实时监控";
  }
}

function positionTooltip(
  tt: HTMLDivElement,
  wrap: HTMLDivElement,
  anchorX: number,
  w: number,
): void {
  const ttWidth = tt.offsetWidth || 180;
  const wrapW = wrap.clientWidth || w;
  const pxX = (anchorX / w) * wrapW;
  const preferLeft = pxX > wrapW * 0.56;
  const left = preferLeft
    ? Math.max(6, pxX - ttWidth - 12)
    : Math.min(Math.max(6, wrapW - ttWidth - 6), pxX + 12);
  tt.style.left = `${Math.round(left)}px`;
}

function renderContextChart(series: InvocationRecord[]): void {
  const wrap = $<HTMLDivElement>("svg-ctx-wrap");
  if (series.length === 0) {
    wrap.innerHTML = `<div class="cp-chart-empty">暂无调用历史数据</div>`;
    return;
  }

  const w = Math.max(320, Math.round(wrap.clientWidth || 520));
  const h = 172;
  const padL = 44;
  const padR = 14;
  const padT = 16;
  const padB = 24;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const maxCtx = Math.max(
    10_000,
    ...series.map((d) => d.totalContextAfter),
  );
  const niceMax = Math.ceil(maxCtx / 10_000) * 10_000;

  const xAt = (idx: number) =>
    series.length === 1 ? padL + plotW / 2 : padL + (idx / (series.length - 1)) * plotW;
  const yAt = (val: number) => padT + plotH - (val / niceMax) * plotH;

  const totalPts = series.map((d, i) => `${xAt(i).toFixed(1)},${yAt(d.totalContextAfter).toFixed(1)}`);
  const cachePts = series.map((d, i) => `${xAt(i).toFixed(1)},${yAt(d.cacheReadTokens).toFixed(1)}`);

  const areaTotal = `M ${xAt(0).toFixed(1)},${(padT + plotH).toFixed(1)} L ${totalPts.join(" L ")} L ${xAt(series.length - 1).toFixed(1)},${(padT + plotH).toFixed(1)} Z`;
  const areaCache = `M ${xAt(0).toFixed(1)},${(padT + plotH).toFixed(1)} L ${cachePts.join(" L ")} L ${xAt(series.length - 1).toFixed(1)},${(padT + plotH).toFixed(1)} Z`;

  const gridTicks = [0, 0.5, 1].map((r) => {
    const val = Math.round(niceMax * r);
    const y = yAt(val).toFixed(1);
    return `
      <line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="var(--bd-2)" stroke-dasharray="3 3"/>
      <text x="${padL - 6}" y="${Number(y) + 3}" text-anchor="end" fill="var(--fg-3)" font-size="10">${fmtTokens(val)}</text>
    `;
  }).join("");

  const compactMarkers = series
    .map((d, i) => {
      if (!d.isCompactionDrop) return "";
      const x = xAt(i).toFixed(1);
      const y = yAt(d.totalContextAfter).toFixed(1);
      return `
        <line x1="${x}" y1="${padT}" x2="${x}" y2="${padT + plotH}" stroke="var(--ok)" stroke-width="1.5" stroke-dasharray="2 2"/>
        <circle cx="${x}" cy="${y}" r="4" fill="var(--ok)"/>
      `;
    })
    .join("");

  const dots = series
    .map((d, i) => {
      const x = xAt(i).toFixed(1);
      const y = yAt(d.totalContextAfter).toFixed(1);
      return `<circle cx="${x}" cy="${y}" r="2.2" fill="#f59e0b" opacity="0.7"/>`;
    })
    .join("");

  wrap.innerHTML = `
    <svg id="svg-ctx" viewBox="0 0 ${w} ${h}" width="100%" height="${h}" style="display:block;overflow:visible">
      ${gridTicks}
      <path d="${areaTotal}" fill="rgba(245, 158, 11, 0.16)"/>
      <path d="${areaCache}" fill="rgba(59, 130, 246, 0.22)"/>
      <polyline points="${totalPts.join(" ")}" fill="none" stroke="#f59e0b" stroke-width="2"/>
      <polyline points="${cachePts.join(" ")}" fill="none" stroke="#3b82f6" stroke-width="1.5"/>
      ${compactMarkers}
      ${dots}
      <g id="ctx-hover-layer" style="display:none;pointer-events:none">
        <line id="ctx-crosshair" x1="0" y1="${padT}" x2="0" y2="${padT + plotH}" stroke="var(--fg-2)" stroke-width="1" stroke-dasharray="3 3" opacity="0.75"/>
        <circle id="ctx-dot-halo" cx="0" cy="0" r="8" fill="rgba(245, 158, 11, 0.28)"/>
        <circle id="ctx-dot-total" cx="0" cy="0" r="4.5" fill="#f59e0b" stroke="var(--bg-1)" stroke-width="2"/>
        <circle id="ctx-dot-cache" cx="0" cy="0" r="3.5" fill="#3b82f6" stroke="var(--bg-1)" stroke-width="1.5"/>
      </g>
      <text x="${padL}" y="${h - 6}" fill="var(--fg-3)" font-size="10">#${series[0].stepIndex} (悬停移动查看节点)</text>
      <text x="${w - padR}" y="${h - 6}" text-anchor="end" fill="var(--fg-3)" font-size="10">#${series[series.length - 1].stepIndex} (最新)</text>
      <rect id="ctx-hit-area" class="cp-hit-area" x="${padL}" y="${padT}" width="${Math.max(1, plotW)}" height="${plotH}" fill="transparent" style="cursor:crosshair"/>
    </svg>
    <div id="ctx-tooltip" class="cp-chart-tooltip hidden"></div>
  `;

  const svg = document.getElementById("svg-ctx") as SVGSVGElement | null;
  const hit = document.getElementById("ctx-hit-area") as SVGRectElement | null;
  const layer = document.getElementById("ctx-hover-layer") as SVGGElement | null;
  const crosshair = document.getElementById("ctx-crosshair") as SVGLineElement | null;
  const dotHalo = document.getElementById("ctx-dot-halo") as SVGCircleElement | null;
  const dotTotal = document.getElementById("ctx-dot-total") as SVGCircleElement | null;
  const dotCache = document.getElementById("ctx-dot-cache") as SVGCircleElement | null;
  const tooltip = document.getElementById("ctx-tooltip") as HTMLDivElement | null;
  if (!svg || !hit || !layer || !crosshair || !dotHalo || !dotTotal || !dotCache || !tooltip) return;

  const updateCtxHover = (idx: number) => {
    const d = series[idx];
    if (!d) return;
    const x = xAt(idx);
    const yTotal = yAt(d.totalContextAfter);
    const yCache = yAt(d.cacheReadTokens);

    layer.style.display = "";
    crosshair.setAttribute("x1", x.toFixed(1));
    crosshair.setAttribute("x2", x.toFixed(1));
    dotHalo.setAttribute("cx", x.toFixed(1));
    dotHalo.setAttribute("cy", yTotal.toFixed(1));
    dotTotal.setAttribute("cx", x.toFixed(1));
    dotTotal.setAttribute("cy", yTotal.toFixed(1));
    dotCache.setAttribute("cx", x.toFixed(1));
    dotCache.setAttribute("cy", yCache.toFixed(1));

    const compactTag = d.isCompactionDrop
      ? `<span style="color:var(--ok)">⚡ -${fmtTokens(d.compactionSavedTokens)}</span>`
      : `<span>${fmtTime(d.timestampMs)}</span>`;

    tooltip.innerHTML = `
      <div class="cp-tt-head">
        <span>Step #${d.stepIndex}</span>
        ${compactTag}
      </div>
      <div class="cp-tt-row"><span>模型</span><b>${escapeHtml(d.modelLabel)}</b></div>
      <div class="cp-tt-row"><span>总上下文</span><b>${d.totalContextAfter.toLocaleString()}</b></div>
      <div class="cp-tt-row"><span>缓存前缀</span><b>${d.cacheReadTokens.toLocaleString()} (${d.cacheHitRatePct.toFixed(0)}%)</b></div>
      <div class="cp-tt-row"><span>新增输入</span><b>${d.inputTokens.toLocaleString()}</b></div>
      <div class="cp-tt-row"><span>本轮输出</span><b>${d.outputTokens.toLocaleString()}</b></div>
      <div class="cp-tt-row"><span>工具调用</span><b>${d.toolCallCount} 次</b></div>
    `;
    tooltip.classList.remove("hidden");
    positionTooltip(tooltip, wrap, x, w);
  };

  const clearCtxHover = () => {
    state.ctxHoverIdx = null;
    layer.style.display = "none";
    tooltip.classList.add("hidden");
  };

  const handleMove = (clientX: number) => {
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0) return;
    const svgX = ((clientX - rect.left) / rect.width) * w;
    const ratio = series.length === 1 ? 0 : Math.min(1, Math.max(0, (svgX - padL) / Math.max(1, plotW)));
    const idx = Math.min(series.length - 1, Math.max(0, Math.round(ratio * (series.length - 1))));
    state.ctxHoverIdx = idx;
    updateCtxHover(idx);
  };

  hit.addEventListener("pointermove", (e) => handleMove(e.clientX));
  hit.addEventListener("mousemove", (e) => handleMove(e.clientX));
  hit.addEventListener("pointerleave", clearCtxHover);
  hit.addEventListener("mouseleave", clearCtxHover);

  if (state.ctxHoverIdx !== null) {
    const clamped = Math.min(series.length - 1, Math.max(0, state.ctxHoverIdx));
    state.ctxHoverIdx = clamped;
    updateCtxHover(clamped);
  }
}

function renderSpeedChart(series: InvocationRecord[]): void {
  const wrap = $<HTMLDivElement>("svg-spd-wrap");
  const samples = series.filter((d) => d.tps !== null && d.tps > 0);
  if (samples.length === 0) {
    wrap.innerHTML = `<div class="cp-chart-empty">等待生成速率采样（Hooks 或工具调用步骤完成即自动记录）</div>`;
    return;
  }

  const w = Math.max(320, Math.round(wrap.clientWidth || 520));
  const h = 172;
  const padL = 44;
  const padR = 14;
  const padT = 16;
  const padB = 24;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const maxTps = Math.max(20, ...samples.map((d) => d.tps || 0));
  const niceMax = Math.ceil(maxTps / 10) * 10;
  const barSlot = plotW / samples.length;
  const barW = Math.max(4, Math.min(22, barSlot * 0.65));

  const yOf = (val: number): number => {
    if (state.spdLogScale) {
      const ratio = Math.log10(1 + Math.max(0, val)) / Math.log10(1 + niceMax);
      return padT + plotH - ratio * plotH;
    }
    return padT + plotH - (Math.max(0, val) / niceMax) * plotH;
  };

  const avgTps = samples.reduce((a, b) => a + (b.tps || 0), 0) / samples.length;
  const avgY = yOf(avgTps).toFixed(1);

  // 3-point moving average curve (inspired by antigravity-usage-monitor trend fit)
  const maVals: number[] = [];
  const maPts = samples.map((_, i) => {
    const start = Math.max(0, i - 1);
    const end = Math.min(samples.length - 1, i + 1);
    let sum = 0;
    let cnt = 0;
    for (let j = start; j <= end; j++) {
      sum += samples[j].tps || 0;
      cnt++;
    }
    const maVal = sum / Math.max(1, cnt);
    maVals.push(maVal);
    const cx = padL + i * barSlot + barSlot / 2;
    const cy = yOf(maVal);
    return `${cx.toFixed(1)},${cy.toFixed(1)}`;
  });

  const tickValues = state.spdLogScale
    ? [0, Math.round(Math.sqrt(niceMax)), niceMax]
    : [0, Math.round(niceMax * 0.5), niceMax];
  const gridTicks = tickValues.map((val) => {
    const y = yOf(val).toFixed(1);
    return `
      <line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="var(--bd-2)" stroke-dasharray="3 3"/>
      <text x="${padL - 6}" y="${Number(y) + 3}" text-anchor="end" fill="var(--fg-3)" font-size="10">${val}</text>
    `;
  }).join("");

  const bars = samples
    .map((d, i) => {
      const tps = d.tps || 0;
      const topY = yOf(tps);
      const barH = Math.max(2, padT + plotH - topY);
      const x = (padL + i * barSlot + (barSlot - barW) / 2).toFixed(1);
      const y = (padT + plotH - barH).toFixed(1);
      const color = d.precision === "hook" ? "#10b981" : "#60a5fa";
      return `<rect class="cp-chart-bar" data-idx="${i}" x="${x}" y="${y}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="2" fill="${color}"/>`;
    })
    .join("");

  const topDots = samples
    .map((d, i) => {
      const cx = (padL + i * barSlot + barSlot / 2).toFixed(1);
      const topY = Math.min(padT + plotH - 2, yOf(d.tps || 0)).toFixed(1);
      const color = d.precision === "hook" ? "#10b981" : "#3b82f6";
      return `<circle cx="${cx}" cy="${topY}" r="2.2" fill="${color}" opacity="0.85"/>`;
    })
    .join("");

  wrap.innerHTML = `
    <div class="cp-chart-toolbar">
      <span>移动鼠标查看各步速率与均值点</span>
      <button id="btn-spd-scale" type="button" class="cp-cap-btn ${state.spdLogScale ? "active" : ""}" title="切换线性/对数坐标，避免极大值压扁普通柱子">
        ${state.spdLogScale ? "对数刻度 (Log)" : "线性刻度 (Linear)"}
      </button>
    </div>
    <svg id="svg-spd" viewBox="0 0 ${w} ${h}" width="100%" height="${h}" style="display:block;overflow:visible">
      ${gridTicks}
      <g id="spd-bars">${bars}</g>
      ${samples.length >= 2 ? `<polyline points="${maPts.join(" ")}" fill="none" stroke="var(--accent)" stroke-width="1.75" opacity="0.85"/>` : ""}
      ${topDots}
      <line x1="${padL}" y1="${avgY}" x2="${w - padR}" y2="${avgY}" stroke="var(--warn)" stroke-width="1.5" stroke-dasharray="4 3"/>
      <text x="${w - padR - 2}" y="${Math.max(padT + 10, Number(avgY) - 4)}" text-anchor="end" fill="var(--warn)" font-size="10">均值 ${avgTps.toFixed(1)} tok/s</text>
      <g id="spd-hover-layer" style="display:none;pointer-events:none">
        <line id="spd-crosshair" x1="0" y1="${padT}" x2="0" y2="${padT + plotH}" stroke="var(--fg-2)" stroke-width="1" stroke-dasharray="3 3" opacity="0.75"/>
        <circle id="spd-dot-halo" cx="0" cy="0" r="8" fill="rgba(59, 130, 246, 0.28)"/>
        <circle id="spd-dot-bar" cx="0" cy="0" r="4.5" fill="#3b82f6" stroke="var(--bg-1)" stroke-width="2"/>
        <circle id="spd-dot-ma" cx="0" cy="0" r="3.5" fill="var(--accent)" stroke="var(--bg-1)" stroke-width="1.5"/>
      </g>
      <text x="${padL}" y="${h - 6}" fill="var(--fg-3)" font-size="10">#${samples[0].stepIndex} (绿=Hook实测, 蓝=估算)</text>
      <text x="${w - padR}" y="${h - 6}" text-anchor="end" fill="var(--fg-3)" font-size="10">#${samples[samples.length - 1].stepIndex}</text>
      <rect id="spd-hit-area" class="cp-hit-area" x="${padL}" y="${padT}" width="${Math.max(1, plotW)}" height="${plotH}" fill="transparent" style="cursor:crosshair"/>
    </svg>
    <div id="spd-tooltip" class="cp-chart-tooltip hidden"></div>
  `;

  const scaleBtn = document.getElementById("btn-spd-scale") as HTMLButtonElement | null;
  if (scaleBtn) {
    scaleBtn.onclick = () => {
      state.spdLogScale = !state.spdLogScale;
      renderSpeedChart(series);
      schedulePersistPaneState();
    };
  }

  const svg = document.getElementById("svg-spd") as SVGSVGElement | null;
  const hit = document.getElementById("spd-hit-area") as SVGRectElement | null;
  const layer = document.getElementById("spd-hover-layer") as SVGGElement | null;
  const crosshair = document.getElementById("spd-crosshair") as SVGLineElement | null;
  const dotHalo = document.getElementById("spd-dot-halo") as SVGCircleElement | null;
  const dotBar = document.getElementById("spd-dot-bar") as SVGCircleElement | null;
  const dotMa = document.getElementById("spd-dot-ma") as SVGCircleElement | null;
  const tooltip = document.getElementById("spd-tooltip") as HTMLDivElement | null;
  const barEls = Array.from(wrap.querySelectorAll<SVGRectElement>("#spd-bars .cp-chart-bar"));
  if (!svg || !hit || !layer || !crosshair || !dotHalo || !dotBar || !dotMa || !tooltip) return;

  const updateSpdHover = (idx: number) => {
    const d = samples[idx];
    if (!d) return;
    const tps = d.tps || 0;
    const cx = padL + idx * barSlot + barSlot / 2;
    const barTopY = Math.min(padT + plotH - 2, yOf(tps));
    const maY = yOf(maVals[idx] ?? tps);
    const isHook = d.precision === "hook";
    const dotColor = isHook ? "#10b981" : "#3b82f6";

    barEls.forEach((el, i) => {
      el.classList.toggle("cp-chart-bar-dim", i !== idx);
      el.classList.toggle("cp-chart-bar-active", i === idx);
    });

    layer.style.display = "";
    crosshair.setAttribute("x1", cx.toFixed(1));
    crosshair.setAttribute("x2", cx.toFixed(1));
    dotHalo.setAttribute("cx", cx.toFixed(1));
    dotHalo.setAttribute("cy", barTopY.toFixed(1));
    dotHalo.setAttribute("fill", isHook ? "rgba(16, 185, 129, 0.28)" : "rgba(59, 130, 246, 0.28)");
    dotBar.setAttribute("cx", cx.toFixed(1));
    dotBar.setAttribute("cy", barTopY.toFixed(1));
    dotBar.setAttribute("fill", dotColor);
    dotMa.setAttribute("cx", cx.toFixed(1));
    dotMa.setAttribute("cy", maY.toFixed(1));

    const durStr =
      d.durationMs !== null
        ? d.durationMs >= 1000
          ? `${(d.durationMs / 1000).toFixed(2)}s`
          : `${d.durationMs}ms`
        : "-";

    tooltip.innerHTML = `
      <div class="cp-tt-head">
        <span>Step #${d.stepIndex}</span>
        <span style="color:${dotColor}">${isHook ? "Hook 实测" : "Transcript 估算"}</span>
      </div>
      <div class="cp-tt-row"><span>模型</span><b>${escapeHtml(d.modelLabel)}</b></div>
      <div class="cp-tt-row"><span>输出速度</span><b>${tps.toFixed(1)} tok/s</b></div>
      <div class="cp-tt-row"><span>3点移动均值</span><b>${(maVals[idx] ?? tps).toFixed(1)} tok/s</b></div>
      <div class="cp-tt-row"><span>输出 / 耗时</span><b>${d.outputTokens.toLocaleString()} tok · ${durStr}</b></div>
      <div class="cp-tt-row"><span>时间</span><b>${fmtTime(d.timestampMs)}</b></div>
    `;
    tooltip.classList.remove("hidden");
    positionTooltip(tooltip, wrap, cx, w);
  };

  const clearSpdHover = () => {
    state.spdHoverIdx = null;
    barEls.forEach((el) => {
      el.classList.remove("cp-chart-bar-dim", "cp-chart-bar-active");
    });
    layer.style.display = "none";
    tooltip.classList.add("hidden");
  };

  const handleMove = (clientX: number) => {
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0) return;
    const svgX = ((clientX - rect.left) / rect.width) * w;
    const idx = Math.min(
      samples.length - 1,
      Math.max(0, Math.floor((svgX - padL) / Math.max(1, barSlot))),
    );
    state.spdHoverIdx = idx;
    updateSpdHover(idx);
  };

  hit.addEventListener("pointermove", (e) => handleMove(e.clientX));
  hit.addEventListener("mousemove", (e) => handleMove(e.clientX));
  hit.addEventListener("pointerleave", clearSpdHover);
  hit.addEventListener("mouseleave", clearSpdHover);

  if (state.spdHoverIdx !== null) {
    const clamped = Math.min(samples.length - 1, Math.max(0, state.spdHoverIdx));
    state.spdHoverIdx = clamped;
    updateSpdHover(clamped);
  }
}

function renderModelsTab(snap: MetricsSnapshot): void {
  const container = $<HTMLDivElement>("models-panel-body");
  const models = snap.models;
  if (!models || (models.conversation.length === 0 && models.global.length === 0)) {
    container.innerHTML = `<div class="cp-chart-empty">暂无多模型调用记录</div>`;
    return;
  }

  const isGlobal = state.surfaceMode === "global";
  const effectiveScope = isGlobal ? state.modelsScope : "conversation";
  const list: ModelUsageItem[] =
    effectiveScope === "global" ? models.global : models.conversation;

  const metricValue = (m: ModelUsageItem) => {
    if (state.modelsMetric === "output") return m.outputTokens;
    if (state.modelsMetric === "cost") return m.costUsd;
    return m.calls;
  };
  const metricPct = (m: ModelUsageItem) => {
    if (state.modelsMetric === "output") return m.outputPct;
    if (state.modelsMetric === "cost") return m.costPct;
    return m.callsPct;
  };
  const metricTitle =
    state.modelsMetric === "output"
      ? "输出 Token 占比"
      : state.modelsMetric === "cost"
        ? "等效费用占比"
        : "调用次数占比";

  const totalMetric = list.reduce((acc, m) => acc + metricValue(m), 0);
  const shareSegments = list
    .map((m) => {
      const pct = totalMetric > 0 ? (metricValue(m) / totalMetric) * 100 : 0;
      if (pct <= 0) return "";
      const valStr =
        state.modelsMetric === "output"
          ? `${fmtTokens(m.outputTokens)} tok`
          : state.modelsMetric === "cost"
            ? `$${m.costUsd.toFixed(4)}`
            : `${m.calls} 次`;
      return `<div class="cp-share-seg" style="width:${pct.toFixed(2)}%;background:${m.color}" title="${escapeHtml(m.label)}: ${valStr} (${pct.toFixed(1)}%)"></div>`;
    })
    .join("");

  const totalSegCalls = models.segments.reduce((a, s) => a + s.calls, 0);
  const timelineHtml =
    effectiveScope === "conversation" && models.segments.length > 1
      ? `
      <div class="cp-share-block">
        <div class="cp-share-label">
          <span>模型协作接力时间线 (${models.switchCount} 次切换)</span>
          <span>#${models.segments[0].startStep} → #${models.segments[models.segments.length - 1].endStep}</span>
        </div>
        <div class="cp-timeline-bar">
          ${models.segments
            .map((s) => {
              const w = totalSegCalls > 0 ? (s.calls / totalSegCalls) * 100 : 0;
              const short = s.label.replace(/\s*\([^)]*\)/g, "");
              const labelTxt = w >= 16 ? `${escapeHtml(short)} (${s.calls})` : w >= 8 ? String(s.calls) : "";
              return `<div class="cp-timeline-seg" style="width:${w.toFixed(2)}%;background:${s.color}" title="${escapeHtml(s.label)}: Step #${s.startStep}–#${s.endStep} (${s.calls} 次调用)">${labelTxt}</div>`;
            })
            .join("")}
        </div>
      </div>`
      : "";

  const rowsHtml = list.length
    ? list
        .map((m) => {
          const subTag =
            m.subagentCalls > 0
              ? `<span class="cp-sub-chip" title="主对话 ${m.mainCalls} 次 + 子代理/Swarm ${m.subagentCalls} 次">主${m.mainCalls}/子${m.subagentCalls}</span>`
              : "";
          const tpsStr = m.avgTps !== null ? `${m.avgTps.toFixed(1)} t/s` : "-";
          const inTotal = m.inputTokens + m.cacheReadTokens;
          return `
            <tr>
              <td>
                <span class="cp-model-cell" title="${escapeHtml(m.model)}">
                  <span class="cp-model-dot" style="background:${m.color}"></span>
                  <span>${escapeHtml(m.label)}</span>
                  ${subTag}
                </span>
              </td>
              <td><b>${m.calls}</b> <span style="color:var(--fg-3)">(${m.callsPct.toFixed(0)}%)</span></td>
              <td>${fmtTokens(m.outputTokens)} <span style="color:var(--fg-3)">(${m.outputPct.toFixed(0)}%)</span></td>
              <td>${fmtTokens(inTotal)}</td>
              <td>${tpsStr}</td>
              <td>$${m.costUsd.toFixed(3)}</td>
            </tr>
          `;
        })
        .join("")
    : `<tr><td colspan="6" style="text-align:center;color:var(--fg-3)">无模型调用数据</td></tr>`;

  const subagentsHtml =
    effectiveScope === "conversation" && models.subagents.length > 0
      ? `
      <div class="cp-subagent-list">
        <div style="font-weight:600;color:var(--fg-1)">关联子代理 / Swarm 成员 (${models.subagents.length})</div>
        ${models.subagents
          .map(
            (sa) => `
          <div class="cp-subagent-row">
            <span class="cp-title-cell" title="${escapeHtml(sa.title)}">${escapeHtml(sa.title)}</span>
            <span>${escapeHtml(sa.models.join(", "))} · <b>${sa.calls} 次</b> · ${fmtTokens(sa.outputTokens)} out</span>
          </div>`,
          )
          .join("")}
      </div>`
      : "";

  const scopeCtrlHtml = isGlobal
    ? `
        <div class="cp-seg-ctrl" role="group" aria-label="统计范围">
          <button type="button" class="cp-seg-btn ${effectiveScope === "conversation" ? "active" : ""}" data-scope="conversation">
            当前会话 (${models.distinctModels})
          </button>
          <button type="button" class="cp-seg-btn ${effectiveScope === "global" ? "active" : ""}" data-scope="global">
            全部会话 (${models.globalConversationCount})
          </button>
        </div>`
    : `<span class="cp-card-label" style="text-transform:none">当前会话模型 (${models.distinctModels})</span>`;

  container.innerHTML = `
    <div class="cp-models-wrap">
      <div class="cp-models-toolbar">
        ${scopeCtrlHtml}
        <div class="cp-seg-ctrl" role="group" aria-label="占比指标">
          <button type="button" class="cp-seg-btn ${state.modelsMetric === "calls" ? "active" : ""}" data-metric="calls">调用次数</button>
          <button type="button" class="cp-seg-btn ${state.modelsMetric === "output" ? "active" : ""}" data-metric="output">输出 Token</button>
          <button type="button" class="cp-seg-btn ${state.modelsMetric === "cost" ? "active" : ""}" data-metric="cost">等效费用</button>
        </div>
      </div>

      <div class="cp-share-block">
        <div class="cp-share-label">
          <span>${metricTitle}</span>
          <span>${list.map((m) => `${escapeHtml(m.label.replace(/\s*\([^)]*\)/g, ""))} ${metricPct(m).toFixed(0)}%`).join(" · ")}</span>
        </div>
        <div class="cp-share-bar">${shareSegments}</div>
      </div>

      ${timelineHtml}

      <div class="cp-table-wrap">
        <table class="cp-table">
          <thead>
            <tr>
              <th>模型</th>
              <th>调用次数</th>
              <th>输出</th>
              <th>输入(含缓存)</th>
              <th>均速</th>
              <th>等效费用</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>

      ${subagentsHtml}
    </div>
  `;

  if (isGlobal) {
    container.querySelectorAll<HTMLButtonElement>("button[data-scope]").forEach((btn) => {
      btn.onclick = () => {
        const s = btn.dataset.scope;
        if (s === "conversation" || s === "global") {
          state.modelsScope = s;
          renderModelsTab(snap);
        }
      };
    });
  }

  container.querySelectorAll<HTMLButtonElement>("button[data-metric]").forEach((btn) => {
    btn.onclick = () => {
      const m = btn.dataset.metric;
      if (m === "calls" || m === "output" || m === "cost") {
        state.modelsMetric = m;
        renderModelsTab(snap);
        schedulePersistPaneState();
      }
    };
  });
}

function renderTables(snap: MetricsSnapshot): void {
  const stepsBody = $<HTMLTableSectionElement>("steps-tbody");
  const reversed = [...snap.series].reverse();
  if (reversed.length === 0) {
    stepsBody.innerHTML = `<tr><td colspan="8" style="text-align:center;color:var(--fg-3)">暂无步骤记录</td></tr>`;
  } else {
    stepsBody.innerHTML = reversed
      .map((r) => {
        const cls = r.isCompactionDrop ? "cp-row-compact" : "";
        const lat = r.durationMs !== null ? `${(r.durationMs / 1000).toFixed(2)}s` : "-";
        const spd = r.tps !== null ? `${r.tps}${r.precision === "hook" ? "" : "*"}` : "-";
        const tag = r.isCompactionDrop ? " ⚡" : "";
        const mColor = uiModelColor(r.model);
        const shortModel = r.modelLabel.replace(/\s*\([^)]*\)/g, "");
        return `
          <tr class="${cls}">
            <td>#${r.stepIndex}${tag}</td>
            <td><span class="cp-model-cell" title="${escapeHtml(r.modelLabel)}"><span class="cp-model-dot" style="background:${mColor}"></span>${escapeHtml(shortModel)}</span></td>
            <td>${fmtTime(r.timestampMs)}</td>
            <td>${fmtTokens(r.totalContextAfter)}</td>
            <td>${r.cacheHitRatePct.toFixed(0)}%</td>
            <td>${fmtTokens(r.outputTokens)}</td>
            <td>${lat}</td>
            <td><b>${spd}</b></td>
          </tr>
        `;
      })
      .join("");
  }

  const sessBody = $<HTMLTableSectionElement>("sessions-tbody");
  if (state.surfaceMode !== "global") {
    sessBody.innerHTML = "";
    return;
  }
  if (snap.conversations.length === 0) {
    sessBody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:var(--fg-3)">未发现本地会话</td></tr>`;
  } else {
    sessBody.innerHTML = snap.conversations
      .map((c) => {
        const active = snap.activeConversation?.id === c.id;
        const cls = `cp-row-click ${active ? "cp-row-active" : ""}`;
        const spd = c.lastSpeedTps !== null ? `${c.lastSpeedTps} t/s` : "-";
        const multiTag = c.modelCount > 1 ? `<span class="cp-sub-chip">${c.modelCount}模型</span>` : "";
        return `
          <tr class="${cls}" data-conv-id="${escapeHtml(c.id)}">
            <td class="cp-title-cell" title="${escapeHtml(c.title)}">${escapeHtml(c.title)}</td>
            <td>${escapeHtml(c.modelLabel)}${multiTag}</td>
            <td>${fmtTokens(c.contextTokens)} (${c.usagePct.toFixed(1)}%)</td>
            <td>${spd}</td>
            <td>${c.status}</td>
          </tr>
        `;
      })
      .join("");

    sessBody.querySelectorAll<HTMLTableRowElement>("tr[data-conv-id]").forEach((row) => {
      row.onclick = () => {
        const id = row.dataset.convId;
        if (!id) return;
        state.autoFollow = false;
        state.boundConvId = id;
        state.bindingSource = "manual";
        state.appliedPaneStateForConvId = null;
        state.lastHandoff = null;
        $<HTMLDivElement>("handoff-preview-box").classList.add("hidden");
        void refreshMetrics();
        showToast("已切换查看该会话（点击右上角「跟随全局」可恢复自动跟随）");
      };
    });
  }
}

function renderWaitingBind(): void {
  $<HTMLDivElement>("loading-view").classList.add("hidden");
  $<HTMLDivElement>("main-view").classList.add("hidden");
  $<HTMLDivElement>("waiting-bind-view").classList.remove("hidden");
  document.title = "待绑定 — Context Pulse";
}

function render(snap: MetricsSnapshot): void {
  state.snapshot = snap;
  $<HTMLDivElement>("loading-view").classList.add("hidden");
  $<HTMLDivElement>("waiting-bind-view").classList.add("hidden");
  $<HTMLDivElement>("main-view").classList.remove("hidden");

  applySurfaceChrome();
  renderStatusBadge(snap);
  updateCapabilityBadges();

  const isGlobal = state.surfaceMode === "global";
  const conv = snap.activeConversation;
  document.title = conv?.title ? `${conv.title} — Context Pulse` : "Context Pulse";
  const activeId = conv?.id || "";
  const bindBadge = $<HTMLSpanElement>("binding-badge");
  const followBtn = $<HTMLButtonElement>("btn-autofollow");
  const sel = $<HTMLSelectElement>("conv-select");
  const readonlyBar = $<HTMLDivElement>("conv-readonly");

  bindBadge.classList.remove("cp-bind-locked", "cp-bind-global", "cp-bind-provisional");

  if (isGlobal) {
    followBtn.classList.toggle("cp-chip-active", state.autoFollow);
    followBtn.classList.toggle("cp-chip-bound", !state.autoFollow);
    followBtn.textContent = state.autoFollow ? "🌐 跟随全局" : "🔒 锁定查看";
    followBtn.title = state.autoFollow
      ? "当前为全局跟随模式（点击锁定当前查看会话）"
      : "当前已锁定查看指定会话（点击切回全局跟随）";

    if (state.autoFollow) {
      bindBadge.textContent = "🌐 全局";
      bindBadge.classList.add("cp-bind-global");
      bindBadge.title = "全局跟随模式：自动切换到最新活动的对话";
    } else if (activeId) {
      bindBadge.textContent = `🔒 #${activeId.slice(0, 8)}`;
      bindBadge.classList.add("cp-bind-locked");
      bindBadge.title = `当前在全局视图中锁定查看 (${activeId})`;
    } else {
      bindBadge.textContent = "🌐 全局";
      bindBadge.classList.add("cp-bind-global");
      bindBadge.title = "全局视图";
    }

    sel.innerHTML = snap.conversations.length
      ? snap.conversations
          .map((c) => {
            const selected = c.id === activeId ? "selected" : "";
            const label = `${c.title} (${fmtTokens(c.contextTokens)} · ${c.usagePct.toFixed(0)}%)`;
            return `<option value="${escapeHtml(c.id)}" ${selected}>${escapeHtml(label)}</option>`;
          })
          .join("")
      : `<option value="">未检测到活动对话</option>`;
  } else {
    sel.innerHTML = "";
    if (activeId) {
      if (state.bindingSource === "provisional-hook") {
        bindBadge.textContent = `⏳ #${activeId.slice(0, 8)}`;
        bindBadge.classList.add("cp-bind-provisional");
        bindBadge.title = `已根据实时发言同步到当前会话 (${activeId})，等待宿主精确锁定`;
      } else {
        bindBadge.textContent = `🔒 #${activeId.slice(0, 8)}`;
        bindBadge.classList.add("cp-bind-locked");
        const sourceTip =
          state.bindingSource === "exact"
            ? "已精确绑定到当前对话"
            : state.bindingSource === "host-meta"
              ? "已由宿主上下文绑定到当前对话"
              : "已独立锁定到当前对话";
        bindBadge.title = `${sourceTip} (${activeId})；查看全部会话请打开左侧栏 Context Pulse 插件`;
      }
    } else {
      bindBadge.textContent = "⏳ 待绑定";
      bindBadge.classList.add("cp-bind-locked");
      bindBadge.title = "等待当前对话上下文";
    }

    readonlyBar.textContent = conv ? conv.title : "等待对话启动...";
    readonlyBar.title = conv
      ? `${conv.title} (${conv.id})\n点击可编辑当前会话显示标题；查看全部会话请打开左侧栏 Context Pulse 插件`
      : "等待当前对话上下文";
  }

  const pauseIcon = $<HTMLSpanElement>("pause-icon");
  pauseIcon.textContent = state.paused ? "▶" : "⏸";

  const ctx = snap.context;
  const spd = snap.speed;
  const tot = snap.totals;

  $<HTMLDivElement>("model-subtitle").textContent = conv
    ? tot && tot.invocationCount === 0
      ? `${conv.modelLabel} · 等待本对话首轮回复...`
      : `${conv.modelLabel} · 更新于 ${fmtTime(conv.updatedAtMs)}`
    : "等待对话启动...";

  // Alert banner
  const alertEl = $<HTMLDivElement>("alert-banner");
  alertEl.classList.remove("cp-alert-warn", "cp-alert-critical", "hidden");
  if (ctx?.alertMessage) {
    alertEl.textContent = ctx.alertMessage;
    alertEl.classList.add(ctx.alertLevel === "critical" ? "cp-alert-critical" : "cp-alert-warn");
  } else {
    alertEl.classList.add("hidden");
  }

  if (ctx && tot) {
    $<HTMLSpanElement>("ctx-used").textContent = fmtTokens(ctx.projectedNextContext);
    $<HTMLSpanElement>("ctx-limit").textContent = fmtTokens(ctx.contextLimit);
    const pctEl = $<HTMLDivElement>("ctx-pct");
    pctEl.textContent = `${ctx.usagePct.toFixed(1)}%`;
    pctEl.classList.remove("warn", "critical");
    if (ctx.alertLevel !== "ok") pctEl.classList.add(ctx.alertLevel);

    const compPill = $<HTMLSpanElement>("compaction-pill");
    compPill.textContent =
      ctx.compactionCount > 0
        ? `${ctx.compactionCount} 次压缩 (上次省 ${fmtTokens(ctx.lastCompactionSavedTokens)})`
        : ctx.fullnessLabel;
    compPill.title =
      ctx.empiricalCompactAt !== null
        ? `当前状态: ${ctx.fullnessLabel} · 历史压缩点 ~${fmtTokens(ctx.empiricalCompactAt)}`
        : `当前状态: ${ctx.fullnessLabel}`;

    const warmthEl = $<HTMLSpanElement>("cache-warmth-pill");
    warmthEl.classList.remove("cp-pill-warm", "cp-pill-cool");
    if (ctx.cacheWarmth === "warm") {
      warmthEl.textContent = `缓存热命中 (${ctx.idleSeconds}s)`;
      warmthEl.classList.add("cp-pill-warm");
    } else if (ctx.cacheWarmth === "cooling") {
      warmthEl.textContent = `缓存降温中 (${Math.floor(ctx.idleSeconds / 60)}m)`;
      warmthEl.classList.add("cp-pill-cool");
    } else if (ctx.cacheWarmth === "cold") {
      warmthEl.textContent = `缓存可能过期 (${Math.floor(ctx.idleSeconds / 60)}m)`;
      warmthEl.classList.add("cp-pill-cool");
    } else {
      warmthEl.textContent = "冷启动";
    }

    const cap = Math.max(1, ctx.contextLimit);
    const cachedW = Math.min(100, (ctx.cachedTokens / cap) * 100);
    const freshW = Math.min(100 - cachedW, (ctx.freshInputTokens / cap) * 100);
    const outW = Math.min(100 - cachedW - freshW, (ctx.lastOutputTokens / cap) * 100);

    $<HTMLDivElement>("bar-cached").style.width = `${cachedW.toFixed(2)}%`;
    $<HTMLDivElement>("bar-fresh").style.width = `${freshW.toFixed(2)}%`;
    $<HTMLDivElement>("bar-output").style.width = `${outW.toFixed(2)}%`;
    const warnTick = $<HTMLDivElement>("bar-warn-tick");
    warnTick.style.left = `${snap.prefs.warnThresholdPct}%`;
    warnTick.title =
      ctx.empiricalCompactAt !== null
        ? `警戒线 ${snap.prefs.warnThresholdPct}% · 历史压缩点 ~${fmtTokens(ctx.empiricalCompactAt)}`
        : `警戒线 ${snap.prefs.warnThresholdPct}%`;

    $<HTMLElement>("leg-cached").textContent = fmtTokens(ctx.cachedTokens);
    $<HTMLElement>("leg-fresh").textContent = fmtTokens(ctx.freshInputTokens);
    $<HTMLElement>("leg-output").textContent = fmtTokens(ctx.lastOutputTokens);
    $<HTMLElement>("leg-rem").textContent = fmtTokens(ctx.remainingTokens);

    $<HTMLSpanElement>("kpi-cache-hit").textContent = `${ctx.cacheHitRatePct.toFixed(1)}%`;
    $<HTMLSpanElement>("kpi-growth").textContent =
      ctx.avgTurnGrowthTokens > 0 ? `+${fmtTokens(ctx.avgTurnGrowthTokens)}/步` : "--";
    $<HTMLSpanElement>("kpi-turns-left").textContent =
      ctx.estimatedTurnsLeft !== null ? `~${ctx.estimatedTurnsLeft} 步` : "--";

    // Cap pill active state
    const capBtns = document.querySelectorAll<HTMLButtonElement>("#cap-pills .cp-cap-btn");
    capBtns.forEach((btn) => {
      const capAttr = btn.dataset.cap;
      const isActive =
        (capAttr === "auto" && ctx.limitSource === "auto") ||
        (capAttr !== "auto" && ctx.limitSource !== "auto" && Number(capAttr) === ctx.contextLimit);
      btn.classList.toggle("active", isActive);
    });
  }

  if (spd && tot) {
    const precisionBadge = $<HTMLSpanElement>("precision-badge");
    if (spd.currentPrecision === "hook") {
      precisionBadge.textContent = `Hook 毫秒实测 (${spd.hookSampleCount})`;
    } else if (spd.currentPrecision === "transcript") {
      precisionBadge.textContent = `Transcript 估算 (${spd.transcriptSampleCount})`;
    } else {
      precisionBadge.textContent = "等待采样";
    }

    $<HTMLSpanElement>("spd-current").textContent =
      spd.currentTps !== null ? spd.currentTps.toFixed(1) : "--";

    const deltaEl = $<HTMLDivElement>("spd-delta");
    if (spd.currentTps !== null && spd.avgTps !== null && spd.avgTps > 0) {
      const diffPct = ((spd.currentTps - spd.avgTps) / spd.avgTps) * 100;
      const sign = diffPct >= 0 ? "+" : "";
      deltaEl.textContent = `较均值 ${sign}${diffPct.toFixed(0)}%`;
    } else {
      deltaEl.textContent = "等待连续生成样本";
    }

    $<HTMLSpanElement>("spd-avg").textContent = spd.avgTps !== null ? spd.avgTps.toFixed(1) : "--";
    $<HTMLElement>("spd-peak").textContent = spd.peakTps !== null ? spd.peakTps.toFixed(1) : "--";
    $<HTMLDivElement>("spd-throughput").textContent =
      spd.totalThroughputTps !== null ? `总吞吐 ${spd.totalThroughputTps} tok/s` : "总吞吐 --";

    const latEl = $<HTMLSpanElement>("spd-latency");
    const latUnitEl = $<HTMLSpanElement>("spd-latency-unit");
    if (conv?.status === "generating") {
      latEl.textContent = (conv.generatingElapsedMs / 1000).toFixed(1);
      latUnitEl.textContent = "s (实时)";
    } else if (spd.lastLatencyMs !== null) {
      if (spd.lastLatencyMs >= 1000) {
        latEl.textContent = (spd.lastLatencyMs / 1000).toFixed(2);
        latUnitEl.textContent = "s";
      } else {
        latEl.textContent = String(spd.lastLatencyMs);
        latUnitEl.textContent = "ms";
      }
    } else {
      latEl.textContent = "--";
      latUnitEl.textContent = "ms";
    }

    $<HTMLDivElement>("spd-avg-latency").textContent =
      spd.avgLatencyMs !== null ? `平均耗时 ${(spd.avgLatencyMs / 1000).toFixed(2)}s` : "平均耗时 --";

    $<HTMLSpanElement>("tot-output").textContent = fmtTokens(tot.totalOutput);
    $<HTMLDivElement>("tot-calls").textContent =
      `${tot.invocationCount} 调用 · ~$${tot.estimatedCostUsd.toFixed(3)} (省 $${tot.cacheSavingsUsd.toFixed(2)})`;
  }

  const multiBtn = $<HTMLButtonElement>("multi-model-badge");
  const tabModelsCount = $<HTMLSpanElement>("tab-models-count");
  if (snap.models && snap.models.distinctModels > 1) {
    multiBtn.textContent = `${snap.models.distinctModels} 模型协作`;
    multiBtn.classList.remove("hidden");
    tabModelsCount.textContent = String(snap.models.distinctModels);
    tabModelsCount.classList.remove("hidden");
  } else {
    multiBtn.classList.add("hidden");
    tabModelsCount.classList.add("hidden");
  }

  renderContextChart(snap.series);
  renderSpeedChart(snap.series);
  renderModelsTab(snap);
  renderTables(snap);
}

async function refreshMetrics(): Promise<void> {
  if (state.paused) return;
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
          applyPaneState(snap.activeConversation.id, snap.paneState);
          render(snap);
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
        applyPaneState(snap.activeConversation.id, snap.paneState);
      }
      render(snap);
    }
  } catch {
    // Keep last good render if a poll overlaps teardown
  }
}

function scheduleNextPoll(): void {
  if (state.pollTimer) window.clearTimeout(state.pollTimer);
  const now = Date.now();
  const interval =
    state.surfaceMode === "bound" && state.bindingSource === "waiting"
      ? 800
      : now < state.boostUntilMs
        ? 650
        : state.snapshot?.prefs.pollIntervalMs ?? 1500;
  state.pollTimer = window.setTimeout(async () => {
    await refreshMetrics();
    scheduleNextPoll();
  }, interval);
}

function buildCompactCommand(): string {
  const focus = $<HTMLInputElement>("compact-focus").value.trim();
  return focus ? `/compact ${focus}` : "/compact";
}

async function copyText(text: string): Promise<boolean> {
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

function bindEvents(): void {
  const focusEl = $<HTMLInputElement>("compact-focus");
  focusEl.value = "";
  focusEl.addEventListener("input", () => {
    schedulePersistPaneState();
  });
  document.querySelectorAll<HTMLButtonElement>("#compact-presets .cp-cap-btn").forEach((btn) => {
    btn.onclick = () => {
      const preset = btn.dataset.preset || "";
      const input = $<HTMLInputElement>("compact-focus");
      input.value = preset;
      input.focus();
      schedulePersistPaneState();
    };
  });

  $<HTMLButtonElement>("btn-autofollow").onclick = () => {
    if (state.surfaceMode !== "global") return;
    if (state.autoFollow) {
      const currentId = state.snapshot?.activeConversation?.id || state.boundConvId;
      state.autoFollow = false;
      if (currentId) {
        state.boundConvId = currentId;
        state.bindingSource = "manual";
      }
      showToast(
        currentId
          ? `已锁定查看 #${currentId.slice(0, 8)}`
          : "已锁定查看当前会话",
      );
    } else {
      state.autoFollow = true;
      state.bindingSource = "global";
      showToast("已切换为全局跟随模式（将自动跟随最新活动对话）");
    }
    void refreshMetrics();
  };

  $<HTMLButtonElement>("btn-pause").onclick = () => {
    state.paused = !state.paused;
    if (state.snapshot) render(state.snapshot);
    if (!state.paused) void refreshMetrics();
  };

  $<HTMLButtonElement>("btn-refresh").onclick = () => {
    const prevPaused = state.paused;
    state.paused = false;
    void refreshMetrics().finally(() => {
      state.paused = prevPaused;
    });
  };

  $<HTMLButtonElement>("btn-waiting-refresh").onclick = () => {
    void refreshMetrics().then(() => {
      if (state.surfaceMode === "bound" && state.bindingSource === "waiting") {
        showToast("暂未检测到当前会话新发言，发送任意消息后将自动绑定");
      }
    });
  };

  $<HTMLSelectElement>("conv-select").onchange = (e) => {
    if (state.surfaceMode !== "global") return;
    const id = (e.target as HTMLSelectElement).value;
    if (!id) return;
    state.autoFollow = false;
    state.boundConvId = id;
    state.bindingSource = "manual";
    state.appliedPaneStateForConvId = null;
    state.lastHandoff = null;
    $<HTMLDivElement>("handoff-preview-box").classList.add("hidden");
    void refreshMetrics();
    showToast("已切换查看所选会话");
  };

  const startEditTitle = () => {
    if (state.surfaceMode !== "bound") return;
    const convId = state.boundConvId || state.snapshot?.activeConversation?.id;
    if (!convId || state.editingTitle) return;
    state.editingTitle = true;
    $<HTMLDivElement>("conv-readonly").classList.add("hidden");
    $<HTMLButtonElement>("btn-edit-title").classList.add("hidden");
    const input = $<HTMLInputElement>("conv-title-input");
    input.value = state.snapshot?.activeConversation?.title || "";
    input.classList.remove("hidden");
    input.focus();
    input.select();
  };

  const cancelEditTitle = () => {
    state.editingTitle = false;
    $<HTMLInputElement>("conv-title-input").classList.add("hidden");
    $<HTMLDivElement>("conv-readonly").classList.remove("hidden");
    $<HTMLButtonElement>("btn-edit-title").classList.remove("hidden");
  };

  const commitEditTitle = async () => {
    if (!state.editingTitle) return;
    const convId = state.boundConvId || state.snapshot?.activeConversation?.id;
    const input = $<HTMLInputElement>("conv-title-input");
    const trimmed = input.value.replace(/\s+/g, " ").trim();
    const currentTitle = state.snapshot?.activeConversation?.title || "";
    cancelEditTitle();
    if (!convId) return;
    if (trimmed && trimmed === currentTitle) return;
    try {
      const res = await app.callServerTool({
        name: "set_context_preferences",
        arguments: {
          conversation_id: convId,
          auto_follow: false,
          title: trimmed || null,
        },
      });
      if (res.structuredContent) {
        render(res.structuredContent as unknown as MetricsSnapshot);
      }
      showToast(trimmed ? "已更新当前会话标题" : "已恢复默认会话标题");
    } catch {
      showToast("保存会话标题失败");
    }
  };

  $<HTMLDivElement>("conv-readonly").onclick = () => startEditTitle();
  $<HTMLButtonElement>("btn-edit-title").onclick = () => startEditTitle();
  $<HTMLInputElement>("conv-title-input").onkeydown = (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void commitEditTitle();
    } else if (e.key === "Escape") {
      e.preventDefault();
      cancelEditTitle();
    }
  };
  $<HTMLInputElement>("conv-title-input").onblur = () => {
    if (state.editingTitle) {
      void commitEditTitle();
    }
  };

  document.querySelectorAll<HTMLButtonElement>("#cap-pills .cp-cap-btn").forEach((btn) => {
    btn.onclick = async () => {
      const convId = state.boundConvId || state.snapshot?.activeConversation?.id;
      if (!convId) return;
      const capStr = btn.dataset.cap;
      const limit = capStr === "auto" ? null : Number(capStr);
      try {
        const res = await app.callServerTool({
          name: "set_context_preferences",
          arguments: {
            conversation_id: convId,
            auto_follow: state.autoFollow,
            context_limit: limit,
          },
        });
        if (res.structuredContent) {
          render(res.structuredContent as unknown as MetricsSnapshot);
          showToast(limit ? `已将当前会话上限设为 ${fmtTokens(limit)}` : "已恢复按模型自动识别上下文上限");
        }
      } catch {
        showToast("保存上限设置失败");
      }
    };
  });

  const fetchHandoffSummary = async (): Promise<HandoffSummaryResult | null> => {
    const convId = state.boundConvId || state.snapshot?.activeConversation?.id;
    const focus = $<HTMLInputElement>("compact-focus").value.trim();
    const res = await app.callServerTool({
      name: "build_handoff_prompt",
      arguments: {
        conversation_id: convId,
        focus: focus || undefined,
      },
    });
    if (res.isError || !res.structuredContent) return null;
    const handoff = res.structuredContent as unknown as HandoffSummaryResult;
    state.lastHandoff = handoff;
    return handoff;
  };

  const showHandoffPreview = (handoff: HandoffSummaryResult, extraBadge?: string): void => {
    const box = $<HTMLDivElement>("handoff-preview-box");
    const statsEl = $<HTMLSpanElement>("handoff-stats");
    const preEl = $<HTMLPreElement>("handoff-preview-text");
    const savedPct =
      handoff.originalContextTokens > 0
        ? Math.max(0, Math.round((1 - handoff.estimatedTokens / handoff.originalContextTokens) * 100))
        : 0;
    const badge = extraBadge ? ` · ${extraBadge}` : "";
    statsEl.textContent = `压缩预览: ${fmtTokens(handoff.originalContextTokens)} → ~${fmtTokens(handoff.estimatedTokens)} tok (省 ${savedPct}%)${badge}`;
    preEl.textContent = handoff.prompt;
    box.classList.remove("hidden");
  };

  $<HTMLButtonElement>("btn-handoff-new").onclick = async () => {
    const btn = $<HTMLButtonElement>("btn-handoff-new");
    const caps = app.getHostCapabilities();
    btn.disabled = true;
    try {
      const handoff = await fetchHandoffSummary();
      if (!handoff) {
        showToast("当前未检测到可提炼摘要的对话记录");
        return;
      }

      if (caps?.message) {
        try {
          const msgParams = {
            role: "user" as const,
            content: [{ type: "text" as const, text: handoff.prompt }],
            _meta: {
              "com.google.antigravity/message": {
                target: "new",
              },
            },
          };
          const res = await app.sendMessage(
            msgParams as unknown as Parameters<typeof app.sendMessage>[0],
          );
          if (res.isError) {
            await copyText(handoff.prompt);
            showHandoffPreview(handoff, "已复制到剪贴板");
            showToast("新对话创建受限，已复制接力摘要，可手动新建对话粘贴继续");
          } else {
            const metaObj = (res as Record<string, unknown>)?._meta as
              | Record<string, Record<string, unknown>>
              | undefined;
            const newConvId = metaObj?.["com.google.antigravity/message"]?.conversationId;
            const idSuffix =
              typeof newConvId === "string" && newConvId ? `新会话 ${newConvId.slice(0, 8)}` : "新会话已启动";
            state.boostUntilMs = Date.now() + 12_000;
            showHandoffPreview(handoff, idSuffix);
            showToast(`✨ 已开启新对话接力（${fmtTokens(handoff.originalContextTokens)} → ~${fmtTokens(handoff.estimatedTokens)} tok），请在左侧会话列表查看！`);
          }
        } catch {
          await copyText(handoff.prompt);
          showHandoffPreview(handoff, "已复制到剪贴板");
          showToast("新对话触发异常，已复制接力摘要到剪贴板，可新建对话粘贴");
        }
      } else {
        await copyText(handoff.prompt);
        showHandoffPreview(handoff, "已复制到剪贴板");
        showToast("全局视图无法直启新对话，已复制接力摘要！请点击“新建对话”粘贴即可。");
      }
    } finally {
      btn.disabled = false;
    }
  };

  $<HTMLButtonElement>("btn-copy-compact").onclick = async () => {
    const cmd = buildCompactCommand();
    const ok = await copyText(cmd);
    state.boostUntilMs = Date.now() + 15_000;
    showToast(
      ok
        ? `已复制 "${cmd}" — 请在聊天框 Ctrl+V 并回车触发原生压缩`
        : `复制失败，请在聊天框手动输入: ${cmd}`,
    );
  };

  $<HTMLButtonElement>("btn-preview-handoff").onclick = async () => {
    const box = $<HTMLDivElement>("handoff-preview-box");
    if (!box.classList.contains("hidden") && state.lastHandoff) {
      box.classList.add("hidden");
      return;
    }
    const btn = $<HTMLButtonElement>("btn-preview-handoff");
    btn.disabled = true;
    try {
      const handoff = await fetchHandoffSummary();
      if (!handoff) {
        showToast("当前暂无可预览的会话记录");
        return;
      }
      showHandoffPreview(handoff);
    } finally {
      btn.disabled = false;
    }
  };

  $<HTMLButtonElement>("btn-copy-handoff").onclick = async () => {
    const text = state.lastHandoff?.prompt || $<HTMLPreElement>("handoff-preview-text").textContent || "";
    if (!text) return;
    const ok = await copyText(text);
    showToast(ok ? "已复制接力摘要，可粘贴到新对话继续" : "复制失败");
  };

  $<HTMLButtonElement>("btn-close-handoff").onclick = () => {
    $<HTMLDivElement>("handoff-preview-box").classList.add("hidden");
  };

  $<HTMLButtonElement>("btn-attach-diag").onclick = async () => {
    const snap = state.snapshot;
    if (!snap?.activeConversation || !snap.context) return;
    const c = snap.context;
    const s = snap.speed;
    const text = [
      `[Context Pulse 遥测快照]`,
      `模型: ${snap.activeConversation.modelLabel} (${snap.activeConversation.model})`,
      `上下文: ${c.projectedNextContext.toLocaleString()} / ${c.contextLimit.toLocaleString()} (${c.usagePct.toFixed(1)}%), 缓存命中 ${c.cacheHitRatePct.toFixed(1)}%`,
      `速度: 最新 ${s?.currentTps ?? "--"} tok/s, 平均 ${s?.avgTps ?? "--"} tok/s`,
    ].join("\n");

    try {
      await app.updateModelContext({
        content: [
          {
            type: "text",
            text,
          },
        ],
      });
      showToast("已将当前上下文遥测附加到你的下一条消息");
    } catch {
      showToast("附加诊断上下文失败");
    }
  };

  const activateTab = (target: string, persist = true) => {
    if (state.surfaceMode !== "global" && target === "sessions") {
      target = "ctx-chart";
    }
    syncActiveTabDom(target);
    if (state.snapshot && (target === "ctx-chart" || target === "spd-chart")) {
      renderContextChart(state.snapshot.series);
      renderSpeedChart(state.snapshot.series);
    }
    if (persist) schedulePersistPaneState();
  };

  $<HTMLButtonElement>("multi-model-badge").onclick = () => {
    activateTab("models");
  };

  document.querySelectorAll<HTMLButtonElement>(".cp-tab").forEach((tabBtn) => {
    tabBtn.onclick = () => {
      const target = tabBtn.dataset.tab;
      if (!target) return;
      activateTab(target);
    };
  });

  window.addEventListener("resize", () => {
    if (state.resizeTimer) window.clearTimeout(state.resizeTimer);
    state.resizeTimer = window.setTimeout(() => {
      if (!state.snapshot) return;
      if (state.activeTab === "ctx-chart") renderContextChart(state.snapshot.series);
      if (state.activeTab === "spd-chart") renderSpeedChart(state.snapshot.series);
    }, 100);
  });

  // Live generating elapsed timer tick
  state.genTickTimer = window.setInterval(() => {
    const snap = state.snapshot;
    if (!snap || snap.activeConversation?.status !== "generating") return;
    snap.activeConversation.generatingElapsedMs += 200;
    renderStatusBadge(snap);
    const latEl = $<HTMLSpanElement>("spd-latency");
    latEl.textContent = (snap.activeConversation.generatingElapsedMs / 1000).toFixed(1);
  }, 200);
}

async function init(): Promise<void> {
  state.paneOpenedAtMs = Date.now();
  bindEvents();

  // Register handlers BEFORE connect() so initial tool input/result are never missed
  app.ontoolinput = ({ arguments: args }) => {
    const argConvId =
      args && typeof args === "object" && typeof (args as Record<string, unknown>).conversation_id === "string"
        ? ((args as Record<string, unknown>).conversation_id as string).trim()
        : "";
    if (argConvId) {
      if (state.boundConvId !== argConvId) {
        state.appliedPaneStateForConvId = null;
        state.lastHandoff = null;
        $<HTMLDivElement>("handoff-preview-box").classList.add("hidden");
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
    syncSurfaceFromCapabilities();
    if (result?.structuredContent) {
      const snap = result.structuredContent as unknown as MetricsSnapshot;
      const snapBoundId = snap.boundConversationId || snap.activeConversation?.id;

      if (snap.bindingSource === "explicit" || snap.bindingSource === "host-meta") {
        if (snapBoundId && snapBoundId !== state.boundConvId) {
          state.appliedPaneStateForConvId = null;
          state.lastHandoff = null;
          $<HTMLDivElement>("handoff-preview-box").classList.add("hidden");
        }
        if (snapBoundId) state.boundConvId = snapBoundId;
        state.bindingSource = snap.bindingSource === "host-meta" ? "host-meta" : "exact";
        state.autoFollow = false;
        state.provisionalSinceMs = 0;
        state.pollSeq++;
        if (snap.activeConversation?.id) {
          applyPaneState(snap.activeConversation.id, snap.paneState);
        }
        render(snap);
      } else if (state.surfaceMode === "bound") {
        if (!state.boundConvId) {
          state.bindingSource = "waiting";
          state.autoFollow = false;
          renderWaitingBind();
          void refreshMetrics();
        }
      } else if (state.surfaceMode === "global") {
        if (!state.boundConvId) {
          state.autoFollow = true;
          state.bindingSource = "global";
        }
        if (snap.activeConversation?.id) {
          applyPaneState(snap.activeConversation.id, snap.paneState);
        }
        render(snap);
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
      void refreshMetrics();
    }
  };

  await app.connect();
  applyThemeFromContext();
  updateCapabilityBadges();
  syncSurfaceFromCapabilities();

  const hostConvId = extractHostConversationId(app.getHostContext());
  if (hostConvId) {
    state.boundConvId = hostConvId;
    state.bindingSource = "host-meta";
    state.autoFollow = false;
  } else if (state.surfaceMode === "global" && !state.boundConvId) {
    state.autoFollow = true;
    state.bindingSource = "global";
  } else if (state.surfaceMode === "bound" && !state.boundConvId) {
    state.autoFollow = false;
    state.bindingSource = "waiting";
  } else {
    state.autoFollow = false;
  }

  // Wait briefly for initial ontoolresult so explicit/host-meta binding lands before polling starts
  const deadline = Date.now() + 120;
  while (!state.receivedToolResult && Date.now() < deadline) {
    await new Promise((r) => window.setTimeout(r, 20));
  }

  if (!state.receivedToolResult) {
    if (state.surfaceMode === "bound" && state.bindingSource === "waiting") {
      renderWaitingBind();
    }
    await refreshMetrics();
  }
  scheduleNextPoll();
}

init().catch((err) => {
  $<HTMLDivElement>("loading-view").innerHTML = `<div style="color:var(--danger);padding:16px">初始化失败: ${escapeHtml(String(err))}</div>`;
});
