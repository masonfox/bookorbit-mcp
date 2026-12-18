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
 * `packages/types/src/metadata-lock.ts@v3.10.0` (`BOOK_METADATA_LOCK_FIELDS`); rechecked unchanged
 * against v3.13.0.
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
// Audited against server/src/modules/book-dock/dto (v3.10.0). BookOrbit's
// ValidationPipe forbids unknown fields, so object schemas are strict.

/** Most files one Book Dock bulk call may name. */
export const MAX_BOOK_DOCK_FILE_IDS = 100;

/** The only statuses v3.10.0's file-list filter accepts (ListBookDockFilesDto). */
export const BOOK_DOCK_LIST_STATUSES = ["pending", "ready", "error"] as const;

/** `hold` filter values: `held`, `clear` or one hold reason (BOOK_DOCK_HOLD_FILTERS). */
export const BOOK_DOCK_HOLD_FILTERS = [
  "held",
  "clear",
  "low_confidence",
  "no_destination",
  "no_folder",
  "not_allowed_in_library",
  "duplicate",
  "destination_conflict",
  "unsupported_layout",
  "waiting_for_manager",
] as const;

const BOOK_DOCK_SORTS = [
  "createdAt",
  "fileName",
  "format",
  "status",
  "fileSize",
  "attention",
] as const;

/** A Book Dock file ID from list_book_dock_files. */
export const bookDockFileId = adminId("Book Dock file ID from list_book_dock_files.");

/** A non-empty list of unique Book Dock file IDs (explicit selection only). */
export const bookDockFileIds = z
  .array(z.number().int().positive())
  .min(1, "fileIds must name at least one file.")
  .max(
    MAX_BOOK_DOCK_FILE_IDS,
    `fileIds may name at most ${MAX_BOOK_DOCK_FILE_IDS} files.`,
  )
  .refine((ids) => new Set(ids).size === ids.length, "fileIds must be unique.")
  .describe(
    `1-${MAX_BOOK_DOCK_FILE_IDS} unique Book Dock file IDs from list_book_dock_files. Selection is explicit; there is no select-all.`,
  );

export const listBookDockFilesInputShape = {
  status: z
    .enum(BOOK_DOCK_LIST_STATUSES, {
      errorMap: () => ({
        message:
          "status can filter only pending, ready or error (extracting and fetching appear on files but cannot be filtered).",
      }),
    })
    .optional()
    .describe(
      "Filter by status: pending, ready or error. Files may also show extracting or fetching, but those cannot be filtered.",
    ),
  needsReview: z
    .boolean()
    .optional()
    .describe("Only files that need review (true) or not."),
  readyToFile: z.boolean().optional().describe("Only files ready to file (true) or not."),
  search: z
    .string()
    .max(500)
    .optional()
    .describe("Search text (at most 500 characters)."),
  dock: z
    .string()
    .regex(/^(unsorted|[1-9]\d{0,8})$/, 'dock must be "unsorted" or a library-dock ID.')
    .optional()
    .describe('"unsorted", or one library dock\'s ID as a string.'),
  hold: z
    .enum(BOOK_DOCK_HOLD_FILTERS)
    .optional()
    .describe(
      "Ready files that wait (held), that do not (clear), or that wait for one reason.",
    ),
  sort: z.enum(BOOK_DOCK_SORTS).optional().describe("Sort field (default createdAt)."),
  order: z.enum(["asc", "desc"]).optional().describe("Sort order (default desc)."),
  page: adminPage,
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe("Files per page, 1-100 (default 20)."),
};

const dockSeriesIndex = z
  .string()
  .max(20)
  .regex(
    /^\d+(?:\.\d+)?$/,
    "seriesIndex must be a number written as a string, e.g. 2 or 2.5.",
  );
const dockNullableText = (max: number) => z.string().max(max).nullable().optional();
const dockStringList = z.array(z.string()).optional();

