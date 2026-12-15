import { cpSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  buildRegulatorContextFromJlcDevice,
  extractRegulatorContextFromDatasheet,
  inferPinRole,
  normalizeFootprintCode,
  parseResistanceOhm,
  type GlobalModelVendorId,
  type L2CrossModelInput,
  type ReasoningEffortLevel,
  type RegulatorDatasheetContext,
  type UnifiedImageAttachment,
} from "@pcb-eco/core";
import { LcedaCliClient } from "./cli-client.js";
import { readEprj3Project } from "./eprj3-reader.js";
import { listLiveEdaSessions, parseLiveEdaSessionId } from "./live-gui-bridge.js";

const GND_NET_REGEX = /^(GND|PGND|AGND|DGND|VSS|GNDD|GNDA|0)$/i;
const STANDARD_RAILS_V = [1.2, 1.5, 1.8, 2.5, 3.3, 5.0, 9.0, 12.0, 15.0, 24.0];

export interface NetlistPinInfo {
  name: string;
  number: string;
  net: string;
}

export interface ParsedNetlistComponent {
  designator: string;
  lcscId: string;
  partName: string;
  footprint: string;
  props: Record<string, unknown>;
  pins: NetlistPinInfo[];
}

export interface TracedBuckTopology {
  targetDesignator: string;
  oldChip: RegulatorDatasheetContext;
  existingPinNets: Record<string, string>;
  fbTopDesignator: string;
  fbBottomDesignator: string;
  fbFootprint: "0402" | "0603";
  rTopOhm?: number;
  rBotOhm?: number;
  vinNet: string;
  voutNet: string;
  fbNet: string;
  circuitMaxVinV: number;
  circuitTargetVoutV: number;
  circuitMaxIoutA: number;
  lockedDesignators: string[];
}

function parseNetlistComponents(
  netlistRaw: string | Record<string, unknown>,
): ParsedNetlistComponent[] {
  const nl =
    typeof netlistRaw === "string"
      ? (JSON.parse(netlistRaw) as Record<string, unknown>)
      : netlistRaw;
  const rawComps = nl?.components;
  const entries = Array.isArray(rawComps)
    ? rawComps
    : rawComps && typeof rawComps === "object"
      ? Object.values(rawComps as Record<string, unknown>)
      : [];

  const result: ParsedNetlistComponent[] = [];
  for (const item of entries) {
    if (!item || typeof item !== "object") continue;
    const comp = item as Record<string, unknown>;
    const props = (comp.props as Record<string, unknown> | undefined) ?? {};
    const designator = String(props["Designator"] || comp.designator || "").trim();
    if (!designator) continue;

    const lcscId = String(props["Supplier Part"] || "").trim().toUpperCase();
    const partName = String(
      props["Manufacturer Part"] || props["Name"] || props["Value"] || designator,
    ).trim();
    const footprint = String(
      props["Supplier Footprint"] || props["Footprint"] || props["Package"] || "",
    ).trim();

    const pinSource =
      (comp.pinInfoMap as Record<string, unknown> | undefined) ??
      (comp.pins as Record<string, unknown> | undefined) ??
      {};
    const pins: NetlistPinInfo[] = [];
    for (const [key, rawPin] of Object.entries(pinSource)) {
      if (!rawPin) continue;
      if (typeof rawPin === "string") {
        pins.push({ number: key, name: key, net: rawPin });
      } else if (typeof rawPin === "object") {
        const p = rawPin as Record<string, unknown>;
        const number = String(p.number ?? key).trim();
        const name = String(p.name ?? number).trim();
        const net = String(p.net ?? "").trim();
        pins.push({ number, name, net });
      }
    }

    result.push({
      designator,
      lcscId,
      partName,
      footprint,
      props,
      pins,
    });
  }
  return result;
}

