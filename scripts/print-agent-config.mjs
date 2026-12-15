import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const SKILL_DIR = `${REPO_ROOT}/skills/pcb-eco-agent`;
const CLI_ENTRY = `${REPO_ROOT}/packages/cli/dist/index.js`;

console.log("=== pcb-eco-agent Skill + CLI Setup ===\n");
console.log("1) Install Agent Skill (Claude Code / Codex / Antigravity / Cursor):");
console.log(`   mkdir -p ~/.agents/skills && ln -sfn "${SKILL_DIR}" ~/.agents/skills/pcb-eco-agent\n`);
console.log("2) Key CLI commands for external Agents controlling JLCEDA Pro:");
console.log(`   node "${CLI_ENTRY}" live --inspect --json`);
console.log(`   node "${CLI_ENTRY}" diagnose --live --target smt-costdown`);
console.log(`   node "${CLI_ENTRY}" dfm --project <eprj3-dir> --json`);
console.log(`   node "${CLI_ENTRY}" search --query "10k 0805" --basic --json`);
console.log(`   node "${CLI_ENTRY}" topology --project <eprj3-dir> --json`);
console.log(`   node "${CLI_ENTRY}" verify --live --json`);
console.log(`   node "${CLI_ENTRY}" divider --vout 3.3 --vref 0.6 --json`);
console.log(`   node "${CLI_ENTRY}" eco-l2 --live --candidate C509397 --dry-run`);
console.log(`   node "${CLI_ENTRY}" export-smt --project <eprj3-dir> --out-dir ./smt-pack\n`);
