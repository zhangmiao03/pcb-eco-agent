import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runCli } from "./index.js";

const REPO_ROOT = dirname(dirname(dirname(dirname(fileURLToPath(import.meta.url)))));

describe("pcb-eco CLI open-skill commands", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    process.exitCode = undefined;
  });

  it("solves JLCPCB Basic Part feedback dividers via `divider --json`", async () => {
    let stdout = "";
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      stdout += String(chunk);
      return true;
    });

    await runCli(["divider", "--vout", "3.3", "--vref", "0.6", "--json"]);
    const parsed = JSON.parse(stdout) as {
      rTopLcscId: string;
      rBottomLcscId: string;
      actualVoutV: number;
      relativeErrorPct: number;
    };
    expect(parsed.rTopLcscId).toMatch(/^C\d+/);
    expect(parsed.rBottomLcscId).toMatch(/^C\d+/);
    expect(parsed.relativeErrorPct).toBeLessThan(1);
    expect(parsed.actualVoutV).toBeGreaterThan(3.25);
    expect(parsed.actualVoutV).toBeLessThan(3.35);
  });

  it("verifies offline three-way SCH=PCB=BOM consistency via `verify --json`", async () => {
    let stdout = "";
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      stdout += String(chunk);
      return true;
    });

    const case01Dir = join(REPO_ROOT, "benchmarks/cases/case-01-smt-basic-costdown/project");
    await runCli(["verify", "--project", case01Dir, "--json"]);
    const parsed = JSON.parse(stdout) as {
      threeWay: { consistent: boolean; schCount: number; pcbCount: number; bomCount: number };
    };
    expect(parsed.threeWay.consistent).toBe(true);
    expect(parsed.threeWay.schCount).toBe(22);
    expect(parsed.threeWay.pcbCount).toBe(22);
    expect(parsed.threeWay.bomCount).toBe(22);
  });

  it("audits PCB DFM rules via `dfm --json` and searches Basic Parts via `search --json`", async () => {
    let dfmOut = "";
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      dfmOut += String(chunk);
      return true;
    });
    const showcaseDir = join(REPO_ROOT, "benchmarks/real-world-showcase/industrial-24v-iot-hub/project");
    await runCli(["dfm", "--project", showcaseDir, "--json"]);
    const dfmJson = JSON.parse(dfmOut) as { manufacturable: boolean; summary: { copperLayerCount: number } };
    expect(dfmJson.manufacturable).toBe(true);
    expect(dfmJson.summary.copperLayerCount).toBe(2);

    let searchOut = "";
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      searchOut += String(chunk);
      return true;
    });
    await runCli(["search", "--query", "10k 0805", "--basic", "--json"]);
    const searchJson = JSON.parse(searchOut) as { items: Array<{ lcscId: string }> };
    expect(searchJson.items[0]?.lcscId).toBe("C17414");

    let topoOut = "";
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      topoOut += String(chunk);
      return true;
    });
    await runCli(["topology", "--project", showcaseDir, "--json"]);
    const topoJson = JSON.parse(topoOut) as { matches: Array<{ designator: string; pluginId: string }> };
    expect(topoJson.matches).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ designator: "U1", pluginId: "buck-regulator" }),
        expect.objectContaining({ designator: "U2", pluginId: "ldo-regulator" }),
      ]),
    );
  });
});
