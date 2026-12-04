import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  BookOrbitError,
  readResponseBody,
  type BookOrbitClient,
} from "./bookorbit-client.js";
import {
  PERSONAL_DESTRUCTIVE_ANNOTATIONS,
  PERSONAL_OVERWRITE_ANNOTATIONS,
  PERSONAL_OUTPUT_CAP,
  PERSONAL_READ_ANNOTATIONS,
  okPersonal,
  personalError,
  personalReadGuard,
  personalWriteGuard,
} from "./personal-common.js";

/**
 * Fork: personal tools for book-request self-service (P2.1) and request
 * source status (tasks 3.1-3.3 of close-api-gaps). Routes audited against
 * BookOrbit v3.10.0 `server/src/modules/book-request/book-request.controller.ts`
 * and `book-request.service.ts`. Every route here needs `book_request_access`
 * (controller-level `@RequirePermission`); none is `@RequireAppAttest` or
 * interactive-only.
 */

/**
 * BookOrbit's 400 when the transfer finished before it could be stopped
 * (book-request.service.ts `cancelDownload`, v3.10.0; no errorCode). It is
 * raised after `removeAttempt` already detached the download and removed its
 * working files, so unlike other 4xx answers it is not a clean refusal.
 */
function isFinishedBeforeCancel(error: unknown): boolean {
  return (
    error instanceof BookOrbitError &&
    error.status === 400 &&
    /finished before it could be cancelled/i.test(error.message)
  );
}

function finishedBeforeCancelNote(requestId: number): string {
  return (
    "Partial outcome: the download finished before BookOrbit could cancel it, but BookOrbit may already have detached it and removed its working files. " +
    "This cancellation did not reset the request to approved, and the request may still have advanced (for example, been imported). " +
    `Before acting again, check the request with get_book_request (requestId ${requestId}) and, where applicable, the transfer or its staging.`
  );
}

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

/**
 * `REQUEST_LANGUAGE_CODES` in BookOrbit v3.10.0 `packages/types/src/language.ts`:
 * the two-letter values of `ISO_639_2_TO_1` plus `SELF_TRUNCATING_CODES`,
 * de-duplicated and sorted (64 codes). `UpdateBookRequestLanguageDto` checks
 * `@IsIn` against it, and null clears the language.
 */
export const REQUEST_LANGUAGE_CODES = [
  "af", "ar", "bg", "bn", "bo", "bs", "ca", "cs", "cy", "da", "de", "el", "en",
  "eo", "es", "et", "eu", "fa", "fi", "fr", "ga", "gl", "he", "hi", "hr", "hu",
  "hy", "id", "is", "it", "ja", "ka", "ko", "la", "lb", "lt", "lv", "mi", "mk",
  "ms", "mt", "my", "nb", "nl", "nn", "no", "pl", "pt", "ro", "ru", "sk", "sl",
  "sq", "sr", "sv", "sw", "ta", "te", "th", "tr", "uk", "ur", "vi", "zh",
] as const; // prettier-ignore

/** `UpdateBookRequestLanguageDto` (only `language`) plus the route's `:id`. */
export const setBookRequestLanguageInputShape = {
  requestId,
  language: z
    .enum(REQUEST_LANGUAGE_CODES)
    .nullable()
    .describe(
      "Two-letter language code releases must match (e.g. en, de, es), or null to accept any language.",
    ),
};

/** The route's `:id` and `:downloadId`; `RemoveDownloadDto.deleteFiles` is never sent. */
export const cancelBookRequestDownloadInputShape = {
  requestId,
  downloadId: z
    .number()
    .int()
    .positive()
    .describe(
      "The active download attempt's ID: `download.id` on BookOrbit's GET /book-requests/{id} answer.",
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
  // Every row must be a plain record with a usable request ID and, where
  // present, correctly typed outcome fields; anything else uses the fallback.
  const optional = (v: unknown, type: "string" | "boolean") =>
    v === undefined || v === null || typeof v === type;
  const isRecord = (m: unknown): m is Record<string, unknown> =>
    typeof m === "object" && m !== null && !Array.isArray(m);
  const isRow = (m: unknown): m is Record<string, unknown> =>
    isRecord(m) &&
    Number.isInteger(m.id) &&
    (m.id as number) > 0 &&
    optional(m.title, "string");
  const isUpdated = (m: unknown) =>
    isRow(m) && optional(m.status, "string") && optional(m.dismissed, "boolean");
  const isFailed = (m: unknown) =>
    isRow(m) && optional(m.reason, "string") && optional(m.errorCode, "string");
  if (!b.updated.every(isUpdated) || !b.failed.every(isFailed)) return null;
  // `removed` holds bare request IDs (numbers), not items.
  if (
    b.removed !== undefined &&
    !(Array.isArray(b.removed) && b.removed.every((m) => typeof m === "number"))
  )
    return null;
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
    ...(b.removed !== undefined ? { removedIds: b.removed } : {}),
    failedIds: failed.map((f) => f.requestId),
    updated,
    failed,
  };
}

/**
 * The bulk answer as text within `PERSONAL_OUTPUT_CAP`, keeping every per-ID
 * outcome (ID, status and failure reason) whole. When the full answer is too
 * long, the optional titles and the ID lists that repeat `updated`/`failed`
 * are dropped first, with a note, then indentation; only then does the usual
 * cap apply.
 */
