import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  BookOrbitError,
  readResponseBody,
  type BookOrbitClient,
} from "./bookorbit-client.js";
import {
  ADMIN_DESTRUCTIVE_ANNOTATIONS,
  ADMIN_IDEMPOTENT_WRITE_ANNOTATIONS,
  ADMIN_READ_ANNOTATIONS,
  ADMIN_WRITE_ANNOTATIONS,
  adminWriteGuard,
  okCapped,
  unconfirmedNote,
  withOpenWorld,
} from "./admin-tools.js";
import {
  maintenanceLibraryInput,
  metadataFetchControlInput,
  metadataFetchFailuresInput,
  scanHistoryInput,
  writeMetadataToFilesInput,
} from "./admin-schema.js";
import { readSseEvents } from "./admin-sse.js";
import { errorText, fail, guard, type ToolResult } from "./tool-utils.js";

/**
 * Fork: library maintenance admin tools (tasks 6.1-6.4): scans, cover
 * refresh, the metadata-fetch queue, the missing-resources report and
 * write_metadata_to_files. Schemas live in the maintenance section of
 * admin-schema.ts. Routes checked against BookOrbit v3.10.0 (scanner,
 * book-metadata-fetch, maintenance/missing-resources and library controllers).
 * The missing-resources clean and sweep endpoints are deliberately not tools.
 */

/**
 * Time budgets, in milliseconds. `writeMetadataToFiles` stays under typical
 * 300-second gateway limits; tests shorten it.
 */
export const maintenanceTimeouts = { writeMetadataToFilesMs: 280_000 };

/** Progress events kept in `write_metadata_to_files` output (each list). */
const PROGRESS_SAMPLE_SIZE = 20;

async function readJson(client: BookOrbitClient, path: string): Promise<unknown> {
  return readResponseBody(await client.adminRead(path));
}

const MISSING_RESOURCES_PERMISSION_NOTE =
  "BookOrbit requires the library_delete_books permission for GET /maintenance/missing-resources (not just manage_libraries); an API key must also be granted it.";

const METADATA_FETCH_PATHS = {
  pause: "/book-metadata-fetch/pause",
  resume: "/book-metadata-fetch/resume",
  cancel: "/book-metadata-fetch/cancel",
  retry_failed: "/book-metadata-fetch/retry-failed",
} as const;

type ProgressEvent = {
  bookId?: number;
  status?: string;
  reason?: string;
};

