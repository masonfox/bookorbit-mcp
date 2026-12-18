import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { BookCache } from "../src/cache.js";
import { BookService } from "../src/book-service.js";
import { registerTools } from "../src/tools.js";
import type { BookOrbitClient } from "../src/bookorbit-client.js";
import type { EpubInfo } from "../src/types.js";

const info: EpubInfo = JSON.parse(
  readFileSync(
    fileURLToPath(new URL("./fixtures/epub-info.json", import.meta.url)),
    "utf8",
  ),
);
const chapterXhtml = readFileSync(
  fileURLToPath(new URL("./fixtures/chapter-bundle.xhtml", import.meta.url)),
  "utf8",
);

type Handler = (args: Record<string, unknown>) => Promise<{
  content: Array<{ type: string; text?: string; data?: string; mimeType?: string }>;
  isError?: boolean;
}>;

/** Statistics client calls made by the stub, to prove refusals send nothing. */
const statisticCalls: string[] = [];
/** The options of the stub's last getSeriesBooks call. */
let lastSeriesBooksOpts: unknown = null;

/** Minimal fake McpServer capturing registered tool handlers. */
function fakeServer() {
  const handlers = new Map<string, Handler>();
  const schemas = new Map<string, z.ZodRawShape>();
  const server = {
    registerTool(name: string, cfg: { inputSchema: z.ZodRawShape }, handler: Handler) {
      handlers.set(name, handler);
      schemas.set(name, cfg.inputSchema);
    },
  };
  const call = async (name: string, args: Record<string, unknown>) => {
    const h = handlers.get(name);
    assert.ok(h, `tool ${name} not registered`);
    const res = await h(z.object(schemas.get(name)!).parse(args));
    const first = res.content[0];
    const data =
      res.isError || first?.type !== "text" ? null : JSON.parse(first.text as string);
    return { res, data };
  };
  return { server, call };
}

