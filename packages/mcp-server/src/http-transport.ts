import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createPcbEcoMcpServer, MCP_SERVER_NAME, MCP_SERVER_VERSION } from "./server.js";

function setMcpCorsHeaders(res: ServerResponse): void {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,DELETE,OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Accept, Mcp-Session-Id, Last-Event-ID, Authorization",
  );
  res.setHeader("Access-Control-Expose-Headers", "Mcp-Session-Id");
}

/**
 * Stateless Streamable HTTP handler for the pcb-eco-agent MCP server (`/mcp`).
 * Each HTTP request gets an isolated server + transport lifecycle so concurrent
 * external agents (Claude Code, Codex, Antigravity, JLC Agent) never collide.
 */
export async function handleMcpHttpRequest(
  req: IncomingMessage,
  res: ServerResponse,
  parsedBody?: unknown,
): Promise<void> {
  setMcpCorsHeaders(res);

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  const server = createPcbEcoMcpServer();
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  let closed = false;
  const cleanup = () => {
    if (closed) return;
    closed = true;
    void Promise.allSettled([transport.close(), server.close()]);
  };

  res.once("close", cleanup);

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, parsedBody);
  } catch (err) {
    cleanup();
    if (!res.headersSent) {
      const message = err instanceof Error ? err.message : String(err);
      res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          error: { code: -32603, message },
          id: null,
        }),
      );
    }
  }
}

export async function startHttpMcpServer(options: {
  host?: string;
  port?: number;
} = {}): Promise<{ host: string; port: number; close: () => Promise<void> }> {
  const host = options.host ?? "127.0.0.1";
  const port = options.port ?? 3181;

  const httpServer = createServer(async (req, res) => {
    const pathname = new URL(req.url ?? "/", `http://${host}:${port}`).pathname;
    if (pathname === "/mcp" || pathname === "/") {
      await handleMcpHttpRequest(req, res);
      return;
    }
    res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: "Not Found", hint: "Connect Streamable HTTP MCP client to /mcp" }));
  });

  await new Promise<void>((resolveReady) => {
    httpServer.listen(port, host, () => resolveReady());
  });

  console.error(`[${MCP_SERVER_NAME}] MCP HTTP server v${MCP_SERVER_VERSION} listening at http://${host}:${port}/mcp`);
  return {
    host,
    port,
    close: () =>
      new Promise<void>((resolveClose, rejectClose) => {
        httpServer.close((err) => (err ? rejectClose(err) : resolveClose()));
      }),
  };
}
