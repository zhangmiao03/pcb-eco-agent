import { describe, expect, it } from "vitest";
import {
  buildBeginnerOrderGuide,
  formatBeginnerOrderGuideMarkdown,
  parseUtf16TabPreview,
} from "./manufacture-exporter.js";

describe("manufacture-exporter helpers", () => {
  it("parses JLCEDA UTF-16LE BOM tab-delimited CSV buffers cleanly", () => {
    const sample = [
      "No.\tQuantity\tComment\tDesignator\tFootprint\tSupplier Part",
      '1\t2\t100nF\t"C1,C2"\tC0603\tC25728636',
      '2\t1\t10kΩ\tR1\t0603\tC25804',
    ].join("\r\n");

    // Encode UTF-16LE with FF FE BOM exactly like LCEDA-Pro getBomFile("...", "csv")
    const bomPrefix = Buffer.from([0xff, 0xfe]);
    const bodyBuf = Buffer.from(sample, "utf16le");
    const rawBuf = Buffer.concat([bomPrefix, bodyBuf]);

    const rows = parseUtf16TabPreview(rawBuf, 10);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toEqual(["No.", "Quantity", "Comment", "Designator", "Footprint", "Supplier Part"]);
    expect(rows[1]).toEqual(["1", "2", "100nF", "C1,C2", "C0603", "C25728636"]);
    expect(rows[2]).toEqual(["2", "1", "10kΩ", "R1", "0603", "C25804"]);
  });

  it("builds beginner-friendly PCB/SMT parameter guide and Markdown summary", () => {
    const guide = buildBeginnerOrderGuide({
      totalBomParts: 22,
      basicPartCount: 18,
      extendedPartCount: 4,
      currentBasicRatePct: 81.8,
      uniqueExtendedSkus: 4,
      estimatedFeederFeeSavedCny: 260,
    });

    expect(guide.recommendedPcbParams.some((p) => p.value.includes("FR-4"))).toBe(true);
    expect(guide.recommendedPcbParams.some((p) => p.value.includes("1.6mm"))).toBe(true);
    expect(guide.costSummary.estimatedExtendedFeederFeeCny).toBe(80);
    expect(guide.costSummary.estimatedSavedFeederFeeCny).toBe(260);
    expect(guide.checklistSteps).toHaveLength(3);

    const md = formatBeginnerOrderGuideMarkdown({
      projectName: "Case-01-Costdown",
      guide,
      orderUrls: {
        pcbOrderUrl: "https://pcb.jlc.com/newOrder/#/demo",
        smtOrderUrl: "https://www.jlc-smt.com/bom?uuid=demo",
        lcscBomUrl: null,
      },
    });
    expect(md).toContain("Case-01-Costdown");
    expect(md).toContain("FR-4");
    expect(md).toContain("https://pcb.jlc.com/newOrder/#/demo");
    expect(md).toContain("¥260");
  });
});
