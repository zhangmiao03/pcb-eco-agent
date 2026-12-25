export interface EmbedInitialQuery {
  embedMode: boolean;
  autoAttach: boolean;
  selected: string;
}

declare global {
  interface Window {
    __PCB_ECO_API_BASE__?: string;
    __PCB_ECO_INITIAL_QUERY__?: Partial<EmbedInitialQuery>;
    eda?: {
      sys_IFrame?: {
        modifyIFrame?: (
          id: string,
          props: { x?: number; y?: number; width?: number; height?: number; title?: string },
        ) => Promise<boolean>;
      };
      sys_Window?: {
        open?: (url: string) => void | Promise<void>;
        getViewportSize?: () => { width: number; height: number };
      };
      sch_Event?: {
        addMouseEventListener?: (
          id: string,
          eventType: "all" | string,
          callFn: (eventType: string) => void | Promise<void>,
          onlyOnce?: boolean,
        ) => void;
        removeEventListener?: (id: string) => void | Promise<boolean>;
      };
      pcb_Event?: {
        addMouseEventListener?: (
          id: string,
          eventType: "all" | string,
          callFn: (eventType: string) => void | Promise<void>,
          onlyOnce?: boolean,
        ) => void;
        addCrossProbeSelectEventListener?: (
          id: string,
          callFn: (props: unknown) => void | Promise<void>,
        ) => void;
        addRealTimeDrcResultEventListener?: (
          id: string,
          eventType: "all" | string,
          callFn: (eventType: unknown, props: unknown) => void | Promise<void>,
        ) => void;
        removeEventListener?: (id: string) => void | Promise<boolean>;
      };
      dmt_Event?: {
        addEditorTabEventListener?: (
          id: string,
          eventType: "all" | "toggle" | string,
          callFn: (eventType: string, props: unknown) => void | Promise<void>,
          onlyOnce?: boolean,
        ) => void;
        removeEventListener?: (id: string) => void | Promise<boolean>;
      };
      dmt_Project?: {
        getCurrentProjectInfo?: () => Promise<{
          uuid?: string;
          friendlyName?: string;
          name?: string;
        } | null>;
      };
      dmt_SelectControl?: {
        getCurrentDocumentInfo?: () => Promise<{
          documentType?: number;
          uuid?: string;
          tabId?: string;
        } | null>;
      };
      sch_SelectControl?: {
        getAllSelectedPrimitives?: () => Promise<Array<Record<string, unknown>>>;
      };
      pcb_SelectControl?: {
        getAllSelectedPrimitives?: () => Promise<Array<Record<string, unknown>>>;
      };
    };
  }
}

export function getApiBase(): string {
  const raw = typeof window !== "undefined" ? window.__PCB_ECO_API_BASE__ : undefined;
  return raw ? raw.replace(/\/+$/, "") : "";
}

export function apiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const base = getApiBase();
  if (!base) return path;
  return `${base}${path.startsWith("/") ? path : `/${path}`}`;
}

export function getInitialEmbedQuery(): EmbedInitialQuery {
  const injected =
    typeof window !== "undefined" ? window.__PCB_ECO_INITIAL_QUERY__ : undefined;
  const sp = new URLSearchParams(typeof window !== "undefined" ? window.location.search : "");
  return {
    embedMode: injected?.embedMode ?? sp.get("embed") === "eda",
    autoAttach: injected?.autoAttach ?? sp.get("autoAttach") === "1",
    selected: (injected?.selected ?? sp.get("selected") ?? "").trim(),
  };
}