function stubClient() {
  const client = {
    async getCacheNamespace() {
      return "test-server-user";
    },
    async getBook(id: number) {
      return {
        id,
        title: "Sample Book",
        authors: [{ id: 1, name: "Test Author", sortName: null }],
        libraryId: 1,
        updatedAt: "2026-07-10",
        files: [
          {
            id: 69,
            format: "epub",
            role: "primary",
            sizeBytes: 1000,
            filename: "sample.epub",
          },
        ],
      };
    },
    async searchBooks(_q: string) {
      return [
        {
          id: 327,
          title: "Sample Book",
          authors: ["Test Author"],
          seriesName: "Sample Series",
          libraryId: 1,
          libraryName: "eBooks",
          updatedAt: "2026-07-10",
          formats: ["epub"],
        },
      ];
    },
    async getEpubInfo() {
      return info;
    },
    async getEpubFile(_id: number, path: string) {
      if (path.endsWith("bundle.xhtml")) return chapterXhtml;
      return `<html><body><p>Stub ${path}</p></body></html>`;
    },
    async listAnnotatedBooks() {
      return [
        { bookId: 327, bookTitle: "Sample Book", author: "Test Author", count: 2 },
        { bookId: 400, bookTitle: "Other Book", author: "Someone Else", count: 1 },
      ];
    },
    async getAnnotations(
      bookId: number,
      opts: { page?: number; pageSize?: number } = {},
    ) {
      if (bookId === 999)
        return {
          items: [],
          total: 0,
          page: opts.page ?? 1,
          pageSize: opts.pageSize ?? 25,
          stats: {},
        };
      // The server applies position sorting before paging.
      const items = [
        {
          id: 2,
          bookId,
          cfi: "epubcfi(/6/8!/4/2)",
          jumpFileId: 5,
          pageno: 42,
          text: "second chapter highlight",
          color: "#111",
          style: "highlight",
          note: "a note",
          chapterTitle: "Two",
          chapterIndex: 2,
          origin: "koreader",
          positionStatus: "exact",
          createdAt: "2026-07-02T00:00:00.000Z",
        },
        {
          id: 1,
          bookId,
          cfi: "epubcfi(/6/4!/4/2)",
          jumpFileId: 3,
          pageno: 10,
          text: "first chapter highlight",
          color: "#222",
          style: "highlight",
          note: null,
          chapterTitle: "One",
          chapterIndex: 1,
          origin: "koreader",
          positionStatus: "exact",
          createdAt: "2026-07-01T00:00:00.000Z",
        },
      ].reverse();
      return {
        items,
        total: items.length,
        page: opts.page ?? 1,
        pageSize: opts.pageSize ?? 25,
        stats: {},
      };
    },
    async listAnnotations(opts?: { page?: number; pageSize?: number; bookId?: number }) {
      const all = [
        {
          id: 2,
          bookId: 327,
          cfi: null,
          jumpFileId: null,
          pageno: 42,
          text: "highlight from sample book",
          color: "#111",
          style: "highlight",
          note: "a note",
          chapterTitle: "Two",
          chapterIndex: 2,
          origin: "koreader",
          positionStatus: "exact",
          createdAt: "2026-07-02T00:00:00.000Z",
          bookTitle: "Sample Book",
          author: "Test Author",
          deletedAt: null,
        },
        {
          id: 9,
          bookId: 400,
          cfi: null,
          jumpFileId: null,
          pageno: 7,
          text: "highlight from other book",
          color: "#333",
          style: "highlight",
          note: null,
          chapterTitle: "Intro",
          chapterIndex: 1,
          origin: "koreader",
          positionStatus: "exact",
          createdAt: "2026-07-03T00:00:00.000Z",
          bookTitle: "Other Book",
          author: "Someone Else",
          deletedAt: null,
        },
      ];
      const items =
        opts?.bookId != null ? all.filter((a) => a.bookId === opts.bookId) : all;
      return {
        items,
        total: items.length,
        page: opts?.page ?? 1,
        pageSize: opts?.pageSize ?? 25,
        stats: {
          books: 2,
          withNotes: 1,
          originBreakdown: [{ origin: "koreader", count: items.length }],
        },
      };
    },
    // A rich browse-book item carrying noise fields the tools must trim.
    async getRelatedBooks(_bookId: number, kind: string) {
      return [
        {
          id: kind === "same_author" ? 500 : 116,
          title: "Related Book",
          authors: ["Test Author"],
          seriesIndex: kind === "same_series" ? "2" : undefined,
          hasCover: true,
          isAudiobook: false,
          isComic: false,
          updatedAt: "2026-06-21T03:06:03.762Z",
        },
      ];
    },
    async listSeries(opts?: { page?: number; size?: number }) {
      return {
        items: [
          {
            id: 387,
            name: "Between Earth and Sky",
            bookCount: 3,
            readCount: 0,
            authors: ["Rebecca Roanhorse"],
            coverBookIds: [245, 246, 247],
            lastAddedAt: "2026-06-21T19:46:23.164Z",
          },
        ],
        total: 34,
        page: opts?.page ?? 1,
        size: opts?.size ?? 25,
      };
    },
    async getSeriesBooks(_seriesId: number, opts?: { page?: number; size?: number }) {
      lastSeriesBooksOpts = opts ?? null;
      return {
        items: [sampleBookItem()],
        total: 1,
        page: opts?.page ?? 1,
        size: opts?.size ?? 25,
      };
    },
    async listAuthors(opts?: { page?: number; size?: number }) {
      return {
        items: [
          {
            id: 192,
            name: "Aldous Huxley",
            sortName: null,
            description: "A biography of the author.",
            bookCount: 1,
            lastAddedAt: "2026-06-21T18:16:44.256Z",
          },
        ],
        total: 48,
        page: opts?.page ?? 1,
        size: opts?.size ?? 25,
      };
    },
    async getAuthor(authorId: number) {
      return {
        id: authorId,
        name: "Aldous Huxley",
        sortName: null,
        description: "A biography of the author.",
        bookCount: 1,
        lastAddedAt: "2026-06-21T18:16:44.256Z",
      };
    },
    async getAuthorBooks(_authorId: number, opts?: { page?: number; size?: number }) {
      return {
        items: [sampleBookItem()],
        total: 1,
        page: opts?.page ?? 1,
        size: opts?.size ?? 25,
      };
    },
    async listCollections() {
      return [{ id: 7, name: "Favorites", bookCount: 4 }];
    },
    async getCollectionBooks(_id: number, opts?: { page?: number; size?: number }) {
      return {
        items: [sampleBookItem()],
        total: 1,
        page: opts?.page ?? 1,
        size: opts?.size ?? 25,
      };
    },
    async listSmartScopes() {
      return [{ id: 3, name: "Unread Sci-Fi" }];
    },
    async getSmartScopeBooks(_id: number, opts?: { page?: number; size?: number }) {
      return {
        items: [sampleBookItem()],
        total: 1,
        page: opts?.page ?? 1,
        size: opts?.size ?? 25,
      };
    },
    async getReadingProgress(_bookId: number) {
      return [
        {
          fileId: 69,
          cfi: null,
          pageNumber: null,
          percentage: 0.1,
          koboLocationSource: null,
          koboLocationType: null,
          koreaderProgress: "/body/DocFragment[1]/body/div",
          updatedAt: "2026-07-15T23:10:34.231Z",
        },
      ];
    },
    async getAudioProgress(_bookId: number) {
      return null;
    },
    async listCurrentlyReading() {
      return {
        books: [
          {
            bookId: 115,
            title: "Ender's Game",
            authors: ["Orson Scott Card"],
            progress: 0.1,
            fileFormat: "epub",
            hasCover: true,
            fileId: 69,
          },
        ],
      };
    },
    async getReadingSessions(
      _bookId: number,
      opts?: { page?: number; pageSize?: number },
    ) {
      return {
        items: [],
        total: 0,
        page: opts?.page ?? 1,
        pageSize: opts?.pageSize ?? 25,
        stats: {
          totalSessions: 0,
          totalSeconds: 0,
          avgDurationSeconds: 0,
          firstSessionAt: null,
          lastSessionAt: null,
          paceProgressDelta: 0,
          paceDurationSeconds: 0,
        },
      };
    },
    async getLibraryOverview(libraryIds?: number[]) {
      statisticCalls.push(`overview:${JSON.stringify(libraryIds ?? null)}`);
      return {
        libraryIds: libraryIds ?? [1],
        books: 170,
        addedThisYear: 12,
        storageBytes: 297535871,
        authors: 48,
        series: 34,
        publishers: 12,
        medianScore: 81,
        lowScoreCount: 4,
      };
    },
    async getUserStatisticsSummary() {
      return {
        trackedBooks: 5,
        startedBooks: 3,
        inProgressBooks: 2,
        completedBooks: 1,
        meanProgressPercent: 42,
      };
    },
    async listLibraries() {
      return [
        {
          id: 1,
          name: "eBooks",
          displayOrder: 0,
          watch: true,
          organizationMode: "author",
        },
      ];
    },
    async getLibraryStats(_libraryId: number) {
      return {
        totalBooks: 170,
        totalSizeBytes: 297535871,
        formatCounts: { epub: 168, pdf: 1, mobi: 1 },
      };
    },
    // The three kind-dispatch tools; stubs echo their args for forwarding assertions.
    async suggestMetadata(kind: string, q: string) {
      return { echoedKind: kind, echoedQ: q, sample: [{ name: "Author Name" }] };
    },
    async getLibraryStatistic(kind: string, opts?: unknown) {
      statisticCalls.push(`library:${kind}`);
      return { echoedKind: kind, echoedOpts: opts ?? null, items: [] };
    },
    async getUserStatistic(kind: string, opts?: unknown) {
      statisticCalls.push(`user:${kind}`);
      return { echoedKind: kind, echoedOpts: opts ?? null };
    },
    async getDashboardWidget(kind: string) {
      return { echoedKind: kind, currentStreak: 5 };
    },
    async getBookShelf(_type: string, _opts?: { limit?: number; smartScopeId?: number }) {
      return { books: [sampleBookItem()], total: null };
    },
    async getCollection(id: number) {
      return { id, name: "Favorites", description: "d", icon: "star", bookCount: 4 };
    },
    async searchAuthorMetadata(q: string, opts?: unknown) {
      return {
        echoedQ: q,
        echoedOpts: opts ?? null,
        candidates: [{ name: "J.R.R. Tolkien" }],
      };
    },
    async getBookCover(_bookId: number, size: string) {
      return {
        data: Buffer.from(size === "thumbnail" ? [1, 2] : [1, 2, 3]),
        contentType: "image/jpeg",
      };
    },
    async getAuthorImage(_authorId: number, _size: string) {
      return { data: Buffer.from([4, 5]), contentType: "image/png" };
    },
  } as unknown as BookOrbitClient;
  return client;
}

