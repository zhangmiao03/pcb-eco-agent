#!/usr/bin/env node
import { cpSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { LcedaCliClient } from "../packages/eda-bridge/dist/index.js";

const CASE_DIR = resolve("benchmarks/cases/case-03-multi-variant-derive");
const TARGET_PROJECT_DIR = join(CASE_DIR, "project");
const SPEC_FILE = join(CASE_DIR, "eco-spec.json");

async function main() {
  const client = new LcedaCliClient();
  const opened = await client.open({ headless: true });
  if (!opened.ok || !opened.value?.sessionId) {
    throw new Error(`Failed to open headless session: ${JSON.stringify(opened)}`);
  }
  const sessionId = opened.value.sessionId;
  const slug = `case-03-multivar-${Date.now()}`;
  let tempProjectDir = null;

  try {
    const res = await client.invoke({
      sessionId,
      timeoutMs: 120_000,
      args: { slug },
      code: `
        const { slug } = __CLI__.args;
        const projectsPaths = await eda.sys_FileSystem.getProjectsPaths();

        // Motherboard devices:
        // U1: TPS54331DR (C9865, TI, +125C, 28V, Vref=0.8V)
        // R1=47k (C25819), R2=15k (C22809) -> 3.307V
        // R3=100k EXT (C1854848 -> C25803), R4=10k EXT (C859094 -> C25804)
        // C1=10uF 0603 10V (C19702 -> C96446 25V), C2=100nF 0402 16V (C1525 -> C307331 50V),
        // C3=10uF 0805 10V EXT (C17024 -> C440198 50V Basic!), C4=100nF 0603 50V (C14663)
        // R5=0R (C21189), Locked peripherals: U2 (C6186), LED1 (C2286), R6 (C21190)
        const cids = [
          "C9865", "C78989", "C25819", "C22809", "C1854848", "C859094",
          "C19702", "C1525", "C17024", "C14663", "C21189", "C6186", "C2286", "C21190"
        ];
        const devs = {};
        for (const cid of cids) {
          const d = await eda.lib_Device.getByLcscIds(cid);
          if (!d) throw new Error("Missing device: " + cid);
          devs[cid] = d;
        }

        const projectUuid = await eda.dmt_Project.createProject(
          slug,
          slug,
          undefined,
          undefined,
          "Case 03: Same-source 12V industrial controller motherboard for dual-variant derivation",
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
          await new Promise(r => eda.sys_Timer.setTimeoutTimer("c3-w-" + i + "-" + Math.random(), 500, r));
        }
        const boards = await eda.dmt_Board.getAllBoardsInfo();
        const sch = schematics[0];
        const page = sch?.page?.[0];
        if (!sch || !page) throw new Error("Schematic page missing");
        const identity = { projectId: projectUuid, schematicName: sch.name, pageName: page.name };

        const placeAndLabel = async (cfg) => {
          const dev = devs[cfg.lcscId];
          const addRes = await eda.sch_SourcePrimitiveComponent.add({
            ...identity,
            libraryUuid: dev.libraryUuid,
            name: dev.name,
            x: cfg.x,
            y: cfg.y,
            designator: cfg.designator,
          });
          if (!addRes.ok) throw new Error("add failed " + cfg.designator);
          const pid = addRes.value.primitiveId;
          const geomRes = await eda.sch_SourcePin.getGeometry({ ...identity, primitiveId: pid });
          const pins = geomRes?.value?.pins || geomRes?.value || [];

          for (const pin of pins) {
            const net = cfg.pinNets?.[String(pin.pinNumber)];
            if (!net) continue;
            const len = 30;
            let ex = pin.x, ey = pin.y;
            if (pin.side === "left") ex -= len;
            else if (pin.side === "right") ex += len;
            else if (pin.side === "top") ey += len;
            else if (pin.side === "bottom") ey -= len;
            else ex += len;
            await eda.sch_SourcePrimitiveWire.add({ ...identity, line: [[pin.x, pin.y], [ex, ey]], net });
            await eda.sch_SourcePrimitiveAttribute.addNetLabel({ ...identity, net, x: ex, y: ey });
          }
          return { pins };
        };

        // Read SY8113BADC pinout cleanly
        const tmpSy = await eda.sch_SourcePrimitiveComponent.add({
          ...identity, libraryUuid: devs["C78989"].libraryUuid, name: devs["C78989"].name, x: 950, y: 950, designator: "UTMP"
        });
        const syGeom = await eda.sch_SourcePin.getGeometry({ ...identity, primitiveId: tmpSy.value.primitiveId });
        const syPins = (syGeom?.value?.pins || syGeom?.value || []).map(p => ({ pinNumber: String(p.pinNumber), pinName: String(p.pinName) }));
        await eda.sch_SourcePrimitiveComponent.remove({ ...identity, primitiveId: tmpSy.value.primitiveId, withWires: true });

        // Place U1 (TPS54331DR)
        const u1PinNets = { "1": "BST_NODE", "2": "+12V_IN", "3": "BUCK_EN", "5": "BUCK_FB", "7": "GND", "8": "SW_NODE" };
        const u1Res = await placeAndLabel({ designator: "U1", lcscId: "C9865", x: 300, y: 300, pinNets: u1PinNets });

        // Power & margin-sensitive passives
        await placeAndLabel({ designator: "R1", lcscId: "C25819", x: 520, y: 340, pinNets: { "1": "+3V3_OUT", "2": "BUCK_FB" } });
        await placeAndLabel({ designator: "R2", lcscId: "C22809", x: 520, y: 260, pinNets: { "1": "BUCK_FB", "2": "GND" } });
        await placeAndLabel({ designator: "R3", lcscId: "C1854848", x: 160, y: 220, pinNets: { "1": "+12V_IN", "2": "BUCK_EN" } });
        await placeAndLabel({ designator: "R4", lcscId: "C859094", x: 640, y: 220, pinNets: { "1": "+3V3_OUT", "2": "STAT_PU" } });
        await placeAndLabel({ designator: "C1", lcscId: "C19702", x: 160, y: 340, pinNets: { "1": "+12V_IN", "2": "GND" } });
        await placeAndLabel({ designator: "C2", lcscId: "C1525", x: 160, y: 420, pinNets: { "1": "+12V_IN", "2": "GND" } });
        await placeAndLabel({ designator: "C3", lcscId: "C17024", x: 640, y: 320, pinNets: { "1": "+3V3_OUT", "2": "GND" } });
        await placeAndLabel({ designator: "C4", lcscId: "C14663", x: 380, y: 420, pinNets: { "1": "BST_NODE", "2": "SW_NODE" } });
        await placeAndLabel({ designator: "R5", lcscId: "C21189", x: 460, y: 420, pinNets: { "1": "SW_NODE", "2": "+3V3_OUT" } });

        // Locked peripherals outside ECO fence
        await placeAndLabel({ designator: "U2", lcscId: "C6186", x: 780, y: 150, pinNets: { "1": "GND", "2": "+3V3_AUX", "3": "+12V_IN" } });
        await placeAndLabel({ designator: "R6", lcscId: "C21190", x: 900, y: 150, pinNets: { "1": "+3V3_OUT", "2": "LED_A" } });
        await placeAndLabel({ designator: "LED1", lcscId: "C2286", x: 980, y: 150, pinNets: { "1": "GND", "2": "LED_A" } });

        const persisted = await eda.sch_SourceDocument.waitForPersistReady({ projectId: projectUuid, timeoutMs: 60000 });
        if (!persisted.ok) throw new Error("persist failed");

        const pcbUuid = boards?.[0]?.pcb?.uuid;
        let pcbCount = 0;
        let ratlinesAfter = 0;
        if (pcbUuid) {
          const tabId = await eda.dmt_EditorControl.openDocument(pcbUuid);
          if (tabId) await eda.dmt_EditorControl.waitForDocumentReady(tabId, 30000);
          await eda.pcb_Document.importChanges(sch.uuid, true);

          const layout = {
            U1: { x: 800, y: 750 },
            C1: { x: 520, y: 750 },
            C2: { x: 520, y: 880 },
            R3: { x: 520, y: 580 },
            C4: { x: 800, y: 980 },
            R5: { x: 1050, y: 980 },
            R1: { x: 1080, y: 760 },
            R2: { x: 1080, y: 600 },
            C3: { x: 1240, y: 760 },
            R4: { x: 1240, y: 600 },
            U2: { x: 1850, y: 750 },
            R6: { x: 2050, y: 620 },
            LED1: { x: 2050, y: 820 },
          };
          const comps = (await eda.pcb_PrimitiveComponent.getAll()) || [];
          pcbCount = comps.length;
          for (const c of comps) {
            const des = c.getState_Designator();
            if (layout[des]) {
              await eda.pcb_PrimitiveComponent.modify(c.getState_PrimitiveId(), { x: layout[des].x, y: layout[des].y, rotation: 0 });
            }
          }
          for (let pass = 0; pass < 3; pass++) {
            const cur = await eda.pcb_Document.getRatlines({ limit: 200 });
            const items = cur?.items || [];
            if (items.length === 0) break;
            for (const r of items) {
              if (!r?.start || !r?.end || !r?.net) continue;
              const x1 = r.start.x, y1 = r.start.y, x2 = r.end.x, y2 = r.end.y;
              if (Math.abs(x1 - x2) > 0.1 && Math.abs(y1 - y2) > 0.1) {
                await eda.pcb_PrimitiveLine.create(r.net, 1, x1, y1, x2, y1, 10).catch(() => null);
                await eda.pcb_PrimitiveLine.create(r.net, 1, x2, y1, x2, y2, 10).catch(() => null);
              } else if (Math.abs(x1 - x2) > 0.1 || Math.abs(y1 - y2) > 0.1) {
                await eda.pcb_PrimitiveLine.create(r.net, 1, x1, y1, x2, y2, 10).catch(() => null);
              }
            }
            await new Promise(resolve => eda.sys_Timer.setTimeoutTimer("c3-rat-" + pass + "-" + Math.random(), 800, resolve));
          }
          await eda.pcb_Document.save();
          const post = await eda.pcb_Document.getRatlines({ limit: 200 });
          ratlinesAfter = post?.total ?? post?.items?.length ?? 0;
        }

        return {
          projectsPaths,
          pcbCount,
          ratlinesAfter,
          u1Pins: u1Res.pins.map(p => ({ pinNumber: String(p.pinNumber), pinName: String(p.pinName) })),
          u1PinNets,
          syPins,
        };
      `,
    });

    if (!res.ok) throw new Error(`Build Case 03 failed: ${JSON.stringify(res.error)}`);
    console.log("Built Case 03 motherboard:", { pcbCount: res.value.pcbCount, ratlinesAfter: res.value.ratlinesAfter });

    const projectRoot = res.value.projectsPaths[0];
    const matchDir = readdirSync(projectRoot).find((d) => d.includes(slug));
    if (!matchDir) throw new Error("Case 03 temp dir missing");
    tempProjectDir = join(projectRoot, matchDir);

    rmSync(TARGET_PROJECT_DIR, { recursive: true, force: true });
    mkdirSync(CASE_DIR, { recursive: true });
    cpSync(tempProjectDir, TARGET_PROJECT_DIR, { recursive: true });

    const ecoSpec = {
      designator: "U1",
      circuitMaxVinV: 12,
      circuitTargetVoutV: 3.3,
      circuitMaxIoutA: 2.0,
      requiredTempMinC: -40,
      requiredTempMaxC: 85,
      fbTopDesignator: "R1",
      fbBottomDesignator: "R2",
      fbFootprint: "0603",
      existingPinNets: res.value.u1PinNets,
      oldChip: {
        partName: "TPS54331DR",
        lcscId: "C9865",
        manufacturer: "TI(德州仪器)",
        footprint: "SOIC-8",
        vinMinV: 3.5,
        vinMaxV: 28,
        ioutMaxA: 3.0,
        vrefV: 0.8,
        tempMinC: -40,
        tempMaxC: 125,
        datasheetUrl: "https://www.ti.com/cn/lit/ds/symlink/tps54331.pdf",
        pins: res.value.u1Pins.map((p) => ({ pinNumber: p.pinNumber, pinName: p.pinName, role: p.pinName })),
      },
      candidateChip: {
        partName: "SY8113BADC",
        lcscId: "C78989",
        manufacturer: "Silergy(矽力杰)",
        footprint: "TSOT-23-6",
        vinMinV: 4.5,
        vinMaxV: 18,
        ioutMaxA: 3.0,
        vrefV: 0.6,
        tempMinC: -40,
        tempMaxC: 85,
        datasheetUrl: "https://item.szlcsc.com/datasheet/SY8113BADC/80126.html",
        pins: res.value.syPins.map((p) => ({ pinNumber: p.pinNumber, pinName: p.pinName, role: p.pinName })),
      },
      lockedDesignators: ["U2", "LED1", "R6", "C4", "R5"],
    };
    writeFileSync(SPEC_FILE, JSON.stringify(ecoSpec, null, 2) + "\n", "utf8");
    console.log("Saved Case 03 eco-spec:", SPEC_FILE);
  } finally {
    await client.sessionClose(sessionId, true);
    if (tempProjectDir) rmSync(tempProjectDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("BUILD CASE 03 FAILED:", err);
  process.exit(1);
});
