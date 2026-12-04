import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PERSONAL_DESTRUCTIVE_ANNOTATIONS,
  PERSONAL_OUTPUT_CAP,
  PERSONAL_OVERWRITE_ANNOTATIONS,
  PERSONAL_READ_ANNOTATIONS,
} from "../src/personal-common.js";
import {
  BOOK_REQUEST_BULK_LIMIT,
  REQUEST_LANGUAGE_CODES,
} from "../src/personal-request-tools.js";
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
  assert.match(cfg.description!, /Not retried after a possibly-applied outcome/);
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

test("manage_book_requests sends dismiss, restore and leave to their own paths with de-duplicated { ids }", async () => {
  const h = personalTools(() => json({ updated: [], failed: [] }));
  for (const action of ["dismiss", "restore", "leave"])
    await h.call("manage_book_requests", { action, requestIds: [2, 3, 2] });
  const record = (action: string) => ({
    method: "POST",
    path: `/book-requests/${action}`,
    body: { ids: [2, 3] },
    headers: { "content-type": "application/json" },
  });
  assert.deepEqual(h.requests, [record("dismiss"), record("restore"), record("leave")]);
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

test("manage_book_requests passes a malformed envelope through with the same note", async () => {
  for (const body of [
    { updated: [null], failed: [] },
    { updated: [], failed: [7] },
    { updated: [], failed: [], removed: [{ id: 5 }] },
    { updated: [[]], failed: [] },
    { updated: [{}], failed: [] },
    { updated: [{ id: "5" }], failed: [] },
    { updated: [{ id: 5, status: 3 }], failed: [] },
    { updated: [], failed: [{ id: 5, reason: { text: "no" } }] },
  ]) {
    const h = personalTools(() => json(body));
    const { result, data } = await h.call("manage_book_requests", {
      action: "leave",
      requestIds: [5],
    });
    assert.ok(!result.isError);
    assert.equal(h.requests.length, 1);
    const d = data as { result: unknown; note: string };
    assert.deepEqual(d.result, body);
    assert.match(d.note, /did not list updated and failed/);
  }
});

test("manage_book_requests keeps the fallback note when a malformed answer is cut by the cap", async () => {
  const body = {
    updated: [null, { id: 5, title: "x".repeat(65_000), status: "cancelled" }],
    failed: [],
  };
  const h = personalTools(() => json(body));
  const { result, text } = await h.call("manage_book_requests", {
    action: "cancel",
    requestIds: [5],
  });
  assert.ok(!result.isError);
  assert.ok(text.length <= PERSONAL_OUTPUT_CAP, `${text.length}`);
  assert.match(text, /\[output truncated\]/);
  assert.match(text, /did not list updated and failed requests; check each request/);
  assert.doesNotMatch(text, /"updatedIds"/);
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

test("manage_book_requests keeps every failed reason when 100 long titles exceed the cap", async () => {
  const ids = Array.from({ length: 100 }, (_, i) => i + 1);
  const h = personalTools(() =>
    json({
      updated: [],
      failed: ids.map((id) => ({
        id,
        title: `Synthetic title ${id} `.padEnd(500, "x"),
        reason: `Synthetic reason for request ${id}`,
        errorCode: "BOOK_REQUEST_NOT_CANCELLABLE",
      })),
    }),
  );
  const { result, text, data } = await h.call("manage_book_requests", {
    action: "cancel",
    requestIds: ids,
  });
  assert.ok(!result.isError);
  assert.ok(text.length <= PERSONAL_OUTPUT_CAP, `${text.length} characters`);
  assert.doesNotMatch(text, /output truncated/);
  const out = data as {
    failed: Array<{ requestId: number; reason: string; title?: string }>;
    note: string;
  };
  assert.equal(out.failed.length, 100);
  for (const id of ids) {
    const entry = out.failed.find((f) => f.requestId === id);
    assert.equal(entry?.reason, `Synthetic reason for request ${id}`);
    assert.equal(entry?.title, undefined);
  }
  assert.match(out.note, /Titles .* omitted/);
});

// ---- 3.2 set_book_request_language, cancel_book_request_download ----

test("REQUEST_LANGUAGE_CODES is pinned to BookOrbit v3.10.0 (64 two-letter codes)", () => {
  assert.equal(REQUEST_LANGUAGE_CODES.length, 64);
  assert.equal(new Set(REQUEST_LANGUAGE_CODES).size, 64);
  assert.deepEqual([...REQUEST_LANGUAGE_CODES], [...REQUEST_LANGUAGE_CODES].sort());
  for (const code of ["en", "de", "es", "zh", "nb", "nn"])
    assert.ok((REQUEST_LANGUAGE_CODES as readonly string[]).includes(code), code);
});

test("set_book_request_language and cancel_book_request_download are labelled writes", () => {
  const h = personalTools(() => json({}));
  const lang = h.configs.get("set_book_request_language")!;
  assert.match(lang.description!, /^WRITE: /);
  assert.match(lang.description!, /POST \/book-requests\/\{id\}\/language/);
  assert.deepEqual(lang.annotations, PERSONAL_OVERWRITE_ANNOTATIONS);
  const dl = h.configs.get("cancel_book_request_download")!;
  assert.match(dl.description!, /^WRITE: /);
  assert.match(dl.description!, /downloads\/\{downloadId\}\/cancel/);
  assert.match(dl.description!, /direct download's downloaded files are deleted/);
  assert.match(dl.description!, /already imported into the library are untouched/);
  assert.doesNotMatch(dl.description!, /files are kept/);
  assert.deepEqual(dl.annotations, PERSONAL_DESTRUCTIVE_ANNOTATIONS);
});

test("set_book_request_language POSTs { language } and shapes the request", async () => {
  const h = personalTools(() =>
    json({
      id: 3,
      title: "Synthetic",
      status: "approved",
      statusReason: null,
      language: "de",
      download: { id: 11, status: "queued", progressPercent: 0 },
    }),
  );
  const { result, data } = await h.call("set_book_request_language", {
    requestId: 3,
    language: "de",
  });
  assert.ok(!result.isError);
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].method, "POST");
  assert.equal(h.requests[0].path, "/book-requests/3/language");
  assert.deepEqual(h.requests[0].body, { language: "de" });
  assert.deepEqual((data as { request: unknown }).request, {
    requestId: 3,
    title: "Synthetic",
    status: "approved",
    statusReason: null,
    language: "de",
    download: { downloadId: 11, status: "queued", progressPercent: 0 },
  });
});

test("set_book_request_language sends null to clear the language", async () => {
  const h = personalTools(() => json({ id: 3, language: null, download: null }));
  await h.call("set_book_request_language", { requestId: 3, language: null });
  assert.deepEqual(h.requests[0].body, { language: null });
});

test("set_book_request_language refuses unknown codes before sending", async () => {
  const h = personalTools(() => json({}));
  for (const language of ["xx", "eng", "EN", "en-GB", ""])
    await assert.rejects(h.call("set_book_request_language", { requestId: 3, language }));
  await assert.rejects(h.call("set_book_request_language", { requestId: 3 }));
  assert.equal(h.requests.length, 0);
});

test("set_book_request_language on 400 is a refusal; on 504 unconfirmed", async () => {
  const refused = personalTools(() =>
    json(
      {
        message: "A request that has already been filed can no longer change language",
      },
      400,
    ),
  );
  const r1 = await refused.call("set_book_request_language", {
    requestId: 3,
    language: "en",
  });
  assert.equal(r1.result.isError, true);
  assert.match(r1.text, /already been filed/);
  assert.doesNotMatch(r1.text, /Outcome unconfirmed/);
  const lost = personalTools(() => json({}, 504));
  const r2 = await lost.call("set_book_request_language", {
    requestId: 3,
    language: "en",
  });
  assert.equal(r2.result.isError, true);
  assert.equal(lost.requests.length, 1);
  assert.match(r2.text, /Outcome unconfirmed/);
  assert.match(r2.text, /get_book_request/);
});

test("cancel_book_request_download POSTs once with no body (never deleteFiles)", async () => {
  const h = personalTools(() => json({ id: 3, status: "approved", download: null }));
  const { result, data } = await h.call("cancel_book_request_download", {
    requestId: 3,
    downloadId: 7,
  });
  assert.ok(!result.isError);
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].method, "POST");
  assert.equal(h.requests[0].path, "/book-requests/3/downloads/7/cancel");
  assert.equal(h.requests[0].body, undefined);
  const d = data as { downloadId: number; request: { status: string } };
  assert.equal(d.downloadId, 7);
  assert.equal(d.request.status, "approved");
});

test("cancel_book_request_download refuses bad IDs before sending and reports 404 and 504", async () => {
  const h = personalTools(() => json({}));
  await assert.rejects(
    h.call("cancel_book_request_download", { requestId: 3, downloadId: 0 }),
  );
  await assert.rejects(h.call("cancel_book_request_download", { requestId: 3 }));
  assert.equal(h.requests.length, 0);
  const missing = personalTools(() =>
    json({ message: "That download attempt does not belong to this request" }, 404),
  );
  const r1 = await missing.call("cancel_book_request_download", {
    requestId: 3,
    downloadId: 7,
  });
  assert.equal(r1.result.isError, true);
  assert.doesNotMatch(r1.text, /Outcome unconfirmed/);
  const lost = personalTools(() => json({}, 504));
  const r2 = await lost.call("cancel_book_request_download", {
    requestId: 3,
    downloadId: 7,
  });
  assert.equal(lost.requests.length, 1);
  assert.match(r2.text, /Outcome unconfirmed/);
});

test("cancel_book_request_download: a download that finished first gets a partial-outcome note", async () => {
  const h = personalTools(() =>
    json(
      {
        statusCode: 400,
        message: "The download finished before it could be cancelled",
        error: "Bad Request",
      },
      400,
    ),
  );
  const { result, text } = await h.call("cancel_book_request_download", {
    requestId: 3,
    downloadId: 7,
  });
  assert.equal(result.isError, true);
  assert.equal(h.requests.length, 1);
  assert.match(text, /finished before it could be cancelled/);
  assert.match(text, /Partial outcome/);
  assert.match(text, /did not reset the request to approved/);
  assert.match(text, /may still have advanced/);
  assert.match(
    text,
    /Before acting again, check the request with get_book_request \(requestId 3\)/,
  );
  assert.match(text, /the transfer or its staging/);
  assert.doesNotMatch(text, /Outcome unconfirmed/);
  const refused = personalTools(() =>
    json(
      {
        statusCode: 400,
        message: "A download that is completed can no longer be cancelled",
      },
      400,
    ),
  );
  const other = await refused.call("cancel_book_request_download", {
    requestId: 3,
    downloadId: 7,
  });
  assert.equal(other.result.isError, true);
  assert.doesNotMatch(other.text, /Partial outcome/);
});

// ---- 3.3 get_book_request_sources ----

test("get_book_request_sources is a read-only GET returning the counts", async () => {
  const h = personalTools(() => json({ configured: 2, enabled: 1 }));
  const cfg = h.configs.get("get_book_request_sources")!;
  assert.doesNotMatch(cfg.description!, /^WRITE:/);
  assert.match(cfg.description!, /GET \/book-requests\/source-status/);
  assert.deepEqual(cfg.annotations, PERSONAL_READ_ANNOTATIONS);
  assert.equal(cfg.annotations!.readOnlyHint, true);
  assert.equal(cfg.annotations!.openWorldHint, false);
  const { result, data } = await h.call("get_book_request_sources");
  assert.ok(!result.isError);
  assert.deepEqual(h.requests, [
    { method: "GET", path: "/book-requests/source-status", headers: {} },
  ]);
  assert.deepEqual(data, { sources: { configured: 2, enabled: 1 } });
});

test("get_book_request_sources notes when no source is enabled", async () => {
  const h = personalTools(() => json({ configured: 1, enabled: 0 }));
  const { data } = await h.call("get_book_request_sources");
  assert.match((data as { note: string }).note, /No request source is enabled/);
});

test("get_book_request_sources reports a 403 as an error", async () => {
  const h = personalTools(() => json({ message: "Forbidden" }, 403));
  const { result, text } = await h.call("get_book_request_sources");
  assert.equal(result.isError, true);
  assert.match(text, /403|Forbidden/);
});
