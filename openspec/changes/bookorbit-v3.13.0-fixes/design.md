# Design

## Context

See proposal.md for the motivation. All facts below were read from a fresh clone of the BookOrbit `v3.13.0` tag (`c79c0a58346e229905ce894886e9cfe1333302fc`). The v3.12.0 comparisons used a clone of `v3.12.0`.

**Library statistics** (`server/src/modules/statistics/statistics.controller.ts`, `packages/types/src/library-statistics.ts`):

- The `GET` routes are `metadata-score-distribution`, `genre-distribution` and the 14 `LIBRARY_STATS_ROUTES` values (`library-overview`, `library-health`, `library-formats`, `library-storage`, `library-genres`, `library-series`, `library-published`, `library-length`, `library-languages`, `library-narrators`, `library-read`, `library-authors`, `library-publishers`, `library-growth`). Every one takes `@Query() StatisticsFilterQueryDto`, whose only field is `libraryIds?: number[]` (repeated key, `@IsInt({ each: true })`). Because of the global `forbidNonWhitelisted: true` (`server/src/main.ts:81`), any other query key is a 400.
- `POST /statistics/books/query` and `/books/jump-buckets` (`@KeyReadSafe`) list the books behind a clicked number. They take a `lens` string plus `libraryIds` in the query string and a `BookQuery` body. They are not offered as tools (see Non-Goals).
- The type header says: no `libraryIds` means all libraries except those the reader hides from Statistics, and an explicit id still counts a hidden library. Every card answer echoes the libraries it covered in `libraryIds`.
- `LibraryStatsOverviewResponse` = `{ libraryIds, books, addedThisYear, storageBytes, authors, series, publishers, medianScore: number | null, lowScoreCount }`.
- `GET /statistics/summary` and the other 17 chart routes are gone. `GET /libraries/:id/stats` still exists.

**User statistics** (`server/src/modules/user-statistics/user-statistics.controller.ts` and `dto/`):

