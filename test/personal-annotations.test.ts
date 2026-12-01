import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PERSONAL_OVERWRITE_ANNOTATIONS,
  PERSONAL_WRITE_ANNOTATIONS,
} from "../src/personal-tools.js";
import { json, personalTools } from "./helpers.js";

/** Synthetic tests for the annotation and bookmark personal tools (tasks 4.1-4.4). */

const CFI = "epubcfi(/6/4!/4/2,/1:0,/1:12)";
const unavailable = () => json({ message: "gateway timeout" }, 504);

// ---- 4.1 create / update ----

test("create_annotation and update_annotation are WRITE tools with write presets", () => {
  const h = personalTools(() => json({}));
  const create = h.configs.get("create_annotation")!;
  const update = h.configs.get("update_annotation")!;
  assert.match(create.description!, /^WRITE: /);
  assert.match(update.description!, /^WRITE: /);
  assert.deepEqual(create.annotations, PERSONAL_WRITE_ANNOTATIONS);
  assert.deepEqual(update.annotations, PERSONAL_OVERWRITE_ANNOTATIONS);
  assert.match(create.description!, /not CFIs/);
});

test("create_annotation POSTs only the supplied fields and returns the new id", async () => {
  const h = personalTools(() => json({ id: 41, bookId: 5, text: "Call me" }, 201));
  const { result, data } = await h.call("create_annotation", {
    bookId: 5,
    text: "Call me",
    cfi: CFI,
    note: "Opening line",
  });
  assert.ok(!result.isError);
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].method, "POST");
  assert.equal(h.requests[0].path, "/books/5/annotations");
  assert.deepEqual(h.requests[0].body, {
    text: "Call me",
    cfi: CFI,
    note: "Opening line",
  });
  assert.deepEqual(data, {
    httpStatus: 201,
    bookId: 5,
    annotation: { id: 41, bookId: 5, text: "Call me" },
  });
});

test("create_annotation sends a pdf location with bookFileId, colour and style", async () => {
  const h = personalTools(() => json({ id: 42 }, 201));
  const pdf = {
    page: 0,
    rect: { x: 1, y: 2, width: 3, height: 4 },
    rects: [{ x: 1, y: 2, width: 3, height: 4 }],
  };
  await h.call("create_annotation", {
    bookId: 5,
    text: "",
    pdf,
    bookFileId: 9,
    color: "#FFD54F",
    style: "underline",
    chapterTitle: "One",
  });
  assert.deepEqual(h.requests[0].body, {
    text: "",
    pdf,
    bookFileId: 9,
    color: "#FFD54F",
    style: "underline",
    chapterTitle: "One",
  });
});

test("create_annotation refuses bad locations before sending", async () => {
  const h = personalTools(() => json({ id: 1 }));
  const pdf = { page: 1, rect: { x: 0, y: 0, width: 1, height: 1 }, rects: [] };
  for (const args of [
    { bookId: 5, text: "t" },
    { bookId: 5, text: "t", cfi: CFI, pdf: { ...pdf, rects: [pdf.rect] }, bookFileId: 2 },
    { bookId: 5, text: "t", pdf: { ...pdf, rects: [pdf.rect] } },
    { bookId: 5, text: "", cfi: CFI },
  ]) {
    const { result, text } = await h.call("create_annotation", args);
    assert.equal(result.isError, true);
    assert.match(text, /No request was sent/);
  }
  await assert.rejects(h.call("create_annotation", { bookId: 5, text: "t", pdf }));
  await assert.rejects(
    h.call("create_annotation", { bookId: 5, text: "t", cfi: "x".repeat(2001) }),
  );
  await assert.rejects(
    h.call("create_annotation", { bookId: 5, text: "t", cfi: CFI, style: "bold" }),
  );
  await assert.rejects(
    h.call("create_annotation", {
      bookId: 5,
      text: "t",
      cfi: CFI,
      color: "c".repeat(21),
    }),
  );
  assert.equal(h.requests.length, 0);
});

test("create_annotation on 504 is unconfirmed after one request", async () => {
  const h = personalTools(unavailable);
  const { result, text } = await h.call("create_annotation", {
    bookId: 5,
    text: "t",
    cfi: CFI,
  });
  assert.equal(result.isError, true);
  assert.equal(h.requests.length, 1);
  assert.match(text, /Outcome unconfirmed/);
  assert.match(text, /get_annotations/);
});

test("update_annotation PATCHes only the given fields, including note: null", async () => {
  const h = personalTools(() => json({ id: 12, note: "Key idea" }));
  const { result, data } = await h.call("update_annotation", {
    bookId: 5,
    annotationId: 12,
    note: "Key idea",
  });
  assert.ok(!result.isError);
  assert.equal(h.requests[0].method, "PATCH");
  assert.equal(h.requests[0].path, "/books/5/annotations/12");
  assert.deepEqual(h.requests[0].body, { note: "Key idea" });
  assert.equal((data as { annotationId: number }).annotationId, 12);

  await h.call("update_annotation", {
    bookId: 5,
    annotationId: 12,
    note: null,
    starred: false,
    style: "squiggly",
  });
  assert.deepEqual(h.requests[1].body, { note: null, style: "squiggly", starred: false });
});

test("update_annotation refuses an empty update before sending", async () => {
  const h = personalTools(() => json({}));
  const { result, text } = await h.call("update_annotation", {
    bookId: 5,
    annotationId: 12,
  });
  assert.equal(result.isError, true);
  assert.match(text, /at least one/);
  assert.match(text, /No request was sent/);
  await assert.rejects(
    h.call("update_annotation", { bookId: 5, annotationId: 0, note: "x" }),
  );
  assert.equal(h.requests.length, 0);
});

test("update_annotation on 504 is unconfirmed; a 404 is a plain refusal", async () => {
  const h = personalTools(unavailable);
  const { result, text } = await h.call("update_annotation", {
    bookId: 5,
    annotationId: 12,
    color: "red",
  });
  assert.equal(result.isError, true);
  assert.equal(h.requests.length, 1);
  assert.match(text, /Outcome unconfirmed/);

  const g = personalTools(() =>
    json({ message: "Annotation 12 not found for book 5", statusCode: 404 }, 404),
  );
  const refused = await g.call("update_annotation", {
    bookId: 5,
    annotationId: 12,
    starred: true,
  });
  assert.equal(refused.result.isError, true);
  assert.equal(g.requests.length, 1);
  assert.doesNotMatch(refused.text, /Outcome unconfirmed/);
});