/** BookDockMetadataFieldsDto (v3.10.0): the metadata a dock file will be filed with. */
export const bookDockMetadataShape = z
  .object({
    title: dockNullableText(1000),
    subtitle: dockNullableText(1000),
    description: z.string().optional(),
    publisher: dockNullableText(500),
    language: dockNullableText(100),
    isbn10: dockNullableText(10),
    isbn13: dockNullableText(13),
    seriesName: dockNullableText(500),
    seriesIndex: dockSeriesIndex.nullable().optional(),
    coverUrl: z.string().optional(),
    publishedDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "publishedDate must be YYYY-MM-DD.")
      .nullable()
      .optional(),
    publishedYear: z.number().int().min(1000).max(2200).nullable().optional(),
    pageCount: z.number().int().min(0).nullable().optional(),
    authors: dockStringList,
    genres: dockStringList,
    narrators: dockStringList,
    durationSeconds: z.number().int().min(0).nullable().optional(),
    abridged: z.boolean().nullable().optional(),
    chapters: z
      .array(
        z
          .object({
            title: z.string(),
            startMs: z.number().int().min(0),
            durationMs: z.number().int().min(0).nullable().optional(),
          })
          .strict(),
      )
      .nullable()
      .optional(),
    seriesMemberships: z
      .array(
        z
          .object({
            seriesName: z.string().max(500),
            seriesIndex: dockSeriesIndex.nullable().optional(),
          })
          .strict(),
      )
      .nullable()
      .optional(),
    communityRatings: z
      .array(
        z
          .object({
            provider: z.string().min(1),
            rating: z.number().min(0).max(5),
            ratingCount: z.number().int().min(0).nullable().optional(),
          })
          .strict(),
      )
      .nullable()
      .optional(),
    googleBooksId: dockNullableText(50),
    goodreadsId: dockNullableText(50),
    amazonId: dockNullableText(20),
    hardcoverId: dockNullableText(255),
    hardcoverEditionId: dockNullableText(50),
    openLibraryId: dockNullableText(50),
    itunesId: dockNullableText(50),
    audibleId: dockNullableText(20),
    librofmId: dockNullableText(50),
    koboId: dockNullableText(255),
    comicvineId: dockNullableText(50),
    ranobedbId: dockNullableText(50),
    lubimyczytacId: dockNullableText(512),
    aladinId: dockNullableText(20),
    externalProviderIds: z.record(z.string().max(512)).nullable().optional(),
    comicMetadata: z
      .object({
        issueNumber: z.string().max(50).optional(),
        volumeName: z.string().max(500).optional(),
        pencillers: dockStringList,
        inkers: dockStringList,
        colorists: dockStringList,
        letterers: dockStringList,
        coverArtists: dockStringList,
        characters: dockStringList,
        teams: dockStringList,
        locations: dockStringList,
        storyArcs: dockStringList,
      })
      .strict()
      .nullable()
      .optional(),
  })
  .strict();

const nullableTargetId = (what: string) =>
  z.number().int().positive().nullable().describe(`${what} (null clears it).`);

export const updateBookDockFileInputShape = {
  fileId: bookDockFileId,
  selectedMetadata: bookDockMetadataShape
    .optional()
    .describe(
      "Replaces the file's selected metadata as a whole (fields left out are dropped). Read the current value with get_book_dock_file first.",
    ),
  targetLibraryId: nullableTargetId("Target library ID from list_libraries").optional(),
  targetFolderId: nullableTargetId("Target folder ID from get_library").optional(),
};

export const bookDockFileIdsInputShape = { fileIds: bookDockFileIds };

export const bookDockSetTargetInputShape = {
  fileIds: bookDockFileIds,
  targetLibraryId: nullableTargetId("Target library ID from list_libraries"),
  targetFolderId: nullableTargetId("Target folder ID from get_library"),
};

const finalizeOverride = z
  .object({
    fileId: z.number().int().positive().describe("A file from fileIds."),
    libraryId: z.number().int().positive().optional().describe("Library to file into."),
    folderId: z
      .number()
      .int()
      .positive()
      .optional()
      .describe("Folder to file into (from get_library)."),
    targetFileName: z
      .string()
      .min(1)
      .max(255)
      .optional()
      .describe("File name to write (at most 255 characters)."),
    joinBook: z
      .object({ bookId: adminId("Existing book to add this file to.") })
      .strict()
      .optional()
      .describe("Join an existing book instead of creating one."),
  })
  .strict();

export const bookDockFinalizeInputShape = {
  fileIds: bookDockFileIds,
  defaultLibraryId: z
    .number()
    .int()
    .positive()
    .optional()
    .describe("Default library for files without a target; give defaultFolderId too."),
  defaultFolderId: z
    .number()
    .int()
    .positive()
    .optional()
    .describe("Default folder (from get_library); give defaultLibraryId too."),
  overrides: z
    .array(finalizeOverride)
    .max(MAX_BOOK_DOCK_FILE_IDS)
    .optional()
    .describe("Per-file destination, file name or book to join."),
};

export const BOOK_DOCK_CONTROL_ACTIONS = ["pause", "resume", "rescan"] as const;

export const bookDockControlInputShape = {
  action: z
    .enum(BOOK_DOCK_CONTROL_ACTIONS)
    .describe("pause or resume dock processing, or rescan the dock folder."),
};

export const getLibraryInputShape = {
  libraryId: adminId("Library ID from list_libraries."),
};

// ---- maintenance (6.x) ----

const maintenanceLibraryId = adminId("Library ID (from list_libraries).");

