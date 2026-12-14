#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createPcbEcoMcpServer, MCP_SERVER_NAME, MCP_SERVER_VERSION } from "./server.js";

export { createPcbEcoMcpServer, MCP_SERVER_NAME, MCP_SERVER_VERSION } from "./server.js";

export async function startStdioMcpServer(): Promise<void> {
  const server = createPcbEcoMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`[${MCP_SERVER_NAME}] MCP stdio server v${MCP_SERVER_VERSION} ready`);
}

const isEntrypoint =
  process.argv[1]?.endsWith("index.js") || process.argv[1]?.endsWith("pcb-eco-mcp");

if (isEntrypoint) {
  startStdioMcpServer().catch((err) => {
    console.error(`[${MCP_SERVER_NAME}] fatal error:`, err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
