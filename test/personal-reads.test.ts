import { test } from "node:test";
import assert from "node:assert/strict";
import { PERSONAL_READ_ANNOTATIONS } from "../src/personal-common.js";
import { json, personalTools } from "./helpers.js";

/** Synthetic tests for the account read tools (close-api-gaps tasks 3.4-3.6). */

const READ_TOOLS = [
  "list_notifications",
  "get_achievements",
  "get_browse_counts",
  "list_metadata_providers",
  "get_audiobook_state",
];

test("account read tools are read-only and not labelled WRITE", () => {
  const h = personalTools(() => json({}));
  for (const name of READ_TOOLS) {
    const cfg = h.configs.get(name);
    assert.ok(cfg, name);
    assert.deepEqual(cfg.annotations, PERSONAL_READ_ANNOTATIONS, name);
    assert.equal(cfg.annotations!.readOnlyHint, true, name);
    assert.equal(cfg.annotations!.openWorldHint, false, name);
    assert.doesNotMatch(cfg.description!, /^WRITE:/, name);
  }
});

// ---- 3.4 list_notifications ----

const notification = (id: number) => ({
  id,
  type: "book_request_available",
  title: `Synthetic ${id}`,
  message: null,
  actionUrl: null,
  meta: null,
  read: false,
  count: 1,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
});

function notificationsUpstream(total: number) {
  return (path: string) =>
    path.startsWith("/notifications/unread-count")
      ? json({ count: 3 })
      : json({ items: [notification(21), notification(22)], total });
}

test("list_notifications translates page 2 of 20 to limit=20&offset=20 and adds the unread count", async () => {
  const h = personalTools(notificationsUpstream(45));
  const { result, data } = await h.call("list_notifications", { page: 2, pageSize: 20 });
  assert.ok(!result.isError);
  assert.deepEqual(
    h.requests.map((r) => `${r.method} ${r.path}`),
    ["GET /notifications?limit=20&offset=20", "GET /notifications/unread-count"],
  );
  const d = data as Record<string, unknown>;
  assert.equal(d.page, 2);
  assert.equal(d.pageSize, 20);
  assert.equal(d.total, 45);
  assert.equal(d.unreadCount, 3);
  assert.equal(d.hasMore, true);
  assert.deepEqual(d.notifications, [notification(21), notification(22)]);
});

test("list_notifications defaults to page 1 of 20 and reports the last page", async () => {
  const h = personalTools(notificationsUpstream(2));
  const { data } = await h.call("list_notifications");
  assert.equal(h.requests[0].path, "/notifications?limit=20&offset=0");
  assert.equal((data as { hasMore: boolean }).hasMore, false);
});

test("list_notifications refuses pageSize over 100 and page 0 before sending", async () => {
  const h = personalTools(notificationsUpstream(0));
  await assert.rejects(h.call("list_notifications", { pageSize: 101 }));
  await assert.rejects(h.call("list_notifications", { page: 0 }));
  assert.equal(h.requests.length, 0);
  await h.call("list_notifications", { page: 1, pageSize: 100 });
  assert.equal(h.requests[0].path, "/notifications?limit=100&offset=0");
});

test("list_notifications reports a missing permission as an error", async () => {
  const h = personalTools(() =>
    json({ message: "Missing permission: notification_access" }, 403),
  );
  const { result, text } = await h.call("list_notifications");
  assert.equal(result.isError, true);
  assert.match(text, /notification_access/);
});

// ---- 3.5 get_achievements, get_browse_counts ----

test("get_achievements reads the catalogue or the hints", async () => {
  const h = personalTools((path) =>
    path === "/achievements/hints"
      ? json({ hints: [{ kind: "reading_pace" }] })
      : json({ categories: [], totalEarned: 2, totalAvailable: 40 }),
  );
  const catalogue = await h.call("get_achievements", { kind: "catalogue" });
  const hints = await h.call("get_achievements", { kind: "hints" });
  assert.deepEqual(
    h.requests.map((r) => `${r.method} ${r.path}`),
    ["GET /achievements", "GET /achievements/hints"],
  );
  assert.deepEqual(catalogue.data, {
    kind: "catalogue",
    achievements: { categories: [], totalEarned: 2, totalAvailable: 40 },
  });
  assert.deepEqual(hints.data, {
    kind: "hints",
    achievements: { hints: [{ kind: "reading_pace" }] },
  });
});

