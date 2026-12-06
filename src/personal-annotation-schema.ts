import { z } from "zod";
import { annotationHubInputShape, positiveId } from "./tool-inputs.js";

/**
 * Fork: input shapes for the annotation and bookmark personal tools
 * (close-api-gaps tasks 4.1-4.4). Bounds and enums are copied from BookOrbit
 * v3.10.0; each comment names the DTO or constant. Cross-field rules (exactly
 * one location, at least one update field, restyle needs colour or style) are
 * checked in the handlers before sending.
 */

/** `ANNOTATION_STYLES` (server/src/modules/annotation/annotation.constants.ts). */
export const ANNOTATION_STYLES = [
  "highlight",
  "underline",
  "strikethrough",
  "squiggly",
  "invert",
] as const;

const bookId = positiveId.describe(
  "Book ID from search_library, search_books, query_books or list_annotations.",
);
const annotationId = positiveId.describe(
  "Annotation ID (the id field) from get_annotations or list_annotations.",
);

/** `CreateAnnotationDto.color` / `UpdateAnnotationDto.color`: string, max 20. Empty strings are refused here. */
const color = z
  .string()
  .min(1)
  .max(20)
  .describe(
    "Highlight colour as BookOrbit stores it (1-20 chars; BookOrbit's default is 'yellow'). Reuse a color value seen in get_annotations or list_annotations.",
  );
const style = z
  .enum(ANNOTATION_STYLES)
  .describe("Highlight style; BookOrbit's default is 'highlight'.");

/** `CreateAnnotationRectDto`: x, y numbers; width, height positive. */
const rect = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number().positive(),
  height: z.number().positive(),
});

// ---- 4.1 create / update ----

/** `CreateAnnotationDto` (dto/create-annotation.dto.ts). */
export const createAnnotationInputShape = {
  bookId,
  text: z
    .string()
    .describe(
      "The highlighted text. Required and non-empty with cfi; may be empty only for a PDF highlight.",
    ),
  cfi: z
    .string()
    .min(1)
    .max(2000)
    .optional()
    .describe(
      "EPUB CFI of the highlighted range (max 2000 chars), taken from an existing annotation or bookmark (get_annotations, get_bookmarks). MCP section indices and get_chapter offsets are not CFIs. Give exactly one of cfi or pdf.",
    ),
  pdf: z
    .object({
      page: z.number().int().min(0).describe("Zero-based PDF page."),
      rect: rect.describe("Bounding rectangle of the highlight."),
      rects: z.array(rect).min(1).describe("One rectangle per highlighted line."),
    })
    .optional()
    .describe(
      "PDF location (CreateAnnotationPdfDto), as get_annotations returns it for PDF highlights. Requires bookFileId of a PDF file. Give exactly one of cfi or pdf.",
    ),
  bookFileId: positiveId
    .optional()
    .describe(
      "The book file the location belongs to (an annotation's jumpFileId, or a file ID from get_book). Required with pdf.",
    ),
  color: color.optional(),
  style: style.optional(),
  note: z.string().optional().describe("Note attached to the highlight."),
  chapterTitle: z
    .string()
    .max(500)
    .optional()
    .describe("Chapter title stored with the highlight (max 500 chars)."),
};

/** `UpdateAnnotationDto` (dto/update-annotation.dto.ts). */
export const updateAnnotationInputShape = {
  bookId,
  annotationId,
  note: z.string().nullable().optional().describe("New note text; null clears the note."),
  color: color.optional(),
  style: style.optional(),
  starred: z.boolean().optional().describe("Star (true) or unstar (false)."),
};

// ---- 4.2 trash / purge / bulk ----

export const annotationRefInputShape = { bookId, annotationId };

export const purgeAnnotationInputShape = {
  annotationId: positiveId.describe(
    "ID of a trashed annotation, from list_annotations with status 'trashed'.",
  ),
};

/** `ANNOTATION_BULK_ACTIONS` (packages/types/src/annotation.ts). */
export const ANNOTATION_BULK_ACTIONS = [
  "trash",
  "restore",
  "restyle",
  "star",
  "unstar",
] as const;