function fitBulkOutput(full: Record<string, unknown>): string {
  const fullText = JSON.stringify(full, null, 2);
  if (fullText.length <= PERSONAL_OUTPUT_CAP) return fullText;
  const dropTitle = (items: unknown) =>
    (items as Array<Record<string, unknown>>).map(({ title: _title, ...rest }) => rest);
  const compact = {
    httpStatus: full.httpStatus,
    action: full.action,
    ...(full.removedIds !== undefined ? { removedIds: full.removedIds } : {}),
    updated: dropTitle(full.updated),
    failed: dropTitle(full.failed),
    note: "Titles and the repeated ID lists were omitted to keep every per-ID outcome within the output limit; read a request with get_book_request for its title.",
  };
  const pretty = JSON.stringify(compact, null, 2);
  return pretty.length <= PERSONAL_OUTPUT_CAP ? pretty : JSON.stringify(compact);
}

/** One `BookRequestItem` answer, reduced to the fields these writes change. */
function shapeRequestItem(body: unknown): Record<string, unknown> | null {
  if (typeof body !== "object" || body === null || !("id" in body)) return null;
  const r = body as {
    id: unknown;
    title?: unknown;
    status?: unknown;
    statusReason?: unknown;
    language?: unknown;
    download?: { id?: unknown; status?: unknown; progressPercent?: unknown } | null;
  };
  return {
    requestId: r.id,
    title: r.title ?? null,
    status: r.status ?? null,
    statusReason: r.statusReason ?? null,
    language: r.language ?? null,
    download: r.download
      ? {
          downloadId: r.download.id ?? null,
          status: r.download.status ?? null,
          progressPercent: r.download.progressPercent ?? null,
        }
      : null,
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
        "Needs book_request_access. Not retried after a possibly-applied outcome.",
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
        // The note precedes the raw payload so the output cap cannot cut it.
        if (!shaped)
          return okPersonal({
            httpStatus: result.httpStatus,
            action,
            requestIds: ids,
            note: "BookOrbit's answer did not list updated and failed requests; check each request before acting again.",
            result: result.body,
          });
        return okPersonal(
          fitBulkOutput({
            httpStatus: result.httpStatus,
            action,
            requestIds: ids,
            ...shaped,
          }),
        );
      }, REQUESTS_CHECK);
    },
  );

  server.registerTool(
    "set_book_request_language",
    {
      title: "Set book request language",
      annotations: PERSONAL_OVERWRITE_ANNOTATIONS,
      description:
        "WRITE: Change the language one of your book requests asks for (POST /book-requests/{id}/language with { language }). " +
        "The language is a hard filter on releases: a request asking for the wrong one matches nothing in the right one. null accepts any language. " +
        "Only BookOrbit's request language codes are accepted; a request that is already available (filed) cannot change language, and you must be its requester or able to manage requests. " +
        "Needs book_request_access. Not retried after a possibly-applied outcome.",
      inputSchema: setBookRequestLanguageInputShape,
    },
    async ({ requestId, language }) =>
      personalWriteGuard(async () => {
        const result = await client.adminWrite(
          `/book-requests/${requestId}/language`,
          "POST",
          { language },
          "the request language change",
        );
        return okPersonal({
          httpStatus: result.httpStatus,
          requestId,
          language,
          request: shapeRequestItem(result.body) ?? result.body,
        });
      }, `read the request with get_book_request (requestId ${requestId})`),
  );

  server.registerTool(
    "cancel_book_request_download",
    {
      title: "Cancel a book request download",
      annotations: PERSONAL_DESTRUCTIVE_ANNOTATIONS,
      description:
        "WRITE: Stop one active (queued or downloading) download of a book request and put the request back to approved so another release can be chosen (POST /book-requests/{id}/downloads/{downloadId}/cancel). " +
        "The request itself, its subscribers and its approval stay; use manage_book_requests to cancel the request. " +
        "Cancelling clears the attempt's working files: a direct download's downloaded files are deleted and a client download staged locally has its staging cleared. An external download client keeps its own files (this tool never asks BookOrbit to delete them). Files already imported into the library are untouched. " +
        "downloadId is the request's current download attempt: download.downloadId from get_book_request or list_my_book_requests. " +
        "You must be the requester or able to manage requests. Needs book_request_access. Not retried after a possibly-applied outcome.",
      inputSchema: cancelBookRequestDownloadInputShape,
    },
    async ({ requestId, downloadId }) =>
      personalWriteGuard(async () => {
        let result: { httpStatus: number; body: unknown };
        try {
          result = await client.adminWrite(
            `/book-requests/${requestId}/downloads/${downloadId}/cancel`,
            "POST",
            undefined,
            "the download cancellation",
          );
        } catch (error) {
          if (isFinishedBeforeCancel(error))
            return personalError(error, `\n${finishedBeforeCancelNote(requestId)}`);
          throw error;
        }
        return okPersonal({
          httpStatus: result.httpStatus,
          requestId,
          downloadId,
          request: shapeRequestItem(result.body) ?? result.body,
        });
      }, `read the request with get_book_request (requestId ${requestId}) to see its status and download`),
  );

  server.registerTool(
    "get_book_request_sources",
    {
      title: "Book request source status",
      annotations: PERSONAL_READ_ANNOTATIONS,
      description:
        "Whether BookOrbit has anywhere to search for requested books (GET /book-requests/source-status): { configured, enabled } counts of indexers. " +
        "enabled 0 means automation will never find a release, so a queued request with no source looks the same as one waiting its turn. Counts only; the indexer list itself is admin-only. " +
        "Needs book_request_access (or manage_app_settings).",
      inputSchema: {},
    },
    async () =>
      personalReadGuard(async () => {
        const body = await readResponseBody(
          await client.adminRead("/book-requests/source-status"),
        );
        const enabled =
          typeof body === "object" && body !== null
            ? (body as { enabled?: unknown }).enabled
            : undefined;
        return okPersonal({
          sources: body,
          ...(enabled === 0
            ? {
                note: "No request source is enabled: automatic searching cannot find releases until an admin enables an indexer.",
              }
            : {}),
        });
      }),
  );
}
