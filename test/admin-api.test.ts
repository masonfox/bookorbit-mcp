import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { buildQuery } from "../src/admin-api-tools.js";
import { adminTools, json } from "./helpers.js";

const paths = (h: ReturnType<typeof adminTools>) =>
  h.requests.map((r) => `${r.method} ${r.path}`);

const ok = () => adminTools(() => json({ ok: true }));

// ---- list_api_routes ----

test("list_api_routes filters by prefix and method, reports total, sends nothing", async () => {
  const h = ok();
  const { result, data } = await h.call("list_api_routes", {
    prefix: "/book-dock",
    method: "POST",
  });
  assert.ok(!result.isError);
  const out = data as {
    total: number;
    returned: number;
    routes: Array<{ method: string; path: string }>;
  };
  assert.ok(out.total > 0);
  assert.equal(out.returned, out.routes.length);
  for (const route of out.routes) {
    assert.equal(route.method, "POST");
    assert.ok(route.path.startsWith("/book-dock"), route.path);
  }
  assert.equal(h.requests.length, 0);
});

test("list_api_routes applies the limit and search", async () => {
  const h = ok();
  const { data } = await h.call("list_api_routes", {
    search: "BookController",
    limit: 3,
  });
  const out = data as { total: number; routes: Array<{ handler: string }> };
  assert.equal(out.routes.length, 3);
  assert.ok(out.total > 3);
  const defaults = (await h.call("list_api_routes", {})).data as { routes: unknown[] };
  assert.equal(defaults.routes.length, 50);
  await assert.rejects(h.call("list_api_routes", { limit: 0 }));
  await assert.rejects(h.call("list_api_routes", { limit: 201 }));
});

// ---- query building ----

test("buildQuery uses URLSearchParams and repeats array keys", () => {
  assert.equal(buildQuery(), "");
  assert.equal(buildQuery({}), "");
  assert.equal(
    buildQuery({ a: "1", id: [1, 2], flag: true, q: "a b&c" }),
    "?a=1&id=1&id=2&flag=true&q=a+b%26c",
  );
});

// ---- api_get ----

test("api_get sends one GET with the query and returns status and body", async () => {
  const h = adminTools(() => json({ id: 2, name: "Synthetic" }));
  const { result, data } = await h.call("api_get", {
    path: "/libraries/2",
    query: { a: "1" },
  });
  assert.ok(!result.isError);
  assert.deepEqual(paths(h), ["GET /libraries/2?a=1"]);
  const out = data as Record<string, unknown>;
  assert.equal(out.httpStatus, 200);
  assert.deepEqual(out.body, { id: 2, name: "Synthetic" });
  assert.equal(out.warning, undefined);
  assert.equal((out.route as { path: string }).path, "/libraries/:id");
});

test("api_get strips /api/v1 and repeats array query keys", async () => {
  const h = ok();
  await h.call("api_get", { path: "/api/v1/books/42", query: { ids: [1, 2] } });
  assert.deepEqual(paths(h), ["GET /books/42?ids=1&ids=2"]);
});

test("api_get on /books/42 matches GET /books/:id without a warning", async () => {
  const h = ok();
  const { data, text } = await h.call("api_get", { path: "/books/42" });
  const out = data as Record<string, unknown>;
  assert.equal((out.route as { path: string }).path, "/books/:id");
  assert.doesNotMatch(text, /not found in the BookOrbit/);
});

test("api_get on an EPUB resource path matches the trailing-* route without a warning", async () => {
  const h = ok();
  const { result, data, text } = await h.call("api_get", {
    path: "/epub/42/file/OEBPS/ch1.xhtml",
  });
  assert.ok(!result.isError);
  assert.deepEqual(paths(h), ["GET /epub/42/file/OEBPS/ch1.xhtml"]);
  const out = data as Record<string, unknown>;
  assert.equal((out.route as { path: string }).path, "/epub/:bookId/file/*");
  assert.equal(out.warning, undefined);
  assert.doesNotMatch(text, /not found in the BookOrbit/);
});