test("get_achievements refuses an unknown kind before sending", async () => {
  const h = personalTools(() => json({}));
  await assert.rejects(h.call("get_achievements", { kind: "celebrations" }));
  await assert.rejects(h.call("get_achievements"));
  assert.equal(h.requests.length, 0);
});

test("get_browse_counts reads GET /browse-counts once", async () => {
  const counts = { authors: 4, series: 2, annotations: 9, genres: 3 };
  const h = personalTools(() => json(counts));
  const { result, data } = await h.call("get_browse_counts");
  assert.ok(!result.isError);
  assert.deepEqual(h.requests, [{ method: "GET", path: "/browse-counts", headers: {} }]);
  assert.deepEqual(data, { counts });
});

// ---- 3.6 list_metadata_providers, get_audiobook_state ----

test("list_metadata_providers reads the book or author provider list", async () => {
  const h = personalTools((path) =>
    path === "/authors/metadata/providers"
      ? json([
          { key: "audible", label: "Audible", identifiable: true, supportedFields: [] },
        ])
      : json([{ key: "google", label: "Google Books", identifiable: true }]),
  );
  const book = await h.call("list_metadata_providers", { kind: "book" });
  const author = await h.call("list_metadata_providers", { kind: "author" });
  assert.deepEqual(
    h.requests.map((r) => `${r.method} ${r.path}`),
    ["GET /metadata-fetch/providers", "GET /authors/metadata/providers"],
  );
  assert.deepEqual((book.data as { providers: unknown }).providers, [
    { key: "google", label: "Google Books", identifiable: true },
  ]);
  assert.equal((author.data as { kind: string }).kind, "author");
});

test("list_metadata_providers names the search tools its keys feed", () => {
  const h = personalTools(() => json([]));
  const description = h.configs.get("list_metadata_providers")!.description!;
  assert.match(description, /search_requestable_books/);
  assert.match(description, /search_author_metadata/);
});

test("get_audiobook_state reads each kind under /audiobooks/{bookId}", async () => {
  const h = personalTools(() => json({ positionMs: 1000 }));
  for (const kind of ["bookmarks", "playback-state", "manifest"])
    await h.call("get_audiobook_state", { bookId: 3, kind });
  assert.deepEqual(
    h.requests.map((r) => `${r.method} ${r.path}`),
    [
      "GET /audiobooks/3/bookmarks",
      "GET /audiobooks/3/playback-state",
      "GET /audiobooks/3/manifest",
    ],
  );
  assert.match(h.configs.get("get_audiobook_state")!.description!, /never audio content/);
});

test("get_audiobook_state notes an empty playback state", async () => {
  const h = personalTools(() => new Response("", { status: 200 }));
  const { data } = await h.call("get_audiobook_state", {
    bookId: 3,
    kind: "playback-state",
  });
  assert.deepEqual(data, {
    bookId: 3,
    kind: "playback-state",
    state: null,
    note: "No playback state saved: you have not started this audiobook.",
  });
});

test("get_audiobook_state refuses asset content and bad IDs before sending; 404 is an error", async () => {
  const h = personalTools(() => json({}));
  await assert.rejects(h.call("get_audiobook_state", { bookId: 3, kind: "assets" }));
  await assert.rejects(h.call("get_audiobook_state", { bookId: 0, kind: "manifest" }));
  assert.equal(h.requests.length, 0);
  const missing = personalTools(() =>
    json({ message: "Book has no audiobook assets" }, 404),
  );
  const { result, text } = await missing.call("get_audiobook_state", {
    bookId: 3,
    kind: "manifest",
  });
  assert.equal(result.isError, true);
  assert.match(text, /no audiobook assets/);
});

test("audiobook state output stays within the cap", async () => {
  const h = personalTools(() => json({ chapters: "x".repeat(200_000) }));
  const { result, text } = await h.call("get_audiobook_state", {
    bookId: 3,
    kind: "manifest",
  });
  assert.ok(!result.isError);
  assert.ok(text.length <= 60_000);
});
