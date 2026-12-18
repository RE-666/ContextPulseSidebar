import type { InvocationRecord, MetricsSnapshot, ModelUsageItem } from "../metrics.js";
import { $, escapeHtml, fmtDelta, fmtDuration, fmtTime, fmtTokens, state } from "./state.js";

export interface AnalyticsCallbacks {
  onSelectSession: (convId: string) => void;
  onPersistState: () => void;
}

function positionTooltip(
  tt: HTMLDivElement,
  wrap: HTMLDivElement,
  anchorX: number,
  w: number,
): void {
  const ttWidth = tt.offsetWidth || 170;
  const wrapW = wrap.clientWidth || w;
  const pxX = (anchorX / w) * wrapW;
  const preferLeft = pxX > wrapW * 0.56;
  const left = preferLeft
    ? Math.max(6, pxX - ttWidth - 12)
    : Math.min(Math.max(6, wrapW - ttWidth - 6), pxX + 12);
  tt.style.left = `${Math.round(left)}px`;
}

export function syncDetailsDrawerDom(): void {
  const body = $<HTMLDivElement>("details-body");
  const toggleBtn = $<HTMLButtonElement>("btn-toggle-details");
  body.classList.toggle("hidden", !state.detailsExpanded);
  toggleBtn.setAttribute("aria-expanded", String(state.detailsExpanded));
  if (state.detailsExpanded && state.activeTab === "ctx-chart" && state.snapshot) {
    renderContextChart(state.snapshot.series);
  }
}

export function syncActiveTabDom(target: string, snap?: MetricsSnapshot | null): void {
  const sourceSnap = snap ?? state.snapshot;
  const isGlobal = state.surfaceMode === "global";
  const hasModelsTab = isGlobal || (sourceSnap?.models?.distinctModels ?? 0) > 1;

  let resolved = target;
  if (!isGlobal && resolved === "sessions") resolved = "ctx-chart";
  if (!hasModelsTab && resolved === "models") resolved = "ctx-chart";

  state.activeTab = resolved;
  document.querySelectorAll<HTMLButtonElement>(".cp-tab").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === resolved);
  });
  document.querySelectorAll(".cp-tab-panel").forEach((p) => {
    p.classList.toggle("active", p.id === `tab-${resolved}`);
  });
}

export function activateTab(target: string, cb: AnalyticsCallbacks, persist = true): void {
  if (!state.detailsExpanded) {
    state.detailsExpanded = true;
    syncDetailsDrawerDom();
  }
  syncActiveTabDom(target, state.snapshot);
  if (state.snapshot && state.activeTab === "ctx-chart") {
    renderContextChart(state.snapshot.series);
  }
  if (persist) cb.onPersistState();
}

export function renderDetailsSummary(snap: MetricsSnapshot): void {
  const stepCount = snap.totals?.invocationCount ?? snap.series.length;
  $<HTMLSpanElement>("details-step-count").textContent = `${stepCount} 步`;

  const distinctModels = snap.models?.distinctModels ?? 0;
  const modelPill = $<HTMLSpanElement>("details-model-pill");
  const modelsTabBtn = $<HTMLButtonElement>("tab-btn-models");
  const tabModelsCount = $<HTMLSpanElement>("tab-models-count");
  const isGlobal = state.surfaceMode === "global";

  if (distinctModels > 1) {
    modelPill.textContent = `${distinctModels} 模型`;
    modelPill.classList.remove("hidden");
    tabModelsCount.textContent = String(distinctModels);
    tabModelsCount.classList.remove("hidden");
  } else {
    modelPill.classList.add("hidden");
    tabModelsCount.classList.add("hidden");
  }

  const showModelsTab = isGlobal || distinctModels > 1;
  modelsTabBtn.classList.toggle("hidden", !showModelsTab);
  syncActiveTabDom(state.activeTab, snap);
}

