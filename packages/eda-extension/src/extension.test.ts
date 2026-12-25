import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

describe("JLCEDA Pro companion extension (.eext)", () => {
  it("packages valid extension.json, IIFE dist/index.js, logo PNG, and .eext archive", () => {
    const extJson = JSON.parse(readFileSync(join(PKG_ROOT, "extension.json"), "utf8")) as {
      name: string;
      uuid: string;
      version: string;
      headerMenus: Record<string, Array<{ menuItems?: Array<{ registerFn?: string }> }>>;
    };
    expect(extJson.uuid).toMatch(/^[a-z0-9]{32}$/);

    const eextPath = join(PKG_ROOT, "build", "dist", `${extJson.name}_v${extJson.version}.eext`);
    expect(existsSync(eextPath)).toBe(true);
    expect(statSync(eextPath).size).toBeGreaterThan(500);

    const pngBuf = readFileSync(join(PKG_ROOT, "images", "logo.png"));
    expect([...pngBuf.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);

    const entries = execFileSync("/usr/bin/unzip", ["-Z1", eextPath], { encoding: "utf8" })
      .trim()
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    expect(entries).toContain("extension.json");
    expect(entries).toContain("dist/index.js");
    expect(entries).toContain("iframe/index.html");
    expect(entries).toContain("images/logo.png");
    expect(entries.some((e) => e.startsWith("src/"))).toBe(false);
    expect(entries).not.toContain("package.json");

    const iframeHtml = readFileSync(join(PKG_ROOT, "iframe", "index.html"), "utf8");
    expect(iframeHtml).toContain("/api/v1/embed-assets");
    expect(iframeHtml).toContain("scanNativeBoard");
    expect(iframeHtml).toContain("离线原生模式");
    expect(iframeHtml).not.toContain('createElement("iframe")');

    // Store compliance check: zero phone numbers or personal secrets inside packaged readme/json
    const readme = readFileSync(join(PKG_ROOT, "README.md"), "utf8");
    expect(readme).not.toMatch(/1[3-9]\d{9}/);
    expect(readme).not.toMatch(/sk-[a-zA-Z0-9]{16,}/);
  });

  it("exposes all registerFn handlers via edaEsbuildExportName and drives SYS_IFrame + SelectControl", async () => {
    const extJson = JSON.parse(readFileSync(join(PKG_ROOT, "extension.json"), "utf8")) as {
      headerMenus: Record<string, Array<{ menuItems?: Array<{ registerFn?: string }> }>>;
    };
    const registerFns = new Set<string>();
    for (const group of Object.values(extJson.headerMenus)) {
      for (const top of group) {
        for (const item of top.menuItems ?? []) {
          if (item.registerFn) registerFns.add(item.registerFn);
        }
      }
    }

    const iifeCode = readFileSync(join(PKG_ROOT, "dist", "index.js"), "utf8");
    const openCalls: Array<unknown[]> = [];
    const closeCalls: string[] = [];
    const clearedTabs: Array<string | undefined> = [];
    let splitCreated = false;
    let splitMerged = false;
    let splitTreeState: unknown = {
      id: "split-1",
      tabs: [{ tabId: "tab-sch1" }, { tabId: "tab-pcb1" }],
      children: [],
    };
    const store = new Map<string, string>();

    const context = vm.createContext({
      localStorage: {
        setItem: (k: string, v: string) => store.set(k, v),
        getItem: (k: string) => store.get(k) ?? null,
        removeItem: (k: string) => store.delete(k),
      },
      eda: {
        sys_IFrame: {
          openIFrame: async (...args: unknown[]) => {
            openCalls.push(args);
            return true;
          },
          closeIFrame: async (id: string) => {
            closeCalls.push(id);
            return true;
          },
        },
        sch_SelectControl: {
          getAllSelectedPrimitives: async () => [{ getState_Designator: () => "U1" }],
        },
        pcb_SelectControl: {
          getAllSelectedPrimitives: async () => [],
        },
        dmt_EditorControl: {
          removeIndicatorMarkers: async (tabId?: string) => {
            clearedTabs.push(tabId);
            return true;
          },
          openPcb3DPreview: async () => true,
          openDocument: async (uuid: string) => `tab-${uuid}`,
          waitForDocumentReady: async () => true,
          createSplitScreen: async () => {
            splitCreated = true;
            return { sourceSplitScreenId: "s1", newSplitScreenId: "s2" };
          },
          mergeAllDocumentFromSplitScreen: async () => {
            splitMerged = true;
            return true;
          },
          getSplitScreenTree: async () => splitTreeState,
        },
        dmt_Schematic: {
          getAllSchematicsInfo: async () => [{ page: [{ uuid: "sch1", name: "P1" }] }],
        },
        dmt_Board: {
          getAllBoardsInfo: async () => [{ pcb: { uuid: "pcb1", name: "PCB1" } }],
        },
        pcb_ManufactureData: {
          getSmtComponentsOrderUrl: async () => "https://jlcpcb.com/smt-order-demo",
        },
        sys_Window: {
          open: async () => {},
          getViewportSize: () => ({ width: 1440, height: 900 }),
        },
        sys_Dialog: {
          showInformationMessage: () => {},
        },
      },
    });

    vm.runInContext(iifeCode, context);
    const exported = (context as Record<string, Record<string, (...a: unknown[]) => unknown>>)
      .edaEsbuildExportName;
    expect(exported).toBeTruthy();

    for (const fn of registerFns) {
      expect(typeof exported[fn]).toBe("function");
    }

    await exported.inspectSelectedOnCanvas();
    expect(closeCalls).toEqual(["pcb-eco-agent-panel"]);
    expect(openCalls.length).toBe(1);
    expect(openCalls[0][0]).toBe("/iframe/index.html");
    expect((openCalls[0][4] as { x?: number }).x).toBe(1004);
    expect(JSON.parse(store.get("pcb_eco_panel_rect") ?? "{}").x).toBe(1004);

    const saved = JSON.parse(store.get("pcb_eco_selected") ?? "{}") as { designators?: string[] };
    expect(saved.designators).toEqual(["U1"]);

    await exported.clearEcoMarkers();
    expect(clearedTabs).toContain("tab-sch1");
    expect(clearedTabs).toContain("tab-pcb1");
    await expect(exported.openJlcSmtOrder()).resolves.toBeUndefined();
    await expect(exported.openPcb3dView()).resolves.toBeUndefined();
    // Single-pane JLCEDA tree ({ id, tabs, children: [] }) must trigger createSplitScreen, NOT merge!
    await exported.toggleSplitCompare();
    expect(splitCreated).toBe(true);
    expect(splitMerged).toBe(false);
    // Multi-pane tree must trigger mergeAllDocumentFromSplitScreen
    splitTreeState = { id: "root", children: [{ id: "s1", tabs: [] }, { id: "s2", tabs: [] }] };
    await exported.toggleSplitCompare();
    expect(splitMerged).toBe(true);
  });
});
