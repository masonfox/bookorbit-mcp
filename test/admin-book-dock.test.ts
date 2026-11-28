import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ADMIN_DESTRUCTIVE_ANNOTATIONS,
  ADMIN_OVERWRITE_ANNOTATIONS,
  ADMIN_READ_ANNOTATIONS,
  ADMIN_WRITE_ANNOTATIONS,
} from "../src/admin-tools.js";
import { adminTools, json } from "./helpers.js";

const noContent = () => new Response(null, { status: 204 });
const strip = (h: ReturnType<typeof adminTools>) =>
  h.requests.map(({ method, path, body }) => ({
    method,
    path,
    ...(body !== undefined ? { body } : {}),
  }));

const DOCK_TOOLS = [
  "get_book_dock_summary",
  "list_book_dock_files",
  "get_book_dock_file",
  "get_library",
  "update_book_dock_file",
  "book_dock_apply_fetched",
  "book_dock_retry_fetch",
  "book_dock_set_target",
  "book_dock_discard",
  "book_dock_control",
  "book_dock_preview_finalize",
  "book_dock_finalize",
];

// ---- 5.2 reads ----

test("all Book Dock tools are registered", () => {
  const h = adminTools(() => json({}));
  for (const name of DOCK_TOOLS) assert.ok(h.names.includes(name), name);
});

test("get_book_dock_summary sends both GETs and returns summary and statistics", async () => {
  const h = adminTools((path) =>
    path === "/book-dock/summary"
      ? json({ pending: 2, paused: false })
      : json({ filed: 10 }),
  );
  const { data } = await h.call("get_book_dock_summary");
  assert.deepEqual(strip(h), [
    { method: "GET", path: "/book-dock/summary" },
    { method: "GET", path: "/book-dock/statistics" },
  ]);
  assert.deepEqual(data, {
    summary: { pending: 2, paused: false },
    statistics: { filed: 10 },
  });
  assert.deepEqual(
    h.configs.get("get_book_dock_summary")!.annotations,
    ADMIN_READ_ANNOTATIONS,
  );
});

test("list_book_dock_files sends the filtered one-based query", async () => {
  const page = { items: [{ id: 1 }], total: 51, page: 2, size: 50 };
  const h = adminTools(() => json(page));
  const { data } = await h.call("list_book_dock_files", {
    status: "ready",
    page: 2,
    limit: 50,
  });
  assert.deepEqual(strip(h), [
    { method: "GET", path: "/book-dock/files?status=ready&page=2&limit=50" },
  ]);
  assert.deepEqual(data, page);
});

test("list_book_dock_files page 1 asks for the first page; no filters sends none", async () => {
  const h = adminTools(() => json({ items: [], total: 0, page: 1, size: 20 }));
  await h.call("list_book_dock_files", { page: 1 });
  await h.call("list_book_dock_files", {});
  assert.deepEqual(
    h.requests.map((r) => r.path),
    ["/book-dock/files?page=1", "/book-dock/files"],
  );
});

test("list_book_dock_files encodes every filter", async () => {
  const h = adminTools(() => json({ items: [] }));
  await h.call("list_book_dock_files", {
    needsReview: true,
    readyToFile: false,
    search: "a b&c",
    dock: "unsorted",
    hold: "duplicate",
    sort: "fileName",
    order: "asc",
  });
  assert.equal(
    h.requests[0].path,
    "/book-dock/files?needsReview=true&readyToFile=false&search=a+b%26c&dock=unsorted&hold=duplicate&sort=fileName&order=asc",
  );
});

test("list_book_dock_files rejects limit 101 and a transient status", async () => {
  const h = adminTools(() => json({}));
  await assert.rejects(h.call("list_book_dock_files", { limit: 101 }));
  await assert.rejects(
    h.call("list_book_dock_files", { status: "fetching" }),
    /only pending, ready or error/,
  );
  assert.equal(h.requests.length, 0);
});

test("get_book_dock_file fetches one file", async () => {
  const h = adminTools(() => json({ id: 9, status: "fetching" }));
  const { data } = await h.call("get_book_dock_file", { fileId: 9 });
  assert.deepEqual(strip(h), [{ method: "GET", path: "/book-dock/files/9" }]);
  assert.deepEqual(data, { id: 9, status: "fetching" });
});

