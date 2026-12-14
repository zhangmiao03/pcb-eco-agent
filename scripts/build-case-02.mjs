#!/usr/bin/env node
import { cpSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { LcedaCliClient } from "../packages/eda-bridge/dist/index.js";

const CASE_DIR = resolve("benchmarks/cases/case-02-power-non-p2p-eco");
const TARGET_PROJECT_DIR = join(CASE_DIR, "project");
const SPEC_FILE = join(CASE_DIR, "eco-spec.json");

async function main() {
  const client = new LcedaCliClient();
  const opened = await client.open({ headless: true });
  if (!opened.ok || !opened.value?.sessionId) {
    throw new Error(`Failed to open headless session: ${JSON.stringify(opened)}`);
  }
  const sessionId = opened.value.sessionId;
  const slug = `case-02-power-eco-${Date.now()}`;
  let tempProjectDir = null;

  try {
    const res = await client.invoke({
      sessionId,
      timeoutMs: 120_000,
      args: { slug },
      code: `
        const { slug } = __CLI__.args;
        const projectsPaths = await eda.sys_FileSystem.getProjectsPaths();

        // Fetch all devices needed for Case 02 (12V -> 3.3V TPS54331DR Buck + locked peripherals)
        const cids = ["C9865", "C78989", "C25819", "C22809", "C25803", "C15850", "C14663", "C21189", "C6186", "C2286", "C21190"];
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
          "Case 02: 12V->3.3V TPS54331DR Buck Regulator Board for L2 Non-Pin-to-Pin ECO",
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
          await new Promise(r => eda.sys_Timer.setTimeoutTimer("c2-w-" + i + "-" + Math.random(), 500, r));
        }
        const boards = await eda.dmt_Board.getAllBoardsInfo();
        const sch = schematics[0];
        const page = sch?.page?.[0];
        if (!sch || !page) throw new Error("Schematic page missing");

        const identity = { projectId: projectUuid, schematicName: sch.name, pageName: page.name };

        // Helper: place component and attach net labels to its pins using exact getGeometry()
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

            const wRes = await eda.sch_SourcePrimitiveWire.add({
              ...identity,
              line: [[pin.x, pin.y], [ex, ey]],
              net,
            });
            if (!wRes.ok) throw new Error("wire failed " + cfg.designator + "." + pin.pinNumber + ": " + JSON.stringify(wRes.error));
            const lRes = await eda.sch_SourcePrimitiveAttribute.addNetLabel({
              ...identity,
              net,
              x: ex,
              y: ey,
            });
            if (!lRes.ok) throw new Error("netLabel failed " + cfg.designator + "." + pin.pinNumber + ": " + JSON.stringify(lRes.error));
          }
          return { designator: cfg.designator, primitiveId: pid, pins };
        };

        // Temporarily inspect SY8113BADC pin geometry too (place then remove) so eco-spec.json has 100% exact pins
        const tmpSy = await eda.sch_SourcePrimitiveComponent.add({
          ...identity,
          libraryUuid: devs["C78989"].libraryUuid,
          name: devs["C78989"].name,
          x: 900,
          y: 900,
          designator: "UTMP",
        });
        const syGeom = await eda.sch_SourcePin.getGeometry({ ...identity, primitiveId: tmpSy.value.primitiveId });
        const syPins = (syGeom?.value?.pins || syGeom?.value || []).map(p => ({
          pinNumber: String(p.pinNumber),
          pinName: String(p.pinName),
          side: p.side,
        }));
        await eda.sch_SourcePrimitiveComponent.remove({ ...identity, primitiveId: tmpSy.value.primitiveId, withWires: true });

        // Place U1 (TPS54331DR) and discover its real pins first, then wire by canonical pin names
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

        const mapU1Net = (pinName, pinNumber) => {
          const up = String(pinName || "").trim().toUpperCase();
          if (up === "BOOT" || up === "BS" || pinNumber === "1") return "BST_NODE";
          if (up === "VIN" || up === "IN" || pinNumber === "2") return "+12V_IN";
          if (up === "VSENSE" || up === "FB" || pinNumber === "5") return "BUCK_FB";
          if (up === "EN" || pinNumber === "3") return "BUCK_EN";
          if (up === "GND" || pinNumber === "7") return "GND";
          if (up === "PH" || up === "SW" || up === "LX" || pinNumber === "8") return "SW_NODE";
          return null;
        };

        const u1ExistingPinNets = {};
        for (const pin of u1Pins) {
          const net = mapU1Net(pin.pinName, String(pin.pinNumber));
          if (!net) continue;
          u1ExistingPinNets[String(pin.pinNumber)] = net;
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

        // Place Buck peripheral components (R1=47k top FB, R2=15k bottom FB -> 0.8*(1+47/15)=3.307V)
        await placeAndLabel({ designator: "R1", lcscId: "C25819", x: 520, y: 340, pinNets: { "1": "+3V3_OUT", "2": "BUCK_FB" } });
        await placeAndLabel({ designator: "R2", lcscId: "C22809", x: 520, y: 260, pinNets: { "1": "BUCK_FB", "2": "GND" } });
        await placeAndLabel({ designator: "R3", lcscId: "C25803", x: 160, y: 220, pinNets: { "1": "+12V_IN", "2": "BUCK_EN" } });
        await placeAndLabel({ designator: "C1", lcscId: "C15850", x: 160, y: 340, pinNets: { "1": "+12V_IN", "2": "GND" } });
        await placeAndLabel({ designator: "C2", lcscId: "C14663", x: 380, y: 420, pinNets: { "1": "BST_NODE", "2": "SW_NODE" } });
        await placeAndLabel({ designator: "C3", lcscId: "C15850", x: 640, y: 300, pinNets: { "1": "+3V3_OUT", "2": "GND" } });
        await placeAndLabel({ designator: "R5", lcscId: "C21189", x: 460, y: 420, pinNets: { "1": "SW_NODE", "2": "+3V3_OUT" } });

        // Place Locked Peripherals outside Power ECO Fence
        await placeAndLabel({ designator: "U2", lcscId: "C6186", x: 760, y: 150, pinNets: { "1": "GND", "2": "+3V3_AUX", "3": "+12V_IN" } });
        await placeAndLabel({ designator: "R4", lcscId: "C21190", x: 880, y: 150, pinNets: { "1": "+3V3_OUT", "2": "LED_A" } });
        await placeAndLabel({ designator: "LED1", lcscId: "C2286", x: 960, y: 150, pinNets: { "1": "GND", "2": "LED_A" } });

        const persisted = await eda.sch_SourceDocument.waitForPersistReady({ projectId: projectUuid, timeoutMs: 60000 });
        if (!persisted.ok) throw new Error("persist failed: " + JSON.stringify(persisted.error));

        // Sync to PCB and arrange neatly with a clear Power ECO Fence vs Locked Peripheral Zone
        const pcbUuid = boards?.[0]?.pcb?.uuid;
        let pcbCount = 0;
        let ratlinesBeforeRoute = 0;
        let ratlinesAfterRoute = 0;
        if (pcbUuid) {
          const tabId = await eda.dmt_EditorControl.openDocument(pcbUuid);
          if (tabId) await eda.dmt_EditorControl.waitForDocumentReady(tabId, 30000);
          await eda.pcb_Document.importChanges(sch.uuid, true);

          const layout = {
            // Inside Power ECO Fence (x: 400..1200, y: 400..1100)
            U1: { x: 800, y: 750 },
            C1: { x: 520, y: 750 },
            R3: { x: 520, y: 580 },
            C2: { x: 800, y: 980 },
            R5: { x: 1050, y: 980 },
            R1: { x: 1080, y: 760 },
            R2: { x: 1080, y: 600 },
            C3: { x: 1220, y: 760 },
            // Locked Peripherals far outside fence (x: 1800..2200)
            U2: { x: 1850, y: 750 },
            R4: { x: 2050, y: 620 },
            LED1: { x: 2050, y: 820 },
          };

          const comps = (await eda.pcb_PrimitiveComponent.getAll()) || [];
          pcbCount = comps.length;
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

          // Route baseline Manhattan copper traces on Top Layer (layer=1, matching SMD pads)
          const ratsPre = await eda.pcb_Document.getRatlines({ limit: 200 });
          ratlinesBeforeRoute = ratsPre?.total ?? ratsPre?.items?.length ?? 0;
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
            await new Promise(resolve => eda.sys_Timer.setTimeoutTimer("rat-w-" + pass + "-" + Math.random(), 800, resolve));
          }
          await eda.pcb_Document.save();
          const ratsPost = await eda.pcb_Document.getRatlines({ limit: 200 });
          ratlinesAfterRoute = ratsPost?.total ?? ratsPost?.items?.length ?? 0;
        }

        return {
          projectsPaths,
          pcbCount,
          ratlinesBeforeRoute,
          ratlinesAfterRoute,
          u1Pins: u1Pins.map(p => ({ pinNumber: String(p.pinNumber), pinName: String(p.pinName), side: p.side })),
          u1ExistingPinNets,
          syPins,
        };
      `,
    });

    if (!res.ok) throw new Error(`Build Case 02 invoke failed: ${JSON.stringify(res.error)}`);
    console.log("Built Case 02 in EDA:", JSON.stringify({
      pcbCount: res.value.pcbCount,
      ratlinesBeforeRoute: res.value.ratlinesBeforeRoute,
      ratlinesAfterRoute: res.value.ratlinesAfterRoute,
      u1Pins: res.value.u1Pins,
      syPins: res.value.syPins,
      u1ExistingPinNets: res.value.u1ExistingPinNets,
    }, null, 2));

    const projectRoot = res.value.projectsPaths[0];
    const matchDir = readdirSync(projectRoot).find((d) => d.includes(slug));
    if (!matchDir) throw new Error(`Could not locate created Case 02 dir matching ${slug}`);
    tempProjectDir = join(projectRoot, matchDir);

    rmSync(TARGET_PROJECT_DIR, { recursive: true, force: true });
    mkdirSync(CASE_DIR, { recursive: true });
    cpSync(tempProjectDir, TARGET_PROJECT_DIR, { recursive: true });

    const eschPath = join(TARGET_PROJECT_DIR, "sch", "Schematic1", "P1.esch2");
    const val = await client.formatValidate(eschPath);
    console.log("Case 02 P1.esch2 format validate:", { cliOk: val.ok, formatOk: val.value?.ok, summary: val.value?.summary });

    // Save structured L2 ECO spec grounded in real pin geometry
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
      existingPinNets: res.value.u1ExistingPinNets,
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
        pins: res.value.u1Pins.map((p) => ({
          pinNumber: p.pinNumber,
          pinName: p.pinName,
          role: p.pinName,
        })),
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
        pins: res.value.syPins.map((p) => ({
          pinNumber: p.pinNumber,
          pinName: p.pinName,
          role: p.pinName,
        })),
      },
      lockedDesignators: ["U2", "LED1", "R4", "C1", "C2", "C3", "R3", "R5"],
    };
    writeFileSync(SPEC_FILE, JSON.stringify(ecoSpec, null, 2) + "\n", "utf8");
    console.log("Saved Case 02 eco-spec:", SPEC_FILE);
  } finally {
    await client.sessionClose(sessionId, true);
    if (tempProjectDir) rmSync(tempProjectDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("BUILD CASE 02 FAILED:", err);
  process.exit(1);
});
