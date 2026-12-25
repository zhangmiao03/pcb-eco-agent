import { describe, expect, it } from "vitest";
import { computeNextOpenSchematicSlot, matchHostLiveSession } from "./live-canvas-copilot.js";
import type { LiveEdaSessionSummary } from "./live-gui-bridge.js";

describe("live-canvas-copilot helpers", () => {
  it("computes non-overlapping schematic slots inside A4 sheet bounds", () => {
    const existing = [
      { x: 180, y: 640 },
      { x: 305, y: 640 },
    ];
    const slots = computeNextOpenSchematicSlot(existing, 2);
    expect(slots).toHaveLength(2);
    for (const s of slots) {
      expect(s.x).toBeGreaterThanOrEqual(180);
      expect(s.y).toBeGreaterThanOrEqual(220);
      for (const e of existing) {
        expect(Math.hypot(s.x - e.x, s.y - e.y)).toBeGreaterThanOrEqual(95);
      }
    }
    expect(Math.hypot(slots[0].x - slots[1].x, slots[0].y - slots[1].y)).toBeGreaterThanOrEqual(95);
  });

  it("matches exact host JLCEDA session by iframe project name when multiple windows are open", () => {
    const sessions: LiveEdaSessionSummary[] = [
      {
        sessionId: "sess-empty",
        origin: "user",
        status: "alive",
        headless: false,
        title: "New Project_2026-12-13_01-00-42 | 嘉立创EDA(专业版)",
        path: null,
      },
      {
        sessionId: "sess-case01",
        origin: "cli",
        status: "alive",
        headless: false,
        title: "case-01-smt-basic-1797216588419 | 嘉立创EDA(专业版)",
        path: "/Users/demo/case-01-smt-basic-1797216588419.eprj3",
      },
    ];

    expect(matchHostLiveSession(sessions, { hostProjectName: "New Project_2026-12-13_01-00-42" })?.sessionId).toBe(
      "sess-empty",
    );
    expect(matchHostLiveSession(sessions, { hostProjectName: "case-01-smt-basic-1797216588419" })?.sessionId).toBe(
      "sess-case01",
    );
    expect(matchHostLiveSession(sessions, { sessionId: "sess-case01" })?.sessionId).toBe("sess-case01");
  });
});