test("get_library shapes folders as folderId and path", async () => {
  const h = adminTools(() =>
    json({
      id: 2,
      name: "Synthetic Library",
      organizationMode: "book_folders",
      folders: [
        { id: 5, path: "/data/books-a", createdAt: "2026-01-01T00:00:00Z" },
        { id: 6, path: "/data/books-b", createdAt: "2026-01-02T00:00:00Z" },
      ],
    }),
  );
  const { data } = await h.call("get_library", { libraryId: 2 });
  assert.deepEqual(strip(h), [{ method: "GET", path: "/libraries/2" }]);
  assert.deepEqual(data, {
    libraryId: 2,
    name: "Synthetic Library",
    organizationMode: "book_folders",
    folders: [
      { folderId: 5, path: "/data/books-a" },
      { folderId: 6, path: "/data/books-b" },
    ],
  });
  assert.deepEqual(h.configs.get("get_library")!.annotations, ADMIN_READ_ANNOTATIONS);
});

test("a read error becomes a tool error", async () => {
  const h = adminTools(() => json({ message: "Library Dock file not found" }, 404));
  const { result, text } = await h.call("get_book_dock_file", { fileId: 9 });
  assert.equal(result.isError, true);
  assert.match(text, /404/);
});

// ---- 5.3 writes ----

test("update_book_dock_file sends only the given fields", async () => {
  const h = adminTools(() => json({ id: 9 }));
  const { data } = await h.call("update_book_dock_file", {
    fileId: 9,
    targetLibraryId: 2,
    targetFolderId: 5,
  });
  assert.deepEqual(strip(h), [
    {
      method: "PATCH",
      path: "/book-dock/files/9",
      body: { targetLibraryId: 2, targetFolderId: 5 },
    },
  ]);
  assert.deepEqual(data, { updated: true, file: { id: 9 } });
});

test("update_book_dock_file sends null to clear a target and metadata as given", async () => {
  const h = adminTools(() => json({ id: 9 }));
  await h.call("update_book_dock_file", {
    fileId: 9,
    targetFolderId: null,
    selectedMetadata: { title: "Synthetic", authors: ["Author A"] },
  });
  assert.deepEqual(h.requests[0].body, {
    selectedMetadata: { title: "Synthetic", authors: ["Author A"] },
    targetFolderId: null,
  });
});

test("update_book_dock_file with nothing to change refuses before sending", async () => {
  const h = adminTools(() => json({}));
  const { result, text } = await h.call("update_book_dock_file", { fileId: 9 });
  assert.equal(result.isError, true);
  assert.match(text, /Nothing to change/);
  assert.equal(h.requests.length, 0);
});

for (const [name, path] of [
  ["book_dock_apply_fetched", "/book-dock/files/apply-fetched"],
  ["book_dock_retry_fetch", "/book-dock/files/retry-fetch"],
] as const) {
  test(`${name} posts exactly { fileIds }`, async () => {
    const h = adminTools(() => json({ total: 2, applied: 2 }, 201));
    const { data } = await h.call(name, { fileIds: [1, 2] });
    assert.deepEqual(strip(h), [{ method: "POST", path, body: { fileIds: [1, 2] } }]);
    assert.deepEqual(data, { fileIds: [1, 2], result: { total: 2, applied: 2 } });
  });
}

test("bulk tools reject an empty, duplicate or oversized selection", async () => {
  const h = adminTools(() => json({}));
  for (const name of [
    "book_dock_apply_fetched",
    "book_dock_retry_fetch",
    "book_dock_discard",
  ]) {
    await assert.rejects(h.call(name, { fileIds: [] }));
    await assert.rejects(h.call(name, { fileIds: [1, 1] }));
    await assert.rejects(
      h.call(name, { fileIds: Array.from({ length: 101 }, (_, i) => i + 1) }),
    );
  }
  assert.equal(h.requests.length, 0);
});

test("book_dock_set_target posts fileIds plus targets only", async () => {
  const h = adminTools(() => json({ total: 1, updated: 1, failed: 0 }, 201));
  await h.call("book_dock_set_target", {
    fileIds: [3],
    targetLibraryId: 2,
    targetFolderId: 5,
  });
  assert.deepEqual(strip(h), [
    {
      method: "POST",
      path: "/book-dock/files/set-target",
      body: { fileIds: [3], targetLibraryId: 2, targetFolderId: 5 },
    },
  ]);
});

