import { test } from "node:test";
import assert from "node:assert/strict";
import { json, recordingClient, tools } from "./helpers.js";

// BookOrbit v3.13.0 CAWPILE ratings: `cawpile` is `{ variant, scores, score }` or null on book
// detail, reading attempts and reading-history items. The MCP keeps it unchanged, keeps null as
// "none", and leaves it out when an older payload has no such key.

const cawpile = {
  variant: "fiction",
  scores: { c: 8, a: 7, w: 9, p: 6, i: 8, l: 7, e: 9 },
  score: 7.7,
};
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
const read = {
  id: 9001,
  bookId: 3,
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

test("get_book keeps cawpile", async () => {
  const rated = recordingClient(() => json({ ...detail, cawpile }));
  const { data } = await tools(rated.client).call("get_book", { bookId: 3 });
  assert.deepEqual(data.cawpile, cawpile);

  const unrated = recordingClient(() => json({ ...detail, cawpile: null }));
  const none = await tools(unrated.client).call("get_book", { bookId: 3 });
  assert.ok("cawpile" in none.data);
  assert.equal(none.data.cawpile, null);
});

test("get_reading_history keeps cawpile per item", async () => {
  const { client } = recordingClient(() =>
    json({
      items: [
        { ...read, cawpile },
        { ...read, id: 9002, cawpile: null },
      ],
      total: 2,
      offset: 0,
      limit: 25,
    }),
  );
  const { data } = await tools(client).call("get_reading_history", {});
  assert.deepEqual(data.reads[0].cawpile, cawpile);
  assert.ok("cawpile" in data.reads[1]);
  assert.equal(data.reads[1].cawpile, null);
});

test("absent cawpile stays absent", async () => {
  const book = recordingClient(() => json(detail));
  const { data } = await tools(book.client).call("get_book", { bookId: 3 });
  assert.ok(!("cawpile" in data));

  const history = recordingClient(() =>
    json({ items: [read], total: 1, offset: 0, limit: 25 }),
  );
  const reads = await tools(history.client).call("get_reading_history", {});
  assert.ok(!("cawpile" in reads.data.reads[0]));
});

test("get_reading_attempts passes cawpile through", async () => {
  const { client } = recordingClient(() =>
    json({
      items: [
        { ...attempt, cawpile },
        { ...attempt, id: 42, cawpile: null },
      ],
      total: 2,
      page: 1,
      pageSize: 25,
    }),
  );
  const { data } = await tools(client).call("get_reading_attempts", { bookId: 3 });
  assert.deepEqual(data.attempts[0].cawpile, cawpile);
  assert.equal(data.attempts[1].cawpile, null);
});
