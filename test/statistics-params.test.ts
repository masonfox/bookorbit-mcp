import { test } from "node:test";
import assert from "node:assert/strict";
import { LIBRARY_STAT_KINDS } from "../src/types.js";

test("library kinds are exactly the v3.13.0 cards", () => {
  assert.deepEqual(
    [...LIBRARY_STAT_KINDS],
    [
      "library-overview",
      "library-health",
      "library-formats",
      "library-storage",
      "library-genres",
      "library-series",
      "library-published",
      "library-length",
      "library-languages",
      "library-narrators",
      "library-read",
      "library-authors",
      "library-publishers",
      "library-growth",
      "genre-distribution",
      "metadata-score-distribution",
    ],
  );
});
