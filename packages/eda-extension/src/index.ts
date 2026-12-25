/**
 * Minimal ambient declaration for JLCEDA Pro Extension runtime (`eda`).
 * Core BOM/L2/CLI/Harness logic remains outside the extension in `@pcb-eco/*`.
 */
declare const eda: {
  sys_IFrame?: {
    openIFrame?: (
      htmlFileName: string,
      width?: number,
      height?: number,
      id?: string,
      props?: {
        title?: string;
        minimizeButton?: boolean;
        maximizeButton?: boolean;
        grayscaleMask?: boolean;
        minimizeStyle?: "collapsed" | "constricted";
        x?: number;
        y?: number;
      },
    ) => Promise<boolean>;
    modifyIFrame?: (
      id: string,
      props: {
        x?: number;
        y?: number;
        width?: number;
        height?: number;
        title?: string;
      },
    ) => Promise<boolean>;
    closeIFrame?: (id?: string) => Promise<boolean>;
  };
  sys_Dialog?: {
    showInformationMessage?: (message: string, title?: string) => void | Promise<void>;
  };
  sch_SelectControl?: {
    getAllSelectedPrimitives?: () => Promise<Array<Record<string, unknown>>>;
  };
  pcb_SelectControl?: {
    getAllSelectedPrimitives?: () => Promise<Array<Record<string, unknown>>>;
  };
  dmt_EditorControl?: {
    removeIndicatorMarkers?: (tabId?: string) => Promise<boolean>;
    activateDocument?: (tabId: string) => Promise<boolean>;
    openPcb3DPreview?: () => Promise<boolean | string | undefined>;
    openDocument?: (uuid: string) => Promise<string | undefined>;
    waitForDocumentReady?: (tabId: string, timeoutMs?: number) => Promise<boolean>;
    createSplitScreen?: (
      splitScreenType: "horizontal" | "vertical",
      tabId: string,
    ) => Promise<{ sourceSplitScreenId?: string; newSplitScreenId?: string } | undefined>;
    mergeAllDocumentFromSplitScreen?: () => Promise<boolean>;
    getSplitScreenTree?: () => Promise<unknown>;
    getTabsBySplitScreenId?: (splitScreenId: string) => Promise<Array<{ tabId?: string; documentType?: number }>>;
  };
  dmt_SelectControl?: {
    getCurrentDocumentInfo?: () => Promise<{ tabId?: string } | undefined>;
  };
  dmt_Schematic?: {
    getAllSchematicsInfo?: () => Promise<Array<{ page?: Array<{ uuid: string; name?: string }> }>>;
  };
  dmt_Board?: {
    getAllBoardsInfo?: () => Promise<Array<{ pcb?: { uuid: string; name?: string } }>>;
  };
  pcb_ManufactureData?: {
    getSmtComponentsOrderUrl?: () => Promise<string | undefined>;
    placeSmtComponentsOrder?: (interactive?: boolean, ignoreWarning?: boolean) => Promise<boolean>;
  };
  sch_ManufactureData?: {
    getSmtComponentsOrderUrl?: () => Promise<string | undefined>;
  };
  sys_Window?: {
    open?: (url: string) => void | Promise<void>;
    getViewportSize?: () => { width: number; height: number };
  };
};

const PANEL_ID = "pcb-eco-agent-panel";
const PANEL_HTML = "/iframe/index.html";
const SELECTION_STORAGE_KEY = "pcb_eco_selected";
const PANEL_RECT_STORAGE_KEY = "pcb_eco_panel_rect";

function extractDesignator(primitive: Record<string, unknown> | undefined): string | undefined {
  if (!primitive) return undefined;
  const getter = primitive.getState_Designator;
  if (typeof getter === "function") {
    try {
      const val = (getter as () => unknown).call(primitive);
      if (typeof val === "string" && val.trim()) return val.trim();
    } catch {
      // ignore non-component primitives
    }
  }
  const direct = primitive.designator;
  if (typeof direct === "string" && direct.trim()) return direct.trim();
  return undefined;
}

