import type { MetricsSnapshot } from "../metrics.js";
import {
  bindAnalyticsEvents,
  renderContextChart,
  renderDetailsSummary,
  renderModelsTab,
  renderSessionsTable,
  renderStepsTable,
  syncActiveTabDom,
  syncDetailsDrawerDom,
} from "./analytics.js";
import {
  applySurfaceChrome,
  applyThemeFromContext,
  type BindingLifecycleHooks,
  extractHostConversationId,
  refreshMetrics,
  registerHostHandlers,
  renderWaitingBind,
  scheduleNextPoll,
  schedulePersistPaneState,
  syncSurfaceFromCapabilities,
} from "./binding.js";
import {
  bindHandoffEvents,
  hideHandoffPreview,
  syncAdvancedPanelDom,
  syncCapPills,
} from "./handoff.js";
import {
  renderAlert,
  renderContextCard,
  renderHeader,
  startGeneratingTick,
} from "./headerAndContext.js";
import { $, app, escapeHtml, showToast, state } from "./state.js";

function selectGlobalConversation(convId: string, toastMsg: string): void {
  state.autoFollow = false;
  state.boundConvId = convId;
  state.bindingSource = "manual";
  state.appliedPaneStateForConvId = null;
  hideHandoffPreview();
  void refreshMetrics(bindingHooks);
  showToast(toastMsg);
}

const analyticsCallbacks = {
  onSelectSession: (convId: string) =>
    selectGlobalConversation(
      convId,
      "已切换查看该会话（点击右上角「跟随全局」可恢复自动跟随）",
    ),
  onPersistState: () => schedulePersistPaneState(),
};

function render(snap: MetricsSnapshot): void {
  state.snapshot = snap;
  $<HTMLDivElement>("loading-view").classList.add("hidden");
  $<HTMLDivElement>("waiting-bind-view").classList.add("hidden");
  $<HTMLDivElement>("main-view").classList.remove("hidden");

  applySurfaceChrome();
  const conv = snap.activeConversation;
  document.title = conv?.title ? `${conv.title} — Context Pulse` : "Context Pulse";

  renderHeader(snap);
  renderAlert(snap);
  renderContextCard(snap);
  syncAdvancedPanelDom();
  syncCapPills(snap);
  renderDetailsSummary(snap);
  syncDetailsDrawerDom();

  if (state.detailsExpanded && state.activeTab === "ctx-chart") {
    renderContextChart(snap.series);
  }
  renderStepsTable(snap.series);
  renderModelsTab(snap, analyticsCallbacks);
  renderSessionsTable(snap, analyticsCallbacks.onSelectSession);
}

const bindingHooks: BindingLifecycleHooks = {
  onRender: render,
  onPaneApplied: () => {
    syncAdvancedPanelDom();
    syncDetailsDrawerDom();
    syncActiveTabDom(state.activeTab, state.snapshot);
  },
  onSurfaceChanged: () => {
    syncDetailsDrawerDom();
    syncActiveTabDom(state.activeTab, state.snapshot);
  },
  onConversationChanged: () => {
    hideHandoffPreview();
  },
};

function bindShellEvents(): void {
  $<HTMLButtonElement>("btn-refresh").onclick = () => {
    void refreshMetrics(bindingHooks);
  };

  $<HTMLButtonElement>("btn-waiting-refresh").onclick = () => {
    void refreshMetrics(bindingHooks).then(() => {
      if (state.surfaceMode === "bound" && state.bindingSource === "waiting") {
        showToast("暂未检测到当前会话新发言，发送任意消息后将自动绑定");
      }
    });
  };

  $<HTMLButtonElement>("btn-autofollow").onclick = () => {
    if (state.surfaceMode !== "global") return;
    if (state.autoFollow) {
      const currentId = state.snapshot?.activeConversation?.id || state.boundConvId;
      state.autoFollow = false;
      if (currentId) {
        state.boundConvId = currentId;
        state.bindingSource = "manual";
      }
      showToast(currentId ? `已锁定查看 #${currentId.slice(0, 8)}` : "已锁定查看当前会话");
    } else {
      state.autoFollow = true;
      state.bindingSource = "global";
      showToast("已切换为全局跟随模式（将自动跟随最新活动对话）");
    }
    void refreshMetrics(bindingHooks);
  };

  $<HTMLSelectElement>("conv-select").onchange = (e) => {
    if (state.surfaceMode !== "global") return;
    const id = (e.target as HTMLSelectElement).value;
    if (!id) return;
    selectGlobalConversation(id, "已切换查看所选会话");
  };

  window.addEventListener("resize", () => {
    if (state.resizeTimer) window.clearTimeout(state.resizeTimer);
    state.resizeTimer = window.setTimeout(() => {
      if (state.snapshot && state.detailsExpanded && state.activeTab === "ctx-chart") {
        renderContextChart(state.snapshot.series);
      }
    }, 100);
  });
}

async function init(): Promise<void> {
  state.paneOpenedAtMs = Date.now();
  bindShellEvents();
  bindHandoffEvents({
    onSnapshotUpdate: render,
    onPersistState: () => schedulePersistPaneState(),
  });
  bindAnalyticsEvents(analyticsCallbacks);
  startGeneratingTick();
  registerHostHandlers(bindingHooks);

  await app.connect();
  applyThemeFromContext();
  syncSurfaceFromCapabilities(bindingHooks);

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
    await refreshMetrics(bindingHooks);
  }
  scheduleNextPoll(bindingHooks);
}

init().catch((err) => {
  $<HTMLDivElement>("loading-view").innerHTML =
    `<div style="color:var(--danger);padding:16px">初始化失败: ${escapeHtml(String(err))}</div>`;
});
