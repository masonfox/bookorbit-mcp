import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import {
  PERSONAL_DESTRUCTIVE_ANNOTATIONS,
  PERSONAL_OVERWRITE_ANNOTATIONS,
  PERSONAL_WRITE_ANNOTATIONS,
} from "../src/personal-common.js";
import {
  createReadingAttemptInputShape,
  updateReadingAttemptInputShape,
} from "../src/personal-reading-schema.js";
import { json, personalTools } from "./helpers.js";

/** Synthetic tests for the reading-record personal tools (tasks 5.1-5.3 of close-api-gaps). */

const attempt = {
  id: 41,
  bookId: 8,
  startedOn: "2025-01-02",
  endedOn: "2025-01-20",
  outcome: "completed",
  origin: "manual",
  rating: null,
};
const noContent = () => new Response(null, { status: 204 });
const gatewayTimeout = () => json({ message: "Gateway Timeout" }, 504);
const notFound = () => json({ message: "Reading attempt not found" }, 404);

// ---- 5.1 attempt edits ----

test("attempt tools are WRITE: with the right annotations", () => {
  const h = personalTools(() => json({}));
  const expected = {
    create_reading_attempt: PERSONAL_WRITE_ANNOTATIONS,
    update_reading_attempt: PERSONAL_OVERWRITE_ANNOTATIONS,
    delete_reading_attempt: PERSONAL_DESTRUCTIVE_ANNOTATIONS,
  };
  for (const [name, annotations] of Object.entries(expected)) {
    const cfg = h.configs.get(name);
    assert.ok(cfg, name);
    assert.ok(cfg.description?.startsWith("WRITE:"), name);
    assert.deepEqual(cfg.annotations, annotations, name);
  }
});

test("attempt schemas take only real dates and the three outcomes", () => {
  const create = z.object(createReadingAttemptInputShape);
  assert.ok(create.safeParse({ bookId: 8, outcome: "skimmed" }).success);
  assert.ok(!create.safeParse({ bookId: 8, outcome: "reading" }).success);
  assert.ok(!create.safeParse({ bookId: 8 }).success);
  assert.ok(
    !create.safeParse({ bookId: 8, outcome: "completed", startedOn: "2025-02-30" })
      .success,
  );
  assert.ok(
    !create.safeParse({ bookId: 8, outcome: "completed", endedOn: "2025-1-02" }).success,
  );
  assert.ok(
    !create.safeParse({ bookId: 8, outcome: "completed", startedOn: null }).success,
  );
  assert.ok(!create.safeParse({ bookId: 0, outcome: "completed" }).success);
  const update = z.object(updateReadingAttemptInputShape);
  assert.ok(update.safeParse({ bookId: 8, attemptId: 41, startedOn: null }).success);
  assert.ok(!update.safeParse({ bookId: 8, attemptId: 41, outcome: null }).success);
  assert.ok(
    !update.safeParse({ bookId: 8, attemptId: -1, outcome: "completed" }).success,
  );
});

test("create_reading_attempt backfills a finished read with one POST", async () => {
  const h = personalTools(() => json(attempt, 201));
  const { result, data } = await h.call("create_reading_attempt", {
    bookId: 8,
    outcome: "completed",
    startedOn: "2025-01-02",
    endedOn: "2025-01-20",
  });
  assert.ok(!result.isError);
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].method, "POST");
  assert.equal(h.requests[0].path, "/books/8/reading-attempts");
  assert.deepEqual(h.requests[0].body, {
    outcome: "completed",
    startedOn: "2025-01-02",
    endedOn: "2025-01-20",
  });
  assert.deepEqual(data, { httpStatus: 201, bookId: 8, attempt });
});

test("create_reading_attempt sends only the outcome when no dates are given", async () => {
  const h = personalTools(() => json(attempt, 201));
  await h.call("create_reading_attempt", { bookId: 8, outcome: "abandoned" });
  assert.deepEqual(h.requests[0].body, { outcome: "abandoned" });
});

