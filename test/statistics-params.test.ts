import { test } from "node:test";
import assert from "node:assert/strict";
import { LIBRARY_STAT_KINDS, USER_STAT_KINDS } from "../src/types.js";
import {
  READING_STATS_PERIOD_PATTERN,
  USER_STAT_PARAM_KINDS,
  USER_STAT_REQUIRED_PARAMS,
  isReadingDayKey,
  missingUserStatParam,
  unsupportedUserStatParam,
  userStatRefusal,
  userStatisticPath,
} from "../src/statistics-params.js";
import { ROUTE_CATALOG } from "../src/admin-routes.js";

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

test("reading kinds are exactly the v3.13.0 cards and none is activity-*", () => {
  assert.deepEqual(
    [...USER_STAT_KINDS],
    [
      "session-timeline",
      "reading-year",
      "reading-calendar",
      "reading-day",
      "reading-rhythm",
      "nightstand",
      "finished-books",
      "genre-hours",
      "where-you-stop",
      "where-you-stop-books",
      "session-length",
    ],
  );
  for (const kind of USER_STAT_KINDS) {
    const path = userStatisticPath(kind, "2026-12-01");
    assert.doesNotMatch(path, /activity-/);
    // Every kind maps to a GET route in the v3.13.0 catalog that API keys may call.
    const catalogPath = path.replace(/\/2026-12-01$/, "/:day");
    const route = ROUTE_CATALOG.find(
      (entry) => entry.method === "GET" && entry.path === catalogPath,
    );
    assert.ok(route, `${catalogPath} in the catalog`);
    assert.equal(
      route.apiKeyForbidden,
      false,
      `${catalogPath} is not App-Attest-guarded`,
    );
  }
});

test("library kinds all exist in the v3.13.0 catalog", () => {
  for (const kind of LIBRARY_STAT_KINDS) {
    const route = ROUTE_CATALOG.find(
      (entry) => entry.method === "GET" && entry.path === `/statistics/${kind}`,
    );
    assert.ok(route, kind);
    assert.equal(route.apiKeyForbidden, false, kind);
  }
});

test("per-kind parameter table", () => {
  assert.deepEqual(USER_STAT_PARAM_KINDS, {
    period: [
      "reading-year",
      "reading-calendar",
      "reading-rhythm",
      "nightstand",
      "finished-books",
      "genre-hours",
      "where-you-stop",
      "session-length",
      "where-you-stop-books",
    ],
    day: ["reading-day"],
    stage: ["where-you-stop-books"],
    medium: ["where-you-stop-books"],
    year: ["session-timeline"],
    week: ["session-timeline"],
  });
  assert.equal(unsupportedUserStatParam("reading-year", { period: "2026" }), null);
  assert.match(
    unsupportedUserStatParam("session-timeline", { period: "2026" }) ?? "",
    /'period' applies to every kind except session-timeline, reading-day, not session-timeline/,
  );
  assert.match(
    unsupportedUserStatParam("where-you-stop", { medium: "all" }) ?? "",
    /'medium' applies only to where-you-stop-books, not where-you-stop/,
  );
});

test("required parameters", () => {
  assert.deepEqual(USER_STAT_REQUIRED_PARAMS, {
    "reading-day": ["day"],
    "where-you-stop-books": ["stage"],
  });
  assert.match(missingUserStatParam("reading-day", {}) ?? "", /'day' is required/);
  assert.match(
    missingUserStatParam("where-you-stop-books", { medium: "all" }) ?? "",
    /'stage' is required/,
  );
  assert.equal(missingUserStatParam("where-you-stop-books", { stage: "after-75" }), null);
  assert.equal(missingUserStatParam("nightstand", {}), null);
});

test("period and day validation", () => {
  for (const ok of ["2026", "1999", "last-12-months"]) {
    assert.ok(READING_STATS_PERIOD_PATTERN.test(ok), ok);
  }
  for (const bad of ["2026-01", "26", "last-6-months", "", "2026 "]) {
    assert.ok(!READING_STATS_PERIOD_PATTERN.test(bad), bad);
  }
  for (const ok of ["2026-12-01", "2024-02-29", "0001-01-01"]) {
    assert.ok(isReadingDayKey(ok), ok);
  }
  for (const bad of [
    "2026-02-30",
    "2025-02-29",
    "0000-01-01",
    "2026-13-01",
    "2026-1-01",
  ]) {
    assert.ok(!isReadingDayKey(bad), bad);
  }
  assert.match(
    userStatRefusal("reading-year", { period: "2026-01" }) ?? "",
    /four-digit year/,
  );
  assert.match(userStatRefusal("reading-day", { day: "2026-02-30" }) ?? "", /real YYYY/);
  assert.equal(userStatRefusal("reading-day", { day: "2026-12-01" }), null);
  assert.throws(() => userStatisticPath("reading-day", "../summary"), /real YYYY-MM-DD/);
});