function extractResistorValueText(comp: ParsedNetlistComponent): string {
  const candidates = [
    comp.props["Resistance"],
    comp.props["Value"],
    comp.props["LCSC Part Name"],
    comp.partName,
  ];
  for (const c of candidates) {
    if (!c) continue;
    const s = String(c);
    // e.g. "0603WAF3902T5E" doesn't parse as 39k directly, try explicit resistance tokens first
    const tok = s.match(/(\d+(?:\.\d+)?\s*[kKmM]?Ω|\d+(?:\.\d+)?\s*[kKmMrR]\b|\d+[Rr]\d+)/);
    if (tok) return tok[1];
  }
  return String(comp.props["Resistance"] ?? comp.props["Value"] ?? "");
}

function inferVoltageFromNetName(netName: string): number | undefined {
  if (!netName) return undefined;
  const up = netName.toUpperCase();
  // Match 3V3 / 1V8 shorthand
  const vInline = up.match(/(\d+)V(\d+)/);
  if (vInline) {
    const val = Number(`${vInline[1]}.${vInline[2]}`);
    if (val > 0 && val <= 60) return val;
  }
  // Match 24V / 12V / 5V / 3.3V
  const vStd = up.match(/(?:^|[^0-9])(\d+(?:\.\d+)?)\s*V(?:[^A-Z0-9]|$|_|-)/);
  if (vStd) {
    const val = Number(vStd[1]);
    if (val > 0 && val <= 100) return val;
  }
  return undefined;
}

function snapStandardRailV(voutRaw: number): number {
  for (const rail of STANDARD_RAILS_V) {
    if (Math.abs(voutRaw - rail) / rail <= 0.025) {
      return rail;
    }
  }
  return Math.round(voutRaw * 100) / 100;
}

/**
 * Pure JLCEDA SCH_Netlist (2.0.0) Buck topology & divider auto-tracer.
 * Zero `eco-spec.json` needed: automatically locates target Buck IC, existing pin->net map,
 * R_top / R_bot feedback divider designators, inferred Vin / Vout, and locked peripherals.
 */
