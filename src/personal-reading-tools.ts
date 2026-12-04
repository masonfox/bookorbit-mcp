import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BookOrbitClient } from "./bookorbit-client.js";
import {
  PERSONAL_DESTRUCTIVE_ANNOTATIONS,
  PERSONAL_OVERWRITE_ANNOTATIONS,
  PERSONAL_WRITE_ANNOTATIONS,
  okPersonal,
  personalWriteGuard,
  refuseInput,
} from "./personal-common.js";
import {
  createReadingAttemptInputShape,
  deleteReadingAttemptInputShape,
  MAX_PERSONAL_NOTE_LENGTH,
  setPersonalNoteInputShape,
  setReadRatingInputShape,
  startRereadInputShape,
  updateReadingAttemptInputShape,
} from "./personal-reading-schema.js";

/**
 * Fork: personal tools for reading-attempt edits, rereads, per-read ratings and
 * the personal note (P2.3, P2.4) (tasks 5.1-5.3 of close-api-gaps). Routes
 * audited against BookOrbit v3.10.0 `server/src/modules/book/reading-attempt.controller.ts`
 * and `user-book-status/reading-attempt.service.ts`. Every route is scoped to
 * the configured user and needs only access to the book (no permission).
 */

/** What BookOrbit does to the book's read status after any attempt change. */
const STATUS_REBUILD =
  "BookOrbit then recomputes the book's read status from its attempts (an open attempt means reading/rereading; otherwise the latest outcome gives read/skimmed/abandoned; want_to_read/unread stay).";

const attemptsCheck = (bookId: number) =>
  `list the book's attempts with get_reading_attempts (bookId ${bookId})`;

function datesOutOfOrder(
  startedOn: string | null | undefined,
  endedOn: string | null | undefined,
): boolean {
  return (
    typeof startedOn === "string" && typeof endedOn === "string" && endedOn < startedOn
  );
}

