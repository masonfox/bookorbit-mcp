import { z } from "zod";
import { isDateKey } from "./query-schema.js";
import { positiveId } from "./tool-inputs.js";

/**
 * Fork: input shapes for the reading-record personal tools (tasks 5.1-5.3 of
 * close-api-gaps). Bounds are copied from BookOrbit v3.10.0:
 * `server/src/modules/user-book-status/dto/reading-attempt.dto.ts`,
 * `server/src/modules/reading-history/dto/reading-history-query.dto.ts`
 * (UpdateReadRatingDto) and `server/src/modules/book/dto/update-personal-note.dto.ts`.
 */

/** `READING_ATTEMPT_OUTCOMES` in packages/types/src/book.ts (v3.10.0). */
export const READING_ATTEMPT_OUTCOMES = ["completed", "skimmed", "abandoned"] as const;

/**
 * The DTOs' `DATE_PATTERN` (`^\d{4}-\d{2}-\d{2}$`) only checks the shape; this
 * also refuses impossible calendar dates such as 2025-02-30.
 */
const dateKey = z
  .string()
  .refine(isDateKey, "must be a real calendar date in YYYY-MM-DD form");

const bookId = positiveId.describe(
  "Book ID from search_library, search_books, query_books or get_reading_history.",
);
const attemptId = positiveId.describe(
  "Reading attempt ID: `id` of an item from get_reading_attempts, or `attemptId` from get_reading_history.",
);
const outcome = z
  .enum(READING_ATTEMPT_OUTCOMES)
  .describe("How the read ended: completed, skimmed or abandoned.");

export const createReadingAttemptInputShape = {
  bookId,
  outcome,
  startedOn: dateKey
    .optional()
    .describe("Day the read started, YYYY-MM-DD. Omit when unknown."),
  endedOn: dateKey
    .optional()
    .describe("Day the read ended, YYYY-MM-DD, not before startedOn. Omit when unknown."),
};

export const updateReadingAttemptInputShape = {
  bookId,
  attemptId,
  outcome: outcome.optional(),
  startedOn: dateKey
    .nullable()
    .optional()
    .describe("New start day, YYYY-MM-DD; null clears it; omit to keep it."),
  endedOn: dateKey
    .nullable()
    .optional()
    .describe("New end day, YYYY-MM-DD; null clears it; omit to keep it."),
};

export const deleteReadingAttemptInputShape = { bookId, attemptId };

export const startRereadInputShape = {
  bookId,
  resetProgress: z
    .boolean()
    .optional()
    .describe(
      "false keeps the current reading position. Omitted or true clears it (BookOrbit's default).",
    ),
};

export const setReadRatingInputShape = {
  attemptId: positiveId.describe(
    "Finished read's attempt ID: `attemptId` from get_reading_history, or `id` of a closed attempt from get_reading_attempts.",
  ),
  rating: z
    .number()
    .int()
    .min(1)
    .max(5)
    .nullable()
    .describe("Whole stars 1-5, or null to clear this read's rating."),
};

/** UpdatePersonalNoteDto: `@MaxLength(10000)`. */
export const MAX_PERSONAL_NOTE_LENGTH = 10_000;

export const setPersonalNoteInputShape = {
  bookId,
  note: z
    .string()
    .max(MAX_PERSONAL_NOTE_LENGTH)
    .nullable()
    .describe(
      `The note, at most ${MAX_PERSONAL_NOTE_LENGTH} characters; replaces the whole note. null (or a blank string) clears it.`,
    ),
};