| Route (`/user-statistics/…`)                                                                                                            | DTO                                                     | Accepted query/path params                                                                                                                                  | Guard                 |
| --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| `summary`                                                                                                                               | `UserStatisticsFilterQueryDto`                          | `libraryIds`                                                                                                                                                | none                  |
| `session-timeline`                                                                                                                      | `UserSessionTimelineQueryDto`                           | `libraryIds`, `year` (int 1970-2100), `week` (int 1-53)                                                                                                     | none                  |
| `reading-year`, `reading-calendar`, `reading-rhythm`, `nightstand`, `finished-books`, `genre-hours`, `where-you-stop`, `session-length` | `ReadingStatsQueryDto`                                  | `libraryIds`, `period` (`/^(\d{4}\|last-12-months)$/`; default: the current year in the reader's zone)                                                      | none                  |
| `reading-day/:day`                                                                                                                      | `UserStatisticsFilterQueryDto` + path `day`             | `libraryIds`; `day` must pass `isDateKey` (a real `YYYY-MM-DD` date), otherwise 400 `Invalid reading day`                                                   | none                  |
| `where-you-stop/books`                                                                                                                  | `StoppedBooksQueryDto` (extends `ReadingStatsQueryDto`) | `libraryIds`, `period`, `stage` (**required**: `before-25`, `25-to-50`, `50-to-75`, `after-75`), `medium` (`all`, `reading`, `listening`); at most 50 books | none                  |
| `activity-overview`, `activity-calendar/:year`, `activity-days/:day`, `activity-details/*` (4)                                          | various                                                 | n/a                                                                                                                                                         | `@RequireAppAttest()` |
| `PATCH session-timeline/:sessionId`                                                                                                     | write                                                   | n/a                                                                                                                                                         | none (write, out)     |

The 15 removed charts (`daily-reading`, `reading-heatmap`, `reading-pace`, `peak-hours`, `favorite-days`, `session-archetypes`, `completion-timeline`, `completion-latency`, `completion-race`, `progress-funnel`, `reading-survival`, `goal-trajectory`, `genre-reading-time`, `author-genre-chord`, `reading-source-distribution`) and their `days`/`comparePrevious`/`goalBooks` DTOs are gone.

**CAWPILE** (`packages/types/src/cawpile.ts`, `query.ts`; `server/src/modules/book/utils/group-rule.validator.ts`):

- `CAWPILE_RULE_FIELDS = ["cawpileScore", "cawpileKind", "cawpileC", "cawpileA", "cawpileW", "cawpileP", "cawpileI", "cawpileL", "cawpileE"]`.
- `CAWPILE_SORT_FIELDS = ["cawpileScore", "cawpileC" … "cawpileE"]`. `cawpileKind` is not sortable.
- Operators (`query.ts` field-operator table): `cawpileKind`: `eq`, `notEq`. Every other CAWPILE field: `eq`, `notEq`, `gt`, `gte`, `lt`, `lte`, `between`, `isEmpty`, `isNotEmpty`.
- Values (`checkCawpileValue`): `cawpileKind` needs `fiction` or `nonfiction`. `cawpileScore` needs a number from 1 to 10 with at most one decimal place (`isCawpileScoreRuleValue`). A slot needs a whole number from 1 to 10 (`isCawpileSlotRuleValue`). For `between`, `valueTo` is checked the same way. `isEmpty`/`isNotEmpty` take no value.
- Payloads: `cawpile?: CawpileRating | null` (`{ variant: "fiction" | "nonfiction", scores: { c, a, w, p, i, l, e }, score }`) on `BookDetail`, `ReadingAttempt`, `ReadingHistoryItem` and `ReadingHistoryRatingResponse`. It is not on `BookCard`, similar-book or other list items. Compared with v3.12.0, the only `StaticRuleField`/`StaticSortField` additions are these CAWPILE fields.

**Route catalog generator:** `statistics.controller.ts` imports `LIBRARY_STATS_ROUTES` and `STATISTICS_BOOKS_QUERY_ROUTE` from `@bookorbit/types` (`packages/types/src/index.ts` → `export * from "./library-statistics"`). The generator only follows relative imports and only accepts string, identifier, array and `{ path }` arguments. It therefore fails with `unsupported path argument LIBRARY_STATS_ROUTES.overview`, and once that is fixed, with `cannot resolve module for STATISTICS_BOOKS_QUERY_ROUTE`. A scratch prototype of the fix below (not committed) produced 1021 routes (126 `apiKeyForbidden`, 25 `readKeySafe`) from v3.13.0, the same output on a second run, and output byte-identical to the committed `src/admin-routes.json` from v3.12.0.

## Goals / Non-Goals

**Goals:**

- Every statistics kind the MCP offers maps to a route that exists in v3.13.0, is not App-Attest-guarded, and receives only parameters its DTO accepts.
- `query_books` accepts exactly BookOrbit's CAWPILE rule and sort fields, and read tools keep the `cawpile` object.
- The generator works on v3.13.0 and still reproduces v3.12.0. The catalog, coverage review, version watch and package version are all consistent.

**Non-Goals:**

- CAWPILE writes, magazine/periodical writes (`/series/:id/issue-dates`), `/series/:id/years`, `/series/counts`, `read-aloud-sync`, `dashboard/widgets/stream`, and the lens book lists (`POST /statistics/books/query`). These are listed in the coverage review and are reachable through `api_get`/`api_write` where allowed.
- `activity-*` routes: App Attest, never called (CLAUDE.md).
- The pre-existing `query_books` omissions `narrator`/`storyArc` (rule) and `collectionOrder` (sort). They predate v3.13.0 and are recorded as follow-ups.
- Back-compat aliases for removed kinds. The repo targets the current server only (CLAUDE.md "no older-server compatibility layer").

## Decisions

1. **Kind value = route segment, except `where-you-stop-books`.** As before, a kind doubles as the path segment (`/statistics/<kind>`, `/user-statistics/<kind>`). Two kinds need path building. `reading-day` maps to `/user-statistics/reading-day/<day>`, where `day` is validated with `^\d{4}-\d{2}-\d{2}$` plus a calendar check before it is put in the path. `where-you-stop-books` maps to `/user-statistics/where-you-stop/books`. A hyphenated kind keeps the enum flat, so the tool doesn't need a sub-path argument.
2. **Per-kind parameter tables stay the mechanism.** `statistics-params.ts` keeps `firstUnsupported` and its "applies only to X, not Y" refusal text, with new tables:
   - library: no extra parameters, so `LIBRARY_STAT_PARAM_KINDS` and `unsupportedLibraryStatParam` are deleted;
   - user: `period` → the 8 `ReadingStatsQueryDto` kinds + `where-you-stop-books`; `year`, `week` → `session-timeline`; `day` → `reading-day`; `stage`, `medium` → `where-you-stop-books`.

   Required parameters (`day` for `reading-day`, `stage` for `where-you-stop-books`) get a separate `missingUserStatParam` check that refuses before sending. Both checks run in the tool and again in the client (today's defence in depth).

3. **`period` is validated client-side** with the same regex as upstream (`^(\d{4}|last-12-months)$`), so a bad value is a schema error instead of a 400.
4. **`get_library_stats` passes the overview through.** It returns BookOrbit's body unchanged, and the `StatisticsSummary` type is replaced by `LibraryStatsOverview`. We don't synthesize the removed `totalGenres`/`totalLanguages`/year-range fields: that would take four extra requests and would mean different things than the old summary. The tool description lists the cards that replace them. The tool gains optional `libraryIds`.
5. **`libraryIds` handling.** The repeated-key encoding (`statsParams`) already matches both filter DTOs, and the brief's "fix `libraryIds` param handling" turned out not to be an encoding bug. The fix is narrower: (a) accept `libraryIds` on every library kind and on `get_library_stats`, and send nothing else; (b) tighten the element schema to positive integers (library ids are serial); (c) describe BookOrbit's hidden-library rule. Test: the outgoing URL for `libraryIds: [1, 2]` is exactly `?libraryIds=1&libraryIds=2` and has no other key.
6. **CAWPILE rule validation mirrors upstream.** We add the fields to `ruleOperators`/`sortFields` and add one `superRefine` branch with the upstream value checks. Numbers must be JSON numbers; BookOrbit rejects numeric strings. `cawpileKind` is left out of the sort list on purpose.
7. **`cawpile` kept, not reshaped.** `get_book` and the `get_reading_history` item shaper add `...("cawpile" in x && { cawpile: x.cawpile ?? null })`. This is the v3.11 `ratingExact` pattern: absence stays absence, `null` stays "none". The object goes through unchanged.
8. **Generator resolution.** (a) A `WORKSPACE_PACKAGES` map (`@bookorbit/types` → `packages/types/src/index.ts`) is consulted before the relative-import rule. (b) Const lookup follows `export * from "./x"` re-exports recursively, with a visited set, and unwraps `as const`, `satisfies` and parentheses. (c) A `PropertyAccessExpression` path argument `X.y` resolves `X` (local or imported) to an object literal and takes the `y` property, recursing for nested identifiers. Anything else still fails loudly with the file and expression. The script exports `generateCatalog(root)` and runs `main()` only when executed directly, so the test can import it.
9. **Catalog regeneration is checked twice.** The fixed generator must reproduce the v3.12.0 catalog byte-for-byte (manual step, recorded in tasks.md) before it is run on v3.13.0.
10. **Version `0.4.0-fox.4`.** See decision.md. Every place that holds `0.4.0-fox.2` moves in one commit.

## Risks / Trade-offs

- **Callers using removed kinds get a schema error instead of a 404.** This is acceptable: the calls already fail, and the zod enum error lists the valid kinds.
- **`get_library_stats` field names change.** Agents that read `totalBooks` must now read `books`. The description names the new fields. Because the old route 404s, nothing that works today breaks.
- **Card payloads are passed through unbounded.** The largest is `library-storage`, with up to 50 biggest books plus 7 per format. All cards are capped upstream (`LIBRARY_STATS_LIMITS`), and `where-you-stop/books` returns at most 50 books. This is the same pass-through posture as the old charts.
- **The generator's package map is hand-maintained.** Only `@bookorbit/types` is needed today. Any other non-relative specifier still fails loudly, so a future package import is noticed and not silently skipped.