/**
 * A `text/event-stream` response whose body must not be read: any read attempt
 * sets `read` and errors at once (so a regression fails instead of hanging), and
 * `cancelled` flips on cancel. `highWaterMark: 0` keeps the stream from pulling
 * until something actually reads.
 */
function unreadableEventStream() {
  const state = { read: false, cancelled: false };
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        state.read = true;
        controller.error(new Error("the event-stream body was read"));
      },
      cancel() {
        state.cancelled = true;
      },
    },
    { highWaterMark: 0 },
  );
  const response = new Response(body, {
    status: 200,
    headers: { "Content-Type": "text/event-stream; charset=utf-8" },
  });
  return { response, state };
}

test("api_get cancels a text/event-stream body without reading it and errors", async () => {
  const stream = unreadableEventStream();
  const h = adminTools(() => stream.response);
  const { result, text } = await h.call("api_get", { path: "/authors/metadata/stream" });
  assert.equal(result.isError, true);
  assert.match(text, /streams server-sent events and is not readable through api_get/);
  assert.match(text, /search_author_metadata/);
  assert.deepEqual(paths(h), ["GET /authors/metadata/stream"]);
  // cancel() runs asynchronously; let it settle.
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(stream.state, { read: false, cancelled: true });
});

test("api_get points book metadata streams at search_requestable_books", async () => {
  const stream = unreadableEventStream();
  const h = adminTools(() => stream.response);
  const { result, text } = await h.call("api_get", {
    path: "/metadata-fetch/stream",
    query: { title: "Synthetic" },
  });
  assert.equal(result.isError, true);
  assert.match(text, /search_requestable_books/);
  assert.deepEqual(paths(h), ["GET /metadata-fetch/stream?title=Synthetic"]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(stream.state, { read: false, cancelled: true });
});

test("api_get sends an uncatalogued path with the not-in-catalog warning", async () => {
  const h = ok();
  const { result, data } = await h.call("api_get", { path: "/does-not-exist" });
  assert.ok(!result.isError);
  assert.deepEqual(paths(h), ["GET /does-not-exist"]);
  assert.match(
    String((data as Record<string, unknown>).warning),
    /not found in the BookOrbit v3\.10\.0 route catalog/,
  );
});

test("api_get keeps the warning when an uncatalogued path fails", async () => {
  const h = adminTools(() => json({ statusCode: 404, message: "Cannot GET" }, 404));
  const { result, text } = await h.call("api_get", { path: "/does-not-exist" });
  assert.equal(result.isError, true);
  assert.equal(h.requests.length, 1);
  assert.match(text, /404/);
  assert.match(text, /Warning: .*not found in the BookOrbit v3\.10\.0 route catalog/);
});

test("api_get sends a bodiless POST to a read-safe route", async () => {
  const h = ok();
  const { result } = await h.call("api_get", { path: "/books/query", method: "POST" });
  assert.ok(!result.isError);
  assert.deepEqual(paths(h), ["POST /books/query"]);
  assert.equal(h.requests[0].body, undefined);
  assert.equal(h.requests[0].headers["content-type"], undefined);
});

test("api_get sends a JSON body with a read-safe POST", async () => {
  const h = adminTools(() => json({ content: [], totalElements: 0 }));
  const { result, data } = await h.call("api_get", {
    method: "POST",
    path: "/collections/3/books/query",
    body: { page: 0, size: 10 },
  });
  assert.ok(!result.isError);
  assert.deepEqual(paths(h), ["POST /collections/3/books/query"]);
  assert.deepEqual(h.requests[0].body, { page: 0, size: 10 });
  assert.equal(h.requests[0].headers["content-type"], "application/json");
  const out = data as Record<string, unknown>;
  assert.equal((out.route as { path: string }).path, "/collections/:id/books/query");
  assert.equal(out.warning, undefined);
});

test("api_get accepts a JSON array body on a read-safe POST", async () => {
  const h = ok();
  const { result } = await h.call("api_get", {
    method: "POST",
    path: "/books/query",
    body: [1, 2],
  });
  assert.ok(!result.isError);
  assert.deepEqual(h.requests[0].body, [1, 2]);
});

test("api_get refuses a body with GET before sending", async () => {
  const h = ok();
  for (const args of [
    { path: "/libraries/2", body: { a: 1 } },
    { path: "/libraries/2", method: "GET", body: [] },
  ]) {
    const { result, text } = await h.call("api_get", args);
    assert.equal(result.isError, true);
    assert.match(text, /body can only be sent with method POST/);
    assert.match(text, /No request was sent/);
  }
  assert.equal(h.requests.length, 0);
});

test("api_get refuses a body on a POST that is not read-safe", async () => {
  const h = ok();
  const { result, text } = await h.call("api_get", {
    method: "POST",
    path: "/books/bulk-edit-metadata",
    body: { bookIds: [1] },
  });
  assert.equal(result.isError, true);
  assert.match(text, /api_write/);
  assert.equal(h.requests.length, 0);
});

test("api_get body schema accepts only a JSON object or array", () => {
  const h = ok();
  const shape = z.object(h.configs.get("api_get")!.inputSchema);
  assert.ok(shape.safeParse({ path: "/books/query", body: "text" }).success === false);
  assert.ok(shape.safeParse({ path: "/books/query", body: 3 }).success === false);
  assert.ok(shape.safeParse({ path: "/books/query", body: {} }).success);
});

test("api_get refuses a POST to a route that is not read-safe and names api_write", async () => {
  const h = ok();
  const { result, text } = await h.call("api_get", {
    path: "/books/bulk-edit-metadata",
    method: "POST",
  });
  assert.equal(result.isError, true);
  assert.match(text, /api_write/);
  assert.equal(h.requests.length, 0);
});

test("api_get refuses /jobs, mentioning API keys and the Jobs page", async () => {
  const h = ok();
  const { result, text } = await h.call("api_get", { path: "/jobs" });
  assert.equal(result.isError, true);
  assert.match(text, /refuses API keys/);
  assert.match(text, /Jobs page/);
  assert.equal(h.requests.length, 0);
});

test("api_get refuses App Attest routes", async () => {
  const h = ok();
  const { result } = await h.call("api_get", { path: "/smart-scopes/3/books" });
  assert.equal(result.isError, true);
  assert.equal(h.requests.length, 0);
});

test("api_get allows /auth/me but refuses other auth routes", async () => {
  const h = ok();
  const me = await h.call("api_get", { path: "/auth/me" });
  assert.ok(!me.result.isError);
  assert.deepEqual(paths(h), ["GET /auth/me"]);
  const other = await h.call("api_get", { path: "/auth/sessions" });
  assert.equal(other.result.isError, true);
  assert.equal(h.requests.length, 1);
});

for (const path of [
  "/books/../api-keys",
  "https://evil.example/x",
  "//evil.example/x",
  "/./auth/sessions",
  "/books/./1",
  "/books\\1",
  "/books/1?x=1",
  "/books/1#frag",
  "books/1",
]) {
  test(`api_get and api_write refuse unsafe path ${JSON.stringify(path)} without sending`, async () => {
    const h = ok();
    const read = await h.call("api_get", { path });
    assert.equal(read.result.isError, true);
    assert.match(read.text, /Hint:/);
    const write = await h.call("api_write", { method: "POST", path, body: {} });
    assert.equal(write.result.isError, true);
    assert.match(write.text, /No request was sent/);
    assert.equal(h.requests.length, 0);
  });
}

test("api_get annotations are read-only", () => {
  const cfg = ok().configs.get("api_get")!;
  assert.equal(cfg.annotations!.readOnlyHint, true);
  assert.doesNotMatch(cfg.description!, /^WRITE:/);
  assert.equal(ok().configs.get("list_api_routes")!.annotations!.readOnlyHint, true);
});

// ---- api_write ----

test("api_write is labelled WRITE: and destructive, not idempotent", () => {
  const cfg = ok().configs.get("api_write")!;
  assert.match(cfg.description!, /^WRITE:/);
  assert.equal(cfg.annotations!.readOnlyHint, false);
  assert.equal(cfg.annotations!.destructiveHint, true);
  assert.equal(cfg.annotations!.idempotentHint, false);
  assert.equal(cfg.annotations!.openWorldHint, false);
});

test("api_write sends one request with the JSON body and query", async () => {
  const h = adminTools(() => json({ saved: true }));
  const { result, data } = await h.call("api_write", {
    method: "PUT",
    path: "/book-dock/settings",
    query: { dryRun: false },
    body: { enabled: true },
  });
  assert.ok(!result.isError);
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].method, "PUT");
  assert.equal(h.requests[0].path, "/book-dock/settings?dryRun=false");
  assert.deepEqual(h.requests[0].body, { enabled: true });
  assert.equal(h.requests[0].headers["content-type"], "application/json");
  const out = data as Record<string, unknown>;
  assert.equal(out.httpStatus, 200);
  assert.deepEqual(out.body, { saved: true });
});

