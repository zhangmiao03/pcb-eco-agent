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
    removeIndicatorMarkers?: (ids?: string[], tabId?: string) => Promise<boolean>;
    openPcb3DPreview?: () => Promise<boolean>;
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
  };
};

const PANEL_ID = "pcb-eco-agent-panel";
const PANEL_HTML = "/iframe/index.html";
const SELECTION_STORAGE_KEY = "pcb_eco_selected";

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
  await eda.sys_IFrame?.openIFrame?.(PANEL_HTML, 410, 680, PANEL_ID, {
    title: "PCB ECO Agent · 供应链齐套与改图助手",
    minimizeButton: true,
    maximizeButton: true,
    minimizeStyle: "constricted",
    grayscaleMask: false,
  });
  await eda.sys_IFrame
    ?.modifyIFrame?.(PANEL_ID, {
      x: 99999,
      y: 64,
    })
    .catch(() => false);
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

export async function clearEcoMarkers(): Promise<void> {
  await eda.dmt_EditorControl?.removeIndicatorMarkers?.().catch(() => false);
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

export function aboutPcbEcoAgent(): void {
  eda.sys_Dialog?.showInformationMessage?.(
    [
      "PCB ECO Agent v0.1.3（嘉立创EDA AI 生态热身赛）",
      "定位：极薄伴侣侧栏外壳，底层 100% 驱动本地 :3180 Harness 与 LCEDA-Pro CLI。",
      "",
      "使用前提：",
      "1. 在终端运行：pnpm workbench（监听 http://localhost:3180）",
      "2. 在「高级 (A) → 扩展管理器... → 配置」中勾选本插件的「允许外部交互」与「显示在顶部菜单」",
    ].join("\n"),
    "关于 PCB ECO Agent",
  );
}