export function traceBuckTopologyFromNetlist(
  netlistRaw: string | Record<string, unknown>,
  options: {
    targetDesignator?: string;
    overrideVinV?: number;
    overrideVoutV?: number;
    overrideIoutA?: number;
    oldDeviceProps?: Record<string, unknown>;
    oldDevicePins?: Array<{ pinNumber: string; pinName: string }>;
  } = {},
): TracedBuckTopology {
  const comps = parseNetlistComponents(netlistRaw);
  if (comps.length === 0) {
    throw new Error("原理图网表中未解析到任何器件，请确认工程已包含完整原理图与网络标签");
  }

  // Locate target Buck IC
  let targetComp: ParsedNetlistComponent | undefined;
  if (options.targetDesignator) {
    const want = options.targetDesignator.trim().toUpperCase();
    targetComp = comps.find((c) => c.designator.toUpperCase() === want);
    if (!targetComp) {
      throw new Error(`未在原理图网表中找到指定位号器件: ${want}`);
    }
  } else {
    targetComp = comps.find((c) => {
      if (!c.designator.toUpperCase().startsWith("U")) return false;
      const roles = new Set(c.pins.map((p) => inferPinRole(p.name)));
      return roles.has("FB") && roles.has("SW");
    });
    if (!targetComp) {
      targetComp = comps.find((c) => {
        if (!c.designator.toUpperCase().startsWith("U")) return false;
        const roles = new Set(c.pins.map((p) => inferPinRole(p.name)));
        return roles.has("FB") && roles.has("VIN") && roles.has("GND");
      });
    }
  }

  if (!targetComp) {
    throw new Error(
      "未能在原理图网表中自动识别含 FB + SW/LX/PH 引脚的可调 Buck 电源主控芯片；请通过 --designator 指定主控位号",
    );
  }

  const mergedProps = { ...targetComp.props, ...(options.oldDeviceProps ?? {}) };
  const symPins =
    options.oldDevicePins && options.oldDevicePins.length > 0
      ? options.oldDevicePins
      : targetComp.pins.map((p) => ({ pinNumber: p.number, pinName: p.name }));

  const oldChip = buildRegulatorContextFromJlcDevice({
    lcscId: targetComp.lcscId || "UNKNOWN",
    name: targetComp.partName,
    footprint: targetComp.footprint || undefined,
    otherProperty: mergedProps,
    symbolPins: symPins,
  });

  const existingPinNets: Record<string, string> = {};
  let fbNet = "";
  let vinNet = "";
  let swNet = "";
  let bstNet = "";
  let enNet = "";

  for (const p of targetComp.pins) {
    if (!p.net) continue;
    existingPinNets[p.number] = p.net;
    const role = inferPinRole(p.name);
    if (role === "FB" && !fbNet) fbNet = p.net;
    else if (role === "VIN" && !vinNet) vinNet = p.net;
    else if (role === "SW" && !swNet) swNet = p.net;
    else if (role === "BST" && !bstNet) bstNet = p.net;
    else if (role === "EN" && !enNet) enNet = p.net;
  }

  if (!fbNet) {
    throw new Error(`${targetComp.designator} 的 FB/VSENSE 引脚未连接任何网络，无法自动追踪分压电阻`);
  }

  // Trace two feedback divider resistors attached to fbNet
  const fbResistors = comps.filter(
    (c) =>
      c.designator.toUpperCase().startsWith("R") &&
      c.pins.some((p) => p.net === fbNet),
  );

  let fbBottom: ParsedNetlistComponent | undefined;
  let fbTop: ParsedNetlistComponent | undefined;
  let voutNet = "";

  for (const r of fbResistors) {
    const otherNets = r.pins.map((p) => p.net).filter((n) => n && n !== fbNet);
    if (otherNets.some((n) => GND_NET_REGEX.test(n))) {
      fbBottom = r;
    } else if (otherNets.length > 0) {
      fbTop = r;
      voutNet = otherNets[0];
    }
  }

  if (!fbTop || !fbBottom) {
    throw new Error(
      `未能从反馈网络 ${fbNet} 自动识别上下分压电阻 (找到 ${fbResistors.map((r) => r.designator).join(", ") || "0"} 颗电阻)`,
    );
  }

  const rTopOhm = parseResistanceOhm(extractResistorValueText(fbTop));
  const rBotOhm = parseResistanceOhm(extractResistorValueText(fbBottom));
  const normFp = normalizeFootprintCode(fbTop.footprint || fbBottom.footprint);
  const fbFootprint: "0402" | "0603" = normFp === "0402" ? "0402" : "0603";

  let inferredVoutV = 3.3;
  if (rTopOhm && rBotOhm && rBotOhm > 0 && oldChip.vrefV > 0) {
    inferredVoutV = snapStandardRailV(oldChip.vrefV * (1 + rTopOhm / rBotOhm));
  } else {
    inferredVoutV = inferVoltageFromNetName(voutNet) ?? 3.3;
  }

  const inferredVinV = inferVoltageFromNetName(vinNet) ?? 12;
  const circuitMaxVinV = options.overrideVinV ?? inferredVinV;
  const circuitTargetVoutV = options.overrideVoutV ?? inferredVoutV;
  const circuitMaxIoutA =
    options.overrideIoutA ??
    Math.min(2.5, Math.max(0.5, Math.round(oldChip.ioutMaxA * 0.65 * 10) / 10));

  // Components not tied to internal Buck switching/control nodes (FB/BST/SW/EN/COMP) are locked peripherals
  const localPowerNets = new Set([fbNet, bstNet, swNet, enNet].filter(Boolean));
  const ecoMutableSet = new Set([targetComp.designator, fbTop.designator, fbBottom.designator]);
  const lockedDesignators = comps
    .filter((c) => {
      if (ecoMutableSet.has(c.designator)) return false;
      const touchesInternalPowerNode = c.pins.some((p) => localPowerNets.has(p.net));
      return !touchesInternalPowerNode;
    })
    .map((c) => c.designator);

  return {
    targetDesignator: targetComp.designator,
    oldChip,
    existingPinNets,
    fbTopDesignator: fbTop.designator,
    fbBottomDesignator: fbBottom.designator,
    fbFootprint,
    rTopOhm,
    rBotOhm,
    vinNet,
    voutNet,
    fbNet,
    circuitMaxVinV,
    circuitTargetVoutV,
    circuitMaxIoutA,
    lockedDesignators,
  };
}

