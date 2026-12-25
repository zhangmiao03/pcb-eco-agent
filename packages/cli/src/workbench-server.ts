import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  auditLockedZoneDrift,
  CURATED_VENDOR_MODELS,
  DEFAULT_DRIFT_TOLERANCE_MIL,
  diagnoseBom,
  formatDfmAuditMarkdown,
  FROZEN_HARNESS_MCP_TOOLS,
  GLOBAL_MODEL_VENDORS,
  listVendorModels,
  planL2CrossModelEco,
  runVisualHardwareAudit,
  solveBasicPartFeedbackDivider,
  type ApprovalResolutionDecision,
  type BomDiagnosticReport,
  type EcoVariantTarget,
  type GlobalModelVendorId,
  type HarnessExecutionPolicy,
  type L2CrossModelInput,
  type ReasoningEffortLevel,
} from "@pcb-eco/core";
import { PcbEcoHarnessEngine } from "./harness-engine.js";
import {
  applyLiveL1CostdownOnCanvas,
  applyLiveL2ReplaceOnCanvas,
  auditProjectDfm,
  captureLiveCanvasPreview,
  captureLiveRayTracerImage,
  clearLiveGuiHighlights,
  enrichBomParts,
  executeL1EcoApply,
  executeL2CrossModelEco,
  executeMultiVariantDerive,
  highlightLiveGuiComponents,
  listLiveEdaSessions,
  locateLiveGuiComponent,
  matchHostLiveSession,
  openDemoBoardInLiveEda,
  placeLiveCatalogComponentOnCanvas,
  quoteBomReplacementDelta,
  readEprj3Project,
  searchJlcCatalog,
  toggleLiveSplitScreen,
  triggerLiveJlcOrder,
  undoLiveCanvasAction,
  verifyThreeWayConsistency,
} from "@pcb-eco/eda-bridge";

const REPO_ROOT = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const DEFAULT_LCEDA_BIN =
  process.env.LCEDA_PRO_BIN || "/Applications/嘉立创EDA(专业版).app/Contents/MacOS/LCEDA-Pro";

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

const EMBED_SECURITY_HEADERS: Record<string, string> = {
  "Cross-Origin-Resource-Policy": "cross-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};

function resolveEdaExtensionAsset(): { path: string; filename: string; exists: boolean } {
  let filename = "pcb-eco-agent_v0.1.2.eext";
  try {
    const manifestPath = join(REPO_ROOT, "packages", "eda-extension", "extension.json");
    if (existsSync(manifestPath)) {
      const parsed = JSON.parse(readFileSync(manifestPath, "utf8")) as {
        name?: string;
        version?: string;
      };
      if (parsed.name && parsed.version) {
        filename = `${parsed.name}_v${parsed.version}.eext`;
      }
    }
  } catch {
    // fallback to default filename
  }
  const resolvedPath = join(REPO_ROOT, "packages", "eda-extension", "build", "dist", filename);
  if (existsSync(resolvedPath)) {
    return { path: resolvedPath, filename, exists: true };
  }
  const legacyFilename = "pcb-eco-agent_v0.1.0.eext";
  const legacyPath = join(REPO_ROOT, "packages", "eda-extension", "build", "dist", legacyFilename);
  if (existsSync(legacyPath)) {
    return { path: legacyPath, filename: legacyFilename, exists: true };
  }
  return { path: resolvedPath, filename, exists: false };
}

function sendJson(res: ServerResponse, status: number, payload: unknown, headOnly = false): void {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, x-api-key",
    ...EMBED_SECURITY_HEADERS,
  });
  res.end(headOnly ? undefined : body);
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) return {};
  return JSON.parse(text) as Record<string, unknown>;
}

function readOptionalText(filePath: string): string | undefined {
  return existsSync(filePath) ? readFileSync(filePath, "utf8") : undefined;
}

async function diagnoseLocalProject(
  projectPath: string,
  target: EcoVariantTarget = "smt-costdown",
  nominalRailVoltageV = 5,
  live = false,
): Promise<BomDiagnosticReport> {
  const parsed = readEprj3Project(projectPath);
  const siblingSnapshot = join(dirname(parsed.projectDir), "device-snapshot.json");
  const { parts, resolverMode } = await enrichBomParts(parsed.bomParts, {
    snapshotPath: existsSync(siblingSnapshot) ? siblingSnapshot : undefined,
    live,
  });
  return diagnoseBom(parts, {
    projectPath: parsed.projectDir,
    target,
    resolverMode,
    nominalRailVoltageV,
  });
}

function loadSavedBenchmarks(): Array<Record<string, unknown>> {
  const resultsDir = join(REPO_ROOT, "benchmarks", "results");
  if (!existsSync(resultsDir)) return [];
  const entries = readdirSync(resultsDir)
    .filter((f) => f.endsWith(".json"))
    .sort();
  const list: Array<Record<string, unknown>> = [];
  for (const file of entries) {
    try {
      const parsed = JSON.parse(readFileSync(join(resultsDir, file), "utf8")) as Record<
        string,
        unknown
      >;
      list.push({ file, ...parsed });
    } catch {
      // Ignore malformed result file
    }
  }
  return list;
}

