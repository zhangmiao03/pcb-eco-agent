import { createHash, randomUUID } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import type { BomDiagnosticSummary } from "@pcb-eco/core";
import { LcedaCliClient } from "./cli-client.js";
import { resolveEprj3Directory } from "./eprj3-reader.js";
import { listLiveEdaSessions } from "./live-gui-bridge.js";

export interface SmtExportedFileMeta {
  filename: string;
  role: "bom" | "cpl" | "gerber" | "guide";
  byteLength: number;
  sha256: string;
  mimeType: string;
  absolutePath: string;
}

export interface SmtOrderTransferUrls {
  pcbOrderUrl?: string | null;
  smtOrderUrl?: string | null;
  lcscBomUrl?: string | null;
}

export interface SmtBeginnerOrderGuide {
  recommendedPcbParams: Array<{ label: string; value: string; tip: string }>;
  recommendedSmtParams: Array<{ label: string; value: string; tip: string }>;
  costSummary: {
    totalBomParts: number;
    basicPartCount: number;
    extendedPartCount: number;
    basicRatePct: number;
    estimatedExtendedFeederFeeCny: number;
    estimatedSavedFeederFeeCny: number;
  };
  checklistSteps: string[];
}

export interface SmtProductionPackResult {
  packId: string;
  projectName: string;
  sourcePath: string;
  outputDir: string;
  files: SmtExportedFileMeta[];
  bomPreviewRows: string[][];
  cplPreviewRows: string[][];
  orderUrls: SmtOrderTransferUrls;
  guide: SmtBeginnerOrderGuide;
  notes?: string[];
  exportedAt: string;
}

function sha256Buffer(buf: Buffer | string): string {
  return createHash("sha256").update(buf).digest("hex");
}

/**
 * Parse JLCEDA UTF-16LE (FF FE BOM, tab-delimited) BOM/PickAndPlace exports into preview rows,
 * falling back cleanly to UTF-8 / comma-or-tab detection when needed.
 */
export function parseUtf16TabPreview(buf: Buffer, maxRows = 12): string[][] {
  if (!buf || buf.length === 0) return [];
  const hasUtf16LeBom = buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe;
  let looksUtf16Le = hasUtf16LeBom;
  if (!looksUtf16Le && buf.length >= 4) {
    // Heuristic: ASCII tabs/letters in UTF-16LE have 0x00 odd bytes
    let zeroOdd = 0;
    const sampleLen = Math.min(buf.length, 64);
    for (let i = 1; i < sampleLen; i += 2) {
      if (buf[i] === 0x00) zeroOdd++;
    }
    if (zeroOdd >= Math.floor(sampleLen / 4)) {
      looksUtf16Le = true;
    }
  }

  let text = looksUtf16Le
    ? new TextDecoder("utf-16le").decode(buf)
    : buf.toString("utf8");
  if (text.startsWith("\uFEFF")) {
    text = text.slice(1);
  }

  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0)
    .slice(0, maxRows);

  return lines.map((line) => {
    const sep = line.includes("\t") ? "\t" : ",";
    return line.split(sep).map((cell) => {
      const t = cell.trim();
      if (t.length >= 2 && t.startsWith('"') && t.endsWith('"')) {
        return t.slice(1, -1).replaceAll('""', '"');
      }
      return t;
    });
  });
}