function saveSelectedDesignators(designators: string[]): void {
  try {
    const store = (globalThis as { localStorage?: Storage }).localStorage;
    if (!store) return;
    if (designators.length === 0) {
      store.removeItem(SELECTION_STORAGE_KEY);
    } else {
      store.setItem(
        SELECTION_STORAGE_KEY,
        JSON.stringify({ designators, ts: Date.now() }),
      );
    }
  } catch {
    // ignore storage errors in restricted environments
  }
}

async function openPanelDialog(): Promise<void> {
  const vp = eda.sys_Window?.getViewportSize?.();
  const width = 420;
  const height = vp?.height ? Math.max(520, Math.min(760, vp.height - 96)) : 680;
  const x = vp?.width ? Math.max(16, vp.width - width - 16) : 16;
  const y = 64;
  try {
    const store = (globalThis as { localStorage?: Storage }).localStorage;
    store?.setItem(PANEL_RECT_STORAGE_KEY, JSON.stringify({ x, y, width, height }));
  } catch {
    // ignore storage errors
  }

  await eda.sys_IFrame?.openIFrame?.(PANEL_HTML, width, height, PANEL_ID, {
    title: "PCB ECO Agent · 供应链齐套与改图助手",
    minimizeButton: true,
    maximizeButton: true,
    minimizeStyle: "constricted",
    grayscaleMask: false,
    x,
    y,
  });
}

export function activate(_status?: string, _arg?: string): void {
  // No background polling needed on startup
}

export async function openAgentPanel(): Promise<void> {
  saveSelectedDesignators([]);
  await openPanelDialog();
}

export async function inspectSelectedOnCanvas(): Promise<void> {
  const seen = new Set<string>();
  const sources = [
    await eda.sch_SelectControl?.getAllSelectedPrimitives?.().catch(() => []),
    await eda.pcb_SelectControl?.getAllSelectedPrimitives?.().catch(() => []),
  ];
  for (const list of sources) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const des = extractDesignator(item);
      if (des) seen.add(des);
    }
  }
  saveSelectedDesignators([...seen]);
  await eda.sys_IFrame?.closeIFrame?.(PANEL_ID).catch(() => false);
  await openPanelDialog();
}

function collectSplitTreeInfo(tree: unknown): { leafCount: number; tabIds: string[]; splitIds: string[] } {
  const tabIds = new Set<string>();
  const splitIds: string[] = [];
  let leafCount = 0;

  const walk = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    const obj = node as {
      id?: string;
      tabs?: Array<{ tabId?: string; documentType?: number }>;
      children?: unknown[];
    };
    if (typeof obj.id === "string" && obj.id) splitIds.push(obj.id);
    if (Array.isArray(obj.tabs)) {
      for (const t of obj.tabs) {
        const isDesignDoc = t?.documentType === undefined || t.documentType === 1 || t.documentType === 3;
        if (t && typeof t.tabId === "string" && t.tabId && isDesignDoc) tabIds.add(t.tabId);
      }
    }
    if (Array.isArray(obj.children) && obj.children.length > 0) {
      obj.children.forEach(walk);
    } else if (typeof obj.id === "string" || Array.isArray(obj.tabs)) {
      leafCount++;
    }
  };

  walk(tree);
  return { leafCount, tabIds: [...tabIds], splitIds };
}

export async function clearEcoMarkers(): Promise<void> {
  const prevDoc = await eda.dmt_SelectControl?.getCurrentDocumentInfo?.().catch(() => undefined);
  const tree = await eda.dmt_EditorControl?.getSplitScreenTree?.().catch(() => null);
  const { tabIds, splitIds } = collectSplitTreeInfo(tree);
  const allTabIds = new Set<string>(tabIds);
  if (allTabIds.size === 0 && splitIds.length > 0) {
    for (const sid of splitIds) {
      const tabs = (await eda.dmt_EditorControl?.getTabsBySplitScreenId?.(sid).catch(() => [])) || [];
      for (const t of tabs) {
        const isDesignDoc = t?.documentType === undefined || t.documentType === 1 || t.documentType === 3;
        if (t?.tabId && isDesignDoc) allTabIds.add(t.tabId);
      }
    }
  }
  try {
    for (const tid of allTabIds) {
      await eda.dmt_EditorControl?.activateDocument?.(tid).catch(() => false);
      await eda.dmt_EditorControl?.removeIndicatorMarkers?.(tid).catch(() => false);
    }
    await eda.dmt_EditorControl?.removeIndicatorMarkers?.().catch(() => false);
  } finally {
    if (prevDoc?.tabId) {
      await eda.dmt_EditorControl?.activateDocument?.(prevDoc.tabId).catch(() => false);
    }
  }
}

