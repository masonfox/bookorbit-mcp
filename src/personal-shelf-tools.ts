import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { readResponseBody, type BookOrbitClient } from "./bookorbit-client.js";
import {
  PERSONAL_DESTRUCTIVE_ANNOTATIONS,
  PERSONAL_OVERWRITE_ANNOTATIONS,
  PERSONAL_READ_ANNOTATIONS,
  PERSONAL_WRITE_ANNOTATIONS,
  okPersonal,
  personalWriteGuard,
  refuseInput,
} from "./personal-tools.js";
import {
  createSmartScopeInputShape,
  deleteSmartScopeInputShape,
  getSmartScopeInputShape,
  updateSmartScopeInputShape,
} from "./personal-shelf-schema.js";
import { guard } from "./tool-utils.js";

/** Drop undefined entries, so only the fields the caller supplied are sent (the DTOs forbid extras). */
function definedFields(fields: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
}

const CHECK_SCOPES = "check the scope list with list_smart_scopes (or get_smart_scope)";
const DUPLICATE_NAME_NOTE =
  "BookOrbit does not translate a duplicate name (unique per owner) into a clean refusal; " +
  "it fails with a server error, reported as unconfirmed.";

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

  server.registerTool(
    "create_smart_scope",
    {
      title: "Create smart scope",
      annotations: PERSONAL_WRITE_ANNOTATIONS,
      description:
        "WRITE: create a smart scope (a saved dynamic filter) owned by you (POST /smart-scopes). " +
        "filter and defaultSort use the query_books grammar; BookOrbit validates the rule " +
        "again. Returns the created scope (scopeId, bookCount). " +
        DUPLICATE_NAME_NOTE +
        " Sent once, never retried.",
      inputSchema: createSmartScopeInputShape,
    },
    async (input) =>
      personalWriteGuard(async () => {
        const { httpStatus, body } = await client.adminWrite(
          "/smart-scopes",
          "POST",
          definedFields(input),
          "the smart-scope creation",
        );
        const scopeId = (body as { id?: unknown } | null)?.id ?? null;
        return okPersonal({ httpStatus, scopeId, scope: body });
      }, CHECK_SCOPES),
  );

  server.registerTool(
    "update_smart_scope",
    {
      title: "Update smart scope",
      annotations: PERSONAL_OVERWRITE_ANNOTATIONS,
      description:
        "WRITE: change a smart scope's name, icon, filter, defaultSort, isPublic, syncToKobo " +
        "or coverAspectRatio (PATCH /smart-scopes/{id}); omitted fields are kept, filter null " +
        "clears the rule. Only the owner or a superuser may change it (otherwise 403). " +
        "syncToKobo here sets the owner's flag; it does not subscribe you to someone else's " +
        "shared scope. Pass at least one field. Returns the updated scope with bookCount. " +
        "Sent once, never retried.",
      inputSchema: updateSmartScopeInputShape,
    },
    async ({ scopeId, ...fields }) => {
      const body = definedFields(fields);
      if (Object.keys(body).length === 0)
        return refuseInput(
          "Pass at least one of name, icon, filter, defaultSort, isPublic, syncToKobo or coverAspectRatio.",
        );
      return personalWriteGuard(async () => {
        const res = await client.adminWrite(
          `/smart-scopes/${scopeId}`,
          "PATCH",
          body,
          "the smart-scope update",
        );
        return okPersonal({ httpStatus: res.httpStatus, scopeId, scope: res.body });
      }, `check the scope with get_smart_scope (scopeId ${scopeId})`);
    },
  );

  server.registerTool(
    "delete_smart_scope",
    {
      title: "Delete smart scope",
      annotations: PERSONAL_DESTRUCTIVE_ANNOTATIONS,
      description:
        "WRITE: delete a smart scope (DELETE /smart-scopes/{id}). Only the owner or a " +
        "superuser may delete it (otherwise 403); other users' Kobo subscriptions to it go " +
        "too. The books themselves are untouched. Irreversible. Sent once, never retried.",
      inputSchema: deleteSmartScopeInputShape,
    },
    async ({ scopeId }) =>
      personalWriteGuard(async () => {
        const { httpStatus } = await client.adminWrite(
          `/smart-scopes/${scopeId}`,
          "DELETE",
          undefined,
          "the smart-scope deletion",
        );
        return okPersonal({ httpStatus, deleted: true, scopeId });
      }, CHECK_SCOPES),
  );
}