/** A rich browse-book item (as the /{...}/books endpoints return) with noise fields. */
function sampleBookItem() {
  return {
    id: 245,
    status: "present",
    title: "Black Sun",
    seriesId: 387,
    seriesName: "Between Earth and Sky",
    seriesIndex: "1",
    seriesMemberships: [
      {
        seriesId: 387,
        seriesName: "Between Earth and Sky",
        seriesIndex: "1",
        displayOrder: 0,
      },
    ],
    authors: ["Rebecca Roanhorse"],
    files: [{ id: 135, format: "epub", role: "primary", sizeBytes: 484303 }],
    publishedDate: null,
    publishedYear: 2020,
    language: "English",
    genres: ["Fantasy", "Fiction"],
  };
}

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "bookorbit-tools-"));
  const service = new BookService(stubClient(), new BookCache(dir));
  const { server, call } = fakeServer();
  registerTools(server as never, stubClient(), service);
  return { call };
}

test("search_books flags EPUB availability", async () => {
  const { call } = await setup();
  const { data } = await call("search_books", { query: "absolution" });
  assert.equal(data[0].bookId, 327);
  assert.equal(data[0].hasEpub, true);
});

test("list_chapters returns sizes and no text", async () => {
  const { call } = await setup();
  const { data } = await call("list_chapters", { bookId: 327 });
  assert.ok(data.chapterCount >= 10);
  assert.ok(data.chapters.every((c: Record<string, unknown>) => !("text" in c)));
  assert.ok(data.chapters.every((c: { charCount: number }) => c.charCount >= 0));
});

