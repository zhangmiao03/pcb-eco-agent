---
name: pcb-eco-agent
description: >-
  Run supply-chain BOM reconciliation, cross-datasheet peripheral recalculation,
  and transactional local ECO refactoring on JLCEDA Pro (.eprj3) hardware projects.
  Use as a post-design finishing step to convert Extended Library / out-of-stock
  components into JLC Basic Part / in-stock domestic variants with zero locked-zone
  drift and automatic DRC/collision rollback.
---

# pcb-eco-agent Skill

> Status: Phase 0 scaffold — CLI and MCP endpoints are under active implementation.

## Prerequisites

1. JLCEDA Pro Desktop Client `v4.1.118+` running in `HALF_OFFLINE` mode.
2. Target project in `.eprj3` folder format under `SYS_FileSystem.getProjectsPaths()`.

## Planned Workflows

- `pcb-eco diagnose --project <path.eprj3>` — Inspect BOM LCSC IDs, `Basic Part` / `Extended Part` status, and voltage/thermal margin risks.
- `pcb-eco plan --project <path.eprj3> --target <costdown|domestic|wide-temp>` — Generate datasheet-grounded ECO plan with deterministic resistor/capacitor recalculation.
- `pcb-eco apply --project <path.eprj3> --plan <plan.json>` — Execute snapshot-protected schematic refactor, local ECO fence PCB sync, and automatic rollback on DRC or collision failure.
- `eco-bench --provider <vendor> --cases all` — Run reproducible multi-vendor LLM benchmark across the 5 acceptance cases.
