import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { readResponseBody, type BookOrbitClient } from "./bookorbit-client.js";
import {
  ADMIN_DESTRUCTIVE_ANNOTATIONS,
  ADMIN_IDEMPOTENT_WRITE_ANNOTATIONS,
  ADMIN_OVERWRITE_ANNOTATIONS,
  ADMIN_READ_ANNOTATIONS,
  ADMIN_WRITE_ANNOTATIONS,
  adminWriteGuard,
  okCapped,
} from "./admin-tools.js";
import {
  bookDockControlInputShape,
  bookDockFileId,
  bookDockFileIdsInputShape,
  bookDockFinalizeInputShape,
  bookDockSetTargetInputShape,
  getLibraryInputShape,
  listBookDockFilesInputShape,
  updateBookDockFileInputShape,
} from "./admin-schema.js";
import { fail, guard, type ToolResult } from "./tool-utils.js";

/**
 * Fork: Book Dock admin tools and the library folder lookup (tasks 5.2-5.4).
 * Schemas live in the book dock section of admin-schema.ts (task 5.1). Bulk
 * actions name files explicitly; `selectAll`, `excludedIds` and filter-based
 * selection are never sent.
 */

const LIST_CHECK = "check the files with list_book_dock_files or get_book_dock_file";

type FinalizeInput = {
  fileIds: number[];
  defaultLibraryId?: number;
  defaultFolderId?: number;
  overrides?: Array<{
    fileId: number;
    libraryId?: number;
    folderId?: number;
    targetFileName?: string;
    joinBook?: { bookId: number };
  }>;
};

/** Refusal text for a finalize input BookOrbit would reject, or undefined. */
function finalizeProblem(input: FinalizeInput): string | undefined {
  if ((input.defaultLibraryId === undefined) !== (input.defaultFolderId === undefined))
    return "Give defaultLibraryId and defaultFolderId together, or neither (find folder IDs with get_library). Nothing was sent.";
  const selected = new Set(input.fileIds);
  const seen = new Set<number>();
  for (const o of input.overrides ?? []) {
    if (!selected.has(o.fileId))
      return `Override fileId ${o.fileId} is not in fileIds. Nothing was sent.`;
    if (seen.has(o.fileId))
      return `fileId ${o.fileId} has more than one override. Nothing was sent.`;
    seen.add(o.fileId);
  }
  return undefined;
}

/** The FinalizeBookDockDto body: explicit fileIds plus the optional destination. */
function finalizeBody(input: FinalizeInput) {
  return {
    fileIds: input.fileIds,
    ...(input.defaultLibraryId !== undefined
      ? {
          defaultLibraryId: input.defaultLibraryId,
          defaultFolderId: input.defaultFolderId,
        }
      : {}),
    ...(input.overrides?.length ? { overrides: input.overrides } : {}),
  };
}

/** A library with its folders shaped as `{ folderId, path }`. */
export function shapeLibrary(raw: unknown) {
  const { id, name, folders, ...rest } = (raw ?? {}) as Record<string, unknown> & {
    id?: unknown;
    name?: unknown;
    folders?: unknown;
  };
  const list = Array.isArray(folders) ? (folders as Array<Record<string, unknown>>) : [];
  return {
    libraryId: id ?? null,
    name: name ?? null,
    ...rest,
    folders: list.map((f) => ({ folderId: f.id ?? null, path: f.path ?? null })),
  };
}