test("get_chapter paginates a long chapter via nextOffset", async () => {
  const { call } = await setup();
  const { data: toc } = await call("list_chapters", { bookId: 327 });
  // Pick the largest chapter so 500 chars is guaranteed to be a partial page.
  const biggest = toc.chapters.reduce(
    (a: { charCount: number }, b: { charCount: number }) =>
      b.charCount > a.charCount ? b : a,
  );
  const idx = biggest.chapter;
  assert.ok(biggest.charCount > 500, "need a chapter longer than 500 chars");

  const first = await call("get_chapter", { bookId: 327, chapter: idx, maxChars: 500 });
  assert.equal(first.data.returnedChars, 500);
  assert.equal(first.data.hasMore, true);
  assert.equal(first.data.nextOffset, 500);

  const second = await call("get_chapter", {
    bookId: 327,
    chapter: idx,
    offset: first.data.nextOffset,
    maxChars: 500,
  });
  assert.equal(second.data.offset, 500);
  assert.notEqual(first.data.text, second.data.text);
});

test("get_chapter reports an out-of-range chapter as an error", async () => {
  const { call } = await setup();
  const { res } = await call("get_chapter", { bookId: 327, chapter: 9999 });
  assert.equal(res.isError, true);
  assert.match(res.content[0].text, /not found/i);
});

test("search_in_book returns re-fetchable locations", async () => {
  const { call } = await setup();
  const { data } = await call("search_in_book", {
    bookId: 327,
    query: "the",
    maxResults: 3,
  });
  assert.ok(data.hitCount > 0);
  const hit = data.hits[0];
  assert.ok(Number.isInteger(hit.chapter ?? hit.sectionIndex));
  assert.ok(hit.charOffset >= 0);
  assert.match(hit.snippet, /the/i);
});

test("list_annotated_books returns books with counts", async () => {
  const { call } = await setup();
  const { data } = await call("list_annotated_books", {});
  assert.equal(data.bookCount, 2);
  assert.equal(data.books[0].bookId, 327);
  assert.equal(data.books[0].count, 2);
});

test("get_annotations preserves server position order and canonical locators", async () => {
  const { call } = await setup();
  const { data } = await call("get_annotations", { bookId: 327 });
  assert.equal(data.annotationCount, 2);
  // Server position order is retained.
  assert.deepEqual(
    data.annotations.map((a: { chapterIndex: number }) => a.chapterIndex),
    [1, 2],
  );
  const first = data.annotations[0];
  assert.equal(first.text, "first chapter highlight");
  assert.equal(first.note, null);
  // Canonical locators are retained instead of fuzzy chapter matching.
  assert.equal(first.cfi, "epubcfi(/6/4!/4/2)");
  assert.equal(first.jumpFileId, 3);
  assert.equal(first.positionStatus, "exact");
});

test("get_annotations returns an empty list for an un-annotated book", async () => {
  const { call } = await setup();
  const { data } = await call("get_annotations", { bookId: 999 });
  assert.equal(data.annotationCount, 0);
  assert.deepEqual(data.annotations, []);
});

test("list_annotations passes pagination through and forwards bookId", async () => {
  const { call } = await setup();
  const all = await call("list_annotations", { pageSize: 5 });
  assert.equal(all.data.total, 2);
  assert.equal(all.data.pageSize, 5);
  assert.equal(all.data.stats.books, 2);
  assert.ok("bookTitle" in all.data.annotations[0]);

  const filtered = await call("list_annotations", { bookId: 400 });
  assert.equal(filtered.data.total, 1);
  assert.equal(filtered.data.annotations[0].bookId, 400);
});