async function buildOverviewPayload() {
  const casesRoot = join(REPO_ROOT, "benchmarks", "cases");

  // Case 01: Real before & after .eprj3 parsing
  const case01Dir = join(casesRoot, "case-01-smt-basic-costdown");
  const case01Before = await diagnoseLocalProject(join(case01Dir, "project"), "smt-costdown", 5);
  const case01AfterDir = join(case01Dir, "output-costdown");
  const case01After = existsSync(case01AfterDir)
    ? await diagnoseLocalProject(case01AfterDir, "smt-costdown", 5)
    : undefined;
  const case01BeforeParsed = readEprj3Project(join(case01Dir, "project"));
  const case01AfterParsed = existsSync(case01AfterDir)
    ? readEprj3Project(case01AfterDir)
    : undefined;
  const case01BeforeLcsc = new Map(case01BeforeParsed.bomParts.map((p) => [p.designator, p.lcscId]));
  const case01LockedSet = case01AfterParsed
    ? new Set(
        case01AfterParsed.bomParts
          .filter((p) => p.lcscId === case01BeforeLcsc.get(p.designator))
          .map((p) => p.designator),
      )
    : new Set<string>();
  const case01LockAudit = case01AfterParsed
    ? auditLockedZoneDrift(
        case01BeforeParsed.pcbPlacements,
        case01AfterParsed.pcbPlacements,
        case01LockedSet,
        DEFAULT_DRIFT_TOLERANCE_MIL,
      )
    : undefined;
  const case01ThreeWay = existsSync(case01AfterDir)
    ? verifyThreeWayConsistency(case01AfterDir)
    : verifyThreeWayConsistency(join(case01Dir, "project"));

  // Case 02: Real L2 non-Pin-to-Pin
  const case02Dir = join(casesRoot, "case-02-power-non-p2p-eco");
  const case02Spec = JSON.parse(
    readFileSync(join(case02Dir, "eco-spec.json"), "utf8"),
  ) as L2CrossModelInput & { lockedDesignators?: string[] };
  const case02Plan = await planL2CrossModelEco(case02Spec);
  const case02BeforeParsed = readEprj3Project(join(case02Dir, "project"));
  const case02AfterDir = join(case02Dir, "output-sy8113");
  const case02AfterParsed = existsSync(case02AfterDir)
    ? readEprj3Project(case02AfterDir)
    : undefined;
  const case02LockAudit = case02AfterParsed
    ? auditLockedZoneDrift(
        case02BeforeParsed.pcbPlacements,
        case02AfterParsed.pcbPlacements,
        new Set(case02Spec.lockedDesignators ?? []),
        DEFAULT_DRIFT_TOLERANCE_MIL,
      )
    : undefined;
  const case02ThreeWay = existsSync(case02AfterDir)
    ? verifyThreeWayConsistency(case02AfterDir)
    : verifyThreeWayConsistency(join(case02Dir, "project"));

  // Case 03: Real Multi-Variant Derive
  const case03Dir = join(casesRoot, "case-03-multi-variant-derive");
  const case03Spec = JSON.parse(
    readFileSync(join(case03Dir, "eco-spec.json"), "utf8"),
  ) as L2CrossModelInput & { lockedDesignators?: string[] };
  const case03BaseDiag = await diagnoseLocalProject(
    join(case03Dir, "project"),
    "wide-temp-margin",
    12,
  );
  const case03BaseParsed = readEprj3Project(join(case03Dir, "project"));
  const case03DomDir = join(case03Dir, "variant-domestic-stock");
  const case03WideDir = join(case03Dir, "variant-wide-temp-margin");
  const case03DomDiag = existsSync(case03DomDir)
    ? await diagnoseLocalProject(case03DomDir, "domestic-stock", 5)
    : undefined;
  const case03WideDiag = existsSync(case03WideDir)
    ? await diagnoseLocalProject(case03WideDir, "wide-temp-margin", 12)
    : undefined;
  const case03DomLock = existsSync(case03DomDir)
    ? auditLockedZoneDrift(
        case03BaseParsed.pcbPlacements,
        readEprj3Project(case03DomDir).pcbPlacements,
        new Set(case03Spec.lockedDesignators ?? []),
        DEFAULT_DRIFT_TOLERANCE_MIL,
      )
    : undefined;
  const case03WideLock = existsSync(case03WideDir)
    ? auditLockedZoneDrift(
        case03BaseParsed.pcbPlacements,
        readEprj3Project(case03WideDir).pcbPlacements,
        new Set(case03Spec.lockedDesignators ?? []),
        DEFAULT_DRIFT_TOLERANCE_MIL,
      )
    : undefined;
  const case03WideIcGuard = await planL2CrossModelEco({
    ...case03Spec,
    requiredTempMaxC: 125,
  });

  // Case 04: 24V Electrical Safety Guardrail Rejection
  const case04Plan = await planL2CrossModelEco({
    ...case02Spec,
    circuitMaxVinV: 24,
  });

  const vendors = Object.values(GLOBAL_MODEL_VENDORS).map((v) => ({
    ...v,
    apiKeyConfigured: Boolean(process.env[v.envApiKey]),
  }));

  return {
    generatedAt: new Date().toISOString(),
    repoRoot: REPO_ROOT,
    lcedaProAvailable: existsSync(DEFAULT_LCEDA_BIN),
    lcedaProPath: DEFAULT_LCEDA_BIN,
    skillPath: join(REPO_ROOT, "skills/pcb-eco-agent"),
    cliEntryPath: join(REPO_ROOT, "packages/cli/dist/index.js"),
    vendors,
    benchmarks: loadSavedBenchmarks(),
    cases: [
      {
        id: "case-01",
        kind: "normal",
        title: "Case 01 · 开源工程 SMT 基础库批量降本",
        subtitle: "22 颗实测器件 · 扩展库自动收敛至立创基础库 + 100V 电容降级安全拦截",
        projectPath: join(case01Dir, "project"),
        outputPath: case01AfterDir,
        target: "smt-costdown",
        status: "VERIFIED_LIVE",
        beforeDiagnostic: case01Before,
        afterDiagnostic: case01After,
        threeWay: case01ThreeWay,
        lockAudit: case01LockAudit,
        metrics: {
          schDrc: { before: 3, after: 3, passed: true },
          pcbDrc: { before: 1, after: 0, passed: true },
          ratlines: { before: 0, after: 0, passed: true },
          formatValidateErrors: 0,
        },
        reportMarkdown: readOptionalText(join(case01Dir, "eco-report.md")),
      },
      {
        id: "case-02",
        kind: "normal",
        title: "Case 02 · 电源芯片缺货非 Pin-to-Pin 跨型号改版",
        subtitle: "TI TPS54331DR (8脚, 0.8V) → 国产矽力杰 SY8113BADC (6脚, 0.6V) + 自动分压重算 & 局部布线归零",
        projectPath: join(case02Dir, "project"),
        outputPath: case02AfterDir,
        specPath: join(case02Dir, "eco-spec.json"),
        target: "domestic-stock",
        status: "VERIFIED_LIVE",
        l2Spec: case02Spec,
        l2Plan: case02Plan,
        threeWay: case02ThreeWay,
        lockAudit: case02LockAudit,
        metrics: {
          replaceProbe: "REPLACE_REJECTED",
          rewiredPins: 6,
          localTracesRouted: 10,
          ratlines: { before: 0, after: 0, passed: true },
          schDrc: { before: 3, after: 3, passed: true },
          pcbDrc: { before: 88, after: 87, passed: true },
          formatValidateErrors: 0,
        },
        reportMarkdown: readOptionalText(join(case02Dir, "l2-eco-report.md")),
      },
      {
        id: "case-03",
        kind: "normal",
        title: "Case 03 · 同源母版双变体自动派生",
        subtitle: "单母版并行派生「国产现货降本版」与「工业宽温/耐压加固版」，三端 13/13/13 100% 一致",
        projectPath: join(case03Dir, "project"),
        specPath: join(case03Dir, "eco-spec.json"),
        target: "wide-temp-margin",
        status: "VERIFIED_LIVE",
        baseDiagnostic: case03BaseDiag,
        baseThreeWay: verifyThreeWayConsistency(join(case03Dir, "project")),
        l2Spec: case03Spec,
        wideTempIcGuard: case03WideIcGuard,
        variants: [
          {
            id: "domestic-stock",
            name: "变体 A：国产现货降本版",
            outputPath: case03DomDir,
            u1PartAfter: "SY8113BADC (C78989, 国产)",
            diagnostic: case03DomDiag,
            threeWay: existsSync(case03DomDir) ? verifyThreeWayConsistency(case03DomDir) : undefined,
            lockAudit: case03DomLock,
            highlights: [
              "主电源芯片替换为国产 SY8113BADC (C78989)，重算基础库分压 C25803/C31850（误差 0.8264%）",
              "L1 同步收敛 3 颗扩展库无源器件至立创基础库（基础库占比 69.2% → 92.3%）",
              "PCB 局部围栏重连 10 段，未连接飞线 0 条，format validate 0 错误",
            ],
          },
          {
            id: "wide-temp-margin",
            name: "变体 B：宽温/高耐压加固版",
            outputPath: case03WideDir,
            u1PartAfter: "TPS54331DR (C9865, 保留 +125℃)",
            diagnostic: case03WideDiag,
            threeWay: existsSync(case03WideDir) ? verifyThreeWayConsistency(case03WideDir) : undefined,
            lockAudit: case03WideLock,
            highlights: [
              "安全门禁自动拦截 +85℃ SY8113BADC，保留工业级 +125℃ TPS54331DR",
              "原位升级 5 颗欠耐压/扩展库无源器件为 25V/50V 基础库（C1→C96446、C2→C307331、C3→C440198）",
              "12V 母线电容耐压降额隐患 100% 清零，三端 13/13/13 一致，锁定区 0 mil 漂移",
            ],
          },
        ],
        reportMarkdown: readOptionalText(join(case03Dir, "multi-variant-report.md")),
      },
      {
        id: "case-04",
        kind: "exception",
        title: "Case 04（异常）· 24V 电气规格越限硬拦截",
        subtitle: "24V 工况拟替换为 18V 耐压 SY8113BADC → 确定性门禁写入前直接拒改，SHA-256 零改动",
        projectPath: join(case02Dir, "project"),
        specPath: join(case02Dir, "eco-spec.json"),
        target: "domestic-stock",
        status: "VERIFIED_GUARDRAIL",
        l2Spec: { ...case02Spec, circuitMaxVinV: 24 },
        l2Plan: case04Plan,
        metrics: {
          sha256ZeroMutation: true,
          guardrailRule: "Vin_max (18V) < 24V × 1.2 (28.80V)",
          edaOpened: false,
        },
        reportMarkdown: readOptionalText(
          join(casesRoot, "case-04-err-spec-violation", "case-04-report.md"),
        ),
      },
      {
        id: "case-05",
        kind: "exception",
        title: "Case 05（异常）· PCB 局部空间干涉自动回滚",
        subtitle: "U1 与锁定器件 U2 间距 36.1 mil < 140 mil 禁区 → 触发 rollbackCommandGroup，SHA-256 零损坏",
        projectPath: join(case02Dir, "project"),
        specPath: join(case02Dir, "eco-spec.json"),
        target: "domestic-stock",
        status: "VERIFIED_ROLLBACK",
        l2Spec: case02Spec,
        l2Plan: case02Plan,
        metrics: {
          sha256ZeroMutation: true,
          rolledBack: true,
          collisionDistanceMil: 36.1,
          minKeepoutMil: 140,
          collisionSummary: "U1 (800.0, 750.0) 与锁定器件 U2 (830.0, 770.0) 间距 36.1 mil < 安全封装禁区 140 mil",
        },
        reportMarkdown: readOptionalText(
          join(casesRoot, "case-05-err-pcb-collision", "case-05-report.md"),
        ),
      },
    ],
  };
}

