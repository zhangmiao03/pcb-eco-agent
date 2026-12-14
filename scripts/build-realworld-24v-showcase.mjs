#!/usr/bin/env node
import { cpSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { LcedaCliClient, verifyThreeWayConsistency } from "../packages/eda-bridge/dist/index.js";

const SHOWCASE_DIR = resolve("benchmarks/real-world-showcase/industrial-24v-iot-hub");
const TARGET_PROJECT_DIR = join(SHOWCASE_DIR, "project");

async function main() {
  const client = new LcedaCliClient();
  const slug = `industrial-24v-iot-hub-${Date.now()}`;
  let tempProjectDir = null;

  // Phase 1: Create project and write 18-part Schematic via Source API
  const p1 = await client.open({ headless: true });
  if (!p1.ok || !p1.value?.sessionId) {
    throw new Error(`Failed to open Phase 1 session: ${JSON.stringify(p1)}`);
  }
  const s1 = p1.value.sessionId;
  try {
    const res1 = await client.invoke({
      sessionId: s1,
      timeoutMs: 120_000,
      args: { slug },
      code: `
        const { slug } = __CLI__.args;
        const projectsPaths = await eda.sys_FileSystem.getProjectsPaths();

        const cids = [
          "C9865",   // U1: TPS54331DR (28V Buck, Vref=0.8V, SOIC-8)
          "C23153",  // R1: 39kΩ 0603 Basic Part
          "C23234",  // R2: 7.5kΩ 0603 Basic Part -> 0.8*(1+39/7.5)=4.96V (~5.0V)
          "C25803",  // R3: 100kΩ 0603
          "C440198", // C1: 10uF 50V 0805 (+24V_IN bulk)
          "C14663",  // C2/C3/C5: 100nF 50V 0603
          "C21189",  // R5: 0Ω 0603
          "C15850",  // C4/C6: 10uF 25V 0805
          "C6186",   // U2: AMS1117-3.3 (+5V_OUT -> +3V3_MCU)
          "C307331", // C7: 100nF 50V 0402
          "C21190",  // R4: 1kΩ 0603
          "C2286",   // LED1: RED 0603
          "C23162",  // R6/R7: 4.7kΩ 0603
          "C22775",  // R8: 100Ω 0603
        ];
        const devs = {};
        for (const cid of cids) {
          const d = await eda.lib_Device.getByLcscIds(cid);
          if (!d) throw new Error("Missing LIB_Device: " + cid);
          devs[cid] = d;
        }

        const projectUuid = await eda.dmt_Project.createProject(
          slug,
          slug,
          undefined,
          undefined,
          "24V Industrial RS485 IoT Sensor Hub (Zero-Spec Real-World Showcase)",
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
          await new Promise(r => eda.sys_Timer.setTimeoutTimer("rw-s-" + i + "-" + Math.random(), 400, r));
        }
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
          if (!addRes.ok) throw new Error("add failed " + cfg.designator + ": " + JSON.stringify(addRes.error));
          const pid = addRes.value.primitiveId;
          const geomRes = await eda.sch_SourcePin.getGeometry({ ...identity, primitiveId: pid });
          const pins = geomRes?.value?.pins || geomRes?.value || [];

          for (const pin of pins) {
            const net = cfg.pinNets?.[String(pin.pinNumber)] ?? cfg.pinNets?.[String(pin.pinName).toUpperCase()];
            if (!net) continue;
            const len = 30;
            let ex = pin.x, ey = pin.y;
            if (pin.side === "left") ex -= len;
            else if (pin.side === "right") ex += len;
            else if (pin.side === "top") ey += len;
            else if (pin.side === "bottom") ey -= len;
            else ex += len;

            const wRes = await eda.sch_SourcePrimitiveWire.add({ ...identity, line: [[pin.x, pin.y], [ex, ey]], net });
            if (!wRes.ok) throw new Error("wire failed " + cfg.designator + "." + pin.pinNumber);
            const lRes = await eda.sch_SourcePrimitiveAttribute.addNetLabel({ ...identity, net, x: ex, y: ey });
            if (!lRes.ok) throw new Error("netLabel failed " + cfg.designator + "." + pin.pinNumber);
          }
        };

        // Place U1 TPS54331DR (24V -> 5.0V stage)
        const u1Add = await eda.sch_SourcePrimitiveComponent.add({
          ...identity,
          libraryUuid: devs["C9865"].libraryUuid,
          name: devs["C9865"].name,
          x: 300,
          y: 300,
          designator: "U1",
        });
        const u1Geom = await eda.sch_SourcePin.getGeometry({ ...identity, primitiveId: u1Add.value.primitiveId });
        const u1Pins = u1Geom?.value?.pins || u1Geom?.value || [];
        for (const pin of u1Pins) {
          const up = String(pin.pinName || "").trim().toUpperCase();
          const pNum = String(pin.pinNumber);
          let net = null;
          if (up === "BOOT" || pNum === "1") net = "BST_NODE";
          else if (up === "VIN" || pNum === "2") net = "+24V_IN";
          else if (up === "EN" || pNum === "3") net = "BUCK_EN";
          else if (up === "VSENSE" || up === "FB" || pNum === "5") net = "BUCK_FB";
          else if (up === "GND" || pNum === "7") net = "GND";
          else if (up === "PH" || up === "SW" || pNum === "8") net = "SW_NODE";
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

        // Power stage passives (10 parts total)
        await placeAndLabel({ designator: "R1", lcscId: "C23153", x: 520, y: 340, pinNets: { "1": "+5V_OUT", "2": "BUCK_FB" } });
        await placeAndLabel({ designator: "R2", lcscId: "C23234", x: 520, y: 260, pinNets: { "1": "BUCK_FB", "2": "GND" } });
        await placeAndLabel({ designator: "R3", lcscId: "C25803", x: 160, y: 220, pinNets: { "1": "+24V_IN", "2": "BUCK_EN" } });
        await placeAndLabel({ designator: "C1", lcscId: "C440198", x: 140, y: 360, pinNets: { "1": "+24V_IN", "2": "GND" } });
        await placeAndLabel({ designator: "C2", lcscId: "C14663", x: 220, y: 360, pinNets: { "1": "+24V_IN", "2": "GND" } });
        await placeAndLabel({ designator: "C3", lcscId: "C14663", x: 380, y: 420, pinNets: { "1": "BST_NODE", "2": "SW_NODE" } });
        await placeAndLabel({ designator: "R5", lcscId: "C21189", x: 460, y: 420, pinNets: { "1": "SW_NODE", "2": "+5V_OUT" } });
        await placeAndLabel({ designator: "C4", lcscId: "C15850", x: 640, y: 340, pinNets: { "1": "+5V_OUT", "2": "GND" } });
        await placeAndLabel({ designator: "C5", lcscId: "C14663", x: 640, y: 260, pinNets: { "1": "+5V_OUT", "2": "GND" } });

        // Downstream 3.3V LDO & RS485 Sensor Bus (Locked Peripherals, 8 parts -> 18 total)
        await placeAndLabel({ designator: "U2", lcscId: "C6186", x: 820, y: 260, pinNets: { "1": "GND", "2": "+3V3_MCU", "3": "+5V_OUT" } });
        await placeAndLabel({ designator: "C6", lcscId: "C15850", x: 960, y: 340, pinNets: { "1": "+3V3_MCU", "2": "GND" } });
        await placeAndLabel({ designator: "C7", lcscId: "C307331", x: 960, y: 240, pinNets: { "1": "+3V3_MCU", "2": "GND" } });
        await placeAndLabel({ designator: "R4", lcscId: "C21190", x: 820, y: 120, pinNets: { "1": "+5V_OUT", "2": "LED_PWR_A" } });
        await placeAndLabel({ designator: "LED1", lcscId: "C2286", x: 940, y: 120, pinNets: { "1": "GND", "2": "LED_PWR_A" } });
        await placeAndLabel({ designator: "R6", lcscId: "C23162", x: 1120, y: 340, pinNets: { "1": "+3V3_MCU", "2": "RS485_A" } });
        await placeAndLabel({ designator: "R7", lcscId: "C23162", x: 1120, y: 240, pinNets: { "1": "RS485_B", "2": "GND" } });
        await placeAndLabel({ designator: "R8", lcscId: "C22775", x: 1240, y: 290, pinNets: { "1": "RS485_A", "2": "RS485_B" } });

        const persisted = await eda.sch_SourceDocument.waitForPersistReady({ projectId: projectUuid, timeoutMs: 60000 });
        if (!persisted.ok) throw new Error("persist failed: " + JSON.stringify(persisted.error));
        return { projectsPaths };
      `,
    });
    if (!res1.ok) throw new Error(`Phase 1 failed: ${JSON.stringify(res1.error)}`);
    const projectRoot = res1.value.projectsPaths[0];
    const matchDir = readdirSync(projectRoot).find((d) => d.includes(slug));
    if (!matchDir) throw new Error(`Could not locate created dir matching ${slug}`);
    tempProjectDir = join(projectRoot, matchDir);
  } finally {
    await client.sessionClose(s1, true).catch(() => null);
  }

  // Phase 2: Open saved .eprj3 cleanly, import changes to PCB, place & Manhattan-route to 0 ratlines
  const manifestName = readdirSync(tempProjectDir).find((f) => f.endsWith(".eprj3"));
  if (!manifestName) throw new Error(`Manifest missing in ${tempProjectDir}`);
  const p2 = await client.open({ path: join(tempProjectDir, manifestName), headless: true });
  if (!p2.ok || !p2.value?.sessionId) {
    throw new Error(`Failed to open Phase 2 session: ${JSON.stringify(p2)}`);
  }
  const s2 = p2.value.sessionId;
  let pcbStats = { pcbCount: 0, ratlinesAfterRoute: -1 };
  try {
    const res2 = await client.invoke({
      sessionId: s2,
      timeoutMs: 120_000,
      code: `
        for (let i = 0; i < 30; i++) {
          await eda.dmt_Project.waitForReady(undefined, 10000).catch(() => false);
          const info = await eda.dmt_Project.getCurrentProjectInfo().catch(() => null);
          if (info?.uuid) break;
          await new Promise(r => eda.sys_Timer.setTimeoutTimer("p2-" + i + "-" + Math.random(), 400, r));
        }
        const schs = await eda.dmt_Schematic.getAllSchematicsInfo();
        const boards = await eda.dmt_Board.getAllBoardsInfo();
        const sch = schs?.[0];
        const page = sch?.page?.[0];
        const pcbUuid = boards?.[0]?.pcb?.uuid;
        if (!sch || !page || !pcbUuid) throw new Error("Phase 2 doc missing");

        const schTab = await eda.dmt_EditorControl.openDocument(page.uuid);
        if (schTab) await eda.dmt_EditorControl.waitForDocumentReady(schTab, 30000);
        await eda.sch_Document.waitForAllDocsConsistent({ timeoutMs: 60000 });

        const pcbTab = await eda.dmt_EditorControl.openDocument(pcbUuid);
        if (pcbTab) await eda.dmt_EditorControl.waitForDocumentReady(pcbTab, 30000);
        const impOk = await eda.pcb_Document.importChanges(sch.uuid, true);
        if (!impOk) throw new Error("Phase 2 importChanges failed");

        const layout = {
          // Power ECO Fence (x: 480..1260)
          U1: { x: 800, y: 750 },
          C1: { x: 480, y: 820 },
          C2: { x: 480, y: 660 },
          R3: { x: 520, y: 500 },
          C3: { x: 800, y: 980 },
          R5: { x: 1050, y: 980 },
          R1: { x: 1080, y: 760 },
          R2: { x: 1080, y: 600 },
          C4: { x: 1260, y: 820 },
          C5: { x: 1260, y: 640 },
          // Locked Zone (x: 1820..2340)
          U2: { x: 1820, y: 750 },
          C6: { x: 2020, y: 820 },
          C7: { x: 2020, y: 640 },
          R4: { x: 2180, y: 920 },
          LED1: { x: 2340, y: 920 },
          R6: { x: 2180, y: 740 },
          R7: { x: 2180, y: 580 },
          R8: { x: 2340, y: 660 },
        };

        const comps = (await eda.pcb_PrimitiveComponent.getAll()) || [];
        for (const c of comps) {
          const des = c.getState_Designator();
          if (layout[des]) {
            await eda.pcb_PrimitiveComponent.modify(c.getState_PrimitiveId(), {
              x: layout[des].x,
              y: layout[des].y,
              rotation: 0,
            });
          }
        }

        for (let pass = 0; pass < 3; pass++) {
          const cur = await eda.pcb_Document.getRatlines({ limit: 200 });
          const items = cur?.items || [];
          if (items.length === 0) break;
          for (const r of items) {
            if (!r?.start || !r?.end || !r?.net) continue;
            const x1 = r.start.x, y1 = r.start.y, x2 = r.end.x, y2 = r.end.y;
            if (pass === 2) {
              if (Math.hypot(x2 - x1, y2 - y1) > 0.1) {
                await eda.pcb_PrimitiveLine.create(r.net, 1, x1, y1, x2, y2, 10).catch(() => null);
              }
            } else if (Math.abs(x1 - x2) > 0.1 && Math.abs(y1 - y2) > 0.1) {
              const midX = pass === 0 ? x2 : x1;
              const midY = pass === 0 ? y1 : y2;
              await eda.pcb_PrimitiveLine.create(r.net, 1, x1, y1, midX, midY, 10).catch(() => null);
              await eda.pcb_PrimitiveLine.create(r.net, 1, midX, midY, x2, y2, 10).catch(() => null);
            } else if (Math.abs(x1 - x2) > 0.1 || Math.abs(y1 - y2) > 0.1) {
              await eda.pcb_PrimitiveLine.create(r.net, 1, x1, y1, x2, y2, 10).catch(() => null);
            }
          }
          await new Promise(resolve => eda.sys_Timer.setTimeoutTimer("rw-rat-" + pass + "-" + Math.random(), 800, resolve));
        }
        await eda.pcb_Document.save();
        const ratsPost = await eda.pcb_Document.getRatlines({ limit: 200 });
        return {
          pcbCount: comps.length,
          ratlinesAfterRoute: ratsPost?.total ?? ratsPost?.items?.length ?? 0,
        };
      `,
    });
    if (!res2.ok) throw new Error(`Phase 2 failed: ${JSON.stringify(res2.error)}`);
    pcbStats = res2.value;
  } finally {
    await client.sessionClose(s2, true).catch(() => null);
  }

  rmSync(TARGET_PROJECT_DIR, { recursive: true, force: true });
  mkdirSync(SHOWCASE_DIR, { recursive: true });
  cpSync(tempProjectDir, TARGET_PROJECT_DIR, { recursive: true });
  rmSync(tempProjectDir, { recursive: true, force: true });

  const eschPath = join(TARGET_PROJECT_DIR, "sch", "Schematic1", "P1.esch2");
  const val = await client.formatValidate(eschPath);
  const tw = verifyThreeWayConsistency(TARGET_PROJECT_DIR);
  console.log("Built 24V Real-World Showcase:", {
    targetProjectDir: TARGET_PROJECT_DIR,
    pcbCount: pcbStats.pcbCount,
    ratlinesAfterRoute: pcbStats.ratlinesAfterRoute,
    formatOk: val.value?.ok,
    formatSummary: val.value?.summary,
    threeWay: tw,
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