export function registerMaintenanceAdminTools(
  server: McpServer,
  client: BookOrbitClient,
): void {
  // ---- scans and covers (6.1) ----

  server.registerTool(
    "scan_library",
    {
      title: "Scan a library",
      annotations: ADMIN_WRITE_ANNOTATIONS,
      description:
        "WRITE: Start a manual scan of one library (POST /scanner/libraries/{libraryId}/scan): BookOrbit looks for added, changed and missing files in the background. " +
        "Returns at once with the scan job ID (202); check progress with get_scan_history. A 409 means a scan is already starting. " +
        "Needs manage_libraries. Sent once, never retried.",
      inputSchema: maintenanceLibraryInput,
    },
    async ({ libraryId }) =>
      adminWriteGuard(async () => {
        const res = await client.adminWrite(
          `/scanner/libraries/${libraryId}/scan`,
          "POST",
          undefined,
          "the library scan",
        );
        return okCapped({
          httpStatus: res.httpStatus,
          libraryId,
          status: res.httpStatus === 202 ? "scan started" : "accepted",
          result: res.body,
          next: `Check progress with get_scan_history (libraryId ${libraryId}).`,
        });
      }, `check get_scan_history for library ${libraryId}`),
  );

  server.registerTool(
    "get_scan_history",
    {
      title: "Get scan history",
      annotations: ADMIN_READ_ANNOTATIONS,
      description:
        "Recent scans of one library, newest first (GET /scanner/libraries/{libraryId}/scan-history): status, trigger, start/end times and added/changed/missing counts. " +
        "limit 1-50 (default 5); BookOrbit v3.10.0 returns at most 10. Needs manage_libraries and access to the library.",
      inputSchema: scanHistoryInput,
    },
    async ({ libraryId, limit }) =>
      guard(async () =>
        okCapped(
          await readJson(
            client,
            `/scanner/libraries/${libraryId}/scan-history?limit=${limit ?? 5}`,
          ),
        ),
      ),
  );

  server.registerTool(
    "refresh_library_covers",
    {
      title: "Refresh library covers",
      annotations: ADMIN_IDEMPOTENT_WRITE_ANNOTATIONS,
      description:
        "WRITE: Re-extract the covers of every book in one library from its files, in the background (POST /scanner/libraries/{libraryId}/refresh-covers). " +
        "Returns the number of books queued. Needs manage_libraries. Sent once, never retried.",
      inputSchema: maintenanceLibraryInput,
    },
    async ({ libraryId }) =>
      adminWriteGuard(async () => {
        const res = await client.adminWrite(
          `/scanner/libraries/${libraryId}/refresh-covers`,
          "POST",
          undefined,
          "the cover refresh",
        );
        return okCapped({
          httpStatus: res.httpStatus,
          libraryId,
          status: "cover refresh started",
          result: res.body,
        });
      }, `check the library's book covers (get_book) before queueing another refresh of library ${libraryId}`),
  );

  // ---- metadata fetch queue (6.2) ----

  server.registerTool(
    "get_metadata_fetch_status",
    {
      title: "Get metadata fetch status",
      annotations: ADMIN_READ_ANNOTATIONS,
      description:
        "The automatic metadata-fetch queue (GET /book-metadata-fetch/status): pending/running/failed counts, whether it is paused, and the current session. " +
        "Needs manage_metadata_config.",
      inputSchema: {},
    },
    async () =>
      guard(async () => okCapped(await readJson(client, "/book-metadata-fetch/status"))),
  );

  server.registerTool(
    "get_metadata_fetch_failures",
    {
      title: "Get metadata fetch failures",
      annotations: ADMIN_READ_ANNOTATIONS,
      description:
        "Failed metadata-fetch queue items, a page at a time (GET /book-metadata-fetch/failed): { items, total, page, limit }. " +
        "page starts at 1; limit 1-100 (default 50). Requeue them with metadata_fetch_control action retry_failed. Needs manage_metadata_config.",
      inputSchema: metadataFetchFailuresInput,
    },
    async ({ page, limit }) =>
      guard(async () =>
        okCapped(
          await readJson(
            client,
            `/book-metadata-fetch/failed?page=${page ?? 1}&limit=${limit ?? 50}`,
          ),
          { hint: "Use a smaller limit or a later page to see the rest." },
        ),
      ),
  );

  server.registerTool(
    "metadata_fetch_control",
    {
      title: "Control metadata fetching",
      annotations: withOpenWorld(ADMIN_DESTRUCTIVE_ANNOTATIONS),
      description:
        "WRITE: Control BookOrbit's automatic metadata fetch, which queries external metadata providers and applies their answers to unlocked fields of eligible books. " +
        "Actions: run (POST /book-metadata-fetch/run, or /run/{libraryId} with libraryId; ignoreCache true re-queries providers), pause, resume, cancel (drops pending items), retry_failed (POST /retry-failed). " +
        "libraryId and ignoreCache are accepted only with run. Check the effect with get_metadata_fetch_status. Needs manage_metadata_config. Sent once, never retried.",
      inputSchema: metadataFetchControlInput,
    },
    async ({ action, libraryId, ignoreCache }) => {
      if (action !== "run") {
        const misplaced = [
          libraryId !== undefined && "libraryId",
          ignoreCache !== undefined && "ignoreCache",
        ].filter(Boolean);
        if (misplaced.length)
          return fail(
            `Nothing was sent: ${misplaced.join(" and ")} ${misplaced.length > 1 ? "are" : "is"} only valid with action "run", not "${action}". Remove ${misplaced.length > 1 ? "them" : "it"} and call again.`,
          );
      }
      const path =
        action === "run"
          ? libraryId !== undefined
            ? `/book-metadata-fetch/run/${libraryId}`
            : "/book-metadata-fetch/run"
          : METADATA_FETCH_PATHS[action];
      const body =
        action === "run" && ignoreCache !== undefined ? { ignoreCache } : undefined;
      return adminWriteGuard(async () => {
        const res = await client.adminWrite(
          path,
          "POST",
          body,
          `the metadata fetch ${action}`,
        );
        return okCapped({
          httpStatus: res.httpStatus,
          action,
          ...(libraryId !== undefined && { libraryId }),
          ...(ignoreCache !== undefined && { ignoreCache }),
          result: res.body,
        });
      }, "check the queue with get_metadata_fetch_status");
    },
  );

  // ---- missing resources (6.3) ----

  server.registerTool(
    "get_missing_resources",
    {
      title: "Get missing resources",
      annotations: ADMIN_READ_ANNOTATIONS,
      description:
        "Report of missing resources across the libraries you can reach (GET /maintenance/missing-resources): books whose files are gone, broken cover references and orphaned cover folders. " +
        "Read-only: this MCP offers no clean or sweep tool; use the BookOrbit web UI to act on the report. " +
        "BookOrbit requires the library_delete_books permission for this route (an API key must also be granted it).",
      inputSchema: {},
    },
    async () => {
      try {
        return okCapped(await readJson(client, "/maintenance/missing-resources"));
      } catch (error) {
        const text = errorText(error);
        return fail(
          error instanceof BookOrbitError &&
            error.status === 403 &&
            !text.includes("library_delete_books")
            ? `${text}\nHint: ${MISSING_RESOURCES_PERMISSION_NOTE}`
            : text,
        );
      }
    },
  );

  // ---- write metadata to files (6.4) ----

  server.registerTool(
    "write_metadata_to_files",
    {
      title: "Write metadata to files",
      annotations: ADMIN_DESTRUCTIVE_ANNOTATIONS,
      description:
        "WRITE: Write BookOrbit's stored metadata into every book file of one library (POST /libraries/{libraryId}/write-metadata-to-files, streamed). " +
        "dryRun defaults to true and only reports what would be written; dryRun false rewrites the files (the library must have file writing enabled). " +
        "Waits up to about 280 seconds for the final summary (processed, succeeded, failed, skipped) and returns a bounded sample of per-book progress. " +
        "If it times out or the connection drops, BookOrbit cancels the run when the client disconnects, so some files may already be written; it can be re-run. " +
        "Run a dry run first. Needs library_edit_metadata and editor access to the library. Sent once, never retried.",
      inputSchema: writeMetadataToFilesInput,
    },
    async ({ libraryId, dryRun }) => {
      const budgetMs = maintenanceTimeouts.writeMetadataToFilesMs;
      const controller = new AbortController();
      const timer = setTimeout(
        () =>
          controller.abort(
            new DOMException(
              `No done event within ${Math.round(budgetMs / 1000)} s.`,
              "TimeoutError",
            ),
          ),
        budgetMs,
      );
      const counts = { success: 0, failed: 0, skipped: 0, other: 0 };
      const sample: ProgressEvent[] = [];
      const failures: ProgressEvent[] = [];
      const progressSoFar = () => ({
        progressEventsSeen:
          counts.success + counts.failed + counts.skipped + counts.other,
        succeeded: counts.success,
        failed: counts.failed,
        skipped: counts.skipped,
      });
      const cancelledText = () =>
        `write_metadata_to_files (libraryId ${libraryId}, dryRun ${dryRun}) did not finish within ${Math.round(budgetMs / 1000)} seconds, so the MCP disconnected. ` +
        "BookOrbit cancels this run when the client disconnects (it stops before the next book)" +
        (dryRun
          ? "; this was a dry run, so no files were changed."
          : ", so some files may already have been written.") +
        ` Progress seen before the disconnect: ${JSON.stringify(progressSoFar())}. ` +
        "It can be re-run (writing is per book, so a rerun redoes completed books); for a large library, the BookOrbit web UI avoids the time limit.";
      const streamWrite = async (): Promise<ToolResult> => {
        const response = await client.adminStream(
          `/libraries/${libraryId}/write-metadata-to-files?dryRun=${dryRun}`,
          "POST",
          undefined,
          "the metadata write to files",
          { signal: controller.signal },
        );
        let done: Record<string, unknown> | undefined;
        for await (const event of readSseEvents(response, {
          signal: controller.signal,
          until: (e) =>
            typeof e.data === "object" &&
            e.data !== null &&
            (e.data as { done?: unknown }).done === true,
        })) {
          const data = event.data as Record<string, unknown> | null;
          if (data && typeof data === "object" && data.done === true) {
            done = data;
            break;
          }
          const progress: ProgressEvent =
            data && typeof data === "object"
              ? (data as ProgressEvent)
              : { reason: String(event.raw) };
          const status = progress.status;
          if (status === "success" || status === "failed" || status === "skipped")
            counts[status] += 1;
          else counts.other += 1;
          if (sample.length < PROGRESS_SAMPLE_SIZE) sample.push(progress);
          if (status === "failed" && failures.length < PROGRESS_SAMPLE_SIZE)
            failures.push(progress);
        }
        if (!done)
          return fail(
            `write_metadata_to_files (libraryId ${libraryId}, dryRun ${dryRun}): the stream ended before BookOrbit sent its done summary, so the run is incomplete and its outcome unconfirmed` +
              (dryRun
                ? " (a dry run changes no files)."
                : "; some files may have been written.") +
              ` Progress seen: ${JSON.stringify(progressSoFar())}.\n` +
              unconfirmedNote(
                "check the library's books (get_book) or the BookOrbit server log; a dry run is safe to repeat",
              ),
          );
        return okCapped({
          libraryId,
          dryRun,
          done: true,
          processed: done.processed,
          succeeded: done.succeeded,
          failed: done.failed,
          skipped: done.skipped,
          progressEventsSeen: progressSoFar().progressEventsSeen,
          progressSample: sample,
          ...(failures.length > 0 && { failureSample: failures }),
          ...(progressSoFar().progressEventsSeen > sample.length && {
            note: `Showing the first ${sample.length} progress events${failures.length ? ` and up to ${PROGRESS_SAMPLE_SIZE} failures` : ""}.`,
          }),
        });
      };
      try {
        return await adminWriteGuard(
          async () => {
            try {
              return await streamWrite();
            } catch (error) {
              // A timeout (before or after the response) means we disconnected.
              if (controller.signal.aborted) return fail(cancelledText());
              throw error;
            }
          },
          dryRun
            ? "a dry run changes no files and is safe to repeat"
            : "check the library's books (get_book) or the BookOrbit server log, and consider a dry run first",
        );
      } finally {
        clearTimeout(timer);
      }
    },
  );
}
