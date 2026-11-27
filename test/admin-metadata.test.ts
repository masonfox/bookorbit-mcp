import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import {
  BOOK_METADATA_LOCK_FIELDS,
  MAX_BULK_EDIT_BOOK_IDS,
  MAX_BULK_REFRESH_BOOK_IDS,
  bulkEditFieldsSchema,
  bulkEditMetadataInputShape,
  bulkRefreshMetadataInputShape,
  setMetadataLocksInputShape,
  updateBookMetadataInputShape,
} from "../src/admin-schema.js";
import {
  ADMIN_DESTRUCTIVE_ANNOTATIONS,
  ADMIN_EXTERNAL_READ_ANNOTATIONS,
  ADMIN_OVERWRITE_ANNOTATIONS,
  withOpenWorld,
} from "../src/admin-tools.js";
import { metadataStreamTiming } from "../src/admin-metadata-tools.js";
import { adminTools, json } from "./helpers.js";

/** Synthetic tests for the metadata admin tools (tasks 4.1-4.4). */

const METADATA_TOOLS = [
  "update_book_metadata",
  "set_metadata_locks",
  "preview_metadata_refresh",
  "refresh_book_metadata",
  "bulk_edit_metadata",
  "bulk_refresh_metadata",
];
const WRITE_TOOLS = METADATA_TOOLS.filter((n) => n !== "preview_metadata_refresh");

const ids = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

/** An SSE response whose body records cancellation; `hang` keeps it open after the chunks. */
function sseResponse(
  chunks: string[],
  opts: { hang?: boolean; headers?: Record<string, string>; status?: number } = {},
) {
  const state = { cancelled: false };
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      if (!opts.hang) controller.close();
    },
    cancel() {
      state.cancelled = true;
    },
  });
  const response = new Response(body, {
    status: opts.status ?? 200,
    headers: { "content-type": "text/event-stream", ...opts.headers },
  });
  return { response, state };
}

// ---- 4.1 schemas ----

test("BOOK_METADATA_LOCK_FIELDS is pinned to BookOrbit v3.10.0 (49 fields)", () => {
  assert.equal(BOOK_METADATA_LOCK_FIELDS.length, 49);
  assert.equal(new Set(BOOK_METADATA_LOCK_FIELDS).size, 49);
  for (const f of ["title", "authors", "cover", "audioCover", "hardcoverId", "narrators"])
    assert.ok((BOOK_METADATA_LOCK_FIELDS as readonly string[]).includes(f), f);
  assert.equal(BOOK_METADATA_LOCK_FIELDS[0], "title");
  assert.equal(BOOK_METADATA_LOCK_FIELDS.at(-1), "audioCover");
});

test("updateBookMetadata shape types common fields and passes others through", () => {
  const schema = z.object(updateBookMetadataInputShape);
  const parsed = schema.parse({
    bookId: 7,
    metadata: {
      title: "T",
      seriesIndex: "2.5",
      hardcoverId: "x",
      audioMetadata: { narrators: ["N"] },
    },
  });
  assert.deepEqual(parsed.metadata, {
    title: "T",
    seriesIndex: "2.5",
    hardcoverId: "x",
    audioMetadata: { narrators: ["N"] },
  });
  assert.ok(schema.safeParse({ bookId: 7, metadata: { title: null } }).success);
  assert.ok(!schema.safeParse({ bookId: 7, metadata: { seriesIndex: "two" } }).success);
  assert.ok(!schema.safeParse({ bookId: 7, metadata: { seriesIndex: 2 } }).success);
  assert.ok(!schema.safeParse({ bookId: 7, metadata: { publishedYear: 99 } }).success);
  assert.ok(
    !schema.safeParse({ bookId: 7, metadata: { publishedDate: "2020" } }).success,
  );
  assert.ok(!schema.safeParse({ bookId: 7, metadata: { authors: "A" } }).success);
  assert.ok(!schema.safeParse({ bookId: 0, metadata: { title: "T" } }).success);
});

test("lock fields schema accepts known fields and rejects unknown or duplicate ones", () => {
  const schema = z.object(setMetadataLocksInputShape);
  assert.ok(schema.safeParse({ bookId: 1, lockedFields: ["title", "cover"] }).success);
  assert.ok(schema.safeParse({ bookId: 1, lockedFields: [] }).success);
  assert.ok(!schema.safeParse({ bookId: 1, lockedFields: ["bogus"] }).success);
  assert.ok(!schema.safeParse({ bookId: 1, lockedFields: ["title", "title"] }).success);
});

