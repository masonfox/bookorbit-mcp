import { test } from "node:test";
import assert from "node:assert/strict";
import { maintenanceTimeouts } from "../src/admin-maintenance-tools.js";
import { adminTools, json } from "./helpers.js";

/** A synthetic SSE response of `data:` events; `hang` keeps it open after the last one. */
function sse(events: unknown[], opts: { hang?: boolean } = {}) {
  const encoder = new TextEncoder();
  let cancelled = false;
  let index = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index < events.length) {
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify(events[index++])}\n\n`),
        );
        return;
      }
      if (!opts.hang) {
        controller.close();
        return;
      }
      return new Promise<void>(() => undefined);
    },
    cancel() {
      cancelled = true;
    },
  });
  const response = new Response(body, {
    headers: { "content-type": "text/event-stream" },
  });
  return { response, cancelled: () => cancelled };
}

const paths = (h: ReturnType<typeof adminTools>) =>
  h.requests.map((r) => `${r.method} ${r.path}`);

// ---- 6.1 scans and covers ----

test("scan_library sends one POST and reports a 202 as scan started", async () => {
  const h = adminTools(() => json({ jobId: 77 }, 202));
  const { result, data } = await h.call("scan_library", { libraryId: 4 });
  assert.ok(!result.isError);
  assert.deepEqual(paths(h), ["POST /scanner/libraries/4/scan"]);
  const out = data as Record<string, unknown>;
  assert.equal(out.httpStatus, 202);
  assert.equal(out.status, "scan started");
  assert.deepEqual(out.result, { jobId: 77 });
  assert.match(String(out.next), /get_scan_history/);
  const cfg = h.configs.get("scan_library")!;
  assert.match(cfg.description!, /^WRITE:/);
  assert.equal(cfg.annotations!.readOnlyHint, false);
  assert.equal(cfg.annotations!.openWorldHint, false);
});

test("scan_library: a 502 is sent once and reported unconfirmed", async () => {
  const h = adminTools(() => json({ message: "bad gateway" }, 502));
  const { result, text } = await h.call("scan_library", { libraryId: 4 });
  assert.equal(result.isError, true);
  assert.equal(h.requests.length, 1);
  assert.match(text, /Outcome unconfirmed/);
  assert.match(text, /get_scan_history/);
});

test("scan_library: a 409 is a refusal without the unconfirmed note", async () => {
  const h = adminTools(() =>
    json({ statusCode: 409, message: "A scan is already starting for library 4" }, 409),
  );
  const { result, text } = await h.call("scan_library", { libraryId: 4 });
  assert.equal(result.isError, true);
  assert.match(text, /409/);
  assert.doesNotMatch(text, /Outcome unconfirmed/);
});

test("get_scan_history defaults to limit=5 and passes an explicit limit", async () => {
  const h = adminTools(() => json([{ id: 1, status: "completed" }]));
  const { data } = await h.call("get_scan_history", { libraryId: 2 });
  assert.deepEqual(data, [{ id: 1, status: "completed" }]);
  await h.call("get_scan_history", { libraryId: 2, limit: 50 });
  assert.deepEqual(paths(h), [
    "GET /scanner/libraries/2/scan-history?limit=5",
    "GET /scanner/libraries/2/scan-history?limit=50",
  ]);
  assert.equal(h.configs.get("get_scan_history")!.annotations!.readOnlyHint, true);
});

test("get_scan_history refuses a limit outside 1-50", async () => {
  const h = adminTools(() => json([]));
  await assert.rejects(h.call("get_scan_history", { libraryId: 2, limit: 51 }));
  await assert.rejects(h.call("get_scan_history", { libraryId: 2, limit: 0 }));
  assert.equal(h.requests.length, 0);
});

test("refresh_library_covers sends one POST to refresh-covers", async () => {
  const h = adminTools(() => json({ queued: 12 }, 202));
  const { result, data } = await h.call("refresh_library_covers", { libraryId: 2 });
  assert.ok(!result.isError);
  assert.deepEqual(paths(h), ["POST /scanner/libraries/2/refresh-covers"]);
  assert.deepEqual((data as { result: unknown }).result, { queued: 12 });
  assert.match(h.configs.get("refresh_library_covers")!.description!, /^WRITE:/);
});

// ---- 6.2 metadata fetch ----

test("get_metadata_fetch_status reads the status route", async () => {
  const h = adminTools(() => json({ pending: 3, failed: 1, paused: false }));
  const { data } = await h.call("get_metadata_fetch_status");
  assert.deepEqual(paths(h), ["GET /book-metadata-fetch/status"]);
  assert.deepEqual(data, { pending: 3, failed: 1, paused: false });
  assert.equal(
    h.configs.get("get_metadata_fetch_status")!.annotations!.readOnlyHint,
    true,
  );
});

test("get_metadata_fetch_failures pages one-based with default limit 50", async () => {
  const h = adminTools(() => json({ items: [], total: 0, page: 1, limit: 50 }));
  await h.call("get_metadata_fetch_failures", { page: 2, limit: 25 });
  await h.call("get_metadata_fetch_failures");
  assert.deepEqual(paths(h), [
    "GET /book-metadata-fetch/failed?page=2&limit=25",
    "GET /book-metadata-fetch/failed?page=1&limit=50",
  ]);
  await assert.rejects(h.call("get_metadata_fetch_failures", { limit: 101 }));
  await assert.rejects(h.call("get_metadata_fetch_failures", { page: 0 }));
});

test("metadata_fetch_control maps each action to its path", async () => {
  const cases: Array<[Record<string, unknown>, string, unknown]> = [
    [{ action: "run" }, "/book-metadata-fetch/run", undefined],
    [{ action: "run", libraryId: 3 }, "/book-metadata-fetch/run/3", undefined],
    [
      { action: "run", libraryId: 3, ignoreCache: true },
      "/book-metadata-fetch/run/3",
      { ignoreCache: true },
    ],
    [
      { action: "run", ignoreCache: false },
      "/book-metadata-fetch/run",
      { ignoreCache: false },
    ],
    [{ action: "pause" }, "/book-metadata-fetch/pause", undefined],
    [{ action: "resume" }, "/book-metadata-fetch/resume", undefined],
    [{ action: "cancel" }, "/book-metadata-fetch/cancel", undefined],
    [{ action: "retry_failed" }, "/book-metadata-fetch/retry-failed", undefined],
  ];
  for (const [args, path, body] of cases) {
    const h = adminTools(() => json({ ok: true }, 201));
    const { result, data } = await h.call("metadata_fetch_control", args);
    assert.ok(!result.isError, JSON.stringify(args));
    assert.equal(h.requests.length, 1);
    assert.equal(h.requests[0].method, "POST");
    assert.equal(h.requests[0].path, path);
    assert.deepEqual(h.requests[0].body, body);
    assert.equal((data as { action: string }).action, args.action);
  }
  const cfg = adminTools(() => json({})).configs.get("metadata_fetch_control")!;
  assert.match(cfg.description!, /^WRITE:/);
  assert.equal(cfg.annotations!.readOnlyHint, false);
  assert.equal(cfg.annotations!.openWorldHint, true);
});

test("metadata_fetch_control refuses misplaced arguments before sending", async () => {
  for (const args of [
    { action: "pause", libraryId: 3 },
    { action: "cancel", ignoreCache: true },
    { action: "retry_failed", libraryId: 1, ignoreCache: false },
  ]) {
    const h = adminTools(() => json({}));
    const { result, text } = await h.call("metadata_fetch_control", args);
    assert.equal(result.isError, true);
    assert.equal(h.requests.length, 0);
    assert.match(text, /Nothing was sent/);
    assert.match(text, /only valid with action "run"/);
  }
});

// ---- 6.3 missing resources ----

test("get_missing_resources reads the report", async () => {
  const report = { missingBooks: 2, brokenCovers: 0, orphanedCoverDirs: 1 };
  const h = adminTools(() => json(report));
  const { data } = await h.call("get_missing_resources");
  assert.deepEqual(paths(h), ["GET /maintenance/missing-resources"]);
  assert.deepEqual(data, report);
  const cfg = h.configs.get("get_missing_resources")!;
  assert.match(cfg.description!, /library_delete_books/);
  assert.equal(cfg.annotations!.readOnlyHint, true);
});

test("get_missing_resources: a 403 names library_delete_books", async () => {
  for (const message of ["Missing permission: library_delete_books", "Forbidden"]) {
    const h = adminTools(() => json({ statusCode: 403, message }, 403));
    const { result, text } = await h.call("get_missing_resources");
    assert.equal(result.isError, true);
    assert.match(text, /403/);
    assert.match(text, /library_delete_books/);
  }
});

test("no clean or sweep tool is registered", () => {
  const { names } = adminTools(() => json({}));
  assert.ok(names.includes("get_missing_resources"));
  assert.deepEqual(
    names.filter((name) => /clean|sweep/i.test(name)),
    [],
  );
});

// ---- 6.4 write metadata to files ----

test("write_metadata_to_files returns the done summary with a dry run by default", async () => {
  const stream = sse([
    { bookId: 1, status: "success" },
    { bookId: 2, status: "skipped", reason: "no changes" },
    { bookId: 3, status: "success" },
    { done: true, processed: 3, succeeded: 3, failed: 0, skipped: 0 },
  ]);
  const h = adminTools(() => stream.response);
  const { result, data } = await h.call("write_metadata_to_files", { libraryId: 5 });
  assert.ok(!result.isError);
  assert.deepEqual(paths(h), ["POST /libraries/5/write-metadata-to-files?dryRun=true"]);
  assert.equal(h.requests[0].headers.accept, "text/event-stream");
  const out = data as Record<string, unknown>;
  assert.equal(out.dryRun, true);
  assert.equal(out.done, true);
  assert.equal(out.processed, 3);
  assert.equal(out.succeeded, 3);
  assert.equal(out.failed, 0);
  assert.equal(out.skipped, 0);
  assert.equal((out.progressSample as unknown[]).length, 3);
  const cfg = h.configs.get("write_metadata_to_files")!;
  assert.match(cfg.description!, /^WRITE:/);
  assert.equal(cfg.annotations!.destructiveHint, true);
});

test("write_metadata_to_files sends dryRun=false when asked", async () => {
  const h = adminTools(
    () =>
      sse([{ done: true, processed: 0, succeeded: 0, failed: 0, skipped: 0 }]).response,
  );
  const { data } = await h.call("write_metadata_to_files", {
    libraryId: 5,
    dryRun: false,
  });
  assert.deepEqual(paths(h), ["POST /libraries/5/write-metadata-to-files?dryRun=false"]);
  assert.equal((data as { dryRun: boolean }).dryRun, false);
});

test("write_metadata_to_files keeps a bounded sample of progress events", async () => {
  const progress = Array.from({ length: 200 }, (_, i) => ({
    bookId: i + 1,
    status: i % 4 === 0 ? "failed" : "success",
    ...(i % 4 === 0 && { reason: "synthetic failure" }),
  }));
  const h = adminTools(
    () =>
      sse([
        ...progress,
        { done: true, processed: 200, succeeded: 150, failed: 50, skipped: 0 },
      ]).response,
  );
  const { data } = await h.call("write_metadata_to_files", { libraryId: 5 });
  const out = data as Record<string, unknown>;
  assert.equal(out.processed, 200);
  assert.equal(out.progressEventsSeen, 200);
  assert.equal((out.progressSample as unknown[]).length, 20);
  assert.equal((out.failureSample as unknown[]).length, 20);
  assert.match(String(out.note), /first 20/);
});

test("write_metadata_to_files: timeout disconnects and reports cancel-on-disconnect", async (t) => {
  const saved = maintenanceTimeouts.writeMetadataToFilesMs;
  maintenanceTimeouts.writeMetadataToFilesMs = 50;
  t.after(() => {
    maintenanceTimeouts.writeMetadataToFilesMs = saved;
  });
  const stream = sse([{ bookId: 1, status: "success" }], { hang: true });
  const h = adminTools(() => stream.response);
  const { result, text } = await h.call("write_metadata_to_files", {
    libraryId: 5,
    dryRun: false,
  });
  assert.equal(result.isError, true);
  assert.equal(h.requests.length, 1);
  assert.ok(stream.cancelled(), "the stream body was cancelled (disconnect)");
  assert.match(text, /cancels this run when the client disconnects/);
  assert.match(text, /some files may already have been written/);
  assert.match(text, /can be re-run/);
  assert.match(text, /"succeeded":1/);
});

test("write_metadata_to_files: timeout before any response also reports cancellation", async (t) => {
  const saved = maintenanceTimeouts.writeMetadataToFilesMs;
  maintenanceTimeouts.writeMetadataToFilesMs = 50;
  t.after(() => {
    maintenanceTimeouts.writeMetadataToFilesMs = saved;
  });
  const h = adminTools(
    (_path, init) =>
      new Promise<Response>((_, reject) => {
        init.signal?.addEventListener("abort", () => reject(init.signal!.reason), {
          once: true,
        });
      }),
  );
  const { result, text } = await h.call("write_metadata_to_files", { libraryId: 5 });
  assert.equal(result.isError, true);
  assert.equal(h.requests.length, 1);
  assert.match(text, /cancels this run when the client disconnects/);
  assert.match(text, /dry run, so no files were changed/);
});

test("write_metadata_to_files: a stream ending without done is incomplete and unconfirmed", async () => {
  const h = adminTools(
    () =>
      sse([
        { bookId: 1, status: "success" },
        { bookId: 2, status: "failed", reason: "synthetic" },
      ]).response,
  );
  const { result, text } = await h.call("write_metadata_to_files", {
    libraryId: 5,
    dryRun: false,
  });
  assert.equal(result.isError, true);
  assert.equal(h.requests.length, 1);
  assert.match(text, /incomplete/);
  assert.match(text, /Outcome unconfirmed/);
  assert.match(text, /"failed":1/);
});

test("write_metadata_to_files: a 400 before the stream is a refusal", async () => {
  const h = adminTools(() =>
    json(
      {
        statusCode: 400,
        message: "Metadata file write is not enabled for this library.",
      },
      400,
    ),
  );
  const { result, text } = await h.call("write_metadata_to_files", {
    libraryId: 5,
    dryRun: false,
  });
  assert.equal(result.isError, true);
  assert.match(text, /not enabled/);
  assert.doesNotMatch(text, /Outcome unconfirmed/);
});