/** `AnnotationBulkDto.ids`: 1-500 positive integers. */
export const MAX_BULK_ANNOTATION_IDS = 500;

/** `AnnotationBulkDto` (dto/annotation-hub.dto.ts). */
export const bulkUpdateAnnotationsInputShape = {
  action: z
    .enum(ANNOTATION_BULK_ACTIONS)
    .describe(
      "trash (move active annotations to the trash), restore (bring trashed ones back), restyle (set color and/or style on active ones), star or unstar (active ones).",
    ),
  annotationIds: z
    .array(positiveId)
    .min(1)
    .max(MAX_BULK_ANNOTATION_IDS)
    .describe(
      "1-500 annotation IDs from list_annotations or get_annotations (duplicates are sent once).",
    ),
  color: color.optional().describe("restyle only: the new colour (1-20 chars)."),
  style: style.optional().describe("restyle only: the new style."),
};

// ---- 4.3 bookmarks ----

const bookmarkId = positiveId.describe("Bookmark ID (the id field) from get_bookmarks.");

/** `CreateBookmarkDto` (bookmark/dto/create-bookmark.dto.ts). */
export const createBookmarkInputShape = {
  bookId,
  cfi: z
    .string()
    .min(1)
    .max(2000)
    .describe(
      "EPUB CFI of the position (max 2000 chars), taken from get_bookmarks or get_annotations. MCP section indices are not CFIs.",
    ),
  title: z.string().min(1).max(500).describe("Bookmark title (1-500 chars)."),
  bookFileId: positiveId
    .optional()
    .describe("The book file the CFI belongs to (a file ID from get_book)."),
};

/** `UpdateBookmarkDto`: title trimmed, non-empty, max 500; note trimmed, max 4000, null or blank clears. */
export const updateBookmarkInputShape = {
  bookId,
  bookmarkId,
  title: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .optional()
    .describe("New title (1-500 chars)."),
  note: z
    .string()
    .trim()
    .max(4000)
    .nullable()
    .optional()
    .describe("New note (max 4000 chars); null or a blank string clears it."),
};

export const bookmarkRefInputShape = { bookId, bookmarkId };

// ---- 4.4 export ----

/** `AnnotationExportQueryDto.format` (dto/annotation-hub.dto.ts). */
export const ANNOTATION_EXPORT_FORMATS = ["md", "csv", "json"] as const;

/**
 * `AnnotationExportQueryDto`: `format` plus the `AnnotationHubQueryDto` filters
 * the export applies (the hub service's buildFilters). Paging and sort fields
 * are accepted by the DTO but ignored by the export, so they are not offered.
 * Filter shapes are list_annotations' own (tool-inputs.ts).
 */
export const exportAnnotationsInputShape = {
  format: z
    .enum(ANNOTATION_EXPORT_FORMATS)
    .default("md")
    .describe("md (Markdown, grouped by book), csv or json. Default md."),
  bookId: annotationHubInputShape.bookId.describe(
    "Only this book's annotations (book ID from list_annotations or list_annotated_books).",
  ),
  search: annotationHubInputShape.search.describe("Text/note search (max 200 chars)."),
  chapter: annotationHubInputShape.chapter.describe("Chapter title (max 500 chars)."),
  colors: annotationHubInputShape.colors.describe("Colour values; sent comma-separated."),
  styles: annotationHubInputShape.styles.describe("Styles; sent comma-separated."),
  origins: annotationHubInputShape.origins.describe(
    "Origins (web, koreader, kobo, import); sent comma-separated.",
  ),
  dateFrom: annotationHubInputShape.dateFrom.describe(
    "Earliest highlight date or date-time (ISO).",
  ),
  dateTo: annotationHubInputShape.dateTo.describe(
    "Latest highlight date or date-time (ISO).",
  ),
  hasNote: annotationHubInputShape.hasNote.describe(
    "true: only annotations with a note.",
  ),
  needsReview: annotationHubInputShape.needsReview.describe(
    "true: only annotations BookOrbit flags as needing review.",
  ),
  status: annotationHubInputShape.status.describe("active (default) or trashed."),
};
