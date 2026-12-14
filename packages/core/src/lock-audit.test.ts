import { describe, expect, it } from "vitest";
import { auditLockedZoneDrift } from "./lock-audit.js";

describe("lock-audit", () => {
  it("treats IEEE-754 ~4e-13 rollback noise as 0 drift", () => {
    const before = [
      { designator: "U1", x: 40.175, y: -120.5 },
      { designator: "R1", x: 100, y: 200 },
    ];
    const after = [
      { designator: "U1", x: 40.17500000000041, y: -120.5 },
      { designator: "R1", x: 150, y: 250 },
    ];
    const audit = auditLockedZoneDrift(before, after, new Set(["U1"]));
    expect(audit.lockedCount).toBe(1);
    expect(audit.driftedCount).toBe(0);
    expect(audit.maxDriftMil).toBeLessThanOrEqual(1e-6);
  });

  it("flags locked component drift exceeding tolerance", () => {
    const before = [{ designator: "U1", x: 40.175, y: -120.5 }];
    const after = [{ designator: "U1", x: 41.0, y: -120.5 }];
    const audit = auditLockedZoneDrift(before, after, new Set(["U1"]));
    expect(audit.driftedCount).toBe(1);
    expect(audit.driftedPrimitives[0]).toContain("U1");
  });
});
