import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  BookOrbitError,
  readResponseBody,
  type BookOrbitClient,
} from "./bookorbit-client.js";
import {
  PERSONAL_DESTRUCTIVE_ANNOTATIONS,
  PERSONAL_IDEMPOTENT_WRITE_ANNOTATIONS,
  PERSONAL_OVERWRITE_ANNOTATIONS,
  PERSONAL_READ_ANNOTATIONS,
  PERSONAL_WRITE_ANNOTATIONS,
  okPersonal,
  personalWriteGuard,
  refuseInput,
} from "./personal-tools.js";
import {
  collectionMembershipInputShape,
  createSmartScopeInputShape,
  deleteSmartScopeInputShape,
  getSmartScopeInputShape,
  reorderCollectionsInputShape,
  reorderSmartScopesInputShape,
  updateSmartScopeInputShape,
} from "./personal-shelf-schema.js";
import { errorText, fail, guard } from "./tool-utils.js";

/** Drop undefined entries, so only the fields the caller supplied are sent (the DTOs forbid extras). */
function definedFields(fields: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
}

const CHECK_SCOPES = "check the scope list with list_smart_scopes (or get_smart_scope)";
const DUPLICATE_NAME_NOTE =
  "BookOrbit does not translate a duplicate name (unique per owner) into a clean refusal; " +
  "it fails with a server error, reported as unconfirmed.";

/** IDs that appear more than once, in first-seen order. */
function duplicateIds(ids: readonly number[]): number[] {
  const seen = new Set<number>();
  const dupes = new Set<number>();
  for (const id of ids) (seen.has(id) ? dupes : seen).add(id);
  return [...dupes];
}

/**
 * BookOrbit's smart-scope reorder is not atomic: it commits the rows it could
 * update (scopes you own) and only then answers 403 when the count differs.
 */
const SCOPE_REORDER_PARTIAL_NOTE =
  "If BookOrbit refused because an ID is not a smart scope you own, it still saved the new " +
  "displayOrder of the listed scopes you do own (its smart-scope reorder is not atomic). " +
  "Check the order with list_smart_scopes before trying again.";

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

  server.registerTool(
    "reorder_smart_scopes",
    {
      title: "Reorder smart scopes",
      annotations: PERSONAL_IDEMPOTENT_WRITE_ANNOTATIONS,
      description:
        "WRITE: set the displayOrder of your own smart scopes (POST /smart-scopes/reorder). " +
        "A partial list is allowed: unlisted scopes keep their displayOrder (lists sort by " +
        "displayOrder, then name). IDs must be unique. Not atomic: if any ID is not a scope " +
        "you own, BookOrbit answers 403 but keeps the changes to the scopes you do own. " +
        "Sent once, never retried.",
      inputSchema: reorderSmartScopesInputShape,
    },
    async ({ order }) => {
      const dupes = duplicateIds(order.map((item) => item.scopeId));
      if (dupes.length > 0)
        return refuseInput(
          `Each scopeId may appear once; repeated: ${dupes.join(", ")}.`,
        );
      const body = {
        order: order.map((item) => ({
          id: item.scopeId,
          displayOrder: item.displayOrder,
        })),
      };
      return personalWriteGuard(async () => {
        try {
          const { httpStatus } = await client.adminWrite(
            "/smart-scopes/reorder",
            "POST",
            body,
            "the smart-scope reorder",
          );
          return okPersonal({
            httpStatus,
            reordered: body.order.length,
            order: body.order,
          });
        } catch (error) {
          if (error instanceof BookOrbitError && error.status === 403)
            return fail(`${errorText(error)}\n${SCOPE_REORDER_PARTIAL_NOTE}`);
          throw error;
        }
      }, "check the order with list_smart_scopes");
    },
  );

  server.registerTool(
    "reorder_collections",
    {
      title: "Reorder collections",
      annotations: PERSONAL_IDEMPOTENT_WRITE_ANNOTATIONS,
      description:
        "WRITE: set the displayOrder of your own collections (POST /collections/reorder). " +
        "A partial list is allowed: unlisted collections keep their displayOrder (lists sort " +
        "by displayOrder, then name). IDs must be unique. All or nothing: if any ID is not a " +
        "collection you own, BookOrbit changes none and answers 403. Sent once, never retried.",
      inputSchema: reorderCollectionsInputShape,
    },
    async ({ order }) => {
      const dupes = duplicateIds(order.map((item) => item.collectionId));
      if (dupes.length > 0)
        return refuseInput(
          `Each collectionId may appear once; repeated: ${dupes.join(", ")}.`,
        );
      const body = {
        order: order.map((item) => ({
          id: item.collectionId,
          displayOrder: item.displayOrder,
        })),
      };
      return personalWriteGuard(async () => {
        const { httpStatus } = await client.adminWrite(
          "/collections/reorder",
          "POST",
          body,
          "the collection reorder",
        );
        return okPersonal({
          httpStatus,
          reordered: body.order.length,
          order: body.order,
        });
      }, "check the order with list_collections");
    },
  );

  server.registerTool(
    "get_collection_membership",
    {
      title: "Get collection membership",
      annotations: PERSONAL_READ_ANNOTATIONS,
      description:
        "For 1-50 books, list the collections you own with memberCount: how many of those " +
        "books are in each (POST /collections/membership; memberCount equal to the number of " +
        "IDs means all of them). Counts only books you can see; collections other users own " +
        "are not listed. Read-only, but BookOrbit does not mark the route read-safe, so a " +
        "read-only API key is refused (403 API_KEY_READ_ONLY). An unknown book ID is 404, a " +
        "book in a library you cannot reach is 403. Not retried.",
      inputSchema: collectionMembershipInputShape,
    },
    async ({ bookIds }) =>
      guard(async () => {
        const ids = [...new Set(bookIds)];
        const res = await client.adminRead("/collections/membership", {
          method: "POST",
          body: { bookIds: ids },
        });
        return okPersonal({ bookIds: ids, collections: await readResponseBody(res) });
      }),
  );
}
