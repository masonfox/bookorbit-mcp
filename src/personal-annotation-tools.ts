import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BookOrbitClient } from "./bookorbit-client.js";
import { fail } from "./tool-utils.js";
import {
  PERSONAL_DESTRUCTIVE_ANNOTATIONS,
  PERSONAL_OUTPUT_CAP,
  PERSONAL_READ_ANNOTATIONS,
  PERSONAL_OVERWRITE_ANNOTATIONS,
  PERSONAL_WRITE_ANNOTATIONS,
  definedFields,
  okPersonal,
  personalReadGuard,
  personalWriteGuard,
  refuseInput,
} from "./personal-common.js";
import {
  annotationRefInputShape,
  bookmarkRefInputShape,
  bulkUpdateAnnotationsInputShape,
  createAnnotationInputShape,
  createBookmarkInputShape,
  exportAnnotationsInputShape,
  purgeAnnotationInputShape,
  updateAnnotationInputShape,
  updateBookmarkInputShape,
} from "./personal-annotation-schema.js";

/** Which rows each bulk action touches (annotation.repository.ts bulk* methods, v3.10.0). */
const BULK_SKIP_NOTE: Record<string, string> = {
  trash: "trash skips annotations already in the trash",
  restore: "restore skips annotations that are not in the trash",
  restyle: "restyle skips trashed annotations",
  star: "star skips trashed and already-starred annotations",
  unstar: "unstar skips trashed and unstarred annotations",
};

/**
 * Fork: personal tools for annotation and bookmark writes and annotation export
 * (P2.2, tasks 4.1-4.4 of close-api-gaps). Routes audited against BookOrbit
 * v3.10.0 `server/src/modules/annotation/annotation.controller.ts`,
 * `annotation-hub.controller.ts` and `bookmark/bookmark.controller.ts`. These
 * routes need access to the book and act only on the configured user's own rows.
 */

/** The content type BookOrbit's export handler sets per format (annotation-export.service.ts). */
const EXPORT_CONTENT_TYPES = {
  md: "text/markdown",
  csv: "text/csv",
  json: "application/json",
} as const;

/** BookOrbit's export reads at most this many annotations (`findHubAll` default limit). */
const EXPORT_ROW_LIMIT = 5000;

const EXPORT_HINT =
  "The export is longer than this tool returns: narrow it with bookId, status, dateFrom/dateTo, colors, styles, origins, chapter, search, hasNote or needsReview.";

/**
 * Read an export body as text, stopping once it is longer than `max`
 * characters: the rest of the stream is cancelled rather than downloaded.
 * `truncated` means the text read so far exceeds `max` (the full export is
 * longer still, by an unknown amount).
 */
