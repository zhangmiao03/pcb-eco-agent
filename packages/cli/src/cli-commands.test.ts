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
});