test("bulk-edit fields schema is strict, needs a field and non-empty add/remove values", () => {
  const ok = (v: unknown) => bulkEditFieldsSchema.safeParse(v).success;
  assert.ok(
    ok({ genres: { mode: "add", values: ["Sci-Fi"] }, publishedYear: { value: null } }),
  );
  assert.ok(ok({ tags: { mode: "replace", values: [] } }));
  assert.ok(ok({ seriesName: { value: null }, publisher: { value: "P" } }));
  assert.ok(ok({ seriesMemberships: [{ seriesName: "S", seriesIndex: "1" }] }));
  assert.ok(!ok({}));
  assert.ok(!ok({ title: { value: "T" } }));
  assert.ok(!ok({ authors: { mode: "add", values: [] } }));
  assert.ok(!ok({ narrators: { mode: "remove", values: [] } }));
  assert.ok(!ok({ genres: { mode: "set", values: ["x"] } }));
  assert.ok(!ok({ publishedYear: { value: 2001.5 } }));
  assert.ok(!ok({ publisher: { value: "P", extra: 1 } }));
});

test("bulk bookId limits are 50 (edit) and 200 (refresh), unique and positive", () => {
  assert.equal(MAX_BULK_EDIT_BOOK_IDS, 50);
  assert.equal(MAX_BULK_REFRESH_BOOK_IDS, 200);
  const edit = z.object(bulkEditMetadataInputShape);
  const fields = { tags: { mode: "add", values: ["x"] } };
  assert.ok(edit.safeParse({ bookIds: ids(50), fields }).success);
  assert.ok(!edit.safeParse({ bookIds: ids(51), fields }).success);
  assert.ok(!edit.safeParse({ bookIds: [], fields }).success);
  assert.ok(!edit.safeParse({ bookIds: [1, 1], fields }).success);
  assert.ok(!edit.safeParse({ bookIds: [0], fields }).success);
  const refresh = z.object(bulkRefreshMetadataInputShape);
  assert.ok(refresh.safeParse({ bookIds: ids(200) }).success);
  assert.ok(!refresh.safeParse({ bookIds: ids(201) }).success);
  assert.ok(!refresh.safeParse({ bookIds: [3, 3] }).success);
});

// ---- 4.2 registration, annotations, routes ----

test("metadata tools are registered with WRITE: prefixes and the right annotations", () => {
  const h = adminTools(() => json({}));
  for (const name of METADATA_TOOLS) assert.ok(h.names.includes(name), name);
  const cfg = (n: string) => h.configs.get(n)!;
  for (const name of WRITE_TOOLS) {
    assert.match(cfg(name).description!, /^WRITE: /, name);
    assert.equal(cfg(name).annotations!.readOnlyHint, false, name);
    assert.equal(cfg(name).annotations!.destructiveHint, true, name);
  }
  assert.doesNotMatch(cfg("preview_metadata_refresh").description!, /^WRITE:/);
  assert.deepEqual(
    cfg("preview_metadata_refresh").annotations,
    ADMIN_EXTERNAL_READ_ANNOTATIONS,
  );
  assert.deepEqual(cfg("update_book_metadata").annotations, ADMIN_OVERWRITE_ANNOTATIONS);
  assert.deepEqual(cfg("set_metadata_locks").annotations, ADMIN_OVERWRITE_ANNOTATIONS);
  assert.deepEqual(cfg("bulk_edit_metadata").annotations, ADMIN_OVERWRITE_ANNOTATIONS);
  assert.deepEqual(
    cfg("refresh_book_metadata").annotations,
    withOpenWorld(ADMIN_OVERWRITE_ANNOTATIONS),
  );
  assert.deepEqual(
    cfg("bulk_refresh_metadata").annotations,
    withOpenWorld(ADMIN_DESTRUCTIVE_ANNOTATIONS),
  );
  assert.match(
    cfg("update_book_metadata").description!,
    /Locked fields are silently ignored/,
  );
  assert.match(cfg("set_metadata_locks").description!, /replaces the whole lock set/);
  assert.match(cfg("set_metadata_locks").description!, /empty list unlocks every field/);
  assert.match(
    cfg("preview_metadata_refresh").description!,
    /read-only API key still gets 403/,
  );
  const bulk = cfg("bulk_refresh_metadata").description!;
  assert.match(bulk, /does not cancel the run/);
  assert.match(bulk, /Jobs page/);
  assert.match(bulk, /Only 10 bulk runs may be unfinished/);
});