test("create_reading_attempt refuses dates out of order before sending", async () => {
  const h = personalTools(() => json(attempt, 201));
  const { result, text } = await h.call("create_reading_attempt", {
    bookId: 8,
    outcome: "completed",
    startedOn: "2025-01-20",
    endedOn: "2025-01-02",
  });
  assert.ok(result.isError);
  assert.match(text, /endedOn is before startedOn/);
  assert.match(text, /No request was sent/);
  assert.equal(h.requests.length, 0);
});

test("create_reading_attempt: 504 is unconfirmed, 404 is a plain refusal", async () => {
  const timeout = personalTools(gatewayTimeout);
  const t = await timeout.call("create_reading_attempt", {
    bookId: 8,
    outcome: "completed",
  });
  assert.ok(t.result.isError);
  assert.match(t.text, /Outcome unconfirmed/);
  assert.match(t.text, /get_reading_attempts/);
  assert.equal(timeout.requests.length, 1);
  const refused = personalTools(() => json({ message: "Book not found" }, 404));
  const r = await refused.call("create_reading_attempt", {
    bookId: 8,
    outcome: "completed",
  });
  assert.ok(r.result.isError);
  assert.doesNotMatch(r.text, /Outcome unconfirmed/);
  assert.equal(refused.requests.length, 1);
});

test("update_reading_attempt sends only the given fields, null clearing a date", async () => {
  const h = personalTools(() =>
    json({ ...attempt, startedOn: null, outcome: "skimmed" }),
  );
  const { result, data } = await h.call("update_reading_attempt", {
    bookId: 8,
    attemptId: 41,
    outcome: "skimmed",
    startedOn: null,
  });
  assert.ok(!result.isError);
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].method, "PATCH");
  assert.equal(h.requests[0].path, "/books/8/reading-attempts/41");
  assert.deepEqual(h.requests[0].body, { outcome: "skimmed", startedOn: null });
  assert.equal((data as { attemptId: number }).attemptId, 41);
});

test("update_reading_attempt refuses an empty update and dates out of order", async () => {
  const h = personalTools(() => json(attempt));
  const empty = await h.call("update_reading_attempt", { bookId: 8, attemptId: 41 });
  assert.ok(empty.result.isError);
  assert.match(empty.text, /at least one of outcome, startedOn or endedOn/);
  const order = await h.call("update_reading_attempt", {
    bookId: 8,
    attemptId: 41,
    startedOn: "2025-03-01",
    endedOn: "2025-02-28",
  });
  assert.ok(order.result.isError);
  assert.match(order.text, /endedOn is before startedOn/);
  assert.equal(h.requests.length, 0);
});

test("update_reading_attempt: 504 is unconfirmed, 400 is a plain refusal", async () => {
  const timeout = personalTools(gatewayTimeout);
  const t = await timeout.call("update_reading_attempt", {
    bookId: 8,
    attemptId: 41,
    endedOn: "2025-01-21",
  });
  assert.match(t.text, /Outcome unconfirmed/);
  assert.equal(timeout.requests.length, 1);
  const refused = personalTools(() =>
    json({ message: "endedOn must be on or after startedOn" }, 400),
  );
  const r = await refused.call("update_reading_attempt", {
    bookId: 8,
    attemptId: 41,
    endedOn: "2020-01-01",
  });
  assert.ok(r.result.isError);
  assert.match(r.text, /endedOn must be on or after startedOn/);
  assert.doesNotMatch(r.text, /Outcome unconfirmed/);
  assert.equal(refused.requests.length, 1);
});

test("delete_reading_attempt sends one DELETE and reports the 204", async () => {
  const h = personalTools(noContent);
  const { result, data } = await h.call("delete_reading_attempt", {
    bookId: 8,
    attemptId: 41,
  });
  assert.ok(!result.isError);
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].method, "DELETE");
  assert.equal(h.requests[0].path, "/books/8/reading-attempts/41");
  assert.equal(h.requests[0].body, undefined);
  assert.deepEqual(data, { httpStatus: 204, bookId: 8, attemptId: 41, deleted: true });
});

