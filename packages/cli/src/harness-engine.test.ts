import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { InvokeVendorTurnParams, UnifiedTurnResponse } from "@pcb-eco/core";
import { PcbEcoHarnessEngine } from "./harness-engine.js";

const REPO_ROOT = resolve(fileURLToPath(new URL("../../..", import.meta.url)));

async function waitForStatus(
  engine: PcbEcoHarnessEngine,
  runId: string,
  targets: string[],
  timeoutMs = 4000,
) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const r = engine.getRun(runId);
    if (r && targets.includes(r.status)) return r;
    await new Promise((res) => setTimeout(res, 25));
  }
  throw new Error(`Timeout waiting for run ${runId} to hit ${targets.join(",")}`);
}

describe("PcbEcoHarnessEngine lifecycle (Dual-Track: Deterministic + 10-Vendor ReAct Tool-Calling)", () => {
  it("pauses at waiting_approval for L1 costdown, resumes upon approval, and binds HardwareAudit/v1", async () => {
    const engine = new PcbEcoHarnessEngine({ persistPath: null });
    const conv = engine.createConversation({
      projectPath: resolve(REPO_ROOT, "benchmarks/cases/case-01-smt-basic-costdown/project"),
      caseHint: "case-01",
    });

    const { run } = await engine.submitMessage({
      conversationId: conv.conversation_id,
      prompt: "把扩展库阻容批量收敛到嘉立创基础库，保护高压电容不降级",
      executionPolicy: "plan_approval",
    });

    const paused = await waitForStatus(engine, run.run_id, ["waiting_approval"]);
    expect(paused.approval?.status).toBe("pending");
    expect(paused.approval?.plan.contract).toBe("ExecutionPlan/v1");

    await engine.resumeRunApproval({
      runId: run.run_id,
      approvalId: paused.approval!.approval_id,
      decision: "approve_verified_artifact",
    });

    const done = await waitForStatus(engine, run.run_id, ["completed"]);
    expect(done.auditReceipt?.contract).toBe("HardwareAudit/v1");
    expect(done.auditReceipt?.status).toBe("passed");
    expect(done.artifactIds.length).toBeGreaterThanOrEqual(2);
  });

  it("handles multi-turn 24V follow-up in same conversation and blocks via deterministic guardrail", async () => {
    const engine = new PcbEcoHarnessEngine({ persistPath: null });
    const conv = engine.createConversation({
      projectPath: resolve(REPO_ROOT, "benchmarks/cases/case-02-power-non-p2p-eco/project"),
      specPath: resolve(REPO_ROOT, "benchmarks/cases/case-02-power-non-p2p-eco/eco-spec.json"),
      caseHint: "case-02",
    });

    const { run } = await engine.submitMessage({
      conversationId: conv.conversation_id,
      prompt: "如果输入电压升到 24V 还能用这颗 SY8113 芯片吗？",
      executionPolicy: "plan_approval",
    });

    const blocked = await waitForStatus(engine, run.run_id, ["blocked"]);
    expect(blocked.auditReceipt?.status).toBe("blocked");
    expect(blocked.finalAnswerMarkdown).toContain("18V");
    expect(blocked.finalAnswerMarkdown).toContain("SHA-256 100% 零改动");
  });

  it("runs multi-turn LLM ReAct Tool-Calling loop, intercepts write tools for approval, and persists sessions", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "pcb-eco-persist-"));
    const persistFile = join(tmpDir, "sessions.json");
    let turnCount = 0;

    const stubInvoker = async (_params: InvokeVendorTurnParams): Promise<UnifiedTurnResponse> => {
      turnCount++;
      if (turnCount === 1) {
        return {
          vendor: "deepseek",
          modelUsed: "deepseek-chat",
          protocol: "openai-compatible",
          assistantText: "",
          toolCalls: [
            { id: "tc_1", name: "eco_diagnose_eprj3", arguments: { target: "smt-costdown", nominalRailVoltageV: 5 } },
            { id: "tc_2", name: "eco_solve_feedback_divider", arguments: { targetVoutV: 5.0, vrefV: 0.6, footprint: "0603" } },
          ],
          finishReason: "tool_calls",
          usage: { promptTokens: 200, completionTokens: 40, totalTokens: 240 },
        };
      }
      return {
        vendor: "deepseek",
        modelUsed: "deepseek-chat",
        protocol: "openai-compatible",
        assistantText: "已通过工具完成 BOM 诊断（22 颗器件）并重算 5.0V 立创基础库分压电阻。",
        toolCalls: [],
        finishReason: "stop",
        usage: { promptTokens: 400, completionTokens: 60, totalTokens: 460 },
      };
    };

    try {
      const engine = new PcbEcoHarnessEngine({
        persistPath: persistFile,
        turnInvoker: stubInvoker,
      });
      const conv = engine.createConversation({
        projectPath: resolve(REPO_ROOT, "benchmarks/cases/case-01-smt-basic-costdown/project"),
        caseHint: "case-01",
      });

      const { run } = await engine.submitMessage({
        conversationId: conv.conversation_id,
        prompt: "帮我诊断一下这个工程的 BOM，顺便算一组 5.0V 输出的基础库分压电阻",
        vendor: "deepseek",
        sessionApiKey: "sk-unit-test-only",
        executionPolicy: "plan_approval",
      });

      const done = await waitForStatus(engine, run.run_id, ["completed"]);
      expect(done.executionMode).toBe("llm_react_loop");
      expect(done.tools.map((t) => t.tool_name)).toEqual([
        "eco_diagnose_eprj3",
        "eco_solve_feedback_divider",
      ]);
      expect(done.usage?.totalTokens).toBe(700);
      expect(done.auditReceipt?.status).toBe("passed");

      // Reload from append-only JSONL tree store in a fresh engine instance
      const reloaded = new PcbEcoHarnessEngine({ persistPath: persistFile });
      const restored = reloaded.getConversation(conv.conversation_id);
      expect(restored?.conversation.messages.length).toBe(2);
      expect(restored?.runs[0].usage?.totalTokens).toBe(700);

      // Pi-style tree session fork: branch into a new independent hardware variant exploration
      const forked = reloaded.forkConversation(conv.conversation_id, "24V 工业加固分支");
      expect(forked.parentConversationId).toBe(conv.conversation_id);
      expect(forked.messages.length).toBe(2);
      expect(forked.title).toBe("24V 工业加固分支");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("handles unsaved live-eda:// write approvals safely without ENOENT crashes", async () => {
    const stubInvoker = async (): Promise<UnifiedTurnResponse> => ({
      vendor: "deepseek",
      modelUsed: "deepseek-chat",
      protocol: "openai-compatible",
      assistantText: "",
      toolCalls: [
        {
          id: "tc_live_l1",
          name: "eco_apply_l1_costdown",
          arguments: { target: "smt-costdown" },
        },
      ],
      finishReason: "tool_calls",
      usage: { promptTokens: 120, completionTokens: 30, totalTokens: 150 },
    });

    const mockLiveInspect = async () => ({
      sessionId: "test-live-sess",
      sessionTitle: "UnsavedBoard",
      projectUuid: "proj-live-1",
      projectName: "UnsavedBoard",
      friendlyName: "UnsavedBoard",
      boards: [],
      bomParts: [
        {
          primitiveId: "p1",
          designator: "R1",
          name: "10kΩ",
          footprint: "0603",
          partClass: "Extended Part" as const,
          discontinued: false,
          specs: {},
          addIntoBom: true,
          rawProperties: {},
        },
      ],
      schematicPositions: [],
      pcbPlacements: [],
      ratlinesCount: 0,
      schDrcCount: 0,
      diagnostic: {
        projectPath: "live-eda://test-live-sess/UnsavedBoard",
        target: "smt-costdown" as const,
        generatedAt: new Date().toISOString(),
        resolverMode: "live-eda" as const,
        summary: {
          totalBomParts: 1,
          uniqueSkus: 1,
          basicPartCount: 0,
          extendedPartCount: 1,
          unknownClassCount: 0,
          uniqueExtendedSkus: 1,
          l1ConvergeableParts: 1,
          l1ConvergeableUniqueSkus: 1,
          l2CrossModelParts: 0,
          discontinuedParts: 0,
          marginRiskParts: 0,
          currentBasicRatePct: 0,
          projectedBasicRatePct: 100,
          estimatedFeederFeeSavedCny: 20,
          extendedFeederFeeRateCny: 20,
        },
        items: [
          {
            designator: "R1",
            name: "10kΩ",
            footprint: "0603",
            partClass: "Extended Part" as const,
            action: "L1_BASIC_CONVERGE" as const,
            severity: "warn" as const,
            recommendedLcscId: "C25804",
            recommendedName: "0603WAF1002T5E",
            reasons: ["扩展库换基础库"],
            marginViolations: [],
          },
        ],
      },
      inspectedAt: new Date().toISOString(),
    });

    const mockLiveHighlight = async () => ({
      sessionId: "test-live-sess",
      canvas: "schematic" as const,
      pageUuid: "page-1",
      pageName: "P1",
      highlightedDesignators: ["R1"],
      missingDesignators: [],
      markerCount: 1,
      zoomed: true,
    });

    const engine = new PcbEcoHarnessEngine({
      persistPath: null,
      turnInvoker: stubInvoker,
      inspectLiveGui: mockLiveInspect,
      highlightLiveGui: mockLiveHighlight,
    });
    const conv = engine.createConversation({
      projectPath: "live-eda://test-live-sess/UnsavedBoard",
      caseHint: "live-eda",
    });

    const { run } = await engine.submitMessage({
      conversationId: conv.conversation_id,
      prompt: "把扩展库阻容批量收敛到嘉立创基础库",
      vendor: "deepseek",
      sessionApiKey: "sk-unit-test-only",
      executionPolicy: "plan_approval",
    });

    const paused = await waitForStatus(engine, run.run_id, ["waiting_approval"]);
    await engine.resumeRunApproval({
      runId: run.run_id,
      approvalId: paused.approval!.approval_id,
      decision: "approve_verified_artifact",
    });

    const done = await waitForStatus(engine, run.run_id, ["completed"]);
    expect(done.auditReceipt?.boundProjectSha256).toBe("live-eda-readonly");
    expect(done.finalAnswerMarkdown).toContain("另存为本地工程");
    expect(done.finalAnswerMarkdown).toContain("R1");
  });
});
