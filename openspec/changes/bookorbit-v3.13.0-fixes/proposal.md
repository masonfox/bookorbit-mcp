# Proposal

## Why

BookOrbit v3.13.0 (tag `v3.13.0`, `c79c0a58346e229905ce894886e9cfe1333302fc`) replaced its statistics pages. The live server already runs it, and three MCP tools now fail: `get_library_stats` (`GET /statistics/summary` → 404), and most kinds of `get_library_statistic` (for example `top-authors` → 404) and `get_reading_statistic` (for example `daily-reading` → 404). The old `/statistics/*` charts became 14 `library-*` cards, and the old `/user-statistics/*` charts became the new "My Reading" cards. v3.13.0 also added CAWPILE ratings. `query_books` rejects the new `cawpile*` filter and sort fields because `src/query-schema.ts` lists fields explicitly, and `get_book`/`get_reading_history` drop the new `cawpile` payload object. Finally, `scripts/generate-route-catalog.mts` crashes on the v3.13.0 tree, so the admin route catalog cannot be regenerated, and the version watch still tracks v3.12.0.

## What Changes

- **B1, `get_library_statistic` kinds remapped.** `LIBRARY_STAT_KINDS` becomes the 14 v3.13.0 cards (`library-overview`, `library-health`, `library-formats`, `library-storage`, `library-genres`, `library-series`, `library-published`, `library-length`, `library-languages`, `library-narrators`, `library-read`, `library-authors`, `library-publishers`, `library-growth`) plus the two surviving charts (`genre-distribution`, `metadata-score-distribution`). The 17 removed kinds are dropped. Every kind takes only `libraryIds` (`StatisticsFilterQueryDto`), so `granularity` and `range` are removed from the schema, the client and `statistics-params.ts`. The `libraryIds` description now says what BookOrbit does with an omitted filter: all visible libraries except those the reader hides from Statistics, while an explicit id still counts a hidden library.
- **B2, `get_library_stats` uses `GET /statistics/library-overview`.** It gains an optional `libraryIds` argument and returns the overview card as BookOrbit sends it: `books`, `addedThisYear`, `storageBytes`, `authors`, `series`, `publishers`, `medianScore`, `lowScoreCount`, `libraryIds`. The old summary's `totalGenres`, `totalLanguages` and publication-year range no longer exist upstream; the description points to the `library-genres`, `library-languages` and `library-published` cards for them. `get_library`'s per-library `GET /libraries/:id/stats` is unchanged and still exists in v3.13.0.
- **B3, `get_reading_statistic` kinds remapped.** `USER_STAT_KINDS` becomes `session-timeline` plus the unguarded My Reading cards: `reading-year`, `reading-calendar`, `reading-day`, `reading-rhythm`, `nightstand`, `finished-books`, `genre-hours`, `where-you-stop`, `where-you-stop-books` and `session-length`. The `activity-*` routes are not offered: they carry `@RequireAppAttest`, so the generator marks them `apiKeyForbidden` and CLAUDE.md forbids calling them. The per-kind parameter table is rebuilt from the v3.13.0 DTOs: `period` (`YYYY` or `last-12-months`), `day` (required path date for `reading-day`), `stage` (required) and `medium` (for `where-you-stop-books`), and `year`/`week` (`session-timeline` only). `days`, `comparePrevious` and `goalBooks` are removed. A parameter the kind's DTO rejects is refused before sending, as today. `get_reading_stats` (`/user-statistics/summary`) still works and is unchanged.
- **G1, CAWPILE reads.** `query_books` accepts the rule fields `cawpileScore`, `cawpileKind` and `cawpileC`…`cawpileE`, with BookOrbit's operator table and value checks, and the sort fields `cawpileScore` and `cawpileC`…`cawpileE`. `get_book` and `get_reading_history` keep the `cawpile` object (`{ variant, scores, score }` or `null`) when BookOrbit sends it. `get_reading_attempts` already passes it through, and a test pins that. CAWPILE writes (`PUT/DELETE /books/:id/cawpile`, `/reading-history/:attemptId/cawpile`) stay out of scope; admins can reach them through `api_write`.
- **Series sort.** `get_series_books` accepts `sort: "publishedDate"`, which v3.13.0's `SERIES_BOOK_SORTS` adds. This is a one-line enum change plus the client type.
- **D1, route-catalog generator.** The generator resolves property-access path arguments (`LIBRARY_STATS_ROUTES.overview`) and constants imported from the `@bookorbit/types` workspace package, following `export * from` re-exports. It gains a synthetic-fixture test. `src/admin-routes.json` is regenerated from v3.13.0 (1021 routes, 126 `apiKeyForbidden`, 25 `readKeySafe`), and `ROUTE_CATALOG_VERSION` becomes `v3.13.0`.
- **D2, coverage review and version watch.** A new `docs/coverage-review-2026-12-v3.13.md` (same format as the v3.12 review) holds the full gap table and the two audit corrections. `.bookorbit-version-watch.json` `trackedVersion` then advances to `v3.13.0` in the same PR.
- **Version 0.4.0-fox.4.** `package.json`, `package-lock.json`, `src/version.ts`, the README, `test/server-info.test.ts` and the runbook move from `0.4.0-fox.2` to `0.4.0-fox.4`, skipping `fox.3`. The `v0.4.0-fox.3` tag already exists (see decision.md).

**BREAKING (schema):** the removed `get_library_statistic`/`get_reading_statistic` kinds and parameters are no longer accepted, and `get_library_stats` returns different field names. These kinds and the summary already 404 against v3.13.0, so no working call breaks. Tool count is unchanged: 92 by default, 121 with admin tools.

## Capabilities

### New Capabilities

- `library-statistics`: the library-wide statistics tools (`get_library_stats`, `get_library_statistic`) and which BookOrbit cards, routes and parameters they use.
- `reading-statistics`: the personal reading-statistics chart tool (`get_reading_statistic`), its kinds, the per-kind parameter table and pre-send refusals.
- `cawpile-reads`: CAWPILE filter and sort fields in `query_books`, and how the `cawpile` payload object is kept on read tools.
- `route-catalog-generator`: how the generator resolves route paths from a BookOrbit checkout and the catalog it produces.

### Modified Capabilities

None. The existing specs (`admin-tool-gating`, `api-escape-hatch`, …) keep their requirements. The catalog version they mention is data, not a requirement.

## Impact

- Code (implementation stage): `src/types.ts`, `src/statistics-params.ts`, `src/tools.ts`, `src/bookorbit-client.ts`, `src/query-schema.ts`, `src/tool-inputs.ts`, `src/reading-state-tools.ts`, `src/admin-routes.{ts,json}`, `src/version.ts`, `scripts/generate-route-catalog.mts`.
- Tests: `test/statistics-params.test.ts` (new), `test/cawpile-reads.test.ts` (new), `test/generate-route-catalog.test.ts` (new, with `test/fixtures/route-catalog/`), plus updates to `test/tools.test.ts`, `test/bookorbit-client.test.ts`, `test/query-schema.test.ts`, `test/admin-routes.test.ts`, `test/server-info.test.ts` and `test/version-watch.test.ts`.
- Docs: `docs/api/statistics.md`, `docs/api/user-statistics.md`, `docs/api/README.md` (audit note), README, CLAUDE.md (catalog version line), `docs/bookorbit-version-watch-runbook.md`, new `docs/coverage-review-2026-12-v3.13.md`.
- No new tools, env vars, HTTP routes or write behaviour. The MCP gateway contract (port, `/mcp`, `/health`, image name) is untouched.
