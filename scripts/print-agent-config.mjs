import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const MCP_DIST = join(REPO_ROOT, "packages", "mcp-server", "dist", "index.js");
const SKILL_DIR = join(REPO_ROOT, "skills", "pcb-eco-agent");
const LCEDA_BIN =
  process.env.LCEDA_PRO_BIN || "/Applications/嘉立创EDA(专业版).app/Contents/MacOS/LCEDA-Pro";

const stdioConfig = {
  mcpServers: {
    "pcb-eco-agent": {
      command: "node",
      args: [MCP_DIST],
    },
  },
};

const httpConfig = {
  mcpServers: {
    "pcb-eco-agent-http": {
      url: "http://localhost:3180/mcp",
    },
  },
};

const dualMcpConfig = {
  mcpServers: {
    ...(existsSync(LCEDA_BIN)
      ? {
          "lceda-pro": {
            command: LCEDA_BIN,
            args: ["--mcp", "stdio"],
          },
        }
      : {}),
    "pcb-eco-agent": {
      command: "node",
      args: [MCP_DIST],
    },
  },
};

console.log("=== pcb-eco-agent Open Ecosystem Integration Config ===\n");
console.log("1) Install Agent Skill (Claude Code / Codex / Antigravity):");
console.log(`   mkdir -p ~/.agents/skills && ln -sfn "${SKILL_DIR}" ~/.agents/skills/pcb-eco-agent\n`);
console.log("2) Option A — Streamable HTTP MCP (requires `pnpm workbench` on :3180):");
console.log(JSON.stringify(httpConfig, null, 2));
console.log("\n3) Option B — Stdio MCP (local subprocess):");
console.log(JSON.stringify(stdioConfig, null, 2));
console.log("\n4) Dual-MCP Combo (LCEDA-Pro native primitives + pcb-eco-agent ECO/SMT):");
console.log(JSON.stringify(dualMcpConfig, null, 2));
