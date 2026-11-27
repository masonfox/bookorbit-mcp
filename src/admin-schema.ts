import { z } from "zod";

/**
 * Fork: input schemas for the opt-in admin tools, audited against BookOrbit
 * v3.10.0 DTOs. Each tool group owns one marked section below; add to your own
 * section only. Inputs are zod raw shapes (as `registerTool` expects).
 */

// ---- shared ----

/** A positive integer ID taken from a discovery or list tool, never guessed. */
export const adminId = (description: string) =>
  z.number().int().positive().describe(description);

/** A one-based MCP page number; translate per endpoint before sending. */
export const adminPage = z
  .number()
  .int()
  .min(1)
  .optional()
  .describe("Page number, starting at 1 (default 1).");

// ---- metadata (4.1) ----

/** MCP-side safety limits; BookOrbit v3.10.0 sets no server-side cap on bulk `bookIds`. */
export const MAX_BULK_EDIT_BOOK_IDS = 50;
export const MAX_BULK_REFRESH_BOOK_IDS = 200;

/**
 * The lockable metadata fields, copied from BookOrbit
 * `packages/types/src/metadata-lock.ts@v3.10.0` (`BOOK_METADATA_LOCK_FIELDS`).
 * Re-check this list when retargeting a newer BookOrbit version.
 */
export const BOOK_METADATA_LOCK_FIELDS = [
  "title",
  "subtitle",
  "authors",
  "description",
  "publisher",
  "publishedYear",
  "editionName",
  "originalPublishedYear",
  "language",
  "pageCount",
  "seriesName",
  "seriesIndex",
  "isbn13",
  "isbn10",
  "genres",
  "tags",
  "rating",
  "communityRating",
  "narrators",
  "durationSeconds",
  "abridged",
  "chapters",
  "googleBooksId",
  "goodreadsId",
  "amazonId",
  "hardcoverId",
  "hardcoverEditionId",
  "openLibraryId",
  "itunesId",
  "audibleId",
  "librofmId",
  "koboId",
  "comicvineId",
  "ranobedbId",
  "lubimyczytacId",
  "aladinId",
  "comicIssueNumber",
  "comicVolumeName",
  "comicStoryArcs",
  "comicPencillers",
  "comicInkers",
  "comicColorists",
  "comicLetterers",
  "comicCoverArtists",
  "comicCharacters",
  "comicTeams",
  "comicLocations",
  "cover",
  "audioCover",
] as const;

export type BookMetadataLockField = (typeof BOOK_METADATA_LOCK_FIELDS)[number];

/** BookOrbit's `SERIES_INDEX_PATTERN` / `SERIES_INDEX_MAX_LENGTH` (v3.10.0). */
const seriesIndex = z
  .string()
  .max(20)
  .regex(
    /^\d+(?:\.\d+)?$/,
    "seriesIndex must be a number written as a string, e.g. 2 or 2.5",
  )
  .nullable();

const nullableText = (max?: number) =>
  (max === undefined ? z.string() : z.string().max(max)).nullable().optional();
const metadataYear = z.number().int().min(1000).max(2200).nullable().optional();
const nameList = z.array(z.string()).optional();

/** `BookSeriesMembershipDto` (v3.10.0). */
const seriesMembership = z
  .object({
    seriesName: z.string().max(500),
    seriesIndex: seriesIndex.optional(),
    expectedBookCount: z
      .number()
      .int()
      .min(1)
      .nullable()
      .optional()
      .describe("Series-level: changes the total for every book in the series."),
  })
  .strict();

/** Distinct positive book IDs, `1..max`. */
const uniqueBookIds = (max: number, description: string) =>
  z
    .array(z.number().int().positive())
    .min(1)
    .max(max)
    .refine((ids) => new Set(ids).size === ids.length, {
      message: "bookIds must not contain duplicates",
    })
    .describe(description);

/**
 * `UpdateBookMetadataDto` (v3.10.0): the common fields typed, anything else
 * (provider IDs, `audioMetadata`, `comicMetadata`, `communityRatings`,
 * `externalProviderIds`, `customMetadata`, ...) passed through unchanged for
 * BookOrbit to validate (its ValidationPipe rejects unknown keys with a 400).
 */
export const updateBookMetadataFields = z
  .object({
    title: nullableText(1000),
    subtitle: nullableText(1000),
    description: nullableText(),
    publisher: nullableText(500),
    publishedDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "publishedDate must be YYYY-MM-DD")
      .nullable()
      .optional(),
    publishedYear: metadataYear,
    editionName: nullableText(500),
    originalPublishedYear: metadataYear,
    language: nullableText(100),
    pageCount: z.number().int().min(1).nullable().optional(),
    seriesName: nullableText(500),
    seriesIndex: seriesIndex.optional(),
    seriesMemberships: z.array(seriesMembership).nullable().optional(),
    isbn10: nullableText(10),
    isbn13: nullableText(13),
    authors: nameList.describe("Replaces the author list."),
    genres: nameList.describe("Replaces the genre list."),
    tags: nameList.describe("Replaces the tag list."),
  })
  .passthrough();

