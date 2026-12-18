import type { MetricsSnapshot } from "../metrics.js";
import { $, APP_VERSION, escapeHtml, fmtDuration, fmtTokens, state } from "./state.js";

function formatLatencySummary(snap: MetricsSnapshot): string {
  const conv = snap.activeConversation;
  const spd = snap.speed;
  if (conv?.status === "generating") {
    return `生成中 ${(conv.generatingElapsedMs / 1000).toFixed(1)}s`;
  }
  if (spd && spd.lastLatencyMs !== null) {
    const tpsPart = spd.currentTps !== null ? ` (~${spd.currentTps.toFixed(0)} tok/s)` : "";
    return `耗时 ${fmtDuration(spd.lastLatencyMs)}${tpsPart}`;
  }
  return "等待采样";
}

export function renderStatusBadge(snap: MetricsSnapshot): void {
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
    textEl.textContent = "工具中";
  } else {
    badge.classList.add("cp-badge-idle");
    textEl.textContent = "就绪";
  }
}

export function renderHeader(snap: MetricsSnapshot): void {
  const conv = snap.activeConversation;
  const isGlobal = state.surfaceMode === "global";
  const activeId = conv?.id || "";

  $<HTMLDivElement>("brand-logo").title = `Context Pulse v${APP_VERSION}`;
  $<HTMLSpanElement>("footer-version").textContent = `Context Pulse v${APP_VERSION}`;

  const modelEl = $<HTMLSpanElement>("model-name");
  modelEl.textContent = conv ? conv.modelLabel : "等待对话";
  modelEl.title = conv ? `${conv.modelLabel} (${conv.model})` : "等待对话启动";

  renderStatusBadge(snap);

  const multiBtn = $<HTMLButtonElement>("multi-model-badge");
  if (snap.models && snap.models.distinctModels > 1) {
    multiBtn.textContent = `${snap.models.distinctModels} 模型`;
    multiBtn.title = `当前会话调用了 ${snap.models.distinctModels} 个模型（点击查看分布）`;
    multiBtn.classList.remove("hidden");
  } else {
    multiBtn.classList.add("hidden");
  }

  const bindBadge = $<HTMLSpanElement>("binding-badge");
  bindBadge.classList.remove("cp-bind-locked", "cp-bind-waiting", "cp-bind-provisional");
  if (!isGlobal) {
    if (activeId) {
      const titleLine = conv?.title ? `${conv.title}\n` : "";
      if (state.bindingSource === "provisional-hook") {
        bindBadge.textContent = `⏳ #${activeId.slice(0, 8)}`;
        bindBadge.classList.add("cp-bind-provisional");
        bindBadge.title = `${titleLine}会话 ID: ${activeId}\n已根据实时发言同步，等待宿主精确锁定 · v${APP_VERSION}`;
      } else {
        bindBadge.textContent = `🔒 #${activeId.slice(0, 8)}`;
        bindBadge.classList.add("cp-bind-locked");
        bindBadge.title = `${titleLine}会话 ID: ${activeId}\n已独立绑定到当前对话 · v${APP_VERSION}`;
      }
    } else {
      bindBadge.textContent = "⏳ 待绑定";
      bindBadge.classList.add("cp-bind-waiting");
      bindBadge.title = `等待当前对话上下文 · v${APP_VERSION}`;
    }
  }

  if (isGlobal) {
    const followBtn = $<HTMLButtonElement>("btn-autofollow");
    const globalBadge = $<HTMLSpanElement>("global-bind-badge");
    const sel = $<HTMLSelectElement>("conv-select");

    followBtn.classList.toggle("cp-chip-active", state.autoFollow);
    followBtn.classList.toggle("cp-chip-bound", !state.autoFollow);
    followBtn.textContent = state.autoFollow ? "🌐 跟随全局" : "🔒 锁定查看";
    followBtn.title = state.autoFollow
      ? "当前为全局跟随模式（点击锁定当前查看会话）"
      : "当前已锁定查看指定会话（点击切回全局跟随）";

    globalBadge.classList.remove("cp-bind-global", "cp-bind-locked");
    if (state.autoFollow) {
      globalBadge.textContent = "🌐 全局";
      globalBadge.classList.add("cp-bind-global");
      globalBadge.title = "全局跟随模式：自动切换到最新活动的对话";
    } else if (activeId) {
      globalBadge.textContent = `🔒 #${activeId.slice(0, 8)}`;
      globalBadge.classList.add("cp-bind-locked");
      globalBadge.title = `当前锁定查看 (${activeId})`;
    } else {
      globalBadge.textContent = "🌐 全局";
      globalBadge.classList.add("cp-bind-global");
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
  }
}

export function renderAlert(snap: MetricsSnapshot): void {
  const alertEl = $<HTMLDivElement>("alert-banner");
  const ctx = snap.context;
  alertEl.classList.remove("cp-alert-warn", "cp-alert-critical", "hidden");
  if (ctx?.alertMessage) {
    alertEl.textContent = ctx.alertMessage;
    alertEl.classList.add(ctx.alertLevel === "critical" ? "cp-alert-critical" : "cp-alert-warn");
  } else {
    alertEl.classList.add("hidden");
  }
}

export function renderContextCard(snap: MetricsSnapshot): void {
  const ctx = snap.context;
  const tot = snap.totals;
  const scaleTag = $<HTMLSpanElement>("ctx-scale-tag");
  const pctEl = $<HTMLDivElement>("ctx-pct");
  const barFill = $<HTMLDivElement>("bar-used");
  const comfortTick = $<HTMLDivElement>("bar-comfort-tick");
  const warnTick = $<HTMLDivElement>("bar-warn-tick");

  scaleTag.classList.remove("hard");
  pctEl.classList.remove("warn", "critical");
  barFill.classList.remove("warn", "critical");

  if (!ctx || !tot) {
    $<HTMLSpanElement>("ctx-used").textContent = "0";
    $<HTMLSpanElement>("ctx-limit").textContent = "200K";
    scaleTag.textContent = "舒适上限";
    pctEl.textContent = "0.0%";
    barFill.style.width = "0%";
    comfortTick.classList.add("hidden");
    $<HTMLElement>("meta-cache-hit").textContent = "--";
    $<HTMLSpanElement>("meta-compactions").textContent = "0 次压缩";
    $<HTMLSpanElement>("meta-latency").textContent = "等待采样";
    return;
  }

  $<HTMLSpanElement>("ctx-used").textContent = fmtTokens(ctx.projectedNextContext);
  $<HTMLSpanElement>("ctx-limit").textContent = fmtTokens(ctx.effectiveLimit);

  if (ctx.scaleMode === "comfort") {
    scaleTag.textContent = `舒适上限 · 硬上限 ${fmtTokens(ctx.contextLimit)}`;
    scaleTag.title = `当前按推荐舒适上限 ${fmtTokens(ctx.effectiveLimit)} 计算比例；超出后自动切换至真实硬上限 ${fmtTokens(ctx.contextLimit)}`;
  } else if (ctx.scaleMode === "hard") {
    scaleTag.textContent = `硬上限 · 已超 ${fmtTokens(ctx.softCompactTokens)} 舒适区`;
    scaleTag.title = `已超出 ${fmtTokens(ctx.softCompactTokens)} 舒适上限，自动切换为模型真实硬上限 ${fmtTokens(ctx.contextLimit)}`;
    scaleTag.classList.add("hard");
  } else {
    scaleTag.textContent = "自定义上限";
    scaleTag.title = `当前使用手动设置的上下文上限 ${fmtTokens(ctx.contextLimit)}`;
  }

  pctEl.textContent = `${ctx.effectiveUsagePct.toFixed(1)}%`;
  barFill.style.width = `${Math.min(100, ctx.effectiveUsagePct).toFixed(2)}%`;
  if (ctx.alertLevel !== "ok") {
    pctEl.classList.add(ctx.alertLevel);
    barFill.classList.add(ctx.alertLevel);
  }

  if (ctx.scaleMode === "hard" && ctx.comfortMarkerPct !== null) {
    comfortTick.classList.remove("hidden");
    comfortTick.style.left = `${ctx.comfortMarkerPct}%`;
    comfortTick.title = `推荐舒适上限 ${fmtTokens(ctx.softCompactTokens)} (${ctx.comfortMarkerPct}%)`;
  } else {
    comfortTick.classList.add("hidden");
  }

  const warnLeft = ctx.scaleMode === "comfort" ? 70 : snap.prefs.warnThresholdPct;
  warnTick.style.left = `${warnLeft}%`;
  warnTick.title =
    ctx.scaleMode === "comfort" ? "舒适区提醒线 70%" : `警戒线 ${snap.prefs.warnThresholdPct}%`;

  $<HTMLElement>("meta-cache-hit").textContent = `${ctx.cacheHitRatePct.toFixed(1)}%`;
  $<HTMLSpanElement>("meta-compactions").textContent =
    ctx.compactionCount > 0
      ? `${ctx.compactionCount} 次压缩 (省 ${fmtTokens(ctx.lastCompactionSavedTokens)})`
      : "0 次压缩";
  $<HTMLSpanElement>("meta-latency").textContent = formatLatencySummary(snap);
}

export function startGeneratingTick(): void {
  if (state.genTickTimer) window.clearInterval(state.genTickTimer);
  state.genTickTimer = window.setInterval(() => {
    const snap = state.snapshot;
    if (!snap || snap.activeConversation?.status !== "generating") return;
    snap.activeConversation.generatingElapsedMs += 200;
    renderStatusBadge(snap);
    $<HTMLSpanElement>("meta-latency").textContent = formatLatencySummary(snap);
  }, 200);
}
