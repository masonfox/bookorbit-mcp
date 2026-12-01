import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PERSONAL_DESTRUCTIVE_ANNOTATIONS,
  PERSONAL_OVERWRITE_ANNOTATIONS,
  PERSONAL_OUTPUT_CAP,
  PERSONAL_READ_ANNOTATIONS,
  PERSONAL_WRITE_ANNOTATIONS,
} from "../src/personal-common.js";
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

// ---- 4.2 trash / purge / bulk ----

const noContent = () => new Response(null, { status: 204 });

test("delete, purge and bulk annotation tools are destructive WRITE tools", () => {
  const h = personalTools(() => json({}));
  for (const name of [
    "delete_annotation",
    "purge_annotation",
    "bulk_update_annotations",
  ]) {
    const cfg = h.configs.get(name)!;
    assert.match(cfg.description!, /^WRITE: /, name);
    assert.deepEqual(cfg.annotations, PERSONAL_DESTRUCTIVE_ANNOTATIONS, name);
  }
  const purge = h.configs.get("purge_annotation")!.description!;
  assert.match(purge, /Permanently/);
  assert.match(purge, /cannot be undone/);
  assert.match(purge, /must already be in the trash/);
});

test("delete_annotation sends one DELETE /books/5/annotations/12 without a body", async () => {
  const h = personalTools(noContent);
  const { result, data } = await h.call("delete_annotation", {
    bookId: 5,
    annotationId: 12,
  });
  assert.ok(!result.isError);
  assert.deepEqual(
    h.requests.map((r) => [r.method, r.path, r.body]),
    [["DELETE", "/books/5/annotations/12", undefined]],
  );
  assert.deepEqual(data, { httpStatus: 204, bookId: 5, annotationId: 12, trashed: true });
});

test("delete_annotation on 504 is unconfirmed; a 404 is a plain refusal", async () => {
  const h = personalTools(unavailable);
  const { text } = await h.call("delete_annotation", { bookId: 5, annotationId: 12 });
  assert.equal(h.requests.length, 1);
  assert.match(text, /Outcome unconfirmed/);
  const g = personalTools(() =>
    json({ message: "Annotation 12 not found for book 5" }, 404),
  );
  const refused = await g.call("delete_annotation", { bookId: 5, annotationId: 12 });
  assert.equal(refused.result.isError, true);
  assert.doesNotMatch(refused.text, /Outcome unconfirmed/);
  await assert.rejects(g.call("delete_annotation", { bookId: -1, annotationId: 12 }));
  assert.equal(g.requests.length, 1);
});

test("purge_annotation sends DELETE /annotations/{id}; a 409 pending sync is a refusal", async () => {
  const h = personalTools(noContent);
  const { data } = await h.call("purge_annotation", { annotationId: 12 });
  assert.deepEqual(
    h.requests.map((r) => [r.method, r.path]),
    [["DELETE", "/annotations/12"]],
  );
  assert.deepEqual(data, { httpStatus: 204, annotationId: 12, purged: true });

  const g = personalTools(() =>
    json(
      {
        errorCode: "ANNOTATION_PURGE_PENDING_DEVICE_SYNC",
        message: "This annotation is still queued for deletion on a synced device.",
      },
      409,
    ),
  );
  const refused = await g.call("purge_annotation", { annotationId: 12 });
  assert.equal(refused.result.isError, true);
  assert.equal(g.requests.length, 1);
  assert.doesNotMatch(refused.text, /Outcome unconfirmed/);

  const u = personalTools(unavailable);
  const { text } = await u.call("purge_annotation", { annotationId: 12 });
  assert.equal(u.requests.length, 1);
  assert.match(text, /Outcome unconfirmed/);
});

test("bulk_update_annotations sends de-duplicated ids and reports skipped rows", async () => {
  const h = personalTools(() => json({ affected: 2 }));
  const { result, data } = await h.call("bulk_update_annotations", {
    action: "restyle",
    annotationIds: [3, 1, 3, 2],
    color: "green",
  });
  assert.ok(!result.isError);
  assert.equal(h.requests[0].method, "POST");
  assert.equal(h.requests[0].path, "/annotations/bulk");
  assert.deepEqual(h.requests[0].body, {
    ids: [3, 1, 2],
    action: "restyle",
    color: "green",
  });
  const out = data as { requested: number; affected: number; note: string };
  assert.equal(out.requested, 3);
  assert.equal(out.affected, 2);
  assert.match(out.note, /1 of 3 were skipped/);

  await h.call("bulk_update_annotations", { action: "restore", annotationIds: [7] });
  assert.deepEqual(h.requests[1].body, { ids: [7], action: "restore" });
});