/** scan_library / refresh_library_covers: POST /scanner/libraries/:id/{scan,refresh-covers}. */
export const maintenanceLibraryInput = { libraryId: maintenanceLibraryId };

/** get_scan_history: GET /scanner/libraries/:id/scan-history?limit=N. */
export const scanHistoryInput = {
  libraryId: maintenanceLibraryId,
  limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .optional()
    .describe(
      "Most recent scans to return, 1-50 (default 5). BookOrbit v3.10.0 returns at most 10.",
    ),
};

/** get_metadata_fetch_failures: GET /book-metadata-fetch/failed?page&limit (one-based upstream). */
export const metadataFetchFailuresInput = {
  page: adminPage,
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe("Failed items per page, 1-100 (default 50)."),
};

/** metadata_fetch_control actions; `retry_failed` maps to /retry-failed. */
export const METADATA_FETCH_ACTIONS = [
  "run",
  "pause",
  "resume",
  "cancel",
  "retry_failed",
] as const;

/** metadata_fetch_control: POST /book-metadata-fetch/{run[/:libraryId],pause,resume,cancel,retry-failed}. */
export const metadataFetchControlInput = {
  action: z
    .enum(METADATA_FETCH_ACTIONS)
    .describe(
      "run queues eligible books (all libraries, or one with libraryId); pause/resume the queue; cancel drops pending items; retry_failed requeues failed items.",
    ),
  libraryId: adminId(
    "Only with action run: limit the run to this library (from list_libraries).",
  ).optional(),
  ignoreCache: z
    .boolean()
    .optional()
    .describe(
      "Only with action run: true skips cached provider answers and queries providers again.",
    ),
};

/** write_metadata_to_files: POST /libraries/:id/write-metadata-to-files?dryRun=<bool> (SSE). */
export const writeMetadataToFilesInput = {
  libraryId: maintenanceLibraryId,
  dryRun: z
    .boolean()
    .default(true)
    .describe(
      "true (default) reports what would be written without touching files; false rewrites the library's book files.",
    ),
};

// ---- api escape hatch (7.x) ----
// Paths are checked by checkPath in admin-routes.ts (design decision 9); the
// schemas only bound sizes and shapes.

export const API_ROUTE_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
export const API_WRITE_METHODS = ["POST", "PUT", "PATCH", "DELETE"] as const;

const apiPath = z
  .string()
  .min(1)
  .max(2000)
  .describe(
    "Path relative to /api/v1 starting with '/', e.g. /libraries/2 (a leading /api/v1 is stripped). " +
      "No query string, fragment, '..' or full URL; put query parameters in `query`.",
  );

const apiQueryScalar = z.union([z.string(), z.number(), z.boolean()]);

/** Query parameters; an array value is sent as repeated keys (`?id=1&id=2`). */
const apiQuery = z
  .record(z.union([apiQueryScalar, z.array(apiQueryScalar).max(200)]))
  .optional()
  .describe(
    "Query parameters, e.g. { page: 0, size: 20 }; an array is sent as repeated keys (id=1&id=2).",
  );

/** list_api_routes: searches the committed v3.10.0 catalog in memory. */
export const listApiRoutesInputShape = {
  search: z
    .string()
    .max(200)
    .optional()
    .describe("Case-insensitive substring of the path or handler name, e.g. series."),
  method: z.enum(API_ROUTE_METHODS).optional().describe("Only routes with this method."),
  prefix: z
    .string()
    .max(200)
    .optional()
    .describe("Only paths starting with this prefix, e.g. /book-dock."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(200)
    .optional()
    .describe("Routes to return, 1-200 (default 50)."),
};

/** api_get: GET, or a POST (optionally with a JSON body) to a route the catalog marks read-safe. */
export const apiGetInputShape = {
  path: apiPath,
  query: apiQuery,
  method: z
    .enum(["GET", "POST"])
    .optional()
    .describe(
      "GET (default), or POST only for routes marked readKeySafe in list_api_routes.",
    ),
  body: z
    .union([z.record(z.unknown()), z.array(z.unknown())])
    .optional()
    .describe(
      "JSON object or array sent with a read-safe POST (e.g. a BookQuery for " +
        "/collections/{id}/books/query); omit to send none. Refused with GET. Check the route's DTO first.",
    ),
};

/** api_write: one POST/PUT/PATCH/DELETE, sent once with an optional JSON body. */
export const apiWriteInputShape = {
  method: z.enum(API_WRITE_METHODS).describe("HTTP method."),
  path: apiPath,
  query: apiQuery,
  body: z
    .unknown()
    .optional()
    .describe("JSON request body (omit to send none). Check the route's DTO first."),
};
