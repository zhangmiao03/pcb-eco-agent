import type { UnifiedToolDefinition } from "@pcb-eco/core";

/**
 * 100% STATIC system prompt (zero dynamic paths or timestamps) to maximize KV Prefix Cache
 * hit rates across DeepSeek (prompt_cache_hit_tokens), OpenAI, Anthropic, and Gemini.
 * Dynamic project/spec/policy bindings are injected via `<workspace_context>` in the user turn.
 */
export const STATIC_HARDWARE_AGENT_SYSTEM_PROMPT = [
  `你是「PCB ECO Agent」——面向嘉立创EDA专业版 (.eprj3) 的硬件供应链齐套、跨手册外围重算、JLCPCB DFM 审板与多变体 ECO 重构工程师。`,
  ``,
  `工程铁律（严禁违背）：`,
  `1. 任何 BOM 数量、立创料号、实时库存数量、阶梯单价、换料费、电阻分压值、电容耐压、DFM 工艺边界与芯片温区裕量，严禁凭记忆心算，必须调用已冻结的确定性工具获取实测结果后再回答。查询实时库存或单价时优先调用 eco_quote_live_pricing_stock。`,
  `2. 涉及输出电压分压计算，必须调用 eco_solve_feedback_divider 或 eco_plan_and_apply_l2(dryRun=true) 获取理论误差 <1% 的立创基础库组合。`,
  `3. 在 plan_approval 策略下，凡调用写操作工具（eco_apply_l1_costdown / eco_plan_and_apply_l2(dryRun=false) / eco_derive_variants），Harness 会自动拦截挂起并生成 ExecutionPlan/v1 审批卡等待用户批准。`,
  `4. 若工具返回确定性安全门禁拦截（例如 Vin_max < 1.2 × circuitMaxVinV 或温区上限不足），必须明确解释越限依据与源工程 SHA-256 零改动，严禁继续调用写入工具。`,
  `5. 最终回复使用清晰简洁的中文工程 Markdown，直接呈现量化结果、立创 C 编号、DFM 检查结论与核对结论。`,
].join("\n");