test("update_book_metadata sends typed fields as the exact PATCH body with no query", async () => {
  const h = adminTools(() => json({ id: 7, title: "T" }));
  const { result, data } = await h.call("update_book_metadata", {
    bookId: 7,
    metadata: { title: "T", authors: ["A"], seriesIndex: "2" },
  });
  assert.ok(!result.isError);
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].method, "PATCH");
  assert.equal(h.requests[0].path, "/books/7/metadata");
  assert.deepEqual(h.requests[0].body, { title: "T", authors: ["A"], seriesIndex: "2" });
  assert.deepEqual((data as { result: unknown }).result, { id: 7, title: "T" });
});

test("update_book_metadata passes untyped fields through unchanged", async () => {
  const h = adminTools(() => json({ id: 7 }));
  await h.call("update_book_metadata", { bookId: 7, metadata: { hardcoverId: "x" } });
  assert.deepEqual(h.requests[0].body, { hardcoverId: "x" });
});

test("update_book_metadata refuses empty metadata before sending", async () => {
  const h = adminTools(() => json({}));
  const { result, text } = await h.call("update_book_metadata", {
    bookId: 7,
    metadata: {},
  });
  assert.equal(result.isError, true);
  assert.match(text, /metadata is empty/);
  assert.equal(h.requests.length, 0);
});

test("update_book_metadata adds ?syncFileWrite=true only when requested", async () => {
  const h = adminTools(() => json({ book: { id: 7 } }));
  await h.call("update_book_metadata", {
    bookId: 7,
    metadata: { title: "T" },
    syncFileWrite: true,
  });
  await h.call("update_book_metadata", {
    bookId: 7,
    metadata: { title: "T" },
    syncFileWrite: false,
  });
  assert.equal(h.requests[0].path, "/books/7/metadata?syncFileWrite=true");
  assert.equal(h.requests[1].path, "/books/7/metadata");
});

test("set_metadata_locks sends { lockedFields } as one PATCH", async () => {
  const h = adminTools(() => json({ lockedFields: ["title", "cover"] }));
  const { result } = await h.call("set_metadata_locks", {
    bookId: 3,
    lockedFields: ["title", "cover"],
  });
  assert.ok(!result.isError);
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].method, "PATCH");
  assert.equal(h.requests[0].path, "/books/3/metadata-locks");
  assert.deepEqual(h.requests[0].body, { lockedFields: ["title", "cover"] });
});

test("set_metadata_locks rejects an unknown field in input validation", async () => {
  const h = adminTools(() => json({}));
  await assert.rejects(
    h.call("set_metadata_locks", { bookId: 3, lockedFields: ["bogus"] }),
  );
  assert.equal(h.requests.length, 0);
});

test("preview_metadata_refresh POSTs ?preview=true once and returns the proposal", async () => {
  const h = adminTools(() => json({ proposed: { title: "New" } }));
  const { result, data } = await h.call("preview_metadata_refresh", { bookId: 7 });
  assert.ok(!result.isError);
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].method, "POST");
  assert.equal(h.requests[0].path, "/books/7/refresh-metadata?preview=true");
  assert.equal(h.requests[0].body, undefined);
  assert.deepEqual(data, { bookId: 7, preview: { proposed: { title: "New" } } });
});

test("preview_metadata_refresh output stays within the cap", async () => {
  const h = adminTools(() => json({ description: "x".repeat(200_000) }));
  const { result, text } = await h.call("preview_metadata_refresh", { bookId: 7 });
  assert.ok(!result.isError);
  assert.ok(text.length <= 60_000);
  assert.match(text, /\[output truncated\]/);
});

test("preview_metadata_refresh reports a read-only key's 403 as an error", async () => {
  const h = adminTools(() =>
    json({ message: "API key is read-only", errorCode: "API_KEY_READ_ONLY" }, 403),
  );
  const { result, text } = await h.call("preview_metadata_refresh", { bookId: 7 });
  assert.equal(result.isError, true);
  assert.match(text, /403/);
});

