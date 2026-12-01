import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BookOrbitError,
  WriteNotConfirmedError,
  readResponseBody,
} from "../src/bookorbit-client.js";
import { adminRecordingClient, json } from "./helpers.js";

const status = (code: number) => new Response("upstream trouble", { status: code });

test("adminRead retries a GET once on 503", async () => {
  let calls = 0;
  const { client, requests } = adminRecordingClient(() =>
    ++calls === 1 ? status(503) : json({ ok: true }),
  );
  const res = await client.adminRead("/book-dock/summary");
  assert.deepEqual(await res.json(), { ok: true });
  assert.equal(requests.length, 2);
  assert.ok(requests.every((r) => r.method === "GET" && r.path === "/book-dock/summary"));
});

test("adminRead sends a read-safe POST with a JSON body", async () => {
  const { client, requests } = adminRecordingClient(() => json({ items: [] }));
  await client.adminRead("/books/query", { method: "POST", body: { page: 0 } });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].method, "POST");
  assert.deepEqual(requests[0].body, { page: 0 });
  assert.equal(requests[0].headers["content-type"], "application/json");
});

test("adminRead throws BookOrbitError for a 4xx", async () => {
  const { client } = adminRecordingClient(() =>
    json({ message: "Forbidden", errorCode: "API_KEY_READ_ONLY" }, 403),
  );
  await assert.rejects(
    client.adminRead("/book-dock/finalize/preview"),
    (error: unknown) => error instanceof BookOrbitError && error.status === 403,
  );
});

test("adminWrite sends once on 502 and raises WriteNotConfirmedError", async () => {
  const { client, requests } = adminRecordingClient(() => status(502));
  await assert.rejects(
    client.adminWrite(
      "/books/1/metadata",
      "PATCH",
      { title: "T" },
      "the metadata update",
    ),
    (error: unknown) =>
      error instanceof WriteNotConfirmedError &&
      /Could not confirm the metadata update/.test(error.message),
  );
  assert.equal(requests.length, 1);
});

test("adminWrite sends a PUT body as JSON and parses the response", async () => {
  const { client, requests } = adminRecordingClient(() => json({ id: 7, locked: true }));
  const result = await client.adminWrite(
    "/books/7/metadata/locks",
    "PUT",
    { fields: ["title"] },
    "the lock change",
  );
  assert.deepEqual(result, { httpStatus: 200, body: { id: 7, locked: true } });
  assert.equal(requests[0].method, "PUT");
  assert.deepEqual(requests[0].body, { fields: ["title"] });
  assert.equal(requests[0].headers["content-type"], "application/json");
});

test("adminWrite handles empty and text bodies", async () => {
  let reply: Response = new Response(null, { status: 204 });
  const { client } = adminRecordingClient(() => reply);
  assert.deepEqual(await client.adminWrite("/x", "DELETE", undefined, "the delete"), {
    httpStatus: 204,
    body: null,
  });
  reply = new Response("started", { status: 202 });
  assert.deepEqual(await client.adminWrite("/x", "POST", {}, "the scan"), {
    httpStatus: 202,
    body: "started",
  });
});

test("adminWrite treats an empty 200 body as null", async () => {
  const { client } = adminRecordingClient(() => new Response("", { status: 200 }));
  assert.deepEqual(await client.adminWrite("/x", "PATCH", {}, "the change"), {
    httpStatus: 200,
    body: null,
  });
});

test("adminWrite reports a 2xx whose body fails mid-read as unconfirmed, sent once", async () => {
  const { client, requests } = adminRecordingClient(
    () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"id":'));
            controller.error(new Error("connection reset"));
          },
        }),
        { status: 201 },
      ),
  );
  await assert.rejects(
    client.adminWrite("/x", "POST", {}, "the change"),
    (error: unknown) =>
      error instanceof WriteNotConfirmedError &&
      /answered 201 to the change, but the response could not be read/.test(
        error.message,
      ) &&
      /connection reset/.test(error.message) &&
      /verify the record/.test(error.message),
  );
  assert.equal(requests.length, 1);
});

test("a 4xx write is a refusal, not unconfirmed", async () => {
  const { client, requests } = adminRecordingClient(() =>
    json({ message: "Bad Request" }, 400),
  );
  await assert.rejects(
    client.adminWrite("/x", "POST", {}, "the change"),
    (error: unknown) => error instanceof BookOrbitError && error.status === 400,
  );
  assert.equal(requests.length, 1);
});

/** An upstream that never answers until the request's signal aborts. */
function hangUntilAborted(_path: string, init: RequestInit): Promise<Response> {
  return new Promise<Response>((_, reject) => {
    init.signal?.addEventListener("abort", () => reject(init.signal!.reason), {
      once: true,
    });
  });
}

test("a caller signal aborts a stream request, sent once and unconfirmed", async () => {
  const { client, requests } = adminRecordingClient(hangUntilAborted);
  const controller = new AbortController();
  const pending = client.adminStream(
    "/books/bulk-refresh-metadata",
    "POST",
    { bookIds: [1] },
    "the bulk refresh",
    { signal: controller.signal },
  );
  setTimeout(() => controller.abort(), 5);
  await assert.rejects(
    pending,
    (error: unknown) => error instanceof WriteNotConfirmedError,
  );
  assert.equal(requests.length, 1);
  assert.equal(requests[0].headers.accept, "text/event-stream");
});

test("a caller signal also aborts an admin read", async () => {
  let seen: AbortSignal | null | undefined;
  const { client } = adminRecordingClient((path, init) => {
    seen = init.signal;
    return hangUntilAborted(path, init);
  });
  const controller = new AbortController();
  const pending = client.adminRead("/libraries/1", { signal: controller.signal });
  setTimeout(() => controller.abort(), 5);
  await assert.rejects(pending);
  assert.equal(seen, controller.signal);
});

test("requests without a caller signal keep the default timeout signal", async () => {
  let seen: AbortSignal | null | undefined;
  const { client } = adminRecordingClient((_path, init) => {
    seen = init.signal;
    return json({});
  });
  await client.adminRead("/libraries/1");
  assert.ok(seen instanceof AbortSignal);
  assert.equal(seen.aborted, false);
});

test("readResponseBody parses JSON, text and empty bodies", async () => {
  assert.deepEqual(await readResponseBody(json({ a: 1 })), { a: 1 });
  assert.equal(await readResponseBody(new Response("plain")), "plain");
  assert.equal(await readResponseBody(new Response(null, { status: 204 })), null);
});
