#!/usr/bin/env node
import { createServer } from "node:http";
import { authNotice, loadConfig, loadHttpConfig } from "./config.js";
import { BookOrbitClient } from "./bookorbit-client.js";
import { BookCache } from "./cache.js";
import { BookService } from "./book-service.js";
import { buildServer } from "./build-server.js";
import { createMcpHttpHandler } from "./http-server.js";
import { loadInboundAuthConfig } from "./config.js";
import { loadAdminToolsFlag } from "./config.js";
// ---- fork: inbound auth ----
import { loadOAuthConfig, loadPathTokenFlag } from "./config.js";
import { createOAuthServer } from "./oauth.js";
// ---- end fork: inbound auth ----

/**
 * HTTP mode: stateless MCP Streamable HTTP on POST /mcp. Configuration comes
 * from the process environment only (no .env loader). One client, cache and
 * service are shared by every request, so logins and text caches are reused.
 */
function main(): void {
  const config = loadConfig();
  const notice = authNotice(config);
  if (notice) console.error(notice);
  const { host, port } = loadHttpConfig();
  const { authToken } = loadInboundAuthConfig();
  // ---- fork: inbound auth ----
  const { publicUrl, redirectUris } = loadOAuthConfig(process.env, authToken);
  const pathToken = loadPathTokenFlag();
  const oauth =
    publicUrl && authToken
      ? createOAuthServer({ publicUrl, secret: authToken, redirectUris })
      : undefined;
  // ---- end fork: inbound auth ----
  // Never log the token itself; only whether inbound auth is on.
  if (authToken) {
    // ---- fork: inbound auth ----
    console.error(
      `bookorbit-mcp: inbound auth enabled for /mcp; ` +
        `${oauth ? `OAuth on for ${publicUrl}` : "OAuth off"}; ` +
        `path token ${pathToken ? "on" : "off"}.`,
    );
    // ---- end fork: inbound auth ----
  } else {
    console.error(
      "bookorbit-mcp: WARNING: /mcp is unauthenticated. Set MCP_AUTH_TOKEN " +
        "before exposing this server beyond a trusted network.",
    );
  }

  const client = new BookOrbitClient(config.client);
  const cache = new BookCache(config.cacheDir);
  const service = new BookService(client, cache);

  const admin = loadAdminToolsFlag();
  if (admin) console.error("bookorbit-mcp: admin tools enabled.");
  const handler = createMcpHttpHandler(() => buildServer(client, service, { admin }), {
    authToken,
    // ---- fork: inbound auth ----
    oauth,
    pathToken,
    // ---- end fork: inbound auth ----
  });
  const server = createServer((req, res) => {
    handler(req, res).catch((err: unknown) => {
      console.error(`MCP HTTP handler failed: ${(err as Error).message}`);
      if (!res.headersSent) res.writeHead(500, { "content-type": "application/json" });
      res.end();
    });
  });
  server.on("error", (err) => {
    console.error(`Fatal: ${err.message}`);
    process.exit(1);
  });
  server.listen(port, host, () => {
    console.error(`bookorbit-mcp server ready (http://${host}:${port}/mcp).`);
  });

  const shutdown = () => {
    server.close(() => process.exit(0));
    server.closeAllConnections();
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

try {
  main();
} catch (err) {
  console.error(`Fatal: ${(err as Error).message}`);
  process.exit(1);
}
