import { resolve } from "node:path";
import { auditLockedZoneDrift, diagnoseBom } from "@pcb-eco/core";
import { describe, expect, it } from "vitest";
import { enrichBomParts } from "./device-resolver.js";
import { readEprj3Project } from "./eprj3-reader.js";

const CASE_01_DIR = resolve(import.meta.dirname, "../../../benchmarks/cases/case-01-smt-basic-costdown");

describe("eprj3-reader on real Case 01 fixture", () => {
  it("parses all 22 BOM components, 22 PCB placements, diagnoses 16 safe L1 Basic savings, and blocks 3 voltage-downgrade caps", async () => {
    const parsed = readEprj3Project(resolve(CASE_01_DIR, "project"));
    expect(parsed.bomParts.length).toBe(22);
    expect(parsed.pcbPlacements.length).toBe(22);
    expect(Object.keys(parsed.fileHashes).length).toBeGreaterThan(0);

    const u2 = parsed.bomParts.find((p) => p.designator === "U2");
    expect(u2?.name).toBe("ME6211C33M5G-N");
    expect(u2?.lcscId).toBe("C82942");

    const { parts, resolverMode } = await enrichBomParts(parsed.bomParts, {
      snapshotPath: resolve(CASE_01_DIR, "device-snapshot.json"),
      live: false,
    });
    expect(resolverMode).toBe("offline-snapshot");

    const report = diagnoseBom(parts, {
      projectPath: parsed.projectDir,
      target: "smt-costdown",
      resolverMode,
    });

    expect(report.summary.totalBomParts).toBe(22);
    expect(report.summary.basicPartCount).toBe(2);
    expect(report.summary.extendedPartCount).toBe(20);
    expect(report.summary.l1ConvergeableParts).toBe(16);
    expect(report.summary.l1ConvergeableUniqueSkus).toBe(13);
    expect(report.summary.estimatedFeederFeeSavedCny).toBe(260);
    expect(report.summary.l2CrossModelParts).toBe(1);
    expect(report.summary.projectedBasicRatePct).toBeCloseTo(81.8, 1);

    // Verify voltage-downgrade safety guardrail blocked C1/C2 (100V -> 50V) and C4 (35V -> 25V)
    const c1 = report.items.find((i) => i.designator === "C1");
    const c4 = report.items.find((i) => i.designator === "C4");
    expect(c1?.action).toBe("MANUAL_REVIEW");
    expect(c1?.reasons[0]).toContain("禁止耐压降级");
    expect(c4?.action).toBe("MANUAL_REVIEW");
    expect(c4?.reasons[0]).toContain("禁止耐压降级");
  });

  it("verifies persisted Case 01 output-costdown eprj3 converged to 18 Basic Parts with 0 locked-zone drift", () => {
    const before = readEprj3Project(resolve(CASE_01_DIR, "project"));
    const after = readEprj3Project(resolve(CASE_01_DIR, "output-costdown"));

    expect(after.bomParts.length).toBe(22);
    expect(after.pcbPlacements.length).toBe(22);

    const afterDiag = diagnoseBom(after.bomParts, {
      projectPath: after.projectDir,
      target: "smt-costdown",
      resolverMode: "offline-snapshot",
    });
    expect(afterDiag.summary.basicPartCount).toBe(18);
    expect(afterDiag.summary.currentBasicRatePct).toBeCloseTo(81.8, 1);
    expect(afterDiag.summary.uniqueExtendedSkus).toBe(3);

    const lockedSet = new Set(["U1", "U2", "LED1", "C1", "C2", "C4"]);
    const lockAudit = auditLockedZoneDrift(before.pcbPlacements, after.pcbPlacements, lockedSet);
    expect(lockAudit.lockedCount).toBe(6);
    expect(lockAudit.driftedCount).toBe(0);
    expect(lockAudit.maxDriftMil).toBeLessThanOrEqual(1e-6);
  });

  it("verifies persisted Case 02 output-sy8113 switched TPS54331->SY8113, recalculated R1/R2 to Basic Parts, with 0 locked-zone drift", () => {
    const case02Dir = resolve(import.meta.dirname, "../../../benchmarks/cases/case-02-power-non-p2p-eco");
    const before = readEprj3Project(resolve(case02Dir, "project"));
    const after = readEprj3Project(resolve(case02Dir, "output-sy8113"));

    expect(before.bomParts.find((p) => p.designator === "U1")?.lcscId).toBe("C9865");
    expect(after.bomParts.find((p) => p.designator === "U1")?.lcscId).toBe("C78989");
    expect(after.bomParts.find((p) => p.designator === "R1")?.lcscId).toBe("C25803");
    expect(after.bomParts.find((p) => p.designator === "R2")?.lcscId).toBe("C31850");

    const lockedSet = new Set(["U2", "LED1", "R4", "C1", "C2", "C3", "R3", "R5"]);
    const lockAudit = auditLockedZoneDrift(before.pcbPlacements, after.pcbPlacements, lockedSet);
    expect(lockAudit.lockedCount).toBe(8);
    expect(lockAudit.driftedCount).toBe(0);
    expect(lockAudit.maxDriftMil).toBeLessThanOrEqual(1e-6);
  });
});