test("bulk_update_annotations refuses restyle rules and bad id lists before sending", async () => {
  const h = personalTools(() => json({ affected: 1 }));
  const restyle = await h.call("bulk_update_annotations", {
    action: "restyle",
    annotationIds: [1],
  });
  assert.equal(restyle.result.isError, true);
  assert.match(restyle.text, /restyle needs color, style or both/);
  const star = await h.call("bulk_update_annotations", {
    action: "star",
    annotationIds: [1],
    color: "red",
  });
  assert.equal(star.result.isError, true);
  assert.match(star.text, /only to restyle/);
  await assert.rejects(
    h.call("bulk_update_annotations", { action: "star", annotationIds: [] }),
  );
  await assert.rejects(
    h.call("bulk_update_annotations", {
      action: "star",
      annotationIds: Array.from({ length: 501 }, (_, i) => i + 1),
    }),
  );
  await assert.rejects(
    h.call("bulk_update_annotations", { action: "purge", annotationIds: [1] }),
  );
  assert.equal(h.requests.length, 0);
});

test("bulk_update_annotations on 504 is unconfirmed; a 403 is a plain refusal", async () => {
  const h = personalTools(unavailable);
  const { text } = await h.call("bulk_update_annotations", {
    action: "trash",
    annotationIds: [1],
  });
  assert.equal(h.requests.length, 1);
  assert.match(text, /Outcome unconfirmed/);
  const g = personalTools(() =>
    json({ message: "API key is read-only", errorCode: "API_KEY_READ_ONLY" }, 403),
  );
  const refused = await g.call("bulk_update_annotations", {
    action: "unstar",
    annotationIds: [1],
  });
  assert.equal(refused.result.isError, true);
  assert.doesNotMatch(refused.text, /Outcome unconfirmed/);
});

// ---- 4.3 bookmarks ----

test("bookmark tools are WRITE tools with matching presets", () => {
  const h = personalTools(() => json({}));
  const expected = {
    create_bookmark: PERSONAL_WRITE_ANNOTATIONS,
    update_bookmark: PERSONAL_OVERWRITE_ANNOTATIONS,
    delete_bookmark: PERSONAL_DESTRUCTIVE_ANNOTATIONS,
  };
  for (const [name, preset] of Object.entries(expected)) {
    const cfg = h.configs.get(name)!;
    assert.match(cfg.description!, /^WRITE: /, name);
    assert.deepEqual(cfg.annotations, preset, name);
  }
});

test("create_bookmark POSTs cfi, title and an optional bookFileId", async () => {
  const h = personalTools(() => json({ id: 8, cfi: CFI, title: "Here" }, 201));
  const { result, data } = await h.call("create_bookmark", {
    bookId: 5,
    cfi: CFI,
    title: "Here",
  });
  assert.ok(!result.isError);
  assert.equal(h.requests[0].method, "POST");
  assert.equal(h.requests[0].path, "/books/5/bookmarks");
  assert.deepEqual(h.requests[0].body, { cfi: CFI, title: "Here" });
  assert.deepEqual(data, {
    httpStatus: 201,
    bookId: 5,
    bookmark: { id: 8, cfi: CFI, title: "Here" },
  });
  await h.call("create_bookmark", { bookId: 5, cfi: CFI, title: "Here", bookFileId: 3 });
  assert.deepEqual(h.requests[1].body, { bookFileId: 3, cfi: CFI, title: "Here" });
  await assert.rejects(h.call("create_bookmark", { bookId: 5, cfi: CFI, title: "" }));
  await assert.rejects(h.call("create_bookmark", { bookId: 5, cfi: "", title: "T" }));
  await assert.rejects(
    h.call("create_bookmark", { bookId: 5, cfi: CFI, title: "t".repeat(501) }),
  );
  assert.equal(h.requests.length, 2);
});

test("create_bookmark on 504 is unconfirmed after one request", async () => {
  const h = personalTools(unavailable);
  const { result, text } = await h.call("create_bookmark", {
    bookId: 5,
    cfi: CFI,
    title: "T",
  });
  assert.equal(result.isError, true);
  assert.equal(h.requests.length, 1);
  assert.match(text, /Outcome unconfirmed/);
  assert.match(text, /get_bookmarks/);
});

