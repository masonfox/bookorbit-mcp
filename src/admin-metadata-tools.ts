import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  BookOrbitError,
  readResponseBody,
  type BookOrbitClient,
} from "./bookorbit-client.js";
import {
  ADMIN_DESTRUCTIVE_ANNOTATIONS,
  ADMIN_EXTERNAL_READ_ANNOTATIONS,
  ADMIN_OVERWRITE_ANNOTATIONS,
  adminWriteGuard,
  okCapped,
  withOpenWorld,
} from "./admin-tools.js";
import {
  MAX_BULK_EDIT_BOOK_IDS,
  MAX_BULK_REFRESH_BOOK_IDS,
  bulkEditMetadataInputShape,
  bulkRefreshMetadataInputShape,
  metadataBookIdInputShape,
  setMetadataLocksInputShape,
  updateBookMetadataInputShape,
} from "./admin-schema.js";
import { collectSseEvents } from "./admin-sse.js";
import { fail, guard } from "./tool-utils.js";

/**
 * Fork: book metadata admin tools (tasks 4.2-4.4): update_book_metadata,
 * set_metadata_locks, preview_metadata_refresh, refresh_book_metadata,
 * bulk_edit_metadata and bulk_refresh_metadata. Schemas live in the metadata
 * section of admin-schema.ts (task 4.1). Routes audited against BookOrbit v3.10.0
 * `server/src/modules/book/book.controller.ts`.
 */

/** BookOrbit's `BULK_RUN_ID_HEADER` and `BULK_RUN_MAX_UNFINISHED` (v3.10.0). */
const BULK_RUN_ID_HEADER = "X-Bulk-Run-Id";
const BULK_RUN_MAX_UNFINISHED = 10;

/**
 * How long `bulk_refresh_metadata` waits for the response header and first
 * event before disconnecting (design decision 6). Mutable so tests can shorten it.
 */
export const metadataStreamTiming = { bulkRefreshBudgetMs: 30_000 };

const JOBS_CHECK =
  "check BookOrbit's Jobs page for a new book metadata refresh run (or the books with get_book)";