test("delete_reading_attempt: 504 is unconfirmed, 404 is a plain refusal", async () => {
  const timeout = personalTools(gatewayTimeout);
  const t = await timeout.call("delete_reading_attempt", { bookId: 8, attemptId: 41 });
  assert.match(t.text, /Outcome unconfirmed/);
  assert.equal(timeout.requests.length, 1);
  const refused = personalTools(notFound);
  const r = await refused.call("delete_reading_attempt", { bookId: 8, attemptId: 41 });
  assert.ok(r.result.isError);
  assert.match(r.text, /Reading attempt not found/);
  assert.doesNotMatch(r.text, /Outcome unconfirmed/);
  assert.equal(refused.requests.length, 1);
});

// ---- 5.2 reread and per-read rating ----

const rereading = {
  status: "rereading",
  source: "manual",
  startedAt: "2026-12-01",
  finishedAt: null,
  updatedAt: "2026-12-01T10:00:00.000Z",
};

test("start_reread and set_read_rating are WRITE: with the right annotations", () => {
  const h = personalTools(() => json({}));
  const reread = h.configs.get("start_reread");
  assert.ok(reread?.description?.startsWith("WRITE:"));
  assert.deepEqual(reread.annotations, PERSONAL_DESTRUCTIVE_ANNOTATIONS);
  const rating = h.configs.get("set_read_rating");
  assert.ok(rating?.description?.startsWith("WRITE:"));
  assert.deepEqual(rating.annotations, PERSONAL_OVERWRITE_ANNOTATIONS);
  assert.match(rating.description, /set_rating/);
  assert.match(rating.description, /get_reading_history/);
});

test("start_reread sends resetProgress only when given", async () => {
  const h = personalTools(() => json(rereading, 201));
  const { result, data } = await h.call("start_reread", {
    bookId: 8,
    resetProgress: true,
  });
  assert.ok(!result.isError);
  await h.call("start_reread", { bookId: 8, resetProgress: false });
  await h.call("start_reread", { bookId: 8 });
  assert.equal(h.requests.length, 3);
  for (const r of h.requests) {
    assert.equal(r.method, "POST");
    assert.equal(r.path, "/books/8/reading-attempts/start-reread");
  }
  assert.deepEqual(h.requests[0].body, { resetProgress: true });
  assert.deepEqual(h.requests[1].body, { resetProgress: false });
  assert.deepEqual(h.requests[2].body, {});
  assert.deepEqual(data, { httpStatus: 201, bookId: 8, status: rereading });
});

test("start_reread refuses bad input before sending", async () => {
  const h = personalTools(() => json(rereading, 201));
  await assert.rejects(h.call("start_reread", { bookId: 8, resetProgress: "yes" }));
  await assert.rejects(h.call("start_reread", { bookId: 1.5 }));
  assert.equal(h.requests.length, 0);
});

test("start_reread: 504 is unconfirmed, 403 is a plain refusal", async () => {
  const timeout = personalTools(gatewayTimeout);
  const t = await timeout.call("start_reread", { bookId: 8 });
  assert.ok(t.result.isError);
  assert.match(t.text, /Outcome unconfirmed/);
  assert.equal(timeout.requests.length, 1);
  const refused = personalTools(() => json({ message: "Forbidden" }, 403));
  const r = await refused.call("start_reread", { bookId: 8 });
  assert.ok(r.result.isError);
  assert.doesNotMatch(r.text, /Outcome unconfirmed/);
  assert.equal(refused.requests.length, 1);
});

test("set_read_rating sends whole stars or null with one PATCH", async () => {
  const h = personalTools(() => json({ rating: 4, bookRatingChanged: true }));
  const { result, data } = await h.call("set_read_rating", { attemptId: 41, rating: 4 });
  assert.ok(!result.isError);
  assert.equal(h.requests[0].method, "PATCH");
  assert.equal(h.requests[0].path, "/reading-history/41/rating");
  assert.deepEqual(h.requests[0].body, { rating: 4 });
  assert.deepEqual(data, {
    httpStatus: 200,
    attemptId: 41,
    result: { rating: 4, bookRatingChanged: true },
  });
  await h.call("set_read_rating", { attemptId: 41, rating: null });
  assert.equal(h.requests.length, 2);
  assert.deepEqual(h.requests[1].body, { rating: null });
});

test("set_read_rating refuses out-of-range or fractional stars before sending", async () => {
  const h = personalTools(() => json({ rating: 4, bookRatingChanged: false }));
  for (const rating of [0, 6, 3.5]) {
    await assert.rejects(h.call("set_read_rating", { attemptId: 41, rating }));
  }
  await assert.rejects(h.call("set_read_rating", { attemptId: 41 }));
  assert.equal(h.requests.length, 0);
});

