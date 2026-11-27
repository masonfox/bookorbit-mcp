import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BookOrbitClient } from "./bookorbit-client.js";

/**
 * Fork: library maintenance admin tools (tasks 6.1-6.4): scans, cover
 * refresh, the metadata-fetch queue, the missing-resources report and
 * write_metadata_to_files. Schemas live in the maintenance section of
 * admin-schema.ts.
 */
export function registerMaintenanceAdminTools(
  server: McpServer,
  client: BookOrbitClient,
): void {
  void server;
  void client;
}