export function registerBookDockAdminTools(
  server: McpServer,
  client: BookOrbitClient,
): void {
  const getJson = async (path: string) => readResponseBody(await client.adminRead(path));

  // ---- reads (5.2) ----

  server.registerTool(
    "get_book_dock_summary",
    {
      title: "Book Dock summary",
      annotations: ADMIN_READ_ANNOTATIONS,
      description:
        "Admin: the Book Dock (import queue) overview: counts by state and whether processing is paused (GET /book-dock/summary), plus statistics (GET /book-dock/statistics). Needs book_dock_access.",
      inputSchema: {},
    },
    async () =>
      guard(async () => {
        const summary = await getJson("/book-dock/summary");
        const statistics = await getJson("/book-dock/statistics");
        return okCapped({ summary, statistics });
      }),
  );

  server.registerTool(
    "list_book_dock_files",
    {
      title: "List Book Dock files",
      annotations: ADMIN_READ_ANNOTATIONS,
      description:
        "Admin: one page of Book Dock import files (GET /book-dock/files) with their status, metadata match and target. Filters: status (pending, ready or error only), needsReview, readyToFile, search, dock, hold; sort and order; page starts at 1, limit 1-100 (default 20). Needs book_dock_access.",
      inputSchema: listBookDockFilesInputShape,
    },
    async (input) =>
      guard(async () => {
        const params = new URLSearchParams();
        if (input.status !== undefined) params.set("status", input.status);
        if (input.needsReview !== undefined)
          params.set("needsReview", String(input.needsReview));
        if (input.readyToFile !== undefined)
          params.set("readyToFile", String(input.readyToFile));
        if (input.search !== undefined) params.set("search", input.search);
        if (input.dock !== undefined) params.set("dock", input.dock);
        if (input.hold !== undefined) params.set("hold", input.hold);
        if (input.sort !== undefined) params.set("sort", input.sort);
        if (input.order !== undefined) params.set("order", input.order);
        // The file list is already one-based upstream.
        if (input.page !== undefined) params.set("page", String(input.page));
        if (input.limit !== undefined) params.set("limit", String(input.limit));
        const query = params.toString();
        const body = await getJson(`/book-dock/files${query ? `?${query}` : ""}`);
        return okCapped(body, {
          hint: "Use a smaller limit, a later page or filters to see the rest.",
        });
      }),
  );

  server.registerTool(
    "get_book_dock_file",
    {
      title: "Get a Book Dock file",
      annotations: ADMIN_READ_ANNOTATIONS,
      description:
        "Admin: one Book Dock file (GET /book-dock/files/{fileId}): status (pending, extracting, fetching, ready or error), embedded, fetched and selected metadata, target library/folder and hold reason. Needs book_dock_access.",
      inputSchema: { fileId: bookDockFileId },
    },
    async ({ fileId }) =>
      guard(async () => okCapped(await getJson(`/book-dock/files/${fileId}`))),
  );

  server.registerTool(
    "get_library",
    {
      title: "Get a library",
      annotations: ADMIN_READ_ANNOTATIONS,
      description:
        "Admin: one library's settings (GET /libraries/{libraryId}) with its folders as { folderId, path }, so Book Dock targets and finalize destinations use real folder IDs. libraryId comes from list_libraries.",
      inputSchema: getLibraryInputShape,
    },
    async ({ libraryId }) =>
      guard(async () => okCapped(shapeLibrary(await getJson(`/libraries/${libraryId}`)))),
  );

  // ---- writes (5.3) ----

  server.registerTool(
    "update_book_dock_file",
    {
      title: "Update a Book Dock file",
      annotations: ADMIN_OVERWRITE_ANNOTATIONS,
      description:
        "WRITE: Change one Book Dock file (PATCH /book-dock/files/{fileId}): replace its selected metadata and/or set its target library and folder (null clears a target). Only the fields given are sent; give at least one. selectedMetadata replaces the whole selection, so read it with get_book_dock_file first. Needs book_dock_access. Never retried automatically.",
      inputSchema: updateBookDockFileInputShape,
    },
    async ({ fileId, ...fields }) => {
      const body: Record<string, unknown> = {};
      if (fields.selectedMetadata !== undefined)
        body.selectedMetadata = fields.selectedMetadata;
      if (fields.targetLibraryId !== undefined)
        body.targetLibraryId = fields.targetLibraryId;
      if (fields.targetFolderId !== undefined)
        body.targetFolderId = fields.targetFolderId;
      if (Object.keys(body).length === 0)
        return fail(
          "Nothing to change: give selectedMetadata, targetLibraryId or targetFolderId. Nothing was sent.",
        );
      return adminWriteGuard(async () => {
        const res = await client.adminWrite(
          `/book-dock/files/${fileId}`,
          "PATCH",
          body,
          "the Book Dock file update",
        );
        return okCapped({ updated: true, file: res.body });
      }, `check the file with get_book_dock_file (fileId ${fileId})`);
    },
  );

  const bulk = (
    name: string,
    title: string,
    path: string,
    annotations: Record<string, boolean>,
    description: string,
    what: string,
  ) =>
    server.registerTool(
      name,
      { title, annotations, description, inputSchema: bookDockFileIdsInputShape },
      async ({ fileIds }) =>
        adminWriteGuard(async () => {
          const res = await client.adminWrite(path, "POST", { fileIds }, what);
          return okCapped({ fileIds, result: res.body });
        }, LIST_CHECK),
    );

  bulk(
    "book_dock_apply_fetched",
    "Apply fetched metadata",
    "/book-dock/files/apply-fetched",
    ADMIN_OVERWRITE_ANNOTATIONS,
    "WRITE: Replace the selected metadata of the named Book Dock files with their fetched metadata (POST /book-dock/files/apply-fetched). Files edited by hand or without fetched metadata are skipped; the result counts total, applied, skipped and skippedEdited. Needs book_dock_access. Never retried automatically.",
    "applying fetched metadata",
  );

  bulk(
    "book_dock_retry_fetch",
    "Retry metadata fetch",
    "/book-dock/files/retry-fetch",
    ADMIN_WRITE_ANNOTATIONS,
    "WRITE: Queue another metadata fetch for the named Book Dock files that are in error (POST /book-dock/files/retry-fetch); other files are left alone. The result counts total and queued. Needs book_dock_access. Never retried automatically.",
    "the metadata fetch retry",
  );

  server.registerTool(
    "book_dock_set_target",
    {
      title: "Set Book Dock target",
      annotations: ADMIN_OVERWRITE_ANNOTATIONS,
      description:
        "WRITE: Set the target library and folder of the named Book Dock files (POST /book-dock/files/set-target), replacing their current targets; null clears one. Find folder IDs with get_library. The result counts total, updated and failed. Needs book_dock_access. Never retried automatically.",
      inputSchema: bookDockSetTargetInputShape,
    },
    async ({ fileIds, targetLibraryId, targetFolderId }) =>
      adminWriteGuard(async () => {
        const res = await client.adminWrite(
          "/book-dock/files/set-target",
          "POST",
          { fileIds, targetLibraryId, targetFolderId },
          "the Book Dock target change",
        );
        return okCapped({ fileIds, targetLibraryId, targetFolderId, result: res.body });
      }, LIST_CHECK),
  );

  server.registerTool(
    "book_dock_discard",
    {
      title: "Discard Book Dock files",
      annotations: ADMIN_DESTRUCTIVE_ANNOTATIONS,
      description:
        "WRITE: Discard the named Book Dock files (POST /book-dock/files/discard). They are removed from the dock and their imported copies deleted (originals kept only where the dock keeps originals); they cannot be recovered through the MCP. Needs book_dock_access. Never retried automatically.",
      inputSchema: bookDockFileIdsInputShape,
    },
    async ({ fileIds }) =>
      adminWriteGuard(async () => {
        const res = await client.adminWrite(
          "/book-dock/files/discard",
          "POST",
          { fileIds },
          "the Book Dock discard",
        );
        return okCapped({ discarded: true, fileIds, httpStatus: res.httpStatus });
      }, LIST_CHECK),
  );

  const controlPaths: Record<"pause" | "resume" | "rescan", string> = {
    pause: "/book-dock/pause",
    resume: "/book-dock/resume",
    rescan: "/book-dock/rescan",
  };

  server.registerTool(
    "book_dock_control",
    {
      title: "Control Book Dock processing",
      annotations: ADMIN_IDEMPOTENT_WRITE_ANNOTATIONS,
      description:
        "WRITE: pause or resume Book Dock processing (POST /book-dock/pause or /resume; returns the summary), or rescan the dock folder for new files (POST /book-dock/rescan). Needs manage_book_dock. Never retried automatically.",
      inputSchema: bookDockControlInputShape,
    },
    async ({ action }) =>
      adminWriteGuard(async () => {
        const res = await client.adminWrite(
          controlPaths[action],
          "POST",
          undefined,
          `the Book Dock ${action}`,
        );
        return okCapped(
          res.body === null
            ? { action, done: true, httpStatus: res.httpStatus }
            : { action, done: true, summary: res.body },
        );
      }, "check the dock state with get_book_dock_summary"),
  );

  // ---- finalize (5.4) ----

  server.registerTool(
    "book_dock_preview_finalize",
    {
      title: "Preview Book Dock filing",
      annotations: ADMIN_READ_ANNOTATIONS,
      description:
        "Admin: preview filing the named Book Dock files into libraries (POST /book-dock/finalize/preview): destinations, file names and duplicates, without filing anything. BookOrbit still treats it as a write route, so it needs a write (not read-only) API key plus book_dock_access and library_upload. defaultLibraryId and defaultFolderId go together or not at all; overrides set a per-file destination, file name or book to join.",
      inputSchema: bookDockFinalizeInputShape,
    },
    async (input) => {
      const problem = finalizeProblem(input);
      if (problem) return fail(problem);
      return guard(async () => {
        const res = await client.adminRead("/book-dock/finalize/preview", {
          method: "POST",
          body: finalizeBody(input),
        });
        return okCapped(await readResponseBody(res));
      });
    },
  );

  server.registerTool(
    "book_dock_finalize",
    {
      title: "File Book Dock files",
      annotations: ADMIN_WRITE_ANNOTATIONS,
      description:
        "WRITE: File the named Book Dock files into libraries (POST /book-dock/finalize), creating books or joining existing ones. Run book_dock_preview_finalize first. defaultLibraryId and defaultFolderId go together or not at all; overrides set a per-file destination, file name or book to join. Needs book_dock_access and library_upload. Not idempotent and never retried automatically: after an unconfirmed outcome, check list_book_dock_files before trying again.",
      inputSchema: bookDockFinalizeInputShape,
    },
    async (input): Promise<ToolResult> => {
      const problem = finalizeProblem(input);
      if (problem) return fail(problem);
      return adminWriteGuard(async () => {
        const res = await client.adminWrite(
          "/book-dock/finalize",
          "POST",
          finalizeBody(input),
          "the Book Dock finalize",
        );
        return okCapped({ fileIds: input.fileIds, result: res.body });
      }, "check list_book_dock_files to see which files are still in the dock");
    },
  );
}
