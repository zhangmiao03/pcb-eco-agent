import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  auditLockedZoneDrift,
  buildRegulatorContextFromJlcDevice,
  DEFAULT_DRIFT_TOLERANCE_MIL,
  diagnoseBom,
  extractRegulatorContextFromDatasheet,
  formatDiagnosticMarkdown,
  formatEcoReportMarkdown,
  GLOBAL_MODEL_VENDORS,
  planL2CrossModelEco,
  solveBasicPartFeedbackDivider,
  type EcoVariantTarget,
  type GlobalModelVendorId,
  type L2CrossModelInput,
} from "@pcb-eco/core";
import {
  clearLiveGuiHighlights,
  enrichBomParts,
  executeL1EcoApply,
  executeL2CrossModelEco,
  executeMultiVariantDerive,
  exportSmtProductionPack,
  formatL2EcoMarkdown,
  formatMultiVariantMarkdown,
  highlightLiveGuiComponents,
  inspectLiveGuiSession,
  LcedaCliClient,
  parseLiveEdaSessionId,
  readEprj3Project,
  resolveUniversalL2Input,
  verifyThreeWayConsistency,
} from "@pcb-eco/eda-bridge";

export const MCP_SERVER_NAME = "pcb-eco-agent";
export const MCP_SERVER_VERSION = "0.2.0";

const TARGET_SCHEMA = z
  .enum(["smt-costdown", "domestic-stock", "wide-temp-margin"])
  .default("smt-costdown");

const VENDOR_SCHEMA = z
  .enum([
    "deterministic",
    "openai",
    "anthropic",
    "google",
    "deepseek",
    "qwen",
    "glm",
    "kimi",
    "minimax",
    "doubao",
    "mistral",
  ])
  .default("deterministic");

function formatToolError(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return {
    isError: true,
    content: [
      {
        type: "text" as const,
        text: `Error: ${message}`,
      },
    ],
  };
}

function resolveOptionalVendor(vendor?: string): GlobalModelVendorId | undefined {
  if (!vendor || vendor === "deterministic") return undefined;
  return vendor as GlobalModelVendorId;
}

