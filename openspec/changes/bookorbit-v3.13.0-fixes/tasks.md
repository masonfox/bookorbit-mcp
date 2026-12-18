# Tasks

Each numbered group is one commit. Each fix commit adds its regression test first, and the test must fail on `8a160dc`. Run the five checks (`format:check`, `lint`, `typecheck`, `test`, `build`) before every commit.

## 1. Baseline

- [x] 1.1 Run `npm ci` and the five checks on the unchanged branch, and record the test count. Note the known Windows `test/cache.test.ts` EPERM flake if it shows up.
  - Done: `npm ci` plus the five checks pass on the unchanged branch; 647 tests, 647 pass. No `cache.test.ts` EPERM flake on this run.

## 2. Route-catalog generator (D1)

- [x] 2.1 Add `test/fixtures/route-catalog/` (synthetic: `server/src/main.ts` with the expected prefix excludes, `packages/types/src/{index,permissions,routes}.ts` with an `export *` chain, `as const` and `satisfies` route objects and a string const, and controllers that use `X.y`, imported `@bookorbit/types` constants, `@KeyReadSafe`, `@InteractiveOnly`/`@AllowApiKey` and `@RequireAppAttest`, plus one with an unresolvable `ROUTES[name]`). Add `test/generate-route-catalog.test.ts`. It fails on the old script.
  - Done. The old script fails the test (importing it runs `main()`, so the file reports 0 pass / 1 fail).
- [x] 2.2 Export `generateCatalog` and run `main()` only when executed directly. Add the `@bookorbit/types` workspace mapping, `export *` following and property-access resolution (design decision 8). Update the header comment (v3.13.0).
- [x] 2.3 Check that the fixed generator on a `v3.12.0` checkout gives output byte-identical to the committed `src/admin-routes.json`, and record that here.
  - Done: on a `git archive` of `v3.12.0` the fixed generator wrote 1031 routes (125 / 25), and `cmp` with the committed `src/admin-routes.json` reported no difference.

## 3. Catalog regeneration (D1)

- [x] 3.1 Regenerate `src/admin-routes.json` from `v3.13.0` (expect 1021 / 126 `apiKeyForbidden` / 25 `readKeySafe`) and run it twice to confirm byte-identical output. Set `ROUTE_CATALOG_VERSION = "v3.13.0"`. Update `test/admin-routes.test.ts`: count 1021, `GET /statistics/library-overview` present, `GET /statistics/summary` absent, `GET /books/:bookId/story-guide` and `GET /ai/jobs` `apiKeyForbidden`. Update the catalog lines in the README and CLAUDE.md. Recheck the pinned lock fields in `admin-schema.ts` against v3.13.0 (CLAUDE.md upgrade rule).
  - Done: `v3.13.0` (`c79c0a5`) gave 1021 routes, 126 `apiKeyForbidden`, 25 `readKeySafe`; a second run was byte-identical (`cmp`). `BOOK_METADATA_LOCK_FIELDS` in v3.13.0 matches `admin-schema.ts` exactly.

## 4. Library statistics (B1, B2)

- [x] 4.1 Tests first: add `test/statistics-params.test.ts` (exact `LIBRARY_STAT_KINDS`). In `test/bookorbit-client.test.ts`, add `getLibraryStatistic("library-formats", { libraryIds: [1, 2] })` → exact URL; `getStatisticsSummary` → `/statistics/library-overview`; `libraryIds` on the overview. In `test/tools.test.ts`, add: `top-authors` rejected, `get_library_stats` with `libraryIds`, and descriptions free of removed kind names.
- [x] 4.2 Implement: `LIBRARY_STAT_KINDS` (16), remove `granularity`/`range` and the library parameter table, add the `LibraryStatsOverview` type, `getLibraryOverview(libraryIds?)` on `/statistics/library-overview`, `get_library_stats` with `libraryIds`, positive-int `libraryIds`, new descriptions. Leave `getLibraryStats(libraryId)` (`/libraries/:id/stats`) unchanged.
  - Done. Note: The per-library `GET /libraries/:id/stats` backs `list_libraries` (not `get_library`); it is unchanged and covered by the existing `list_libraries` tool test plus a new client test.

## 5. Reading statistics (B3)

