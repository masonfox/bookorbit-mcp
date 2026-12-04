import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BookOrbitError,
  WriteNotConfirmedError,
  isRetryableRequest,
} from "../src/bookorbit-client.js";
import { remediationHint } from "../src/error-hints.js";
import { json, recordingClient, tools } from "./helpers.js";

// BookOrbit v3.11 DELETE /reading-history/:attemptId (synthetic upstream only).

const noContent = () => new Response(null, { status: 204 });

test("the client sends exactly one DELETE to the attempt's path", async () => {
  const { client, requests } = recordingClient(noContent);
  assert.deepEqual(await client.deleteReadingHistoryEntry(77), {
    httpStatus: 204,
    attemptId: 77,
  });
  assert.deepEqual(requests, [{ method: "DELETE", path: "/reading-history/77" }]);
  assert.equal(isRetryableRequest("DELETE", "/reading-history/77"), false);
});

test("a 502 on the delete is unconfirmed after a single request", async () => {
  const { client, requests } = recordingClient(() => json({ message: "gateway" }, 502));
  await assert.rejects(client.deleteReadingHistoryEntry(77), WriteNotConfirmedError);
  assert.equal(requests.length, 1);
});

test("delete_reading_history_entry reports the removed attemptId on 204", async () => {
  const { client, requests } = recordingClient(noContent);
  const { data } = await tools(client).call("delete_reading_history_entry", {
    attemptId: 77,
  });
  assert.deepEqual(data, { httpStatus: 204, attemptId: 77, removed: true });
  assert.deepEqual(requests, [{ method: "DELETE", path: "/reading-history/77" }]);
});

test("an invalid attemptId is rejected before sending", async () => {
  const { client, requests } = recordingClient(noContent);
  const { call } = tools(client);
  for (const attemptId of [0, -1, 1.5, "77"])
    await assert.rejects(
      call("delete_reading_history_entry", { attemptId }),
      String(attemptId),
    );
  await assert.rejects(client.deleteReadingHistoryEntry(0), /attemptId/);
  assert.equal(requests.length, 0);
});

test("a 404 is explained with the null-bookId rule and not retried", async () => {
  const { client, requests } = recordingClient(() =>
    json({ statusCode: 404, message: "Read not found" }, 404),
  );
  const out = await tools(client).call("delete_reading_history_entry", { attemptId: 77 });
  assert.equal(out.result.isError, true);
  assert.match(out.text, /BookOrbit error \(404\) on \/reading-history\/77/);
  assert.match(out.text, /Hint: .*bookId is null.*get_reading_history/);
  assert.equal(requests.length, 1);
});

test("an unconfirmed delete is reported once and points to get_reading_history", async () => {
  for (const reply of [502, 503, 504, "network", "timeout"] as const) {
    const { client, requests } = recordingClient(() => {
      if (reply === "network") throw new TypeError("connection lost");
      if (reply === "timeout") throw new DOMException("timed out", "TimeoutError");
      return json({ message: "gateway" }, reply);
    });
    const out = await tools(client).call("delete_reading_history_entry", {
      attemptId: 77,
    });
    assert.equal(out.result.isError, true, String(reply));
    assert.match(out.text, /Could not confirm removing the read/, String(reply));
    assert.match(out.text, /unconfirmed; check get_reading_history/, String(reply));
    assert.equal(requests.length, 1, String(reply));
  }
});

test("the client rejects a 200 as an unconfirmed removal", async () => {
  const { client, requests } = recordingClient(() => json({ ok: true }, 200));
  await assert.rejects(
    client.deleteReadingHistoryEntry(77),
    (error: unknown) =>
      error instanceof WriteNotConfirmedError &&
      /answered 200 instead of 204 No Content/.test(error.message),
  );
  assert.equal(requests.length, 1);
});

test("a 2xx other than 204 is reported as unconfirmed after a single request", async () => {
  const replies = [
    () =>
      new Response("<html><body>Login</body></html>", {
        status: 200,
        headers: { "Content-Type": "text/html" },
      }),
    () => json({ removed: true }, 200),
    () => new Response(null, { status: 202 }),
  ];
  for (const [index, reply] of replies.entries()) {
    const { client, requests } = recordingClient(reply);
    const out = await tools(client).call("delete_reading_history_entry", {
      attemptId: 77,
    });
    assert.equal(out.result.isError, true, String(index));
    assert.match(out.text, /Could not confirm removing the read/, String(index));
    assert.match(out.text, /unconfirmed; check get_reading_history/, String(index));
    assert.equal(requests.length, 1, String(index));
  }
});

test("delete_reading_history_entry is a labelled destructive write", () => {
  const { configs } = tools(recordingClient(noContent).client);
  const config = configs.get("delete_reading_history_entry")!;
  assert.deepEqual(config.annotations, {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: true,
    openWorldHint: false,
  });
  const description = config.description ?? "";
  assert.match(description, /^WRITE:/);
  assert.match(description, /bookId is null/);
  assert.match(description, /get_reading_history/);
  assert.match(description, /Never retried/);
});

test("the delete 404 hint does not change the marks 404 hint", () => {
  const hint = (path: string) =>
    remediationHint(new BookOrbitError("Read not found", 404, path)) ?? "";
  assert.match(hint("/reading-history/77"), /bookId is null/);
  assert.equal(
    hint("/reading-history/77/marks"),
    "Use get_reading_history to find valid attemptId values.",
  );
});
