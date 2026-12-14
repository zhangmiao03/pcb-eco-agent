#!/usr/bin/env node
import { cpSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { LcedaCliClient } from "../packages/eda-bridge/dist/index.js";

const CASE_DIR = resolve("benchmarks/cases/case-01-smt-basic-costdown");
const TARGET_PROJECT_DIR = join(CASE_DIR, "project");
const SNAPSHOT_FILE = join(CASE_DIR, "device-snapshot.json");

const CASE_01_PARTS = [
  // 19 Extended Part passives across 15 unique Extended SKUs (all verified L1 -> Basic Part)
  { designator: "R1", lcscId: "C859094", x: 150, y: 150 },   // 10k 0603 EXT -> C25804
  { designator: "R2", lcscId: "C859094", x: 250, y: 150 },   // 10k 0603 EXT -> C25804
  { designator: "R3", lcscId: "C2989263", x: 350, y: 150 },  // 5.1k 0603 EXT -> C23186
  { designator: "R4", lcscId: "C2989263", x: 450, y: 150 },  // 5.1k 0603 EXT -> C23186
  { designator: "R5", lcscId: "C3016318", x: 550, y: 150 },  // 4.7k 0603 EXT -> C23162
  { designator: "R6", lcscId: "C3016318", x: 650, y: 150 },  // 4.7k 0603 EXT -> C23162
  { designator: "R7", lcscId: "C49238115", x: 150, y: 240 }, // 1k 0603 EXT -> C21190
  { designator: "R8", lcscId: "C1854848", x: 250, y: 240 },  // 100k 0603 EXT -> C25803
  { designator: "R9", lcscId: "C18186126", x: 350, y: 240 }, // 100R 0603 EXT -> C22775
  { designator: "R10", lcscId: "C49653044", x: 450, y: 240 },// 220R 0603 EXT -> C22962
  { designator: "R11", lcscId: "C5139660", x: 550, y: 240 }, // 1M 0603 EXT -> C22935
  { designator: "R12", lcscId: "C53425172", x: 650, y: 240 },// 0R 0603 EXT -> C21189
  { designator: "R13", lcscId: "C55260182", x: 150, y: 330 },// 2.2k 0402 EXT -> C25879
  { designator: "R14", lcscId: "C7058563", x: 250, y: 330 }, // 3.3k 0402 EXT -> C25890
  { designator: "C1", lcscId: "C25728636", x: 350, y: 330 }, // 100nF 0603 EXT -> C14663
  { designator: "C2", lcscId: "C25728636", x: 450, y: 330 }, // 100nF 0603 EXT -> C14663
  { designator: "C3", lcscId: "C54824972", x: 550, y: 330 }, // 1uF 0603 EXT -> C15849
  { designator: "C4", lcscId: "C710990", x: 650, y: 330 },   // 10uF 0805 EXT -> C15850
  { designator: "C5", lcscId: "C56174824", x: 150, y: 420 }, // 100nF 0402 EXT -> C1525

  // Active & indicator baseline parts
  { designator: "U1", lcscId: "C6186", x: 320, y: 440 },     // AMS1117-3.3 Basic Part
  { designator: "U2", lcscId: "C82942", x: 520, y: 440 },    // ME6211C33M5G-N Extended Part
  { designator: "LED1", lcscId: "C2286", x: 680, y: 440 },   // KT-0603R Basic Part
];

async function main() {
  const client = new LcedaCliClient();
  const opened = await client.open({ headless: true });
  if (!opened.ok || !opened.value?.sessionId) {
    throw new Error(`Failed to open headless session: ${JSON.stringify(opened)}`);
  }
  const sessionId = opened.value.sessionId;
  const slug = `case-01-smt-basic-${Date.now()}`;
  let tempProjectDir = null;

  try {
    const res = await client.invoke({
      sessionId,
      timeoutMs: 120_000,
      args: { slug, parts: CASE_01_PARTS },
      code: `
        const { slug, parts } = __CLI__.args;
        const projectsPaths = await eda.sys_FileSystem.getProjectsPaths();

        // Fetch unique LCSC devices once and snapshot metadata
        const uniqueCids = [...new Set(parts.map(p => p.lcscId))];
        const devMap = {};
        const snapshot = {};
        for (const cid of uniqueCids) {
          const d = await eda.lib_Device.getByLcscIds(cid);
          if (!d) throw new Error("Missing LCSC device: " + cid);
          devMap[cid] = d;
          const p = d.otherProperty || {};
          snapshot[cid] = {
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

        const projectUuid = await eda.dmt_Project.createProject(
          slug,
          slug,
          undefined,
          undefined,
          "Case 01: Open-source style controller board with 19 Extended passives for SMT Basic Part costdown",
          undefined,
          "eprj3"
        );
        await eda.dmt_Project.waitForReady(projectUuid, 30000);
        await eda.dmt_Project.openProject(projectUuid);
        await eda.dmt_Project.waitForReady(projectUuid, 30000);

        let schematics = [];
        for (let i = 0; i < 20; i++) {
          schematics = (await eda.dmt_Schematic.getAllSchematicsInfo()) || [];
          if (schematics.length > 0 && schematics[0]?.page?.length > 0) break;
          await new Promise(r => eda.sys_Timer.setTimeoutTimer("c1-w-" + i + "-" + Math.random(), 500, r));
        }
        const boards = await eda.dmt_Board.getAllBoardsInfo();
        const sch = schematics[0];
        const page = sch?.page?.[0];
        if (!sch || !page) throw new Error("Schematic page missing");

        const identity = {
          projectId: projectUuid,
          schematicName: sch.name,
          pageName: page.name,
        };

        const placed = [];
        for (const item of parts) {
          const dev = devMap[item.lcscId];
          const addRes = await eda.sch_SourcePrimitiveComponent.add({
            ...identity,
            libraryUuid: dev.libraryUuid,
            name: dev.name,
            x: item.x,
            y: item.y,
            designator: item.designator,
          });
          if (!addRes.ok) {
            throw new Error("add failed for " + item.designator + " (" + item.lcscId + "): " + JSON.stringify(addRes.error));
          }
          placed.push({ designator: item.designator, lcscId: item.lcscId, primitiveId: addRes.value.primitiveId });
        }

        const persisted = await eda.sch_SourceDocument.waitForPersistReady({
          projectId: projectUuid,
          timeoutMs: 60000,
        });
        if (!persisted.ok) throw new Error("persist failed: " + JSON.stringify(persisted.error));

        // Sync to PCB so PCB1.epcb2 contains all 22 footprints with real coordinates
        const pcbUuid = boards?.[0]?.pcb?.uuid;
        let pcbCount = 0;
        if (pcbUuid) {
          const tabId = await eda.dmt_EditorControl.openDocument(pcbUuid);
          if (tabId) await eda.dmt_EditorControl.waitForDocumentReady(tabId, 30000);
          const imported = await eda.pcb_Document.importChanges(sch.uuid, true);
          if (!imported) throw new Error("PCB importChanges returned false");
          await eda.pcb_Document.save();
          const comps = await eda.pcb_PrimitiveComponent.getAll();
          pcbCount = comps?.length ?? 0;
        }

        return {
          projectsPaths,
          projectUuid,
          placedCount: placed.length,
          pcbCount,
          snapshot,
        };
      `,
    });

    if (!res.ok) throw new Error(`Build Case 01 invoke failed: ${JSON.stringify(res.error)}`);
    console.log("Built Case 01 in EDA:", {
      placedCount: res.value.placedCount,
      pcbCount: res.value.pcbCount,
      uniqueSnapshotSkus: Object.keys(res.value.snapshot).length,
    });

    const projectRoot = res.value.projectsPaths[0];
    const matchDir = readdirSync(projectRoot).find((d) => d.includes(slug));
    if (!matchDir) throw new Error(`Could not locate created eprj3 dir matching ${slug}`);
    tempProjectDir = join(projectRoot, matchDir);

    // Copy persisted .eprj3 folder into benchmarks/cases/case-01-smt-basic-costdown/project
    rmSync(TARGET_PROJECT_DIR, { recursive: true, force: true });
    mkdirSync(CASE_DIR, { recursive: true });
    cpSync(tempProjectDir, TARGET_PROJECT_DIR, { recursive: true });

    // Validate persisted P1.esch2
    const eschPath = join(TARGET_PROJECT_DIR, "sch", "Schematic1", "P1.esch2");
    const val = await client.formatValidate(eschPath);
    console.log("P1.esch2 format validate:", { cliOk: val.ok, formatOk: val.value?.ok, summary: val.value?.summary });

    // Save deterministic offline device snapshot
    writeFileSync(SNAPSHOT_FILE, JSON.stringify(res.value.snapshot, null, 2) + "\n", "utf8");
    console.log("Saved snapshot:", SNAPSHOT_FILE);
  } finally {
    await client.sessionClose(sessionId, true);
    if (tempProjectDir) {
      rmSync(tempProjectDir, { recursive: true, force: true });
    }
  }
}

main().catch((err) => {
  console.error("BUILD CASE 01 FAILED:", err);
  process.exit(1);
});
