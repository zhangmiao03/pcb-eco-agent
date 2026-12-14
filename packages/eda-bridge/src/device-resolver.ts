import { existsSync, readFileSync, writeFileSync } from "node:fs";
import {
  detectDiscontinued,
  normalizeFootprintCode,
  normalizePartClass,
  parseElectricalSpecs,
  parsePassiveSpec,
  type BomPartRecord,
  type DeviceSnapshotEntry,
} from "@pcb-eco/core";
import { LcedaCliClient } from "./cli-client.js";

export type DeviceSnapshotMap = Record<string, DeviceSnapshotEntry>;

export function loadDeviceSnapshot(snapshotPath: string): DeviceSnapshotMap {
  if (!existsSync(snapshotPath)) return {};
  return JSON.parse(readFileSync(snapshotPath, "utf8")) as DeviceSnapshotMap;
}

export function saveDeviceSnapshot(snapshotPath: string, snapshot: DeviceSnapshotMap): void {
  writeFileSync(snapshotPath, JSON.stringify(snapshot, null, 2) + "\n", "utf8");
}

export function applyDeviceMetadata(part: BomPartRecord, entry: DeviceSnapshotEntry): BomPartRecord {
  const props: Record<string, string | number | boolean | undefined> = {
    ...(part.rawProperties ?? {}),
    ...(entry.otherProperty ?? {}),
  };
  const fpRaw = entry.footprint ?? part.footprint;
  return {
    ...part,
    name: part.name || entry.name,
    manufacturer: entry.manufacturer ?? part.manufacturer,
    manufacturerPart: entry.manufacturerPart ?? part.manufacturerPart,
    footprint: normalizeFootprintCode(fpRaw) ?? fpRaw,
    partClass: entry.partClass !== "Unknown" ? entry.partClass : normalizePartClass(props["JLCPCB Part Class"]),
    datasheetUrl: entry.datasheetUrl ?? part.datasheetUrl,
    discontinued: part.discontinued || detectDiscontinued(props, entry.description),
    passive: part.passive ?? parsePassiveSpec(part.designator, props),
    specs: {
      ...part.specs,
      ...parseElectricalSpecs(props),
    },
  };
}

/**
 * Tier-1 live resolver against running LCEDA-Pro desktop client (`LIB_Device.getByLcscIds`).
 * Never mutates any open project; spawns and cleanly destroys an isolated headless session if needed.
 */
export async function fetchLiveDevicesFromEda(
  lcscIds: string[],
  client = new LcedaCliClient(),
): Promise<DeviceSnapshotMap> {
  const uniqueIds = [...new Set(lcscIds.filter(Boolean))];
  if (uniqueIds.length === 0) return {};

  const doc = await client.doctor();
  if (!doc.ok || !doc.value?.connected) {
    throw new Error("LCEDA-Pro bridge is not connected; cannot run live Tier-1 resolution.");
  }

  // Reuse an alive session for read-only LIB_Device query, or open a headless session and destroy it
  const sessions = await client.sessionList();
  const aliveUserSession = sessions.value?.find((s) => (s as { status?: string }).status === "alive");
  let sessionId = aliveUserSession?.sessionId;
  let createdHeadless = false;

  if (!sessionId) {
    const opened = await client.open({ headless: true });
    if (!opened.ok || !opened.value?.sessionId) {
      throw new Error(`Failed to open headless session for device lookup: ${JSON.stringify(opened.error)}`);
    }
    sessionId = opened.value.sessionId;
    createdHeadless = true;
  }

  try {
    const res = await client.invoke<DeviceSnapshotMap>({
      sessionId,
      timeoutMs: 90_000,
      args: { lcscIds: uniqueIds },
      code: `
        const { lcscIds } = __CLI__.args;
        const out = {};
        for (const cid of lcscIds) {
          const d = await eda.lib_Device.getByLcscIds(cid).catch(() => null);
          if (!d) continue;
          const p = d.otherProperty || {};
          out[cid] = {
            lcscId: cid,
            name: d.name,
            libraryUuid: d.libraryUuid,
            partClass: p["JLCPCB Part Class"] || "Unknown",
            footprint: p["Supplier Footprint"] || d.footprintName,
            manufacturer: p["Manufacturer"],
            manufacturerPart: p["Manufacturer Part"],
            datasheetUrl: p["Datasheet"],
            description: d.description,
            otherProperty: p,
          };
        }
        return out;
      `,
    });
    if (!res.ok || !res.value) {
      throw new Error(`LIB_Device live lookup failed: ${JSON.stringify(res.error)}`);
    }
    return res.value;
  } finally {
    if (createdHeadless && sessionId) {
      await client.sessionClose(sessionId, true);
    }
  }
}

export async function enrichBomParts(
  parts: BomPartRecord[],
  options: {
    snapshotPath?: string;
    live?: boolean;
    saveSnapshotPath?: string;
    client?: LcedaCliClient;
  } = {},
): Promise<{
  parts: BomPartRecord[];
  resolverMode: "live-eda" | "offline-snapshot" | "hybrid";
  snapshot: DeviceSnapshotMap;
}> {
  const snapshot: DeviceSnapshotMap = options.snapshotPath
    ? loadDeviceSnapshot(options.snapshotPath)
    : {};
  let usedLive = false;

  if (options.live) {
    const allCids = parts
      .map((p) => p.lcscId)
      .filter((cid): cid is string => typeof cid === "string" && cid.length > 0);
    if (allCids.length > 0) {
      const liveMap = await fetchLiveDevicesFromEda(allCids, options.client);
      Object.assign(snapshot, liveMap);
      usedLive = true;
    }
  }

  if (options.saveSnapshotPath && Object.keys(snapshot).length > 0) {
    saveDeviceSnapshot(options.saveSnapshotPath, snapshot);
  }

  const enriched = parts.map((p) => {
    if (p.lcscId && snapshot[p.lcscId]) {
      return applyDeviceMetadata(p, snapshot[p.lcscId]);
    }
    return p;
  });

  const resolverMode: "live-eda" | "offline-snapshot" | "hybrid" =
    usedLive && options.snapshotPath
      ? "hybrid"
      : usedLive
        ? "live-eda"
        : "offline-snapshot";

  return { parts: enriched, resolverMode, snapshot };
}
