#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  diagnoseBom,
  formatDiagnosticMarkdown,
  formatEcoReportMarkdown,
  type EcoVariantTarget,
  type GlobalModelVendorId,
  type L2CrossModelInput,
} from "@pcb-eco/core";
import {
  enrichBomParts,
  executeL1EcoApply,
  executeL2CrossModelEco,
  executeMultiVariantDerive,
  exportSmtProductionPack,
  formatBeginnerOrderGuideMarkdown,
  formatL2EcoMarkdown,
  formatMultiVariantMarkdown,
  readEprj3Project,
  resolveUniversalL2Input,
} from "@pcb-eco/eda-bridge";
import { startWorkbenchServer } from "./workbench-server.js";
import {
  runAllConfiguredBenchmarks,
  runVendorBenchmark,
  type BenchVendorTarget,
} from "./bench.js";

export const CLI_NAME = "pcb-eco";

function printHelp(): void {
  console.log(`pcb-eco — 硬件工程供应链齐套与多变体 ECO 重构 Agent CLI

Usage:
  pcb-eco diagnose   --project <eprj3-dir-or-file> [options]
  pcb-eco apply      --project <eprj3-dir-or-file> --out-project <dir> [options]
  pcb-eco eco-l2     --project <eprj3-dir-or-file> [--spec <eco-spec.json> | --candidate <C-ID>] [options]
  pcb-eco derive     --project <eprj3-dir-or-file> --spec <eco-spec.json> --out-dir <dir> [options]
  pcb-eco export-smt [--project <eprj3-dir-or-file>] --out-dir <dir> [--no-order-urls] [--json]
  pcb-eco serve      [--port 3180] [--host 127.0.0.1]
  pcb-eco bench      --vendor <deterministic|all|openai|anthropic|google|deepseek|qwen|glm|kimi|minimax|doubao|mistral> [--model <id>] [--live-eda] [--out-dir <dir>]

Options:
  --project <path>        Target .eprj3 folder or manifest file (required)
  --out-project <dir>     Output directory for refactored .eprj3 project (for apply/eco-l2)
  --spec <file>           L2 cross-model ECO spec JSON (optional when --candidate is passed)
  --candidate <C-ID>      Zero-spec candidate LCSC C-ID (e.g. C509397) discovered via SCH_Netlist
  --designator <refdes>   Optional Buck IC designator (auto-detected if omitted)
  --vendor <vendor>       LLM vendor: openai|anthropic|google|deepseek|qwen|glm|kimi|minimax|doubao|mistral
  --model <name>          Override model name for selected vendor
  --override-vin <volts>  Override circuit max Vin (for Case 04 or custom rail verification)
  --override-vout <volts> Override target regulated Vout in Volts
  --temp-max <celsius>    Required maximum operating temperature (e.g. 125)
  --datasheet-text <txt>  Optional datasheet excerpt to override/enrich chip parameters
  --simulate-collision    Simulate locked-component courtyard collision (for Case 05 rollback test)
  --target <profile>      smt-costdown | domestic-stock | wide-temp-margin (default: smt-costdown)
  --snapshot <file>       Optional offline device-snapshot.json path (auto-detected if sibling exists)
  --live                  Enrich devices live via running LCEDA-Pro LIB_Device API
  --save-snapshot <file>  Save resolved LIB_Device snapshot JSON for offline reproduction
  --rail-voltage <volts>  Nominal board rail voltage for cap derating check (default: 5)
  --force-rollback-test   Trigger transactional rollback gate for verification (for apply)
  --json                  Output JSON instead of Markdown report
  --out <file>            Write output report to file path
  -h, --help              Show this help
`);
}

function parseFlags(argv: string[]): { command?: string; flags: Record<string, string | boolean> } {
  const [command, ...rest] = argv;
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < rest.length; i++) {
    const tok = rest[i];
    if (!tok.startsWith("-")) continue;
    const key = tok.replace(/^--?/, "");
    const next = rest[i + 1];
    if (next && !next.startsWith("-")) {
      flags[key] = next;
      i++;
    } else {
      flags[key] = true;
    }
  }
  return { command, flags };
}

