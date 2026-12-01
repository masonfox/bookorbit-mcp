import { test } from "node:test";
import assert from "node:assert/strict";
import { exactRating } from "../src/tool-utils.js";
import { json, recordingClient, tools } from "./helpers.js";

// BookOrbit v3.11 half-star ratings: `rating` stays whole stars, `ratingExact`
// is the half-star value or null for a whole star (absent before v3.11).

const detail = {
  id: 3,
  title: "Synthetic Title",
  authors: [],
  files: [],
  libraryId: 1,
  updatedAt: null,
  publishedYear: null,
  language: null,
  seriesName: null,
  seriesIndex: null,
  subtitle: null,
  publisher: null,
  description: null,
  genres: [],
  tags: [],
};
const card = {
  id: 7,
  title: "Synthetic Card",
  authors: ["Synthetic Author"],
  files: [{ id: 70, format: "epub", role: "primary", sizeBytes: 1 }],
};
const read = {
  id: 9001,
  bookId: null,
  title: "Synthetic Title",
  authors: ["Synthetic Author"],
  startedOn: "2026-03-01",
  endedOn: "2026-03-20",
  outcome: "completed",
  sessions: 1,
  seconds: 60,
};
const attempt = {
  id: 41,
  bookId: 3,
  startedOn: "2026-01-01",
  endedOn: "2026-01-10",
  outcome: "completed",
  origin: "manual",
  externalProvider: null,
  externalId: null,
  totalSessions: 1,
  totalSeconds: 60,
  createdAt: "2026-01-10T00:00:00Z",
  updatedAt: "2026-01-10T00:00:00Z",
};

test("exactRating prefers ratingExact, then rating, then null", () => {
  assert.equal(exactRating({ rating: 5, ratingExact: 4.5 }), 4.5);
  assert.equal(exactRating({ rating: 4, ratingExact: null }), 4);
  assert.equal(exactRating({ rating: 3 }), 3);
  assert.equal(exactRating({ rating: null }), null);
  assert.equal(exactRating({}), null);
});

test("the client keeps ratingExact from book detail, attempts and history", async () => {
  const { client } = recordingClient((path) => {
    if (path.startsWith("/books/3/reading-attempts"))
      return json({
        items: [{ ...attempt, rating: 5, ratingExact: 4.5 }],
        total: 1,
        page: 1,
        pageSize: 25,
      });
    if (path.startsWith("/reading-history"))
      return json({
        items: [{ ...read, rating: 5, ratingExact: 4.5 }],
        total: 1,
        offset: 0,
        limit: 25,
      });
    return json({ ...detail, rating: 5, ratingExact: 4.5 });
  });
  assert.equal((await client.getBook(3)).ratingExact, 4.5);
  assert.equal((await client.getReadingAttempts(3, {})).items[0].ratingExact, 4.5);
  assert.equal((await client.getReadingHistory({})).items[0].ratingExact, 4.5);
});

test("get_book reports a half-star rating exactly and keeps the whole-star rating", async () => {
  const half = recordingClient(() => json({ ...detail, rating: 5, ratingExact: 4.5 }));
  const { data } = await tools(half.client).call("get_book", { bookId: 3 });
  assert.equal(data.rating, 5);
  assert.equal(data.ratingExact, 4.5);

  const unrated = recordingClient(() => json({ ...detail, rating: null }));
  const none = await tools(unrated.client).call("get_book", { bookId: 3 });
  assert.equal(none.data.rating, null);
  assert.equal(none.data.ratingExact, null);
});

test("get_reading_history falls back to rating for a whole-star read", async () => {
  const { client } = recordingClient(() =>
    json({
      items: [
        { ...read, rating: 4, ratingExact: null },
        { ...read, id: 9002, rating: 5, ratingExact: 4.5 },
      ],
      total: 2,
      offset: 0,
      limit: 25,
    }),
  );
  const { data } = await tools(client).call("get_reading_history", {});
  assert.deepEqual(
    data.reads.map((r: { rating: number; ratingExact: number }) => [
      r.rating,
      r.ratingExact,
    ]),
    [
      [4, 4],
      [5, 4.5],
    ],
  );
});

test("get_reading_attempts resolves ratingExact per attempt, even from an older server", async () => {
  const { client } = recordingClient(() =>
    json({
      items: [
        { ...attempt, rating: 3 },
        { ...attempt, id: 42, rating: null },
        { ...attempt, id: 43, rating: 4, ratingExact: 3.5 },
      ],
      total: 3,
      page: 1,
      pageSize: 25,
    }),
  );
  const { data } = await tools(client).call("get_reading_attempts", { bookId: 3 });
  assert.deepEqual(
    data.attempts.map((a: { id: number; rating: number | null; ratingExact: number }) => [
      a.id,
      a.rating,
      a.ratingExact,
    ]),
    [
      [41, 3, 3],
      [42, null, null],
      [43, 4, 3.5],
    ],
  );
  // The passthrough keeps the other attempt fields.
  assert.equal(data.attempts[0].origin, "manual");
});

test("book-list items carry rating and ratingExact only when BookOrbit sends a rating", async () => {
  const query = recordingClient(() =>
    json({
      items: [
        { ...card, rating: 4, ratingExact: 3.5 },
        { ...card, id: 8 },
      ],
      total: 2,
      page: 0,
      size: 25,
    }),
  );
  const { data } = await tools(query.client).call("query_books", {});
  assert.equal(data.books[0].rating, 4);
  assert.equal(data.books[0].ratingExact, 3.5);
  assert.equal(Object.hasOwn(data.books[1], "rating"), false);
  assert.equal(Object.hasOwn(data.books[1], "ratingExact"), false);

  const search = recordingClient(() =>
    json({
      query: "syn",
      books: {
        items: [
          { item: card, matchedField: "title", matchedText: "Syn" },
          {
            item: { ...card, id: 8, rating: 4, ratingExact: 3.5 },
            matchedField: "title",
            matchedText: "Syn",
          },
        ],
        total: 2,
      },
      authors: { items: [], total: 0 },
      series: { items: [], total: 0 },
    }),
  );
  const hits = (await tools(search.client).call("search_library", { query: "syn" })).data
    .books.items;
  const hit = hits[0].item;
  assert.equal(hit.bookId, 7);
  assert.equal(Object.hasOwn(hit, "rating"), false);
  assert.equal(Object.hasOwn(hit, "ratingExact"), false);
  const rated = hits[1].item;
  assert.equal(rated.bookId, 8);
  assert.equal(rated.rating, 4);
  assert.equal(rated.ratingExact, 3.5);
});
