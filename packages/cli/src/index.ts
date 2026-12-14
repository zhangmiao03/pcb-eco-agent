#!/usr/bin/env node
import { writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  diagnoseBom,
  formatDiagnosticMarkdown,
  formatEcoReportMarkdown,
  type EcoVariantTarget,
} from "@pcb-eco/core";
import { enrichBomParts, executeL1EcoApply, readEprj3Project } from "@pcb-eco/eda-bridge";

export const CLI_NAME = "pcb-eco";

function printHelp(): void {
  console.log(`pcb-eco — 硬件工程供应链齐套与多变体 ECO 重构 Agent CLI

Usage:
  pcb-eco diagnose --project <eprj3-dir-or-file> [options]
  pcb-eco apply    --project <eprj3-dir-or-file> --out-project <dir> [options]

Options:
  --project <path>        Target .eprj3 folder or manifest file (required)
  --out-project <dir>     Output directory for refactored .eprj3 project (for apply)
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
  throw new Error(`Unknown command: ${command}. Run 'pcb-eco --help' for usage.`);
}

const isEntrypoint = process.argv[1]?.endsWith("index.js") || process.argv[1]?.endsWith("pcb-eco");
if (isEntrypoint) {
  main().catch((err) => {
    console.error("pcb-eco error:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