test("refresh_book_metadata sends exactly one POST with no query string", async () => {
  const h = adminTools(() => json({ id: 7 }));
  const { result } = await h.call("refresh_book_metadata", { bookId: 7 });
  assert.ok(!result.isError);
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].method, "POST");
  assert.equal(h.requests[0].path, "/books/7/refresh-metadata");
  assert.equal(h.requests[0].body, undefined);
});

test("refresh_book_metadata on 503 is sent once and reports an unconfirmed outcome", async () => {
  const h = adminTools(() => json({ message: "unavailable" }, 503));
  const { result, text } = await h.call("refresh_book_metadata", { bookId: 7 });
  assert.equal(result.isError, true);
  assert.equal(h.requests.length, 1);
  assert.match(text, /Outcome unconfirmed/);
  assert.match(text, /get_book/);
});

// ---- 4.3 bulk edit ----

test("bulk_edit_metadata sends { bookIds, fields } once", async () => {
  const h = adminTools(() => json({ updated: 2 }));
  const fields = {
    genres: { mode: "add", values: ["Sci-Fi"] },
    publishedYear: { value: null },
  };
  const { result } = await h.call("bulk_edit_metadata", { bookIds: [1, 2], fields });
  assert.ok(!result.isError);
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].method, "POST");
  assert.equal(h.requests[0].path, "/books/bulk-edit-metadata");
  assert.deepEqual(h.requests[0].body, { bookIds: [1, 2], fields });
});

test("bulk_edit_metadata rejects 51 IDs, an empty add, unknown fields and no fields", async () => {
  const h = adminTools(() => json({}));
  const tags = { tags: { mode: "add", values: ["x"] } };
  await assert.rejects(h.call("bulk_edit_metadata", { bookIds: ids(51), fields: tags }));
  await assert.rejects(
    h.call("bulk_edit_metadata", {
      bookIds: [1],
      fields: { authors: { mode: "add", values: [] } },
    }),
  );
  await assert.rejects(
    h.call("bulk_edit_metadata", { bookIds: [1], fields: { title: { value: "T" } } }),
  );
  await assert.rejects(h.call("bulk_edit_metadata", { bookIds: [1], fields: {} }));
  assert.equal(h.requests.length, 0);
});

test("bulk_edit_metadata on 502 sends one request and returns an unconfirmed note", async () => {
  const h = adminTools(() => json({ message: "bad gateway" }, 502));
  const { result, text } = await h.call("bulk_edit_metadata", {
    bookIds: [1, 2],
    fields: { publisher: { value: "P" } },
  });
  assert.equal(result.isError, true);
  assert.equal(h.requests.length, 1);
  assert.match(text, /Outcome unconfirmed/);
  assert.match(text, /Before trying again, read a few of the books with get_book/);
});

test("bulk_edit_metadata reports a 403 as a refusal without the unconfirmed note", async () => {
  const h = adminTools(() =>
    json({ message: "API key is read-only", errorCode: "API_KEY_READ_ONLY" }, 403),
  );
  const { result, text } = await h.call("bulk_edit_metadata", {
    bookIds: [1],
    fields: { language: { value: "en" } },
  });
  assert.equal(result.isError, true);
  assert.equal(h.requests.length, 1);
  assert.doesNotMatch(text, /unconfirmed/i);
});

// ---- 4.4 bulk refresh ----

test("bulk_refresh_metadata returns the run ID and first event, then cancels the body", async () => {
  let stream!: ReturnType<typeof sseResponse>;
  let signal: AbortSignal | undefined;
  const h = adminTools((_path, init) => {
    signal = init.signal ?? undefined;
    stream = sseResponse([": open\n\n", 'data: {"bookId":1,"status":"success"}\n\n'], {
      hang: true,
      headers: { "X-Bulk-Run-Id": "r-1" },
    });
    return stream.response;
  });
  const { result, data } = await h.call("bulk_refresh_metadata", {
    bookIds: [1, 2],
    ignoreCache: true,
  });
  assert.ok(!result.isError);
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].method, "POST");
  assert.equal(h.requests[0].path, "/books/bulk-refresh-metadata");
  assert.deepEqual(h.requests[0].body, { bookIds: [1, 2], ignoreCache: true });
  assert.equal(h.requests[0].headers.accept, "text/event-stream");
  const out = data as {
    runId: string;
    started: boolean;
    firstEvent: unknown;
    note: string;
  };
  assert.equal(out.runId, "r-1");
  assert.equal(out.started, true);
  assert.deepEqual(out.firstEvent, { bookId: 1, status: "success" });
  assert.match(out.note, /continues on the server/);
  assert.equal(stream.state.cancelled, true);
  assert.equal(signal?.aborted, true);
});

