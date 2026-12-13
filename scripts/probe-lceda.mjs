#!/usr/bin/env node
import { readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { LcedaCliClient } from "../packages/eda-bridge/dist/index.js";

function findFilesByExts(dir, exts, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) findFilesByExts(full, exts, out);
    else if (exts.some((ext) => name.endsWith(ext))) out.push(full);
  }
  return out;
}

async function main() {
  const client = new LcedaCliClient();
  const keepProject = process.argv.includes("--keep");
  console.log("[1/7] Executable:", client.executable);

  const doc = await client.doctor();
  if (!doc.ok || !doc.value?.connected) {
    throw new Error(`JLCEDA Pro bridge not connected: ${JSON.stringify(doc)}`);
  }
  const mode = await client.modeQuery();
  console.log("[2/7] Bridge connected:", {
    bridgeVersion: doc.value.bridgeVersion,
    versionMatch: doc.value.versionMatch,
    mode: mode.value?.mode,
  });

  const opened = await client.open({ headless: true });
  if (!opened.ok || !opened.value?.sessionId) {
    throw new Error(`Failed to open headless session: ${JSON.stringify(opened)}`);
  }
  const sessionId = opened.value.sessionId;
  console.log("[3/7] Opened isolated headless session:", sessionId);

  const probeSlug = `pcb-eco-probe-${Date.now()}`;
  let probeProjectDir = null;

  try {
    const res = await client.invoke({
      sessionId,
      timeoutMs: 90_000,
      args: { probeSlug },
      code: `
        const { probeSlug } = __CLI__.args;
        const projectsPaths = await eda.sys_FileSystem.getProjectsPaths();

        // 1. Verify LIB_Device Tier-1 lookup (C6186 LDO + 0402 resistors)
        const devLdo = await eda.lib_Device.getByLcscIds("C6186");
        const devR10k = await eda.lib_Device.getByLcscIds("C25744");
        const devR1k = await eda.lib_Device.getByLcscIds("C11702");
        if (!devR10k || !devR1k) {
          throw new Error("LIB_Device lookup failed for test resistors");
        }

        // 2. Create isolated .eprj3 folder project + linked Schematic/PCB board pair
        const projectUuid = await eda.dmt_Project.createProject(
          probeSlug,
          probeSlug,
          undefined,
          undefined,
          "pcb-eco-agent automated Phase-0 eprj3 write/replace/tx/validate probe",
          undefined,
          "eprj3"
        );
        await eda.dmt_Project.waitForReady(projectUuid, 30000);
        await eda.dmt_Project.openProject(projectUuid);
        await eda.dmt_Project.waitForReady(projectUuid, 30000);

        let schematics = [];
        for (let attempt = 0; attempt < 15; attempt++) {
          schematics = (await eda.dmt_Schematic.getAllSchematicsInfo()) || [];
          if (schematics.length > 0 && schematics[0]?.page?.length > 0) break;
          await new Promise((resolve) =>
            eda.sys_Timer.setTimeoutTimer("probe-wait-" + attempt + "-" + Math.random(), 500, resolve)
          );
        }
        const boards = await eda.dmt_Board.getAllBoardsInfo();
        const sch = schematics[0];
        const page = sch?.page?.[0];
        if (!sch || !page) {
          throw new Error("No schematic page found after waiting: " + JSON.stringify(schematics));
        }
        const identity = {
          projectId: projectUuid,
          schematicName: sch.name,
          pageName: page.name,
        };

        // 3. Add R1 (10k 0402) via Source API
        const addRes = await eda.sch_SourcePrimitiveComponent.add({
          ...identity,
          libraryUuid: devR10k.libraryUuid,
          name: devR10k.name,
          x: 200,
          y: 200,
          designator: "R1",
        });
        if (!addRes.ok) throw new Error("add failed: " + JSON.stringify(addRes.error));

        const primitiveId = addRes.value.primitiveId;
        const pinGeom = await eda.sch_SourcePin.getGeometry({ ...identity, primitiveId });

        // 4. Replace R1 with 1k 0402 via Source API (L1 1:1 replacement test)
        const repRes = await eda.sch_SourcePrimitiveComponent.replace({
          ...identity,
          primitiveId,
          libraryUuid: devR1k.libraryUuid,
          name: devR1k.name,
        });
        if (!repRes.ok) throw new Error("replace failed: " + JSON.stringify(repRes.error));

        // 5. Wait for disk persistence barrier & read back via Source get
        const persisted = await eda.sch_SourceDocument.waitForPersistReady({
          projectId: projectUuid,
          timeoutMs: 30000,
        });
        if (!persisted.ok) throw new Error("persist failed: " + JSON.stringify(persisted.error));

        const afterGet = await eda.sch_SourcePrimitiveComponent.get({
          ...identity,
          designator: "R1",
        });

        // 6. Open linked PCB document, test silent importChanges + CommandGroup rollback + DRC
        const pcbUuid = boards?.[0]?.pcb?.uuid;
        let pcbCheck = null;
        if (pcbUuid) {
          const tabId = await eda.dmt_EditorControl.openDocument(pcbUuid);
          if (tabId) {
            await eda.dmt_EditorControl.waitForDocumentReady(tabId, 30000);
          }
          const imported = await eda.pcb_Document.importChanges(sch.uuid, true);
          await eda.pcb_Document.save();
          const compsAfterImport = await eda.pcb_PrimitiveComponent.getAll();

          // Verify transactional rollbackCommandGroup
          const tx = await eda.pcb_Document.beginCommandGroup("probe-rollback-test");
          const moved = compsAfterImport?.[0]
            ? await eda.pcb_PrimitiveComponent.modify(compsAfterImport[0].getState_PrimitiveId(), { x: 9999, y: 9999 })
            : null;
          const rolledBack = await eda.pcb_Document.rollbackCommandGroup(tx.groupId);
          const compsAfterRollback = await eda.pcb_PrimitiveComponent.getAll();
          const drcDetailed = await eda.pcb_Drc.checkDetailed().catch((e) => ({ error: String(e) }));

          pcbCheck = {
            pcbUuid,
            imported,
            componentCountAfterImport: compsAfterImport?.length ?? 0,
            xBeforeRollback: compsAfterImport?.[0]?.getState_X?.(),
            modifiedDuringTx: !!moved,
            rolledBack,
            xAfterRollback: compsAfterRollback?.[0]?.getState_X?.(),
            drcDetailedOk: !drcDetailed?.error,
          };
        }

        return {
          projectsPaths,
          projectUuid,
          identity,
          ldoPartClass: devLdo?.otherProperty?.["JLCPCB Part Class"],
          ldoDatasheet: devLdo?.otherProperty?.["Datasheet"],
          addedPrimitiveId: primitiveId,
          pinCount: Array.isArray(pinGeom?.value?.pins) ? pinGeom.value.pins.length : pinGeom?.value,
          replacedTo: devR1k.name,
          replaceResult: repRes.value,
          persisted: persisted.value,
          readBack: afterGet?.value,
          pcbCheck,
        };
      `,
    });

    if (!res.ok) {
      throw new Error(`Probe invoke failed: ${JSON.stringify(res.error)}`);
    }
    console.log("[4/7] Source API + PCB importChanges + rollbackCommandGroup OK:");
    console.log(JSON.stringify(res.value, null, 2));

    // 7. Locate persisted .esch2/.epcb2 on disk and run `format validate`
    const projectRoot = res.value.projectsPaths?.[0];
    const validatedFiles = [];
    if (projectRoot) {
      const candidateDirs = readdirSync(projectRoot)
        .filter((d) => d.includes(probeSlug))
        .map((d) => join(projectRoot, d));
      probeProjectDir = candidateDirs[0] ?? null;
      for (const dir of candidateDirs) {
        const files = findFilesByExts(dir, [".esch2", ".epcb2"]);
        for (const f of files) {
          const val = await client.formatValidate(f);
          validatedFiles.push({
            file: f,
            cliOk: val.ok,
            formatOk: val.value?.ok,
            summary: val.value?.summary,
          });
        }
      }
    }
    console.log("[5/7] format validate results:", JSON.stringify(validatedFiles, null, 2));
  } finally {
    const closed = await client.sessionClose(sessionId, true);
    console.log("[6/7] Destroyed headless probe session:", closed.ok);
    if (!keepProject && probeProjectDir) {
      rmSync(probeProjectDir, { recursive: true, force: true });
      console.log("[7/7] Cleaned up temporary probe project dir:", probeProjectDir);
    }
  }
}

main().catch((err) => {
  console.error("PROBE FAILED:", err);
  process.exit(1);
});