test("update_bookmark PATCHes { title } or a null note", async () => {
  const h = personalTools(() => json({ id: 8, title: "Renamed" }));
  const { result } = await h.call("update_bookmark", {
    bookId: 5,
    bookmarkId: 8,
    title: "Renamed",
  });
  assert.ok(!result.isError);
  assert.equal(h.requests[0].method, "PATCH");
  assert.equal(h.requests[0].path, "/books/5/bookmarks/8");
  assert.deepEqual(h.requests[0].body, { title: "Renamed" });
  await h.call("update_bookmark", { bookId: 5, bookmarkId: 8, note: null });
  assert.deepEqual(h.requests[1].body, { note: null });
});

test("update_bookmark refuses an empty update and bad fields before sending", async () => {
  const h = personalTools(() => json({}));
  const { result, text } = await h.call("update_bookmark", { bookId: 5, bookmarkId: 8 });
  assert.equal(result.isError, true);
  assert.match(text, /at least one of title or note/);
  await assert.rejects(
    h.call("update_bookmark", { bookId: 5, bookmarkId: 8, title: "   " }),
  );
  await assert.rejects(
    h.call("update_bookmark", { bookId: 5, bookmarkId: 8, note: "n".repeat(4001) }),
  );
  assert.equal(h.requests.length, 0);
});

test("update_bookmark on 504 is unconfirmed", async () => {
  const h = personalTools(unavailable);
  const { text } = await h.call("update_bookmark", {
    bookId: 5,
    bookmarkId: 8,
    note: "n",
  });
  assert.equal(h.requests.length, 1);
  assert.match(text, /Outcome unconfirmed/);
});

test("delete_bookmark sends one DELETE; a 404 is a refusal without the unconfirmed note", async () => {
  const h = personalTools(() => new Response(null, { status: 204 }));
  const { data } = await h.call("delete_bookmark", { bookId: 5, bookmarkId: 8 });
  assert.deepEqual(
    h.requests.map((r) => [r.method, r.path, r.body]),
    [["DELETE", "/books/5/bookmarks/8", undefined]],
  );
  assert.deepEqual(data, { httpStatus: 204, bookId: 5, bookmarkId: 8, deleted: true });

  const g = personalTools(() =>
    json({ message: "Bookmark 8 not found for book 5" }, 404),
  );
  const refused = await g.call("delete_bookmark", { bookId: 5, bookmarkId: 8 });
  assert.equal(refused.result.isError, true);
  assert.equal(g.requests.length, 1);
  assert.match(refused.text, /Bookmark 8 not found/);
  assert.doesNotMatch(refused.text, /Outcome unconfirmed/);

  const u = personalTools(unavailable);
  const { text } = await u.call("delete_bookmark", { bookId: 5, bookmarkId: 8 });
  assert.equal(u.requests.length, 1);
  assert.match(text, /Outcome unconfirmed/);
});

// ---- 4.4 export ----

const textResponse = (body: string, contentType: string, status = 200) =>
  new Response(body, { status, headers: { "content-type": contentType } });

test("export_annotations is a read-only tool", () => {
  const h = personalTools(() => json({}));
  const cfg = h.configs.get("export_annotations")!;
  assert.deepEqual(cfg.annotations, PERSONAL_READ_ANNOTATIONS);
  assert.doesNotMatch(cfg.description!, /^WRITE/);
});

test("export_annotations GETs format=md with a book filter and returns the text as-is", async () => {
  const md = "# Annotations\n\n## A Synthetic Book\n\n> A line\n";
  const h = personalTools(() => textResponse(md, "text/markdown; charset=utf-8"));
  const { result, text } = await h.call("export_annotations", {
    format: "md",
    bookId: 5,
  });
  assert.ok(!result.isError);
  assert.equal(text, md);
  assert.deepEqual(
    h.requests.map((r) => [r.method, r.path]),
    [["GET", "/annotations/export?format=md&bookId=5"]],
  );
});