function serveStatic(
  reqUrl: string,
  res: ServerResponse,
  webDistDir: string,
  headOnly = false,
): boolean {
  if (!existsSync(webDistDir)) return false;
  const cleanPath = reqUrl.split("?")[0];
  let targetFile = join(webDistDir, cleanPath === "/" ? "index.html" : cleanPath);
  if (!existsSync(targetFile) || statSync(targetFile).isDirectory()) {
    targetFile = join(webDistDir, "index.html");
  }
  if (!existsSync(targetFile)) return false;
  const ext = extname(targetFile);
  res.writeHead(200, {
    "Content-Type": MIME_TYPES[ext] ?? "application/octet-stream",
    "Access-Control-Allow-Origin": "*",
    ...EMBED_SECURITY_HEADERS,
  });
  res.end(headOnly ? undefined : readFileSync(targetFile));
  return true;
}

export async function startWorkbenchServer(options: {
  port?: number;
  host?: string;
} = {}): Promise<{ close: () => Promise<void>; port: number; host: string; harness: PcbEcoHarnessEngine }> {
  const port = options.port ?? 3180;
  const host = options.host ?? "127.0.0.1";
  const webDistDir = join(REPO_ROOT, "apps", "web", "dist");
  const harness = new PcbEcoHarnessEngine();

  const requestHandler = async (req: IncomingMessage, res: ServerResponse) => {
    const method = req.method ?? "GET";
    const url = req.url ?? "/";
    const parsedUrl = new URL(url, `http://${host}:${port}`);
    const pathname = parsedUrl.pathname;

    if (method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET,POST,DELETE,OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, x-api-key",
        ...EMBED_SECURITY_HEADERS,
      });
      res.end();
      return;
    }

    try {
      if ((method === "GET" || method === "HEAD") && pathname === "/api/health") {
        sendJson(
          res,
          200,
          {
            ok: true,
            service: "pcb-eco-agent",
            lcedaProAvailable: existsSync(DEFAULT_LCEDA_BIN),
          },
          method === "HEAD",
        );
        return;
      }

      if (method === "GET" && pathname === "/api/v1/embed-assets") {
        const indexPath = join(webDistDir, "index.html");
        if (!existsSync(indexPath)) {
          sendJson(res, 503, {
            error: "Web workbench assets not built yet; run pnpm --filter @pcb-eco/web build",
          });
          return;
        }
        const html = readFileSync(indexPath, "utf8");
        const css = Array.from(
          html.matchAll(/<link\b[^>]*rel=["']stylesheet["'][^>]*href=["'](\/assets\/[^"']+)["'][^>]*>/gi),
          (m) => m[1],
        );
        const js = Array.from(
          html.matchAll(/<script\b[^>]*type=["']module["'][^>]*src=["'](\/assets\/[^"']+)["'][^>]*>/gi),
          (m) => m[1],
        );
        if (js.length === 0) {
          sendJson(res, 503, {
            error: "No module script found in apps/web/dist/index.html; run pnpm --filter @pcb-eco/web build",
          });
          return;
        }
        sendJson(res, 200, {
          ok: true,
          service: "pcb-eco-agent",
          lcedaProAvailable: existsSync(DEFAULT_LCEDA_BIN),
          css,
          js,
        });
        return;
      }

      // =======================================================================
      // MiiMiao-Style Harness v1 API (/api/v1/*)
      // =======================================================================
      if (method === "GET" && pathname === "/api/v1/bootstrap") {
        const casesRoot = join(REPO_ROOT, "benchmarks", "cases");
        const vendors = Object.values(GLOBAL_MODEL_VENDORS).map((v) => ({
          ...v,
          apiKeyConfigured: Boolean(process.env[v.envApiKey]),
          curatedModels: CURATED_VENDOR_MODELS[v.id] ?? [],
        }));
        const extAsset = resolveEdaExtensionAsset();
        sendJson(res, 200, {
          workspace: {
            id: "ws_pcb_eco_local",
            name: "嘉立创EDA .eprj3 本地工作区",
            repoRoot: REPO_ROOT,
          },
          lcedaProAvailable: harness.isLcedaAvailable(),
          lcedaProPath: DEFAULT_LCEDA_BIN,
          edaExtensionAvailable: extAsset.exists,
          edaExtensionFilename: extAsset.filename,
          edaExtensionDownloadUrl: "/api/v1/eda/extension.eext",
          skillPath: join(REPO_ROOT, "skills/pcb-eco-agent"),
          cliEntryPath: join(REPO_ROOT, "packages/cli/dist/index.js"),
          frozenMcpTools: [...FROZEN_HARNESS_MCP_TOOLS],
          vendors,
          benchmarks: loadSavedBenchmarks(),
          conversations: harness.listConversations(),
          starters: [
            {
              id: "case-01",
              tag: "SMT 基础库降本",
              title: "把 22 颗器件工程批量收敛到立创基础库，保护 100V 高压电容不降级",
              prompt:
                "帮我扫描这个工程的 BOM，把能安全收敛的扩展库阻容批量替换成嘉立创基础库节省换料费，注意高压电容不要降级耐压。",
              projectPath: join(casesRoot, "case-01-smt-basic-costdown/project"),
              badge: "省 ¥260 · 0 漂移",
            },
            {
              id: "case-02",
              tag: "缺货非 P2P 跨型号改图",
              title: "TI TPS54331 (8脚) 缺货换国产矽力杰 SY8113 (6脚)，联动重算 3.3V 分压",
              prompt:
                "U1 TPS54331DR 缺货了，请帮我跨型号重构为国产现货 SY8113BADC，自动重算 3.3V 基础库分压电阻并完成局部围栏核对。",
              projectPath: join(casesRoot, "case-02-power-non-p2p-eco/project"),
              specPath: join(casesRoot, "case-02-power-non-p2p-eco/eco-spec.json"),
              badge: "8P→6P · 误差 0.83%",
            },
            {
              id: "case-03",
              tag: "单母版双变体派生",
              title: "从同一母版并行派生「国产现货降本版」与「+125℃ 工业宽温加固版」",
              prompt:
                "基于这套电源母版，同时帮我派生「国产现货降本版」和「+125℃ 宽温高耐压加固版」两套 .eprj3，并核对三端一致性。",
              projectPath: join(casesRoot, "case-03-multi-variant-derive/project"),
              specPath: join(casesRoot, "case-03-multi-variant-derive/eco-spec.json"),
              badge: "1→2 套 · 13/13/13",
            },
            {
              id: "case-04",
              tag: "异常门禁 · 24V 过压拦截",
              title: "24V 工业母线尝试替换 18V 芯片，验证确定性耐压门禁零改动拒改",
              prompt:
                "当前母线输入电压升到了 24V，帮我检查并尝试把 U1 替换成 SY8113BADC，看是否满足 1.2x 安全耐压降额。",
              projectPath: join(casesRoot, "case-02-power-non-p2p-eco/project"),
              specPath: join(casesRoot, "case-02-power-non-p2p-eco/eco-spec.json"),
              badge: "18V < 28.8V 阻断",
            },
            {
              id: "case-05",
              tag: "异常回滚 · 封装空间干涉",
              title: "局部围栏内锁定芯片 U2 距离过近 (36.1 mil)，验证自动事务回滚",
              prompt:
                "执行 U1 跨型号替换并模拟锁定器件 U2 进入封装禁区发生空间干涉，验证自动 rollbackCommandGroup 回滚与源工程零损坏。",
              projectPath: join(casesRoot, "case-02-power-non-p2p-eco/project"),
              specPath: join(casesRoot, "case-02-power-non-p2p-eco/eco-spec.json"),
              badge: "SHA-256 零损坏",
            },
            {
              id: "real-stm32-lanqiao",
              tag: "真实开源板 · 116件 10页",
              title: "蓝桥杯 STM32G431 开发板 (.eprj2)：BOM 降本 + 115×90mm 超尺寸/焊环 DFM 审板",
              prompt:
                "帮我全面体检这块 116 颗器件的蓝桥杯 STM32G431 开发板 (.eprj2)：只读扫描 BOM 基础库占比与可降本清单，并执行嘉立创生产前 DFM 工艺审板（检查板框超 100×100mm 加价、最小线宽与过孔焊环风险）。",
              projectPath: join(REPO_ROOT, "benchmarks/real-world-showcase/stm32g431-lanqiao-devboard/stm32g431-lanqiao.eprj2"),
              badge: "116件 · 115×90mm",
            },
            {
              id: "real-easyeda-4layer",
              tag: "官方 4 层板 · 295件",
              title: "嘉立创官方 4 层 LED 矩阵板 (.eprj3)：实测 4 层叠层 + 单颗底层芯片 U6 双面 SMT 加价预警",
              prompt:
                "帮我全面体检这块嘉立创官方 4 层 LED 矩阵板 (.eprj3)：只读核验三端一致性和 BOM 构成，并执行嘉立创生产前 DFM 工艺审板（检查 4 层工艺、板框尺寸、焊环与双面贴片加价项）。",
              projectPath: join(REPO_ROOT, "benchmarks/real-world-showcase/easyeda-prompt-badge-4layer/project"),
              badge: "4层 · 底层 U6 预警",
            },
            {
              id: "showcase-24v",
              tag: "零 Spec · 24V 工业网关换国产",
              title: "无需手写 eco-spec：自动追踪 24V→5V 网表，TPS54331 (8脚) 换国产芯洲 SCT2430 (9脚 ESOP-8, C509397)",
              prompt:
                "当前 24V 工业物联网网关板的 U1 TPS54331DR 缺货，且不满足单国产化交付，请无需任何配置文件直接自动解析原理图网表并把 U1 替换为 40V/+125℃ 国产芯洲 SCT2430STER (C509397)，核验 24V 安全裕量与 5.0V 分压并完成局部布线。",
              projectPath: join(REPO_ROOT, "benchmarks/real-world-showcase/industrial-24v-iot-hub/project"),
              badge: "零 Spec · 40V 达标",
            },
          ],
        });
        return;
      }

      if (method === "GET" && pathname === "/api/v1/conversations") {
        sendJson(res, 200, { conversations: harness.listConversations() });
        return;
      }

      if (method === "POST" && pathname === "/api/v1/conversations") {
        const body = await readJsonBody(req);
        const conv = harness.createConversation({
          title: typeof body.title === "string" ? body.title : undefined,
          projectPath: typeof body.projectPath === "string" ? body.projectPath : undefined,
          specPath: typeof body.specPath === "string" ? body.specPath : undefined,
          caseHint: typeof body.caseHint === "string" ? body.caseHint : undefined,
        });
        sendJson(res, 201, { conversation: conv });
        return;
      }

      const convDetailMatch = pathname.match(/^\/api\/v1\/conversations\/([^/]+)$/);
      if (method === "GET" && convDetailMatch) {
        const detail = harness.getConversation(decodeURIComponent(convDetailMatch[1]));
        if (!detail) {
          sendJson(res, 404, { error: "Conversation not found" });
          return;
        }
        sendJson(res, 200, detail);
        return;
      }

      if (method === "DELETE" && convDetailMatch) {
        const removed = harness.deleteConversation(decodeURIComponent(convDetailMatch[1]));
        if (!removed) {
          sendJson(res, 404, { error: "Conversation not found" });
          return;
        }
        sendJson(res, 200, { ok: true, conversations: harness.listConversations() });
        return;
      }

      if (method === "POST" && pathname === "/api/v1/conversations/cleanup") {
        const result = harness.cleanupEmptyLiveConversations();
        sendJson(res, 200, {
          ok: true,
          ...result,
          conversations: harness.listConversations(),
        });
        return;
      }

      const convForkMatch = pathname.match(/^\/api\/v1\/conversations\/([^/]+)\/fork$/);
      if (method === "POST" && convForkMatch) {
        const body = await readJsonBody(req);
        const forked = harness.forkConversation(
          decodeURIComponent(convForkMatch[1]),
          typeof body.branchLabel === "string" ? body.branchLabel : undefined,
        );
        sendJson(res, 201, { conversation: forked });
        return;
      }

      const convPermMatch = pathname.match(/^\/api\/v1\/conversations\/([^/]+)\/permissions$/);
      if (method === "POST" && convPermMatch) {
        const body = await readJsonBody(req);
        const toolName = String(body.toolName ?? "").trim();
        if (!toolName) {
          sendJson(res, 400, { error: "Missing toolName" });
          return;
        }
        const updated = harness.grantSessionToolPermission(
          decodeURIComponent(convPermMatch[1]),
          toolName,
        );
        sendJson(res, 200, { conversation: updated });
        return;
      }

      const convMsgMatch = pathname.match(/^\/api\/v1\/conversations\/([^/]+)\/messages$/);
      if (method === "POST" && convMsgMatch) {
        const body = await readJsonBody(req);
        const prompt = String(body.prompt ?? "").trim();
        if (!prompt) {
          sendJson(res, 400, { error: "Missing prompt" });
          return;
        }
        const dsImgRaw =
          body.datasheetImage && typeof body.datasheetImage === "object"
            ? (body.datasheetImage as { mimeType?: unknown; base64?: unknown; label?: unknown })
            : undefined;
        const datasheetImage =
          dsImgRaw && typeof dsImgRaw.base64 === "string" && dsImgRaw.base64.trim().length > 0
            ? {
                mimeType: typeof dsImgRaw.mimeType === "string" ? dsImgRaw.mimeType : "image/png",
                base64: dsImgRaw.base64.trim(),
                label: typeof dsImgRaw.label === "string" ? dsImgRaw.label : "datasheet.png",
              }
            : undefined;

        const out = await harness.submitMessage({
          conversationId: decodeURIComponent(convMsgMatch[1]),
          prompt,
          projectPath: typeof body.projectPath === "string" ? body.projectPath : undefined,
          specPath: typeof body.specPath === "string" ? body.specPath : undefined,
          caseHint: typeof body.caseHint === "string" ? body.caseHint : undefined,
          vendor:
            typeof body.vendor === "string"
              ? (body.vendor as GlobalModelVendorId | "deterministic")
              : "deterministic",
          model: typeof body.model === "string" && body.model.trim() ? body.model.trim() : undefined,
          effort:
            body.effort === "low" || body.effort === "high" || body.effort === "max"
              ? (body.effort as ReasoningEffortLevel)
              : undefined,
          baseUrl:
            typeof body.baseUrl === "string" && body.baseUrl.trim() ? body.baseUrl.trim() : undefined,
          sessionApiKey: typeof body.sessionApiKey === "string" ? body.sessionApiKey : undefined,
          executionPolicy:
            typeof body.executionPolicy === "string"
              ? (body.executionPolicy as HarnessExecutionPolicy)
              : "plan_approval",
          datasheetImage,
          datasheetText: typeof body.datasheetText === "string" ? body.datasheetText : undefined,
        });
        sendJson(res, 201, out);
        return;
      }

      const runDetailMatch = pathname.match(/^\/api\/v1\/runs\/([^/]+)$/);
      if (method === "GET" && runDetailMatch) {
        const run = harness.getRun(decodeURIComponent(runDetailMatch[1]));
        if (!run) {
          sendJson(res, 404, { error: "Run not found" });
          return;
        }
        sendJson(res, 200, { run });
        return;
      }

      const runEventsMatch = pathname.match(/^\/api\/v1\/runs\/([^/]+)\/events$/);
      if (method === "GET" && runEventsMatch) {
        const runId = decodeURIComponent(runEventsMatch[1]);
        const run = harness.getRun(runId);
        if (!run) {
          sendJson(res, 404, { error: "Run not found" });
          return;
        }
        const afterSeq = Number(parsedUrl.searchParams.get("after") ?? 0);
        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          "Access-Control-Allow-Origin": "*",
          ...EMBED_SECURITY_HEADERS,
        });

        const sendSse = (evt: unknown, seq: number) => {
          res.write(`id: ${seq}\ndata: ${JSON.stringify(evt)}\n\n`);
        };

        for (const evt of harness.getRunEventsAfter(runId, afterSeq)) {
          sendSse(evt, evt.sequence);
        }

        const latest = harness.getRun(runId);
        if (
          latest &&
          ["completed", "blocked", "rolled_back", "failed", "cancelled"].includes(latest.status)
        ) {
          res.end();
          return;
        }

        const unsub = harness.subscribeRun(runId, (evt) => {
          sendSse(evt, evt.sequence);
          if (evt.type === "run.completed" || evt.type === "run.failed") {
            unsub();
            res.end();
          }
        });
        req.on("close", () => unsub());
        return;
      }

      const runResumeMatch = pathname.match(/^\/api\/v1\/runs\/([^/]+)\/resume$/);
      if (method === "POST" && runResumeMatch) {
        const body = await readJsonBody(req);
        const approvalId = String(body.approvalId ?? "");
        const decision = String(body.decision ?? "approve_verified_artifact") as ApprovalResolutionDecision;
        const updated = await harness.resumeRunApproval({
          runId: decodeURIComponent(runResumeMatch[1]),
          approvalId,
          decision,
        });
        sendJson(res, 200, { run: updated });
        return;
      }

      const runSteerMatch = pathname.match(/^\/api\/v1\/runs\/([^/]+)\/steer$/);
      if (method === "POST" && runSteerMatch) {
        const body = await readJsonBody(req);
        const instruction = String(body.instruction ?? "").trim();
        if (!instruction) {
          sendJson(res, 400, { error: "Missing instruction" });
          return;
        }
        const queued = harness.steerRun(decodeURIComponent(runSteerMatch[1]), instruction);
        sendJson(res, 200, queued);
        return;
      }

      const artifactMatch = pathname.match(/^\/api\/v1\/artifacts\/([^/]+)$/);
      if (method === "GET" && artifactMatch) {
        const artifact = harness.getArtifact(decodeURIComponent(artifactMatch[1]));
        if (!artifact) {
          sendJson(res, 404, { error: "Artifact not found" });
          return;
        }
        sendJson(res, 200, { artifact });
        return;
      }

      if (method === "GET" && pathname === "/api/v1/bench/artifacts") {
        sendJson(res, 200, { artifacts: harness.listArtifacts() });
        return;
      }

      // Dynamic Model Discovery for all 10 Global Vendors (P0-2)
      const vendorModelsMatch = pathname.match(/^\/api\/v1\/vendors\/([^/]+)\/models$/);
      if (method === "GET" && vendorModelsMatch) {
        const vendorId = decodeURIComponent(vendorModelsMatch[1]) as GlobalModelVendorId;
        if (!GLOBAL_MODEL_VENDORS[vendorId]) {
          sendJson(res, 404, { error: `Unknown vendor: ${vendorId}` });
          return;
        }
        const headerKey = typeof req.headers["x-api-key"] === "string" ? req.headers["x-api-key"] : undefined;
        const baseUrl = parsedUrl.searchParams.get("baseUrl") ?? undefined;
        const result = await listVendorModels({
          vendor: vendorId,
          apiKey: headerKey,
          baseUrl: baseUrl || undefined,
        });
        sendJson(res, 200, result);
        return;
      }

      // Live JLCEDA Pro GUI Sessions & Attach / Highlight / Visual Audit (P0-1 + P0-2)
      if ((method === "GET" || method === "HEAD") && pathname === "/api/v1/eda/extension.eext") {
        const extAsset = resolveEdaExtensionAsset();
        if (!extAsset.exists) {
          sendJson(
            res,
            404,
            {
              error:
                "Extension package not built yet; run pnpm --filter @pcb-eco/eda-extension build",
            },
            method === "HEAD",
          );
          return;
        }
        const buf = readFileSync(extAsset.path);
        res.writeHead(200, {
          "Content-Type": "application/octet-stream",
          "Content-Length": String(buf.length),
          "Content-Disposition": `attachment; filename="${extAsset.filename}"`,
          "Access-Control-Allow-Origin": "*",
          ...EMBED_SECURITY_HEADERS,
        });
        res.end(method === "HEAD" ? undefined : buf);
        return;
      }

      if (method === "GET" && pathname === "/api/v1/eda/sessions") {
        const status = await listLiveEdaSessions();
        sendJson(res, 200, status);
        return;
      }

      if (method === "POST" && pathname === "/api/v1/eda/attach") {
        const body = await readJsonBody(req);
        let resolvedSessionId = typeof body.sessionId === "string" && body.sessionId.trim() ? body.sessionId.trim() : undefined;
        if (!resolvedSessionId && typeof body.hostProjectName === "string" && body.hostProjectName.trim()) {
          const liveStatus = await listLiveEdaSessions();
          const matched = matchHostLiveSession(liveStatus.sessions, {
            hostProjectName: body.hostProjectName.trim(),
          });
          if (matched) resolvedSessionId = matched.sessionId;
        }
        const attached = await harness.attachLiveEdaConversation({
          sessionId: resolvedSessionId,
          target: (body.target as EcoVariantTarget | undefined) ?? "smt-costdown",
          capturePreview: body.capturePreview !== false,
          runVisualAudit: body.runVisualAudit !== false,
          vendor:
            typeof body.vendor === "string"
              ? (body.vendor as GlobalModelVendorId | "deterministic")
              : undefined,
          model: typeof body.model === "string" && body.model.trim() ? body.model.trim() : undefined,
          effort:
            body.effort === "low" || body.effort === "high" || body.effort === "max"
              ? (body.effort as ReasoningEffortLevel)
              : undefined,
          sessionApiKey: typeof body.sessionApiKey === "string" ? body.sessionApiKey : undefined,
          baseUrl: typeof body.baseUrl === "string" && body.baseUrl.trim() ? body.baseUrl.trim() : undefined,
        });
        sendJson(res, 201, attached);
        return;
      }

      if (method === "POST" && pathname === "/api/v1/eda/highlight") {
        const body = await readJsonBody(req);
        if (body.clearOnly) {
          const cleared = await clearLiveGuiHighlights({
            sessionId: typeof body.sessionId === "string" ? body.sessionId : undefined,
          });
          sendJson(res, 200, { cleared });
          return;
        }
        const rawItems = Array.isArray(body.items)
          ? (body.items as Array<{ designator: string; level?: "error" | "warn" | "info"; reason?: string }>)
          : Array.isArray(body.designators)
            ? (body.designators as string[]).map((d) => ({
                designator: String(d),
                level: (body.level === "error" || body.level === "info" ? body.level : "warn") as
                  | "error"
                  | "warn"
                  | "info",
              }))
            : [];
        const result = await highlightLiveGuiComponents({
          sessionId: typeof body.sessionId === "string" ? body.sessionId : undefined,
          items: rawItems,
          canvas: body.canvas === "pcb" ? "pcb" : "schematic",
          zoom: body.zoom !== false,
        });
        sendJson(res, 200, { result });
        return;
      }

      if (method === "POST" && pathname === "/api/v1/eda/visual-audit") {
        const body = await readJsonBody(req);
        const captured = await captureLiveCanvasPreview({
          sessionId: typeof body.sessionId === "string" ? body.sessionId : undefined,
          canvas:
            body.canvas === "pcb" || body.canvas === "schematic" ? body.canvas : "active",
          zoomToFit: body.zoomToFit !== false,
        });
        const vendor = (
          typeof body.vendor === "string" && body.vendor !== "deterministic"
            ? body.vendor
            : "deepseek"
        ) as GlobalModelVendorId;
        const report = await runVisualHardwareAudit({
          vendor,
          model: typeof body.model === "string" && body.model.trim() ? body.model.trim() : undefined,
          apiKey: typeof body.sessionApiKey === "string" ? body.sessionApiKey : undefined,
          baseUrl: typeof body.baseUrl === "string" && body.baseUrl.trim() ? body.baseUrl.trim() : undefined,
          effort:
            body.effort === "low" || body.effort === "high" || body.effort === "max"
              ? (body.effort as ReasoningEffortLevel)
              : "low",
          docType: captured.docType,
          pageName: captured.pageName,
          image: {
            mimeType: captured.mimeType,
            base64: captured.base64,
            label: captured.pageName,
          },
          contextSummary: typeof body.contextSummary === "string" ? body.contextSummary : `实时画布 (${captured.pageName})`,
        });
        sendJson(res, 200, {
          capture: {
            sessionId: captured.sessionId,
            docType: captured.docType,
            pageName: captured.pageName,
            mimeType: captured.mimeType,
            byteLength: captured.byteLength,
            capturedAt: captured.capturedAt,
            dataUrl: `data:${captured.mimeType};base64,${captured.base64}`,
          },
          visualAudit: report,
        });
        return;
      }

      if (method === "POST" && pathname === "/api/v1/eda/export-smt") {
        const body = await readJsonBody(req);
        const exported = await harness.exportProjectSmtPack({
          conversationId: typeof body.conversationId === "string" ? body.conversationId : undefined,
          runId: typeof body.runId === "string" ? body.runId : undefined,
          projectPath: typeof body.projectPath === "string" ? body.projectPath : undefined,
          sessionId: typeof body.sessionId === "string" ? body.sessionId : undefined,
          includeOrderUrls: body.includeOrderUrls !== false,
        });
        sendJson(res, 201, {
          pack: exported.artifact?.payload ?? exported.pack,
          artifact: exported.artifact,
          conversationId: exported.conversationId,
        });
        return;
      }

      const smtFileMatch = pathname.match(/^\/api\/v1\/smt-packs\/([^/]+)\/files\/([^/]+)$/);
      if (method === "GET" && smtFileMatch) {
        const packId = decodeURIComponent(smtFileMatch[1]);
        const filename = decodeURIComponent(smtFileMatch[2]);
        const fileMeta = harness.resolveSmtPackFile(packId, filename);
        if (!fileMeta) {
          sendJson(res, 404, { error: "SMT pack file not found" });
          return;
        }
        const buf = readFileSync(fileMeta.absolutePath);
        res.writeHead(200, {
          "Content-Type": fileMeta.mimeType,
          "Content-Length": String(buf.length),
          "Content-Disposition": `attachment; filename="${fileMeta.filename}"`,
          "Access-Control-Allow-Origin": "*",
          ...EMBED_SECURITY_HEADERS,
        });
        res.end(buf);
        return;
      }

      if (method === "POST" && pathname === "/api/v1/dfm/audit") {
        const body = await readJsonBody(req);
        const report = await auditProjectDfm({
          projectPath: typeof body.projectPath === "string" ? body.projectPath : undefined,
          liveSessionId: typeof body.liveSessionId === "string" ? body.liveSessionId : undefined,
          useLiveEda: Boolean(body.useLiveEda),
        });
        sendJson(res, 200, { report, markdown: formatDfmAuditMarkdown(report) });
        return;
      }

      if (method === "POST" && pathname === "/api/v1/catalog/search") {
        const body = await readJsonBody(req);
        const query = String(body.query ?? "").trim();
        if (!query) {
          sendJson(res, 400, { error: "Missing query" });
          return;
        }
        const result = await searchJlcCatalog({
          query,
          footprint: typeof body.footprint === "string" ? body.footprint : undefined,
          preferBasic: body.preferBasic !== false,
          live: body.live !== false,
        });
        sendJson(res, 200, result);
        return;
      }

      if (method === "POST" && pathname === "/api/v1/pricing/quote") {
        const body = await readJsonBody(req);
        const live = body.live !== false;
        let items = Array.isArray(body.items) ? (body.items as BomDiagnosticReport["items"]) : [];
        if (items.length === 0 && typeof body.projectPath === "string" && body.projectPath.trim()) {
          const diag = await diagnoseLocalProject(body.projectPath.trim(), "smt-costdown", 5, false);
          items = diag.items;
        }
        const quote = await quoteBomReplacementDelta(items, { live });
        sendJson(res, 200, quote);
        return;
      }

      if (method === "POST" && pathname === "/api/v1/eda/locate") {
        const body = await readJsonBody(req);
        const designator = String(body.designator ?? "").trim();
        if (!designator) {
          sendJson(res, 400, { error: "Missing designator" });
          return;
        }
        const result = await locateLiveGuiComponent({
          sessionId: typeof body.sessionId === "string" ? body.sessionId : undefined,
          designator,
          canvas: body.canvas === "pcb" ? "pcb" : "schematic",
        });
        sendJson(res, 200, { result });
        return;
      }

      if (method === "POST" && pathname === "/api/v1/eda/order-url") {
        const body = await readJsonBody(req);
        const mode =
          body.mode === "pcb" || body.mode === "components" ? body.mode : "smt";
        const result = await triggerLiveJlcOrder({
          sessionId: typeof body.sessionId === "string" ? body.sessionId : undefined,
          mode,
          openInEda: body.openInEda === true,
        });
        sendJson(res, 200, { result });
        return;
      }

      if (method === "POST" && pathname === "/api/v1/eda/split-screen") {
        const body = await readJsonBody(req);
        const mode = body.mode === "merge" ? "merge" : "split";
        const result = await toggleLiveSplitScreen({
          sessionId: typeof body.sessionId === "string" ? body.sessionId : undefined,
          mode,
        });
        sendJson(res, 200, { result });
        return;
      }

      if (method === "POST" && pathname === "/api/v1/eda/raytracer-preview") {
        const body = await readJsonBody(req);
        const result = await captureLiveRayTracerImage({
          sessionId: typeof body.sessionId === "string" ? body.sessionId : undefined,
        });
        sendJson(res, 200, { result });
        return;
      }

      if (method === "POST" && pathname === "/api/v1/eda/place-part") {
        const body = await readJsonBody(req);
        const lcscId = String(body.lcscId ?? "").trim();
        if (!lcscId) {
          sendJson(res, 400, { error: "Missing lcscId" });
          return;
        }
        const result = await placeLiveCatalogComponentOnCanvas({
          sessionId: typeof body.sessionId === "string" ? body.sessionId : undefined,
          hostProjectName: typeof body.hostProjectName === "string" ? body.hostProjectName : undefined,
          lcscId,
          designator: typeof body.designator === "string" ? body.designator : undefined,
          count: typeof body.count === "number" ? body.count : 1,
        });
        sendJson(res, 200, { result });
        return;
      }

      if (method === "POST" && pathname === "/api/v1/eda/apply-live-l1") {
        const body = await readJsonBody(req);
        const result = await applyLiveL1CostdownOnCanvas({
          sessionId: typeof body.sessionId === "string" ? body.sessionId : undefined,
          hostProjectName: typeof body.hostProjectName === "string" ? body.hostProjectName : undefined,
          target: (body.target as EcoVariantTarget | undefined) ?? "smt-costdown",
          designators: Array.isArray(body.designators) ? body.designators.map(String) : undefined,
          syncPcb: body.syncPcb !== false,
        });
        sendJson(res, 200, { result });
        return;
      }

      if (method === "POST" && pathname === "/api/v1/eda/apply-live-l2") {
        const body = await readJsonBody(req);
        const candidateLcscId = String(body.candidateLcscId ?? "").trim();
        if (!candidateLcscId) {
          sendJson(res, 400, { error: "Missing candidateLcscId" });
          return;
        }
        const result = await applyLiveL2ReplaceOnCanvas({
          sessionId: typeof body.sessionId === "string" ? body.sessionId : undefined,
          hostProjectName: typeof body.hostProjectName === "string" ? body.hostProjectName : undefined,
          candidateLcscId,
          targetDesignator:
            typeof body.targetDesignator === "string" && body.targetDesignator.trim()
              ? body.targetDesignator.trim()
              : undefined,
          overrideVinV: typeof body.overrideVinV === "number" ? body.overrideVinV : undefined,
          overrideVoutV: typeof body.overrideVoutV === "number" ? body.overrideVoutV : undefined,
          requiredTempMaxC: typeof body.requiredTempMaxC === "number" ? body.requiredTempMaxC : undefined,
          syncPcb: body.syncPcb !== false,
        });
        sendJson(res, 200, { result });
        return;
      }

      if (method === "POST" && pathname === "/api/v1/eda/undo-live") {
        const body = await readJsonBody(req);
        const backupId = String(body.backupId ?? "").trim();
        if (!backupId) {
          sendJson(res, 400, { error: "Missing backupId" });
          return;
        }
        const result = await undoLiveCanvasAction({
          backupId,
          sessionId: typeof body.sessionId === "string" ? body.sessionId : undefined,
          hostProjectName: typeof body.hostProjectName === "string" ? body.hostProjectName : undefined,
        });
        sendJson(res, 200, { result });
        return;
      }

      if (method === "POST" && pathname === "/api/v1/eda/open-demo") {
        const body = await readJsonBody(req);
        const boardId = body.boardId === "case02" ? "case02" : "case01";
        const result = await openDemoBoardInLiveEda({ boardId });
        sendJson(res, 200, { result });
        return;
      }

      if (method === "GET" && url.startsWith("/api/overview")) {
        const overview = await buildOverviewPayload();
        sendJson(res, 200, overview);
        return;
      }

      if (method === "POST" && url.startsWith("/api/diagnose")) {
        const body = await readJsonBody(req);
        const projectPath = String(body.projectPath ?? "").trim();
        if (!projectPath) {
          sendJson(res, 400, { error: "Missing projectPath" });
          return;
        }
        const target = (body.target as EcoVariantTarget | undefined) ?? "smt-costdown";
        const nominalRailVoltageV = Number(body.nominalRailVoltageV ?? 5);
        const live = Boolean(body.live);
        const report = await diagnoseLocalProject(projectPath, target, nominalRailVoltageV, live);
        const threeWay = verifyThreeWayConsistency(projectPath);
        sendJson(res, 200, { report, threeWay });
        return;
      }

      if (method === "POST" && url.startsWith("/api/divider-solve")) {
        const body = await readJsonBody(req);
        const targetVoutV = Number(body.targetVoutV ?? 3.3);
        const vrefV = Number(body.vrefV ?? 0.6);
        const footprint = (body.footprint === "0402" ? "0402" : "0603") as "0402" | "0603";
        const maxErrorPct = Number(body.maxErrorPct ?? 1.0);
        const solution = solveBasicPartFeedbackDivider({
          targetVoutV,
          vrefV,
          footprint,
          maxErrorPct,
        });
        sendJson(res, 200, { solution });
        return;
      }

      if (method === "POST" && url.startsWith("/api/l2-plan")) {
        const body = await readJsonBody(req);
        const specPath = body.specPath
          ? resolve(String(body.specPath))
          : join(REPO_ROOT, "benchmarks/cases/case-02-power-non-p2p-eco/eco-spec.json");
        const rawSpec = JSON.parse(readFileSync(specPath, "utf8")) as L2CrossModelInput & {
          lockedDesignators?: string[];
        };
        const { lockedDesignators: _ignored, ...input } = rawSpec;

        if (body.overrideVinV !== undefined) input.circuitMaxVinV = Number(body.overrideVinV);
        if (body.targetVoutV !== undefined) input.circuitTargetVoutV = Number(body.targetVoutV);
        if (body.requiredTempMaxC !== undefined) {
          input.requiredTempMaxC = Number(body.requiredTempMaxC);
        }

        const vendorRaw = String(body.vendor ?? "deterministic");
        const vendor =
          vendorRaw && vendorRaw !== "deterministic"
            ? (vendorRaw as GlobalModelVendorId)
            : undefined;
        const model = typeof body.model === "string" && body.model.trim() ? body.model : undefined;

        const plan = await planL2CrossModelEco(input, { vendor, model });
        sendJson(res, 200, { input, plan });
        return;
      }

      if (method === "POST" && url.startsWith("/api/run-live")) {
        const body = await readJsonBody(req);
        const action = String(body.action ?? "");
        const projectPath = String(body.projectPath ?? "").trim();
        if (!projectPath) {
          sendJson(res, 400, { error: "Missing projectPath" });
          return;
        }
        const runTmpRoot = join(REPO_ROOT, ".workbench-runs", `run-${Date.now()}`);
        mkdirSync(runTmpRoot, { recursive: true });

        if (action === "apply-l1") {
          const target = (body.target as EcoVariantTarget | undefined) ?? "smt-costdown";
          const report = await executeL1EcoApply({
            projectPath,
            outputProjectPath: join(runTmpRoot, "output-l1"),
            target,
            nominalRailVoltageV: Number(body.nominalRailVoltageV ?? 5),
            forceRollbackTest: Boolean(body.forceRollbackTest),
          });
          sendJson(res, 200, { action, report });
          return;
        }

        if (action === "eco-l2") {
          const specPath = String(body.specPath ?? "");
          if (!specPath) {
            sendJson(res, 400, { error: "Missing specPath for eco-l2" });
            return;
          }
          const rawSpec = JSON.parse(readFileSync(resolve(specPath), "utf8")) as L2CrossModelInput & {
            lockedDesignators?: string[];
          };
          const { lockedDesignators = [], ...input } = rawSpec;
          if (body.overrideVinV !== undefined) input.circuitMaxVinV = Number(body.overrideVinV);
          const vendorRaw = String(body.vendor ?? "deterministic");
          const vendor =
            vendorRaw && vendorRaw !== "deterministic"
              ? (vendorRaw as GlobalModelVendorId)
              : undefined;
          const report = await executeL2CrossModelEco({
            projectPath,
            outputProjectPath: join(runTmpRoot, "output-l2"),
            input,
            lockedDesignators,
            vendor,
            simulateCollisionObstacle: body.simulateCollision
              ? { designator: lockedDesignators[0] ?? "U2", targetX: 830, targetY: 770 }
              : undefined,
          });
          sendJson(res, 200, { action, report });
          return;
        }

        if (action === "derive") {
          const specPath = String(body.specPath ?? "");
          if (!specPath) {
            sendJson(res, 400, { error: "Missing specPath for derive" });
            return;
          }
          const rawSpec = JSON.parse(readFileSync(resolve(specPath), "utf8")) as L2CrossModelInput & {
            lockedDesignators?: string[];
          };
          const { lockedDesignators = [], ...l2Input } = rawSpec;
          const report = await executeMultiVariantDerive({
            projectPath,
            outDir: join(runTmpRoot, "variants"),
            l2Input,
            lockedDesignators,
          });
          sendJson(res, 200, { action, report });
          return;
        }

        sendJson(res, 400, { error: `Unsupported live action: ${action}` });
        return;
      }

      if ((method === "GET" || method === "HEAD") && serveStatic(url, res, webDistDir, method === "HEAD")) {
        return;
      }

      sendJson(res, 404, {
        error: "Not Found",
        hint: "Build apps/web (pnpm --filter @pcb-eco/web build) or access /api/overview",
      });
    } catch (err) {
      sendJson(res, 500, {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const server = createServer(requestHandler);
  await new Promise<void>((resolveReady) => {
    server.listen(port, host, () => resolveReady());
  });

  // Ensure http://localhost:<port> resolves cleanly even if a client prefers IPv6 ::1
  let ipv6Server: Server | null = null;
  if (host === "127.0.0.1" && port > 0) {
    ipv6Server = await new Promise<Server | null>((resolveV6) => {
      const candidate = createServer(requestHandler);
      const onErr = () => {
        resolveV6(null);
      };
      candidate.once("error", onErr);
      candidate.listen(port, "::1", () => {
        candidate.off("error", onErr);
        resolveV6(candidate);
      });
    });
  }

  console.log(
    `PCB ECO Agent Workbench API + UI listening at http://localhost:${port} (and http://${host}:${port})`,
  );
  return {
    port,
    host,
    harness,
    close: async () => {
      const servers: Server[] = [server];
      if (ipv6Server) servers.push(ipv6Server);
      await Promise.all(
        servers.map(
          (srv) =>
            new Promise<void>((resolveClose, rejectClose) => {
              srv.close((err) => (err ? rejectClose(err) : resolveClose()));
            }),
        ),
      );
    },
  };
}