test("set_read_rating: 504 is unconfirmed, 404 is a plain refusal", async () => {
  const timeout = personalTools(gatewayTimeout);
  const t = await timeout.call("set_read_rating", { attemptId: 41, rating: 5 });
  assert.match(t.text, /Outcome unconfirmed/);
  assert.match(t.text, /get_reading_history/);
  assert.equal(timeout.requests.length, 1);
  const refused = personalTools(() => json({ message: "Read not found" }, 404));
  const r = await refused.call("set_read_rating", { attemptId: 41, rating: 5 });
  assert.ok(r.result.isError);
  assert.match(r.text, /Read not found/);
  assert.doesNotMatch(r.text, /Outcome unconfirmed/);
  assert.equal(refused.requests.length, 1);
});

// ---- 5.3 personal note ----

const bookDetail = (personalNote: string | null) => ({
  id: 8,
  title: "Synthetic Book",
  personalNote,
  personalNoteUpdatedAt: personalNote ? "2026-12-01T10:00:00.000Z" : null,
});

test("set_personal_note is a WRITE: overwrite", () => {
  const h = personalTools(() => json({}));
  const cfg = h.configs.get("set_personal_note");
  assert.ok(cfg?.description?.startsWith("WRITE:"));
  assert.deepEqual(cfg.annotations, PERSONAL_OVERWRITE_ANNOTATIONS);
  assert.match(cfg.description, /PATCH \/books\/\{bookId\}\/personal-note/);
});

test("set_personal_note sends the note with one PATCH and returns only the note fields", async () => {
  const h = personalTools(() => json(bookDetail("Lent to Sam")));
  const { result, data } = await h.call("set_personal_note", {
    bookId: 8,
    note: "Lent to Sam",
  });
  assert.ok(!result.isError);
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].method, "PATCH");
  assert.equal(h.requests[0].path, "/books/8/personal-note");
  assert.deepEqual(h.requests[0].body, { note: "Lent to Sam" });
  assert.deepEqual(data, {
    httpStatus: 200,
    bookId: 8,
    personalNote: "Lent to Sam",
    personalNoteUpdatedAt: "2026-12-01T10:00:00.000Z",
  });
});

test("set_personal_note sends null to clear", async () => {
  const h = personalTools(() => json(bookDetail(null)));
  const { data } = await h.call("set_personal_note", { bookId: 8, note: null });
  assert.deepEqual(h.requests[0].body, { note: null });
  assert.equal((data as { personalNote: unknown }).personalNote, null);
});

test("set_personal_note accepts 10,000 characters and refuses more before sending", async () => {
  const h = personalTools(() => json(bookDetail("x")));
  await assert.rejects(
    h.call("set_personal_note", { bookId: 8, note: "x".repeat(10_001) }),
  );
  await assert.rejects(h.call("set_personal_note", { bookId: 8 }));
  assert.equal(h.requests.length, 0);
  await h.call("set_personal_note", { bookId: 8, note: "x".repeat(10_000) });
  assert.equal(h.requests.length, 1);
});

test("set_personal_note notes an answer without personalNote", async () => {
  const h = personalTools(() => json({ id: 8 }));
  const { data } = await h.call("set_personal_note", { bookId: 8, note: "n" });
  assert.match((data as { note: string }).note, /get_book/);
});

test("set_personal_note: 504 is unconfirmed, 404 is a plain refusal", async () => {
  const timeout = personalTools(gatewayTimeout);
  const t = await timeout.call("set_personal_note", { bookId: 8, note: "n" });
  assert.match(t.text, /Outcome unconfirmed/);
  assert.match(t.text, /get_book/);
  assert.equal(timeout.requests.length, 1);
  const refused = personalTools(() => json({ message: "Book not found" }, 404));
  const r = await refused.call("set_personal_note", { bookId: 8, note: "n" });
  assert.ok(r.result.isError);
  assert.doesNotMatch(r.text, /Outcome unconfirmed/);
  assert.equal(refused.requests.length, 1);
});
