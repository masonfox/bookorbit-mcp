import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BookOrbitClient } from "./bookorbit-client.js";
import { registerPersonalRequestTools } from "./personal-request-tools.js";
import { registerPersonalAnnotationTools } from "./personal-annotation-tools.js";
import { registerPersonalReadingTools } from "./personal-reading-tools.js";
import { registerPersonalShelfTools } from "./personal-shelf-tools.js";
import { registerPersonalReadTools } from "./personal-read-tools.js";

/**
 * Fork: default-mode personal tools (openspec change close-api-gaps). Per-user
 * writes and reads on the configured user's own data: book-request
 * self-service, annotation/bookmark writes, reading-record writes, shelf
 * organization and account reads. Registered in every configuration (not
 * gated by BOOKORBIT_ADMIN_TOOLS). Each group lives in its own file; this
 * module wires them up; the conventions they share live in
 * `personal-common.ts`.
 *
 * Requests go through the fork's generic client primitives
 * (`client.adminRead` / `client.adminWrite`, see bookorbit-client.ts's fork
 * block): despite the name they are plain authenticated requests; writes are
 * not resent after an outcome that may have been applied.
 */

/** Register every personal tool group, in a fixed order. */
export function registerPersonalTools(server: McpServer, client: BookOrbitClient): void {
  registerPersonalRequestTools(server, client);
  registerPersonalAnnotationTools(server, client);
  registerPersonalReadingTools(server, client);
  registerPersonalShelfTools(server, client);
  registerPersonalReadTools(server, client);
}