export function registerMetadataAdminTools(
  server: McpServer,
  client: BookOrbitClient,
): void {
  server.registerTool(
    "update_book_metadata",
    {
      title: "Update book metadata",
      annotations: ADMIN_OVERWRITE_ANNOTATIONS,
      description:
        "WRITE: Change one book's metadata for every user (PATCH /books/{bookId}/metadata). Only the fields given change; null clears a nullable field and list fields (authors, genres, tags) replace the whole list. " +
        "Locked fields are silently ignored: BookOrbit keeps their value and reports no error, so read the result (or get_book) to confirm, and use set_metadata_locks to unlock first. " +
        "Fields beyond the typed ones pass through for BookOrbit to validate (it rejects unknown keys with a 400). " +
        "syncFileWrite: true waits for the file write. Needs library_edit_metadata. Never retried automatically.",
      inputSchema: updateBookMetadataInputShape,
    },
    async ({ bookId, metadata, syncFileWrite }) => {
      if (Object.keys(metadata).length === 0)
        return fail(
          "metadata is empty: give at least one field to change. Nothing was sent.",
        );
      return adminWriteGuard(async () => {
        const path = `/books/${bookId}/metadata${syncFileWrite ? "?syncFileWrite=true" : ""}`;
        const result = await client.adminWrite(
          path,
          "PATCH",
          metadata,
          "the metadata update",
        );
        return okCapped({
          httpStatus: result.httpStatus,
          bookId,
          result: result.body,
          note: "Locked fields keep their old value without an error; compare the result with the fields you sent.",
        });
      }, `read the book with get_book (bookId ${bookId}) to see whether the change landed`);
    },
  );

  server.registerTool(
    "set_metadata_locks",
    {
      title: "Set metadata locks",
      annotations: ADMIN_OVERWRITE_ANNOTATIONS,
      description:
        "WRITE: Replace one book's metadata lock set (PATCH /books/{bookId}/metadata-locks). The list replaces the whole lock set: fields left out become unlocked, and an empty list unlocks every field. " +
        "Locked fields are skipped by metadata edits and provider refreshes. Field names are BookOrbit v3.10.0's lock fields (e.g. title, authors, cover, seriesIndex, hardcoverId). " +
        "Needs library_edit_metadata. Never retried automatically.",
      inputSchema: setMetadataLocksInputShape,
    },
    async ({ bookId, lockedFields }) =>
      adminWriteGuard(async () => {
        const result = await client.adminWrite(
          `/books/${bookId}/metadata-locks`,
          "PATCH",
          { lockedFields },
          "the metadata lock change",
        );
        return okCapped({
          httpStatus: result.httpStatus,
          bookId,
          lockedFields,
          result: result.body,
        });
      }, `read the book with get_book (bookId ${bookId}) to see its current locks`),
  );

  server.registerTool(
    "preview_metadata_refresh",
    {
      title: "Preview metadata refresh",
      annotations: ADMIN_EXTERNAL_READ_ANNOTATIONS,
      description:
        "Preview what a provider metadata refresh would change for one book (POST /books/{bookId}/refresh-metadata?preview=true) without saving anything. " +
        "BookOrbit queries external metadata providers. A read-only API key still gets 403, because BookOrbit does not mark this route read-safe: use a write key with library_edit_metadata. " +
        "Locked fields are not changed by a real refresh. Apply with refresh_book_metadata.",
      inputSchema: metadataBookIdInputShape,
    },
    async ({ bookId }) =>
      guard(async () => {
        const res = await client.adminRead(
          `/books/${bookId}/refresh-metadata?preview=true`,
          {
            method: "POST",
          },
        );
        return okCapped({ bookId, preview: await readResponseBody(res) });
      }),
  );

  server.registerTool(
    "refresh_book_metadata",
    {
      title: "Refresh book metadata",
      annotations: withOpenWorld(ADMIN_OVERWRITE_ANNOTATIONS),
      description:
        "WRITE: Refresh one book's metadata from external providers and save it (POST /books/{bookId}/refresh-metadata), overwriting every unlocked field with the providers' values; locked fields are kept. " +
        "Run preview_metadata_refresh first to see the changes. Needs library_edit_metadata. Never retried automatically.",
      inputSchema: metadataBookIdInputShape,
    },
    async ({ bookId }) =>
      adminWriteGuard(async () => {
        const result = await client.adminWrite(
          `/books/${bookId}/refresh-metadata`,
          "POST",
          undefined,
          "the metadata refresh",
        );
        return okCapped({ httpStatus: result.httpStatus, bookId, result: result.body });
      }, `read the book with get_book (bookId ${bookId}) to see whether its metadata changed`),
  );

  server.registerTool(
    "bulk_edit_metadata",
    {
      title: "Bulk edit metadata",
      annotations: ADMIN_OVERWRITE_ANNOTATIONS,
      description:
        `WRITE: Apply the same metadata change to 1-${MAX_BULK_EDIT_BOOK_IDS} books (POST /books/bulk-edit-metadata). ` +
        "authors/genres/tags/narrators take { mode: add|remove|replace, values }; seriesName/publisher/language/editionName take { value } (null clears); publishedYear/originalPublishedYear take { value: integer | null }; seriesMemberships takes a list that replaces each book's memberships. " +
        "Locked fields are skipped silently. Only explicit book IDs are sent (never a query selection). Needs library_edit_metadata. Never retried automatically.",
      inputSchema: bulkEditMetadataInputShape,
    },
    async ({ bookIds, fields }) =>
      adminWriteGuard(async () => {
        const result = await client.adminWrite(
          "/books/bulk-edit-metadata",
          "POST",
          { bookIds, fields },
          "the bulk metadata edit",
        );
        return okCapped({ httpStatus: result.httpStatus, bookIds, result: result.body });
      }, "read a few of the books with get_book to see whether the change landed"),
  );

  server.registerTool(
    "bulk_refresh_metadata",
    {
      title: "Start bulk metadata refresh",
      annotations: withOpenWorld(ADMIN_DESTRUCTIVE_ANNOTATIONS),
      description:
        `WRITE: Start a background run that refreshes 1-${MAX_BULK_REFRESH_BOOK_IDS} books' metadata from external providers (POST /books/bulk-refresh-metadata), overwriting unlocked fields. ` +
        "Returns the run ID and the first progress event, then disconnects: disconnecting does not cancel the run, which continues on the server; follow its progress on BookOrbit's Jobs page. " +
        `Only ${BULK_RUN_MAX_UNFINISHED} bulk runs may be unfinished (waiting or running) per account; more are refused. ` +
        "Calling again starts another run. ignoreCache bypasses cached provider results. Needs library_edit_metadata. Never retried automatically.",
      inputSchema: bulkRefreshMetadataInputShape,
    },
    async ({ bookIds, ignoreCache }) => {
      const budgetMs = metadataStreamTiming.bulkRefreshBudgetMs;
      const controller = new AbortController();
      const timer = setTimeout(
        () =>
          controller.abort(
            new Error(`no first event within ${Math.round(budgetMs / 1000)} s`),
          ),
        budgetMs,
      );
      try {
        return await adminWriteGuard(async () => {
          let res: Response;
          try {
            res = await client.adminStream(
              "/books/bulk-refresh-metadata",
              "POST",
              { bookIds, ...(ignoreCache !== undefined && { ignoreCache }) },
              "the bulk metadata refresh",
              { signal: controller.signal },
            );
          } catch (error) {
            if (error instanceof BookOrbitError && error.status === 429)
              return fail(
                `BookOrbit refused (429): ${BULK_RUN_MAX_UNFINISHED} bulk runs are already unfinished (waiting or running) for this account, so nothing was started. ` +
                  `Wait for one to finish or cancel one on BookOrbit's Jobs page, then try again. (${error.message})`,
              );
            throw error;
          }
          const runId = res.headers.get(BULK_RUN_ID_HEADER);
          let firstEvent: unknown = null;
          let readNote: string | undefined;
          try {
            const { events, endedBy } = await collectSseEvents(res, {
              maxEvents: 1,
              signal: controller.signal,
            });
            firstEvent = events[0]?.data ?? null;
            if (endedBy === "aborted")
              readNote = `No event arrived within ${Math.round(budgetMs / 1000)} s (the run may be waiting behind others).`;
          } catch (error) {
            readNote = `The stream dropped before the first event (${(error as Error).message}).`;
          } finally {
            controller.abort();
            await res.body?.cancel().catch(() => undefined);
          }
          if (runId)
            return okCapped({
              httpStatus: res.status,
              started: true,
              runId,
              firstEvent,
              note:
                (readNote ? `${readNote} ` : "") +
                "Disconnected on purpose: the run continues on the server. Follow its progress on BookOrbit's Jobs page; do not start it again.",
            });
          const done =
            typeof firstEvent === "object" &&
            firstEvent !== null &&
            (firstEvent as { done?: unknown }).done === true;
          if (done)
            return okCapped({
              httpStatus: res.status,
              started: false,
              runId: null,
              firstEvent,
              note: "BookOrbit found no books to refresh in this selection (none accessible to this account), so no run was started.",
            });
          return fail(
            `BookOrbit answered ${res.status} without a run ID or a done event` +
              (readNote ? ` (${readNote})` : "") +
              `. The outcome is unconfirmed. Before trying again, ${JOBS_CHECK}.`,
          );
        }, JOBS_CHECK);
      } finally {
        clearTimeout(timer);
      }
    },
  );
}