test("get_related_books trims to bookId and carries series index", async () => {
  const { call } = await setup();
  const { data } = await call("get_related_books", { bookId: 115, kind: "same_series" });
  assert.equal(data.kind, "same_series");
  assert.equal(data.count, 1);
  const b = data.books[0];
  assert.equal(b.bookId, 116);
  assert.equal(b.seriesIndex, "2");
  assert.equal(b.isAudiobook, false);
  assert.ok(!("id" in b));
  assert.ok(!("hasCover" in b));
});

test("list_series passes pagination through and trims items", async () => {
  const { call } = await setup();
  const { data } = await call("list_series", { size: 10 });
  assert.equal(data.total, 34);
  assert.equal(data.size, 10);
  const s = data.series[0];
  assert.equal(s.seriesId, 387);
  assert.equal(s.bookCount, 3);
  assert.ok(!("coverBookIds" in s));
});

test("get_series_books sorts by publishedDate", async () => {
  const { call } = await setup();
  await call("get_series_books", { seriesId: 5, sort: "publishedDate" });
  assert.equal((lastSeriesBooksOpts as { sort?: string }).sort, "publishedDate");
  await assert.rejects(call("get_series_books", { seriesId: 5, sort: "rating" }));
});

test("get_series_books shapes rich items and flags EPUB", async () => {
  const { call } = await setup();
  const { data } = await call("get_series_books", { seriesId: 387 });
  const b = data.books[0];
  assert.equal(b.bookId, 245);
  assert.equal(b.seriesIndex, "1");
  assert.equal(b.hasEpub, true);
  // Noise fields dropped.
  assert.ok(!("status" in b));
  assert.ok(!("files" in b));
  assert.ok(!("seriesMemberships" in b));
  assert.ok(!("language" in b));
});

test("list_authors is lean; get_author returns the bio", async () => {
  const { call } = await setup();
  const list = await call("list_authors", {});
  const a = list.data.authors[0];
  assert.equal(a.authorId, 192);
  assert.ok(!("description" in a));

  const detail = await call("get_author", { authorId: 192 });
  assert.equal(detail.data.authorId, 192);
  assert.equal(detail.data.description, "A biography of the author.");
});

test("get_author_books / get_collection_books / get_smart_scope_books share the item shape", async () => {
  const { call } = await setup();
  for (const [name, args] of [
    ["get_author_books", { authorId: 192 }],
    ["get_collection_books", { collectionId: 7 }],
    ["get_smart_scope_books", { scopeId: 3 }],
  ] as const) {
    const { data } = await call(name, args);
    assert.equal(data.books[0].bookId, 245, name);
    assert.equal(data.books[0].hasEpub, true, name);
    assert.ok(!("files" in data.books[0]), name);
  }
});

test("list_collections and list_smart_scopes pass shelves through with a count", async () => {
  const { call } = await setup();
  const cols = await call("list_collections", {});
  assert.equal(cols.data.count, 1);
  assert.equal(cols.data.collections[0].name, "Favorites");

  const scopes = await call("list_smart_scopes", {});
  assert.equal(scopes.data.count, 1);
  assert.equal(scopes.data.smartScopes[0].id, 3);
});

test("get_reading_progress drops kobo noise and includes audioProgress", async () => {
  const { call } = await setup();
  const { data } = await call("get_reading_progress", { bookId: 115 });
  const p = data.progress[0];
  assert.equal(p.percentage, 0.1);
  assert.equal(p.fileId, 69);
  assert.ok(!("koboLocationSource" in p));
  assert.ok(!("koboLocationType" in p));
  assert.equal(data.audioProgress, null);
});

test("list_currently_reading returns trimmed books with progress", async () => {
  const { call } = await setup();
  const { data } = await call("list_currently_reading", {});
  assert.equal(data.count, 1);
  assert.equal(data.books[0].bookId, 115);
  assert.equal(data.books[0].progress, 0.1);
  assert.ok(!("hasCover" in data.books[0]));
  assert.equal(data.books[0].fileId, 69);
});