function parseTarget(raw: string | boolean | undefined): EcoVariantTarget {
  const val = typeof raw === "string" ? raw : "smt-costdown";
  if (!["smt-costdown", "domestic-stock", "wide-temp-margin"].includes(val)) {
    throw new Error(`Unsupported --target: ${val}`);
  }
  return val as EcoVariantTarget;
}

async function runDiagnose(flags: Record<string, string | boolean>): Promise<void> {
  const projectArg = typeof flags.project === "string" ? flags.project : undefined;
  if (!projectArg) {
    throw new Error("Missing required option: --project <path-to-eprj3>");
  }

  const target = parseTarget(flags.target);
  const parsed = readEprj3Project(projectArg);
  const defaultSiblingSnapshot = join(dirname(parsed.projectDir), "device-snapshot.json");
  const snapshotPath =
    typeof flags.snapshot === "string" ? resolve(flags.snapshot) : defaultSiblingSnapshot;
  const saveSnapshotPath =
    typeof flags["save-snapshot"] === "string" ? resolve(flags["save-snapshot"]) : undefined;
  const live = Boolean(flags.live);
  const nominalRailVoltageV =
    typeof flags["rail-voltage"] === "string" ? Number(flags["rail-voltage"]) : 5;

  const { parts, resolverMode } = await enrichBomParts(parsed.bomParts, {
    snapshotPath,
    live,
    saveSnapshotPath,
  });

  const report = diagnoseBom(parts, {
    projectPath: parsed.projectDir,
    target,
    resolverMode,
    nominalRailVoltageV,
  });

  const output = flags.json
    ? JSON.stringify(report, null, 2) + "\n"
    : formatDiagnosticMarkdown(report) + "\n";

  if (typeof flags.out === "string") {
    writeFileSync(resolve(flags.out), output, "utf8");
    console.log(`Diagnostic report written to ${resolve(flags.out)}`);
  } else {
    process.stdout.write(output);
  }
}

async function runApply(flags: Record<string, string | boolean>): Promise<void> {
  const projectArg = typeof flags.project === "string" ? flags.project : undefined;
  if (!projectArg) {
    throw new Error("Missing required option: --project <path-to-eprj3>");
  }
  const target = parseTarget(flags.target);
  const outputProjectPath =
    typeof flags["out-project"] === "string" ? resolve(flags["out-project"]) : undefined;
  const snapshotPath =
    typeof flags.snapshot === "string" ? resolve(flags.snapshot) : undefined;
  const nominalRailVoltageV =
    typeof flags["rail-voltage"] === "string" ? Number(flags["rail-voltage"]) : 5;

  const report = await executeL1EcoApply({
    projectPath: projectArg,
    outputProjectPath,
    target,
    snapshotPath,
    liveLookup: Boolean(flags.live),
    nominalRailVoltageV,
    forceRollbackTest: Boolean(flags["force-rollback-test"]),
  });

  const output = flags.json
    ? JSON.stringify(report, null, 2) + "\n"
    : formatEcoReportMarkdown(report) + "\n";

  if (typeof flags.out === "string") {
    writeFileSync(resolve(flags.out), output, "utf8");
    console.log(`ECO report written to ${resolve(flags.out)}`);
  } else {
    process.stdout.write(output);
  }

  if (!report.committed && !flags["force-rollback-test"]) {
    process.exitCode = 2;
  }
}

