import { test } from "node:test";
import assert from "node:assert/strict";
import { BookOrbitError } from "../src/bookorbit-client.js";
import { PERSONAL_OUTPUT_CAP, personalErrorText } from "../src/personal-common.js";
import { json, personalTools } from "./helpers.js";

/** Synthetic tests for the shared personal-tool error capping (personal-common.ts). */

const LONG = "upstream trouble ".repeat(12_000); // ~204,000 characters

test("personalErrorText leaves a short error unchanged", () => {
  const error = new BookOrbitError("Bad gateway", 502, "/books/1");
  assert.equal(
    personalErrorText(error, "\nGuidance."),
    "BookOrbit error (502) on /books/1: Bad gateway\nGuidance.",
  );
});

test("personalErrorText shortens only the message and keeps the guidance whole", () => {
  const error = new BookOrbitError(LONG, 502, "/books/1");
  const text = personalErrorText(error, "\nGuidance at the end.");
  assert.ok(text.length <= PERSONAL_OUTPUT_CAP, `${text.length} characters`);
  assert.ok(text.startsWith("BookOrbit error (502) on /books/1: upstream trouble"));
  assert.match(
    text,
    /\[message truncated from \d+ characters; narrow the request or check BookOrbit's logs for the full message\]\nGuidance at the end\.$/,
  );
});

test("a personal write with a very long upstream error keeps the unconfirmed note at the end", async () => {
  const h = personalTools(() => json({ statusCode: 502, message: LONG }, 502));
  const { result, text } = await h.call("set_personal_note", {
    bookId: 7,
    note: "synthetic",
  });
  assert.equal(result.isError, true);
  assert.equal(h.requests.length, 1);
  assert.ok(text.length <= PERSONAL_OUTPUT_CAP, `${text.length} characters`);
  assert.match(text, /message truncated/);
  assert.match(text, /Outcome unconfirmed: .* Before trying again, [^\n]*\.$/);
});

test("a personal read with a very long upstream error is capped and stays an error", async () => {
  const h = personalTools(() => json({ statusCode: 400, message: LONG }, 400));
  const { result, text } = await h.call("get_browse_counts", {});
  assert.equal(result.isError, true);
  assert.ok(text.length <= PERSONAL_OUTPUT_CAP, `${text.length} characters`);
  assert.match(text, /^BookOrbit error \(400\) on \/browse-counts: upstream trouble/);
  assert.match(text, /message truncated from \d+ characters; narrow the request/);
});
