import { test } from "node:test";
import assert from "node:assert/strict";
import { collectSseEvents, readSseEvents, type SseEvent } from "../src/admin-sse.js";

/** A synthetic SSE response delivering `chunks` (strings or bytes) one read at a time. */
function sse(chunks: Array<string | Uint8Array>, opts: { hang?: boolean } = {}) {
  const encoder = new TextEncoder();
  let cancelled = false;
  let index = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index < chunks.length) {
        const chunk = chunks[index++];
        controller.enqueue(typeof chunk === "string" ? encoder.encode(chunk) : chunk);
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

async function all(response: Response, opts = {}) {
  const out: SseEvent[] = [];
  for await (const event of readSseEvents(response, opts)) out.push(event);
  return out;
}

test("parses data events split across chunks", async () => {
  const { response } = sse(['data: {"a"', ":1}\n", "\ndata: 2\n\n", 'data: "x"\n\n']);
  const events = await all(response);
  assert.deepEqual(
    events.map((e) => e.data),
    [{ a: 1 }, 2, "x"],
  );
  assert.equal(events[0].event, "message");
});

test("joins multi-line data with newlines", async () => {
  const { response } = sse(['data: {\ndata: "k": 1\ndata: }\n\n']);
  const [event] = await all(response);
  assert.deepEqual(event.data, { k: 1 });
  assert.equal(event.raw, '{\n"k": 1\n}');
});

test("handles CRLF and CR line ends, including a CRLF split across chunks", async () => {
  const { response } = sse([
    'data: {"n":1}\r',
    "\n\r\n",
    'data: {"n":2}\r\rdata: {"n":3}\r\n\r\n',
  ]);
  const events = await all(response);
  assert.deepEqual(
    events.map((e) => e.data),
    [{ n: 1 }, { n: 2 }, { n: 3 }],
  );
});

test("skips comments and records event names and ids", async () => {
  const { response } = sse([': keep-alive\n\nevent: progress\nid: 9\ndata: {"p":1}\n\n']);
  const events = await all(response);
  assert.equal(events.length, 1);
  assert.deepEqual(events[0], {
    event: "progress",
    data: { p: 1 },
    raw: '{"p":1}',
    id: "9",
  });
});

test("keeps non-JSON data as text and dispatches a final event without a blank line", async () => {
  const { response } = sse(['data: not json\n\ndata: {"last":true}']);
  const events = await all(response);
  assert.deepEqual(
    events.map((e) => e.data),
    ["not json", { last: true }],
  );
});

test("decodes multi-byte UTF-8 split across chunks", async () => {
  const bytes = new TextEncoder().encode('data: {"t":"é…"}\n\n');
  const { response } = sse([bytes.slice(0, 12), bytes.slice(12)]);
  const [event] = await all(response);
  assert.deepEqual(event.data, { t: "é…" });
});

test("stops at the until predicate and cancels the body", async () => {
  const s = sse(['data: {"n":1}\n\n', 'data: {"done":true}\n\n', 'data: {"n":3}\n\n'], {
    hang: true,
  });
  const events = await all(s.response, {
    until: (e: SseEvent) => (e.data as { done?: boolean }).done === true,
  });
  assert.equal(events.length, 2);
  assert.equal(s.cancelled(), true);
});

test("stops after maxEvents", async () => {
  const s = sse(["data: 1\n\ndata: 2\n\ndata: 3\n\n"], { hang: true });
  const result = await collectSseEvents(s.response, { maxEvents: 2 });
  assert.equal(result.endedBy, "maxEvents");
  assert.deepEqual(
    result.events.map((e) => e.data),
    [1, 2],
  );
  assert.equal(s.cancelled(), true);
});

test("a consumer break cancels the body", async () => {
  const s = sse(["data: 1\n\n"], { hang: true });
  for await (const event of readSseEvents(s.response)) {
    assert.equal(event.data, 1);
    break;
  }
  assert.equal(s.cancelled(), true);
});

test("an abort during a pending read throws and cancels the body", async () => {
  const s = sse(["data: 1\n\n"], { hang: true });
  const controller = new AbortController();
  const seen: unknown[] = [];
  setTimeout(() => controller.abort(), 10);
  await assert.rejects(async () => {
    for await (const event of readSseEvents(s.response, { signal: controller.signal }))
      seen.push(event.data);
  }, /abort/i);
  assert.deepEqual(seen, [1]);
  assert.equal(s.cancelled(), true);
});

test("collectSseEvents reports an abort with the events read so far", async () => {
  const s = sse(['data: {"first":true}\n\n'], { hang: true });
  // A ref'd timer: AbortSignal.timeout is unref'd, so with a hanging stream and
  // nothing else pending the process could exit before it fires (seen on Linux CI).
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 20);
  const result = await collectSseEvents(s.response, { signal: controller.signal });
  assert.equal(result.endedBy, "aborted");
  assert.deepEqual(result.events[0].data, { first: true });
});

test("collectSseEvents reports end and until", async () => {
  const ended = await collectSseEvents(sse(["data: 1\n\n"]).response);
  assert.equal(ended.endedBy, "end");
  const matched = await collectSseEvents(sse(["data: 1\n\ndata: 2\n\n"]).response, {
    until: (e) => e.data === 1,
  });
  assert.equal(matched.endedBy, "until");
  assert.equal(matched.events.length, 1);
});

test("an already aborted signal throws before reading", async () => {
  const s = sse(["data: 1\n\n"]);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(() => all(s.response, { signal: controller.signal }));
  assert.equal(s.cancelled(), true);
});