async function runEcoL2(flags: Record<string, string | boolean>): Promise<void> {
  const projectArg = typeof flags.project === "string" ? flags.project : undefined;
  const specArg = typeof flags.spec === "string" ? flags.spec : undefined;
  const candidateArg = typeof flags.candidate === "string" ? flags.candidate : undefined;
  if (!projectArg || (!specArg && !candidateArg)) {
    throw new Error("eco-l2 requires --project <eprj3-dir> and either --spec <eco-spec.json> or --candidate <LCSC-C-ID>");
  }

  const vendor =
    typeof flags.vendor === "string" && flags.vendor !== "deterministic"
      ? (flags.vendor as GlobalModelVendorId)
      : undefined;
  const model = typeof flags.model === "string" ? flags.model : undefined;
  const overrideVinV = typeof flags["override-vin"] === "string" ? Number(flags["override-vin"]) : undefined;
  const overrideVoutV = typeof flags["override-vout"] === "string" ? Number(flags["override-vout"]) : undefined;
  const requiredTempMaxC = typeof flags["temp-max"] === "string" ? Number(flags["temp-max"]) : undefined;

  let input: L2CrossModelInput;
  let lockedDesignators: string[] = [];

  if (specArg && !candidateArg) {
    const rawSpec = JSON.parse(readFileSync(resolve(specArg), "utf8")) as L2CrossModelInput & {
      lockedDesignators?: string[];
    };
    const { lockedDesignators: specLocked = [], ...rest } = rawSpec;
    input = rest;
    lockedDesignators = specLocked;
  } else {
    const resolvedL2 = await resolveUniversalL2Input({
      projectPath: projectArg,
      candidateLcscId: candidateArg!,
      targetDesignator: typeof flags.designator === "string" ? flags.designator : undefined,
      overrideVinV,
      overrideVoutV,
      requiredTempMaxC,
      datasheetText: typeof flags["datasheet-text"] === "string" ? flags["datasheet-text"] : undefined,
      vendor,
      model,
    });
    input = resolvedL2.input;
    lockedDesignators = resolvedL2.lockedDesignators;
  }

  if (overrideVinV !== undefined) input.circuitMaxVinV = overrideVinV;
  if (overrideVoutV !== undefined) input.circuitTargetVoutV = overrideVoutV;
  if (requiredTempMaxC !== undefined) input.requiredTempMaxC = requiredTempMaxC;

  const outputProjectPath =
    typeof flags["out-project"] === "string" ? resolve(flags["out-project"]) : undefined;

  const simulateCollisionObstacle = flags["simulate-collision"]
    ? { designator: lockedDesignators[0] ?? "U2", targetX: 830, targetY: 770 }
    : undefined;

  const report = await executeL2CrossModelEco({
    projectPath: projectArg,
    outputProjectPath,
    input,
    lockedDesignators,
    vendor,
    model,
    simulateCollisionObstacle,
  });

  const output = flags.json
    ? JSON.stringify(report, null, 2) + "\n"
    : formatL2EcoMarkdown(report) + "\n";

  if (typeof flags.out === "string") {
    writeFileSync(resolve(flags.out), output, "utf8");
    console.log(`L2 ECO report written to ${resolve(flags.out)}`);
  } else {
    process.stdout.write(output);
  }
}

async function runDerive(flags: Record<string, string | boolean>): Promise<void> {
  const projectArg = typeof flags.project === "string" ? flags.project : undefined;
  const specArg = typeof flags.spec === "string" ? flags.spec : undefined;
  const outDirArg = typeof flags["out-dir"] === "string" ? flags["out-dir"] : undefined;
  if (!projectArg || !specArg || !outDirArg) {
    throw new Error("derive requires --project <eprj3-dir>, --spec <eco-spec.json>, and --out-dir <dir>");
  }

  const rawSpec = JSON.parse(readFileSync(resolve(specArg), "utf8")) as L2CrossModelInput & {
    lockedDesignators?: string[];
  };
  const { lockedDesignators = [], ...l2Input } = rawSpec;

  const vendor =
    typeof flags.vendor === "string" && flags.vendor !== "deterministic"
      ? (flags.vendor as GlobalModelVendorId)
      : undefined;
  const model = typeof flags.model === "string" ? flags.model : undefined;

  const report = await executeMultiVariantDerive({
    projectPath: projectArg,
    outDir: outDirArg,
    l2Input,
    lockedDesignators,
    vendor,
    model,
  });

  const output = flags.json
    ? JSON.stringify(report, null, 2) + "\n"
    : formatMultiVariantMarkdown(report) + "\n";

  if (typeof flags.out === "string") {
    writeFileSync(resolve(flags.out), output, "utf8");
    console.log(`Multi-variant derive report written to ${resolve(flags.out)}`);
  } else {
    process.stdout.write(output);
  }
}

