import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BookOrbitClient } from "./bookorbit-client.js";

/**
 * Fork: Book Dock admin tools and the library folder lookup (tasks 5.2-5.4).
 * Schemas live in the book dock section of admin-schema.ts (task 5.1).
 */
export function registerBookDockAdminTools(
  server: McpServer,
  client: BookOrbitClient,
): void {
  void server;
  void client;
}