export function buildBeginnerOrderGuide(
  diagSummary?: Partial<
    Pick<
      BomDiagnosticSummary,
      | "totalBomParts"
      | "basicPartCount"
      | "extendedPartCount"
      | "currentBasicRatePct"
      | "uniqueExtendedSkus"
      | "estimatedFeederFeeSavedCny"
    >
  >,
): SmtBeginnerOrderGuide {
  const totalBomParts = diagSummary?.totalBomParts ?? 0;
  const basicPartCount = diagSummary?.basicPartCount ?? 0;
  const extendedPartCount = diagSummary?.extendedPartCount ?? 0;
  const basicRatePct = diagSummary?.currentBasicRatePct ?? 0;
  const uniqueExtendedSkus = diagSummary?.uniqueExtendedSkus ?? 0;
  const estimatedExtendedFeederFeeCny = uniqueExtendedSkus * 20;
  const estimatedSavedFeederFeeCny = diagSummary?.estimatedFeederFeeSavedCny ?? 0;

  return {
    recommendedPcbParams: [
      {
        label: "板材类别",
        value: "FR-4（默认玻纤板，99% 电路板首选）",
        tip: "新手无需切换铝基板或高频板，默认 FR-4 即可满足绝大多数开源与控制板打样。",
      },
      {
        label: "板子厚度",
        value: "1.6mm（标准厚度，免费无需改）",
        tip: "嘉立创 5 元/免费打样默认厚度，插件与 Type-C 接口机械强度最均衡。",
      },
      {
        label: "板层与阻焊颜色",
        value: "双面板 · 绿色阻焊 · 白色丝印（打样最快最省）",
        tip: "绿油出货最快，如需彩色外观可使用赛事领的 ¥50 彩色 PCB 券。",
      },
      {
        label: "表面处理",
        value: "无铅喷锡 HASL（兼容手工补焊与回流焊）",
        tip: "常规 QFN/SOIC/0603 首选，焊接稳且无额外沉金加价。",
      },
    ],
    recommendedSmtParams: [
      {
        label: "贴片模式",
        value: "经济型单面贴片（嘉立创基础库免换料费）",
        tip: "单面集中布件可大幅降低定位夹具与换料费，适合创客与小批量打样。",
      },
      {
        label: "BOM 与坐标上传",
        value: "直接上传本包 JLCPCB_BOM.csv + JLCPCB_CPL.csv",
        tip: "两份文件保持嘉立创原生 UTF-16LE 制表符格式（FF FE BOM），切勿用 Excel 覆盖保存。",
      },
      {
        label: "基础库齐套检查",
        value: `当前基础库占比 ${basicRatePct}%（${basicPartCount}/${totalBomParts} 颗）`,
        tip:
          extendedPartCount > 0
            ? `仍有 ${uniqueExtendedSkus} 种扩展库（约 ¥${estimatedExtendedFeederFeeCny} 换料费）；若需更省，可先跑一次 L1 基础库收敛。`
            : "所有贴片无源件均在基础库或已配齐，无需额外支付扩展库换料费！",
      },
    ],
    costSummary: {
      totalBomParts,
      basicPartCount,
      extendedPartCount,
      basicRatePct,
      estimatedExtendedFeederFeeCny,
      estimatedSavedFeederFeeCny,
    },
    checklistSteps: [
      "1. 点击上方「直达嘉立创 PCB 下单页」或上传 JLCPCB_Gerber.zip，板材保持默认 FR-4 + 1.6mm。",
      "2. 勾选「需要 SMT 贴片」或点击「直达嘉立创 SMT 贴片页」，确认识别的 JLCPCB_BOM.csv 与 JLCPCB_CPL.csv 位号数量一致。",
      "3. 在配单列表核对基础库状态与贴片方向预览图（确认 IC 1 脚圆点丝印朝向正确）后再提交订单。",
    ],
  };
}

