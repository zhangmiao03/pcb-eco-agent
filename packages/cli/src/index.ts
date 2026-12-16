#!/usr/bin/env node
import { existsSync, realpathSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  auditLockedZoneDrift,
  DEFAULT_DRIFT_TOLERANCE_MIL,
  detectCircuitTopologies,
  diagnoseBom,
  formatDfmAuditMarkdown,
  formatDiagnosticMarkdown,
  formatEcoReportMarkdown,
  planL2CrossModelEco,
  solveBasicPartFeedbackDivider,
  type EcoVariantTarget,
  type GlobalModelVendorId,
  type L2CrossModelInput,
  type TopologyComponentSummary,
} from "@pcb-eco/core";
import {
  auditProjectDfm,
  clearLiveGuiHighlights,
  enrichBomParts,
  executeL1EcoApply,
  executeL2CrossModelEco,
  executeMultiVariantDerive,
  exportSmtProductionPack,
  formatBeginnerOrderGuideMarkdown,
  formatCatalogSearchMarkdown,
  formatL2EcoMarkdown,
  formatMultiVariantMarkdown,
  formatPriceDeltaMarkdown,
  highlightLiveGuiComponents,
  inspectLiveGuiSession,
  parseEdaDocStream,
  parseLiveEdaSessionId,
  quoteBomReplacementDelta,
  readEprj3Project,
  resolveUniversalL2Input,
  searchJlcCatalog,
  verifyThreeWayConsistency,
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
  pcb-eco diagnose   (--project <eprj3-dir-or-file> | --live | --live-session <id>) [options]
  pcb-eco dfm        (--project <eprj3-dir-or-file> | --live | --live-session <id>) [--json]
  pcb-eco search     --query <keywords> [--footprint <pkg>] [--basic] [--live] [--json]
  pcb-eco quote      --project <eprj3-dir-or-file> [--live] [--json]
  pcb-eco topology   --project <eprj3-dir-or-file> [--designator <refdes>] [--json]
  pcb-eco verify     (--project <eprj3-dir-or-file> | --live | --live-session <id>) [--base <dir>] [--locked U1,U2] [--json]
  pcb-eco divider    --vout <volts> --vref <volts> [--footprint 0603] [--max-error 1] [--json]
  pcb-eco live       [--inspect | --highlight <U1,C2> [--canvas schematic|pcb] [--level warn|error] | --clear] [--session <id>] [--json]
  pcb-eco apply      --project <eprj3-dir-or-file> --out-project <dir> [options]
  pcb-eco eco-l2     (--project <eprj3-dir-or-file> | --live | --live-session <id>) [--spec <eco-spec.json> | --candidate <C-ID>] [--dry-run] [options]
  pcb-eco derive     --project <eprj3-dir-or-file> --spec <eco-spec.json> --out-dir <dir> [options]
  pcb-eco export-smt [--project <eprj3-dir-or-file>] --out-dir <dir> [--no-order-urls] [--json]
  pcb-eco serve      [--port 3180] [--host 127.0.0.1]
  pcb-eco bench      --vendor <deterministic|all|openai|anthropic|google|deepseek|qwen|glm|kimi|minimax|doubao|mistral> [--model <id>] [--live-eda] [--out-dir <dir>]

Options:
  --project <path>        Target .eprj3 folder, manifest file, or live-eda://<sessionId> URI
  --live                  Operate read-only on currently open JLCEDA Pro GUI window (or enable live LIB_Device lookup)
  --live-session <id>     Target specific alive JLCEDA Pro sessionId for diagnose / verify / eco-l2 --dry-run
  --dry-run               Plan L2 cross-model ECO without writing files (mandatory when using live window)
  --base <dir>            Baseline .eprj3 folder for locked-zone 0-mil drift check (with verify)
  --locked <list>         Comma-separated locked designators (with verify --base)
  --vout <volts>          Target output voltage in Volts (for divider)
  --vref <volts>          Feedback reference voltage in Volts (for divider)
  --max-error <pct>       Maximum divider error percentage (default: 1)
  --inspect               Inspect live JLCEDA Pro GUI window (for live)
  --highlight <list>      Comma-separated designators to highlight on live JLCEDA canvas (for live)
  --clear                 Clear indicator markers on live JLCEDA canvas (for live)
  --canvas <type>         schematic | pcb (for live --highlight, default: schematic)
  --level <lvl>           warn | error | info (for live --highlight, default: warn)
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

export function parseFlags(argv: string[]): { command?: string; flags: Record<string, string | boolean> } {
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
  const target = parseTarget(flags.target);
  const nominalRailVoltageV =
    typeof flags["rail-voltage"] === "string" ? Number(flags["rail-voltage"]) : 5;
  const liveSessionArg = typeof flags["live-session"] === "string" ? flags["live-session"].trim() : undefined;
  const uriSessionId = parseLiveEdaSessionId(projectArg);
  const isLiveOnly = Boolean(liveSessionArg || uriSessionId || (flags.live && !projectArg));

  if (isLiveOnly) {
    const snap = await inspectLiveGuiSession({
      sessionId: liveSessionArg || uriSessionId,
      target,
      nominalRailVoltageV,
      includePcb: true,
      capturePreview: false,
    });
    const output = flags.json
      ? JSON.stringify({ sessionId: snap.sessionId, friendlyName: snap.friendlyName, ...snap.diagnostic }, null, 2) + "\n"
      : formatDiagnosticMarkdown(snap.diagnostic) + "\n";
    if (typeof flags.out === "string") {
      writeFileSync(resolve(flags.out), output, "utf8");
      console.log(`Diagnostic report written to ${resolve(flags.out)}`);
    } else {
      process.stdout.write(output);
    }
    return;
  }

  if (!projectArg) {
    throw new Error("Missing required option: --project <path-to-eprj3> (or pass --live / --live-session <id>)");
  }

  const parsed = readEprj3Project(projectArg);
  const defaultSiblingSnapshot = join(dirname(parsed.projectDir), "device-snapshot.json");
  const snapshotPath =
    typeof flags.snapshot === "string" ? resolve(flags.snapshot) : defaultSiblingSnapshot;
  const saveSnapshotPath =
    typeof flags["save-snapshot"] === "string" ? resolve(flags["save-snapshot"]) : undefined;
  const live = Boolean(flags.live);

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

async function runVerify(flags: Record<string, string | boolean>): Promise<void> {
  const projectArg = typeof flags.project === "string" ? flags.project : undefined;
  const liveSessionArg = typeof flags["live-session"] === "string" ? flags["live-session"].trim() : undefined;
  const uriSessionId = parseLiveEdaSessionId(projectArg);
  const isLive = Boolean(liveSessionArg || uriSessionId || (flags.live && !projectArg));

  if (isLive) {
    const snap = await inspectLiveGuiSession({
      sessionId: liveSessionArg || uriSessionId,
      includePcb: true,
      capturePreview: false,
      liveDeviceLookup: false,
    });
    const schSet = new Set(snap.schematicPositions.map((p) => p.designator));
    const pcbSet = new Set(snap.pcbPlacements.map((p) => p.designator));
    const bomSet = new Set(snap.bomParts.filter((b) => b.addIntoBom !== false).map((b) => b.designator));
    const missingInPcb = [...schSet].filter((d) => !pcbSet.has(d));
    const extraInPcb = [...pcbSet].filter((d) => !schSet.has(d));
    const consistent = missingInPcb.length === 0 && extraInPcb.length === 0;
    const payload = {
      live: true,
      sessionId: snap.sessionId,
      friendlyName: snap.friendlyName,
      consistent,
      schCount: schSet.size,
      pcbCount: pcbSet.size,
      bomCount: bomSet.size,
      missingInPcb,
      extraInPcb,
      ratlinesCount: snap.ratlinesCount,
      schDrcCount: snap.schDrcCount,
    };
    const text = flags.json
      ? JSON.stringify(payload, null, 2) + "\n"
      : [
          `# Live Three-Way Consistency Audit (${snap.friendlyName})`,
          `- Consistent: ${consistent ? "PASS" : "FAIL"} (SCH=${schSet.size}, PCB=${pcbSet.size}, BOM=${bomSet.size})`,
          `- PCB Ratlines: ${snap.ratlinesCount}`,
          missingInPcb.length > 0 ? `- Missing in PCB: ${missingInPcb.join(", ")}` : null,
          extraInPcb.length > 0 ? `- Extra in PCB: ${extraInPcb.join(", ")}` : null,
        ]
          .filter(Boolean)
          .join("\n") + "\n";
    process.stdout.write(text);
    if (!consistent) process.exitCode = 2;
    return;
  }

  if (!projectArg) {
    throw new Error("verify requires --project <eprj3-dir> or --live / --live-session <id>");
  }

  const threeWay = verifyThreeWayConsistency(projectArg);
  let lockAudit = undefined;
  const baseArg = typeof flags.base === "string" ? flags.base : undefined;
  if (baseArg) {
    const baseParsed = readEprj3Project(baseArg);
    const afterParsed = readEprj3Project(projectArg);
    const lockedRaw = typeof flags.locked === "string" ? flags.locked : "";
    const lockedList = lockedRaw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const designators = new Set<string>(
      lockedList.length > 0 ? lockedList : baseParsed.pcbPlacements.map((p) => p.designator),
    );
    lockAudit = auditLockedZoneDrift(
      baseParsed.pcbPlacements,
      afterParsed.pcbPlacements,
      designators,
      DEFAULT_DRIFT_TOLERANCE_MIL,
    );
  }

  const payload = {
    projectPath: resolve(projectArg),
    threeWay,
    lockAudit,
  };
  const text = flags.json
    ? JSON.stringify(payload, null, 2) + "\n"
    : [
        `# Three-Way Consistency Audit`,
        `- Consistent: ${threeWay.consistent ? "PASS" : "FAIL"} (SCH=${threeWay.schCount}, PCB=${threeWay.pcbCount}, BOM=${threeWay.bomCount})`,
        threeWay.missingInPcb.length > 0 ? `- Missing in PCB: ${threeWay.missingInPcb.join(", ")}` : null,
        threeWay.extraInPcb.length > 0 ? `- Extra in PCB: ${threeWay.extraInPcb.join(", ")}` : null,
        lockAudit
          ? `- Locked-Zone Drift: ${lockAudit.driftedCount === 0 ? "PASS (0 drift)" : "FAIL"} (max=${lockAudit.maxDriftMil} mil across ${lockAudit.lockedCount} parts)`
          : null,
      ]
        .filter(Boolean)
        .join("\n") + "\n";
  process.stdout.write(text);
  if (!threeWay.consistent || (lockAudit && lockAudit.driftedCount > 0)) {
    process.exitCode = 2;
  }
}

async function runDivider(flags: Record<string, string | boolean>): Promise<void> {
  const targetVoutV = Number(flags.vout);
  const vrefV = Number(flags.vref);
  if (!Number.isFinite(targetVoutV) || targetVoutV <= 0 || !Number.isFinite(vrefV) || vrefV <= 0) {
    throw new Error("divider requires positive numeric --vout <volts> and --vref <volts>");
  }
  const footprint = typeof flags.footprint === "string" ? flags.footprint : "0603";
  const maxErrorPct = typeof flags["max-error"] === "string" ? Number(flags["max-error"]) : 1;
  const solution = solveBasicPartFeedbackDivider({
    targetVoutV,
    vrefV,
    footprint,
    maxErrorPct,
  });
  const text = flags.json
    ? JSON.stringify(solution, null, 2) + "\n"
    : [
        `# Deterministic Feedback Divider Solution`,
        `- Formula: Vout = Vref × (1 + R1 / R2)`,
        `- Inputs: Target Vout = ${targetVoutV}V, Vref = ${vrefV}V, Package = ${footprint}`,
        `- Top Resistor R1: ${solution.rTopOhm}Ω (${solution.rTopLcscId ?? "N/A"})`,
        `- Bottom Resistor R2: ${solution.rBottomOhm}Ω (${solution.rBottomLcscId ?? "N/A"})`,
        `- Actual Vout: ${solution.actualVoutV}V (error ${solution.relativeErrorPct.toFixed(4)}% <= ${maxErrorPct}%)`,
      ].join("\n") + "\n";
  process.stdout.write(text);
}

async function runLive(flags: Record<string, string | boolean>): Promise<void> {
  const sessionId =
    typeof flags.session === "string"
      ? flags.session.trim()
      : typeof flags["live-session"] === "string"
        ? flags["live-session"].trim()
        : undefined;

  if (flags.clear) {
    const res = await clearLiveGuiHighlights({ sessionId });
    process.stdout.write(
      flags.json ? JSON.stringify(res, null, 2) + "\n" : `Cleared highlights on session ${res.sessionId} (removed=${res.removed})\n`,
    );
    return;
  }

  if (typeof flags.highlight === "string" && flags.highlight.trim()) {
    const level: "error" | "warn" | "info" =
      flags.level === "error" || flags.level === "info" ? flags.level : "warn";
    const canvas = flags.canvas === "pcb" ? "pcb" : "schematic";
    const items = flags.highlight
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((designator) => ({ designator, level }));
    const res = await highlightLiveGuiComponents({ sessionId, items, canvas, zoom: true });
    process.stdout.write(
      flags.json
        ? JSON.stringify(res, null, 2) + "\n"
        : `Highlighted [${res.highlightedDesignators.join(", ")}] on ${res.canvas} (${res.pageName})\n`,
    );
    return;
  }

  const target = parseTarget(flags.target);
  const snap = await inspectLiveGuiSession({
    sessionId,
    target,
    capturePreview: false,
  });
  const payload = {
    sessionId: snap.sessionId,
    friendlyName: snap.friendlyName,
    activeDocType: snap.activeDocType,
    selectedDesignators: snap.selectedDesignators,
    schCount: snap.schematicPositions.length,
    pcbCount: snap.pcbPlacements.length,
    ratlinesCount: snap.ratlinesCount,
    schDrcCount: snap.schDrcCount,
    localProjectDir: snap.localProjectDir,
    diagnosticSummary: snap.diagnostic.summary,
  };
  const text = flags.json
    ? JSON.stringify(payload, null, 2) + "\n"
    : [
        `# Live JLCEDA Window: ${snap.friendlyName}`,
        `- Session: \`${snap.sessionId}\``,
        `- Active Canvas: ${snap.activeDocType ?? "unknown"} | Selected: ${snap.selectedDesignators?.join(", ") || "(none)"}`,
        `- SCH=${snap.schematicPositions.length}, PCB=${snap.pcbPlacements.length}, Ratlines=${snap.ratlinesCount}, DRC=${snap.schDrcCount ?? "N/A"}`,
        `- Basic Part Rate: ${snap.diagnostic.summary.currentBasicRatePct}% -> L1 ${snap.diagnostic.summary.projectedBasicRatePct}% (Est. Saved ¥${snap.diagnostic.summary.estimatedFeederFeeSavedCny})`,
      ].join("\n") + "\n";
  process.stdout.write(text);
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
  const liveSessionArg = typeof flags["live-session"] === "string" ? flags["live-session"].trim() : undefined;
  const uriSessionId = parseLiveEdaSessionId(projectArg);
  const useLiveEda = Boolean(liveSessionArg || uriSessionId || (flags.live && !projectArg));
  const dryRun = Boolean(flags["dry-run"]) || useLiveEda;

  if ((!projectArg && !useLiveEda) || (!specArg && !candidateArg)) {
    throw new Error(
      "eco-l2 requires (--project <eprj3-dir> or --live/--live-session <id>) and either --spec <eco-spec.json> or --candidate <LCSC-C-ID>",
    );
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
      projectPath: useLiveEda ? undefined : projectArg,
      liveSessionId: liveSessionArg || uriSessionId,
      useLiveEda,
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

  if (dryRun) {
    const plan = await planL2CrossModelEco(input, { vendor, model });
    const output = flags.json
      ? JSON.stringify({ dryRun: true, live: useLiveEda, input, lockedDesignators, plan }, null, 2) + "\n"
      : [
          `# L2 Cross-Model ECO Plan (${useLiveEda ? "Live Session Dry-Run" : "Dry-Run"})`,
          `- Designator: ${input.designator} (${input.oldChip.partName} -> ${input.candidateChip.partName})`,
          `- Provider: ${plan.providerUsed} / ${plan.modelUsed}`,
          `- Verdict: ${plan.approved ? "APPROVED" : "REJECTED"}`,
          plan.safetyViolations.length > 0
            ? `- Safety Violations: ${plan.safetyViolations.join("; ")}`
            : "- Safety Guardrails: All passed",
          plan.dividerSolution
            ? `- Recalculated Divider: R1=${plan.dividerSolution.rTopOhm}Ω (${plan.dividerSolution.rTopLcscId}), R2=${plan.dividerSolution.rBottomOhm}Ω (${plan.dividerSolution.rBottomLcscId}), Vout=${plan.dividerSolution.actualVoutV}V (${plan.dividerSolution.relativeErrorPct.toFixed(4)}%)`
            : null,
        ]
          .filter(Boolean)
          .join("\n") + "\n";
    if (typeof flags.out === "string") {
      writeFileSync(resolve(flags.out), output, "utf8");
      console.log(`L2 ECO plan written to ${resolve(flags.out)}`);
    } else {
      process.stdout.write(output);
    }
    return;
  }

  const outputProjectPath =
    typeof flags["out-project"] === "string" ? resolve(flags["out-project"]) : undefined;

  const simulateCollisionObstacle = flags["simulate-collision"]
    ? { designator: lockedDesignators[0] ?? "U2", targetX: 830, targetY: 770 }
    : undefined;

  const report = await executeL2CrossModelEco({
    projectPath: projectArg!,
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

async function runDfm(flags: Record<string, string | boolean>): Promise<void> {
  const projectArg = typeof flags.project === "string" ? flags.project : undefined;
  const liveSessionArg = typeof flags["live-session"] === "string" ? flags["live-session"].trim() : undefined;
  const uriSessionId = parseLiveEdaSessionId(projectArg);
  const useLiveEda = Boolean(liveSessionArg || uriSessionId || (flags.live && !projectArg));
  if (!useLiveEda && !projectArg) {
    throw new Error("dfm requires --project <eprj3-dir> or --live / --live-session <id>");
  }
  const report = await auditProjectDfm({
    projectPath: useLiveEda ? undefined : projectArg,
    liveSessionId: liveSessionArg || uriSessionId,
    useLiveEda,
  });
  const output = flags.json
    ? JSON.stringify(report, null, 2) + "\n"
    : formatDfmAuditMarkdown(report) + "\n";
  if (typeof flags.out === "string") {
    writeFileSync(resolve(flags.out), output, "utf8");
    console.log(`DFM audit written to ${resolve(flags.out)}`);
  } else {
    process.stdout.write(output);
  }
}

async function runSearch(flags: Record<string, string | boolean>): Promise<void> {
  const query = typeof flags.query === "string" ? flags.query.trim() : "";
  if (!query) {
    throw new Error("search requires --query <keywords>");
  }
  const footprint = typeof flags.footprint === "string" ? flags.footprint : undefined;
  const preferBasic = flags.basic !== undefined ? Boolean(flags.basic) : true;
  const live = Boolean(flags.live);
  const res = await searchJlcCatalog({ query, footprint, preferBasic, live });
  const output = flags.json
    ? JSON.stringify(res, null, 2) + "\n"
    : formatCatalogSearchMarkdown(res) + "\n";
  process.stdout.write(output);
}

async function runTopology(flags: Record<string, string | boolean>): Promise<void> {
  const projectArg = typeof flags.project === "string" ? flags.project : undefined;
  if (!projectArg) {
    throw new Error("topology requires --project <eprj3-dir>");
  }
  const parsed = readEprj3Project(projectArg);
  const pinsBySymbolUuid = new Map<string, Array<{ pinNumber: string; pinName: string; net: string }>>();

  for (const schFile of parsed.schematicFiles) {
    if (!existsSync(schFile)) continue;
    const docs = parseEdaDocStream(schFile);
    for (const doc of docs) {
      if (doc.docType !== "SYMBOL" || !doc.uuid) continue;
      const attrsByPin = new Map<string, Record<string, string>>();
      for (const r of doc.records) {
        if (r.header.type !== "ATTR") continue;
        const pid = typeof r.payload.parentId === "string" ? r.payload.parentId : "";
        const k = typeof r.payload.key === "string" ? r.payload.key : "";
        if (!pid || !k || r.payload.value == null) continue;
        const bag = attrsByPin.get(pid) ?? {};
        bag[k] = String(r.payload.value);
        attrsByPin.set(pid, bag);
      }
      const symPins = doc.records
        .filter((r) => r.header.type === "PIN")
        .map((r) => {
          const bag = attrsByPin.get(r.header.id ?? "") ?? {};
          return {
            pinNumber: bag["Pin Number"] ?? "",
            pinName: bag["Pin Name"] ?? "",
            net: "",
          };
        })
        .filter((p) => p.pinNumber || p.pinName);
      pinsBySymbolUuid.set(doc.uuid, symPins);
    }
  }

  const comps: TopologyComponentSummary[] = parsed.bomParts
    .filter((b) => {
      if (typeof flags.designator === "string") {
        return b.designator.toUpperCase() === flags.designator.trim().toUpperCase();
      }
      return true;
    })
    .map((b) => {
      const symUuid = b.rawProperties?.["Symbol"];
      return {
        designator: b.designator,
        partName: b.manufacturerPart ?? b.name,
        lcscId: b.lcscId,
        footprint: b.footprint,
        pins: symUuid ? (pinsBySymbolUuid.get(symUuid) ?? []) : [],
      };
    });

  const matches = detectCircuitTopologies(comps);
  const output = flags.json
    ? JSON.stringify({ projectPath: parsed.projectDir, matches }, null, 2) + "\n"
    : matches.length === 0
      ? "未识别到可替换的 Buck / LDO / 接口收发器 / MOSFET 拓扑器件。\n"
      : [
          `# 原理图可替换器件拓扑识别 (${parsed.projectDir})`,
          ``,
          `| 位号 | 型号 | 立创编号 | 识别拓扑 | 引脚数 |`,
          `|---|---|---|---|---:|`,
          ...matches.map(
            (m) => `| ${m.designator} | ${m.partName} | ${m.lcscId ?? "—"} | ${m.topologyLabel}${m.detectedProtocol ? ` (${m.detectedProtocol})` : ""} | ${m.pinCount} |`,
          ),
        ].join("\n") + "\n";
  process.stdout.write(output);
}

async function runQuote(flags: Record<string, string | boolean>): Promise<void> {
  const projectArg = typeof flags.project === "string" ? flags.project : undefined;
  if (!projectArg) {
    throw new Error("quote requires --project <eprj3-dir-or-file>");
  }
  const live = Boolean(flags.live);
  const parsed = readEprj3Project(projectArg);
  const { parts, resolverMode } = await enrichBomParts(parsed.bomParts, { live });
  const diag = diagnoseBom(parts, {
    projectPath: parsed.projectDir,
    target: "smt-costdown",
    resolverMode,
  });
  const quoteReport = await quoteBomReplacementDelta(diag.items, { live });
  const output = flags.json
    ? JSON.stringify(quoteReport, null, 2) + "\n"
    : formatPriceDeltaMarkdown(quoteReport) + "\n";
  process.stdout.write(output);
}

export async function runCli(argv: string[] = process.argv.slice(2)): Promise<void> {
  const { command, flags } = parseFlags(argv);
  if (!command || command === "-h" || command === "--help" || flags.h || flags.help) {
    printHelp();
    return;
  }
  if (command === "diagnose") {
    await runDiagnose(flags);
    return;
  }
  if (command === "dfm") {
    await runDfm(flags);
    return;
  }
  if (command === "search") {
    await runSearch(flags);
    return;
  }
  if (command === "quote") {
    await runQuote(flags);
    return;
  }
  if (command === "topology") {
    await runTopology(flags);
    return;
  }
  if (command === "verify") {
    await runVerify(flags);
    return;
  }
  if (command === "divider") {
    await runDivider(flags);
    return;
  }
  if (command === "live") {
    await runLive(flags);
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

function checkIsEntrypoint(): boolean {
  const arg1 = process.argv[1];
  if (!arg1) return false;
  try {
    return realpathSync(resolve(arg1)) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
}

if (checkIsEntrypoint()) {
  runCli().catch((err) => {
    console.error("pcb-eco error:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