test("no Book Dock write body carries selectAll, excludedIds or filters", async () => {
  const h = adminTools((path) =>
    path === "/book-dock/files/discard" ? noContent() : json({ ok: true }),
  );
  await h.call("book_dock_apply_fetched", { fileIds: [1] });
  await h.call("book_dock_retry_fetch", { fileIds: [1] });
  await h.call("book_dock_set_target", {
    fileIds: [1],
    targetLibraryId: 2,
    targetFolderId: 5,
  });
  await h.call("book_dock_discard", { fileIds: [1] });
  await h.call("book_dock_preview_finalize", { fileIds: [1] });
  await h.call("book_dock_finalize", { fileIds: [1] });
  assert.equal(h.requests.length, 6);
  for (const r of h.requests) {
    const body = r.body as Record<string, unknown>;
    for (const key of ["selectAll", "excludedIds", "status", "search", "dock", "hold"])
      assert.ok(!(key in body), `${r.path} sent ${key}`);
  }
});

test("book_dock_discard handles a 204 and reports the discarded IDs", async () => {
  const h = adminTools(() => noContent());
  const { result, data } = await h.call("book_dock_discard", { fileIds: [4, 5] });
  assert.ok(!result.isError);
  assert.deepEqual(strip(h), [
    { method: "POST", path: "/book-dock/files/discard", body: { fileIds: [4, 5] } },
  ]);
  assert.deepEqual(data, { discarded: true, fileIds: [4, 5], httpStatus: 204 });
});

test("book_dock_control maps each action to its POST; rescan handles a 204", async () => {
  const h = adminTools((path) =>
    path === "/book-dock/rescan" ? noContent() : json({ paused: path.endsWith("pause") }),
  );
  const pause = await h.call("book_dock_control", { action: "pause" });
  await h.call("book_dock_control", { action: "resume" });
  const rescan = await h.call("book_dock_control", { action: "rescan" });
  assert.deepEqual(strip(h), [
    { method: "POST", path: "/book-dock/pause" },
    { method: "POST", path: "/book-dock/resume" },
    { method: "POST", path: "/book-dock/rescan" },
  ]);
  assert.deepEqual(pause.data, {
    action: "pause",
    done: true,
    summary: { paused: true },
  });
  assert.ok(!rescan.result.isError);
  assert.deepEqual(rescan.data, { action: "rescan", done: true, httpStatus: 204 });
});

test("Book Dock write annotations and WRITE labels", () => {
  const h = adminTools(() => json({}));
  const cfg = (n: string) => h.configs.get(n)!;
  assert.deepEqual(cfg("book_dock_discard").annotations, ADMIN_DESTRUCTIVE_ANNOTATIONS);
  assert.equal(cfg("book_dock_discard").annotations!.destructiveHint, true);
  assert.match(
    cfg("book_dock_discard").description!,
    /cannot be recovered through the MCP/,
  );
  assert.deepEqual(
    cfg("book_dock_apply_fetched").annotations,
    ADMIN_OVERWRITE_ANNOTATIONS,
  );
  assert.deepEqual(cfg("book_dock_set_target").annotations, ADMIN_OVERWRITE_ANNOTATIONS);
  assert.deepEqual(cfg("update_book_dock_file").annotations, ADMIN_OVERWRITE_ANNOTATIONS);
  assert.deepEqual(cfg("book_dock_retry_fetch").annotations, ADMIN_WRITE_ANNOTATIONS);
  assert.equal(cfg("book_dock_control").annotations!.readOnlyHint, false);
  assert.match(cfg("book_dock_control").description!, /manage_book_dock/);
  for (const name of [
    "update_book_dock_file",
    "book_dock_apply_fetched",
    "book_dock_retry_fetch",
    "book_dock_set_target",
    "book_dock_discard",
    "book_dock_control",
    "book_dock_finalize",
  ]) {
    assert.match(cfg(name).description!, /^WRITE:/, name);
    assert.equal(cfg(name).annotations!.readOnlyHint, false, name);
    assert.equal(cfg(name).annotations!.openWorldHint, false, name);
  }
  for (const name of [
    "get_book_dock_summary",
    "list_book_dock_files",
    "get_book_dock_file",
    "get_library",
  ]) {
    assert.deepEqual(cfg(name).annotations, ADMIN_READ_ANNOTATIONS, name);
    assert.doesNotMatch(cfg(name).description!, /^WRITE:/, name);
  }
});

test("a 403 on a bulk write is a refusal without the unconfirmed note", async () => {
  const h = adminTools(() =>
    json({ message: "Read-only API key", code: "API_KEY_READ_ONLY" }, 403),
  );
  const { result, text } = await h.call("book_dock_discard", { fileIds: [1] });
  assert.equal(result.isError, true);
  assert.match(text, /403/);
  assert.doesNotMatch(text, /Outcome unconfirmed/);
  assert.equal(h.requests.length, 1);
});