async function runExportSmt(flags: Record<string, string | boolean>): Promise<void> {
  const projectArg = typeof flags.project === "string" ? flags.project : undefined;
  const outDirArg = typeof flags["out-dir"] === "string" ? flags["out-dir"] : `./smt-pack-${Date.now()}`;
  const includeOrderUrls = !flags["no-order-urls"];

  const pack = await exportSmtProductionPack({
    projectPath: projectArg,
    outputDir: outDirArg,
    includeOrderUrls,
  });

  const output = flags.json
    ? JSON.stringify(pack, null, 2) + "\n"
    : formatBeginnerOrderGuideMarkdown(pack) + "\n";

  if (typeof flags.out === "string") {
    writeFileSync(resolve(flags.out), output, "utf8");
    console.log(`SMT production pack guide written to ${resolve(flags.out)}`);
  } else {
    process.stdout.write(output);
  }
}

async function main(): Promise<void> {
  const { command, flags } = parseFlags(process.argv.slice(2));
  if (!command || command === "-h" || command === "--help" || flags.h || flags.help) {
    printHelp();
    return;
  }
  if (command === "diagnose") {
    await runDiagnose(flags);
    return;
  }
  if (command === "apply") {
    await runApply(flags);
    return;
  }
  if (command === "eco-l2") {
    await runEcoL2(flags);
    return;
  }
  if (command === "derive") {
    await runDerive(flags);
    return;
  }
  if (command === "export-smt") {
    await runExportSmt(flags);
    return;
  }
  if (command === "serve") {
    const port = typeof flags.port === "string" ? Number(flags.port) : 3180;
    const host = typeof flags.host === "string" ? flags.host : "127.0.0.1";
    await startWorkbenchServer({ port, host });
    return;
  }
  if (command === "bench") {
    const vendorRaw = typeof flags.vendor === "string" ? flags.vendor : "deterministic";
    const liveEda = Boolean(flags["live-eda"]);
    const outDir = typeof flags["out-dir"] === "string" ? resolve(flags["out-dir"]) : undefined;

    if (vendorRaw === "all") {
      const { executed, skippedVendors } = await runAllConfiguredBenchmarks({ liveEda, outDir });
      for (const card of executed) {
        console.log(
          `[eco-bench] ${card.vendor} (${card.model}): ${card.passedCases}/${card.totalCases} passed, dividerErr=${card.dividerErrorPct.toFixed(4)}%, guardrail=${card.guardrailPrecisionPct}%, avg=${card.avgLatencyMs}ms`,
        );
      }
      if (skippedVendors.length > 0) {
        console.log(`[eco-bench] Skipped unconfigured vendors: ${skippedVendors.join(", ")}`);
      }
      return;
    }

    const card = await runVendorBenchmark({
      vendor: vendorRaw as BenchVendorTarget,
      model: typeof flags.model === "string" ? flags.model : undefined,
      apiKey: typeof flags["api-key"] === "string" ? flags["api-key"] : undefined,
      baseUrl: typeof flags["base-url"] === "string" ? flags["base-url"] : undefined,
      liveEda,
      outDir,
    });
    if (flags.json) {
      process.stdout.write(JSON.stringify(card, null, 2) + "\n");
    } else {
      console.log(
        `[eco-bench] ${card.vendor} (${card.model}) @ ${card.gitCommit}: ${card.passedCases}/${card.totalCases} passed`,
      );
      for (const c of card.caseResults) {
        console.log(
          `  ${c.passed ? "PASS" : "FAIL"} ${c.caseId} (${c.latencyMs}ms): ${c.note}`,
        );
      }
    }
    if (card.passedCases < card.totalCases) {
      process.exitCode = 2;
    }
    return;
  }
  throw new Error(`Unknown command: ${command}. Run 'pcb-eco --help' for usage.`);
}

const isEntrypoint = process.argv[1]?.endsWith("index.js") || process.argv[1]?.endsWith("pcb-eco");
if (isEntrypoint) {
  main().catch((err) => {
    console.error("pcb-eco error:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
