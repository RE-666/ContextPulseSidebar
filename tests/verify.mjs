import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

async function startMockLsServer(records) {
  const server = createServer((req, res) => {
    let body = "";
    req.setEncoding("utf-8");
    req.on("data", (c) => {
      body += c;
    });
    req.on("end", () => {
      if (req.headers["x-antigravity-csrf-token"] !== "test-csrf") {
        res.statusCode = 403;
        res.end("{}");
        return;
      }
      res.setHeader("Content-Type", "application/json");
      if (req.url === "/product.v1.ConversationService/GetConversation") {
        const parsed = body ? JSON.parse(body) : {};
        const rec = records.find((r) => r.id === parsed.conversationId);
        if (!rec) {
          res.statusCode = 404;
          res.end("{}");
          return;
        }
        res.end(JSON.stringify(rec));
        return;
      }
      if (req.url === "/product.v1.ConversationService/ListConversations") {
        res.end(JSON.stringify({ conversations: records }));
        return;
      }
      res.statusCode = 404;
      res.end("{}");
    });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  return {
    address: `127.0.0.1:${addr.port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, "..");

async function testMetricsAndRealTranscript() {
  // Dynamically import compiled metrics via esbuild or ts? Let's test via a quick esbuild bundle or import from src via node?
  // Wait: Node 26 supports stripping types or we can bundle a temp helper or test parseTranscript via server/dist.
  // Actually let's check if Node runs .ts directly or use esbuild in test. Using esbuild to import metrics cleanly:
  const esbuild = await import("esbuild");
  const tmp = mkdtempSync(join(tmpdir(), "cp-test-"));
  const bundledMetrics = join(tmp, "metrics.mjs");
  await esbuild.build({
    entryPoints: [join(rootDir, "src", "metrics.ts")],
    outfile: bundledMetrics,
    bundle: true,
    platform: "node",
    target: "node20",
    format: "esm",
  });

  const { buildHandoffPrompt, getMetricsSnapshot, loadPrefs, parseTranscript, resolveModelInfo, savePrefs } = await import(
    new URL(`file:///${bundledMetrics.replace(/\\/g, "/")}`).href
  );

  // 1A: Verify parsing real Antigravity transcript if present
  const realTranscript = join(
    homedir(),
    ".gemini",
    "antigravity",
    "brain",
    "93c83846-9e1f-4264-bd8a-905415c8ac80",
    ".system_generated",
    "logs",
    "transcript.jsonl",
  );
  if (existsSync(realTranscript)) {
    const parsedReal = parseTranscript("93c83846-9e1f-4264-bd8a-905415c8ac80", realTranscript);
    assert.ok(parsedReal, "real transcript should parse");
    assert.ok(parsedReal.invocations.length > 0, "real transcript has planner invocations");
    const last = parsedReal.invocations[parsedReal.invocations.length - 1];
    assert.ok(last.promptTokens > 0, "promptTokens > 0 on real transcript");
    console.log(
      `[Test 1A] Real transcript ok: ${parsedReal.invocations.length} invocations, last ctx=${last.totalContextAfter}, cacheHit=${last.cacheHitRatePct}%`,
    );
  }

  // 1B: Synthetic compaction + hook precision override test
  const fakeAppData = join(tmp, "appdata");
  const convId = "11111111-2222-3333-4444-555555555555";
  const logDir = join(fakeAppData, "brain", convId, ".system_generated", "logs");
  mkdirSync(logDir, { recursive: true });
  const tPath = join(logDir, "transcript.jsonl");

  const lines = [
    {
      step_index: 0,
      source: "USER_EXPLICIT",
      type: "USER_INPUT",
      status: "DONE",
      created_at: "2026-12-13T10:00:00Z",
      content: "<USER_REQUEST>\nTest compaction and speed\n</USER_REQUEST>",
    },
    {
      step_index: 1,
      source: "MODEL",
      type: "PLANNER_RESPONSE",
      status: "DONE",
      created_at: "2026-12-13T10:00:01Z",
      model: "gemini-4-neon-high",
      input_tokens: 20000,
      cache_read_tokens: 100000,
      output_tokens: 400,
      tool_calls: [{ name: "run_command" }],
    },
    {
      step_index: 2,
      source: "MODEL",
      type: "GENERIC",
      status: "DONE",
      created_at: "2026-12-13T10:00:05Z",
      content: "ok",
    },
    {
      step_index: 3,
      source: "MODEL",
      type: "PLANNER_RESPONSE",
      status: "DONE",
      created_at: "2026-12-13T10:00:10Z",
      model: "claude-opus-5-5-high",
      input_tokens: 5000,
      cache_read_tokens: 20000,
      output_tokens: 600,
      tool_calls: [{ name: "invoke_subagent", args: { Role: "Verifier", TypeName: "research" } }],
    },
    {
      step_index: 4,
      source: "MODEL",
      type: "GENERIC",
      status: "DONE",
      created_at: "2026-12-13T10:00:11Z",
      content: "Launched subagent conversationId: 99999999-8888-7777-6666-555555555555",
    },
  ];
  writeFileSync(tPath, lines.map((x) => JSON.stringify(x)).join("\n") + "\n", "utf-8");

  // Child subagent transcript using a 3rd model
  const childId = "99999999-8888-7777-6666-555555555555";
  const childLogDir = join(fakeAppData, "brain", childId, ".system_generated", "logs");
  mkdirSync(childLogDir, { recursive: true });
  writeFileSync(
    join(childLogDir, "transcript.jsonl"),
    [
      {
        step_index: 0,
        source: "USER_EXPLICIT",
        type: "USER_INPUT",
        status: "DONE",
        created_at: "2026-12-13T10:00:11Z",
        content: "Verify module",
      },
      {
        step_index: 1,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        status: "DONE",
        created_at: "2026-12-13T10:00:12Z",
        model: "gemini-4-flash",
        input_tokens: 1200,
        cache_read_tokens: 800,
        output_tokens: 300,
        tool_calls: [],
      },
    ]
      .map((x) => JSON.stringify(x))
      .join("\n") + "\n",
    "utf-8",
  );

  const pluginData = join(tmp, "plugindata");
  mkdirSync(join(pluginData, "telemetry"), { recursive: true });
  writeFileSync(
    join(pluginData, "telemetry", `${convId}.jsonl`),
    JSON.stringify({
      stepIndex: 3,
      durationMs: 3000,
      preMs: 1000,
      postMs: 4000,
      outputTokens: 600,
    }) + "\n",
    "utf-8",
  );

  const snap = getMetricsSnapshot({
    conversationId: convId,
    autoFollow: false,
    pluginDataDir: pluginData,
    appDataDir: fakeAppData,
  });

  assert.equal(snap.activeConversation?.id, convId);
  assert.equal(snap.activeConversation?.title, "Test compaction and speed");
  assert.equal(snap.context?.promptTokens, 25000);
  assert.equal(snap.context?.cacheHitRatePct, 80);
  assert.equal(snap.context?.compactionCount, 1);
  assert.equal(snap.context?.lastCompactionSavedTokens, 95000);
  assert.equal(snap.context?.empiricalCompactAt, 120000);
  assert.equal(snap.series[0]?.deltaContextTokens, 120400, "first step delta equals totalContextAfter");
  assert.equal(snap.series[1]?.deltaContextTokens, 25600 - 120400, "compaction step records negative delta");
  assert.ok(["warm", "cooling", "cold"].includes(snap.context?.cacheWarmth));
  assert.ok(snap.totals?.estimatedCostUsd > 0);
  assert.ok(snap.totals?.cacheSavingsUsd > 0);
  assert.equal(snap.speed?.currentPrecision, "hook");
  assert.equal(snap.speed?.currentTps, 200);
  assert.equal(snap.speed?.transcriptSampleCount, 1);
  assert.equal(snap.speed?.hookSampleCount, 1);

  // 1B-2: Gemini 4 Neon 512K calibration, (XHigh) label, dynamic comfort->hard->custom scale, & prefs v2 backup
  const neonHigh = resolveModelInfo("gemini-4-neon-high");
  assert.equal(neonHigh.defaultContextLimit, 512_000, "gemini-4-neon-high calibrated to 512K");
  assert.equal(neonHigh.label, "Gemini 4 Neon (High)");
  const neonXHigh = resolveModelInfo("gemini-4-neon-xhigh");
  assert.equal(neonXHigh.defaultContextLimit, 512_000, "gemini-4-neon-xhigh calibrated to 512K");
  assert.equal(neonXHigh.label, "Gemini 4 Neon (XHigh)");

  const scaleAppData = join(tmp, "scaleappdata");
  const writeNeonTranscript = (cid, ctxTokensList) => {
    const dir = join(scaleAppData, "brain", cid, ".system_generated", "logs");
    mkdirSync(dir, { recursive: true });
    const rows = [
      {
        step_index: 0,
        source: "USER_EXPLICIT",
        type: "USER_INPUT",
        content: "<USER_REQUEST>\nScale test\n</USER_REQUEST>",
      },
      ...ctxTokensList.map((toks, idx) => ({
        step_index: idx + 1,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        model: "gemini-4-neon-xhigh",
        input_tokens: Math.max(0, toks - 100),
        cache_read_tokens: 0,
        output_tokens: 100,
      })),
    ];
    writeFileSync(join(dir, "transcript.jsonl"), rows.map((r) => JSON.stringify(r)).join("\n") + "\n", "utf-8");
  };

  const comfortOkId = "11111111-aaaa-0000-0000-000000000001";
  writeNeonTranscript(comfortOkId, [50_000, 100_000]);
  const comfortOkSnap = getMetricsSnapshot({
    conversationId: comfortOkId,
    autoFollow: false,
    pluginDataDir: pluginData,
    appDataDir: scaleAppData,
  });
  assert.equal(comfortOkSnap.context?.scaleMode, "comfort");
  assert.equal(comfortOkSnap.context?.effectiveLimit, 200_000);
  assert.equal(comfortOkSnap.context?.effectiveUsagePct, 50);
  assert.equal(comfortOkSnap.context?.comfortMarkerPct, null);
  assert.equal(comfortOkSnap.context?.alertLevel, "ok");
  assert.equal(comfortOkSnap.series[1]?.deltaContextTokens, 50_000);

  const comfortWarnId = "11111111-aaaa-0000-0000-000000000002";
  writeNeonTranscript(comfortWarnId, [150_000]);
  const comfortWarnSnap = getMetricsSnapshot({
    conversationId: comfortWarnId,
    autoFollow: false,
    pluginDataDir: pluginData,
    appDataDir: scaleAppData,
  });
  assert.equal(comfortWarnSnap.context?.scaleMode, "comfort");
  assert.equal(comfortWarnSnap.context?.effectiveUsagePct, 75);
  assert.equal(comfortWarnSnap.context?.alertLevel, "warn");

  const hardWarnId = "11111111-aaaa-0000-0000-000000000003";
  writeNeonTranscript(hardWarnId, [256_000]);
  const hardWarnSnap = getMetricsSnapshot({
    conversationId: hardWarnId,
    autoFollow: false,
    pluginDataDir: pluginData,
    appDataDir: scaleAppData,
  });
  assert.equal(hardWarnSnap.context?.scaleMode, "hard");
  assert.equal(hardWarnSnap.context?.effectiveLimit, 512_000);
  assert.equal(hardWarnSnap.context?.effectiveUsagePct, 50);
  assert.equal(hardWarnSnap.context?.comfortMarkerPct, 39.1);
  assert.equal(hardWarnSnap.context?.alertLevel, "warn");
  assert.equal(hardWarnSnap.context?.fullnessLabel, "超出舒适区");

  const hardCritId = "11111111-aaaa-0000-0000-000000000004";
  writeNeonTranscript(hardCritId, [450_000]);
  const hardCritSnap = getMetricsSnapshot({
    conversationId: hardCritId,
    autoFollow: false,
    pluginDataDir: pluginData,
    appDataDir: scaleAppData,
  });
  assert.equal(hardCritSnap.context?.scaleMode, "hard");
  assert.equal(hardCritSnap.context?.alertLevel, "critical");
  assert.equal(hardCritSnap.context?.fullnessLabel, "即将满载");

  // Legacy v1 prefs.json backup on migration + custom limit scaleMode
  const migPluginData = join(tmp, "migplugindata");
  mkdirSync(migPluginData, { recursive: true });
  writeFileSync(
    join(migPluginData, "prefs.json"),
    JSON.stringify({
      globalContextLimit: null,
      perConversationLimit: { [hardWarnId]: 400_000 },
    }),
    "utf-8",
  );
  const loadedMigPrefs = loadPrefs(migPluginData);
  savePrefs(migPluginData, loadedMigPrefs);
  const backupFiles = readdirSync(join(migPluginData, "backups")).filter((f) =>
    f.startsWith("prefs-v1-"),
  );
  assert.equal(backupFiles.length, 1, "creates v1 prefs backup before upgrading to schemaVersion 2");
  const upgradedPrefs = JSON.parse(readFileSync(join(migPluginData, "prefs.json"), "utf-8"));
  assert.equal(upgradedPrefs.schemaVersion, 2);

  const customScaleSnap = getMetricsSnapshot({
    conversationId: hardWarnId,
    autoFollow: false,
    pluginDataDir: migPluginData,
    appDataDir: scaleAppData,
  });
  assert.equal(customScaleSnap.context?.scaleMode, "custom");
  assert.equal(customScaleSnap.context?.effectiveLimit, 400_000);
  assert.equal(customScaleSnap.context?.comfortMarkerPct, null);

  // Multi-model bottleneck hard limit: Neon (512K) + Hydrogen (1M) stays locked at 512K even when last step is Hydrogen
  const dualModelId = "11111111-aaaa-0000-0000-000000000005";
  const dualModelDir = join(scaleAppData, "brain", dualModelId, ".system_generated", "logs");
  mkdirSync(dualModelDir, { recursive: true });
  writeFileSync(
    join(dualModelDir, "transcript.jsonl"),
    [
      {
        step_index: 0,
        source: "USER_EXPLICIT",
        type: "USER_INPUT",
        content: "<USER_REQUEST>\nDual model bottleneck test\n</USER_REQUEST>",
      },
      {
        step_index: 1,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        model: "gemini-4-neon-high",
        input_tokens: 79_900,
        cache_read_tokens: 0,
        output_tokens: 100,
      },
      {
        step_index: 2,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        model: "gemini-4-hydrogen-high",
        input_tokens: 119_900,
        cache_read_tokens: 0,
        output_tokens: 100,
      },
    ]
      .map((r) => JSON.stringify(r))
      .join("\n") + "\n",
    "utf-8",
  );
  const dualSnap = getMetricsSnapshot({
    conversationId: dualModelId,
    autoFollow: false,
    pluginDataDir: pluginData,
    appDataDir: scaleAppData,
  });
  assert.equal(dualSnap.activeConversation?.model, "gemini-4-hydrogen-high");
  assert.equal(dualSnap.context?.contextLimit, 512_000, "multi-model conversation uses 512K bottleneck hard limit");
  assert.equal(dualSnap.context?.scaleMode, "comfort");
  assert.equal(dualSnap.context?.effectiveLimit, 200_000);
  const dualSummary = dualSnap.conversations.find((c) => c.id === dualModelId);
  assert.equal(dualSummary?.contextLimit, 512_000, "conversation summary also uses 512K bottleneck hard limit");

  // Pure Hydrogen conversation keeps native 1M limit
  const pureHydrogenId = "11111111-aaaa-0000-0000-000000000006";
  const pureHydrogenDir = join(scaleAppData, "brain", pureHydrogenId, ".system_generated", "logs");
  mkdirSync(pureHydrogenDir, { recursive: true });
  writeFileSync(
    join(pureHydrogenDir, "transcript.jsonl"),
    [
      {
        step_index: 0,
        source: "USER_EXPLICIT",
        type: "USER_INPUT",
        content: "<USER_REQUEST>\nPure hydrogen test\n</USER_REQUEST>",
      },
      {
        step_index: 1,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        model: "gemini-4-hydrogen-high",
        input_tokens: 119_900,
        cache_read_tokens: 0,
        output_tokens: 100,
      },
    ]
      .map((r) => JSON.stringify(r))
      .join("\n") + "\n",
    "utf-8",
  );
  const pureHydrogenSnap = getMetricsSnapshot({
    conversationId: pureHydrogenId,
    autoFollow: false,
    pluginDataDir: pluginData,
    appDataDir: scaleAppData,
  });
  assert.equal(pureHydrogenSnap.context?.contextLimit, 1_000_000, "pure hydrogen conversation keeps 1M hard limit");

  // Multi-model collaboration assertions
  assert.ok(snap.models, "models breakdown present");
  assert.equal(snap.models.distinctModels, 3);
  assert.equal(snap.models.switchCount, 1);
  assert.equal(snap.models.segments.length, 2);
  assert.equal(snap.models.subagents.length, 1);
  assert.equal(snap.models.subagents[0].id, childId);
  assert.ok(snap.models.global.length >= 3);
  const claudeItem = snap.models.conversation.find((m) => m.model === "claude-opus-5-5-high");
  assert.ok(claudeItem, "claude-opus-5-5-high present in conversation models");
  assert.equal(claudeItem.label, "Claude Opus 5.5 (High)");
  assert.equal(claudeItem.calls, 1);
  assert.ok(claudeItem.callsPct > 0 && claudeItem.costUsd > 0);
  const flashItem = snap.models.conversation.find((m) => m.model === "gemini-4-flash");
  assert.ok(flashItem && flashItem.subagentCalls === 1 && flashItem.mainCalls === 0);

  // Test 1C: Local handoff summary generation
  const handoff = buildHandoffPrompt({
    conversationId: convId,
    focus: "保留多模型测试结论",
    pluginDataDir: pluginData,
    appDataDir: fakeAppData,
  });
  assert.ok(handoff, "handoff summary should be generated");
  assert.ok(handoff.prompt.includes("Test compaction and speed"), "includes original goal");
  assert.ok(handoff.prompt.includes("保留多模型测试结论"), "includes user focus");
  assert.ok(handoff.estimatedTokens > 0 && handoff.estimatedTokens < handoff.originalContextTokens);

  // 1C-2: Subagent excluded from autoFollow & dropdown, parent selected instead
  writeFileSync(
    join(childLogDir, "transcript.jsonl"),
    readFileSync(join(childLogDir, "transcript.jsonl"), "utf-8"),
    "utf-8",
  );
  // Make child conversation the latest in live_state; autoFollow should resolve back to parent convId!
  writeFileSync(
    join(pluginData, "live_state.json"),
    JSON.stringify({
      activeConversationId: childId,
      updatedAtMs: Date.now(),
      conversations: {
        [childId]: {
          status: "generating",
          generatingStartedAtMs: Date.now(),
          updatedAtMs: Date.now(),
        },
      },
    }),
    "utf-8",
  );
  const autoFollowSnap = getMetricsSnapshot({
    autoFollow: true,
    pluginDataDir: pluginData,
    appDataDir: fakeAppData,
  });
  assert.equal(autoFollowSnap.activeConversation?.id, convId, "autoFollow resolves child back to parent");
  assert.ok(
    !autoFollowSnap.conversations.some((c) => c.id.toLowerCase() === childId),
    "subagent excluded from conversation dropdown",
  );

  // 1D: Brand-new bound conversation without transcript returns stub instead of falling back to another conversation
  const brandNewConvId = "deadbeef-1111-2222-3333-444444444444";
  const stubSnap = getMetricsSnapshot({
    conversationId: brandNewConvId,
    autoFollow: false,
    bindingSource: "explicit",
    pluginDataDir: pluginData,
    appDataDir: fakeAppData,
  });
  assert.equal(stubSnap.activeConversation?.id, brandNewConvId);
  assert.equal(stubSnap.boundConversationId, brandNewConvId);
  assert.equal(stubSnap.bindingSource, "explicit");
  assert.equal(stubSnap.totals?.invocationCount, 0);

  // 1E: Explicit conversationId beyond top 25 transcripts is still found
  const manyAppData = join(tmp, "manyappdata");
  const targetOldId = "00000000-0000-0000-0000-000000000001";
  for (let i = 0; i < 30; i++) {
    const cid = i === 0 ? targetOldId : `00000000-0000-0000-0000-${String(i + 10).padStart(12, "0")}`;
    const cDir = join(manyAppData, "brain", cid, ".system_generated", "logs");
    mkdirSync(cDir, { recursive: true });
    const tp = join(cDir, "transcript.jsonl");
    writeFileSync(
      tp,
      [
        {
          step_index: 0,
          source: "USER_EXPLICIT",
          type: "USER_INPUT",
          content: i === 0 ? "<USER_REQUEST>\n# 上下文压缩接力摘要（来自 Context Pulse）\n\n## 原始任务目标\nOld Goal Title\n</USER_REQUEST>" : `Conv ${i}`,
        },
        {
          step_index: 1,
          source: "MODEL",
          type: "PLANNER_RESPONSE",
          model: "gemini-4-neon-high",
          input_tokens: 1000,
          cache_read_tokens: 0,
          output_tokens: 50,
        },
      ]
        .map((x) => JSON.stringify(x))
        .join("\n") + "\n",
      "utf-8",
    );
  }
  const oldSnap = getMetricsSnapshot({
    conversationId: targetOldId,
    autoFollow: false,
    pluginDataDir: pluginData,
    appDataDir: manyAppData,
  });
  assert.equal(oldSnap.activeConversation?.id, targetOldId, "finds explicit conv beyond top 25");
  assert.equal(oldSnap.activeConversation?.title, "[接力] Old Goal Title", "cleans handoff title");

  const overrideSnap = getMetricsSnapshot({
    conversationId: convId,
    autoFollow: false,
    pluginDataDir: pluginData,
    appDataDir: fakeAppData,
    titleOverrides: { [convId.toLowerCase()]: "Synced LS Title" },
  });
  assert.equal(overrideSnap.activeConversation?.title, "Synced LS Title", "titleOverrides updates active title");
  const overrideItem = overrideSnap.conversations.find((c) => c.id === convId);
  assert.equal(overrideItem?.title, "Synced LS Title", "titleOverrides updates conversations list title");

  // Leading slash-command prefix stripping on transcript fallback title
  const slashConvId = "22223333-4444-5555-6666-777788889999";
  const slashPath = join(tmp, "slash-transcript.jsonl");
  writeFileSync(
    slashPath,
    JSON.stringify({
      step_index: 0,
      source: "USER_EXPLICIT",
      type: "USER_INPUT",
      content: "<USER_REQUEST>\n/grill-me 实现标题同步\n</USER_REQUEST>",
    }) + "\n",
    "utf-8",
  );
  const slashParsed = parseTranscript(slashConvId, slashPath);
  assert.equal(slashParsed?.title, "实现标题同步", "strips leading slash command from fallback title");

  // 1F: waitForBind ignores older running convs and subagents, matches only top-level turn >= openedAtMs
  const tOpen = Date.now();
  writeFileSync(
    join(pluginData, "live_state.json"),
    JSON.stringify({
      activeConversationId: convId,
      updatedAtMs: tOpen,
      conversations: {
        [convId]: {
          status: "generating",
          generatingStartedAtMs: tOpen - 5000,
          lastTurnStartedAtMs: tOpen - 5000,
          updatedAtMs: tOpen - 2000,
        },
        [childId]: {
          status: "generating",
          generatingStartedAtMs: tOpen + 1000,
          lastTurnStartedAtMs: tOpen + 1000,
          updatedAtMs: tOpen + 1000,
        },
      },
    }),
    "utf-8",
  );
  const waitBefore = getMetricsSnapshot({
    waitForBind: true,
    openedAtMs: tOpen,
    autoFollow: false,
    pluginDataDir: pluginData,
    appDataDir: fakeAppData,
  });
  assert.equal(waitBefore.bindingSource, "waiting", "ignores older turn & child subagent");
  assert.equal(waitBefore.boundConversationId, null);
  assert.equal(waitBefore.activeConversation, null);

  writeFileSync(
    join(pluginData, "live_state.json"),
    JSON.stringify({
      activeConversationId: convId,
      updatedAtMs: tOpen + 500,
      conversations: {
        [convId]: {
          status: "generating",
          generatingStartedAtMs: tOpen + 500,
          lastTurnStartedAtMs: tOpen + 500,
          updatedAtMs: tOpen + 500,
        },
      },
    }),
    "utf-8",
  );
  const waitMatched = getMetricsSnapshot({
    waitForBind: true,
    openedAtMs: tOpen,
    autoFollow: false,
    pluginDataDir: pluginData,
    appDataDir: fakeAppData,
  });
  assert.equal(waitMatched.bindingSource, "provisional-hook", "resolves top-level turn started >= openedAtMs");
  assert.equal(waitMatched.boundConversationId, convId);
  assert.equal(waitMatched.activeConversation?.id, convId);

  rmSync(tmp, { recursive: true, force: true });
  console.log("[Test 1B/1C/1D/1E/1F] Synthetic compaction + hook telemetry + multi-model + handoff + isolation + waitForBind passed.");
}

async function testHooksIntegration() {
  const tmp = mkdtempSync(join(tmpdir(), "cp-hook-"));
  const hookPath = join(rootDir, "dist", "hook.mjs");
  const convId = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
  const tPath = join(tmp, "transcript.jsonl");
  const mockLs = await startMockLsServer([
    {
      id: convId,
      annotations: { title: "Mock Hook Synced Title" },
      state: { summary: "raw prompt" },
    },
  ]);

  try {
    const runHookRaw = (payload) =>
      new Promise((resolve, reject) => {
        const child = spawn("node", [hookPath], {
          stdio: ["pipe", "pipe", "pipe"],
          env: {
            ...process.env,
            PLUGIN_DATA: tmp,
            ANTIGRAVITY_LS_ADDRESS: mockLs.address,
            ANTIGRAVITY_CSRF_TOKEN: "test-csrf",
          },
        });
        let stdout = "";
        let stderr = "";
        child.stdout.setEncoding("utf-8");
        child.stderr.setEncoding("utf-8");
        child.stdout.on("data", (d) => {
          stdout += d;
        });
        child.stderr.on("data", (d) => {
          stderr += d;
        });
        child.on("error", reject);
        child.on("close", (status) => {
          resolve({ status, stdout, stderr });
        });
        child.stdin.end(JSON.stringify(payload));
      });

    const runHook = async (payload) => {
      const res = await runHookRaw(payload);
      assert.equal(res.status, 0, `hook exited non-zero: ${res.stderr}`);
      assert.equal(res.stdout.trim(), "{}", `hook stdout must be strictly '{}', got: ${res.stdout}`);
    };

    await runHook({
      conversationId: convId,
      transcriptPath: tPath,
      modelName: "gemini-4-neon-high",
      hookEventName: "SessionStart",
    });
    let live = JSON.parse(readFileSync(join(tmp, "live_state.json"), "utf-8"));
    assert.equal(live.conversations[convId].status, "idle");
    assert.equal(live.conversations[convId].title, "Mock Hook Synced Title");

    await runHook({
      conversationId: convId,
      transcriptPath: tPath,
      modelName: "gemini-4-neon-high",
      hookEventName: "PreInvocation",
      invocationNum: 0,
      initialNumSteps: 1,
    });
    live = JSON.parse(readFileSync(join(tmp, "live_state.json"), "utf-8"));
    assert.equal(live.conversations[convId].status, "generating");
    assert.equal(live.conversations[convId].title, "Mock Hook Synced Title");

  // Simulate transcript step written by model before PostInvocation
  writeFileSync(
    tPath,
    JSON.stringify({
      step_index: 1,
      source: "MODEL",
      type: "PLANNER_RESPONSE",
      model: "gemini-4-neon-high",
      input_tokens: 1000,
      cache_read_tokens: 4000,
      output_tokens: 250,
    }) + "\n",
    "utf-8",
  );

  await new Promise((r) => setTimeout(r, 35));
  await runHook({
    conversationId: convId,
    transcriptPath: tPath,
    modelName: "gemini-4-neon-high",
    hookEventName: "PostInvocation",
    invocationNum: 0,
    initialNumSteps: 1,
  });
  live = JSON.parse(readFileSync(join(tmp, "live_state.json"), "utf-8"));
  assert.equal(live.conversations[convId].status, "tools");

  const telPath = join(tmp, "telemetry", `${convId}.jsonl`);
  assert.ok(existsSync(telPath), "telemetry jsonl should be created");
  const telLines = readFileSync(telPath, "utf-8").trim().split(/\r?\n/);
  assert.equal(telLines.length, 1);
  const entry = JSON.parse(telLines[0]);
  assert.equal(entry.stepIndex, 1);
  assert.equal(entry.outputTokens, 250);
  assert.ok(entry.durationMs >= 20, `expected durationMs >= 20, got ${entry.durationMs}`);

  await runHook({
    conversationId: convId,
    transcriptPath: tPath,
    modelName: "gemini-4-neon-high",
    hookEventName: "Stop",
    terminationReason: "NO_TOOL_CALL",
  });
  live = JSON.parse(readFileSync(join(tmp, "live_state.json"), "utf-8"));
  assert.equal(live.conversations[convId].status, "idle");

  // PreToolUse auto-binding injection tests
  const preCallMcp = spawnSync("node", [hookPath], {
    input: JSON.stringify({
      conversationId: convId,
      hookEventName: "PreToolUse",
      toolCall: {
        id: "t1",
        name: "call_mcp_tool",
        args: { ServerName: "context-pulse_monitor", ToolName: "open_context_pulse", Arguments: {} },
      },
    }),
    encoding: "utf-8",
    env: { ...process.env, PLUGIN_DATA: tmp },
  });
  assert.equal(preCallMcp.status, 0);
  const preOut1 = JSON.parse(preCallMcp.stdout.trim());
  assert.equal(preOut1.decision, "allow");
  assert.equal(preOut1.overwrite.Arguments.conversation_id, convId);

  const preDirect = spawnSync("node", [hookPath], {
    input: JSON.stringify({
      conversationId: convId,
      hookEventName: "PreToolUse",
      toolCall: { id: "t2", name: "open_context_pulse", args: {} },
    }),
    encoding: "utf-8",
    env: { ...process.env, PLUGIN_DATA: tmp },
  });
  assert.equal(preDirect.status, 0);
  const preOut2 = JSON.parse(preDirect.stdout.trim());
  assert.equal(preOut2.decision, "allow");
  assert.equal(preOut2.overwrite.conversation_id, convId);

  const preAlreadySet = spawnSync("node", [hookPath], {
    input: JSON.stringify({
      conversationId: convId,
      hookEventName: "PreToolUse",
      toolCall: {
        id: "t3",
        name: "open_context_pulse",
        args: { conversation_id: "custom-id-123" },
      },
    }),
    encoding: "utf-8",
    env: { ...process.env, PLUGIN_DATA: tmp },
  });
  assert.equal(preAlreadySet.status, 0);
  assert.equal(preAlreadySet.stdout.trim(), "{}");

  // PreInvocation smart one-shot rebind injection when pending_bind.json heartbeat is fresh
  writeFileSync(
    join(tmp, "pending_bind.json"),
    JSON.stringify({
      openedAtMs: Date.now() - 1000,
      heartbeatAtMs: Date.now(),
      dispatchedConvIds: {},
    }),
    "utf-8",
  );
  const injectRes1 = await runHookRaw({
    conversationId: convId,
    transcriptPath: tPath,
    modelName: "gemini-4-neon-high",
    hookEventName: "PreInvocation",
    invocationNum: 0,
    initialNumSteps: 2,
  });
  assert.equal(injectRes1.status, 0);
  const injectJson1 = JSON.parse(injectRes1.stdout.trim());
  assert.deepEqual(Object.keys(injectJson1), ["injectSteps"], "strict protojson keys only");
  assert.equal(injectJson1.injectSteps.length, 1);
  const sysText = injectJson1.injectSteps[0]?.systemMessage?.systemMessage;
  assert.equal(typeof sysText, "string");
  assert.ok(sysText.includes("open_context_pulse") && sysText.includes(convId));

  // invocationNum > 0 must not inject
  const injectResFollow = await runHookRaw({
    conversationId: convId,
    transcriptPath: tPath,
    modelName: "gemini-4-neon-high",
    hookEventName: "PreInvocation",
    invocationNum: 1,
    initialNumSteps: 2,
  });
  assert.equal(injectResFollow.status, 0);
  assert.equal(injectResFollow.stdout.trim(), "{}");

  // Duplicate invocationNum === 0 within dedup window must not inject again
  const injectResDup = await runHookRaw({
    conversationId: convId,
    transcriptPath: tPath,
    modelName: "gemini-4-neon-high",
    hookEventName: "PreInvocation",
    invocationNum: 0,
    initialNumSteps: 3,
  });
  assert.equal(injectResDup.status, 0);
  assert.equal(injectResDup.stdout.trim(), "{}");

  // Stale heartbeat must not inject
  const otherConvId = "bbbbcccc-1111-2222-3333-444444444444";
  writeFileSync(
    join(tmp, "pending_bind.json"),
    JSON.stringify({
      openedAtMs: Date.now() - 30_000,
      heartbeatAtMs: Date.now() - 20_000,
      dispatchedConvIds: {},
    }),
    "utf-8",
  );
  const injectResStale = await runHookRaw({
    conversationId: otherConvId,
    transcriptPath: tPath,
    modelName: "gemini-4-neon-high",
    hookEventName: "PreInvocation",
    invocationNum: 0,
    initialNumSteps: 0,
  });
  assert.equal(injectResStale.status, 0);
  assert.equal(injectResStale.stdout.trim(), "{}");
  } finally {
    await mockLs.close();
    rmSync(tmp, { recursive: true, force: true });
  }
  console.log("[Test 2] Hook lifecycle + PreToolUse auto-binding integration passed.");
}

async function testMcpServerE2E() {
  const tmp = mkdtempSync(join(tmpdir(), "cp-mcp-"));
  const serverPath = join(rootDir, "dist", "server.mjs");
  const convA = "aaaa1111-0000-0000-0000-000000000001";
  const convB = "bbbb2222-0000-0000-0000-000000000002";
  const mockLs = await startMockLsServer([
    {
      id: convA,
      annotations: { title: "Synced Title A" },
      state: { summary: "ignored" },
    },
    {
      id: convB,
      annotations: {},
      state: { summary: "Auto Summary B" },
    },
  ]);

  const proc = spawn("node", [serverPath], {
    stdio: ["pipe", "pipe", "pipe"],
    env: {
      ...process.env,
      PLUGIN_DATA: tmp,
      ANTIGRAVITY_LS_ADDRESS: mockLs.address,
      ANTIGRAVITY_CSRF_TOKEN: "test-csrf",
    },
  });

  let stdoutBuf = "";
  const pending = new Map();

  proc.stdout.setEncoding("utf-8");
  proc.stdout.on("data", (chunk) => {
    stdoutBuf += chunk;
    const lines = stdoutBuf.split(/\r?\n/);
    stdoutBuf = lines.pop() || "";
    for (const line of lines) {
      if (!line.trim()) continue;
      const msg = JSON.parse(line);
      if (msg.id !== undefined && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    }
  });

  let nextId = 1;
  const rpc = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
      setTimeout(() => {
        if (pending.has(id)) {
          pending.delete(id);
          reject(new Error(`RPC timeout for ${method}`));
        }
      }, 5000);
    });

  const notify = (method, params = {}) => {
    proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
  };

  try {
    const initRes = await rpc("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "verify-harness", version: "1.0.0" },
    });
    assert.equal(initRes.serverInfo.name, "context-pulse");
    assert.ok(initRes.capabilities.tools);
    assert.ok(initRes.capabilities.resources);
    notify("notifications/initialized", {});

    const toolsRes = await rpc("tools/list", {});
    const toolMap = new Map(toolsRes.tools.map((t) => [t.name, t]));
    assert.ok(toolMap.has("open_context_pulse"));
    assert.ok(toolMap.has("get_context_metrics"));
    assert.ok(toolMap.has("set_context_preferences"));
    assert.ok(toolMap.has("get_context_summary"));

    const openTool = toolMap.get("open_context_pulse");
    assert.equal(openTool._meta?.ui?.resourceUri, "ui://context-pulse/app.html");
    const entrypoints = openTool._meta?.["com.google.antigravity/ui"]?.entrypoints || [];
    assert.ok(entrypoints.some((e) => e.type === "aux_pane"));
    assert.ok(entrypoints.some((e) => e.type === "global"));
    assert.equal(openTool.annotations?.readOnlyHint, true);
    assert.equal(toolMap.get("get_context_metrics").annotations?.readOnlyHint, true);
    assert.equal(toolMap.get("build_handoff_prompt").annotations?.readOnlyHint, true);
    assert.equal(toolMap.get("get_context_summary").annotations?.readOnlyHint, true);
    assert.equal(toolMap.get("set_context_preferences").annotations?.readOnlyHint, false);

    assert.deepEqual(toolMap.get("get_context_metrics")._meta?.ui?.visibility, ["app"]);
    assert.deepEqual(toolMap.get("set_context_preferences")._meta?.ui?.visibility, ["app"]);
    assert.deepEqual(toolMap.get("build_handoff_prompt")._meta?.ui?.visibility, ["app"]);
    assert.deepEqual(toolMap.get("get_context_summary")._meta?.ui?.visibility, ["model"]);

    const resList = await rpc("resources/list", {});
    assert.equal(resList.resources[0].uri, "ui://context-pulse/app.html");
    assert.equal(resList.resources[0].mimeType, "text/html;profile=mcp-app");

    const resRead = await rpc("resources/read", { uri: "ui://context-pulse/app.html" });
    const html = resRead.contents[0].text;
    assert.equal(resRead.contents[0].mimeType, "text/html;profile=mcp-app");
    assert.ok(html.length > 5000 && html.length < 10 * 1024 * 1024);
    assert.ok(!/<script[^>]+src=["']https?:\/\//i.test(html), "no external script tags allowed");
    assert.ok(!/<link[^>]+href=["']https?:\/\//i.test(html), "no external stylesheet links allowed");
    assert.ok(html.includes("cp-chart-tooltip"), "interactive chart tooltip styles included");
    assert.ok(html.includes("cp-hit-area"), "interactive chart hover hit-area included");
    assert.ok(html.includes("tab-models"), "multi-model tab included");
    assert.ok(html.includes("models-panel-body"), "multi-model panel body included");
    assert.ok(html.includes("btn-handoff-new"), "handoff new-chat button included");
    assert.ok(html.includes("handoff-preview-box"), "handoff preview box included");
    assert.ok(html.includes("binding-badge"), "binding badge included");
    assert.ok(html.includes("cp-bind-locked"), "binding badge styles included");
    assert.ok(html.includes('id="ctx-scale-tag"'), "dynamic scale tag included");
    assert.ok(html.includes('id="ctx-meta-strip"'), "single-line meta strip included");
    assert.ok(html.includes('id="btn-toggle-advanced"'), "collapsible advanced options toggle included");
    assert.ok(html.includes('id="advanced-panel"'), "collapsible advanced options panel included");
    assert.ok(html.includes('id="btn-toggle-details"'), "collapsible details drawer toggle included");
    assert.ok(html.includes('id="details-body"'), "collapsible details body included");
    assert.ok(html.includes('data-cap="512000"'), "512K limit preset included");
    const pkgVersion = JSON.parse(readFileSync(join(rootDir, "package.json"), "utf-8")).version;
    assert.ok(html.includes(`v${pkgVersion}`), `v${pkgVersion} version badge included`);
    assert.ok(html.includes('id="tab-btn-sessions"'), "sessions tab button ID included");
    assert.ok(
      /id="btn-autofollow"[^>]*class="[^"]*hidden/.test(html),
      "btn-autofollow is hidden by default in bound side pane",
    );
    assert.ok(
      /id="conv-select"[^>]*class="[^"]*hidden/.test(html),
      "conv-select is hidden by default in bound side pane",
    );
    assert.ok(
      /id="tab-btn-sessions"[^>]*class="[^"]*hidden/.test(html),
      "sessions tab is hidden by default in bound side pane",
    );
    assert.ok(
      /当前会话模型|\\u5F53\\u524D\\u4F1A\\u8BDD\\u6A21\\u578B/i.test(html),
      "single-session models label bundled",
    );
    assert.ok(html.includes('id="waiting-bind-view"'), "waiting bind view bundled");
    assert.ok(html.includes("btn-waiting-refresh"), "waiting refresh button bundled");
    assert.ok(html.includes("cp-bind-provisional"), "provisional bind badge style bundled");
    assert.ok(html.includes("wait_for_bind"), "wait_for_bind polling bundled");
    assert.ok(html.includes("provisional-hook"), "provisional-hook state handling bundled");

    // Verify removed redundant UI elements stay absent
    assert.ok(!html.includes("svg-spd-wrap"), "speed chart removed");
    assert.ok(!html.includes("btn-pause"), "pause button removed");
    assert.ok(!html.includes("btn-attach-diag"), "attach diagnostics button removed");
    assert.ok(!html.includes("cache-warmth-pill"), "heuristic cache warmth pill removed");
    assert.ok(!html.includes("kpi-turns-left"), "estimated turns left KPI removed");
    assert.ok(!html.includes("conv-title-input"), "inline title input bar removed");
    assert.ok(!html.includes("等效费用"), "pseudo-precise USD cost label removed");

    const openCall = await rpc("tools/call", { name: "open_context_pulse", arguments: {} });
    assert.ok(openCall.content?.[0]?.text);
    assert.ok(openCall.structuredContent);

    // Explicit conversation_id binding & _meta host-meta binding tests
    const explicitOpen = await rpc("tools/call", {
      name: "open_context_pulse",
      arguments: { conversation_id: convA },
    });
    assert.equal(explicitOpen.structuredContent.bindingSource, "explicit");
    assert.equal(explicitOpen.structuredContent.boundConversationId, convA);
    assert.equal(explicitOpen.structuredContent.autoFollow, false);
    assert.equal(explicitOpen.structuredContent.activeConversation?.title, "Synced Title A");

    const openB = await rpc("tools/call", {
      name: "open_context_pulse",
      arguments: { conversation_id: convB },
    });
    assert.equal(openB.structuredContent.activeConversation?.title, "Auto Summary B");

    const summaryA = await rpc("tools/call", {
      name: "get_context_summary",
      arguments: { conversation_id: convA },
    });
    assert.ok(summaryA.content?.[0]?.text.includes("Synced Title A"), "get_context_summary uses synced title");

    // Compact auto_open mode test
    const autoOpenCall = await rpc("tools/call", {
      name: "open_context_pulse",
      arguments: { conversation_id: convA, auto_open: true },
    });
    const autoOpenText = autoOpenCall.content?.[0]?.text || "";
    assert.ok(autoOpenText.length > 0 && autoOpenText.length < 120, "auto_open returns compact text");
    assert.ok(autoOpenText.includes(convA.slice(0, 8)), "auto_open ack includes bound conversation prefix");
    assert.equal(autoOpenCall.structuredContent.boundConversationId, convA);
    assert.equal(autoOpenCall.structuredContent.bindingSource, "explicit");
    assert.equal(autoOpenCall.structuredContent.autoFollow, false);

    // Plugin always-on rule validation
    const rulePath = join(rootDir, "plugin-template", "rules", "AGENTS.md");
    assert.ok(existsSync(rulePath), "plugin-template/rules/AGENTS.md exists");
    const ruleText = readFileSync(rulePath, "utf-8");
    assert.ok(!ruleText.trimStart().startsWith("---"), "plugin rules/AGENTS.md must have no YAML frontmatter");
    assert.ok(ruleText.includes("context-pulse_monitor"), "rule references context-pulse_monitor");
    assert.ok(ruleText.includes("open_context_pulse"), "rule references open_context_pulse");
    assert.ok(ruleText.includes("auto_open"), "rule references auto_open");
    assert.ok(ruleText.includes('"title"'), "rule references concise title argument");

    // Per-conversation title persistence (open_context_pulse initial title + set_context_preferences rename/clear)
    const convC = "cccc3333-0000-0000-0000-000000000003";
    const openC1 = await rpc("tools/call", {
      name: "open_context_pulse",
      arguments: { conversation_id: convC, auto_open: true, title: "网络快速切换 GUI 工具" },
    });
    assert.equal(openC1.structuredContent.activeConversation?.title, "网络快速切换 GUI 工具");

    const openC2 = await rpc("tools/call", {
      name: "open_context_pulse",
      arguments: { conversation_id: convC, auto_open: true, title: "不应覆盖的标题" },
    });
    assert.equal(openC2.structuredContent.activeConversation?.title, "网络快速切换 GUI 工具");

    const renameC = await rpc("tools/call", {
      name: "set_context_preferences",
      arguments: { conversation_id: convC, auto_follow: false, title: "用户手动重命名标题" },
    });
    assert.equal(renameC.structuredContent.activeConversation?.title, "用户手动重命名标题");

    const clearC = await rpc("tools/call", {
      name: "set_context_preferences",
      arguments: { conversation_id: convC, auto_follow: false, title: null },
    });
    assert.equal(clearC.structuredContent.activeConversation?.title, `新会话 ${convC.slice(0, 8)}`);

    const metaOpen = await rpc("tools/call", {
      name: "open_context_pulse",
      arguments: { _meta: { "com.google.antigravity/conversationId": convB } },
    });
    // Note: in MCP CallToolRequest, _meta lives on params._meta:
    assert.ok(metaOpen.structuredContent);

    const metaOpenParams = await rpc("tools/call", {
      name: "open_context_pulse",
      arguments: {},
      _meta: { "com.google.antigravity/conversationId": convB },
    });
    assert.equal(metaOpenParams.structuredContent.bindingSource, "host-meta");
    assert.equal(metaOpenParams.structuredContent.boundConversationId, convB);
    assert.equal(metaOpenParams.structuredContent.autoFollow, false);

    // Independent per-conversation pane_state persistence (including detailsExpanded/advancedExpanded & legacy spd-chart normalization)
    await rpc("tools/call", {
      name: "set_context_preferences",
      arguments: {
        conversation_id: convA,
        auto_follow: false,
        pane_state: {
          activeTab: "models",
          detailsExpanded: true,
          advancedExpanded: false,
          compactFocus: "Focus A",
        },
      },
    });
    await rpc("tools/call", {
      name: "set_context_preferences",
      arguments: {
        conversation_id: convB,
        auto_follow: false,
        pane_state: {
          activeTab: "spd-chart",
          detailsExpanded: false,
          advancedExpanded: true,
          compactFocus: "Focus B",
        },
      },
    });

    const pollA = await rpc("tools/call", {
      name: "get_context_metrics",
      arguments: { conversation_id: convA, auto_follow: false },
    });
    const pollB = await rpc("tools/call", {
      name: "get_context_metrics",
      arguments: { conversation_id: convB, auto_follow: false },
    });
    assert.equal(pollA.structuredContent.boundConversationId, convA);
    assert.equal(pollA.structuredContent.paneState?.activeTab, "models");
    assert.equal(pollA.structuredContent.paneState?.detailsExpanded, true);
    assert.equal(pollA.structuredContent.paneState?.advancedExpanded, false);
    assert.equal(pollA.structuredContent.paneState?.compactFocus, "Focus A");

    assert.equal(pollB.structuredContent.boundConversationId, convB);
    assert.equal(pollB.structuredContent.paneState?.activeTab, "ctx-chart");
    assert.equal(pollB.structuredContent.paneState?.detailsExpanded, false);
    assert.equal(pollB.structuredContent.paneState?.advancedExpanded, true);
    assert.equal(pollB.structuredContent.paneState?.compactFocus, "Focus B");

    const prefCall = await rpc("tools/call", {
      name: "set_context_preferences",
      arguments: { global_context_limit: 200000 },
    });
    assert.equal(prefCall.structuredContent.prefs.globalContextLimit, 200000);

    const pollCall = await rpc("tools/call", { name: "get_context_metrics", arguments: {} });
    assert.equal(pollCall.structuredContent.prefs.globalContextLimit, 200000);

    const waitBindCall = await rpc("tools/call", {
      name: "get_context_metrics",
      arguments: { wait_for_bind: true, opened_at_ms: Date.now() },
    });
    assert.equal(waitBindCall.structuredContent.bindingSource, "waiting");
    assert.equal(waitBindCall.structuredContent.activeConversation, null);
    assert.ok(existsSync(join(tmp, "pending_bind.json")), "wait_for_bind writes pending_bind.json heartbeat");

    const summaryCall = await rpc("tools/call", { name: "get_context_summary", arguments: {} });
    assert.ok(summaryCall.content?.[0]?.text.includes("Context Pulse"));

    const handoffCall = await rpc("tools/call", {
      name: "build_handoff_prompt",
      arguments: { focus: "保留最新测试结果" },
    });
    assert.ok(handoffCall.structuredContent?.prompt?.includes("保留最新测试结果"));

    console.log("[Test 3] MCP stdio server E2E passed.");
  } finally {
    proc.kill();
    await mockLs.close();
    rmSync(tmp, { recursive: true, force: true });
  }
}

await testMetricsAndRealTranscript();
await testHooksIntegration();
await testMcpServerE2E();
console.log("ALL TESTS PASSED.");