- [x] 5.1 Tests first: in `test/statistics-params.test.ts`, add the exact `USER_STAT_KINDS` (11, with no `activity-*`) and the per-kind parameter table, including required `day`/`stage`, the `period` regex and the `day` calendar check. In `test/bookorbit-client.test.ts`, add paths for `reading-day` and `where-you-stop-books` and refusals in the client. In `test/tools.test.ts`, add: `daily-reading` rejected, wrong-kind and missing-parameter refusals with no request sent, and `get_reading_stats` still on `/user-statistics/summary`.
- [x] 5.2 Implement the new `USER_STAT_KINDS`, `USER_STAT_PARAM_KINDS`, `missingUserStatParam`, `getUserStatistic` path building and the tool schema (`period`, `day`, `stage`, `medium`, `year`, `week`). Remove `days`/`comparePrevious`/`goalBooks`, and update the descriptions.
- [x] 5.3 Rewrite `docs/api/statistics.md` and `docs/api/user-statistics.md` from the v3.13.0 controller, DTOs and types (the parameter table in design.md). Update the README statistics rows.

## 6. CAWPILE reads and series sort (G1)

- [x] 6.1 Tests first: in `test/query-schema.test.ts`, add the valid and invalid CAWPILE rules and sorts from the `cawpile-reads` spec. Add `test/cawpile-reads.test.ts`: `get_book` and `get_reading_history` keep `cawpile` (object, `null`, absent), and `get_reading_attempts` passes it through. In `test/tools.test.ts`, check that `get_series_books` forwards `sort: "publishedDate"`.
- [x] 6.2 Implement: add the CAWPILE fields to `ruleOperators` and `sortFields`, add the value-check `superRefine` branch, update the `query_books` field documentation (`docs/api/` query page and tool description), add the `cawpile` spread in `get_book` and `shapeRead`, and `cawpile?` on the types. Add `publishedDate` in `tool-inputs.ts` and in the client's `sort` union.

## 7. Coverage review and version watch (D2)

- [x] 7.1 Write `docs/coverage-review-2026-12-v3.13.md` in the v3.12 format: Outcome, Breakages (B1-B3), Fixes made (G1, D1, series sort, version), Gaps (every added route group from the catalog diff in decision.md), and the two audit corrections, word for word in substance:
  - (a) the story-guide and `ai/jobs` routes are "API keys refused" (`apiKeyForbidden`, via `@InteractiveOnly`), not "App Attest only";
  - (b) the claim that PDF page bookmarks need no new MCP surface rests on a route diff only (no new bookmark route); payloads were not checked.
- [x] 7.2 Test first: in `test/version-watch.test.ts`, add that the committed `.bookorbit-version-watch.json` `trackedVersion` has a `docs/coverage-review-*-<major.minor>.md` that names it. Then set `trackedVersion: "v3.13.0"`, `trackedAt` to the commit date and `trackedNote` to point to the v3.13 review. Leave `lastChecked*`/`lastGapAudit*` alone, as the runbook says. Update `docs/api/README.md`'s audit note.

## 8. Version 0.4.0-fox.4

- [x] 8.1 Test first: `test/server-info.test.ts` expects `0.4.0-fox.4`. Then bump `package.json`, both root entries of `package-lock.json`, `src/version.ts`, the README banner and the runbook's `SERVER_VERSION` mention. Check that `grep -rn "0.4.0-fox.2"` outside history docs returns nothing.
  - Done: `grep -rn "0.4.0-fox.2"` now matches only the historical v3.12 coverage review. The runbook's tracked-baseline example and "today" lines now say v3.13.0.

## 9. Verification

- [x] 9.1 Run the five checks and record the test count. Confirm `test/admin-gating.test.ts` still pins 92/121 tools.
  - Done: `format:check`, `lint`, `typecheck` and `build` pass; `npm test` runs 685 tests, 685 pass (baseline 647, so 38 more). `test/admin-gating.test.ts` still pins 92/121. The known Windows `test/cache.test.ts` flake (`EPERM` on an atomic rename in "published snapshots stay complete while their replacement is being written") showed up in some full runs and passed on rerun; that file is unchanged.
- [ ] 9.2 Live checks (gitignored `.env`, against the live v3.13.0 server), reported separately from the offline results: `node --import tsx scripts/smoke.mts`, `node --import tsx scripts/mcp-check.mts`, and through the built server, `get_library_stats`, `get_library_statistic` (`library-authors`, `genre-distribution`), `get_reading_statistic` (`reading-calendar`, `session-timeline`, `where-you-stop-books` with `stage: "after-75"`) and `query_books` with a `cawpileScore isNotEmpty` rule. Each must return 200 data. Don't run any write.
  - **Deferred, not done.** It needs the rebuilt `0.4.0-fox.4` image deployed against the live v3.13.0 server, so it runs after merge and deploy (coordinator condition 1). Nothing live was run in this change.