test("get_reading_sessions surfaces stats and pagination", async () => {
  const { call } = await setup();
  const { data } = await call("get_reading_sessions", { bookId: 115, pageSize: 5 });
  assert.equal(data.pageSize, 5);
  assert.equal(data.total, 0);
  assert.equal(data.stats.totalSessions, 0);
  assert.deepEqual(data.sessions, []);
});

test("get_library_stats and get_reading_stats pass summaries through", async () => {
  const { call } = await setup();
  const lib = await call("get_library_stats", {});
  assert.deepEqual(lib.data, {
    libraryIds: [1],
    books: 170,
    addedThisYear: 12,
    storageBytes: 297535871,
    authors: 48,
    series: 34,
    publishers: 12,
    medianScore: 81,
    lowScoreCount: 4,
  });

  const reading = await call("get_reading_stats", {});
  assert.equal(reading.data.completedBooks, 1);
  assert.equal(reading.data.meanProgressPercent, 42);
});

test("suggest_metadata forwards kind + q and passes matches through", async () => {
  const { call } = await setup();
  const { data } = await call("suggest_metadata", { kind: "authors", q: "sand" });
  assert.equal(data.kind, "authors");
  assert.equal(data.q, "sand");
  assert.equal(data.matches.echoedKind, "authors");
  assert.equal(data.matches.echoedQ, "sand");
  assert.equal(data.matches.sample[0].name, "Author Name");
});

test("get_library_stats returns the overview and forwards libraryIds", async () => {
  const { call } = await setup();
  statisticCalls.length = 0;
  const { data } = await call("get_library_stats", { libraryIds: [3] });
  assert.deepEqual(data.libraryIds, [3]);
  assert.equal(data.books, 170);
  assert.deepEqual(statisticCalls, ["overview:[3]"]);
});

test("get_library_statistic fetches a v3.13 card", async () => {
  const { call } = await setup();
  const { data } = await call("get_library_statistic", {
    kind: "library-authors",
    libraryIds: [1, 2],
  });
  assert.equal(data.kind, "library-authors");
  assert.equal(data.data.echoedKind, "library-authors");
  assert.deepEqual(data.data.echoedOpts, { libraryIds: [1, 2] });
});

test("get_library_statistic rejects removed kinds without sending", async () => {
  const { call } = await setup();
  statisticCalls.length = 0;
  for (const kind of ["top-authors", "books-added-over-time", "format-distribution"]) {
    await assert.rejects(
      call("get_library_statistic", { kind }),
      /Invalid (enum value|option)/,
    );
  }
  assert.deepEqual(statisticCalls, []);
});

test("library statistics never send granularity or range", async () => {
  const { call } = await setup();
  const { data } = await call("get_library_statistic", {
    kind: "genre-distribution",
    granularity: "yearly",
    range: "all-time",
  });
  // Unknown keys are stripped by the schema; only libraryIds (absent here) is forwarded.
  assert.deepEqual(data.data.echoedOpts, {});
});

test("libraryIds must be positive", async () => {
  const { call } = await setup();
  statisticCalls.length = 0;
  for (const libraryIds of [[0], [-1], [1.5]]) {
    await assert.rejects(
      call("get_library_statistic", { kind: "library-read", libraryIds }),
    );
    await assert.rejects(call("get_library_stats", { libraryIds }));
  }
  assert.deepEqual(statisticCalls, []);
});

test("statistics tool descriptions don't claim parameters are ignored", async () => {
  const descriptions = await toolDescriptions();
  for (const name of ["get_library_statistic", "get_reading_statistic"]) {
    const d = descriptions.get(name);
    assert.ok(d, `${name} registered`);
    assert.doesNotMatch(d, /ignor/i, `${name} description`);
  }
});

/** The 17 library kinds and the summary BookOrbit v3.13.0 removed. */
const REMOVED_LIBRARY_KINDS = [
  "books-added-over-time",
  "format-distribution",
  "format-share-over-time",
  "genre-cooccurrence",
  "language-distribution",
  "largest-books",
  "page-count-distribution",
  "publication-decade",
  "publication-year-timeline",
  "storage-by-format",
  "top-authors",
  "top-series",
  "acquisition-lag-scatter",
  "library-integrity-gauge",
  "library-metadata-completeness",
  "metadata-completeness",
  "metadata-freshness-gauge",
  "statistics/summary",
];

async function toolDescriptions(): Promise<Map<string, string>> {
  const descriptions = new Map<string, string>();
  const server = {
    registerTool(name: string, cfg: { description?: string }) {
      descriptions.set(name, cfg.description ?? "");
    },
  };
  const dir = await mkdtemp(join(tmpdir(), "bookorbit-tools-"));
  registerTools(
    server as never,
    stubClient(),
    new BookService(stubClient(), new BookCache(dir)),
  );
  return descriptions;
}