export function renderContextChart(series: InvocationRecord[]): void {
  const wrap = $<HTMLDivElement>("svg-ctx-wrap");
  if (series.length === 0) {
    wrap.innerHTML = `<div class="cp-chart-empty">暂无调用历史数据</div>`;
    return;
  }

  const w = Math.max(300, Math.round(wrap.clientWidth || 420));
  const h = 156;
  const padL = 42;
  const padR = 12;
  const padT = 14;
  const padB = 22;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const maxCtx = Math.max(10_000, ...series.map((d) => d.totalContextAfter));
  const niceMax = Math.ceil(maxCtx / 10_000) * 10_000;

  const xAt = (idx: number) =>
    series.length === 1 ? padL + plotW / 2 : padL + (idx / (series.length - 1)) * plotW;
  const yAt = (val: number) => padT + plotH - (val / niceMax) * plotH;

  const totalPts = series.map(
    (d, i) => `${xAt(i).toFixed(1)},${yAt(d.totalContextAfter).toFixed(1)}`,
  );
  const cachePts = series.map(
    (d, i) => `${xAt(i).toFixed(1)},${yAt(d.cacheReadTokens).toFixed(1)}`,
  );

  const areaTotal = `M ${xAt(0).toFixed(1)},${(padT + plotH).toFixed(1)} L ${totalPts.join(" L ")} L ${xAt(series.length - 1).toFixed(1)},${(padT + plotH).toFixed(1)} Z`;
  const areaCache = `M ${xAt(0).toFixed(1)},${(padT + plotH).toFixed(1)} L ${cachePts.join(" L ")} L ${xAt(series.length - 1).toFixed(1)},${(padT + plotH).toFixed(1)} Z`;

  const gridTicks = [0, 0.5, 1]
    .map((r) => {
      const val = Math.round(niceMax * r);
      const y = yAt(val).toFixed(1);
      return `
      <line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="var(--bd-2)" stroke-dasharray="3 3"/>
      <text x="${padL - 5}" y="${Number(y) + 3}" text-anchor="end" fill="var(--fg-3)" font-size="10">${fmtTokens(val)}</text>
    `;
    })
    .join("");

  const compactMarkers = series
    .map((d, i) => {
      if (!d.isCompactionDrop) return "";
      const x = xAt(i).toFixed(1);
      const y = yAt(d.totalContextAfter).toFixed(1);
      return `
        <line x1="${x}" y1="${padT}" x2="${x}" y2="${padT + plotH}" stroke="var(--ok)" stroke-width="1.5" stroke-dasharray="2 2"/>
        <circle cx="${x}" cy="${y}" r="3.5" fill="var(--ok)"/>
      `;
    })
    .join("");

  const dots = series
    .map((d, i) => {
      const x = xAt(i).toFixed(1);
      const y = yAt(d.totalContextAfter).toFixed(1);
      return `<circle cx="${x}" cy="${y}" r="2" fill="#f59e0b" opacity="0.72"/>`;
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
        <circle id="ctx-dot-halo" cx="0" cy="0" r="7" fill="rgba(245, 158, 11, 0.28)"/>
        <circle id="ctx-dot-total" cx="0" cy="0" r="4" fill="#f59e0b" stroke="var(--bg-1)" stroke-width="1.8"/>
        <circle id="ctx-dot-cache" cx="0" cy="0" r="3" fill="#3b82f6" stroke="var(--bg-1)" stroke-width="1.5"/>
      </g>
      <text x="${padL}" y="${h - 5}" fill="var(--fg-3)" font-size="10">#${series[0].stepIndex} (悬停查看节点)</text>
      <text x="${w - padR}" y="${h - 5}" text-anchor="end" fill="var(--fg-3)" font-size="10">#${series[series.length - 1].stepIndex} (最新)</text>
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
      <div class="cp-tt-row"><span>本步增量</span><b>${fmtDelta(d.deltaContextTokens)}</b></div>
      <div class="cp-tt-row"><span>缓存命中</span><b>${d.cacheHitRatePct.toFixed(0)}%</b></div>
      <div class="cp-tt-row"><span>耗时</span><b>${fmtDuration(d.durationMs)}</b></div>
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
    const ratio =
      series.length === 1 ? 0 : Math.min(1, Math.max(0, (svgX - padL) / Math.max(1, plotW)));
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

export function renderStepsTable(series: InvocationRecord[]): void {
  const stepsBody = $<HTMLTableSectionElement>("steps-tbody");
  const reversed = [...series].reverse();
  if (reversed.length === 0) {
    stepsBody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:var(--fg-3)">暂无步骤记录</td></tr>`;
    return;
  }

  stepsBody.innerHTML = reversed
    .map((r) => {
      const rowCls = r.isCompactionDrop ? "cp-row-compact" : "";
      const tag = r.isCompactionDrop ? " ⚡" : "";
      const deltaCls =
        r.deltaContextTokens < 0
          ? "cp-delta-drop"
          : r.deltaContextTokens >= 20_000
            ? "cp-delta-spike"
            : "cp-delta-pos";
      const tpsInfo = r.tps !== null ? ` · ~${r.tps} tok/s` : "";
      const rowTitle = `${r.modelLabel} · ${fmtTime(r.timestampMs)} · 输出 ${fmtTokens(r.outputTokens)}${tpsInfo}`;
      return `
        <tr class="${rowCls}" title="${escapeHtml(rowTitle)}">
          <td>#${r.stepIndex}${tag}</td>
          <td><b>${fmtTokens(r.totalContextAfter)}</b></td>
          <td class="${deltaCls}">${fmtDelta(r.deltaContextTokens)}</td>
          <td>${r.cacheHitRatePct.toFixed(0)}%</td>
          <td>${fmtDuration(r.durationMs)}</td>
        </tr>
      `;
    })
    .join("");
}

export function renderModelsTab(snap: MetricsSnapshot, cb: AnalyticsCallbacks): void {
  const container = $<HTMLDivElement>("models-panel-body");
  const models = snap.models;
  if (!models || (models.conversation.length === 0 && models.global.length === 0)) {
    container.innerHTML = `<div class="cp-chart-empty">暂无模型调用记录</div>`;
    return;
  }

  const isGlobal = state.surfaceMode === "global";
  const effectiveScope = isGlobal ? state.modelsScope : "conversation";
  const list: ModelUsageItem[] =
    effectiveScope === "global" ? models.global : models.conversation;

  const metricValue = (m: ModelUsageItem) =>
    state.modelsMetric === "output" ? m.outputTokens : m.calls;
  const metricPct = (m: ModelUsageItem) =>
    state.modelsMetric === "output" ? m.outputPct : m.callsPct;
  const metricTitle = state.modelsMetric === "output" ? "输出 Token 占比" : "调用次数占比";

  const totalMetric = list.reduce((acc, m) => acc + metricValue(m), 0);
  const shareSegments = list
    .map((m) => {
      const pct = totalMetric > 0 ? (metricValue(m) / totalMetric) * 100 : 0;
      if (pct <= 0) return "";
      const valStr =
        state.modelsMetric === "output" ? `${fmtTokens(m.outputTokens)} tok` : `${m.calls} 次`;
      return `<div class="cp-share-seg" style="width:${pct.toFixed(2)}%;background:${m.color}" title="${escapeHtml(m.label)}: ${valStr} (${pct.toFixed(1)}%)"></div>`;
    })
    .join("");

  const totalSegCalls = models.segments.reduce((a, s) => a + s.calls, 0);
  const timelineHtml =
    effectiveScope === "conversation" && models.segments.length > 1
      ? `
      <div class="cp-share-block">
        <div class="cp-share-label">
          <span>模型切换时间线 (${models.switchCount} 次)</span>
          <span>#${models.segments[0].startStep} → #${models.segments[models.segments.length - 1].endStep}</span>
        </div>
        <div class="cp-timeline-bar">
          ${models.segments
            .map((s) => {
              const w = totalSegCalls > 0 ? (s.calls / totalSegCalls) * 100 : 0;
              const short = s.label.replace(/\s*\([^)]*\)/g, "");
              const labelTxt =
                w >= 16 ? `${escapeHtml(short)} (${s.calls})` : w >= 8 ? String(s.calls) : "";
              return `<div class="cp-timeline-seg" style="width:${w.toFixed(2)}%;background:${s.color}" title="${escapeHtml(s.label)}: Step #${s.startStep}–#${s.endStep} (${s.calls} 次)">${labelTxt}</div>`;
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
            </tr>
          `;
        })
        .join("")
    : `<tr><td colspan="4" style="text-align:center;color:var(--fg-3)">无模型调用数据</td></tr>`;

  const subagentsHtml =
    effectiveScope === "conversation" && models.subagents.length > 0
      ? `
      <div class="cp-subagent-list">
        <div style="font-weight:600;color:var(--fg-1)">关联子代理 / Swarm (${models.subagents.length})</div>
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
    : `<span class="cp-card-label">当前会话模型 (${models.distinctModels})</span>`;

  container.innerHTML = `
    <div class="cp-models-wrap">
      <div class="cp-models-toolbar">
        ${scopeCtrlHtml}
        <div class="cp-seg-ctrl" role="group" aria-label="占比指标">
          <button type="button" class="cp-seg-btn ${state.modelsMetric === "calls" ? "active" : ""}" data-metric="calls">调用次数</button>
          <button type="button" class="cp-seg-btn ${state.modelsMetric === "output" ? "active" : ""}" data-metric="output">输出 Token</button>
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
          renderModelsTab(snap, cb);
        }
      };
    });
  }

  container.querySelectorAll<HTMLButtonElement>("button[data-metric]").forEach((btn) => {
    btn.onclick = () => {
      const m = btn.dataset.metric;
      if (m === "calls" || m === "output") {
        state.modelsMetric = m;
        renderModelsTab(snap, cb);
        cb.onPersistState();
      }
    };
  });
}