export function registerPersonalReadingTools(
  server: McpServer,
  client: BookOrbitClient,
): void {
  server.registerTool(
    "create_reading_attempt",
    {
      title: "Create reading attempt",
      annotations: PERSONAL_WRITE_ANNOTATIONS,
      description:
        "WRITE: Backfill one closed read of a book in the user's reading history (POST /books/{bookId}/reading-attempts), with its outcome and optional YYYY-MM-DD start/end days. " +
        "The end may not precede the start; BookOrbit does not refuse future dates or overlaps with other attempts, and it never closes or merges an open attempt. " +
        `${STATUS_REBUILD} Returns the created attempt. To start a new read now, use start_reread or set_read_status instead. ` +
        "Needs only access to the book (no permission), with a password login or a write API key (read-only keys get 403). Calling again adds another attempt. Not retried after a possibly-applied outcome.",
      inputSchema: createReadingAttemptInputShape,
    },
    async ({ bookId, outcome, startedOn, endedOn }) => {
      if (datesOutOfOrder(startedOn, endedOn))
        return refuseInput("endedOn is before startedOn.");
      return personalWriteGuard(
        async () => {
          const result = await client.adminWrite(
            `/books/${bookId}/reading-attempts`,
            "POST",
            {
              outcome,
              ...(startedOn !== undefined ? { startedOn } : {}),
              ...(endedOn !== undefined ? { endedOn } : {}),
            },
            "the reading attempt",
          );
          return okPersonal({
            httpStatus: result.httpStatus,
            bookId,
            attempt: result.body,
          });
        },
        `${attemptsCheck(bookId)} to see whether the attempt was added`,
      );
    },
  );

  server.registerTool(
    "update_reading_attempt",
    {
      title: "Update reading attempt",
      annotations: PERSONAL_OVERWRITE_ANNOTATIONS,
      description:
        "WRITE: Correct one of the user's reading attempts for a book (PATCH /books/{bookId}/reading-attempts/{attemptId}): outcome and/or YYYY-MM-DD start/end days. " +
        "Give at least one field; omitted fields keep their value and null clears a date. BookOrbit checks the resulting dates are in order (the end may not precede the start) and refuses an end day on an attempt that would have no outcome. " +
        "Setting an outcome on an open (in-progress) attempt closes it. " +
        `${STATUS_REBUILD} Returns the updated attempt. Needs only access to the book (no permission), with a password login or a write API key (read-only keys get 403). Not retried after a possibly-applied outcome.`,
      inputSchema: updateReadingAttemptInputShape,
    },
    async ({ bookId, attemptId, outcome, startedOn, endedOn }) => {
      if (outcome === undefined && startedOn === undefined && endedOn === undefined)
        return refuseInput("Give at least one of outcome, startedOn or endedOn.");
      if (datesOutOfOrder(startedOn, endedOn))
        return refuseInput("endedOn is before startedOn.");
      return personalWriteGuard(
        async () => {
          const result = await client.adminWrite(
            `/books/${bookId}/reading-attempts/${attemptId}`,
            "PATCH",
            {
              ...(outcome !== undefined ? { outcome } : {}),
              ...(startedOn !== undefined ? { startedOn } : {}),
              ...(endedOn !== undefined ? { endedOn } : {}),
            },
            "the reading attempt update",
          );
          return okPersonal({
            httpStatus: result.httpStatus,
            bookId,
            attemptId,
            attempt: result.body,
          });
        },
        `${attemptsCheck(bookId)} to see the attempt's current values`,
      );
    },
  );

  server.registerTool(
    "delete_reading_attempt",
    {
      title: "Delete reading attempt",
      annotations: PERSONAL_DESTRUCTIVE_ANNOTATIONS,
      description:
        "WRITE: Delete one of the user's reading attempts for a book (DELETE /books/{bookId}/reading-attempts/{attemptId}). " +
        "The attempt disappears from the reading history, its per-read rating with it, and no MCP tool restores it. " +
        `${STATUS_REBUILD} Needs only access to the book (no permission), with a password login or a write API key (read-only keys get 403). Not retried after a possibly-applied outcome.`,
      inputSchema: deleteReadingAttemptInputShape,
    },
    async ({ bookId, attemptId }) =>
      personalWriteGuard(
        async () => {
          const result = await client.adminWrite(
            `/books/${bookId}/reading-attempts/${attemptId}`,
            "DELETE",
            undefined,
            "the reading attempt deletion",
          );
          return okPersonal({
            httpStatus: result.httpStatus,
            bookId,
            attemptId,
            deleted: true,
          });
        },
        `${attemptsCheck(bookId)} to see whether the attempt is gone`,
      ),
  );

  // Audited against reading-attempt.controller.ts `startReread`,
  // BookService.clearBookProgressForReread/setReadStatus and
  // ReadingAttemptService.applyManualStatus (status 'rereading').
  server.registerTool(
    "start_reread",
    {
      title: "Start reread",
      annotations: PERSONAL_DESTRUCTIVE_ANNOTATIONS,
      description:
        "WRITE: Start rereading a book (POST /books/{bookId}/reading-attempts/start-reread). " +
        "Unless resetProgress is false, BookOrbit first clears the user's saved position on every file of the book (ebook and audiobook progress, KOReader device positions and Kobo reading state); that position is not recoverable. " +
        "It then sets the read status to rereading: if the book has no completed read yet, BookOrbit records an undated completed read first; if no attempt is open, it opens one starting today (an open attempt is kept). " +
        "Returns the book's new status. Needs only access to the book (no permission), with a password login or a write API key (read-only keys get 403). Not retried after a possibly-applied outcome.",
      inputSchema: startRereadInputShape,
    },
    async ({ bookId, resetProgress }) =>
      personalWriteGuard(async () => {
        const result = await client.adminWrite(
          `/books/${bookId}/reading-attempts/start-reread`,
          "POST",
          resetProgress !== undefined ? { resetProgress } : {},
          "the reread",
        );
        return okPersonal({
          httpStatus: result.httpStatus,
          bookId,
          status: result.body,
        });
      }, `read the book's status with get_book and its attempts with get_reading_attempts (bookId ${bookId})`),
  );

  // Audited against reading-history.controller.ts `setRating` and
  // ReadingHistoryService.setRating.
  server.registerTool(
    "set_read_rating",
    {
      title: "Set read rating",
      annotations: PERSONAL_OVERWRITE_ANNOTATIONS,
      description:
        "WRITE: Rate one finished read in the user's reading history (PATCH /reading-history/{attemptId}/rating): whole stars 1-5, or null to clear. " +
        "Unlike set_rating, which rates whole books, this rates a single read, so each reread can carry its own rating. attemptId comes from get_reading_history (attemptId) or get_reading_attempts (id); an open, unfinished attempt is not a read and gets 404. " +
        "When the read is the book's latest completed one, BookOrbit also sets the book's rating to the same value (bookRatingChanged: true), except that a book whose rating field is locked keeps its rating without an error. " +
        "Needs no permission, but a password login or a write API key (read-only keys get 403). Not retried after a possibly-applied outcome.",
      inputSchema: setReadRatingInputShape,
    },
    async ({ attemptId, rating }) =>
      personalWriteGuard(async () => {
        const result = await client.adminWrite(
          `/reading-history/${attemptId}/rating`,
          "PATCH",
          { rating },
          "the read rating",
        );
        return okPersonal({
          httpStatus: result.httpStatus,
          attemptId,
          result: result.body,
        });
      }, "read the read's rating with get_reading_history"),
  );

  // Audited against book.controller.ts `updatePersonalNote`,
  // BookService.updatePersonalNote and UserBookNoteService.normalizeNote.
  server.registerTool(
    "set_personal_note",
    {
      title: "Set personal note",
      annotations: PERSONAL_OVERWRITE_ANNOTATIONS,
      description:
        `WRITE: Replace the user's private note on one book (PATCH /books/{bookId}/personal-note), the personalNote that get_book shows. At most ${MAX_PERSONAL_NOTE_LENGTH} characters; BookOrbit trims surrounding whitespace, and null or a blank note clears it. ` +
        "The note is per-user, separate from annotations and the book's description. Returns the saved note and its update time. Needs only access to the book (no permission), with a password login or a write API key (read-only keys get 403). Not retried after a possibly-applied outcome.",
      inputSchema: setPersonalNoteInputShape,
    },
    async ({ bookId, note }) =>
      personalWriteGuard(async () => {
        const result = await client.adminWrite(
          `/books/${bookId}/personal-note`,
          "PATCH",
          { note },
          "the personal note",
        );
        const body = result.body;
        const detail =
          body && typeof body === "object" ? (body as Record<string, unknown>) : null;
        if (detail && "personalNote" in detail)
          return okPersonal({
            httpStatus: result.httpStatus,
            bookId,
            personalNote: detail.personalNote ?? null,
            personalNoteUpdatedAt: detail.personalNoteUpdatedAt ?? null,
          });
        return okPersonal({
          httpStatus: result.httpStatus,
          bookId,
          result: body,
          note: "BookOrbit's answer had no personalNote field; read the book with get_book to confirm the note.",
        });
      }, `read the book's personalNote with get_book (bookId ${bookId})`),
  );
}
