import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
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

describe("PcbEcoHarnessEngine lifecycle (Plan -> Approval Pause/Resume -> SHA-256 Audit)", () => {
  it("pauses at waiting_approval for L1 costdown, resumes upon approval, and binds HardwareAudit/v1", async () => {
    const engine = new PcbEcoHarnessEngine();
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
    const engine = new PcbEcoHarnessEngine();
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
});