test("a 502 on a bulk write is sent once with an unconfirmed note", async () => {
  const h = adminTools(() => json({ message: "Bad gateway" }, 502));
  const { result, text } = await h.call("book_dock_set_target", {
    fileIds: [1],
    targetLibraryId: 2,
    targetFolderId: 5,
  });
  assert.equal(result.isError, true);
  assert.equal(h.requests.length, 1);
  assert.match(text, /Outcome unconfirmed/);
  assert.match(text, /list_book_dock_files/);
});

// ---- 5.4 finalize ----

test("book_dock_preview_finalize posts the finalize body and is read-only", async () => {
  const h = adminTools(() => json({ items: [{ fileId: 1, targetPath: "/x" }] }));
  const overrides = [
    {
      fileId: 1,
      libraryId: 2,
      folderId: 5,
      targetFileName: "a.epub",
      joinBook: { bookId: 7 },
    },
  ];
  const { data } = await h.call("book_dock_preview_finalize", {
    fileIds: [1, 2],
    defaultLibraryId: 3,
    defaultFolderId: 8,
    overrides,
  });
  assert.deepEqual(strip(h), [
    {
      method: "POST",
      path: "/book-dock/finalize/preview",
      body: { fileIds: [1, 2], defaultLibraryId: 3, defaultFolderId: 8, overrides },
    },
  ]);
  assert.deepEqual(data, { items: [{ fileId: 1, targetPath: "/x" }] });
  const cfg = h.configs.get("book_dock_preview_finalize")!;
  assert.equal(cfg.annotations!.readOnlyHint, true);
  assert.doesNotMatch(cfg.description!, /^WRITE:/);
  assert.match(cfg.description!, /without filing anything/);
  assert.match(cfg.description!, /write \(not read-only\) API key/);
  assert.match(cfg.description!, /library_upload/);
});

test("book_dock_finalize posts the body once with only fileIds when nothing else is given", async () => {
  const h = adminTools(() => json({ filed: 1 }, 201));
  const { data } = await h.call("book_dock_finalize", { fileIds: [1] });
  assert.deepEqual(strip(h), [
    { method: "POST", path: "/book-dock/finalize", body: { fileIds: [1] } },
  ]);
  assert.deepEqual(data, { fileIds: [1], result: { filed: 1 } });
  const cfg = h.configs.get("book_dock_finalize")!;
  assert.match(cfg.description!, /^WRITE:/);
  assert.equal(cfg.annotations!.idempotentHint, false);
  assert.equal(cfg.annotations!.readOnlyHint, false);
  assert.match(cfg.description!, /library_upload/);
});

for (const name of ["book_dock_preview_finalize", "book_dock_finalize"]) {
  test(`${name} refuses half a default destination before sending`, async () => {
    const h = adminTools(() => json({}));
    const a = await h.call(name, { fileIds: [1], defaultLibraryId: 2 });
    const b = await h.call(name, { fileIds: [1], defaultFolderId: 5 });
    for (const r of [a, b]) {
      assert.equal(r.result.isError, true);
      assert.match(r.text, /defaultLibraryId and defaultFolderId together/);
    }
    assert.equal(h.requests.length, 0);
  });

  test(`${name} refuses an override for a file not selected`, async () => {
    const h = adminTools(() => json({}));
    const r = await h.call(name, {
      fileIds: [1],
      overrides: [{ fileId: 2, libraryId: 3 }],
    });
    assert.equal(r.result.isError, true);
    assert.match(r.text, /not in fileIds/);
    assert.equal(h.requests.length, 0);
  });
}

test("a 503 on book_dock_finalize is sent once and returns an unconfirmed note", async () => {
  const h = adminTools(() => json({ message: "Service unavailable" }, 503));
  const { result, text } = await h.call("book_dock_finalize", {
    fileIds: [1, 2],
    defaultLibraryId: 2,
    defaultFolderId: 5,
  });
  assert.equal(result.isError, true);
  assert.equal(h.requests.length, 1);
  assert.match(text, /Outcome unconfirmed/);
  assert.match(text, /Before trying again, check list_book_dock_files/);
});

test("a 403 on book_dock_preview_finalize reports the refusal", async () => {
  const h = adminTools(() =>
    json({ message: "Read-only API key", code: "API_KEY_READ_ONLY" }, 403),
  );
  const { result, text } = await h.call("book_dock_preview_finalize", { fileIds: [1] });
  assert.equal(result.isError, true);
  assert.match(text, /403/);
  assert.equal(h.requests.length, 1);
});