export const updateBookMetadataInputShape = {
  bookId: adminId("Book ID (from search_books, search_library or query_books)."),
  metadata: updateBookMetadataFields.describe(
    "Fields to change; omitted fields are left alone and null clears a nullable field. " +
      "Other UpdateBookMetadataDto fields pass through unchanged, e.g. provider IDs (hardcoverId, goodreadsId, ...), " +
      "audioMetadata { narrators, durationSeconds, abridged, chapters }, comicMetadata, communityRatings. " +
      "Narrators go in audioMetadata.narrators (BookOrbit rejects a top-level narrators key).",
  ),
  syncFileWrite: z
    .boolean()
    .optional()
    .describe(
      "true waits for BookOrbit to write the change into the book's files and returns that result; " +
        "default schedules the file write in the background.",
    ),
};

export const setMetadataLocksInputShape = {
  bookId: adminId("Book ID (from search_books, search_library or query_books)."),
  lockedFields: z
    .array(z.enum(BOOK_METADATA_LOCK_FIELDS))
    .refine((fields) => new Set(fields).size === fields.length, {
      message: "lockedFields must not contain duplicates",
    })
    .describe(
      "The complete new lock set (replaces the current one; [] unlocks every field).",
    ),
};

export const metadataBookIdInputShape = {
  bookId: adminId("Book ID (from search_books, search_library or query_books)."),
};

const bulkArrayField = z
  .object({
    mode: z.enum(["add", "remove", "replace"]),
    values: z.array(z.string()),
  })
  .strict()
  .optional();
const bulkStringField = z
  .object({ value: z.string().nullable() })
  .strict()
  .optional()
  .describe("{ value } sets it on every book; { value: null } clears it.");
const bulkYearField = z
  .object({ value: z.number().int().nullable() })
  .strict()
  .optional()
  .describe("{ value: 2001 } sets it on every book; { value: null } clears it.");

const BULK_ARRAY_KEYS = ["authors", "genres", "tags", "narrators"] as const;

/** `BulkEditFieldsDto` (v3.10.0): only these keys; unknown keys fail locally. */
export const bulkEditFieldsSchema = z
  .object({
    authors: bulkArrayField,
    genres: bulkArrayField,
    tags: bulkArrayField,
    narrators: bulkArrayField,
    seriesName: bulkStringField,
    publisher: bulkStringField,
    language: bulkStringField,
    editionName: bulkStringField,
    publishedYear: bulkYearField,
    originalPublishedYear: bulkYearField,
    seriesMemberships: z
      .array(seriesMembership)
      .optional()
      .describe("Replaces the series memberships of every book."),
  })
  .strict()
  .superRefine((fields, ctx) => {
    if (!Object.values(fields).some((v) => v !== undefined))
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "fields must contain at least one field to change",
      });
    for (const key of BULK_ARRAY_KEYS) {
      const field = fields[key];
      if (field && field.mode !== "replace" && field.values.length === 0)
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [key, "values"],
          message: `${key}: mode "${field.mode}" needs at least one value`,
        });
    }
  });

export const bulkEditMetadataInputShape = {
  bookIds: uniqueBookIds(
    MAX_BULK_EDIT_BOOK_IDS,
    `Distinct book IDs (from search_books, search_library or query_books), 1-${MAX_BULK_EDIT_BOOK_IDS}.`,
  ),
  fields: bulkEditFieldsSchema.describe(
    "authors/genres/tags/narrators: { mode: add|remove|replace, values } (add and remove need values; replace with [] clears). " +
      "seriesName/publisher/language/editionName: { value } (null clears). " +
      "publishedYear/originalPublishedYear: { value: integer | null }. seriesMemberships: a list of { seriesName, seriesIndex?, expectedBookCount? }.",
  ),
};

export const bulkRefreshMetadataInputShape = {
  bookIds: uniqueBookIds(
    MAX_BULK_REFRESH_BOOK_IDS,
    `Distinct book IDs (from search_books, search_library or query_books), 1-${MAX_BULK_REFRESH_BOOK_IDS}.`,
  ),
  ignoreCache: z
    .boolean()
    .optional()
    .describe("true bypasses BookOrbit's cached provider results."),
};

// ---- book dock (5.1) ----

// ---- maintenance (6.x) ----

// ---- api escape hatch (7.x) ----
