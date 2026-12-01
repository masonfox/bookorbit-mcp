import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BookOrbitClient } from "./bookorbit-client.js";
import {
  PERSONAL_DESTRUCTIVE_ANNOTATIONS,
  PERSONAL_OVERWRITE_ANNOTATIONS,
  PERSONAL_WRITE_ANNOTATIONS,
  okPersonal,
  personalWriteGuard,
  refuseInput,
} from "./personal-tools.js";
import {
  createReadingAttemptInputShape,
  deleteReadingAttemptInputShape,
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
        "Needs only access to the book. Calling again adds another attempt. Never retried automatically.",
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
        `${STATUS_REBUILD} Returns the updated attempt. Needs only access to the book. Never retried automatically.`,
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
        `${STATUS_REBUILD} Needs only access to the book. Never retried automatically.`,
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
}