export function formatBeginnerOrderGuideMarkdown(
  pack: Pick<SmtProductionPackResult, "projectName" | "guide" | "orderUrls">,
): string {
  const { projectName, guide, orderUrls } = pack;
  const lines: string[] = [
    `# 嘉立创一键投产下单参数卡 · ${projectName}`,
    ``,
    `> 由 **pcb-eco-agent** 基于 ` + "`LCEDA-Pro`" + ` 制造接口一键导出。所有文件按嘉立创原生编码规范保存，可直接用于 PCB 制板、SMT 贴片与立创商城 BOM 配单。`,
    ``,
    `## 1. 一键直达下单链接（静默预传）`,
    `- **PCB 制板下单**：${orderUrls.pcbOrderUrl ?? "未生成（当前为离线模式或空板，请手动上传 JLCPCB_Gerber.zip）"}`,
    `- **SMT 贴片下单**：${orderUrls.smtOrderUrl ?? "未生成（请手动上传 JLCPCB_BOM.csv 与 JLCPCB_CPL.csv）"}`,
    `- **立创商城元器件配单**：${orderUrls.lcscBomUrl ?? "未生成（请在立创商城 BOM 配单页上传 JLCPCB_BOM.csv）"}`,
    ``,
    `## 2. 新手零门槛 PCB 下单参数推荐`,
    `| 参数项 | 推荐选项 | 工程说明 |`,
    `|---|---|---|`,
    ...guide.recommendedPcbParams.map((p) => `| ${p.label} | **${p.value}** | ${p.tip} |`),
    ``,
    `## 3. SMT 贴片与基础库成本摘要`,
    `- BOM 总器件数：**${guide.costSummary.totalBomParts}**（基础库 **${guide.costSummary.basicPartCount}** 颗 / 占比 **${guide.costSummary.basicRatePct}%**，扩展库 **${guide.costSummary.extendedPartCount}** 颗）`,
    `- 预估扩展库换料费：**¥${guide.costSummary.estimatedExtendedFeederFeeCny}**（本次 ECO 已帮助节省约 **¥${guide.costSummary.estimatedSavedFeederFeeCny}**）`,
    ...guide.recommendedSmtParams.map((p) => `- **${p.label}**：${p.value} — ${p.tip}`),
    ``,
    `## 4. 下单前 3 步核对清单`,
    ...guide.checklistSteps.map((s) => `- ${s}`),
    ``,
  ];
  return lines.join("\n");
}

interface EncodedManufactureFile {
  name: string;
  type: string;
  base64?: string;
  skipped?: boolean;
  byteLength?: number;
  reason?: string;
}

interface RawManufactureInvokeResult {
  projectName: string;
  bom: EncodedManufactureFile | null;
  cpl: EncodedManufactureFile | null;
  gerber: EncodedManufactureFile | null;
  interactiveBom: EncodedManufactureFile | null;
  orderUrls: SmtOrderTransferUrls;
}

/**
 * Export JLCPCB-ready BOM CSV (UTF-16LE), PickAndPlace CPL CSV (UTF-16LE, mm),
 * Gerber ZIP, beginner order guide Markdown, and live JLC silent order URLs.
 */
