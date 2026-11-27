import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BookOrbitClient } from "./bookorbit-client.js";

/**
 * Fork: book metadata admin tools (tasks 4.2-4.4): update_book_metadata,
 * set_metadata_locks, preview_metadata_refresh, refresh_book_metadata,
 * bulk_edit_metadata and bulk_refresh_metadata. Schemas live in the metadata
 * section of admin-schema.ts (task 4.1).
 */
export function registerMetadataAdminTools(
  server: McpServer,
  client: BookOrbitClient,
): void {
  void server;
  void client;
}