test("api_write without a body sends none", async () => {
  const h = adminTools(() => new Response(null, { status: 204 }));
  const { result, data } = await h.call("api_write", {
    method: "DELETE",
    path: "/collections/9",
  });
  assert.ok(!result.isError);
  assert.deepEqual(paths(h), ["DELETE /collections/9"]);
  assert.equal(h.requests[0].body, undefined);
  assert.equal((data as Record<string, unknown>).httpStatus, 204);
});

test("api_write: a 504 on PUT is sent once and reported unconfirmed", async () => {
  const h = adminTools(() => json({ message: "gateway timeout" }, 504));
  const { result, text } = await h.call("api_write", {
    method: "PUT",
    path: "/book-dock/settings",
    body: { enabled: true },
  });
  assert.equal(result.isError, true);
  assert.deepEqual(paths(h), ["PUT /book-dock/settings"]);
  assert.match(text, /Outcome unconfirmed/);
  assert.match(text, /Before trying again, .*api_get/);
});

test("api_write: a 4xx is a refusal without the unconfirmed note", async () => {
  const h = adminTools(() =>
    json({ statusCode: 403, message: "Forbidden", code: "API_KEY_READ_ONLY" }, 403),
  );
  const { result, text } = await h.call("api_write", {
    method: "POST",
    path: "/books/bulk-edit-metadata",
    body: { bookIds: [1], fields: {} },
  });
  assert.equal(result.isError, true);
  assert.equal(h.requests.length, 1);
  assert.match(text, /403/);
  assert.doesNotMatch(text, /Outcome unconfirmed/);
});

