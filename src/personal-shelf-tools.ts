import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { readResponseBody, type BookOrbitClient } from "./bookorbit-client.js";
import { PERSONAL_READ_ANNOTATIONS, okPersonal } from "./personal-tools.js";
import { getSmartScopeInputShape } from "./personal-shelf-schema.js";
import { guard } from "./tool-utils.js";

/** Fork: personal tools for smart-scope management and collection ordering/membership (P2.5) (tasks 6.1-6.4 of close-api-gaps). */
export function registerPersonalShelfTools(
  server: McpServer,
  client: BookOrbitClient,
): void {
  server.registerTool(
    "get_smart_scope",
    {
      title: "Get smart scope",
      annotations: PERSONAL_READ_ANNOTATIONS,
      description:
        "Read one smart scope's definition (GET /smart-scopes/{id}): name, icon, isPublic, " +
        "filter (the saved query_books rule; null matches no books), defaultSort, " +
        "coverAspectRatio, syncToKobo, displayOrder, isOwner and koboSyncEnabled (for a " +
        "shared scope, whether you subscribed it to your Kobo). Readable when you own the " +
        "scope, it is public, or you are a superuser. No book list; use " +
        "get_smart_scope_books for the matching books.",
      inputSchema: getSmartScopeInputShape,
    },
    async ({ scopeId }) =>
      guard(async () => {
        const res = await client.adminRead(`/smart-scopes/${scopeId}`);
        return okPersonal({ scope: await readResponseBody(res) });
      }),
  );
}