test("library statistics descriptions name no removed kinds or params", async () => {
  const descriptions = await toolDescriptions();
  for (const name of ["get_library_stats", "get_library_statistic"]) {
    const d = descriptions.get(name)!;
    for (const removed of [...REMOVED_LIBRARY_KINDS, "granularity", "range"]) {
      assert.ok(!d.includes(removed), `${name} mentions ${removed}`);
    }
  }
});

/** The 15 reading kinds BookOrbit v3.13.0 removed. */
const REMOVED_READING_KINDS = [
  "daily-reading",
  "reading-heatmap",
  "reading-pace",
  "peak-hours",
  "favorite-days",
  "session-archetypes",
  "completion-timeline",
  "completion-latency",
  "completion-race",
  "progress-funnel",
  "reading-survival",
  "goal-trajectory",
  "genre-reading-time",
  "author-genre-chord",
  "reading-source-distribution",
];

test("reading statistics descriptions name no removed kinds or params", async () => {
  const descriptions = await toolDescriptions();
  const d = descriptions.get("get_reading_statistic")!;
  for (const removed of [
    ...REMOVED_READING_KINDS,
    "'days'",
    "comparePrevious",
    "goalBooks",
    "activity-",
  ]) {
    assert.ok(!d.includes(removed), `get_reading_statistic mentions ${removed}`);
  }
});

test("get_reading_statistic rejects removed kinds without sending", async () => {
  const { call } = await setup();
  statisticCalls.length = 0;
  for (const kind of [...REMOVED_READING_KINDS, "activity-overview"]) {
    await assert.rejects(call("get_reading_statistic", { kind }), /Invalid/);
  }
  // Retired parameters are stripped by the schema, never forwarded.
  const { data } = await call("get_reading_statistic", {
    kind: "reading-calendar",
    days: 30,
    comparePrevious: true,
    goalBooks: 12,
  });
  assert.deepEqual(data.data.echoedOpts, {});
  assert.deepEqual(statisticCalls, ["user:reading-calendar"]);
});

test("get_reading_statistic forwards per-kind extras", async () => {
  const { call } = await setup();
  const { data } = await call("get_reading_statistic", {
    kind: "where-you-stop-books",
    period: "last-12-months",
    stage: "after-75",
    medium: "reading",
    libraryIds: [2],
  });
  assert.equal(data.kind, "where-you-stop-books");
  assert.deepEqual(data.data.echoedOpts, {
    libraryIds: [2],
    period: "last-12-months",
    stage: "after-75",
    medium: "reading",
  });

  const day = await call("get_reading_statistic", {
    kind: "reading-day",
    day: "2026-12-01",
  });
  assert.deepEqual(day.data.data.echoedOpts, { day: "2026-12-01" });
});

test("get_reading_statistic sends year/week for session-timeline", async () => {
  const { call } = await setup();
  const { data } = await call("get_reading_statistic", {
    kind: "session-timeline",
    year: 2026,
    week: 10,
  });
  assert.equal(data.data.echoedOpts.year, 2026);
  assert.equal(data.data.echoedOpts.week, 10);
});

test("get_reading_statistic refuses parameters the kind's DTO rejects", async () => {
  const { call } = await setup();
  statisticCalls.length = 0;

  const period = await call("get_reading_statistic", {
    kind: "session-timeline",
    period: "2026",
  });
  assert.equal(period.res.isError, true);
  const periodText = period.res.content[0]!.text!;
  assert.match(periodText, /'period' applies to every kind except session-timeline/);
  assert.match(periodText, /not session-timeline/);
  assert.match(periodText, /No request was sent/);

  const stage = await call("get_reading_statistic", {
    kind: "reading-year",
    stage: "after-75",
  });
  assert.equal(stage.res.isError, true);
  assert.match(
    stage.res.content[0]!.text!,
    /'stage' applies only to where-you-stop-books, not reading-year/,
  );

  const year = await call("get_reading_statistic", { kind: "nightstand", year: 2026 });
  assert.equal(year.res.isError, true);
  assert.match(year.res.content[0]!.text!, /'year' applies only to session-timeline/);

  const day = await call("get_reading_statistic", {
    kind: "reading-calendar",
    day: "2026-12-01",
  });
  assert.equal(day.res.isError, true);
  assert.match(day.res.content[0]!.text!, /'day' applies only to reading-day/);

  assert.deepEqual(statisticCalls, []);
});