export function renderSessionsTable(
  snap: MetricsSnapshot,
  onSelectSession: (convId: string) => void,
): void {
  const sessBody = $<HTMLTableSectionElement>("sessions-tbody");
  if (state.surfaceMode !== "global") {
    sessBody.innerHTML = "";
    return;
  }
  if (snap.conversations.length === 0) {
    sessBody.innerHTML = `<tr><td colspan="4" style="text-align:center;color:var(--fg-3)">未发现本地会话</td></tr>`;
    return;
  }

  sessBody.innerHTML = snap.conversations
    .map((c) => {
      const active = snap.activeConversation?.id === c.id;
      const cls = `cp-row-click ${active ? "cp-row-active" : ""}`;
      const multiTag =
        c.modelCount > 1 ? `<span class="cp-sub-chip">${c.modelCount}模型</span>` : "";
      return `
        <tr class="${cls}" data-conv-id="${escapeHtml(c.id)}">
          <td class="cp-title-cell" title="${escapeHtml(c.title)}">${escapeHtml(c.title)}</td>
          <td>${escapeHtml(c.modelLabel)}${multiTag}</td>
          <td>${fmtTokens(c.contextTokens)} (${c.usagePct.toFixed(1)}%)</td>
          <td>${c.status}</td>
        </tr>
      `;
    })
    .join("");

  sessBody.querySelectorAll<HTMLTableRowElement>("tr[data-conv-id]").forEach((row) => {
    row.onclick = () => {
      const id = row.dataset.convId;
      if (id) onSelectSession(id);
    };
  });
}

export function bindAnalyticsEvents(cb: AnalyticsCallbacks): void {
  $<HTMLButtonElement>("btn-toggle-details").onclick = () => {
    state.detailsExpanded = !state.detailsExpanded;
    syncDetailsDrawerDom();
    cb.onPersistState();
  };

  $<HTMLButtonElement>("multi-model-badge").onclick = () => {
    activateTab("models", cb);
  };

  document.querySelectorAll<HTMLButtonElement>(".cp-tab").forEach((tabBtn) => {
    tabBtn.onclick = () => {
      const target = tabBtn.dataset.tab;
      if (!target) return;
      activateTab(target, cb);
    };
  });
}
