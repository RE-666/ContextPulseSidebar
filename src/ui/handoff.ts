import type { HandoffSummaryResult, MetricsSnapshot } from "../metrics.js";
import { $, app, copyText, fmtTokens, showToast, state } from "./state.js";

export interface HandoffCallbacks {
  onSnapshotUpdate: (snap: MetricsSnapshot) => void;
  onPersistState: () => void;
}

export function syncAdvancedPanelDom(): void {
  const panel = $<HTMLDivElement>("advanced-panel");
  const btn = $<HTMLButtonElement>("btn-toggle-advanced");
  panel.classList.toggle("hidden", !state.advancedExpanded);
  btn.classList.toggle("active", state.advancedExpanded);
  btn.setAttribute("aria-expanded", String(state.advancedExpanded));
  btn.textContent = state.advancedExpanded ? "选项 ▴" : "选项 ▾";
}

export function syncCapPills(snap: MetricsSnapshot): void {
  const ctx = snap.context;
  const capBtns = document.querySelectorAll<HTMLButtonElement>("#cap-pills .cp-cap-btn");
  capBtns.forEach((btn) => {
    const capAttr = btn.dataset.cap;
    const isActive =
      Boolean(ctx) &&
      ((capAttr === "auto" && ctx!.limitSource === "auto") ||
        (capAttr !== "auto" && ctx!.limitSource !== "auto" && Number(capAttr) === ctx!.contextLimit));
    btn.classList.toggle("active", isActive);
  });
}

export function hideHandoffPreview(): void {
  state.lastHandoff = null;
  $<HTMLDivElement>("handoff-preview-box").classList.add("hidden");
}

function buildCompactCommand(): string {
  const focus = $<HTMLInputElement>("compact-focus").value.trim();
  return focus ? `/compact ${focus}` : "/compact";
}

async function fetchHandoffSummary(): Promise<HandoffSummaryResult | null> {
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
}

function showHandoffPreview(handoff: HandoffSummaryResult, extraBadge?: string): void {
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
}

export function bindHandoffEvents(cb: HandoffCallbacks): void {
  const focusEl = $<HTMLInputElement>("compact-focus");
  focusEl.value = "";
  focusEl.addEventListener("input", () => {
    cb.onPersistState();
  });

  $<HTMLButtonElement>("btn-toggle-advanced").onclick = () => {
    state.advancedExpanded = !state.advancedExpanded;
    syncAdvancedPanelDom();
    cb.onPersistState();
  };

  document.querySelectorAll<HTMLButtonElement>("#compact-presets .cp-cap-btn").forEach((btn) => {
    btn.onclick = () => {
      const preset = btn.dataset.preset || "";
      focusEl.value = preset;
      focusEl.focus();
      cb.onPersistState();
    };
  });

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
          cb.onSnapshotUpdate(res.structuredContent as unknown as MetricsSnapshot);
          showToast(
            limit ? `已将当前会话上限设为 ${fmtTokens(limit)}` : "已恢复按模型动态标尺 (Auto)",
          );
        }
      } catch {
        showToast("保存上限设置失败");
      }
    };
  });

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
              typeof newConvId === "string" && newConvId
                ? `新会话 ${newConvId.slice(0, 8)}`
                : "新会话已启动";
            state.boostUntilMs = Date.now() + 12_000;
            showHandoffPreview(handoff, idSuffix);
            showToast(
              `✨ 已开启新对话接力（${fmtTokens(handoff.originalContextTokens)} → ~${fmtTokens(handoff.estimatedTokens)} tok），请在左侧会话列表查看！`,
            );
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
}
