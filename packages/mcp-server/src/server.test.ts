import { createServer } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { handleMcpHttpRequest } from "./http-transport.js";
import { createPcbEcoMcpServer } from "./server.js";

const REPO_ROOT = resolve(fileURLToPath(new URL("../../..", import.meta.url)));

function extractJsonBlock(text: string): unknown {
  const match = text.match(/```json\s*([\s\S]*?)```/);
  if (!match) {
    throw new Error(`No JSON fenced block found in tool output:\n${text.slice(0, 300)}`);
  }
  return JSON.parse(match[1]);
}

describe("pcb-eco-agent MCP Server", () => {
  let client: Client;
  let server: ReturnType<typeof createPcbEcoMcpServer>;

  beforeAll(async () => {
    server = createPcbEcoMcpServer();
    client = new Client({ name: "mcp-test-client", version: "0.1.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  });

  afterAll(async () => {
    await client.close();
    await server.close();
  });

  it("registers all 10 ECO, Live GUI, Datasheet & SMT Export tools and the 10-vendor resource", async () => {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    expect(names).toEqual([
      "eco_apply_l1_costdown",
      "eco_derive_variants",
      "eco_diagnose_eprj3",
      "eco_export_smt_pack",
      "eco_extract_datasheet_spec",
      "eco_highlight_live_canvas",
      "eco_inspect_live_eda",
      "eco_plan_and_apply_l2",
      "eco_solve_feedback_divider",
      "eco_verify_three_way",
    ]);

    const res = await client.readResource({ uri: "pcb-eco://vendors" });
    const first = res.contents[0];
    expect(first && "text" in first).toBe(true);
    const vendors = JSON.parse((first as { text: string }).text) as Array<{ id: string }>;
    expect(vendors).toHaveLength(10);
  });

  it("diagnoses Case 01 .eprj3 BOM via eco_diagnose_eprj3", async () => {
    const projectPath = resolve(REPO_ROOT, "benchmarks/cases/case-01-smt-basic-costdown/project");
    const result = await client.callTool({
      name: "eco_diagnose_eprj3",
      arguments: { projectPath, target: "smt-costdown", live: false },
    });
    expect(result.isError).not.toBe(true);
    const content = result.content as Array<{ type: string; text: string }>;
    const report = extractJsonBlock(content[1].text) as {
      summary: { totalBomParts: number; basicPartCount: number; l1ConvergeableParts: number };
    };
    expect(report.summary.totalBomParts).toBe(22);
    expect(report.summary.basicPartCount).toBe(2);
    expect(report.summary.l1ConvergeableParts).toBeGreaterThanOrEqual(16);
  });

  it("verifies Case 03 three-way consistency and 0-mil drift via eco_verify_three_way", async () => {
    const baseProjectPath = resolve(REPO_ROOT, "benchmarks/cases/case-03-multi-variant-derive/project");
    const variantPath = resolve(
      REPO_ROOT,
      "benchmarks/cases/case-03-multi-variant-derive/variant-domestic-stock",
    );
    const result = await client.callTool({
      name: "eco_verify_three_way",
      arguments: {
        projectPath: variantPath,
        baseProjectPath,
        lockedDesignators: ["U2", "J1", "J2", "L1", "C4", "R3"],
      },
    });
    expect(result.isError).not.toBe(true);
    const content = result.content as Array<{ type: string; text: string }>;
    const payload = extractJsonBlock(content[1].text) as {
      threeWay: { consistent: boolean; schCount: number; pcbCount: number; bomCount: number };
      lockAudit: { lockedCount: number; driftedCount: number; maxDriftMil: number };
    };
    expect(payload.threeWay.consistent).toBe(true);
    expect(payload.threeWay.schCount).toBe(13);
    expect(payload.threeWay.pcbCount).toBe(13);
    expect(payload.threeWay.bomCount).toBe(13);
    expect(payload.lockAudit.driftedCount).toBe(0);
    expect(payload.lockAudit.maxDriftMil).toBe(0);
  });

  it("solves 3.3V / Vref=0.6V feedback divider from verified Basic Parts", async () => {
    const result = await client.callTool({
      name: "eco_solve_feedback_divider",
      arguments: { targetVoutV: 3.3, vrefV: 0.6, footprint: "0603", maxErrorPct: 1.0 },
    });
    expect(result.isError).not.toBe(true);
    const content = result.content as Array<{ type: string; text: string }>;
    const sol = extractJsonBlock(content[1].text) as {
      rTopLcscId: string;
      rBottomLcscId: string;
      relativeErrorPct: number;
    };
    expect(sol.rTopLcscId).toBe("C25803");
    expect(sol.rBottomLcscId).toBe("C31850");
    expect(sol.relativeErrorPct).toBeLessThan(1.0);
  });

  it("approves 12V and rejects 24V in eco_plan_and_apply_l2 dryRun mode", async () => {
    const projectPath = resolve(REPO_ROOT, "benchmarks/cases/case-02-power-non-p2p-eco/project");
    const specPath = resolve(REPO_ROOT, "benchmarks/cases/case-02-power-non-p2p-eco/eco-spec.json");

    const okRes = await client.callTool({
      name: "eco_plan_and_apply_l2",
      arguments: { projectPath, specPath, vendor: "deterministic", dryRun: true },
    });
    expect(okRes.isError).not.toBe(true);
    const okPlan = extractJsonBlock(
      (okRes.content as Array<{ type: string; text: string }>)[1].text,
    ) as { approved: boolean; dividerSolution?: { relativeErrorPct: number } };
    expect(okPlan.approved).toBe(true);
    expect(okPlan.dividerSolution?.relativeErrorPct).toBeLessThan(1.0);

    const rejRes = await client.callTool({
      name: "eco_plan_and_apply_l2",
      arguments: {
        projectPath,
        specPath,
        vendor: "deterministic",
        overrideVinV: 24,
        dryRun: true,
      },
    });
    expect(rejRes.isError).not.toBe(true);
    const rejPlan = extractJsonBlock(
      (rejRes.content as Array<{ type: string; text: string }>)[1].text,
    ) as { approved: boolean; safetyViolations: string[] };
    expect(rejPlan.approved).toBe(false);
    expect(rejPlan.safetyViolations.length).toBeGreaterThanOrEqual(1);
  });

  it("extracts regulator specs deterministically via eco_extract_datasheet_spec", async () => {
    const res = await client.callTool({
      name: "eco_extract_datasheet_spec",
      arguments: {
        candidateLcscId: "C509397",
        datasheetText: "SCT2430STER C509397 3.8V~40V 3.5A Buck Converter Vref=0.8V -40~+125C",
        vendor: "deterministic",
      },
    });
    expect(res.isError).not.toBe(true);
    const out = extractJsonBlock((res.content as Array<{ type: string; text: string }>)[1].text) as {
      context: { vinMaxV: number; vrefV: number; tempMaxC: number; lcscId: string };
    };
    expect(out.context.vinMaxV).toBe(40);
    expect(out.context.vrefV).toBe(0.8);
    expect(out.context.tempMaxC).toBe(125);
    expect(out.context.lcscId).toBe("C509397");
  });

  it("exposes liveSessionId/useLiveEda schemas and serves Streamable HTTP MCP over /mcp", async () => {
    const { tools } = await client.listTools();
    const diagTool = tools.find((t) => t.name === "eco_diagnose_eprj3");
    expect((diagTool?.inputSchema?.properties as Record<string, unknown>)?.liveSessionId).toBeTruthy();
    expect((diagTool?.inputSchema?.properties as Record<string, unknown>)?.useLiveEda).toBeTruthy();

    const httpSrv = createServer((req, res) => {
      void handleMcpHttpRequest(req, res);
    });
    await new Promise<void>((resolveReady) => {
      httpSrv.listen(0, "127.0.0.1", () => resolveReady());
    });
    const addr = httpSrv.address() as { port: number };
    const httpClient = new Client({ name: "http-mcp-test-client", version: "0.2.0" });
    const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${addr.port}/mcp`));

    try {
      await httpClient.connect(transport);
      const httpTools = await httpClient.listTools();
      expect(httpTools.tools).toHaveLength(10);

      const divRes = await httpClient.callTool({
        name: "eco_solve_feedback_divider",
        arguments: { targetVoutV: 5.0, vrefV: 0.8, footprint: "0603", maxErrorPct: 1.0 },
      });
      expect(divRes.isError).not.toBe(true);
      const sol = extractJsonBlock(
        (divRes.content as Array<{ type: string; text: string }>)[1].text,
      ) as { rTopLcscId: string; rBottomLcscId: string };
      expect(sol.rTopLcscId).toBe("C23153");
      expect(sol.rBottomLcscId).toBe("C23234");
    } finally {
      await httpClient.close().catch(() => null);
      await transport.close().catch(() => null);
      await new Promise<void>((resolveClose) => httpSrv.close(() => resolveClose()));
    }
  });
});
