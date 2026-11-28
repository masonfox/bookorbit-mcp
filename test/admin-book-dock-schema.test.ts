import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import {
  bookDockControlInputShape,
  bookDockFileIdsInputShape,
  bookDockFinalizeInputShape,
  bookDockMetadataShape,
  bookDockSetTargetInputShape,
  listBookDockFilesInputShape,
  updateBookDockFileInputShape,
} from "../src/admin-schema.js";

const list = z.object(listBookDockFilesInputShape);
const ids = z.object(bookDockFileIdsInputShape);
const finalize = z.object(bookDockFinalizeInputShape);

test("list filter accepts only pending, ready and error", () => {
  for (const status of ["pending", "ready", "error"])
    assert.ok(list.safeParse({ status }).success, status);
  for (const status of ["fetching", "extracting", "done"]) {
    const r = list.safeParse({ status });
    assert.ok(!r.success, status);
    assert.match(r.error.issues[0].message, /only pending, ready or error/);
  }
});

test("list limit is 1-100 and page is one-based", () => {
  assert.ok(list.safeParse({ limit: 1, page: 1 }).success);
  assert.ok(list.safeParse({ limit: 100 }).success);
  assert.ok(!list.safeParse({ limit: 101 }).success);
  assert.ok(!list.safeParse({ limit: 0 }).success);
  assert.ok(!list.safeParse({ page: 0 }).success);
});

test("list dock, hold, sort and search values follow v3.10.0", () => {
  assert.ok(list.safeParse({ dock: "unsorted" }).success);
  assert.ok(list.safeParse({ dock: "12" }).success);
  assert.ok(!list.safeParse({ dock: "0" }).success);
  assert.ok(!list.safeParse({ dock: "1234567890" }).success);
  assert.ok(!list.safeParse({ dock: "all" }).success);
  for (const hold of ["held", "clear", "duplicate", "waiting_for_manager"])
    assert.ok(list.safeParse({ hold }).success, hold);
  assert.ok(!list.safeParse({ hold: "pending" }).success);
  assert.ok(list.safeParse({ sort: "attention", order: "asc" }).success);
  assert.ok(!list.safeParse({ sort: "title" }).success);
  assert.ok(list.safeParse({ search: "x".repeat(500) }).success);
  assert.ok(!list.safeParse({ search: "x".repeat(501) }).success);
});

test("fileIds must be 1-100 unique positive integers", () => {
  assert.ok(ids.safeParse({ fileIds: [1, 2] }).success);
  assert.ok(
    ids.safeParse({ fileIds: Array.from({ length: 100 }, (_, i) => i + 1) }).success,
  );
  assert.ok(!ids.safeParse({ fileIds: [] }).success);
  assert.ok(
    !ids.safeParse({ fileIds: Array.from({ length: 101 }, (_, i) => i + 1) }).success,
  );
  assert.ok(!ids.safeParse({ fileIds: [1, 1] }).success);
  assert.ok(!ids.safeParse({ fileIds: [0] }).success);
  assert.ok(!ids.safeParse({ fileIds: [1.5] }).success);
  // Selection is explicit: no selectAll field exists.
  assert.ok(!("selectAll" in bookDockFileIdsInputShape));
  assert.ok(!("selectAll" in bookDockFinalizeInputShape));
});

test("set target takes nullable IDs and requires both keys", () => {
  const s = z.object(bookDockSetTargetInputShape);
  assert.ok(s.safeParse({ fileIds: [3], targetLibraryId: 2, targetFolderId: 5 }).success);
  assert.ok(
    s.safeParse({ fileIds: [3], targetLibraryId: null, targetFolderId: null }).success,
  );
  assert.ok(!s.safeParse({ fileIds: [3], targetLibraryId: 2 }).success);
});

test("update accepts nullable targets and strict metadata", () => {
  const u = z.object(updateBookDockFileInputShape);
  assert.ok(u.safeParse({ fileId: 9, targetLibraryId: null }).success);
  assert.ok(
    u.safeParse({
      fileId: 9,
      selectedMetadata: { title: "Synthetic", authors: ["A"], seriesIndex: "2.5" },
    }).success,
  );
  assert.ok(!u.safeParse({ fileId: 9, selectedMetadata: { unknownField: 1 } }).success);
  assert.ok(!bookDockMetadataShape.safeParse({ seriesIndex: "two" }).success);
  assert.ok(!bookDockMetadataShape.safeParse({ publishedDate: "2020" }).success);
  assert.ok(!bookDockMetadataShape.safeParse({ publishedYear: 999 }).success);
});

test("finalize overrides follow FinalizeOverrideDto", () => {
  assert.ok(
    finalize.safeParse({
      fileIds: [1],
      defaultLibraryId: 2,
      defaultFolderId: 5,
      overrides: [
        {
          fileId: 1,
          libraryId: 2,
          folderId: 5,
          targetFileName: "x.epub",
          joinBook: { bookId: 7 },
        },
      ],
    }).success,
  );
  assert.ok(
    !finalize.safeParse({ fileIds: [1], overrides: [{ fileId: 1, extra: 1 }] }).success,
  );
  assert.ok(
    !finalize.safeParse({ fileIds: [1], overrides: [{ fileId: 1, targetFileName: "" }] })
      .success,
  );
  assert.ok(
    !finalize.safeParse({
      fileIds: [1],
      overrides: [{ fileId: 1, joinBook: { bookId: 0 } }],
    }).success,
  );
});

test("control action is pause, resume or rescan", () => {
  const c = z.object(bookDockControlInputShape);
  for (const action of ["pause", "resume", "rescan"])
    assert.ok(c.safeParse({ action }).success);
  assert.ok(!c.safeParse({ action: "stop" }).success);
});