export interface UniversalL2Resolution {
  input: L2CrossModelInput;
  lockedDesignators: string[];
  traced: TracedBuckTopology;
  discoveryMeta: {
    zeroSpec: true;
    vinNet: string;
    voutNet: string;
    fbNet: string;
    candidateVrefSource: string;
    datasheetExtractorModel?: string;
    datasheetExtractedFields?: string[];
  };
}

/**
 * Live Zero-Spec Universal L2 Resolver:
 * Reads schematic netlist from isolated LCEDA-Pro session, queries LIB_Device + LIB_Symbol
 * for both old and candidate LCSC C-IDs (plus optional multimodal Datasheet image/text),
 * and produces a verified L2CrossModelInput ready for planL2CrossModelEco / executeL2CrossModelEco.
 */
export async function resolveUniversalL2Input(options: {
  projectPath?: string;
  liveSessionId?: string;
  useLiveEda?: boolean;
  candidateLcscId: string;
  targetDesignator?: string;
  overrideVinV?: number;
  overrideVoutV?: number;
  overrideIoutA?: number;
  requiredTempMinC?: number;
  requiredTempMaxC?: number;
  vendor?: GlobalModelVendorId;
  model?: string;
  apiKey?: string;
  baseUrl?: string;
  effort?: ReasoningEffortLevel;
  datasheetText?: string;
  datasheetImage?: UnifiedImageAttachment;
  client?: LcedaCliClient;
}): Promise<UniversalL2Resolution> {
  const client = options.client ?? new LcedaCliClient();
  const candidateId = options.candidateLcscId.trim().toUpperCase();
  const effectiveLiveSessionId =
    options.liveSessionId?.trim() || parseLiveEdaSessionId(options.projectPath);

  const doc = await client.doctor();
  if (!doc.ok || !doc.value?.connected) {
    throw new Error("LCEDA-Pro bridge is not connected; cannot perform live zero-spec resolution.");
  }

  interface ProbePayload {
    netlistRaw: string;
    candDev: {
      name: string;
      footprint?: string;
      otherProperty?: Record<string, unknown>;
      symbolPins: Array<{ pinNumber: string; pinName: string }>;
    };
    oldDevMap: Record<
      string,
      {
        name: string;
        footprint?: string;
        otherProperty?: Record<string, unknown>;
        symbolPins: Array<{ pinNumber: string; pinName: string }>;
      }
    >;
  }

  const probeScript = `
    const { candidateLcscId, isLiveSession } = __CLI__.args;
    let prevDoc = null;
    let switchedTab = false;
    try {
      if (isLiveSession) {
        prevDoc = await eda.dmt_SelectControl.getCurrentDocumentInfo().catch(() => null);
      } else {
        for (let i = 0; i < 30; i++) {
          await eda.dmt_Project.waitForReady(undefined, 10000).catch(() => false);
          const info = await eda.dmt_Project.getCurrentProjectInfo().catch(() => null);
          if (info?.uuid) break;
          await new Promise(r => eda.sys_Timer.setTimeoutTimer("up-p-" + i + "-" + Math.random(), 400, r));
        }
      }

      if (!isLiveSession || prevDoc?.documentType !== 1) {
        const schematics = (await eda.dmt_Schematic.getAllSchematicsInfo()) || [];
        const page = schematics[0]?.page?.[0];
        if (!page) throw new Error("当前工程未找到原理图页，无法解析网络表");
        if (prevDoc?.uuid !== page.uuid || !prevDoc?.tabId) {
          const tabId = await eda.dmt_EditorControl.openDocument(page.uuid);
          if (tabId) {
            if (!prevDoc?.tabId || tabId !== prevDoc.tabId) switchedTab = true;
            await eda.dmt_EditorControl.waitForDocumentReady(tabId, 30000);
          }
        }
      }
      await eda.sch_Document.waitForAllDocsConsistent({ timeoutMs: 60000 });

      const netlistRaw = await eda.sch_Netlist.getNetlist("JLCEDA");
      if (typeof netlistRaw !== "string") throw new Error("SCH_Netlist.getNetlist returned empty");

      const fetchDev = async (cid) => {
        const d = await eda.lib_Device.getByLcscIds(cid);
        if (!d) return null;
        const sym = await eda.lib_Symbol.getGeometry(d.symbolUuid, d.libraryUuid).catch(() => null);
        const symbolPins = (sym?.pins || []).map(p => ({
          pinNumber: String(p.pinNumber),
          pinName: String(p.pinName || p.pinNumber),
        }));
        return {
          name: d.name,
          footprint: d.footprint?.displaytitle || d.otherProperty?.["Supplier Footprint"],
          otherProperty: d.otherProperty || {},
          symbolPins,
        };
      };

      const candDev = await fetchDev(candidateLcscId);
      if (!candDev) throw new Error("在立创元件库中未找到候选器件: " + candidateLcscId);

      const nl = JSON.parse(netlistRaw);
      const comps = Object.values(nl?.components || {});
      const oldDevMap = {};
      for (const c of comps) {
        const des = String(c?.props?.Designator || "");
        const cid = String(c?.props?.["Supplier Part"] || "").trim().toUpperCase();
        if (des.startsWith("U") && cid && !oldDevMap[cid]) {
          const dev = await fetchDev(cid).catch(() => null);
          if (dev) oldDevMap[cid] = dev;
        }
      }
      return { netlistRaw, candDev, oldDevMap };
    } finally {
      if (isLiveSession && switchedTab && prevDoc?.tabId) {
        await eda.dmt_EditorControl.activateDocument(prevDoc.tabId).catch(() => false);
      }
    }
  `;

  let payload: ProbePayload;

  if (effectiveLiveSessionId || options.useLiveEda) {
    const status = await listLiveEdaSessions(client);
    const targetSess = effectiveLiveSessionId
      ? status.sessions.find((s) => s.sessionId === effectiveLiveSessionId)
      : status.sessions.find((s) => s.sessionId === status.preferredUserSessionId) ??
        status.sessions[0];
    if (!targetSess) {
      throw new Error(
        effectiveLiveSessionId
          ? `Live JLCEDA session not found or not alive: ${effectiveLiveSessionId}`
          : "未检测到打开的嘉立创EDA专业版工程窗口，无法读取实时原理图网表。",
      );
    }
    const res = await client.invoke<ProbePayload>({
      sessionId: targetSess.sessionId,
      timeoutMs: 90_000,
      args: { candidateLcscId: candidateId, isLiveSession: true },
      code: probeScript,
    });
    if (!res.ok || !res.value) {
      throw new Error(`Zero-spec live netlist probe failed: ${JSON.stringify(res.error)}`);
    }
    payload = res.value;
  } else {
    if (!options.projectPath) {
      throw new Error("Either projectPath or liveSessionId must be provided to resolveUniversalL2Input.");
    }
    const parsed = readEprj3Project(options.projectPath);
    const sessions = await client.sessionList();
    const aliveSession = sessions.value?.find((s) => (s as { status?: string }).status === "alive");
    let rootSessionId = aliveSession?.sessionId;
    let createdRoot = false;
    if (!rootSessionId) {
      const tmp = await client.open({ headless: true });
      if (!tmp.ok || !tmp.value?.sessionId) throw new Error("Failed to open LCEDA-Pro root session");
      rootSessionId = tmp.value.sessionId;
      createdRoot = true;
    }

    let projectsRoot: string;
    try {
      const pRes = await client.invoke<{ projects: string[] }>({
        sessionId: rootSessionId,
        code: `return { projects: await eda.sys_FileSystem.getProjectsPaths() };`,
      });
      if (!pRes.ok || !pRes.value?.projects?.[0]) {
        throw new Error("Failed to resolve SYS_FileSystem.getProjectsPaths()");
      }
      projectsRoot = pRes.value.projects[0];
    } finally {
      if (createdRoot && rootSessionId) await client.sessionClose(rootSessionId, true);
    }

    const stagingDir = join(projectsRoot, `pcb-eco-uprobe-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
    mkdirSync(stagingDir, { recursive: true });
    cpSync(parsed.projectDir, stagingDir, { recursive: true });
    const manifest = readdirSync(stagingDir).find((f) => f.endsWith(".eprj3"));
    if (!manifest) {
      rmSync(stagingDir, { recursive: true, force: true });
      throw new Error(`No .eprj3 manifest found in ${parsed.projectDir}`);
    }

    const opened = await client.open({ path: join(stagingDir, manifest), headless: true });
    if (!opened.ok || !opened.value?.sessionId) {
      rmSync(stagingDir, { recursive: true, force: true });
      throw new Error(`Failed to open staged project for netlist probe: ${JSON.stringify(opened.error)}`);
    }
    const sessionId = opened.value.sessionId;

    try {
      const res = await client.invoke<ProbePayload>({
        sessionId,
        timeoutMs: 90_000,
        args: { candidateLcscId: candidateId, isLiveSession: false },
        code: probeScript,
      });
      if (!res.ok || !res.value) {
        throw new Error(`Zero-spec netlist probe failed: ${JSON.stringify(res.error)}`);
      }
      payload = res.value;
    } finally {
      await client.sessionClose(sessionId, true).catch(() => null);
      rmSync(stagingDir, { recursive: true, force: true });
    }
  }

  // First pass trace to find which IC is targeted so we can attach full LIB_Device props
  const preTrace = traceBuckTopologyFromNetlist(payload.netlistRaw, {
    targetDesignator: options.targetDesignator,
    overrideVinV: options.overrideVinV,
    overrideVoutV: options.overrideVoutV,
    overrideIoutA: options.overrideIoutA,
  });
  const oldDev = payload.oldDevMap[preTrace.oldChip.lcscId];
  const traced = oldDev
    ? traceBuckTopologyFromNetlist(payload.netlistRaw, {
        targetDesignator: preTrace.targetDesignator,
        overrideVinV: options.overrideVinV,
        overrideVoutV: options.overrideVoutV,
        overrideIoutA: options.overrideIoutA,
        oldDeviceProps: oldDev.otherProperty,
        oldDevicePins: oldDev.symbolPins,
      })
    : preTrace;

  const builtCandidate = buildRegulatorContextFromJlcDevice({
    lcscId: candidateId,
    name: payload.candDev.name,
    footprint: payload.candDev.footprint,
    otherProperty: payload.candDev.otherProperty,
    symbolPins: payload.candDev.symbolPins,
  });

  let finalCandidate: RegulatorDatasheetContext = builtCandidate;
  let datasheetExtractorModel: string | undefined;
  let datasheetExtractedFields: string[] | undefined;

  if (options.datasheetImage || options.datasheetText?.trim()) {
    const extracted = await extractRegulatorContextFromDatasheet({
      vendor: options.vendor,
      model: options.model,
      apiKey: options.apiKey,
      baseUrl: options.baseUrl,
      effort: options.effort,
      datasheetImage: options.datasheetImage,
      datasheetText: options.datasheetText,
      baseContext: builtCandidate,
    });
    finalCandidate = extracted.context;
    datasheetExtractorModel = extracted.modelUsed;
    datasheetExtractedFields = extracted.extractedFields;
  }

  const input: L2CrossModelInput = {
    designator: traced.targetDesignator,
    circuitMaxVinV: traced.circuitMaxVinV,
    circuitTargetVoutV: traced.circuitTargetVoutV,
    circuitMaxIoutA: traced.circuitMaxIoutA,
    requiredTempMinC: options.requiredTempMinC ?? -40,
    requiredTempMaxC: options.requiredTempMaxC ?? 85,
    fbTopDesignator: traced.fbTopDesignator,
    fbBottomDesignator: traced.fbBottomDesignator,
    fbFootprint: traced.fbFootprint,
    existingPinNets: traced.existingPinNets,
    oldChip: traced.oldChip,
    candidateChip: finalCandidate,
  };

  return {
    input,
    lockedDesignators: traced.lockedDesignators,
    traced,
    discoveryMeta: {
      zeroSpec: true,
      vinNet: traced.vinNet,
      voutNet: traced.voutNet,
      fbNet: traced.fbNet,
      candidateVrefSource: builtCandidate.vrefSource,
      datasheetExtractorModel,
      datasheetExtractedFields,
    },
  };
}