export async function openJlcSmtOrder(): Promise<void> {
  const url =
    (await eda.pcb_ManufactureData?.getSmtComponentsOrderUrl?.().catch(() => undefined)) ||
    (await eda.sch_ManufactureData?.getSmtComponentsOrderUrl?.().catch(() => undefined));
  if (typeof url === "string" && url.startsWith("http")) {
    await eda.sys_Window?.open?.(url);
    return;
  }
  const placed = await eda.pcb_ManufactureData?.placeSmtComponentsOrder?.(true).catch(() => false);
  if (!placed) {
    await eda.sys_Dialog?.showInformationMessage?.(
      "请先打开带有有效 BOM/PCB 的嘉立创工程，然后再触发 SMT 核价下单。",
      "PCB ECO Agent",
    );
  }
}

export async function openPcb3dView(): Promise<void> {
  await eda.dmt_EditorControl?.openPcb3DPreview?.().catch(() => false);
}

export async function toggleSplitCompare(): Promise<void> {
  const tree = await eda.dmt_EditorControl?.getSplitScreenTree?.().catch(() => null);
  const { leafCount } = collectSplitTreeInfo(tree);
  if (leafCount > 1) {
    await eda.dmt_EditorControl?.mergeAllDocumentFromSplitScreen?.().catch(() => false);
    return;
  }
  const schs = (await eda.dmt_Schematic?.getAllSchematicsInfo?.().catch(() => [])) || [];
  const boards = (await eda.dmt_Board?.getAllBoardsInfo?.().catch(() => [])) || [];
  const schPage = schs[0]?.page?.[0];
  const pcb = boards.find((b) => b.pcb?.uuid)?.pcb;
  if (!schPage?.uuid || !pcb?.uuid) {
    await eda.sys_Dialog?.showInformationMessage?.(
      "需要同时包含原理图和 PCB 的工程才能启用左右分屏对照。",
      "PCB ECO Agent",
    );
    return;
  }
  const schTab = await eda.dmt_EditorControl?.openDocument?.(schPage.uuid).catch(() => undefined);
  if (schTab) await eda.dmt_EditorControl?.waitForDocumentReady?.(schTab, 12000).catch(() => false);
  const pcbTab = await eda.dmt_EditorControl?.openDocument?.(pcb.uuid).catch(() => undefined);
  if (pcbTab) {
    await eda.dmt_EditorControl?.waitForDocumentReady?.(pcbTab, 12000).catch(() => false);
    await eda.dmt_EditorControl?.createSplitScreen?.("horizontal", pcbTab).catch(() => undefined);
  }
}

export function aboutPcbEcoAgent(): void {
  eda.sys_Dialog?.showInformationMessage?.(
    [
      "PCB ECO Agent v0.2.0（嘉立创EDA AI 生态热身赛）",
      "定位：开箱支持离线原生 BOM 扫描/位号定位/高亮/分屏/3D/下单，连接本地 :3180 服务可解锁完整 AI 对话、实时库存与 L1/L2 当面改图。",
      "",
      "进阶 AI 模式使用步骤：",
      "1. 在「高级 (A) → 扩展管理器... → 配置」中勾选「允许外部交互」",
      "2. 在开源仓库根目录运行：pnpm workbench（监听 http://localhost:3180）",
    ].join("\n"),
    "关于 PCB ECO Agent",
  );
}