async function readExportText(
  res: Response,
  max: number,
): Promise<{ text: string; truncated: boolean }> {
  if (!res.body) return { text: "", truncated: false };
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return { text: text + decoder.decode(), truncated: false };
      text += decoder.decode(value, { stream: true });
      if (text.length > max) {
        await reader.cancel().catch(() => undefined);
        return { text, truncated: true };
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export function registerPersonalAnnotationTools(
  server: McpServer,
  client: BookOrbitClient,
): void {
  // ---- 4.1 create / update ----

  server.registerTool(
    "create_annotation",
    {
      title: "Create an annotation",
      annotations: PERSONAL_WRITE_ANNOTATIONS,
      description:
        "WRITE: Add a highlight (optionally with a note) to one book for the configured user (POST /books/{bookId}/annotations). Give exactly one location: an EPUB cfi or a pdf rectangle set (pdf also needs bookFileId of a PDF file). " +
        "Take locations (cfi, jumpFileId as bookFileId, pdf) from get_annotations or get_bookmarks; MCP section indices and get_chapter offsets are not CFIs. " +
        "text is required and non-empty with a cfi. Colour defaults to yellow and style to highlight. Returns the new annotation with its id. Not retried after a possibly-applied outcome.",
      inputSchema: createAnnotationInputShape,
    },
    async ({ bookId, text, cfi, pdf, bookFileId, color, style, note, chapterTitle }) => {
      if ((cfi === undefined) === (pdf === undefined))
        return refuseInput("Give exactly one location: cfi or pdf.");
      if (pdf !== undefined && bookFileId === undefined)
        return refuseInput("A pdf annotation needs bookFileId (the PDF file's ID).");
      if (cfi !== undefined && text === "")
        return refuseInput("text must not be empty for a cfi annotation.");
      return personalWriteGuard(async () => {
        const result = await client.adminWrite(
          `/books/${bookId}/annotations`,
          "POST",
          definedFields({ text, cfi, pdf, bookFileId, color, style, note, chapterTitle }),
          "the annotation creation",
        );
        return okPersonal({
          httpStatus: result.httpStatus,
          bookId,
          annotation: result.body,
        });
      }, `look for the highlight with get_annotations (bookId ${bookId}) before creating it again`);
    },
  );

  server.registerTool(
    "update_annotation",
    {
      title: "Update an annotation",
      annotations: PERSONAL_OVERWRITE_ANNOTATIONS,
      description:
        "WRITE: Change one of the configured user's annotations (PATCH /books/{bookId}/annotations/{annotationId}): note (null clears it), color, style and/or starred. Only the fields given change; give at least one. " +
        "A trashed annotation is not found (404); restore it first with bulk_update_annotations action restore. Returns the updated annotation. Not retried after a possibly-applied outcome.",
      inputSchema: updateAnnotationInputShape,
    },
    async ({ bookId, annotationId, note, color, style, starred }) => {
      const body = definedFields({ note, color, style, starred });
      if (Object.keys(body).length === 0)
        return refuseInput(
          "Give at least one of note, color, style or starred to change.",
        );
      return personalWriteGuard(async () => {
        const result = await client.adminWrite(
          `/books/${bookId}/annotations/${annotationId}`,
          "PATCH",
          body,
          "the annotation update",
        );
        return okPersonal({
          httpStatus: result.httpStatus,
          bookId,
          annotationId,
          annotation: result.body,
        });
      }, `read the annotation with get_annotations (bookId ${bookId}) to see whether the change landed`);
    },
  );

  // ---- 4.2 trash / purge / bulk ----

  server.registerTool(
    "delete_annotation",
    {
      title: "Trash an annotation",
      annotations: PERSONAL_DESTRUCTIVE_ANNOTATIONS,
      description:
        "WRITE: Move one of the configured user's annotations to the trash (DELETE /books/{bookId}/annotations/{annotationId}). It disappears from active lists but can be restored with bulk_update_annotations action restore; purge_annotation deletes it for good. " +
        "An annotation already in the trash is not found (404). Not retried after a possibly-applied outcome.",
      inputSchema: annotationRefInputShape,
    },
    async ({ bookId, annotationId }) =>
      personalWriteGuard(async () => {
        const result = await client.adminWrite(
          `/books/${bookId}/annotations/${annotationId}`,
          "DELETE",
          undefined,
          "the annotation deletion",
        );
        return okPersonal({
          httpStatus: result.httpStatus,
          bookId,
          annotationId,
          trashed: true,
        });
      }, `look for annotation ${annotationId} with list_annotations status 'trashed'`),
  );

  server.registerTool(
    "purge_annotation",
    {
      title: "Permanently delete an annotation",
      annotations: PERSONAL_DESTRUCTIVE_ANNOTATIONS,
      description:
        "WRITE: Permanently delete one of the configured user's annotations (DELETE /annotations/{annotationId}). This cannot be undone. " +
        "The annotation must already be in the trash (use delete_annotation first); otherwise BookOrbit answers 404. " +
        "While a synced KOReader/Kobo device has not yet acknowledged the deletion, BookOrbit refuses with 409 ANNOTATION_PURGE_PENDING_DEVICE_SYNC: sync the device first or keep it in the trash. Not retried after a possibly-applied outcome.",
      inputSchema: purgeAnnotationInputShape,
    },
    async ({ annotationId }) =>
      personalWriteGuard(async () => {
        const result = await client.adminWrite(
          `/annotations/${annotationId}`,
          "DELETE",
          undefined,
          "the annotation purge",
        );
        return okPersonal({ httpStatus: result.httpStatus, annotationId, purged: true });
      }, `check whether annotation ${annotationId} is still listed by list_annotations status 'trashed'`),
  );

  server.registerTool(
    "bulk_update_annotations",
    {
      title: "Bulk annotation action",
      annotations: PERSONAL_DESTRUCTIVE_ANNOTATIONS,
      description:
        "WRITE: Apply one action to 1-500 of the configured user's annotations (POST /annotations/bulk): trash, restore (from the trash), restyle (needs color and/or style), star or unstar. color and style are accepted only with restyle. " +
        "Annotations that are not the user's, are in inaccessible libraries, or are not in the state the action applies to are skipped silently: the result's affected count can be lower than requested. Not retried after a possibly-applied outcome.",
      inputSchema: bulkUpdateAnnotationsInputShape,
    },
    async ({ action, annotationIds, color, style }) => {
      const restyling = action === "restyle";
      if (restyling && color === undefined && style === undefined)
        return refuseInput("restyle needs color, style or both.");
      if (!restyling && (color !== undefined || style !== undefined))
        return refuseInput(`color and style apply only to restyle, not ${action}.`);
      const ids = [...new Set(annotationIds)];
      return personalWriteGuard(async () => {
        const result = await client.adminWrite(
          "/annotations/bulk",
          "POST",
          { ids, action, ...definedFields({ color, style }) },
          `the bulk annotation ${action}`,
        );
        const affected = (result.body as { affected?: unknown } | null)?.affected;
        return okPersonal({
          httpStatus: result.httpStatus,
          action,
          requested: ids.length,
          affected: typeof affected === "number" ? affected : null,
          ...(typeof affected !== "number"
            ? { result: result.body, note: "BookOrbit did not report an affected count." }
            : affected < ids.length
              ? {
                  note: `${ids.length - affected} of ${ids.length} were skipped: ${BULK_SKIP_NOTE[action]}, and annotations that are not yours or are in libraries you cannot access are ignored.`,
                }
              : {}),
        });
      }, "check the annotations with list_annotations (status 'active' or 'trashed') before repeating the action");
    },
  );

  // ---- 4.3 bookmarks ----

  server.registerTool(
    "create_bookmark",
    {
      title: "Create a bookmark",
      annotations: PERSONAL_WRITE_ANNOTATIONS,
      description:
        "WRITE: Bookmark a position in one book for the configured user (POST /books/{bookId}/bookmarks) at an EPUB cfi taken from get_bookmarks or get_annotations; MCP section indices are not CFIs. " +
        "If a live bookmark already exists at that CFI, BookOrbit returns it unchanged (title included) instead of adding another; a deleted one there is brought back with the new title. Not retried after a possibly-applied outcome.",
      inputSchema: createBookmarkInputShape,
    },
    async ({ bookId, cfi, title, bookFileId }) =>
      personalWriteGuard(async () => {
        const result = await client.adminWrite(
          `/books/${bookId}/bookmarks`,
          "POST",
          definedFields({ bookFileId, cfi, title }),
          "the bookmark creation",
        );
        return okPersonal({
          httpStatus: result.httpStatus,
          bookId,
          bookmark: result.body,
        });
      }, `look for the bookmark with get_bookmarks (bookId ${bookId})`),
  );

  server.registerTool(
    "update_bookmark",
    {
      title: "Update a bookmark",
      annotations: PERSONAL_OVERWRITE_ANNOTATIONS,
      description:
        "WRITE: Rename one of the configured user's bookmarks and/or set its note (PATCH /books/{bookId}/bookmarks/{bookmarkId}). Give at least one of title or note; null or a blank note clears it. Not retried after a possibly-applied outcome.",
      inputSchema: updateBookmarkInputShape,
    },
    async ({ bookId, bookmarkId, title, note }) => {
      const body = definedFields({ title, note });
      if (Object.keys(body).length === 0)
        return refuseInput("Give at least one of title or note to change.");
      return personalWriteGuard(async () => {
        const result = await client.adminWrite(
          `/books/${bookId}/bookmarks/${bookmarkId}`,
          "PATCH",
          body,
          "the bookmark update",
        );
        return okPersonal({
          httpStatus: result.httpStatus,
          bookId,
          bookmarkId,
          bookmark: result.body,
        });
      }, `read the bookmark with get_bookmarks (bookId ${bookId}) to see whether the change landed`);
    },
  );

  server.registerTool(
    "delete_bookmark",
    {
      title: "Delete a bookmark",
      annotations: PERSONAL_DESTRUCTIVE_ANNOTATIONS,
      description:
        "WRITE: Delete one of the configured user's bookmarks (DELETE /books/{bookId}/bookmarks/{bookmarkId}). There is no restore tool; create_bookmark at the same CFI brings it back with a new title. Not retried after a possibly-applied outcome.",
      inputSchema: bookmarkRefInputShape,
    },
    async ({ bookId, bookmarkId }) =>
      personalWriteGuard(async () => {
        const result = await client.adminWrite(
          `/books/${bookId}/bookmarks/${bookmarkId}`,
          "DELETE",
          undefined,
          "the bookmark deletion",
        );
        return okPersonal({
          httpStatus: result.httpStatus,
          bookId,
          bookmarkId,
          deleted: true,
        });
      }, `check whether bookmark ${bookmarkId} is still listed by get_bookmarks (bookId ${bookId})`),
  );

  // ---- 4.4 export ----

  server.registerTool(
    "export_annotations",
    {
      title: "Export annotations",
      annotations: PERSONAL_READ_ANNOTATIONS,
      description:
        "Export the configured user's highlights and notes as Markdown, CSV or JSON text (GET /annotations/export), library-wide or narrowed with list_annotations' filters (book, text, chapter, colour, style, origin, date, note, review, active/trashed). " +
        `Rows come book by book in reading order; BookOrbit exports at most ${EXPORT_ROW_LIMIT} annotations. The text is returned as BookOrbit produced it, cut at about 60,000 characters with a note to narrow the filters. Use list_annotations for paged, structured results.`,
      inputSchema: exportAnnotationsInputShape,
    },
    async ({ format, colors, styles, origins, ...filters }) =>
      personalReadGuard(async () => {
        const params = new URLSearchParams({ format });
        const query = {
          ...filters,
          colors: colors?.join(","),
          styles: styles?.join(","),
          origins: origins?.join(","),
        };
        for (const [key, value] of Object.entries(query))
          if (value !== undefined) params.set(key, String(value));
        const res = await client.adminRead(`/annotations/export?${params}`);
        const contentType = res.headers.get("content-type") ?? "";
        if (!contentType.toLowerCase().startsWith(EXPORT_CONTENT_TYPES[format])) {
          await res.body?.cancel().catch(() => undefined);
          return fail(
            `BookOrbit answered the ${format} export with content type '${contentType || "none"}' instead of ${EXPORT_CONTENT_TYPES[format]}; nothing usable was returned.`,
          );
        }
        const { text, truncated } = await readExportText(res, PERSONAL_OUTPUT_CAP);
        if (text === "")
          return okPersonal({ format, note: "BookOrbit returned an empty export." });
        if (!truncated) return okPersonal(text, { hint: EXPORT_HINT });
        const note =
          "\n\n[output truncated] " +
          JSON.stringify({
            truncated: true,
            originalLength: `at least ${text.length} characters`,
            hint: EXPORT_HINT,
          });
        return okPersonal(
          text.slice(0, Math.max(0, PERSONAL_OUTPUT_CAP - note.length)) + note,
        );
      }),
  );
}
