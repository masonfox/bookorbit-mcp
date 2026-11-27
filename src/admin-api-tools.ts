import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BookOrbitClient } from "./bookorbit-client.js";

/**
 * Fork: generic API escape hatch tools (task 7.3): list_api_routes, api_get
 * and api_write, guarded by the route catalog in admin-routes.ts (task 7.2).
 * Schemas live in the api escape hatch section of admin-schema.ts.
 */
export function registerApiAdminTools(server: McpServer, client: BookOrbitClient): void {
  void server;
  void client;
}