test("export_annotations sends every filter, joining list filters with commas", async () => {
  const csv = "book,text\nA,line\n";
  const h = personalTools(() => textResponse(csv, "text/csv; charset=utf-8"));
  const { text } = await h.call("export_annotations", {
    format: "csv",
    search: "orbit",
    chapter: "One",
    colors: ["#FFD54F", "green"],
    styles: ["highlight", "underline"],
    origins: ["web", "kobo"],
    dateFrom: "2026-01-01",
    dateTo: "2026-02-01T00:00:00Z",
    hasNote: true,
    needsReview: false,
    status: "trashed",
  });
  assert.equal(text, csv);
  const url = new URL(`https://x.invalid${h.requests[0].path}`);
  assert.equal(url.pathname, "/annotations/export");
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    format: "csv",
    search: "orbit",
    chapter: "One",
    dateFrom: "2026-01-01",
    dateTo: "2026-02-01T00:00:00Z",
    hasNote: "true",
    needsReview: "false",
    status: "trashed",
    colors: "#FFD54F,green",
    styles: "highlight,underline",
    origins: "web,kobo",
  });
});

test("export_annotations defaults to md and refuses bad filters before sending", async () => {
  const h = personalTools(() => textResponse("# Annotations\n", "text/markdown"));
  await h.call("export_annotations", {});
  assert.equal(h.requests[0].path, "/annotations/export?format=md");
  await assert.rejects(h.call("export_annotations", { format: "pdf" }));
  await assert.rejects(h.call("export_annotations", { search: "s".repeat(201) }));
  await assert.rejects(h.call("export_annotations", { status: "deleted" }));
  await assert.rejects(h.call("export_annotations", { dateFrom: "yesterday" }));
  assert.equal(h.requests.length, 1);
});

test("export_annotations truncates an export over 60k characters with a lower bound on its length", async () => {
  const big = JSON.stringify(
    Array.from({ length: 2000 }, (_, i) => ({ id: i + 1, text: "x".repeat(40) })),
  );
  assert.ok(big.length > PERSONAL_OUTPUT_CAP);
  const h = personalTools(() => textResponse(big, "application/json; charset=utf-8"));
  const { result, text } = await h.call("export_annotations", { format: "json" });
  assert.ok(!result.isError);
  assert.ok(text.length <= PERSONAL_OUTPUT_CAP);
  assert.match(text, /\[output truncated\]/);
  assert.match(text, /"originalLength":"at least \d+ characters"/);
  assert.match(text, /narrow it with bookId/);
});

test("export_annotations reports an exactly cap+1 export as at least its length, not more", async () => {
  const body = "y".repeat(PERSONAL_OUTPUT_CAP + 1);
  const h = personalTools(() => textResponse(body, "text/markdown; charset=utf-8"));
  const { result, text } = await h.call("export_annotations", { format: "md" });
  assert.ok(!result.isError);
  assert.ok(text.length <= PERSONAL_OUTPUT_CAP);
  assert.ok(
    text.includes(`"originalLength":"at least ${PERSONAL_OUTPUT_CAP + 1} characters"`),
    text.slice(-300),
  );
  assert.doesNotMatch(text, /more than/);
});

test("export_annotations stops reading a large streamed export at the budget and cancels it", async () => {
  let pulls = 0;
  let cancelled = false;
  const chunk = new TextEncoder().encode("- synthetic highlight ".repeat(500)); // 11,000 bytes
  const h = personalTools(
    () =>
      new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            pulls++;
            controller.enqueue(chunk);
          },
          cancel() {
            cancelled = true;
          },
        }),
        { status: 200, headers: { "content-type": "text/markdown; charset=utf-8" } },
      ),
  );
  const { result, text } = await h.call("export_annotations", { format: "md" });
  assert.ok(!result.isError);
  assert.ok(cancelled, "the export stream must be cancelled");
  assert.ok(pulls < 20, `${pulls} chunks pulled`);
  assert.ok(text.length <= PERSONAL_OUTPUT_CAP, `${text.length} characters`);
  assert.match(text, /^- synthetic highlight/);
  assert.match(text, /\[output truncated\]/);
  assert.match(text, /"originalLength":"at least \d+ characters"/);
  assert.match(text, /narrow it with bookId/);
});

test("export_annotations refuses an unexpected content type and reports upstream errors", async () => {
  const h = personalTools(() => textResponse("<html></html>", "text/html"));
  const { result, text } = await h.call("export_annotations", { format: "csv" });
  assert.equal(result.isError, true);
  assert.match(text, /content type 'text\/html'/);

  const g = personalTools(() => json({ message: "Bad Request" }, 400));
  const failed = await g.call("export_annotations", { format: "json" });
  assert.equal(failed.result.isError, true);
  assert.equal(g.requests.length, 1);
});