export function createPcbEcoMcpServer(): McpServer {
  const server = new McpServer({
    name: MCP_SERVER_NAME,
    version: MCP_SERVER_VERSION,
  });

  // 1. BOM & Supply-Chain Margin Diagnostic (Read-only)
  server.registerTool(
    "eco_diagnose_eprj3",
    {
      title: "Diagnose JLCEDA Pro (.eprj3 or Live GUI) BOM & Supply-Chain Margins",
      description:
        "Inspect a JLCEDA Pro (.eprj3) project OR currently open live JLCEDA GUI window BOM, evaluate Basic Part vs Extended Part ratio, estimate JLCPCB SMT extended feeder fee savings, flag capacitor voltage / dielectric temperature margin risks, and propose safe L1 replacement candidates without modifying the project.",
      inputSchema: {
        projectPath: z
          .string()
          .optional()
          .describe("Absolute path to the target .eprj3 directory/manifest (or live-eda://<sessionId> URI); omit when useLiveEda=true or liveSessionId is passed"),
        liveSessionId: z
          .string()
          .optional()
          .describe("Optional alive JLCEDA Pro sessionId to inspect directly instead of an on-disk .eprj3 path"),
        useLiveEda: z
          .boolean()
          .default(false)
          .describe("If true, inspect the preferred user GUI JLCEDA window directly in read-only mode"),
        target: TARGET_SCHEMA.describe("Optimization profile: smt-costdown, domestic-stock, or wide-temp-margin"),
        live: z
          .boolean()
          .default(false)
          .describe("Query running local LCEDA-Pro LIB_Device API live instead of offline snapshot"),
        snapshotPath: z.string().optional().describe("Optional explicit path to device-snapshot.json"),
        nominalRailVoltageV: z
          .number()
          .positive()
          .default(5)
          .describe("Nominal circuit rail voltage (V) for capacitor voltage derating audit"),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
      },
    },
    async ({ projectPath, liveSessionId, useLiveEda, target, live, snapshotPath, nominalRailVoltageV }) => {
      try {
        const uriSessionId = parseLiveEdaSessionId(projectPath);
        const resolvedLiveSessionId = liveSessionId?.trim() || uriSessionId;
        if (useLiveEda || resolvedLiveSessionId) {
          const snap = await inspectLiveGuiSession({
            sessionId: resolvedLiveSessionId,
            target: target as EcoVariantTarget,
            nominalRailVoltageV,
            includePcb: true,
            capturePreview: false,
          });
          const markdown = formatDiagnosticMarkdown(snap.diagnostic);
          return {
            content: [
              { type: "text", text: markdown },
              {
                type: "text",
                text: `\n\`\`\`json\n${JSON.stringify({ sessionId: snap.sessionId, friendlyName: snap.friendlyName, ...snap.diagnostic }, null, 2)}\n\`\`\``,
              },
            ],
          };
        }

        if (!projectPath?.trim()) {
          throw new Error("eco_diagnose_eprj3 requires projectPath unless useLiveEda=true or liveSessionId is provided");
        }
        const parsed = readEprj3Project(projectPath);
        const defaultSiblingSnapshot = join(dirname(parsed.projectDir), "device-snapshot.json");
        const resolvedSnapshot = snapshotPath ? resolve(snapshotPath) : defaultSiblingSnapshot;
        const { parts, resolverMode } = await enrichBomParts(parsed.bomParts, {
          snapshotPath: resolvedSnapshot,
          live,
        });
        const report = diagnoseBom(parts, {
          projectPath: parsed.projectDir,
          target: target as EcoVariantTarget,
          resolverMode,
          nominalRailVoltageV,
        });
        const markdown = formatDiagnosticMarkdown(report);
        return {
          content: [
            { type: "text", text: markdown },
            { type: "text", text: `\n\`\`\`json\n${JSON.stringify(report, null, 2)}\n\`\`\`` },
          ],
        };
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 2. Three-Way SCH/PCB/BOM Consistency & Locked-Zone Drift Verifier (Read-only)
  server.registerTool(
    "eco_verify_three_way",
    {
      title: "Verify SCH=PCB=BOM Three-Way Consistency & Locked-Zone Drift",
      description:
        "Audit a JLCEDA Pro (.eprj3) project OR live open JLCEDA Pro GUI window to verify 100% designator consistency across Schematic, PCB, and BOM. Optionally compare against a base .eprj3 project to verify 0-mil coordinate drift on locked components.",
      inputSchema: {
        projectPath: z
          .string()
          .optional()
          .describe("Absolute path to the .eprj3 project to verify (or live-eda://<sessionId>); omit when useLiveEda=true or liveSessionId is passed"),
        liveSessionId: z
          .string()
          .optional()
          .describe("Optional alive JLCEDA Pro sessionId for read-only live three-way consistency check"),
        useLiveEda: z
          .boolean()
          .default(false)
          .describe("If true, verify three-way consistency directly on the live open JLCEDA GUI window"),
        baseProjectPath: z
          .string()
          .optional()
          .describe("Optional baseline .eprj3 project path for locked-zone coordinate drift auditing"),
        lockedDesignators: z
          .array(z.string())
          .optional()
          .describe("Component designators that must stay within 1e-6 mil of baseline coordinates"),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
      },
    },
    async ({ projectPath, liveSessionId, useLiveEda, baseProjectPath, lockedDesignators }) => {
      try {
        const uriSessionId = parseLiveEdaSessionId(projectPath);
        const resolvedLiveSessionId = liveSessionId?.trim() || uriSessionId;
        if (useLiveEda || resolvedLiveSessionId) {
          const snap = await inspectLiveGuiSession({
            sessionId: resolvedLiveSessionId,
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
          const livePayload = {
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
          const summary = [
            `# Live Three-Way Consistency Audit (${snap.friendlyName})`,
            `- Consistent: ${consistent ? "PASS" : "FAIL"} (SCH=${schSet.size}, PCB=${pcbSet.size}, BOM=${bomSet.size})`,
            `- PCB Ratlines: ${snap.ratlinesCount}`,
            missingInPcb.length > 0 ? `- Missing in PCB: ${missingInPcb.join(", ")}` : null,
            extraInPcb.length > 0 ? `- Extra in PCB: ${extraInPcb.join(", ")}` : null,
          ]
            .filter(Boolean)
            .join("\n");
          return {
            content: [
              { type: "text", text: summary },
              { type: "text", text: `\n\`\`\`json\n${JSON.stringify(livePayload, null, 2)}\n\`\`\`` },
            ],
          };
        }

        if (!projectPath?.trim()) {
          throw new Error("eco_verify_three_way requires projectPath unless useLiveEda=true or liveSessionId is provided");
        }
        const threeWay = verifyThreeWayConsistency(projectPath);
        let lockAudit = undefined;
        if (baseProjectPath) {
          const baseParsed = readEprj3Project(baseProjectPath);
          const afterParsed = readEprj3Project(projectPath);
          const designators = new Set<string>(
            lockedDesignators && lockedDesignators.length > 0
              ? lockedDesignators
              : baseParsed.pcbPlacements.map((p) => p.designator),
          );
          lockAudit = auditLockedZoneDrift(
            baseParsed.pcbPlacements,
            afterParsed.pcbPlacements,
            designators,
            DEFAULT_DRIFT_TOLERANCE_MIL,
          );
        }

        const payload = {
          projectPath: resolve(projectPath),
          threeWay,
          lockAudit,
        };
        const summary = [
          `# Three-Way Consistency Audit`,
          `- Consistent: ${threeWay.consistent ? "PASS" : "FAIL"} (SCH=${threeWay.schCount}, PCB=${threeWay.pcbCount}, BOM=${threeWay.bomCount})`,
          threeWay.missingInPcb.length > 0 ? `- Missing in PCB: ${threeWay.missingInPcb.join(", ")}` : null,
          threeWay.extraInPcb.length > 0 ? `- Extra in PCB: ${threeWay.extraInPcb.join(", ")}` : null,
          lockAudit
            ? `- Locked-Zone Drift: ${lockAudit.driftedCount === 0 ? "PASS (0 drift)" : "FAIL"} (max=${lockAudit.maxDriftMil} mil across ${lockAudit.lockedCount} parts)`
            : null,
        ]
          .filter(Boolean)
          .join("\n");

        return {
          content: [
            { type: "text", text: summary },
            { type: "text", text: `\n\`\`\`json\n${JSON.stringify(payload, null, 2)}\n\`\`\`` },
          ],
        };
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 3. Deterministic Feedback Divider Solver (Read-only)
  server.registerTool(
    "eco_solve_feedback_divider",
    {
      title: "Solve Basic Part Feedback Resistor Divider",
      description:
        "Deterministically compute optimal R1/R2 feedback resistors for a buck/boost/LDO voltage regulator (Vout = Vref * (1 + R1/R2)) strictly from verified JLCPCB Basic Part E24/E96 inventory with guaranteed theoretical error below maxErrorPct.",
      inputSchema: {
        targetVoutV: z.number().positive().describe("Target output voltage in Volts (e.g. 3.3)"),
        vrefV: z.number().positive().describe("Regulator feedback reference voltage Vref in Volts (e.g. 0.6 or 0.8)"),
        footprint: z.enum(["0402", "0603"]).default("0603").describe("Target SMD resistor package"),
        maxErrorPct: z.number().positive().max(10).default(1.0).describe("Maximum allowed percentage error"),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
      },
    },
    async ({ targetVoutV, vrefV, footprint, maxErrorPct }) => {
      try {
        const solution = solveBasicPartFeedbackDivider({
          targetVoutV,
          vrefV,
          footprint,
          maxErrorPct,
        });
        const text = [
          `# Deterministic Feedback Divider Solution`,
          `- Formula: Vout = Vref × (1 + R1 / R2)`,
          `- Inputs: Target Vout = ${targetVoutV}V, Vref = ${vrefV}V, Package = ${footprint}`,
          `- Top Resistor R1: ${solution.rTopOhm}Ω (${solution.rTopLcscId ?? "N/A"})`,
          `- Bottom Resistor R2: ${solution.rBottomOhm}Ω (${solution.rBottomLcscId ?? "N/A"})`,
          `- Actual Vout: ${solution.actualVoutV}V (error ${solution.relativeErrorPct.toFixed(4)}% <= ${maxErrorPct}%)`,
        ].join("\n");
        return {
          content: [
            { type: "text", text },
            { type: "text", text: `\n\`\`\`json\n${JSON.stringify(solution, null, 2)}\n\`\`\`` },
          ],
        };
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 4. L1 Transactional Basic Part / Margin Upgrade Apply
  server.registerTool(
    "eco_apply_l1_costdown",
    {
      title: "Apply Transactional L1 ECO (Basic Part Cost-Down / Margin Upgrade)",
      description:
        "Execute snapshot-protected L1 component replacement on a JLCEDA Pro (.eprj3) project via local LCEDA-Pro CLI. Runs SCH_Source replace, waitForPersistReady, PCB_Document.importChanges, locked-zone 0-drift audit, SCH/PCB DRC, format validate, and automatic rollbackCommandGroup on any gate failure.",
      inputSchema: {
        projectPath: z.string().min(1).describe("Absolute path to the source .eprj3 directory"),
        outputProjectPath: z
          .string()
          .optional()
          .describe("Destination directory for the refactored .eprj3 project (recommended to preserve source)"),
        target: TARGET_SCHEMA.describe("Optimization profile: smt-costdown, domestic-stock, or wide-temp-margin"),
        liveLookup: z.boolean().default(false).describe("Use live LCEDA-Pro LIB_Device lookup during diagnosis"),
        snapshotPath: z.string().optional().describe("Optional device-snapshot.json path"),
        nominalRailVoltageV: z.number().positive().default(5).describe("Nominal rail voltage for cap derating"),
        forceRollbackTest: z
          .boolean()
          .default(false)
          .describe("Force transactional rollback verification without committing mutations"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
      },
    },
    async ({
      projectPath,
      outputProjectPath,
      target,
      liveLookup,
      snapshotPath,
      nominalRailVoltageV,
      forceRollbackTest,
    }) => {
      try {
        const report = await executeL1EcoApply({
          projectPath,
          outputProjectPath: outputProjectPath ? resolve(outputProjectPath) : undefined,
          target: target as EcoVariantTarget,
          liveLookup,
          snapshotPath: snapshotPath ? resolve(snapshotPath) : undefined,
          nominalRailVoltageV,
          forceRollbackTest,
        });
        const markdown = formatEcoReportMarkdown(report);
        return {
          content: [
            { type: "text", text: markdown },
            { type: "text", text: `\n\`\`\`json\n${JSON.stringify(report, null, 2)}\n\`\`\`` },
          ],
        };
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 5. L2 Non-Pin-to-Pin Cross-Model IC ECO (Plan Dry-Run or Live Execute, with optional Zero-Spec Netlist Discovery)
  server.registerTool(
    "eco_plan_and_apply_l2",
    {
      title: "Plan or Execute L2 Non-Pin-to-Pin Cross-Model IC ECO",
      description:
        "Plan (dryRun=true) or execute (dryRun=false) a non-Pin-to-Pin cross-model IC replacement (e.g., TI TPS54331DR 8-pin -> Silergy SY8113BADC 6-pin or SCT2430STER 9-pin). Accepts either specPath OR zero-spec candidateLcscId (auto-tracing Buck topology & divider from live schematic netlist). Enforces 1.2x Vin derating, temp ceiling, <1% Basic Part divider recalculation, local PCB fence routing, and collision rollback.",
      inputSchema: {
        projectPath: z
          .string()
          .optional()
          .describe("Absolute path to the source .eprj3 directory (or live-eda://<sessionId>); omit when useLiveEda=true or liveSessionId is passed"),
        liveSessionId: z
          .string()
          .optional()
          .describe("Optional alive JLCEDA Pro sessionId for zero-spec live Buck topology discovery & dry-run planning"),
        useLiveEda: z
          .boolean()
          .default(false)
          .describe("If true, discover Buck netlist directly from the live JLCEDA GUI window"),
        specPath: z.string().optional().describe("Optional path to L2 eco-spec.json; omit when using candidateLcscId zero-spec mode"),
        candidateLcscId: z.string().optional().describe("Target replacement LCSC part number (e.g. C509397 or C78989) for zero-spec auto-discovery"),
        targetDesignator: z.string().optional().describe("Target regulator designator (auto-detected if omitted, e.g. U1)"),
        outputProjectPath: z.string().optional().describe("Output directory for refactored .eprj3 project"),
        vendor: VENDOR_SCHEMA.describe("LLM vendor or 'deterministic' for zero-API-key kernel verification"),
        model: z.string().optional().describe("Optional model ID override for the chosen vendor"),
        overrideVinV: z
          .number()
          .positive()
          .optional()
          .describe("Optional Vin override (e.g. 24V to test electrical safety violation rejection)"),
        overrideVoutV: z
          .number()
          .positive()
          .optional()
          .describe("Optional Vout override in Volts"),
        requiredTempMaxC: z
          .number()
          .optional()
          .describe("Optional required max temperature in Celsius (e.g. 125)"),
        datasheetText: z
          .string()
          .optional()
          .describe("Optional candidate IC datasheet text excerpt to enrich parameters"),
        simulateCollision: z
          .boolean()
          .default(false)
          .describe("Simulate locked-component PCB courtyard collision to verify automatic rollback"),
        dryRun: z
          .boolean()
          .default(false)
          .describe("If true, only run cross-datasheet safety planning & divider solver without mutating output"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
      },
    },
    async ({
      projectPath,
      liveSessionId,
      useLiveEda,
      specPath,
      candidateLcscId,
      targetDesignator,
      outputProjectPath,
      vendor,
      model,
      overrideVinV,
      overrideVoutV,
      requiredTempMaxC,
      datasheetText,
      simulateCollision,
      dryRun,
    }) => {
      try {
        const resolvedVendor = resolveOptionalVendor(vendor);
        const uriSessionId = parseLiveEdaSessionId(projectPath);
        const effectiveLiveSessionId = liveSessionId?.trim() || uriSessionId;
        const isLiveMode = Boolean(useLiveEda || effectiveLiveSessionId);

        let input: L2CrossModelInput;
        let lockedDesignators: string[] = [];

        if (specPath && !candidateLcscId) {
          const rawSpec = JSON.parse(readFileSync(resolve(specPath), "utf8")) as L2CrossModelInput & {
            lockedDesignators?: string[];
          };
          const { lockedDesignators: specLocked = [], ...rest } = rawSpec;
          input = rest;
          lockedDesignators = specLocked;
        } else if (candidateLcscId) {
          if (!isLiveMode && !projectPath?.trim()) {
            throw new Error("eco_plan_and_apply_l2 requires projectPath or liveSessionId / useLiveEda=true");
          }
          const resolvedL2 = await resolveUniversalL2Input({
            projectPath: isLiveMode ? undefined : projectPath,
            liveSessionId: effectiveLiveSessionId,
            useLiveEda,
            candidateLcscId,
            targetDesignator,
            overrideVinV,
            overrideVoutV,
            requiredTempMaxC,
            datasheetText,
            vendor: resolvedVendor,
            model,
          });
          input = resolvedL2.input;
          lockedDesignators = resolvedL2.lockedDesignators;
        } else {
          throw new Error("eco_plan_and_apply_l2 requires either specPath or candidateLcscId");
        }

        if (overrideVinV !== undefined) input.circuitMaxVinV = overrideVinV;
        if (overrideVoutV !== undefined) input.circuitTargetVoutV = overrideVoutV;
        if (requiredTempMaxC !== undefined) input.requiredTempMaxC = requiredTempMaxC;

        if (dryRun || isLiveMode) {
          const plan = await planL2CrossModelEco(input, {
            vendor: resolvedVendor,
            model,
          });
          const liveNote =
            isLiveMode && !dryRun
              ? `\n> Note: Running on unsaved/live JLCEDA session in safe non-destructive Plan mode. Export/save the project to a local .eprj3 directory and pass projectPath + outputProjectPath to execute transactional schematic/PCB writes.`
              : "";
          const summary = [
            `# L2 Cross-Model ECO Plan (${isLiveMode ? "Live Session Dry-Run" : "Dry-Run"})`,
            `- Designator: ${plan.designator} (${input.oldChip.partName} -> ${input.candidateChip.partName})`,
            `- Provider: ${plan.providerUsed} / ${plan.modelUsed}`,
            `- Verdict: ${plan.approved ? "APPROVED" : "REJECTED"}`,
            plan.safetyViolations.length > 0
              ? `- Safety Violations: ${plan.safetyViolations.join("; ")}`
              : `- Safety Guardrails: All passed`,
            plan.dividerSolution
              ? `- Recalculated Divider: ${plan.fbTopDesignator}=${plan.dividerSolution.rTopOhm}Ω (${plan.dividerSolution.rTopLcscId ?? "N/A"}), ${plan.fbBottomDesignator}=${plan.dividerSolution.rBottomOhm}Ω (${plan.dividerSolution.rBottomLcscId ?? "N/A"}), Vout=${plan.dividerSolution.actualVoutV}V (${plan.dividerSolution.relativeErrorPct.toFixed(4)}%)`
              : null,
            liveNote,
          ]
            .filter(Boolean)
            .join("\n");
          return {
            content: [
              { type: "text", text: summary },
              { type: "text", text: `\n\`\`\`json\n${JSON.stringify(plan, null, 2)}\n\`\`\`` },
            ],
          };
        }

        if (!projectPath?.trim()) {
          throw new Error("Transactional L2 execution requires an on-disk projectPath");
        }

        const simulateCollisionObstacle = simulateCollision
          ? { designator: lockedDesignators[0] ?? "U2", targetX: 830, targetY: 770 }
          : undefined;

        const report = await executeL2CrossModelEco({
          projectPath,
          outputProjectPath: outputProjectPath ? resolve(outputProjectPath) : undefined,
          input,
          lockedDesignators,
          vendor: resolvedVendor,
          model,
          simulateCollisionObstacle,
        });
        const markdown = formatL2EcoMarkdown(report);
        return {
          content: [
            { type: "text", text: markdown },
            { type: "text", text: `\n\`\`\`json\n${JSON.stringify(report, null, 2)}\n\`\`\`` },
          ],
        };
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 6. Multi-Variant Derivation from Single Source Motherboard
  server.registerTool(
    "eco_derive_variants",
    {
      title: "Derive Multiple Production Variants from Single Source .eprj3",
      description:
        "Derive both 'variant-domestic-stock' (domestic in-stock Buck + Basic Parts) and 'variant-wide-temp-margin' (industrial +125C retention + high-voltage Basic Part upgrades) from a single motherboard .eprj3, verifying SCH=PCB=BOM three-way consistency and 0-mil locked-zone drift.",
      inputSchema: {
        projectPath: z.string().min(1).describe("Absolute path to the source motherboard .eprj3 directory"),
        specPath: z.string().min(1).describe("Absolute path to the L2 eco-spec.json file"),
        outDir: z.string().min(1).describe("Output root directory where variant subdirectories will be generated"),
        vendor: VENDOR_SCHEMA.describe("LLM vendor or 'deterministic'"),
        model: z.string().optional().describe("Optional model ID override"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
      },
    },
    async ({ projectPath, specPath, outDir, vendor, model }) => {
      try {
        const rawSpec = JSON.parse(readFileSync(resolve(specPath), "utf8")) as L2CrossModelInput & {
          lockedDesignators?: string[];
        };
        const { lockedDesignators = [], ...l2Input } = rawSpec;

        const report = await executeMultiVariantDerive({
          projectPath,
          outDir: resolve(outDir),
          l2Input,
          lockedDesignators,
          vendor: resolveOptionalVendor(vendor),
          model,
        });
        const markdown = formatMultiVariantMarkdown(report);
        return {
          content: [
            { type: "text", text: markdown },
            { type: "text", text: `\n\`\`\`json\n${JSON.stringify(report, null, 2)}\n\`\`\`` },
          ],
        };
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 7. Live JLCEDA Pro GUI Window Inspector (Read-only)
  server.registerTool(
    "eco_inspect_live_eda",
    {
      title: "Inspect Currently Open JLCEDA Pro GUI Project",
      description:
        "Attach read-only to the user's currently open JLCEDA Pro GUI window, inspect its live project structure, schematic components, PCB placements, ratlines, SCH DRC, and run supply-chain BOM diagnostics without modifying or closing the user's window.",
      inputSchema: {
        sessionId: z.string().optional().describe("Optional explicit JLCEDA sessionId; auto-detects alive user GUI window if omitted"),
        target: TARGET_SCHEMA.describe("Optimization profile for BOM diagnosis"),
        capturePreview: z.boolean().default(false).describe("Capture live rendered canvas PNG metadata"),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
      },
    },
    async ({ sessionId, target, capturePreview }) => {
      try {
        const snapshot = await inspectLiveGuiSession({
          sessionId,
          target: target as EcoVariantTarget,
          capturePreview,
        });
        const { canvasPreview, ...metaWithoutRawBase64 } = snapshot;
        const summary = [
          `# Live JLCEDA Pro GUI Inspection: ${snapshot.friendlyName}`,
          `- Session: \`${snapshot.sessionId}\` (${snapshot.sessionTitle ?? "Live Window"})`,
          snapshot.localProjectDir ? `- Local Path: \`${snapshot.localProjectDir}\`` : `- Source: Live in-memory GUI project`,
          `- Boards: ${snapshot.boards.length} | BOM Parts: ${snapshot.bomParts.length} | PCB Placements: ${snapshot.pcbPlacements.length} | Ratlines: ${snapshot.ratlinesCount} | SCH DRC: ${snapshot.schDrcCount ?? "N/A"}`,
          `- Basic Part Rate: ${snapshot.diagnostic.summary.currentBasicRatePct}% → ${snapshot.diagnostic.summary.projectedBasicRatePct}% (Est. Feeder Fee Saved: ¥${snapshot.diagnostic.summary.estimatedFeederFeeSavedCny})`,
          canvasPreview ? `- Live Canvas Capture: ${canvasPreview.docType} ${canvasPreview.pageName} (${canvasPreview.mimeType}, ${canvasPreview.byteLength} bytes)` : null,
        ]
          .filter(Boolean)
          .join("\n");
        return {
          content: [
            { type: "text", text: summary },
            { type: "text", text: `\n\`\`\`json\n${JSON.stringify(metaWithoutRawBase64, null, 2)}\n\`\`\`` },
          ],
        };
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 8. Live JLCEDA Pro Canvas Visual Indicator Highlighting (Non-destructive overlay)
  server.registerTool(
    "eco_highlight_live_canvas",
    {
      title: "Highlight Components on Live JLCEDA Pro Canvas",
      description:
        "Draw non-destructive visual indicator circles/rectangles directly on the user's open JLCEDA Pro schematic or PCB canvas via generateIndicatorMarkers to pinpoint risky or extended-part components.",
      inputSchema: {
        sessionId: z.string().optional().describe("Optional explicit JLCEDA sessionId"),
        designators: z.array(z.string()).default([]).describe("Designators to highlight on canvas, e.g. ['C1', 'U1', 'R1']"),
        level: z.enum(["error", "warn", "info"]).default("warn").describe("Marker severity color/shape"),
        canvas: z.enum(["schematic", "pcb"]).default("schematic").describe("Target canvas to highlight"),
        zoom: z.boolean().default(true).describe("Auto-zoom canvas to highlighted markers"),
        clearOnly: z.boolean().default(false).describe("If true, removes existing indicator markers instead of drawing"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
      },
    },
    async ({ sessionId, designators, level, canvas, zoom, clearOnly }) => {
      try {
        if (clearOnly) {
          const cleared = await clearLiveGuiHighlights({ sessionId });
          return {
            content: [
              { type: "text", text: `Cleared live canvas indicator markers (removed=${cleared.removed}).` },
              { type: "text", text: `\n\`\`\`json\n${JSON.stringify(cleared, null, 2)}\n\`\`\`` },
            ],
          };
        }
        const result = await highlightLiveGuiComponents({
          sessionId,
          items: designators.map((d) => ({ designator: d, level })),
          canvas,
          zoom,
        });
        return {
          content: [
            {
              type: "text",
              text: `Highlighted ${result.highlightedDesignators.length} components on live ${result.canvas} (${result.pageName}): ${result.highlightedDesignators.join(", ") || "none matched"}.`,
            },
            { type: "text", text: `\n\`\`\`json\n${JSON.stringify(result, null, 2)}\n\`\`\`` },
          ],
        };
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 9. One-Click JLCPCB / SMT Manufacturing Pack Exporter (BOM + CPL + Gerber + Beginner Order Guide + Order URLs)
  server.registerTool(
    "eco_export_smt_pack",
    {
      title: "Export JLCPCB/SMT Manufacturing Pack (BOM + CPL + Gerber + Order URLs)",
      description:
        "Export JLCPCB-ready UTF-16LE BOM CSV, PickAndPlace CPL CSV (mm), Gerber ZIP, beginner parameter guide (FR-4 1.6mm), and optional silent JLCPCB order transfer URLs from either a local .eprj3 directory or the currently open live JLCEDA Pro session without mutating the source project.",
      inputSchema: {
        projectPath: z.string().optional().describe("Optional path to .eprj3 directory/manifest (defaults to live open JLCEDA window if omitted)"),
        sessionId: z.string().optional().describe("Optional explicit JLCEDA sessionId for live export"),
        outDir: z.string().min(1).describe("Output directory where JLCPCB_BOM.csv, JLCPCB_CPL.csv, JLCPCB_Gerber.zip, and JLCPCB_ORDER_GUIDE.md will be written"),
        includeOrderUrls: z.boolean().default(true).describe("Fetch silent JLCPCB PCB/SMT/LCSC order transfer URLs"),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
      },
    },
    async ({ projectPath, sessionId, outDir, includeOrderUrls }) => {
      try {
        const pack = await exportSmtProductionPack({
          projectPath,
          sessionId,
          outputDir: resolve(outDir),
          includeOrderUrls,
        });
        const fileLines = pack.files.map(
          (f) => `- \`${f.filename}\` (${f.byteLength} bytes, sha256:${f.sha256.slice(0, 12)})`,
        );
        const summary = [
          `# JLCPCB / SMT Production Pack: ${pack.projectName}`,
          `- Output Directory: \`${pack.outputDir}\``,
          `- Exported Files:`,
          ...fileLines,
          pack.orderUrls.pcbOrderUrl ? `- PCB Order URL: ${pack.orderUrls.pcbOrderUrl}` : null,
          pack.orderUrls.smtOrderUrl ? `- SMT Order URL: ${pack.orderUrls.smtOrderUrl}` : null,
          pack.orderUrls.lcscBomUrl ? `- LCSC BOM URL: ${pack.orderUrls.lcscBomUrl}` : null,
        ]
          .filter(Boolean)
          .join("\n");
        return {
          content: [
            { type: "text", text: summary },
            { type: "text", text: `\n\`\`\`json\n${JSON.stringify(pack, null, 2)}\n\`\`\`` },
          ],
        };
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 10. Datasheet & LCSC Device Spec Extractor (Read-only)
  server.registerTool(
    "eco_extract_datasheet_spec",
    {
      title: "Extract Regulator Datasheet Specs & Pin Geometry",
      description:
        "Extract structured Buck/LDO regulator specs (Vin_min/max, Iout_max, Vref, temp range, and pin roles) from an LCSC C-ID via live LCEDA-Pro LIB_Device + LIB_Symbol.getGeometry and/or a datasheet text/image excerpt.",
      inputSchema: {
        candidateLcscId: z.string().optional().describe("Optional LCSC part number (e.g. C509397)"),
        live: z.boolean().default(false).describe("Query running local LCEDA-Pro LIB_Device & LIB_Symbol API"),
        datasheetText: z.string().optional().describe("Optional datasheet text excerpt"),
        datasheetImageBase64: z.string().optional().describe("Optional base64-encoded datasheet screenshot"),
        datasheetImageMimeType: z.string().default("image/png").describe("MIME type of datasheet image"),
        vendor: VENDOR_SCHEMA.describe("Optional multimodal LLM vendor or 'deterministic'"),
        model: z.string().optional().describe("Optional model ID override"),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
      },
    },
    async ({
      candidateLcscId,
      live,
      datasheetText,
      datasheetImageBase64,
      datasheetImageMimeType,
      vendor,
      model,
    }) => {
      try {
        let baseContext = undefined;
        if (live && candidateLcscId) {
          const client = new LcedaCliClient();
          const sessions = await client.sessionList();
          const alive = sessions.value?.find((s) => (s as { status?: string }).status === "alive");
          let sid = alive?.sessionId;
          let openedTmp = false;
          if (!sid) {
            const o = await client.open({ headless: true });
            if (o.ok && o.value?.sessionId) {
              sid = o.value.sessionId;
              openedTmp = true;
            }
          }
          if (sid) {
            try {
              const r = await client.invoke<{
                name: string;
                footprint?: string;
                otherProperty?: Record<string, unknown>;
                symbolPins: Array<{ pinNumber: string; pinName: string }>;
              } | null>({
                sessionId: sid,
                args: { cid: candidateLcscId.trim().toUpperCase() },
                code: `
                  const d = await eda.lib_Device.getByLcscIds(__CLI__.args.cid);
                  if (!d) return null;
                  const sym = await eda.lib_Symbol.getGeometry(d.symbolUuid, d.libraryUuid).catch(() => null);
                  return {
                    name: d.name,
                    footprint: d.footprint?.displaytitle || d.otherProperty?.["Supplier Footprint"],
                    otherProperty: d.otherProperty || {},
                    symbolPins: (sym?.pins || []).map(p => ({ pinNumber: String(p.pinNumber), pinName: String(p.pinName || p.pinNumber) })),
                  };
                `,
              });
              if (r.ok && r.value) {
                baseContext = buildRegulatorContextFromJlcDevice({
                  lcscId: candidateLcscId,
                  name: r.value.name,
                  footprint: r.value.footprint,
                  otherProperty: r.value.otherProperty,
                  symbolPins: r.value.symbolPins,
                });
              }
            } finally {
              if (openedTmp) await client.sessionClose(sid, true).catch(() => null);
            }
          }
        }

        const out = await extractRegulatorContextFromDatasheet({
          vendor: resolveOptionalVendor(vendor),
          model,
          datasheetText,
          datasheetImage: datasheetImageBase64
            ? { mimeType: datasheetImageMimeType, base64: datasheetImageBase64, label: "datasheet" }
            : undefined,
          baseContext,
        });

        const summary = [
          `# Extracted Regulator Datasheet Spec: ${out.context.partName} (${out.context.lcscId})`,
          `- Extractor: ${out.modelUsed}`,
          `- Package: ${out.context.footprint} (${out.context.pins.length} pins)`,
          `- Ratings: Vin=${out.context.vinMinV}V~${out.context.vinMaxV}V, Iout=${out.context.ioutMaxA}A, Vref=${out.context.vrefV}V, Temp=${out.context.tempMinC}℃~+${out.context.tempMaxC}℃`,
        ].join("\n");

        return {
          content: [
            { type: "text", text: summary },
            { type: "text", text: `\n\`\`\`json\n${JSON.stringify(out, null, 2)}\n\`\`\`` },
          ],
        };
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // Resource: Supported 10 Global Model Vendors
  server.registerResource(
    "global-model-vendors",
    "pcb-eco://vendors",
    {
      title: "Supported Global LLM Vendors (10 Vendors)",
      description: "Registry of the 10 global LLM vendors supported by pcb-eco-agent Harness.",
      mimeType: "application/json",
    },
    async () => ({
      contents: [
        {
          uri: "pcb-eco://vendors",
          mimeType: "application/json",
          text: JSON.stringify(Object.values(GLOBAL_MODEL_VENDORS), null, 2),
        },
      ],
    }),
  );

  // Prompt: Standard Safe Hardware ECO Workflow
  server.registerPrompt(
    "eco_workflow_guide",
    {
      title: "Safe Hardware ECO Workflow Guide",
      description: "Standard safety-first operating procedure for running supply-chain BOM reconciliation and ECO refactoring on a JLCEDA Pro (.eprj3) project.",
      argsSchema: {
        projectPath: z
          .string()
          .optional()
          .describe("Absolute path to target .eprj3 directory (omit when targeting the live open JLCEDA GUI board)"),
        goal: z
          .string()
          .optional()
          .describe("Target goal such as SMT cost-down, domestic Buck swap, or wide-temp hardening"),
      },
    },
    ({ projectPath, goal }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              `Run a safe, verifiable hardware supply-chain ECO workflow${projectPath ? ` on JLCEDA Pro project: ${projectPath}` : " on the currently open live JLCEDA Pro board"}.`,
              goal ? `Target goal: ${goal}.` : "",
              `Dual-MCP Synergy SOP (LCEDA-Pro --mcp primitives + pcb-eco-agent supply-chain & safety gates):`,
              `1. Call eco_inspect_live_eda (for live open board) or eco_diagnose_eprj3 first to audit Basic/Extended Parts and voltage/thermal derating risks.`,
              `2. Use eco_highlight_live_canvas to visually flag non-Basic or high-risk designators directly on the user's open canvas.`,
              `3. For cross-model IC replacement, call eco_extract_datasheet_spec (if datasheet text/image available) + eco_plan_and_apply_l2 with dryRun=true first to verify electrical safety margins (>=1.2x Vin, temperature ceiling) and deterministic feedback divider (<1% error).`,
              `4. Always specify outputProjectPath (or outDir) so the original .eprj3 remains untouched as a rollback baseline.`,
              `5. After applying changes, call eco_verify_three_way with baseProjectPath to confirm SCH=PCB=BOM consistency and 0-mil locked-zone drift, and optionally eco_export_smt_pack for JLCPCB BOM/CPL/Gerber order package.`,
            ]
              .filter(Boolean)
              .join("\n"),
          },
        },
      ],
    }),
  );

  return server;
}
