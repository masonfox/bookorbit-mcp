import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BookOrbitClient } from "./bookorbit-client.js";

/** Fork: personal tools for account reads: notifications, achievements, browse counts, metadata providers and audiobook state (P3; tasks 3.4-3.6 of close-api-gaps). */
export function registerPersonalReadTools(
  server: McpServer,
  client: BookOrbitClient,
): void {
  void server;
  void client;
}