test("get_reading_statistic refuses missing required parameters", async () => {
  const { call } = await setup();
  statisticCalls.length = 0;

  const stage = await call("get_reading_statistic", { kind: "where-you-stop-books" });
  assert.equal(stage.res.isError, true);
  assert.match(
    stage.res.content[0]!.text!,
    /'stage' is required for where-you-stop-books/,
  );
  assert.match(stage.res.content[0]!.text!, /No request was sent/);

  const day = await call("get_reading_statistic", { kind: "reading-day" });
  assert.equal(day.res.isError, true);
  assert.match(day.res.content[0]!.text!, /'day' is required for reading-day/);

  assert.deepEqual(statisticCalls, []);
});

test("get_reading_statistic rejects invalid period and day values", async () => {
  const { call } = await setup();
  statisticCalls.length = 0;
  await assert.rejects(
    call("get_reading_statistic", { kind: "reading-year", period: "2026-01" }),
    /four-digit year or last-12-months/,
  );
  await assert.rejects(
    call("get_reading_statistic", { kind: "reading-day", day: "2026-02-30" }),
    /real YYYY-MM-DD date/,
  );
  await assert.rejects(
    call("get_reading_statistic", { kind: "where-you-stop-books", stage: "half" }),
  );
  assert.deepEqual(statisticCalls, []);
});

test("get_dashboard_widget forwards kind and wraps the passthrough", async () => {
  const { call } = await setup();
  const { data } = await call("get_dashboard_widget", { kind: "reading-streak" });
  assert.equal(data.kind, "reading-streak");
  assert.equal(data.data.echoedKind, "reading-streak");
  assert.equal(data.data.currentStreak, 5);
});

test("get_book_shelf shapes items and guards smart-scope without an id", async () => {
  const { call } = await setup();
  const { data } = await call("get_book_shelf", { type: "recently-added" });
  assert.equal(data.type, "recently-added");
  assert.equal(data.count, 1);
  assert.equal(data.books[0].bookId, 245);
  assert.equal(data.books[0].hasEpub, true);
  assert.ok(!("files" in data.books[0]));

  const bad = await call("get_book_shelf", { type: "smart-scope" });
  assert.equal(bad.res.isError, true);
  assert.match(bad.res.content[0].text, /smartScopeId/);
});

test("get_collection passes the collection through", async () => {
  const { call } = await setup();
  const { data } = await call("get_collection", { collectionId: 7 });
  assert.equal(data.id, 7);
  assert.equal(data.name, "Favorites");
});

test("search_author_metadata forwards q and passes candidates through", async () => {
  const { call } = await setup();
  const { data } = await call("search_author_metadata", { q: "tolkien", limit: 5 });
  assert.equal(data.q, "tolkien");
  assert.equal(data.candidates.echoedQ, "tolkien");
  assert.equal(data.candidates.echoedOpts.limit, 5);
  assert.equal(data.candidates.candidates[0].name, "J.R.R. Tolkien");
});

test("get_book_cover returns an image content block", async () => {
  const { call } = await setup();
  const { res, data } = await call("get_book_cover", { bookId: 327, size: "thumbnail" });
  assert.equal(data, null); // not text
  assert.equal(res.isError, undefined);
  const block = res.content[0];
  assert.equal(block.type, "image");
  assert.equal(block.mimeType, "image/jpeg");
  // base64 of [1,2] bytes.
  assert.equal(block.data, Buffer.from([1, 2]).toString("base64"));
});

test("get_author_image returns an image content block", async () => {
  const { call } = await setup();
  const { res } = await call("get_author_image", { authorId: 192 });
  const block = res.content[0];
  assert.equal(block.type, "image");
  assert.equal(block.mimeType, "image/png");
  assert.equal(block.data, Buffer.from([4, 5]).toString("base64"));
});

test("list_libraries trims config and attaches per-library stats", async () => {
  const { call } = await setup();
  const { data } = await call("list_libraries", {});
  assert.equal(data.count, 1);
  const lib = data.libraries[0];
  assert.equal(lib.libraryId, 1);
  assert.equal(lib.name, "eBooks");
  assert.ok(!("watch" in lib));
  assert.ok(!("organizationMode" in lib));
  assert.equal(lib.stats.totalBooks, 170);
  assert.equal(lib.stats.formatCounts.epub, 168);
});