test("api_write refuses POST /auth/logout without sending", async () => {
  const h = ok();
  const { result, text } = await h.call("api_write", {
    method: "POST",
    path: "/auth/logout",
  });
  assert.equal(result.isError, true);
  assert.match(text, /authentication route/);
  assert.equal(h.requests.length, 0);
});

test("api_write refuses API-key-forbidden routes without sending", async () => {
  const h = ok();
  const { result } = await h.call("api_write", { method: "POST", path: "/api-keys" });
  assert.equal(result.isError, true);
  assert.equal(h.requests.length, 0);
});

test("api_write sends an uncatalogued path with the warning", async () => {
  const h = ok();
  const { result, data } = await h.call("api_write", {
    method: "PATCH",
    path: "/does-not-exist/1",
    body: { x: 1 },
  });
  assert.ok(!result.isError);
  assert.equal(h.requests.length, 1);
  assert.match(
    String((data as Record<string, unknown>).warning),
    /not found in the BookOrbit v3\.10\.0 route catalog/,
  );
});

test("api_get output stays within the cap with a truncation note", async () => {
  const h = adminTools(() => json({ blob: "x".repeat(200_000) }));
  const { text } = await h.call("api_get", { path: "/libraries/2" });
  assert.ok(text.length <= 60_000);
  assert.match(text, /output truncated/);
});