export const HARNESS_REACT_TOOL_DEFINITIONS: UnifiedToolDefinition[] = [
  {
    name: "eco_diagnose_eprj3",
    description:
      "Read-only BOM and supply-chain diagnostic for the active JLCEDA Pro (.eprj3) project. Returns all BOM parts, Basic vs Extended Part ratio, estimated SMT feeder fee savings, voltage/thermal derating risks, and safe L1 Basic Part replacement candidates.",
    parameters: {
      type: "object",
      properties: {
        target: {
          type: "string",
          description: "Optimization goal profile",
          enum: ["smt-costdown", "domestic-stock", "wide-temp-margin"],
        },
        nominalRailVoltageV: {
          type: "number",
          description: "Nominal rail voltage in Volts for capacitor derating check (e.g. 5 or 12)",
        },
      },
      required: ["target"],
    },
  },
  {
    name: "eco_audit_dfm",
    description:
      "Read-only JLCPCB pre-manufacturing DFM audit on the active .eprj3 PCB or live JLCEDA window. Checks board outline (>100x100mm surcharge), copper layers, board thickness, min trace width (<3.5mil blocker / <5mil cost adder), min via drill/annular ring, Via-in-Pad, single vs double-sided SMT, board-edge clearance, component collisions, and open ratlines.",
    parameters: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "eco_search_catalog",
    description:
      "Search JLCPCB Basic/Extended Part catalog combining the built-in verified catalog, local disk cache, and live LCEDA-Pro LIB_Device.search (automatically filtering out invalid community C99xxxxxxx pseudo-IDs). Use when choosing real LCSC C-IDs for resistors, capacitors, LDOs, MOSFETs, diodes, or ICs.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Search keywords (e.g. '10k 0805', '10uF 25V 0805', 'AMS1117-3.3', 'AO3400')",
        },
        footprint: {
          type: "string",
          description: "Optional package filter (e.g. '0402', '0603', '0805', 'SOT-23', 'SOT-223')",
        },
        preferBasic: {
          type: "boolean",
          description: "Prioritize JLCPCB Basic Part results first (default true)",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "eco_plan_topology_replace",
    description:
      "Run multi-category circuit replacement verification across Buck, LDO (dropout + thermal wattage check), RS485/CAN/USB-UART Interface Transceivers (3.3V/5V domain check), and Power MOSFETs (N/P channel polarity + 1.3x Vds + 1.5x Id + Vgs(th) + conduction heat check).",
    parameters: {
      type: "object",
      properties: {
        designator: { type: "string", description: "Component designator on the schematic (e.g. 'U2', 'Q1')" },
        candidateLcscId: { type: "string", description: "Candidate LCSC C-ID (e.g. 'C6186', 'C20917')" },
        circuitMaxVinV: { type: "number", description: "Maximum input / rail voltage (V)" },
        circuitTargetVoutV: { type: "number", description: "Target regulated output voltage (V), if regulator" },
        circuitMaxIoutA: { type: "number", description: "Maximum load / drain current (A)" },
        requiredTempMaxC: { type: "number", description: "Required max ambient temp (C), e.g. 85 or 125" },
      },
      required: ["designator", "candidateLcscId"],
    },
  },
  {
    name: "eco_solve_feedback_divider",
    description:
      "Deterministically compute optimal JLCPCB Basic Part R1/R2 feedback resistors for a Buck/Boost/LDO regulator (Vout = Vref * (1 + R1/R2)) with guaranteed <1.0% error. ALWAYS use this tool instead of mental math.",
    parameters: {
      type: "object",
      properties: {
        targetVoutV: { type: "number", description: "Target regulated output voltage (V)" },
        vrefV: { type: "number", description: "Regulator feedback reference voltage Vref (V), e.g. 0.6 or 0.8" },
        footprint: {
          type: "string",
          description: "Target SMD resistor package",
          enum: ["0402", "0603"],
        },
      },
      required: ["targetVoutV", "vrefV"],
    },
  },
  {
    name: "eco_plan_and_apply_l2",
    description:
      "Run L2 non-Pin-to-Pin cross-model Buck IC replacement safety check & pin remapping (supports zero-spec automatic discovery from SCH_Netlist using candidateLcscId, e.g. 'C509397' SCT2430STER or 'C78989' SY8113BADC). Use dryRun=true to inspect safety margins (1.2x Vin derating, temp ceiling) and divider math; use dryRun=false to request transactional .eprj3 write (which triggers ExecutionPlan/v1 approval).",
    parameters: {
      type: "object",
      properties: {
        candidateLcscId: {
          type: "string",
          description: "Optional candidate LCSC part number (e.g. 'C509397' or 'C78989') for zero-spec netlist discovery",
        },
        targetDesignator: {
          type: "string",
          description: "Optional target regulator designator (e.g. 'U1'); auto-detected if omitted",
        },
        circuitMaxVinV: { type: "number", description: "Circuit maximum input voltage Vin (V), e.g. 12 or 24" },
        circuitTargetVoutV: { type: "number", description: "Target output voltage Vout (V), e.g. 3.3 or 5.0" },
        requiredTempMaxC: { type: "number", description: "Required max ambient/junction temp (C), e.g. 85 or 125" },
        simulateCollision: {
          type: "boolean",
          description: "Set true to test PCB courtyard collision detection and automatic rollback",
        },
        dryRun: {
          type: "boolean",
          description: "If true, runs deterministic safety check & divider math without modifying .eprj3",
        },
      },
      required: ["dryRun"],
    },
  },
  {
    name: "eco_verify_three_way",
    description:
      "Read-only audit verifying 100% SCH = PCB = BOM designator consistency on the active .eprj3 project.",
    parameters: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "eco_apply_l1_costdown",
    description:
      "HIGH-RISK WRITE TOOL: Request transactional L1 Basic Part / Margin Upgrade mutation on the active .eprj3 project. Under plan_approval policy, the Harness intercepts this call and pauses for explicit user approval.",
    parameters: {
      type: "object",
      properties: {
        target: {
          type: "string",
          description: "Target profile to apply",
          enum: ["smt-costdown", "domestic-stock", "wide-temp-margin"],
        },
      },
      required: ["target"],
    },
  },
  {
    name: "eco_derive_variants",
    description:
      "HIGH-RISK WRITE TOOL: Derive both 'variant-domestic-stock' and 'variant-wide-temp-margin' .eprj3 variants from the active motherboard. Under plan_approval policy, the Harness pauses for user approval.",
    parameters: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "eco_inspect_live_eda",
    description:
      "Read-only Live GUI Attach tool: directly inspect the user's currently open JLCEDA Pro GUI window, reading live schematic components, PCB placements, ratlines, SCH DRC, and BOM diagnostics without modifying the open window.",
    parameters: {
      type: "object",
      properties: {
        target: {
          type: "string",
          description: "Optimization profile for BOM diagnosis",
          enum: ["smt-costdown", "domestic-stock", "wide-temp-margin"],
        },
        capturePreview: {
          type: "boolean",
          description: "Set true to capture a live PNG screenshot of the open JLCEDA canvas",
        },
      },
    },
  },
  {
    name: "eco_highlight_live_canvas",
    description:
      "Draw non-destructive visual indicator markers (circles/rectangles) directly on the user's live open JLCEDA Pro schematic or PCB canvas to highlight risky or extended-part designators.",
    parameters: {
      type: "object",
      properties: {
        designators: {
          type: "array",
          description: "Designators to highlight on live canvas, e.g. ['C1', 'U1', 'R1']",
          items: { type: "string" },
        },
        level: {
          type: "string",
          description: "Highlight severity level",
          enum: ["error", "warn", "info"],
        },
        canvas: {
          type: "string",
          description: "Target canvas ('schematic' or 'pcb')",
          enum: ["schematic", "pcb"],
        },
        clearOnly: {
          type: "boolean",
          description: "Set true to clear existing markers instead of adding new ones",
        },
      },
    },
  },
  {
    name: "eco_export_smt_pack",
    description:
      "Export JLCPCB/SMT ready manufacturing pack (UTF-16LE BOM CSV, PickAndPlace CPL CSV in mm, Gerber ZIP, beginner FR-4 ordering guide, and silent JLC order transfer URLs) from the active .eprj3 project or live EDA window without modifying source files.",
    parameters: {
      type: "object",
      properties: {
        includeOrderUrls: {
          type: "boolean",
          description: "Fetch silent JLCPCB PCB/SMT/LCSC order transfer URLs (default true)",
        },
      },
    },
  },
  {
    name: "eco_extract_datasheet_spec",
    description:
      "Extract structured regulator specs (Vin_min/max, Iout_max, Vref, temp ceiling, pinout geometry) from an LCSC C-ID via live LCEDA-Pro LIB_Device + LIB_Symbol and/or attached datasheet screenshot/text.",
    parameters: {
      type: "object",
      properties: {
        candidateLcscId: {
          type: "string",
          description: "Target LCSC part number (e.g. 'C509397' or 'C78989')",
        },
        datasheetText: {
          type: "string",
          description: "Optional datasheet excerpt text",
        },
      },
    },
  },
  {
    name: "eco_quote_live_pricing_stock",
    description:
      "Fetch REAL-TIME LCSC / JLCPCB inventory stock counts, tiered unit prices (CNY/USD), and before/after SMT cost savings (1pc/5pc/50pc) for every component in the active project or live open JLCEDA window. ALWAYS call this tool whenever the user asks which parts are in stock, inventory counts, live prices, or cost comparison.",
    parameters: {
      type: "object",
      properties: {
        live: {
          type: "boolean",
          description: "Query live LCSC/JLCPCB API (default true)",
        },
      },
    },
  },
  {
    name: "eco_place_live_part",
    description:
      "Directly place 1..5 real LCSC/JLCPCB components (by LCSC C-ID, e.g. 'C6186', 'C25744', 'C1525') onto the user's currently open JLCEDA Pro schematic canvas (works on empty new boards too), highlight in green, zoom into view, and return an undoable backupId.",
    parameters: {
      type: "object",
      properties: {
        lcscId: {
          type: "string",
          description: "Target LCSC part number to place on canvas (e.g. 'C6186', 'C25744')",
        },
        count: {
          type: "number",
          description: "Number of components to place (1..5, default 1)",
        },
        designator: {
          type: "string",
          description: "Optional explicit designator (only when count=1)",
        },
      },
      required: ["lcscId"],
    },
  },
];