test("bulk_refresh_metadata omits ignoreCache when not given", async () => {
  const h = adminTools(
    () =>
      sseResponse(['data: {"bookId":1}\n\n'], { headers: { "X-Bulk-Run-Id": "r-2" } })
        .response,
  );
  await h.call("bulk_refresh_metadata", { bookIds: [5] });
  assert.deepEqual(h.requests[0].body, { bookIds: [5] });
});

test("bulk_refresh_metadata on 429 says 10 runs are unfinished and nothing started", async () => {
  const h = adminTools(() =>
    json(
      {
        message:
          "You already have 10 bulk actions waiting or running. Wait for one to finish, or cancel one in Jobs.",
      },
      429,
    ),
  );
  const { result, text } = await h.call("bulk_refresh_metadata", { bookIds: [1] });
  assert.equal(result.isError, true);
  assert.equal(h.requests.length, 1);
  assert.match(text, /10 bulk runs are already unfinished/);
  assert.match(text, /nothing was started/);
  assert.doesNotMatch(text, /unconfirmed/i);
});

test("bulk_refresh_metadata with a header but no event before the budget still returns the run ID", async () => {
  const saved = metadataStreamTiming.bulkRefreshBudgetMs;
  metadataStreamTiming.bulkRefreshBudgetMs = 50;
  try {
    let stream!: ReturnType<typeof sseResponse>;
    const h = adminTools(() => {
      stream = sseResponse([": open\n\n"], {
        hang: true,
        headers: { "X-Bulk-Run-Id": "r-3" },
      });
      return stream.response;
    });
    const { result, data } = await h.call("bulk_refresh_metadata", { bookIds: [1] });
    assert.ok(!result.isError);
    const out = data as { runId: string; firstEvent: unknown; note: string };
    assert.equal(out.runId, "r-3");
    assert.equal(out.firstEvent, null);
    assert.match(out.note, /No event arrived/);
    assert.match(out.note, /continues on the server/);
    assert.equal(stream.state.cancelled, true);
  } finally {
    metadataStreamTiming.bulkRefreshBudgetMs = saved;
  }
});

test("bulk_refresh_metadata reports an empty selection's done event with no header", async () => {
  const h = adminTools(
    () => sseResponse(['data: {"done":true,"processed":0,"failed":0}\n\n']).response,
  );
  const { result, data } = await h.call("bulk_refresh_metadata", { bookIds: [9] });
  assert.ok(!result.isError);
  const out = data as {
    started: boolean;
    runId: unknown;
    firstEvent: unknown;
    note: string;
  };
  assert.equal(out.started, false);
  assert.equal(out.runId, null);
  assert.deepEqual(out.firstEvent, { done: true, processed: 0, failed: 0 });
  assert.match(out.note, /no run was started/);
});

test("bulk_refresh_metadata on a network failure before the response is unconfirmed", async () => {
  const h = adminTools(() => {
    throw new TypeError("fetch failed");
  });
  const { result, text } = await h.call("bulk_refresh_metadata", { bookIds: [1] });
  assert.equal(result.isError, true);
  assert.equal(h.requests.length, 1);
  assert.match(text, /Outcome unconfirmed/);
  assert.match(text, /Jobs page/);
});

test("bulk_refresh_metadata times out before the header as unconfirmed", async () => {
  const saved = metadataStreamTiming.bulkRefreshBudgetMs;
  metadataStreamTiming.bulkRefreshBudgetMs = 50;
  try {
    const h = adminTools(
      (_path, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(init.signal!.reason), {
            once: true,
          });
        }),
    );
    const { result, text } = await h.call("bulk_refresh_metadata", { bookIds: [1] });
    assert.equal(result.isError, true);
    assert.equal(h.requests.length, 1);
    assert.match(text, /Outcome unconfirmed/);
  } finally {
    metadataStreamTiming.bulkRefreshBudgetMs = saved;
  }
});
