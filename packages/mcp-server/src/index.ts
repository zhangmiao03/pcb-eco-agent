#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { handleMcpHttpRequest, startHttpMcpServer } from "./http-transport.js";
import { createPcbEcoMcpServer, MCP_SERVER_NAME, MCP_SERVER_VERSION } from "./server.js";

export { handleMcpHttpRequest, startHttpMcpServer } from "./http-transport.js";
export { createPcbEcoMcpServer, MCP_SERVER_NAME, MCP_SERVER_VERSION } from "./server.js";

export async function startStdioMcpServer(): Promise<void> {
  const server = createPcbEcoMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`[${MCP_SERVER_NAME}] MCP stdio server v${MCP_SERVER_VERSION} ready`);
}

function parseCliArgs(argv: string[]): { http: boolean; host: string; port: number } {
  let http = false;
  let host = "127.0.0.1";
  let port = 3181;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--http") http = true;
    else if (arg === "--host" && argv[i + 1]) host = argv[++i];
    else if (arg === "--port" && argv[i + 1]) {
      const p = Number(argv[++i]);
      if (Number.isFinite(p) && p > 0) port = p;
    }
  }
  return { http, host, port };
}

function checkIsEntrypoint(): boolean {
  const arg1 = process.argv[1];
  if (!arg1) return false;
  try {
    return realpathSync(resolve(arg1)) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
}

if (checkIsEntrypoint()) {
  const opts = parseCliArgs(process.argv.slice(2));
  const boot = opts.http ? startHttpMcpServer({ host: opts.host, port: opts.port }) : startStdioMcpServer();
  boot.catch((err) => {
    console.error(`[${MCP_SERVER_NAME}] fatal error:`, err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
