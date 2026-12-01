import { test } from "node:test";
import assert from "node:assert/strict";
import { PERSONAL_DESTRUCTIVE_ANNOTATIONS } from "../src/personal-tools.js";
import { BOOK_REQUEST_BULK_LIMIT } from "../src/personal-request-tools.js";
import { json, personalTools } from "./helpers.js";

/** Synthetic tests for the book-request self-service tools (close-api-gaps tasks 3.1-3.3). */

const ids = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

// ---- 3.1 manage_book_requests ----

test("manage_book_requests is a destructive WRITE naming its route and atomicity", () => {
  const h = personalTools(() => json({}));
  const cfg = h.configs.get("manage_book_requests")!;
  assert.match(cfg.description!, /^WRITE: /);
  assert.match(cfg.description!, /POST \/book-requests\/\{action\}/);
  assert.match(cfg.description!, /Not atomic/);
  assert.match(cfg.description!, /Never retried/);
  assert.deepEqual(cfg.annotations, PERSONAL_DESTRUCTIVE_ANNOTATIONS);
});

test("manage_book_requests cancel sends de-duplicated { ids } once and reports per-ID outcome", async () => {
  const h = personalTools(() =>
    json({
      updated: [{ id: 4, title: "Synthetic A", status: "cancelled", dismissed: false }],
      failed: [
        {
          id: 9,
          title: "Synthetic B",
          reason: "A request that is available can no longer be cancelled",
          errorCode: "BOOK_REQUEST_NOT_CANCELLABLE",
          errorMeta: { status: "available" },
        },
      ],
    }),
  );
  const { result, data } = await h.call("manage_book_requests", {
    action: "cancel",
    requestIds: [4, 4, 9],
  });
  assert.ok(!result.isError);
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].method, "POST");
  assert.equal(h.requests[0].path, "/book-requests/cancel");
  assert.deepEqual(h.requests[0].body, { ids: [4, 9] });
  const d = data as Record<string, unknown>;
  assert.deepEqual(d.requestIds, [4, 9]);
  assert.deepEqual(d.updatedIds, [4]);
  assert.deepEqual(d.failedIds, [9]);
  assert.ok(!("removedIds" in d));
  assert.deepEqual(d.failed, [
    {
      requestId: 9,
      title: "Synthetic B",
      reason: "A request that is available can no longer be cancelled",
      errorCode: "BOOK_REQUEST_NOT_CANCELLABLE",
    },
  ]);
  assert.ok(!(d.updatedIds as number[]).includes(9));
});

test("manage_book_requests routes each action to its own path", async () => {
  const h = personalTools(() => json({ updated: [], failed: [] }));
  for (const action of ["dismiss", "restore", "leave"])
    await h.call("manage_book_requests", { action, requestIds: [2] });
  assert.deepEqual(
    h.requests.map((r) => `${r.method} ${r.path}`),
    [
      "POST /book-requests/dismiss",
      "POST /book-requests/restore",
      "POST /book-requests/leave",
    ],
  );
});

test("manage_book_requests leave reports removed IDs", async () => {
  const h = personalTools(() => json({ updated: [], failed: [], removed: [5, 6] }));
  const { data } = await h.call("manage_book_requests", {
    action: "leave",
    requestIds: [5, 6],
  });
  assert.deepEqual((data as { removedIds: number[] }).removedIds, [5, 6]);
});

test("manage_book_requests passes an unexpected answer through with a note", async () => {
  const h = personalTools(() => json({ ok: true }));
  const { data } = await h.call("manage_book_requests", {
    action: "dismiss",
    requestIds: [1],
  });
  const d = data as { result: unknown; note: string };
  assert.deepEqual(d.result, { ok: true });
  assert.match(d.note, /did not list updated and failed/);
});

test(`manage_book_requests refuses ${BOOK_REQUEST_BULK_LIMIT + 1} IDs, none, zero and unknown actions before sending`, async () => {
  assert.equal(BOOK_REQUEST_BULK_LIMIT, 100);
  const h = personalTools(() => json({ updated: [], failed: [] }));
  await assert.rejects(
    h.call("manage_book_requests", { action: "cancel", requestIds: ids(101) }),
  );
  await assert.rejects(
    h.call("manage_book_requests", { action: "cancel", requestIds: [] }),
  );
  await assert.rejects(
    h.call("manage_book_requests", { action: "cancel", requestIds: [0] }),
  );
  await assert.rejects(
    h.call("manage_book_requests", { action: "delete", requestIds: [1] }),
  );
  assert.equal(h.requests.length, 0);
  await h.call("manage_book_requests", { action: "cancel", requestIds: ids(100) });
  assert.equal(h.requests.length, 1);
});

test("manage_book_requests on 504 is sent once and reports an unconfirmed outcome", async () => {
  const h = personalTools(() => json({ message: "gateway timeout" }, 504));
  const { result, text } = await h.call("manage_book_requests", {
    action: "cancel",
    requestIds: [3],
  });
  assert.equal(result.isError, true);
  assert.equal(h.requests.length, 1);
  assert.match(text, /Outcome unconfirmed/);
  assert.match(text, /list_my_book_requests/);
});

test("manage_book_requests on 403 is a refusal without the unconfirmed note", async () => {
  const h = personalTools(() => json({ message: "Missing permission" }, 403));
  const { result, text } = await h.call("manage_book_requests", {
    action: "restore",
    requestIds: [3],
  });
  assert.equal(result.isError, true);
  assert.equal(h.requests.length, 1);
  assert.doesNotMatch(text, /Outcome unconfirmed/);
});
