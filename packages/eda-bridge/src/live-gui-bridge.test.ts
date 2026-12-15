import { describe, expect, it } from "vitest";
import {
  buildBomPartsFromLiveComponents,
  buildIndicatorMarkerShapes,
  parseLiveEdaSessionId,
  selectPreferredLiveSession,
  type LiveEdaSessionSummary,
} from "./live-gui-bridge.js";

describe("live-gui-bridge helpers", () => {
  it("prioritizes alive non-headless user GUI over CLI sessions", () => {
    const sessions: LiveEdaSessionSummary[] = [
      { sessionId: "cli-1", origin: "cli", status: "alive", headless: true, title: null, path: "/tmp/a.eprj3" },
      { sessionId: "user-closed", origin: "user", status: "closed", headless: false, title: "Old", path: null },
      { sessionId: "user-gui", origin: "user", status: "alive", headless: false, title: "BoardA", path: null },
    ];
    const picked = selectPreferredLiveSession(sessions);
    expect(picked?.sessionId).toBe("user-gui");
  });

  it("normalizes raw live schematic components and enriches LCSC metadata", () => {
    const parts = buildBomPartsFromLiveComponents(
      [
        {
          primitiveId: "p1",
          designator: "R1",
          name: "10kΩ",
          schematicName: "Schematic1",
          pageName: "P1",
          pageUuid: "page-1",
          x: 100,
          y: 200,
          rotation: 0,
          addIntoBom: true,
          lcscId: "C25804",
          footprint: "R0603",
          otherProperty: { Value: "10kΩ", "Supplier Part": "C25804" },
        },
        {
          primitiveId: "p2",
          designator: "C1",
          name: "100nF 100V",
          schematicName: "Schematic1",
          pageName: "P1",
          pageUuid: "page-1",
          x: 300,
          y: 200,
          rotation: 0,
          addIntoBom: true,
          lcscId: "C14663",
          footprint: "C0603",
          otherProperty: { Value: "100nF", "Voltage Rated": "100V", "JLCPCB Part Class": "Extended Part" },
        },
      ],
      {
        C25804: {
          lcscId: "C25804",
          libraryUuid: "sys-lib",
          name: "0603WAF1002T5E",
          partClass: "Basic Part",
          footprint: "0603",
          manufacturer: "UNI-ROYAL",
          manufacturerPart: "0603WAF1002T5E",
          otherProperty: { Resistance: "10kΩ", Tolerance: "±1%" },
        },
      },
    );

    expect(parts).toHaveLength(2);
    expect(parts[0].designator).toBe("R1");
    expect(parts[0].partClass).toBe("Basic Part");
    expect(parts[0].footprint).toBe("0603");
    expect(parts[0].passive?.kind).toBe("resistor");
    expect(parts[1].designator).toBe("C1");
    expect(parts[1].partClass).toBe("Extended Part");
    expect(parts[1].specs.voltageRatingV).toBe(100);
  });

  it("creates circles for warnings and circle+rectangle for errors across SCH and PCB", () => {
    const schShapes = buildIndicatorMarkerShapes(
      [
        { x: 100, y: 200, level: "warn" },
        { x: 300, y: 400, level: "error" },
      ],
      "schematic",
    );
    expect(schShapes).toHaveLength(3);
    expect(schShapes[0].type).toBe("circle");
    expect(schShapes[0].r).toBe(60);
    expect(schShapes[1].type).toBe("circle");
    expect(schShapes[2].type).toBe("rectangle");
    expect(schShapes[2].left).toBe(225);

    const pcbShapes = buildIndicatorMarkerShapes([{ x: 500, y: 600, level: "warn" }], "pcb");
    expect(pcbShapes).toHaveLength(1);
    expect(pcbShapes[0].r).toBe(110);
  });

  it("extracts live session IDs from live-eda:// URIs and ignores local paths", () => {
    expect(parseLiveEdaSessionId("live-eda://a4b6d47c-80ba-4eca-a60d-c977c8992c5a/Board1")).toBe(
      "a4b6d47c-80ba-4eca-a60d-c977c8992c5a",
    );
    expect(parseLiveEdaSessionId("live-eda://sess-123")).toBe("sess-123");
    expect(parseLiveEdaSessionId("/tmp/my-project")).toBeUndefined();
    expect(parseLiveEdaSessionId(undefined)).toBeUndefined();
  });
});
