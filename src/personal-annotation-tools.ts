import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BookOrbitClient } from "./bookorbit-client.js";
import {
  PERSONAL_OVERWRITE_ANNOTATIONS,
  PERSONAL_WRITE_ANNOTATIONS,
  okPersonal,
  personalWriteGuard,
  refuseInput,
} from "./personal-tools.js";
import {
  createAnnotationInputShape,
  updateAnnotationInputShape,
} from "./personal-annotation-schema.js";

/**
 * Fork: personal tools for annotation and bookmark writes and annotation export
 * (P2.2, tasks 4.1-4.4 of close-api-gaps). Routes audited against BookOrbit
 * v3.10.0 `server/src/modules/annotation/annotation.controller.ts`,
 * `annotation-hub.controller.ts` and `bookmark/bookmark.controller.ts`. These
 * routes need access to the book and act only on the configured user's own rows.
 */

/** Copy the keys whose value is not `undefined` (send only what the caller gave). */
function defined<T extends object>(fields: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  ) as Partial<T>;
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
        "text is required and non-empty with a cfi. Colour defaults to yellow and style to highlight. Returns the new annotation with its id. Never retried automatically.",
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
          defined({ text, cfi, pdf, bookFileId, color, style, note, chapterTitle }),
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
        "A trashed annotation is not found (404); restore it first with bulk_update_annotations action restore. Returns the updated annotation. Never retried automatically.",
      inputSchema: updateAnnotationInputShape,
    },
    async ({ bookId, annotationId, note, color, style, starred }) => {
      const body = defined({ note, color, style, starred });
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
}
