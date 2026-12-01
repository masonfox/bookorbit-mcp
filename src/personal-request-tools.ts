import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { BookOrbitClient } from "./bookorbit-client.js";
import {
  PERSONAL_DESTRUCTIVE_ANNOTATIONS,
  okPersonal,
  personalWriteGuard,
} from "./personal-tools.js";

/**
 * Fork: personal tools for book-request self-service (P2.1) and request
 * source status (tasks 3.1-3.3 of close-api-gaps). Routes audited against
 * BookOrbit v3.10.0 `server/src/modules/book-request/book-request.controller.ts`
 * and `book-request.service.ts`. Every route here needs `book_request_access`
 * (controller-level `@RequirePermission`); none is `@RequireAppAttest` or
 * interactive-only.
 */

// ---- input shapes ----

/** `BOOK_REQUEST_BULK_LIMIT` in BookOrbit v3.10.0 `packages/types/src/book-request.ts`. */
export const BOOK_REQUEST_BULK_LIMIT = 100;

/** The bulk self-service actions: `POST /book-requests/{action}` with `BulkBookRequestsDto`. */
export const BOOK_REQUEST_BULK_ACTIONS = [
  "cancel",
  "dismiss",
  "restore",
  "leave",
] as const;
export type BookRequestBulkAction = (typeof BOOK_REQUEST_BULK_ACTIONS)[number];

const requestId = z
  .number()
  .int()
  .positive()
  .describe("A book request ID from list_my_book_requests or request_book.");

/** `BulkBookRequestsDto.ids`: non-empty, at most BOOK_REQUEST_BULK_LIMIT, integers >= 1. */
export const manageBookRequestsInputShape = {
  action: z
    .enum(BOOK_REQUEST_BULK_ACTIONS)
    .describe(
      "cancel: withdraw requests that are pending, approved, searching, grabbed, downloading, importing, needs_review or failed. dismiss: hide settled requests (rejected, cancelled, available, failed) from your own list. restore: un-hide dismissed requests. leave: stop following a request somebody else made.",
    ),
  requestIds: z
    .array(requestId)
    .min(1)
    .max(BOOK_REQUEST_BULK_LIMIT)
    .describe(
      `1-${BOOK_REQUEST_BULK_LIMIT} request IDs from list_my_book_requests; duplicates are dropped before sending.`,
    ),
};

// ---- output shaping ----

type BulkFailure = {
  id?: unknown;
  title?: unknown;
  reason?: unknown;
  errorCode?: unknown;
};
type BulkItem = { id?: unknown; title?: unknown; status?: unknown; dismissed?: unknown };

/** BookOrbit's `BookRequestBulkResult`, reduced to what a caller needs per ID. */
function shapeBulkResult(body: unknown): Record<string, unknown> | null {
  if (typeof body !== "object" || body === null) return null;
  const b = body as { updated?: unknown; failed?: unknown; removed?: unknown };
  if (!Array.isArray(b.updated) || !Array.isArray(b.failed)) return null;
  const updated = (b.updated as BulkItem[]).map((r) => ({
    requestId: r.id ?? null,
    title: r.title ?? null,
    status: r.status ?? null,
    dismissed: r.dismissed ?? null,
  }));
  const failed = (b.failed as BulkFailure[]).map((f) => ({
    requestId: f.id ?? null,
    title: f.title ?? null,
    reason: f.reason ?? null,
    errorCode: f.errorCode ?? null,
  }));
  return {
    updatedIds: updated.map((u) => u.requestId),
    ...(Array.isArray(b.removed) ? { removedIds: b.removed } : {}),
    failedIds: failed.map((f) => f.requestId),
    updated,
    failed,
  };
}

const REQUESTS_CHECK =
  "list your requests with list_my_book_requests (view hidden for dismissed ones) or read one with get_book_request";

export function registerPersonalRequestTools(
  server: McpServer,
  client: BookOrbitClient,
): void {
  server.registerTool(
    "manage_book_requests",
    {
      title: "Cancel, hide, restore or leave book requests",
      annotations: PERSONAL_DESTRUCTIVE_ANNOTATIONS,
      description:
        `WRITE: Apply one action to 1-${BOOK_REQUEST_BULK_LIMIT} of your book requests (POST /book-requests/{action} with { ids }). ` +
        "cancel withdraws requests you made (or may manage) that are still open; where the request's download client always deletes a transfer's data with it, that download's files go too, exactly as cancelling it in BookOrbit would. " +
        "dismiss hides settled requests from your own list only; restore un-hides them; leave stops following a request somebody else made (not your own: cancel or dismiss that instead). " +
        "Not atomic: BookOrbit applies each ID in turn and reports every one as updated, removed (leave) or failed with a reason; nothing is rolled back. " +
        "Needs book_request_access. Never retried automatically.",
      inputSchema: manageBookRequestsInputShape,
    },
    async ({ action, requestIds }) => {
      const ids = [...new Set(requestIds)];
      return personalWriteGuard(async () => {
        const result = await client.adminWrite(
          `/book-requests/${action}`,
          "POST",
          { ids },
          `the bulk ${action} of book requests`,
        );
        const shaped = shapeBulkResult(result.body);
        return okPersonal({
          httpStatus: result.httpStatus,
          action,
          requestIds: ids,
          ...(shaped ?? {
            result: result.body,
            note: "BookOrbit's answer did not list updated and failed requests; check each request before acting again.",
          }),
        });
      }, REQUESTS_CHECK);
    },
  );
}