export async function exportSmtProductionPack(options: {
  projectPath?: string;
  sessionId?: string;
  outputDir: string;
  includeOrderUrls?: boolean;
  diagnosticSummary?: Partial<
    Pick<
      BomDiagnosticSummary,
      | "totalBomParts"
      | "basicPartCount"
      | "extendedPartCount"
      | "currentBasicRatePct"
      | "uniqueExtendedSkus"
      | "estimatedFeederFeeSavedCny"
    >
  >;
  client?: LcedaCliClient;
}): Promise<SmtProductionPackResult> {
  const client = options.client ?? new LcedaCliClient();
  const packId = `smt-${Date.now()}-${randomUUID().slice(0, 6)}`;
  const outDir = resolve(options.outputDir);
  mkdirSync(outDir, { recursive: true });

  const doc = await client.doctor();
  if (!doc.ok || !doc.value?.connected) {
    throw new Error("LCEDA-Pro 桌面端桥接未连接，无法导出 Gerber/BOM/CPL 制造包。请先开启嘉立创EDA专业版。");
  }

  let explicitSessionId = options.sessionId;
  const rawProjectPath = options.projectPath?.trim() ?? "";
  let sourcePath = rawProjectPath;

  if (!explicitSessionId && rawProjectPath.startsWith("live-eda://")) {
    const stripped = rawProjectPath.slice("live-eda://".length);
    const slashIdx = stripped.indexOf("/");
    explicitSessionId = slashIdx >= 0 ? stripped.slice(0, slashIdx) : stripped;
  }

  let createdHeadlessSession = false;
  let targetSessionId = explicitSessionId;
  let stagingDir: string | undefined;

  try {
    if (!targetSessionId) {
      if (!rawProjectPath) {
        const status = await listLiveEdaSessions(client);
        if (!status.preferredUserSessionId) {
          throw new Error("未提供 .eprj3 工程路径，且未检测到运行中的嘉立创EDA实时窗口。");
        }
        targetSessionId = status.preferredUserSessionId;
        sourcePath = `live-eda://${targetSessionId}`;
      } else {
        const resolved = resolveEprj3Directory(rawProjectPath);
        sourcePath = resolved.projectDir;

        // Discover allowed LCEDA project write root via any alive session or a temp probe
        const sessions = await client.sessionList();
        const alive = sessions.value?.find((s) => (s as { status?: string }).status === "alive");
        let rootQuerySid = alive?.sessionId;
        let closeRootSid = false;
        if (!rootQuerySid) {
          const probe = await client.open({ headless: true });
          if (!probe.ok || !probe.value?.sessionId) {
            throw new Error(`无法启动 LCEDA 探针会话：${JSON.stringify(probe.error)}`);
          }
          rootQuerySid = probe.value.sessionId;
          closeRootSid = true;
        }

        let projectsRoot: string;
        try {
          const rootRes = await client.invoke<{ projects: string[] }>({
            sessionId: rootQuerySid,
            code: `return { projects: await eda.sys_FileSystem.getProjectsPaths() };`,
          });
          if (!rootRes.ok || !rootRes.value?.projects?.[0]) {
            throw new Error(`无法获取 SYS_FileSystem.getProjectsPaths(): ${JSON.stringify(rootRes.error)}`);
          }
          projectsRoot = rootRes.value.projects[0];
        } finally {
          if (closeRootSid && rootQuerySid) {
            await client.sessionClose(rootQuerySid, true).catch(() => {});
          }
        }

        stagingDir = join(projectsRoot, `pcb-eco-mfg-${packId}`);
        cpSync(resolved.projectDir, stagingDir, { recursive: true });
        const manifestName = readdirSync(stagingDir).find((f) => f.endsWith(".eprj3"));
        if (!manifestName) {
          throw new Error(`在目录 ${resolved.projectDir} 中未找到 .eprj3 清单文件`);
        }

        const opened = await client.open({
          path: join(stagingDir, manifestName),
          headless: true,
        });
        if (!opened.ok || !opened.value?.sessionId) {
          throw new Error(`无法打开临时工程进行制造文件导出：${JSON.stringify(opened.error)}`);
        }
        targetSessionId = opened.value.sessionId;
        createdHeadlessSession = true;
      }
    }

    const includeOrderUrls = options.includeOrderUrls !== false;
    const invokeRes = await client.invoke<RawManufactureInvokeResult>({
      sessionId: targetSessionId,
      timeoutMs: 120_000,
      args: { includeOrderUrls },
      code: `
        const { includeOrderUrls } = __CLI__.args;
        const prevDoc = await eda.dmt_SelectControl.getCurrentDocumentInfo().catch(() => null);
        let proj = null;
        for (let i = 0; i < 20; i++) {
          await eda.dmt_Project.waitForReady(undefined, 5000).catch(() => false);
          proj = await eda.dmt_Project.getCurrentProjectInfo().catch(() => null);
          if (proj?.uuid) break;
          await new Promise((r) => eda.sys_Timer.setTimeoutTimer("mfg-w-" + i + "-" + Math.random(), 400, r));
        }
        if (!proj?.uuid) {
          throw new Error("当前嘉立创EDA会话尚未打开有效工程，无法导出制造文件。");
        }

        const boards = (await eda.dmt_Board.getAllBoardsInfo().catch(() => [])) || [];
        const pcbUuid = boards.find((b) => b.pcb?.uuid)?.pcb?.uuid;
        if (!pcbUuid) {
          throw new Error("当前工程未包含 PCB 文档，无法生成贴片坐标与 Gerber 文件。");
        }

        const MAX_IPC_FILE_BYTES = 4500000;
        async function fileToEncoded(file, fallbackName) {
          if (!file) return null;
          const size = typeof file.size === "number" ? file.size : 0;
          if (size > MAX_IPC_FILE_BYTES) {
            return {
              name: file.name || fallbackName,
              type: file.type || "application/octet-stream",
              skipped: true,
              byteLength: size,
              reason:
                fallbackName +
                " 体积为 " +
                (size / 1048576).toFixed(1) +
                " MB，超过嘉立创 CLI 8MB IPC 通道限制，已自动跳过回传（可在嘉立创EDA「工具 → 交互式 BOM」直接导出）",
            };
          }
          const bytes = new Uint8Array(await file.arrayBuffer());
          if (bytes.length > MAX_IPC_FILE_BYTES) {
            return {
              name: file.name || fallbackName,
              type: file.type || "application/octet-stream",
              skipped: true,
              byteLength: bytes.length,
              reason:
                fallbackName +
                " 体积为 " +
                (bytes.length / 1048576).toFixed(1) +
                " MB，超过嘉立创 CLI 8MB IPC 通道限制，已自动跳过回传",
            };
          }
          let bin = "";
          const chunk = 0x8000;
          for (let i = 0; i < bytes.length; i += chunk) {
            bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
          }
          return {
            name: file.name || fallbackName,
            type: file.type || "application/octet-stream",
            byteLength: bytes.length,
            base64: btoa(bin),
          };
        }

        try {
          const tabId = await eda.dmt_EditorControl.openDocument(pcbUuid);
          if (!tabId) throw new Error("无法打开目标 PCB 文档");
          await eda.dmt_EditorControl.waitForDocumentReady(tabId, 20000).catch(() => false);

          const bomFile = await eda.pcb_ManufactureData.getBomFile("JLCPCB_BOM", "csv").catch(() => null);
          const cplFile = await eda.pcb_ManufactureData.getPickAndPlaceFile("JLCPCB_CPL.csv", "csv", "mm").catch(() => null);
          const gerberFile = await eda.pcb_ManufactureData.getGerberFile("JLCPCB_Gerber").catch(() => null);
          const ibomFile = await eda.pcb_ManufactureData.getInteractiveBomFile("Interactive_BOM").catch(() => null);

          let orderUrls = { pcbOrderUrl: null, smtOrderUrl: null, lcscBomUrl: null };
          if (includeOrderUrls) {
            const pcbOrderUrl = await eda.pcb_ManufactureData.getPcbOrderUrl().catch(() => null);
            const smtOrderUrl = await eda.pcb_ManufactureData.getSmtComponentsOrderUrl().catch(() => null);
            const lcscBomUrl = await eda.pcb_ManufactureData.getComponentsOrderUrl().catch(() => null);
            orderUrls = {
              pcbOrderUrl: typeof pcbOrderUrl === "string" ? pcbOrderUrl : null,
              smtOrderUrl: typeof smtOrderUrl === "string" ? smtOrderUrl : null,
              lcscBomUrl: typeof lcscBomUrl === "string" ? lcscBomUrl : null,
            };
          }

          return {
            projectName: proj.friendlyName || proj.name || "JLCEDA-Project",
            bom: await fileToEncoded(bomFile, "JLCPCB_BOM.csv"),
            cpl: await fileToEncoded(cplFile, "JLCPCB_CPL.csv"),
            gerber: await fileToEncoded(gerberFile, "JLCPCB_Gerber.zip"),
            interactiveBom: await fileToEncoded(ibomFile, "Interactive_BOM.html"),
            orderUrls,
          };
        } finally {
          if (prevDoc?.tabId) {
            await eda.dmt_EditorControl.activateDocument(prevDoc.tabId).catch(() => false);
          }
        }
      `,
    });

    if (!invokeRes.ok || !invokeRes.value) {
      throw new Error(
        `制造文件导出失败：${invokeRes.error?.message ?? JSON.stringify(invokeRes.error ?? "unknown error")}`,
      );
    }

    const raw = invokeRes.value;
    const files: SmtExportedFileMeta[] = [];
    let bomPreviewRows: string[][] = [];
    let cplPreviewRows: string[][] = [];

    if (raw.bom?.base64) {
      const buf = Buffer.from(raw.bom.base64, "base64");
      const abs = join(outDir, "JLCPCB_BOM.csv");
      writeFileSync(abs, buf);
      bomPreviewRows = parseUtf16TabPreview(buf, 12);
      files.push({
        filename: "JLCPCB_BOM.csv",
        role: "bom",
        byteLength: buf.length,
        sha256: sha256Buffer(buf),
        mimeType: "text/csv; charset=utf-16le",
        absolutePath: abs,
      });
    }

    if (raw.cpl?.base64) {
      const buf = Buffer.from(raw.cpl.base64, "base64");
      const abs = join(outDir, "JLCPCB_CPL.csv");
      writeFileSync(abs, buf);
      cplPreviewRows = parseUtf16TabPreview(buf, 12);
      files.push({
        filename: "JLCPCB_CPL.csv",
        role: "cpl",
        byteLength: buf.length,
        sha256: sha256Buffer(buf),
        mimeType: "text/csv; charset=utf-16le",
        absolutePath: abs,
      });
    }

    if (raw.gerber?.base64) {
      const buf = Buffer.from(raw.gerber.base64, "base64");
      const abs = join(outDir, "JLCPCB_Gerber.zip");
      writeFileSync(abs, buf);
      files.push({
        filename: "JLCPCB_Gerber.zip",
        role: "gerber",
        byteLength: buf.length,
        sha256: sha256Buffer(buf),
        mimeType: "application/zip",
        absolutePath: abs,
      });
    }

    if (raw.interactiveBom?.base64) {
      const buf = Buffer.from(raw.interactiveBom.base64, "base64");
      const abs = join(outDir, "Interactive_BOM.html");
      writeFileSync(abs, buf);
      files.push({
        filename: "Interactive_BOM.html",
        role: "guide",
        byteLength: buf.length,
        sha256: sha256Buffer(buf),
        mimeType: "text/html; charset=utf-8",
        absolutePath: abs,
      });
    }

    const notes: string[] = [];
    for (const entry of [raw.bom, raw.cpl, raw.gerber, raw.interactiveBom]) {
      if (entry?.skipped && entry.reason) {
        notes.push(entry.reason);
      }
    }

    const guide = buildBeginnerOrderGuide(options.diagnosticSummary);
    const projectName = raw.projectName || basename(sourcePath) || "JLCEDA-Project";
    const guideMd =
      formatBeginnerOrderGuideMarkdown({
        projectName,
        guide,
        orderUrls: raw.orderUrls,
      }) +
      (notes.length > 0 ? `\n## 5. 导出说明\n${notes.map((n) => `- ${n}`).join("\n")}\n` : "");
    const guideAbs = join(outDir, "JLCPCB_ORDER_GUIDE.md");
    const guideBuf = Buffer.from(guideMd, "utf8");
    writeFileSync(guideAbs, guideBuf);
    files.push({
      filename: "JLCPCB_ORDER_GUIDE.md",
      role: "guide",
      byteLength: guideBuf.length,
      sha256: sha256Buffer(guideBuf),
      mimeType: "text/markdown; charset=utf-8",
      absolutePath: guideAbs,
    });

    return {
      packId,
      projectName,
      sourcePath,
      outputDir: outDir,
      files,
      bomPreviewRows,
      cplPreviewRows,
      orderUrls: raw.orderUrls,
      guide,
      notes: notes.length > 0 ? notes : undefined,
      exportedAt: new Date().toISOString(),
    };
  } finally {
    if (createdHeadlessSession && targetSessionId) {
      await client.sessionClose(targetSessionId, true).catch(() => {});
    }
    if (stagingDir && existsSync(stagingDir)) {
      rmSync(stagingDir, { recursive: true, force: true });
    }
  }
}
