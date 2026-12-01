# BookOrbit API gap audit

- **Audit date:** 2026-12-01
- **MCP:** `bookorbit-mcp` 0.4.0-fox.1, branch `api-gap-audit` at `253607f`, 89 tools (60 default + 29 behind `BOOKORBIT_ADMIN_TOOLS`)
- **BookOrbit:** v3.10.0, commit `cf04f93832a0a89323da16fd82f32ffbc8f59fde`
- **Route catalog:** `src/admin-routes.json` (`ROUTE_CATALOG_VERSION = "v3.10.0"`), 983 entries

This is a documentation-only audit. No tool or client code was changed.

## 1. Summary

| Measure                                                                                         |                                                                                             Count |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------: |
| Routes in the committed catalog                                                                 |                                                                                           **983** |
| `/api/v1` routes BookOrbit v3.10.0 actually serves (catalog + 4 `@Sse` routes it is missing)    |                                                                                           **987** |
| Routes with a **dedicated first-class tool**                                                    |                                          **153** (120 via default tools, 33 only via admin tools) |
| Routes used only as client infrastructure (`POST /auth/login`, `POST /auth/refresh`)            |                                                                                                 2 |
| Routes reachable **only via the escape hatch** (`api_get` / `api_write`, admin mode only)       | **713** (281 `api_get`; 18 read-safe POSTs that need `api_write` for their body; 414 `api_write`) |
| Routes with **zero coverage** (no dedicated tool, refused or unusable through the escape hatch) |   **119** (51 App Attest, 43 interactive-only, 22 `/auth` policy, 3 SSE missing from the catalog) |
| Routes with no MCP path at all in the **default** configuration (admin tools off)               |                                                                                           **865** |
| **Stale/broken dedicated tools**                                                                |                     **2** (`get_library_statistic`, `get_reading_statistic`), affecting 35 routes |
| Escape-hatch defects (catalog/path matching)                                                    |                                         2, affecting `list_api_routes`, `api_get` and `api_write` |

The other 84 dedicated tools are current against v3.10.0 (§5.4). Every enum, numeric bound and parameter name they send matches the v3.10.0 DTOs. Some upstream options are intentionally not exposed; §5.5 lists them. That small drift count is expected: `docs/api/README.md` records a full v3.2.0 → v3.10.0 controller and DTO re-audit on 2026-11-27, and the catalog has not moved since.

The two stale tools share one defect. They forward per-kind query parameters to every statistics kind, and their descriptions say the server ignores parameters it doesn't use. BookOrbit runs a global `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true })`, so an undeclared query parameter is a **400**, not ignored.

The largest gaps users will notice are:

1. **Journal, notebook and activity statistics** cannot be reached at all: App Attest guards them for every non-app client.
2. **Writes to your own annotations, bookmarks, reading history, personal notes and book requests** (cancel, dismiss, unsubscribe) exist only through the admin-gated, destructive-labelled `api_write`.
3. **Smart-scope definitions and management** (`GET /smart-scopes/:id` and its CRUD) have no dedicated tool.

## 2. Methodology

1. **Catalog fidelity.** BookOrbit was cloned shallow at tag `v3.10.0` (`cf04f93`), read-only, into a scratch directory. `node --import tsx scripts/generate-route-catalog.mts <checkout>` was run against it. The output was **byte-identical** to the committed `src/admin-routes.json`: 983 routes, 118 `apiKeyForbidden`, 23 `readKeySafe`. The committed catalog is therefore an exact, current picture of what the generator can see. Decorators the generator does not handle were then grepped for, which turned up 4 `@Sse` routes (§3.1).
2. **Tool inventory.** The 89 tools and their JSON input schemas came from a live in-memory MCP `tools/list`, using `connectServer({}, { admin: true })` from `test/helpers.ts`. Each tool's handler in `src/tools.ts`, `write-tools.ts`, `browse-tools.ts`, `discovery-tools.ts`, `reading-state-tools.ts`, `book-request-tools.ts`, `server-info-tools.ts` and `admin-*-tools.ts` was traced to its `BookOrbitClient` / `BookService` calls, and then to the concrete paths built in `src/bookorbit-client.ts`. Kind-dispatched tools were expanded once per enum value (`LIBRARY_STAT_KINDS`, `USER_STAT_KINDS`, `UNGUARDED_WIDGET_KINDS`, `BOOK_SHELF_TYPES`, `METADATA_FACET_KINDS`, genre/tag). Every concrete path was resolved with the project's own `matchRoutes()`.
3. **Escape-hatch reachability.** `checkPath()` in `src/admin-routes.ts` was applied rule for rule:
   - `/auth/*` is refused except `GET /auth/me`.
   - Any matching `apiKeyForbidden` entry is refused.
   - `api_get` sends `GET`, or a `POST` with **no body** only when the route is `readKeySafe`.
   - Everything else goes through `api_write`.

   `apiKeyForbidden` was then split into `@RequireAppAttest` and `@InteractiveOnly` by reading the decorators on each v3.10.0 controller method.

4. **Staleness.** For every dedicated route, the v3.10.0 handler signature was extracted, along with its `@Query`/`@Body` DTO fields, `@IsIn` enums and `@Min`/`@Max`/`@MaxLength`/`@ArrayMaxSize` bounds. These were compared with the tool's MCP input schema and with how the client builds the query string or body. The checks also covered:
   - The global `ValidationPipe` settings in `server/src/main.ts`.
   - The read-only API-key guard in `common/guards/api-key-policy.guard.ts`.
   - The response schemas in `src/api-schemas.ts`. All objects there are `.passthrough()` and none is `.strict()`, so additive upstream response changes cannot break validation.
   - `CHANGELOG.md` and `git log`.
5. **Limits.** The audit is source-only: no live BookOrbit calls were made. Response _shapes_ were not re-derived field by field; the audit relies on the 2026-11-27 re-audit and the passthrough schemas. The "binary body" flag in the appendix is a path heuristic covering covers, downloads, images, fonts, pages and serve endpoints.

### Coverage codes used in the appendix

| Code                   | Meaning                                                                                                                                                                         |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DEDICATED`            | A first-class MCP tool calls this route (tool named).                                                                                                                           |
| `INFRA`                | Used by `BookOrbitClient` for password login and refresh, not as a tool.                                                                                                        |
| `HATCH-GET`            | No dedicated tool; `api_get` can send it (admin mode only).                                                                                                                     |
| `HATCH-READ-POST`      | `@KeyReadSafe` query POST. `api_get` sends it bodiless, so a real query needs `api_write`, which is labelled WRITE/destructive (admin mode only).                               |
| `HATCH-WRITE`          | No dedicated tool; only the admin-gated `api_write` can send it.                                                                                                                |
| **`NONE-ATTEST`**      | Zero coverage. `@RequireAppAttest`: BookOrbit refuses every non-app client; `checkPath` refuses before sending.                                                                 |
| **`NONE-INTERACTIVE`** | Zero coverage. `@InteractiveOnly` without `@AllowApiKey`. BookOrbit refuses API keys; a password session would be allowed upstream, but `checkPath` refuses for all auth modes. |
| **`NONE-AUTH`**        | Zero coverage. `checkPath` refuses `/auth/*` except `GET /auth/me`.                                                                                                             |
| **`NONE-SSE`**         | Zero coverage. `@Sse` route the generator skipped (§3.1). `api_get` would wait on an endless event stream until its 30 s timeout.                                               |

## 3. Route-catalog integrity findings

These defects affect the three escape-hatch tools (`list_api_routes`, `api_get`, `api_write`), not upstream drift.

### 3.1 `@Sse` routes are missing from the catalog (4 routes)

`scripts/generate-route-catalog.mts` maps only `Get`, `Post`, `Put`, `Patch`, `Delete` and `All` (`HTTP_DECORATORS`). NestJS `@Sse('…')` registers a `GET` handler, so the generator silently drops these four v3.10.0 routes:

| Method | Path                       | Handler                                                | Permissions       | Used by                                                                            |
| ------ | -------------------------- | ------------------------------------------------------ | ----------------- | ---------------------------------------------------------------------------------- |
| GET    | `/metadata-fetch/stream`   | `MetadataFetchController.stream` (`MetadataSearchDto`) | —                 | `search_requestable_books` (calls it directly with `authFetch`, so the tool works) |
| GET    | `/authors/metadata/stream` | `AuthorsController.streamMetadata`                     | —                 | nothing                                                                            |
| GET    | `/hardcover/sync/stream`   | `HardcoverController.getSyncStatusStream`              | `hardcover_sync`  | nothing                                                                            |
| GET    | `/storygraph/sync/stream`  | `StorygraphController.getSyncStatusStream`             | `storygraph_sync` | nothing                                                                            |

**Effect:**

- `list_api_routes` never shows them, so the catalog really holds 983 of 987 routes.
- `api_get` sends them with a "not found in the catalog" warning. `readResponseBody()` then awaits `res.text()` on a stream that never ends, until the client's `AbortSignal.timeout(30_000)` fires, so the call always fails.

**Fix:** add `Sse: "GET"` to `HTTP_DECORATORS`, regenerate, and have `api_get` refuse or bound `text/event-stream` responses.

### 3.2 Wildcard (`*`) path segments never match

Two catalog paths end in a wildcard segment: `GET /epub/:bookId/file/*` (`EpubController.getFile`) and `GET /epub/:bookId/media-overlay/file/*` (`EpubController.getMediaOverlayFile`). `matchRoutes()` compiles `*` as the **literal** segment `"*"` and requires equal segment counts. A concrete path such as `/epub/42/file/OEBPS/ch1.xhtml` therefore never matches.

**Effect:**

- `api_get` sends the request with a spurious "not in catalog" warning and no `route` summary.
- Because no entry matches, the `apiKeyForbidden` check is skipped for these paths. Neither route is forbidden today.
- The text tools (`list_chapters`, `get_chapter`, `search_in_book`) call `getEpubFile()` directly and are unaffected.

**Fix:** treat a trailing `*` as "one or more remaining segments" in `matches()`.

## 4. Prioritized missing capabilities

Priority weighs:

- user value for this MCP's stated purpose (reading, annotations, reading state and library discovery for the configured user);
- whether the route can be reached at all;
- for escape-hatch-only routes, the cost of that path. The hatch exists only with `BOOKORBIT_ADMIN_TOOLS` on, and `api_write` is labelled `WRITE:`, destructive and admin. That is a poor fit for personal, low-risk writes.

### P1: user-facing features no MCP path can reach (App Attest, 51 routes)

These need `@RequireAppAttest`, so BookOrbit refuses every client other than the attested mobile app, and `checkPath` refuses them before sending. No tool change can cover them while the MCP authenticates as a non-app client. Document them as permanent gaps unless BookOrbit relaxes the guard.

| Capability                      | Routes                                                                                                                                                                                                                                                                 | Notes                                                                                                                                               |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Book journal** (read + write) | `GET`/`POST /books/:bookId/journal`, `PATCH`/`DELETE /books/:bookId/journal/:clientId`, `DELETE /books/:bookId/journal/:clientId/permanent`, `POST /books/:bookId/journal/:clientId/restore`                                                                           | Only a journal _preview_ is reachable, via `get_reading_history_marks` (`GET /reading-history/:attemptId/marks`).                                   |
| **Notebook**                    | `GET /notebook/books`, `/notebook/entries`, `/notebook/on-this-day`, `/notebook/overview`, `/notebook/review`                                                                                                                                                          | `GET /notebook/trash` is _not_ guarded (reachable via `api_get`), which makes the trash the only notebook view an MCP can see.                      |
| **Reading-activity statistics** | `GET /user-statistics/activity-overview`, `/activity-calendar/:year`, `/activity-days/:day`, `/activity-details/{completion-speed,genre-time,pace,session-patterns}`                                                                                                   | `get_reading_activity` was removed in 0.4.0 for this reason. `get_reading_statistic` and `get_reading_history` are the substitutes.                 |
| Dashboard widgets via GET       | `GET /dashboard/widgets/{currently-reading,highlight-of-the-day,highlights,monthly-challenge,reading-goal,reading-rhythm,reading-streak,year-projection}`, `POST /dashboard/refresh`                                                                                   | Covered through `POST /dashboard/widgets/batch`, except **`highlights`**, which is not a batch `WIDGET_TYPE`. Its substitute is `list_annotations`. |
| Smart-scope execution via GET   | `GET /smart-scopes/:id/books`                                                                                                                                                                                                                                          | Covered functionally by `get_smart_scope_books` → `POST /smart-scopes/:id/books/query`.                                                             |
| Mobile-only features            | `GET /mobile/books/files/:fileId/story-guide` (story-guide **content**), `/story-guide/fixes` (+`PUT`), `GET`/`PUT /mobile/books/:bookId/story-edits`, `GET /mobile/year-review/:year`, `POST /mobile/{reading-help,locate-text,shelf-match,vision-scan,visual-match}` | `GET /books/:bookId/story-guide` (status only) is reachable via `api_get`.                                                                          |
| Annotation colour names         | `GET`/`PUT /user-preferences/annotation-colors`                                                                                                                                                                                                                        | Colour _labels_ for `list_annotations` colour filters can't be resolved.                                                                            |
| Other                           | `POST /achievements/celebrations/claim`, `POST /achievements/celebrations/:claimId/acknowledge`, `POST /tts/synthesize/captioned`, `/uploads` (5 routes), `POST /watch-downloads`, `POST /watch-downloads/media-overlay`                                               | Out of scope for this MCP.                                                                                                                          |

### P2: personal capabilities reachable only through admin-gated `api_write`

These are the highest-value additions. Each is a per-user write on the user's own data, in the same class as the approved `set_read_status`, `set_rating` and collection writes. Today they require turning on every admin tool and using the destructive `api_write`.

**P2.1 Book-request self-management** (permission `book_request_access`). `request_book` can create a request, but nothing can withdraw it.

| Route                                                                     | Body                                                                                          |
| ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `POST /book-requests/:id/cancel`                                          | `RemoveDownloadDto { deleteFiles?: boolean }`                                                 |
| `POST /book-requests/:id/dismiss` / `POST /book-requests/:id/restore`     | none                                                                                          |
| `DELETE /book-requests/:id/subscription`                                  | none (leave a request you subscribed to)                                                      |
| `POST /book-requests/:id/language`                                        | `UpdateBookRequestLanguageDto { language: string \| null }` (one of `REQUEST_LANGUAGE_CODES`) |
| `POST /book-requests/{cancel,dismiss,leave,restore}`                      | `BulkBookRequestsDto { ids: number[] }` (max `BOOK_REQUEST_BULK_LIMIT`)                       |
| `POST /book-requests/:id/downloads/:downloadId/cancel`                    | none                                                                                          |
| Reads: `GET /book-requests/source-status`, `GET /book-requests/selection` | `api_get` today                                                                               |

**P2.2 Annotation and bookmark writes.** The MCP reads highlights in depth but cannot add a note to one.

| Route                                                                                         | Body                                                                                                               |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `PATCH /books/:bookId/annotations/:annotationId`                                              | `UpdateAnnotationDto { note?: string \| null, color?: string(≤20), style?: ANNOTATION_STYLES, starred?: boolean }` |
| `POST /books/:bookId/annotations`                                                             | `CreateAnnotationDto { text, cfi?(≤2000) \| pdf?, bookFileId?, color?, style?, note?, chapterTitle?(≤500) }`       |
| `DELETE /books/:bookId/annotations/:annotationId`                                             | none (moves to trash)                                                                                              |
| `POST /annotations/:annotationId/restore`, `DELETE /annotations/:annotationId` (purge)        | none                                                                                                               |
| `POST /annotations/bulk`                                                                      | `AnnotationBulkDto { ids: number[] (1–500), action: ANNOTATION_BULK_ACTIONS, color?, style? }`                     |
| `POST /books/:bookId/bookmarks`                                                               | `CreateBookmarkDto { cfi(≤2000), title(≤500), bookFileId? }`                                                       |
| `PATCH /books/:bookId/bookmarks/:bookmarkId`                                                  | `UpdateBookmarkDto { title?, note? }`                                                                              |
| `DELETE /books/:bookId/bookmarks/:bookmarkId`                                                 | none                                                                                                               |
| Read: `GET /annotations/export?format=md\|csv\|json` (+ every `AnnotationHubQueryDto` filter) | `api_get` today. A full export is the obvious complement to the paged `list_annotations`.                          |

**P2.3 Personal note on a book.** `PATCH /books/:id/personal-note` takes `UpdatePersonalNoteDto { note?: string | null (≤10000) }`. `get_book` already _returns_ `personalNote`, but nothing can set it.

**P2.4 Reading-history edits.** `get_reading_attempts` and `get_reading_history` read history; nothing corrects it.

| Route                                               | Body                                                                                                                                      |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /books/:bookId/reading-attempts`              | `CreateReadingAttemptDto { outcome: completed\|skimmed\|abandoned, startedOn?, endedOn? }`                                                |
| `PATCH /books/:bookId/reading-attempts/:attemptId`  | `UpdateReadingAttemptDto { outcome?, startedOn?, endedOn? }`                                                                              |
| `DELETE /books/:bookId/reading-attempts/:attemptId` | none                                                                                                                                      |
| `POST /books/:bookId/reading-attempts/start-reread` | `StartRereadDto { resetProgress?: boolean }`                                                                                              |
| `PATCH /reading-history/:attemptId/rating`          | `UpdateReadRatingDto { rating: 1–5 \| null }` (per-read rating, distinct from `set_rating`)                                               |
| `PATCH /books/:id/status`                           | `SetStatusDto { status?, startedAt?, finishedAt? }`. Already covered for 1–50 books by `set_read_status` → `POST /books/bulk-set-status`. |

**P2.5 Smart-scope definition and management.** `list_smart_scopes` returns names only, and `get_smart_scope_books` runs a scope without showing its rule.

- `GET /smart-scopes/:id`: the scope's `filter` and `defaultSort`. A **read**, reachable today only via `api_get`. This is the cheapest high-value addition.
- `POST /smart-scopes` with `CreateSmartScopeDto { name(≤255), icon(≤100), filter?: SmartScopeFilter, defaultSort?: SortSpecDto[], isPublic?, syncToKobo?, coverAspectRatio? }`.
- `PATCH /smart-scopes/:id` (`UpdateSmartScopeDto`, same fields, all optional), `DELETE /smart-scopes/:id`, `POST /smart-scopes/reorder`, `PUT /smart-scopes/:id/kobo-sync`.
- Collections have the equivalent gaps: `POST /collections/reorder` and `POST /collections/membership` (which collections contain given books).

**P2.6 Reading-progress writes (out of scope by `CLAUDE.md`; listed for completeness).** `PUT /reading-progress` (`ReadingProgressWritesDto`), `DELETE /reading-progress/:fileId`, `POST`/`DELETE /books/files/:fileId/progress`, `PATCH /books/:id/audio-progress`, `POST /books/:bookId/reset-reading-state`, `POST /books/:bookId/sessions`, `DELETE /books/:bookId/sessions/:sessionId`, `POST /books/files/:fileId/sessions`.

### P3: useful reads reachable only via `api_get` (admin mode)

Each of these is a cheap, read-only candidate for a first-class tool in default mode:

| Route                                                                                                                                                                      | What it gives                                                                                                |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `GET /smart-scopes/:id`                                                                                                                                                    | Scope rule (see P2.5).                                                                                       |
| `GET /notifications` (`ListNotificationsDto { limit ≤100, offset }`), `GET /notifications/unread-count`                                                                    | Request-fulfilment and other notifications (`notification_access`).                                          |
| `GET /achievements`, `GET /achievements/hints`                                                                                                                             | Achievement catalogue with the user's progress, and next-achievement hints.                                  |
| `GET /browse-counts`                                                                                                                                                       | Counts behind the browse tabs (books/series/authors/…) in one call.                                          |
| `GET /annotations/export`, `GET /annotations/:annotationId/sync-detail`                                                                                                    | Full annotation export (md/csv/json); KOReader/Kobo sync detail for one annotation.                          |
| `GET /books/:bookId/story-guide?fileId=`                                                                                                                                   | Story-guide build status (the content itself is App Attest).                                                 |
| `GET /audiobooks/:bookId/bookmarks`, `GET /audiobooks/:bookId/playback-state`, `GET /audiobooks/:bookId/manifest`                                                          | Audiobook bookmarks and position (`get_reading_progress` covers only `GET /books/:id/audio-progress`).       |
| `GET /metadata-fetch/providers`, `GET /authors/metadata/providers`                                                                                                         | Valid `providers` values for `search_requestable_books` and `search_author_metadata`; today they're guessed. |
| `GET /user-preferences/{display,locale,theme,book-requests,read-aloud,cover-search,server-fonts,whats-new}`, `GET /reader/defaults`, `GET /reader/preferences/:bookFileId` | User and reader preferences.                                                                                 |
| `GET /reading-insights-sharing/me`, `/me/access-history`, `/me/preview`; `GET /shared-reading-insights/:userId/{summary,detailed}` (`view_user_activity`)                  | Insight-sharing settings and shared insights.                                                                |
| `GET /release-notes`, `GET /server-identity`, `GET /metadata-score/weights`                                                                                                | Server metadata.                                                                                             |
| `GET /books/:id/edition-suggestions`, `/isbn-candidates`, `/write-log`, `/metadata-from-file`, `/kobo-state` (mostly `library_edit_metadata`)                              | Per-book metadata diagnostics. Good companions to the admin metadata tools.                                  |
| `GET /tts/text/:bookFileId/:chapterIndex`, `GET /djvu/files/:fileId/pages/:pageIndex/text`                                                                                 | Server-extracted chapter/page text. A non-EPUB text path, **out of scope** by `CLAUDE.md` (EPUB-only).       |

**Read-safe query POSTs that `api_get` cannot really use (18 routes).** `api_get` sends `readKeySafe` POSTs **without a body**, so a real query on these needs `api_write`, which is labelled destructive:

- `POST /collections/:id/books/query` and `POST /libraries/:id/books` (both take the full `BookQuery` grammar). `get_collection_books` uses the simpler `GET /collections/:id/books`, which takes `page`/`size`/`collapseSeries`/`q` only, so collections lack the `filter`/`sort` that `query_books` offers.
- Jump buckets: `POST /{collections,genres,tags,libraries,smart-scopes}/:id/books/jump-buckets`.
- `POST /books/merge/preview`, `POST /books/move/preview`, `POST /books/export`, `POST /books/metadata-export/{preflight,download}`.
- `POST /book-metadata-fetch/preview-{books,breakdown,count}`, `POST /authors/enrichment/preview-count`, `POST /libraries/regex-metadata/{preview,validate}`.

**Recommendation:** let `api_get` forward an optional JSON body when the route is `readKeySafe`.

### P4: administrative surface, escape-hatch only by design

The fork's scope (`openspec/changes/add-admin-tools-and-inbound-auth/`) deliberately leaves these to `api_write`. Counts of uncovered routes by area: `/admin` 60 (+21 interactive-only), `/koreader` 60, `/email` 42, `/users` 23 (+8 interactive-only), `/app-settings` 26, `/migration` 19, `/storygraph` 17, `/hardcover` 16, `/entity-manager` 13, `/kobo` 13, `/opds` 13, `/book-request-fulfilment` 12, `/custom-icons` 10, `/metadata-preferences` 10, `/read-aloud-jobs` 10, `/tts` 20, `/book-duplicates` 9, `/path` 9, `/chapter-health` 7, `/fonts` 7, `/server-fonts` 7, `/custom-metadata` 7, `/metadata-http-providers` 6, `/audit-log` 5, `/metadata-cache` 4, `/metadata-score` 4, `/opds-users` 4, `/readwise` 3, `/account-activity` 3, and more (see §6).

Admin candidates whose shape matches existing fork tools most closely:

- **Author enrichment control**, mirroring `metadata_fetch_control` / `get_metadata_fetch_failures`: `POST /authors/enrichment/{backfill,backfill-all,pause,resume,cancel,retry-failed}`, `GET /authors/enrichment/failed`, `GET`/`PUT /authors/enrichment/config` (`manage_metadata_config`); `POST /authors/bulk-refresh-metadata`, `POST /authors/:id/enrichment/refresh` (`library_edit_metadata`).
- **Book merge and duplicates**: `POST /books/merge/preview` → `POST /books/merge` → `GET /books/merge/jobs/:jobId` (`library_merge_books`); `/book-duplicates/scans/*`, `/book-duplicates/resolutions/:jobId` (`library_delete_books`).
- **Missing-resource detail lists**, the drill-down for `get_missing_resources`: `GET /maintenance/missing-resources/{books,broken-covers,orphaned-covers,sweep}`.
- **Custom metadata field admin**: `GET /custom-metadata/fields` (all fields, including archived) plus create/update/archive/restore/reorder (`manage_libraries`). `list_custom_metadata_fields` covers only `/fields/active`.
- **Library management**: `PATCH /libraries/:id`, `GET`/`POST`/`PATCH`/`DELETE /libraries/:libraryId/access…`, `GET /libraries/overview`, bulk rename (`manage_libraries`).
- **Book Dock settings and docks**: `GET /book-dock/settings`, `GET /book-dock/docks`, `GET /book-dock/docks/admin`, plus 16 more dock-management routes.

**Interactive-only routes (43, unreachable even via `api_write`):** `/admin/ai/*` (21), `/api-keys*` (7), `/users/:id/api-keys*` (4), `PUT /users/:id/permissions`, `PUT /users/:id/superuser`, `POST /users/:id/reset-password`, `PATCH /users/me`, `/jobs`, `/jobs/summary`, `POST /jobs/actions`, `/app-attest/*` (4).

BookOrbit refuses these for API keys only; a password-login session would pass `@InteractiveOnly`. However, `checkPath` refuses every `apiKeyForbidden` route regardless of auth mode, because the catalog does not separate App Attest from interactive-only. That is a reasonable safety default, but it should be documented. Splitting the flag in the generator would let password-mode deployments reach, for example, `GET /jobs/summary`.

## 5. Stale and broken tools

### 5.1 `get_library_statistic`: sends `granularity`/`range` to kinds that reject them

- **Tool:** `src/tools.ts` (`get_library_statistic`) → `BookOrbitClient.getLibraryStatistic()` (`src/bookorbit-client.ts`, around line 1166).
- **What it does:** appends `granularity` and `range` to the query string for **every** `kind` whenever the caller supplies them. The description says they "apply only to books-added-over-time", which implies that elsewhere they're ignored.
- **What v3.10.0 does:**
  - `GET /statistics/books-added-over-time` takes `BooksOverTimeQueryDto { libraryIds?, granularity?: monthly|yearly, range?: last-year|last-5-years|all-time }`. This works.
  - The other 18 kinds (`format-distribution`, `format-share-over-time`, `genre-distribution`, `genre-cooccurrence`, `language-distribution`, `largest-books`, `page-count-distribution`, `publication-decade`, `publication-year-timeline`, `storage-by-format`, `top-authors`, `top-series`, `acquisition-lag-scatter`, `library-integrity-gauge`, `library-metadata-completeness`, `metadata-completeness`, `metadata-freshness-gauge`, `metadata-score-distribution`) take `StatisticsFilterQueryDto { libraryIds? }` **only**.
- **Failure:** with the global `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true })` (`server/src/main.ts:79`), `get_library_statistic({ kind: "top-authors", range: "last-year" })` sends `GET /statistics/top-authors?range=last-year` and gets **400 "property range should not exist"**.
- **Fix:** drop `granularity`/`range` unless `kind === "books-added-over-time"`, or refuse them with a clear message before sending, as `metadata_fetch_control` does for misplaced parameters.

### 5.2 `get_reading_statistic`: forwards per-kind extras to every kind

- **Tool:** `src/tools.ts` (`get_reading_statistic`) → `BookOrbitClient.getUserStatistic()`, whose JSDoc says "the server ignores irrelevant ones". The tool description says `days` is "ignored by session-timeline" and labels `year`/`week`, `comparePrevious` and `goalBooks` "Only for …". All six optional parameters are sent whenever provided, whatever the `kind`.
- **v3.10.0 DTO per kind**, which determines what is rejected:

| Kind(s)                                                                                                                                                                                                                                                                                                  | DTO                                                                | Accepts                                              | **400** if the MCP sends               |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ---------------------------------------------------- | -------------------------------------- |
| `session-timeline`                                                                                                                                                                                                                                                                                       | `UserSessionTimelineQueryDto extends UserStatisticsFilterQueryDto` | `libraryIds`, `year` (1970–2100), `week` (1–53)      | `days`, `comparePrevious`, `goalBooks` |
| `goal-trajectory`                                                                                                                                                                                                                                                                                        | `UserGoalTrajectoryQueryDto extends UserDailyReadingQueryDto`      | `libraryIds`, `days`, `comparePrevious`, `goalBooks` | `year`, `week`                         |
| the other 14 (`daily-reading`, `reading-heatmap`, `reading-pace`, `peak-hours`, `favorite-days`, `session-archetypes`, `completion-timeline`, `completion-latency`, `completion-race`, `progress-funnel`, `reading-survival`, `genre-reading-time`, `author-genre-chord`, `reading-source-distribution`) | `UserDailyReadingQueryDto`                                         | `libraryIds`, `days` (1–3650), `comparePrevious`     | `year`, `week`, `goalBooks`            |

- **Concrete failure:** `get_reading_statistic({ kind: "session-timeline", days: 30 })` sends `GET /user-statistics/session-timeline?days=30` and gets **400 "property days should not exist"**, although the description promises `days` is ignored there.
- **Fix:** build the query from a per-kind allowlist mirroring the table above, and correct the description and JSDoc. The same problem means `docs/api/user-statistics.md` should state that unknown parameters are rejected.

These are the only two tools whose current request handling contradicts v3.10.0. Together they cover 35 catalog routes, flagged "⚠ STALE" in the appendix.

### 5.3 Escape-hatch defects

See §3:

- `@Sse` routes are missing from the catalog. This affects `list_api_routes` completeness, and `api_get` times out on those routes.
- `*` segments never match in `matchRoutes()`, so `api_get` and `api_write` get a spurious not-in-catalog warning for `/epub/:bookId/file/*` and `/epub/:bookId/media-overlay/file/*`.

### 5.4 Verified current (no drift found)

For each tool below, the v3.10.0 route exists with the same method and path, and every parameter the MCP sends is declared by the handler's DTO with matching names, enum values and bounds:

- **Discovery and reading:** `search_books` (`SearchBooksDto q≤500, limit 1–20`), `search_library` (`GlobalSearchDto q≤200, limit 1–10, libraryId`), `query_books`, `get_smart_scope_books`, `get_genre_books` (`BookQuery` via `BookQueryPipe`; `TaxonomyLibraryDto libraryId`), `get_library_facets`, `get_book`, `list_chapters`, `get_chapter`, `search_in_book` (`GET /epub/:bookId/info?fileId`, `GET /epub/:bookId/file/*`), `get_related_books`, `get_next_series_book` (`FindNextSeriesBookDto formatGroup=epub`).
- **Browse:** `list_series` (`ListSeriesDto`, including `completionStatus` and `author`; sorts `relevance|name|bookCount|lastAddedAt|readProgress`), `get_series_books` (`ListSeriesBooksDto`, `collapseLinked`), `list_authors` (`ListAuthorsDto`, including `hasPhoto`, `hasSortName`, `addedWithinDays` 1–365, `minBookCount`), `get_author`, `get_author_books` (`ListAuthorBooksDto`), `list_genres`, `get_genre` (`ListTaxonomyDto`; sorts `name|bookCount|readProgress|libraryCount|lastAddedAt`), `list_collections`, `get_collection`, `get_collection_books`, `list_smart_scopes`, `suggest_metadata` (all 8 `/metadata/:kind` routes, `SearchCatalogQueryDto q`), `list_custom_metadata_fields`, `list_libraries`.
- **Annotations:** `list_annotations` and `get_annotation_overview` (every `AnnotationHubQueryDto` field and enum), `list_annotated_books` (`AnnotationHubBooksQueryDto`), `get_annotations` (`AnnotationQueryDto`).
- **Reading state:** `get_bookmarks`, `get_reading_progress`, `list_reading_progress` (`ReadingProgressQueryDto`), `get_reading_sessions` (`ListBookReadingSessionsDto`, all sort fields), `get_reading_attempts`, `get_reading_history` (`ReadingHistoryQueryDto` `offset`/`limit`, outcomes `completed|skimmed|abandoned`, sorts `newest|oldest`), `get_reading_history_summary`, `get_reading_history_marks`, `list_currently_reading`.
- **Dashboard:** `get_dashboard_widget` (all 11 kinds are in v3.10.0 `WIDGET_TYPE`; the 5 unguarded GETs still lack `@RequireAppAttest`), `get_book_shelf` (`SCROLLER_TYPE` has the same 7 values; `limit` ≤ `DASHBOARD_SCROLLER_MAX_LIMIT` 50).
- **Statistics:** `get_library_stats`, `get_reading_stats`.
- **Media and external metadata:** `get_book_cover`, `get_author_image`, `search_author_metadata` (`ListAuthorMetadataDto`, `cache=refresh`).
- **Book requests:** `search_requestable_books` (`MetadataSearchDto`, `resultsPerProvider` ≤ 20; `CheckAvailabilityDto`), `list_my_book_requests` (`ListBookRequestsDto` views, statuses, media kinds and sort fields all match), `get_book_request`, `request_book` (`LookupMetadataDto`, `CreateBookRequestDto`).
- **Server:** `get_server_info`.
- **Personal writes:** `set_read_status` (`BulkSetStatusDto`; all 8 `READ_STATUSES`), `set_rating` (`BulkSetRatingDto` 1–5 or null), collection create, update, delete, add and remove (`CreateCollectionDto`, `UpdateCollectionDto` `icon` ≤ 100, `CollectionBooksDto`).
- **Admin metadata:** `update_book_metadata` (fields ⊂ `UpdateBookMetadataDto`; `?syncFileWrite`), `set_metadata_locks` (all 49 `BOOK_METADATA_LOCK_FIELDS`, identical list and order), `preview_metadata_refresh` and `refresh_book_metadata` (`?preview`), `bulk_edit_metadata` (identical to `BulkEditFieldsDto`'s 11 fields), `bulk_refresh_metadata` (`BulkRefreshMetadataDto ignoreCache`).
- **Admin Book Dock:** `get_book_dock_summary`, `list_book_dock_files` (`ListBookDockFilesDto`: statuses `pending|ready|error`, sorts, `dock` and `hold` with all 10 `BOOK_DOCK_HOLD_FILTERS`), `get_book_dock_file`, `get_library`, `update_book_dock_file` (`selectedMetadata` identical to `BookDockMetadataFieldsDto`'s 37 fields), `book_dock_apply_fetched`, `book_dock_retry_fetch`, `book_dock_set_target`, `book_dock_discard` (`fileIds` form of the `Bulk*Dto`s), `book_dock_control`, `book_dock_preview_finalize` and `book_dock_finalize` (`FinalizeBookDockDto`; `overrides` identical to `FinalizeOverrideDto { fileId, libraryId, folderId, targetFileName, joinBook }`).
- **Admin maintenance:** `scan_library`, `get_scan_history`, `refresh_library_covers`, `get_metadata_fetch_status`, `get_metadata_fetch_failures`, `metadata_fetch_control` (`TriggerBookMetadataFetchRunDto ignoreCache`), `get_missing_resources`, `write_metadata_to_files` (`?dryRun`).
- **Escape hatch:** `list_api_routes`, `api_get`, `api_write`, apart from §5.3.

### 5.5 Intentional subsets (not stale; upstream options not exposed)

| Tool                                     | Upstream accepts but the MCP doesn't send                                                                                                                                                                                  |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get_library_stats`, `get_reading_stats` | `libraryIds` (`StatisticsFilterQueryDto` / `UserStatisticsFilterQueryDto` on `/summary`); the chart tools take it, the summary tools don't                                                                                 |
| `get_annotations`                        | `readerFileId` (only `bookFileId` is exposed)                                                                                                                                                                              |
| `get_bookmarks`                          | `readerFileId` (`BookmarkQueryDto`); paging is local                                                                                                                                                                       |
| `get_next_series_book`                   | `includeDjvu`; `formatGroup` is fixed to `epub` by design                                                                                                                                                                  |
| `list_my_book_requests`                  | `includeDismissed`, `selfServe`, `groupPairs`                                                                                                                                                                              |
| `create_collection`, `update_collection` | `coverAspectRatio` (`COVER_ASPECT_RATIOS`), `syncToKobo`                                                                                                                                                                   |
| `get_book_cover`                         | `size=display`, `strict`, `t` (`CoverImageQueryDto`)                                                                                                                                                                       |
| `get_book_dock_file`                     | `?readAlong`                                                                                                                                                                                                               |
| `update_book_metadata`                   | 18 of `UpdateBookMetadataDto`'s fields. Provider IDs (`goodreadsId`, `hardcoverId`, …), `rating`, `communityRatings`, `customMetadata`, `comicMetadata`, `audioMetadata` and `externalProviderIds`/`Links` are not exposed |
| `book_dock_*` bulk tools                 | `selectAll`, `excludedIds`, filter-based selection (deliberately explicit IDs only)                                                                                                                                        |
| `list_genres`                            | `size` up to 200 (`TAXONOMY_PAGE_MAX_SIZE`); MCP caps at 100                                                                                                                                                               |
| `get_reading_history`                    | `limit` up to 200 (`READING_HISTORY_PAGE_SIZE_MAX`); MCP caps `pageSize` at 100                                                                                                                                            |

**Known limitation, already documented in README "API key" and `docs/api/dashboard.md`:** `list_currently_reading`, the batch kinds of `get_dashboard_widget` (`POST /dashboard/widgets/batch`), `search_requestable_books` (`POST /book-requests/availability`), `preview_metadata_refresh` and `book_dock_preview_finalize` are read operations, but their POST routes lack `@KeyReadSafe`. A **read** API key, which is BookOrbit's default access level, therefore gets 403 `API_KEY_READ_ONLY` on them.

## 6. Escape-hatch practical limits

- **Admin-gated.** `list_api_routes`, `api_get` and `api_write` exist only with `BOOKORBIT_ADMIN_TOOLS` on. In the default configuration, 865 of 987 routes are unreachable.
- **Write labelling.** Every escape-hatch write is a `WRITE:`, destructive, admin-annotated call, even for personal low-risk changes such as adding a note to a highlight.
- **Bodiless read-safe POSTs.** `api_get` never sends a body (§4 P3), so the 18 `readKeySafe` POSTs need `api_write`.
- **Binary responses.** `readResponseBody()` reads `res.text()`, so the 26 binary GET routes reachable via `api_get` come back text-decoded and unusable. Examples are `/books/files/:fileId/download`, `/books/files/:fileId/serve`, `/cbz/files/:fileId/pages/:pageIndex`, `/opds/:bookId/download`, `/fonts/:id/file` and `/watch-downloads/files/:fileId`. Use `get_book_cover`/`get_author_image` for images.
- **SSE responses.** These time out after 30 s (§3.1).
- **Read API keys.** A read key makes `api_write` and every non-`readKeySafe` POST fail with `API_KEY_READ_ONLY`.

## 7. Coverage by area

| Area (first path segment)   |  Routes | Dedicated | Client infra | Escape hatch only | Zero coverage |
| --------------------------- | ------: | --------: | -----------: | ----------------: | ------------: |
| `/books`                    |     112 |        21 |            0 |                85 |             6 |
| `/admin`                    |      81 |         0 |            0 |                60 |            21 |
| `/koreader`                 |      60 |         0 |            0 |                60 |             0 |
| `/email`                    |      42 |         0 |            0 |                42 |             0 |
| `/book-dock`                |      33 |        14 |            0 |                19 |             0 |
| `/authors`                  |      31 |         6 |            0 |                24 |             1 |
| `/users`                    |      31 |         0 |            0 |                23 |             8 |
| `/app-settings`             |      26 |         0 |            0 |                26 |             0 |
| `/auth`                     |      25 |         1 |            2 |                 0 |            22 |
| `/libraries`                |      25 |         5 |            0 |                20 |             0 |
| `/user-statistics`          |      25 |        17 |            0 |                 1 |             7 |
| `/tts`                      |      21 |         0 |            0 |                20 |             1 |
| `/book-requests`            |      20 |         6 |            0 |                14 |             0 |
| `/statistics`               |      20 |        20 |            0 |                 0 |             0 |
| `/migration`                |      19 |         0 |            0 |                19 |             0 |
| `/storygraph`               |      18 |         0 |            0 |                17 |             1 |
| `/user-preferences`         |      18 |         0 |            0 |                16 |             2 |
| `/dashboard`                |      17 |         7 |            0 |                 1 |             9 |
| `/hardcover`                |      17 |         0 |            0 |                16 |             1 |
| `/book-metadata-fetch`      |      16 |         8 |            0 |                 8 |             0 |
| `/entity-manager`           |      13 |         0 |            0 |                13 |             0 |
| `/kobo`                     |      13 |         0 |            0 |                13 |             0 |
| `/opds`                     |      13 |         0 |            0 |                13 |             0 |
| `/book-request-fulfilment`  |      12 |         0 |            0 |                12 |             0 |
| `/collections`              |      12 |         8 |            0 |                 4 |             0 |
| `/mobile`                   |      11 |         0 |            0 |                 0 |            11 |
| `/custom-icons`             |      10 |         0 |            0 |                10 |             0 |
| `/metadata-preferences`     |      10 |         0 |            0 |                10 |             0 |
| `/read-aloud-jobs`          |      10 |         0 |            0 |                10 |             0 |
| `/smart-scopes`             |      10 |         2 |            0 |                 7 |             1 |
| `/annotations`              |       9 |         3 |            0 |                 6 |             0 |
| `/audiobooks`               |       9 |         0 |            0 |                 9 |             0 |
| `/book-duplicates`          |       9 |         0 |            0 |                 9 |             0 |
| `/maintenance`              |       9 |         1 |            0 |                 8 |             0 |
| `/path`                     |       9 |         0 |            0 |                 9 |             0 |
| `/custom-metadata`          |       8 |         1 |            0 |                 7 |             0 |
| `/metadata`                 |       8 |         8 |            0 |                 0 |             0 |
| `/reader`                   |       8 |         0 |            0 |                 8 |             0 |
| `/api-keys`                 |       7 |         0 |            0 |                 0 |             7 |
| `/chapter-health`           |       7 |         0 |            0 |                 7 |             0 |
| `/fonts`                    |       7 |         0 |            0 |                 7 |             0 |
| `/server-fonts`             |       7 |         0 |            0 |                 7 |             0 |
| `/metadata-http-providers`  |       6 |         0 |            0 |                 6 |             0 |
| `/notebook`                 |       6 |         0 |            0 |                 1 |             5 |
| `/notifications`            |       6 |         0 |            0 |                 6 |             0 |
| `/uploads`                  |       6 |         0 |            0 |                 1 |             5 |
| `/achievements`             |       5 |         0 |            0 |                 3 |             2 |
| `/audit-log`                |       5 |         0 |            0 |                 5 |             0 |
| `/genres`                   |       5 |         4 |            0 |                 1 |             0 |
| `/scanner`                  |       5 |         3 |            0 |                 2 |             0 |
| `/tags`                     |       5 |         4 |            0 |                 1 |             0 |
| `/watch-downloads`          |       5 |         0 |            0 |                 3 |             2 |
| `/app-attest`               |       4 |         0 |            0 |                 0 |             4 |
| `/epub`                     |       4 |         2 |            0 |                 2 |             0 |
| `/metadata-cache`           |       4 |         0 |            0 |                 4 |             0 |
| `/metadata-fetch`           |       4 |         2 |            0 |                 2 |             0 |
| `/metadata-score`           |       4 |         0 |            0 |                 4 |             0 |
| `/opds-users`               |       4 |         0 |            0 |                 4 |             0 |
| `/reading-history`          |       4 |         3 |            0 |                 1 |             0 |
| `/reading-insights-sharing` |       4 |         0 |            0 |                 4 |             0 |
| `/account-activity`         |       3 |         0 |            0 |                 3 |             0 |
| `/djvu`                     |       3 |         0 |            0 |                 3 |             0 |
| `/jobs`                     |       3 |         0 |            0 |                 0 |             3 |
| `/reading-progress`         |       3 |         1 |            0 |                 2 |             0 |
| `/readwise`                 |       3 |         0 |            0 |                 3 |             0 |
| `/series`                   |       3 |         3 |            0 |                 0 |             0 |
| `/shared-reading-insights`  |       3 |         0 |            0 |                 3 |             0 |
| `/ai`                       |       2 |         0 |            0 |                 2 |             0 |
| `/cbz`                      |       2 |         0 |            0 |                 2 |             0 |
| `/app-info`                 |       1 |         1 |            0 |                 0 |             0 |
| `/browse-counts`            |       1 |         0 |            0 |                 1 |             0 |
| `/health`                   |       1 |         1 |            0 |                 0 |             0 |
| `/metadata-providers`       |       1 |         0 |            0 |                 1 |             0 |
| `/release-notes`            |       1 |         0 |            0 |                 1 |             0 |
| `/search`                   |       1 |         1 |            0 |                 0 |             0 |
| `/server-identity`          |       1 |         0 |            0 |                 1 |             0 |
| `/setup-overview`           |       1 |         0 |            0 |                 1 |             0 |
| **Total**                   | **987** |   **153** |        **2** |           **713** |       **119** |

## 8. Dedicated tool → route map

Gate `admin` means the tool is registered only with `BOOKORBIT_ADMIN_TOOLS` on. Kind follows the MCP `readOnlyHint` annotation.

| Tool                           | Gate    | Kind  | Route(s)                                                                                                                                                                                                                                          |
| ------------------------------ | ------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `search_books`                 | default | read  | `GET /books/search`                                                                                                                                                                                                                               |
| `get_book`                     | default | read  | `GET /books/:id`                                                                                                                                                                                                                                  |
| `list_chapters`                | default | read  | `GET /books/:id`<br>`GET /epub/:bookId/info`<br>`GET /auth/me`<br>`GET /epub/:bookId/file/*`                                                                                                                                                      |
| `get_chapter`                  | default | read  | `GET /books/:id`<br>`GET /epub/:bookId/info`<br>`GET /auth/me`<br>`GET /epub/:bookId/file/*`                                                                                                                                                      |
| `search_in_book`               | default | read  | `GET /books/:id`<br>`GET /epub/:bookId/info`<br>`GET /auth/me`<br>`GET /epub/:bookId/file/*`                                                                                                                                                      |
| `list_annotations`             | default | read  | `GET /annotations`                                                                                                                                                                                                                                |
| `list_annotated_books`         | default | read  | `GET /annotations/books`                                                                                                                                                                                                                          |
| `get_annotations`              | default | read  | `GET /books/:bookId/annotations`                                                                                                                                                                                                                  |
| `get_related_books`            | default | read  | `GET /books/:id/series-books`<br>`GET /books/:id/author-books`<br>`GET /books/:id/recommendations`                                                                                                                                                |
| `suggest_metadata`             | default | read  | `GET /metadata/authors`<br>`GET /metadata/series`<br>`GET /metadata/genres`<br>… 8 routes                                                                                                                                                         |
| `list_series`                  | default | read  | `GET /series`                                                                                                                                                                                                                                     |
| `get_series_books`             | default | read  | `GET /series/:seriesId/books`                                                                                                                                                                                                                     |
| `list_authors`                 | default | read  | `GET /authors`                                                                                                                                                                                                                                    |
| `get_author`                   | default | read  | `GET /authors/:id`                                                                                                                                                                                                                                |
| `get_author_books`             | default | read  | `GET /authors/:id/books`                                                                                                                                                                                                                          |
| `list_collections`             | default | read  | `GET /collections`                                                                                                                                                                                                                                |
| `get_collection_books`         | default | read  | `GET /collections/:id/books`                                                                                                                                                                                                                      |
| `list_smart_scopes`            | default | read  | `GET /smart-scopes`                                                                                                                                                                                                                               |
| `get_smart_scope_books`        | default | read  | `POST /smart-scopes/:id/books/query`                                                                                                                                                                                                              |
| `get_reading_progress`         | default | read  | `GET /books/:id/progress`<br>`GET /books/:id/audio-progress`                                                                                                                                                                                      |
| `list_currently_reading`       | default | read  | `POST /dashboard/widgets/batch`                                                                                                                                                                                                                   |
| `get_reading_sessions`         | default | read  | `GET /books/:bookId/sessions`                                                                                                                                                                                                                     |
| `get_library_stats`            | default | read  | `GET /statistics/summary`                                                                                                                                                                                                                         |
| `get_reading_stats`            | default | read  | `GET /user-statistics/summary`                                                                                                                                                                                                                    |
| `get_library_statistic`        | default | read  | `GET /statistics/books-added-over-time`<br>`GET /statistics/format-distribution`<br>`GET /statistics/format-share-over-time`<br>… 19 routes (one per `kind`)                                                                                      |
| `get_reading_statistic`        | default | read  | `GET /user-statistics/daily-reading`<br>`GET /user-statistics/reading-heatmap`<br>`GET /user-statistics/reading-pace`<br>… 16 routes (one per `kind`)                                                                                             |
| `list_libraries`               | default | read  | `GET /libraries`<br>`GET /libraries/:id/stats`                                                                                                                                                                                                    |
| `get_dashboard_widget`         | default | read  | `GET /dashboard/widgets/library-overview`<br>`GET /dashboard/widgets/neglected-gems`<br>`GET /dashboard/widgets/reading-dna`<br>`GET /dashboard/widgets/long-wait`<br>`GET /dashboard/widgets/diversity-score`<br>`POST /dashboard/widgets/batch` |
| `get_book_shelf`               | default | read  | `GET /dashboard/scrollers/:type`                                                                                                                                                                                                                  |
| `get_collection`               | default | read  | `GET /collections/:id`                                                                                                                                                                                                                            |
| `search_author_metadata`       | default | read  | `GET /authors/metadata/search`                                                                                                                                                                                                                    |
| `get_book_cover`               | default | read  | `GET /books/:id/cover`<br>`GET /books/:id/thumbnail`                                                                                                                                                                                              |
| `get_author_image`             | default | read  | `GET /authors/:id/image`<br>`GET /authors/:id/thumbnail`                                                                                                                                                                                          |
| `search_library`               | default | read  | `GET /search`                                                                                                                                                                                                                                     |
| `query_books`                  | default | read  | `POST /books/query`                                                                                                                                                                                                                               |
| `list_custom_metadata_fields`  | default | read  | `GET /custom-metadata/fields/active`                                                                                                                                                                                                              |
| `get_next_series_book`         | default | read  | `GET /series/:seriesId/books/:bookId/next`                                                                                                                                                                                                        |
| `get_annotation_overview`      | default | read  | `GET /annotations/overview`                                                                                                                                                                                                                       |
| `get_bookmarks`                | default | read  | `GET /books/:bookId/bookmarks`                                                                                                                                                                                                                    |
| `get_reading_attempts`         | default | read  | `GET /books/:bookId/reading-attempts`                                                                                                                                                                                                             |
| `get_reading_history`          | default | read  | `GET /reading-history`                                                                                                                                                                                                                            |
| `get_reading_history_summary`  | default | read  | `GET /reading-history/summary`                                                                                                                                                                                                                    |
| `get_reading_history_marks`    | default | read  | `GET /reading-history/:attemptId/marks`                                                                                                                                                                                                           |
| `list_reading_progress`        | default | read  | `GET /reading-progress`                                                                                                                                                                                                                           |
| `list_genres`                  | default | read  | `GET /genres`<br>`GET /tags`                                                                                                                                                                                                                      |
| `get_genre`                    | default | read  | `GET /genres/:id`<br>`GET /genres/:id/similar`<br>`GET /tags/:id`<br>`GET /tags/:id/similar`                                                                                                                                                      |
| `get_genre_books`              | default | read  | `POST /genres/:id/books/query`<br>`POST /tags/:id/books/query`                                                                                                                                                                                    |
| `get_library_facets`           | default | read  | `POST /libraries/:id/books/facets`                                                                                                                                                                                                                |
| `search_requestable_books`     | default | read  | `GET /book-requests/default-destinations`<br>`POST /book-requests/availability`<br>`GET /metadata-fetch/stream (SSE; not in catalog)`                                                                                                             |
| `list_my_book_requests`        | default | read  | `GET /book-requests`<br>`GET /book-requests/view-counts`                                                                                                                                                                                          |
| `get_book_request`             | default | read  | `GET /book-requests/:id`                                                                                                                                                                                                                          |
| `request_book`                 | default | WRITE | `GET /metadata-fetch/lookup`<br>`POST /book-requests`                                                                                                                                                                                             |
| `get_server_info`              | default | read  | `GET /health`<br>`GET /app-info`<br>`GET /auth/me`                                                                                                                                                                                                |
| `set_read_status`              | default | WRITE | `POST /books/bulk-set-status`                                                                                                                                                                                                                     |
| `set_rating`                   | default | WRITE | `POST /books/bulk-set-rating`                                                                                                                                                                                                                     |
| `create_collection`            | default | WRITE | `POST /collections`                                                                                                                                                                                                                               |
| `update_collection`            | default | WRITE | `PATCH /collections/:id`                                                                                                                                                                                                                          |
| `delete_collection`            | default | WRITE | `DELETE /collections/:id`                                                                                                                                                                                                                         |
| `add_books_to_collection`      | default | WRITE | `POST /collections/:id/books`                                                                                                                                                                                                                     |
| `remove_books_from_collection` | default | WRITE | `DELETE /collections/:id/books`                                                                                                                                                                                                                   |
| `update_book_metadata`         | admin   | WRITE | `PATCH /books/:id/metadata`                                                                                                                                                                                                                       |
| `set_metadata_locks`           | admin   | WRITE | `PATCH /books/:id/metadata-locks`                                                                                                                                                                                                                 |
| `preview_metadata_refresh`     | admin   | read  | `POST /books/:id/refresh-metadata`                                                                                                                                                                                                                |
| `refresh_book_metadata`        | admin   | WRITE | `POST /books/:id/refresh-metadata`                                                                                                                                                                                                                |
| `bulk_edit_metadata`           | admin   | WRITE | `POST /books/bulk-edit-metadata`                                                                                                                                                                                                                  |
| `bulk_refresh_metadata`        | admin   | WRITE | `POST /books/bulk-refresh-metadata`                                                                                                                                                                                                               |
| `get_book_dock_summary`        | admin   | read  | `GET /book-dock/summary`<br>`GET /book-dock/statistics`                                                                                                                                                                                           |
| `list_book_dock_files`         | admin   | read  | `GET /book-dock/files`                                                                                                                                                                                                                            |
| `get_book_dock_file`           | admin   | read  | `GET /book-dock/files/:id`                                                                                                                                                                                                                        |
| `get_library`                  | admin   | read  | `GET /libraries/:id`                                                                                                                                                                                                                              |
| `update_book_dock_file`        | admin   | WRITE | `PATCH /book-dock/files/:id`                                                                                                                                                                                                                      |
| `book_dock_apply_fetched`      | admin   | WRITE | `POST /book-dock/files/apply-fetched`                                                                                                                                                                                                             |
| `book_dock_retry_fetch`        | admin   | WRITE | `POST /book-dock/files/retry-fetch`                                                                                                                                                                                                               |
| `book_dock_set_target`         | admin   | WRITE | `POST /book-dock/files/set-target`                                                                                                                                                                                                                |
| `book_dock_discard`            | admin   | WRITE | `POST /book-dock/files/discard`                                                                                                                                                                                                                   |
| `book_dock_control`            | admin   | WRITE | `POST /book-dock/pause`<br>`POST /book-dock/resume`<br>`POST /book-dock/rescan`                                                                                                                                                                   |
| `book_dock_preview_finalize`   | admin   | read  | `POST /book-dock/finalize/preview`                                                                                                                                                                                                                |
| `book_dock_finalize`           | admin   | WRITE | `POST /book-dock/finalize`                                                                                                                                                                                                                        |
| `scan_library`                 | admin   | WRITE | `POST /scanner/libraries/:id/scan`                                                                                                                                                                                                                |
| `get_scan_history`             | admin   | read  | `GET /scanner/libraries/:id/scan-history`                                                                                                                                                                                                         |
| `refresh_library_covers`       | admin   | WRITE | `POST /scanner/libraries/:id/refresh-covers`                                                                                                                                                                                                      |
| `get_metadata_fetch_status`    | admin   | read  | `GET /book-metadata-fetch/status`                                                                                                                                                                                                                 |
| `get_metadata_fetch_failures`  | admin   | read  | `GET /book-metadata-fetch/failed`                                                                                                                                                                                                                 |
| `metadata_fetch_control`       | admin   | WRITE | `POST /book-metadata-fetch/run`<br>`POST /book-metadata-fetch/run/:libraryId`<br>`POST /book-metadata-fetch/pause`<br>`POST /book-metadata-fetch/resume`<br>`POST /book-metadata-fetch/cancel`<br>`POST /book-metadata-fetch/retry-failed`        |
| `get_missing_resources`        | admin   | read  | `GET /maintenance/missing-resources`                                                                                                                                                                                                              |
| `write_metadata_to_files`      | admin   | WRITE | `POST /libraries/:id/write-metadata-to-files`                                                                                                                                                                                                     |
| `list_api_routes`              | admin   | read  | `(none: in-memory catalog search)`                                                                                                                                                                                                                |
| `api_get`                      | admin   | read  | `any GET, or read-safe POST without a body`                                                                                                                                                                                                       |
| `api_write`                    | admin   | WRITE | `any POST/PUT/PATCH/DELETE not refused by checkPath`                                                                                                                                                                                              |

## Appendix A. Every route and its coverage

All 983 catalog routes, plus the 4 `@Sse` routes the catalog is missing (§3.1), grouped by first path segment and sorted by path. Row numbers run across the whole appendix. RKS = `readKeySafe`. Key-forbidden = `apiKeyForbidden`, split into App Attest and interactive-only from the v3.10.0 decorators. Coverage codes are defined in §2.

### `/account-activity`

| #   | Method | Path                        | Handler                              | Permissions        | RKS | Key-forbidden | Coverage  | Tool(s) / notes |
| --- | ------ | --------------------------- | ------------------------------------ | ------------------ | --- | ------------- | --------- | --------------- |
| 1   | GET    | `/account-activity`         | AccountActivityController.list       | view_user_activity |     |               | HATCH-GET |                 |
| 2   | GET    | `/account-activity/:userId` | AccountActivityController.getDetail  | view_user_activity |     |               | HATCH-GET |                 |
| 3   | GET    | `/account-activity/summary` | AccountActivityController.getSummary | view_user_activity |     |               | HATCH-GET |                 |

### `/achievements`

| #   | Method | Path                                              | Handler                                      | Permissions | RKS | Key-forbidden | Coverage        | Tool(s) / notes |
| --- | ------ | ------------------------------------------------- | -------------------------------------------- | ----------- | --- | ------------- | --------------- | --------------- |
| 4   | GET    | `/achievements`                                   | AchievementController.getCatalogue           | —           |     |               | HATCH-GET       |                 |
| 5   | POST   | `/achievements/admin/backfill`                    | AchievementController.backfill               | —           |     |               | HATCH-WRITE     |                 |
| 6   | POST   | `/achievements/celebrations/:claimId/acknowledge` | AchievementController.acknowledgeCelebration | —           |     | App Attest    | **NONE-ATTEST** |                 |
| 7   | POST   | `/achievements/celebrations/claim`                | AchievementController.claimCelebration       | —           |     | App Attest    | **NONE-ATTEST** |                 |
| 8   | GET    | `/achievements/hints`                             | AchievementController.getHints               | —           |     |               | HATCH-GET       |                 |

### `/admin`

| #   | Method | Path                                                          | Handler                                        | Permissions          | RKS | Key-forbidden | Coverage             | Tool(s) / notes                                |
| --- | ------ | ------------------------------------------------------------- | ---------------------------------------------- | -------------------- | --- | ------------- | -------------------- | ---------------------------------------------- |
| 9   | GET    | `/admin/ai`                                                   | AiAdminController.overview                     | manage_app_settings  |     | interactive   | **NONE-INTERACTIVE** |                                                |
| 10  | GET    | `/admin/ai/connections`                                       | AiAdminController.listConnections              | manage_app_settings  |     | interactive   | **NONE-INTERACTIVE** |                                                |
| 11  | POST   | `/admin/ai/connections`                                       | AiAdminController.createConnection             | manage_app_settings  |     | interactive   | **NONE-INTERACTIVE** |                                                |
| 12  | DELETE | `/admin/ai/connections/:id`                                   | AiAdminController.deleteConnection             | manage_app_settings  |     | interactive   | **NONE-INTERACTIVE** |                                                |
| 13  | PATCH  | `/admin/ai/connections/:id`                                   | AiAdminController.updateConnection             | manage_app_settings  |     | interactive   | **NONE-INTERACTIVE** |                                                |
| 14  | GET    | `/admin/ai/connections/:id/models`                            | AiAdminController.listModels                   | manage_app_settings  |     | interactive   | **NONE-INTERACTIVE** |                                                |
| 15  | POST   | `/admin/ai/connections/:id/test`                              | AiAdminController.testSaved                    | manage_app_settings  |     | interactive   | **NONE-INTERACTIVE** |                                                |
| 16  | POST   | `/admin/ai/connections/test`                                  | AiAdminController.testDraft                    | manage_app_settings  |     | interactive   | **NONE-INTERACTIVE** |                                                |
| 17  | GET    | `/admin/ai/features/story-guides`                             | StoryGuidesAdminController.summary             | manage_app_settings  |     | interactive   | **NONE-INTERACTIVE** |                                                |
| 18  | POST   | `/admin/ai/features/story-guides/delete-all`                  | StoryGuidesAdminController.deleteAll           | manage_app_settings  |     | interactive   | **NONE-INTERACTIVE** |                                                |
| 19  | GET    | `/admin/ai/features/story-guides/guides`                      | StoryGuidesAdminController.guides              | manage_app_settings  |     | interactive   | **NONE-INTERACTIVE** |                                                |
| 20  | GET    | `/admin/ai/features/story-guides/history`                     | StoryGuidesAdminController.history             | manage_app_settings  |     | interactive   | **NONE-INTERACTIVE** |                                                |
| 21  | GET    | `/admin/ai/features/story-guides/speeds`                      | StoryGuidesAdminController.speeds              | manage_app_settings  |     | interactive   | **NONE-INTERACTIVE** |                                                |
| 22  | POST   | `/admin/ai/features/story-guides/speeds/reset`                | StoryGuidesAdminController.resetSpeed          | manage_app_settings  |     | interactive   | **NONE-INTERACTIVE** |                                                |
| 23  | GET    | `/admin/ai/settings`                                          | AiAdminController.getSettings                  | manage_app_settings  |     | interactive   | **NONE-INTERACTIVE** |                                                |
| 24  | PUT    | `/admin/ai/settings/budget`                                   | AiAdminController.updateBudget                 | manage_app_settings  |     | interactive   | **NONE-INTERACTIVE** |                                                |
| 25  | PUT    | `/admin/ai/settings/features/:feature`                        | AiAdminController.updateFeature                | manage_app_settings  |     | interactive   | **NONE-INTERACTIVE** |                                                |
| 26  | PUT    | `/admin/ai/settings/slots`                                    | AiAdminController.updateSlots                  | manage_app_settings  |     | interactive   | **NONE-INTERACTIVE** |                                                |
| 27  | POST   | `/admin/ai/try`                                               | AiAdminController.tryIt                        | manage_app_settings  |     | interactive   | **NONE-INTERACTIVE** |                                                |
| 28  | GET    | `/admin/ai/usage`                                             | AiAdminController.usage                        | manage_app_settings  |     | interactive   | **NONE-INTERACTIVE** |                                                |
| 29  | GET    | `/admin/ai/usage.csv`                                         | AiAdminController.usageCsv                     | manage_app_settings  |     | interactive   | **NONE-INTERACTIVE** |                                                |
| 30  | GET    | `/admin/book-request-automation`                              | BookRequestAutomationController.get            | manage_app_settings  |     |               | HATCH-GET            |                                                |
| 31  | PUT    | `/admin/book-request-automation`                              | BookRequestAutomationController.update         | manage_app_settings  |     |               | HATCH-WRITE          |                                                |
| 32  | GET    | `/admin/book-requests`                                        | BookRequestAdminController.listAll             | manage_book_requests |     |               | HATCH-GET            |                                                |
| 33  | DELETE | `/admin/book-requests/:id`                                    | BookRequestAdminController.remove              | manage_book_requests |     |               | HATCH-WRITE          |                                                |
| 34  | POST   | `/admin/book-requests/:id/approve`                            | BookRequestAdminController.approve             | manage_book_requests |     |               | HATCH-WRITE          |                                                |
| 35  | GET    | `/admin/book-requests/:id/attempts`                           | BookRequestAdminController.attempts            | manage_book_requests |     |               | HATCH-GET            |                                                |
| 36  | POST   | `/admin/book-requests/:id/discard-import`                     | BookRequestAdminController.discardImport       | manage_book_requests |     |               | HATCH-WRITE          |                                                |
| 37  | POST   | `/admin/book-requests/:id/downloads/:downloadId/remove`       | BookRequestAdminController.removeDownload      | manage_book_requests |     |               | HATCH-WRITE          |                                                |
| 38  | POST   | `/admin/book-requests/:id/downloads/:downloadId/select-unit`  | BookRequestAdminController.selectReleaseUnit   | manage_book_requests |     |               | HATCH-WRITE          |                                                |
| 39  | POST   | `/admin/book-requests/:id/force-file`                         | BookRequestAdminController.forceFile           | manage_book_requests |     |               | HATCH-WRITE          |                                                |
| 40  | POST   | `/admin/book-requests/:id/fulfill`                            | BookRequestAdminController.fulfill             | manage_book_requests |     |               | HATCH-WRITE          |                                                |
| 41  | POST   | `/admin/book-requests/:id/grab`                               | BookRequestAdminController.grab                | manage_book_requests |     |               | HATCH-WRITE          |                                                |
| 42  | POST   | `/admin/book-requests/:id/reject`                             | BookRequestAdminController.reject              | manage_book_requests |     |               | HATCH-WRITE          |                                                |
| 43  | GET    | `/admin/book-requests/:id/releases`                           | BookRequestAdminController.listReleases        | manage_book_requests |     |               | HATCH-GET            |                                                |
| 44  | POST   | `/admin/book-requests/:id/releases/inspect`                   | BookRequestAdminController.inspectRelease      | manage_book_requests |     |               | HATCH-WRITE          |                                                |
| 45  | POST   | `/admin/book-requests/:id/releases/search`                    | BookRequestAdminController.searchReleases      | manage_book_requests |     |               | HATCH-WRITE          |                                                |
| 46  | GET    | `/admin/book-requests/:id/review`                             | BookRequestAdminController.getReview           | manage_book_requests |     |               | HATCH-GET            |                                                |
| 47  | GET    | `/admin/book-requests/:id/review/cover`                       | BookRequestAdminController.getReviewCover      | manage_book_requests |     |               | HATCH-GET            | binary body: `api_get` returns it text-decoded |
| 48  | GET    | `/admin/book-requests/:id/seed`                               | BookRequestAdminController.seedStatus          | manage_book_requests |     |               | HATCH-GET            |                                                |
| 49  | POST   | `/admin/book-requests/approve`                                | BookRequestAdminController.approveMany         | manage_book_requests |     |               | HATCH-WRITE          |                                                |
| 50  | POST   | `/admin/book-requests/delete`                                 | BookRequestAdminController.removeMany          | manage_book_requests |     |               | HATCH-WRITE          |                                                |
| 51  | GET    | `/admin/book-requests/download-clients`                       | BookRequestAdminController.listDownloadClients | manage_book_requests |     |               | HATCH-GET            |                                                |
| 52  | POST   | `/admin/book-requests/reject`                                 | BookRequestAdminController.rejectMany          | manage_book_requests |     |               | HATCH-WRITE          |                                                |
| 53  | GET    | `/admin/book-requests/requesters`                             | BookRequestAdminController.listRequesters      | manage_book_requests |     |               | HATCH-GET            |                                                |
| 54  | GET    | `/admin/book-requests/selection`                              | BookRequestAdminController.getSelection        | manage_book_requests |     |               | HATCH-GET            |                                                |
| 55  | GET    | `/admin/book-requests/view-counts`                            | BookRequestAdminController.getViewCounts       | manage_book_requests |     |               | HATCH-GET            |                                                |
| 56  | GET    | `/admin/download-clients`                                     | DownloadClientController.findAll               | manage_app_settings  |     |               | HATCH-GET            |                                                |
| 57  | POST   | `/admin/download-clients`                                     | DownloadClientController.create                | manage_app_settings  |     |               | HATCH-WRITE          |                                                |
| 58  | DELETE | `/admin/download-clients/:id`                                 | DownloadClientController.remove                | manage_app_settings  |     |               | HATCH-WRITE          |                                                |
| 59  | GET    | `/admin/download-clients/:id`                                 | DownloadClientController.findOne               | manage_app_settings  |     |               | HATCH-GET            |                                                |
| 60  | PUT    | `/admin/download-clients/:id`                                 | DownloadClientController.update                | manage_app_settings  |     |               | HATCH-WRITE          |                                                |
| 61  | GET    | `/admin/download-clients/:id/reconciliation`                  | DownloadClientController.reconcile             | manage_app_settings  |     |               | HATCH-GET            |                                                |
| 62  | DELETE | `/admin/download-clients/:id/reconciliation/:clientKey`       | DownloadClientController.removeOrphan          | manage_app_settings  |     |               | HATCH-WRITE          |                                                |
| 63  | POST   | `/admin/download-clients/:id/reconciliation/:clientKey/adopt` | DownloadClientController.adopt                 | manage_app_settings  |     |               | HATCH-WRITE          |                                                |
| 64  | POST   | `/admin/download-clients/:id/test`                            | DownloadClientController.test                  | manage_app_settings  |     |               | HATCH-WRITE          |                                                |
| 65  | POST   | `/admin/download-clients/:id/test-path-mapping`               | DownloadClientController.testPathMapping       | manage_app_settings  |     |               | HATCH-WRITE          |                                                |
| 66  | POST   | `/admin/download-clients/validate`                            | DownloadClientController.validate              | manage_app_settings  |     |               | HATCH-WRITE          |                                                |
| 67  | GET    | `/admin/request-indexer-managers`                             | IndexerManagerController.findAll               | manage_app_settings  |     |               | HATCH-GET            |                                                |
| 68  | POST   | `/admin/request-indexer-managers`                             | IndexerManagerController.create                | manage_app_settings  |     |               | HATCH-WRITE          |                                                |
| 69  | DELETE | `/admin/request-indexer-managers/:id`                         | IndexerManagerController.remove                | manage_app_settings  |     |               | HATCH-WRITE          |                                                |
| 70  | GET    | `/admin/request-indexer-managers/:id`                         | IndexerManagerController.findOne               | manage_app_settings  |     |               | HATCH-GET            |                                                |
| 71  | PUT    | `/admin/request-indexer-managers/:id`                         | IndexerManagerController.update                | manage_app_settings  |     |               | HATCH-WRITE          |                                                |
| 72  | PUT    | `/admin/request-indexer-managers/:id/sources/:sourceId`       | IndexerManagerController.updateSource          | manage_app_settings  |     |               | HATCH-WRITE          |                                                |
| 73  | POST   | `/admin/request-indexer-managers/:id/sync`                    | IndexerManagerController.sync                  | manage_app_settings  |     |               | HATCH-WRITE          |                                                |
| 74  | POST   | `/admin/request-indexer-managers/:id/test`                    | IndexerManagerController.test                  | manage_app_settings  |     |               | HATCH-WRITE          |                                                |
| 75  | GET    | `/admin/request-indexers`                                     | IndexerController.findAll                      | manage_app_settings  |     |               | HATCH-GET            |                                                |
| 76  | POST   | `/admin/request-indexers`                                     | IndexerController.create                       | manage_app_settings  |     |               | HATCH-WRITE          |                                                |
| 77  | DELETE | `/admin/request-indexers/:id`                                 | IndexerController.remove                       | manage_app_settings  |     |               | HATCH-WRITE          |                                                |
| 78  | GET    | `/admin/request-indexers/:id`                                 | IndexerController.findOne                      | manage_app_settings  |     |               | HATCH-GET            |                                                |
| 79  | PUT    | `/admin/request-indexers/:id`                                 | IndexerController.update                       | manage_app_settings  |     |               | HATCH-WRITE          |                                                |
| 80  | POST   | `/admin/request-indexers/:id/test`                            | IndexerController.test                         | manage_app_settings  |     |               | HATCH-WRITE          |                                                |
| 81  | GET    | `/admin/request-indexers/adapters`                            | IndexerController.listAdapters                 | manage_app_settings  |     |               | HATCH-GET            |                                                |
| 82  | POST   | `/admin/request-indexers/plugins`                             | IndexerController.installPlugin                | manage_app_settings  |     |               | HATCH-WRITE          |                                                |
| 83  | DELETE | `/admin/request-indexers/plugins/:type`                       | IndexerController.removePlugin                 | manage_app_settings  |     |               | HATCH-WRITE          |                                                |
| 84  | PUT    | `/admin/request-indexers/plugins/:type/auto-update`           | IndexerController.setPluginAutomaticUpdate     | manage_app_settings  |     |               | HATCH-WRITE          |                                                |
| 85  | POST   | `/admin/request-indexers/plugins/:type/update`                | IndexerController.installPluginUpdate          | manage_app_settings  |     |               | HATCH-WRITE          |                                                |
| 86  | POST   | `/admin/request-indexers/plugins/:type/update/inspect`        | IndexerController.inspectPluginUpdate          | manage_app_settings  |     |               | HATCH-WRITE          |                                                |
| 87  | POST   | `/admin/request-indexers/plugins/inspect`                     | IndexerController.inspectPlugin                | manage_app_settings  |     |               | HATCH-WRITE          |                                                |
| 88  | GET    | `/admin/request-indexers/plugins/updates`                     | IndexerController.listPluginUpdates            | manage_app_settings  |     |               | HATCH-GET            |                                                |
| 89  | POST   | `/admin/request-indexers/plugins/updates/check`               | IndexerController.checkPluginUpdates           | manage_app_settings  |     |               | HATCH-WRITE          |                                                |

### `/ai`

| #   | Method | Path               | Handler               | Permissions | RKS | Key-forbidden | Coverage    | Tool(s) / notes |
| --- | ------ | ------------------ | --------------------- | ----------- | --- | ------------- | ----------- | --------------- |
| 90  | GET    | `/ai/jobs`         | AiJobsController.list | —           |     |               | HATCH-GET   |                 |
| 91  | POST   | `/ai/jobs/actions` | AiJobsController.act  | —           |     |               | HATCH-WRITE |                 |

### `/annotations`

| #   | Method | Path                                         | Handler                               | Permissions | RKS | Key-forbidden | Coverage    | Tool(s) / notes           |
| --- | ------ | -------------------------------------------- | ------------------------------------- | ----------- | --- | ------------- | ----------- | ------------------------- |
| 92  | GET    | `/annotations`                               | AnnotationHubController.list          | —           |     |               | DEDICATED   | `list_annotations`        |
| 93  | DELETE | `/annotations/:annotationId`                 | AnnotationHubController.purge         | —           |     |               | HATCH-WRITE |                           |
| 94  | POST   | `/annotations/:annotationId/positions/retry` | AnnotationHubController.retryPosition | —           |     |               | HATCH-WRITE |                           |
| 95  | POST   | `/annotations/:annotationId/restore`         | AnnotationHubController.restore       | —           |     |               | HATCH-WRITE |                           |
| 96  | GET    | `/annotations/:annotationId/sync-detail`     | AnnotationHubController.syncDetail    | —           |     |               | HATCH-GET   |                           |
| 97  | GET    | `/annotations/books`                         | AnnotationHubController.listBooks     | —           |     |               | DEDICATED   | `list_annotated_books`    |
| 98  | POST   | `/annotations/bulk`                          | AnnotationHubController.bulk          | —           |     |               | HATCH-WRITE |                           |
| 99  | GET    | `/annotations/export`                        | AnnotationHubController.export        | —           |     |               | HATCH-GET   |                           |
| 100 | GET    | `/annotations/overview`                      | AnnotationHubController.overview      | —           |     |               | DEDICATED   | `get_annotation_overview` |

### `/api-keys`

| #   | Method | Path                       | Handler                     | Permissions | RKS | Key-forbidden | Coverage             | Tool(s) / notes |
| --- | ------ | -------------------------- | --------------------------- | ----------- | --- | ------------- | -------------------- | --------------- |
| 101 | DELETE | `/api-keys`                | ApiKeyController.revokeAll  | —           |     | interactive   | **NONE-INTERACTIVE** |                 |
| 102 | GET    | `/api-keys`                | ApiKeyController.list       | —           |     | interactive   | **NONE-INTERACTIVE** |                 |
| 103 | POST   | `/api-keys`                | ApiKeyController.create     | api_keys    |     | interactive   | **NONE-INTERACTIVE** |                 |
| 104 | DELETE | `/api-keys/:id`            | ApiKeyController.revoke     | —           |     | interactive   | **NONE-INTERACTIVE** |                 |
| 105 | PATCH  | `/api-keys/:id`            | ApiKeyController.rename     | —           |     | interactive   | **NONE-INTERACTIVE** |                 |
| 106 | POST   | `/api-keys/:id/regenerate` | ApiKeyController.regenerate | api_keys    |     | interactive   | **NONE-INTERACTIVE** |                 |
| 107 | GET    | `/api-keys/settings`       | ApiKeyController.settings   | —           |     | interactive   | **NONE-INTERACTIVE** |                 |

### `/app-attest`

| #   | Method | Path                       | Handler                                | Permissions | RKS | Key-forbidden | Coverage             | Tool(s) / notes |
| --- | ------ | -------------------------- | -------------------------------------- | ----------- | --- | ------------- | -------------------- | --------------- |
| 108 | POST   | `/app-attest/android-keys` | AppAttestController.registerAndroidKey | —           |     | interactive   | **NONE-INTERACTIVE** |                 |
| 109 | POST   | `/app-attest/challenges`   | AppAttestController.createChallenge    | —           |     | interactive   | **NONE-INTERACTIVE** |                 |
| 110 | GET    | `/app-attest/keys`         | AppAttestController.listKeys           | —           |     | interactive   | **NONE-INTERACTIVE** |                 |
| 111 | POST   | `/app-attest/keys`         | AppAttestController.registerKey        | —           |     | interactive   | **NONE-INTERACTIVE** |                 |

### `/app-info`

| #   | Method | Path        | Handler                      | Permissions | RKS | Key-forbidden | Coverage  | Tool(s) / notes   |
| --- | ------ | ----------- | ---------------------------- | ----------- | --- | ------------- | --------- | ----------------- |
| 112 | GET    | `/app-info` | AppInfoController.getAppInfo | —           |     |               | DEDICATED | `get_server_info` |

### `/app-settings`

| #   | Method | Path                                                    | Handler                                                | Permissions         | RKS | Key-forbidden | Coverage    | Tool(s) / notes |
| --- | ------ | ------------------------------------------------------- | ------------------------------------------------------ | ------------------- | --- | ------------- | ----------- | --------------- |
| 113 | GET    | `/app-settings`                                         | AppSettingsController.listSettings                     | manage_app_settings |     |               | HATCH-GET   |                 |
| 114 | PATCH  | `/app-settings/:key`                                    | AppSettingsController.update                           | manage_app_settings |     |               | HATCH-WRITE |                 |
| 115 | GET    | `/app-settings/api-keys`                                | AppSettingsController.getApiKeySettings                | manage_app_settings |     |               | HATCH-GET   |                 |
| 116 | PUT    | `/app-settings/api-keys`                                | AppSettingsController.updateApiKeySettings             | manage_app_settings |     |               | HATCH-WRITE |                 |
| 117 | GET    | `/app-settings/cross-platform-path-sanitization`        | AppSettingsController.getCrossPlatformPathSanitization | manage_app_settings |     |               | HATCH-GET   |                 |
| 118 | PUT    | `/app-settings/cross-platform-path-sanitization`        | AppSettingsController.setCrossPlatformPathSanitization | manage_app_settings |     |               | HATCH-WRITE |                 |
| 119 | GET    | `/app-settings/default-library-access`                  | AppSettingsController.getDefaultLibraryAccess          | manage_users        |     |               | HATCH-GET   |                 |
| 120 | PUT    | `/app-settings/default-library-access`                  | AppSettingsController.setDefaultLibraryAccess          | manage_users        |     |               | HATCH-WRITE |                 |
| 121 | GET    | `/app-settings/download-pattern`                        | AppSettingsController.getDownloadPattern               | manage_app_settings |     |               | HATCH-GET   |                 |
| 122 | PUT    | `/app-settings/download-pattern`                        | AppSettingsController.setDownloadPattern               | manage_app_settings |     |               | HATCH-WRITE |                 |
| 123 | GET    | `/app-settings/oidc/providers`                          | AppSettingsController.listOidcProviders                | manage_app_settings |     |               | HATCH-GET   |                 |
| 124 | POST   | `/app-settings/oidc/providers`                          | AppSettingsController.createOidcProvider               | manage_app_settings |     |               | HATCH-WRITE |                 |
| 125 | DELETE | `/app-settings/oidc/providers/:slug`                    | AppSettingsController.deleteOidcProvider               | manage_app_settings |     |               | HATCH-WRITE |                 |
| 126 | GET    | `/app-settings/oidc/providers/:slug`                    | AppSettingsController.getOidcProvider                  | manage_app_settings |     |               | HATCH-GET   |                 |
| 127 | PUT    | `/app-settings/oidc/providers/:slug`                    | AppSettingsController.updateOidcProvider               | manage_app_settings |     |               | HATCH-WRITE |                 |
| 128 | GET    | `/app-settings/oidc/providers/:slug/group-mappings`     | AppSettingsController.listProviderGroupMappings        | manage_app_settings |     |               | HATCH-GET   |                 |
| 129 | POST   | `/app-settings/oidc/providers/:slug/group-mappings`     | AppSettingsController.createProviderGroupMapping       | manage_app_settings |     |               | HATCH-WRITE |                 |
| 130 | DELETE | `/app-settings/oidc/providers/:slug/group-mappings/:id` | AppSettingsController.deleteProviderGroupMapping       | manage_app_settings |     |               | HATCH-WRITE |                 |
| 131 | PUT    | `/app-settings/oidc/providers/:slug/group-mappings/:id` | AppSettingsController.updateProviderGroupMapping       | manage_app_settings |     |               | HATCH-WRITE |                 |
| 132 | POST   | `/app-settings/oidc/providers/:slug/test`               | AppSettingsController.testOidcProviderConnection       | manage_app_settings |     |               | HATCH-WRITE |                 |
| 133 | GET    | `/app-settings/oidc/providers/public`                   | AppSettingsController.getOidcProvidersPublic           | manage_app_settings |     |               | HATCH-GET   |                 |
| 134 | PUT    | `/app-settings/oidc/providers/reorder`                  | AppSettingsController.reorderOidcProviders             | manage_app_settings |     |               | HATCH-WRITE |                 |
| 135 | GET    | `/app-settings/upload-pattern`                          | AppSettingsController.getUploadPattern                 | manage_app_settings |     |               | HATCH-GET   |                 |
| 136 | PUT    | `/app-settings/upload-pattern`                          | AppSettingsController.setUploadPattern                 | manage_app_settings |     |               | HATCH-WRITE |                 |
| 137 | GET    | `/app-settings/upload-pattern-folder`                   | AppSettingsController.getUploadPatternBookPerFolder    | manage_app_settings |     |               | HATCH-GET   |                 |
| 138 | PUT    | `/app-settings/upload-pattern-folder`                   | AppSettingsController.setUploadPatternBookPerFolder    | manage_app_settings |     |               | HATCH-WRITE |                 |

### `/audiobooks`

| #   | Method | Path                                          | Handler                                 | Permissions | RKS | Key-forbidden | Coverage    | Tool(s) / notes                                |
| --- | ------ | --------------------------------------------- | --------------------------------------- | ----------- | --- | ------------- | ----------- | ---------------------------------------------- |
| 139 | GET    | `/audiobooks/:bookId/assets/:assetId/content` | AudiobookController.serveAsset          | —           |     |               | HATCH-GET   | binary body: `api_get` returns it text-decoded |
| 140 | GET    | `/audiobooks/:bookId/bookmarks`               | AudiobookController.listBookmarks       | —           |     |               | HATCH-GET   |                                                |
| 141 | POST   | `/audiobooks/:bookId/bookmarks`               | AudiobookController.createBookmark      | —           |     |               | HATCH-WRITE |                                                |
| 142 | DELETE | `/audiobooks/:bookId/bookmarks/:bookmarkId`   | AudiobookController.deleteBookmark      | —           |     |               | HATCH-WRITE |                                                |
| 143 | PATCH  | `/audiobooks/:bookId/bookmarks/:bookmarkId`   | AudiobookController.updateBookmark      | —           |     |               | HATCH-WRITE |                                                |
| 144 | GET    | `/audiobooks/:bookId/manifest`                | AudiobookController.getManifest         | —           |     |               | HATCH-GET   |                                                |
| 145 | DELETE | `/audiobooks/:bookId/playback-state`          | AudiobookController.deletePlaybackState | —           |     |               | HATCH-WRITE |                                                |
| 146 | GET    | `/audiobooks/:bookId/playback-state`          | AudiobookController.getPlaybackState    | —           |     |               | HATCH-GET   |                                                |
| 147 | PUT    | `/audiobooks/:bookId/playback-state`          | AudiobookController.putPlaybackState    | —           |     |               | HATCH-WRITE |                                                |

### `/audit-log`

| #   | Method | Path                  | Handler                      | Permissions    | RKS | Key-forbidden | Coverage  | Tool(s) / notes |
| --- | ------ | --------------------- | ---------------------------- | -------------- | --- | ------------- | --------- | --------------- |
| 148 | GET    | `/audit-log`          | AuditController.getAuditLogs | view_audit_log |     |               | HATCH-GET |                 |
| 149 | GET    | `/audit-log/actors`   | AuditController.getActors    | view_audit_log |     |               | HATCH-GET |                 |
| 150 | GET    | `/audit-log/export`   | AuditController.exportEvents | view_audit_log |     |               | HATCH-GET |                 |
| 151 | GET    | `/audit-log/sign-ins` | AuditController.getSignIns   | view_audit_log |     |               | HATCH-GET |                 |
| 152 | GET    | `/audit-log/summary`  | AuditController.getSummary   | view_audit_log |     |               | HATCH-GET |                 |

### `/auth`

| #   | Method | Path                                | Handler                                 | Permissions | RKS | Key-forbidden | Coverage      | Tool(s) / notes                                                     |
| --- | ------ | ----------------------------------- | --------------------------------------- | ----------- | --- | ------------- | ------------- | ------------------------------------------------------------------- |
| 153 | POST   | `/auth/change-password`             | AuthController.changePassword           | —           |     | interactive   | **NONE-AUTH** |                                                                     |
| 154 | POST   | `/auth/forgot-password`             | AuthController.forgotPassword           | —           |     | interactive   | **NONE-AUTH** |                                                                     |
| 155 | POST   | `/auth/login`                       | AuthController.login                    | —           |     | interactive   | INFRA         | `(client auth)`                                                     |
| 156 | GET    | `/auth/login-options`               | AuthController.loginOptions             | —           |     | interactive   | **NONE-AUTH** |                                                                     |
| 157 | POST   | `/auth/logout`                      | AuthController.logout                   | —           |     | interactive   | **NONE-AUTH** |                                                                     |
| 158 | GET    | `/auth/magic-links`                 | AuthController.listMagicLinks           | —           |     | interactive   | **NONE-AUTH** |                                                                     |
| 159 | POST   | `/auth/magic-links`                 | AuthController.createMagicLink          | —           |     | interactive   | **NONE-AUTH** |                                                                     |
| 160 | DELETE | `/auth/magic-links/:id`             | AuthController.revokeMagicLink          | —           |     | interactive   | **NONE-AUTH** |                                                                     |
| 161 | PATCH  | `/auth/magic-links/:id`             | AuthController.updateMagicLink          | —           |     | interactive   | **NONE-AUTH** |                                                                     |
| 162 | POST   | `/auth/magic-links/login`           | AuthController.loginWithMagicLink       | —           |     | interactive   | **NONE-AUTH** |                                                                     |
| 163 | GET    | `/auth/me`                          | AuthController.me                       | —           |     |               | DEDICATED     | `list_chapters`, `get_chapter`, `search_in_book`, `get_server_info` |
| 164 | POST   | `/auth/oidc/:slug/link-state`       | AuthController.oidcGenerateLinkState    | —           |     | interactive   | **NONE-AUTH** |                                                                     |
| 165 | POST   | `/auth/oidc/:slug/preview-state`    | AuthController.oidcGeneratePreviewState | —           |     | interactive   | **NONE-AUTH** |                                                                     |
| 166 | POST   | `/auth/oidc/:slug/state`            | AuthController.oidcGenerateState        | —           |     | interactive   | **NONE-AUTH** |                                                                     |
| 167 | POST   | `/auth/oidc/backchannel-logout`     | AuthController.oidcBackchannelLogout    | —           |     | interactive   | **NONE-AUTH** |                                                                     |
| 168 | POST   | `/auth/oidc/callback`               | AuthController.oidcCallback             | —           |     | interactive   | **NONE-AUTH** |                                                                     |
| 169 | GET    | `/auth/oidc/identities`             | AuthController.oidcGetIdentities        | —           |     | interactive   | **NONE-AUTH** |                                                                     |
| 170 | DELETE | `/auth/oidc/identities/:providerId` | AuthController.oidcUnlinkIdentity       | —           |     | interactive   | **NONE-AUTH** |                                                                     |
| 171 | POST   | `/auth/refresh`                     | AuthController.refresh                  | —           |     | interactive   | INFRA         | `(client auth)`                                                     |
| 172 | POST   | `/auth/register`                    | AuthController.register                 | —           |     | interactive   | **NONE-AUTH** |                                                                     |
| 173 | POST   | `/auth/reset-password`              | AuthController.resetPassword            | —           |     | interactive   | **NONE-AUTH** |                                                                     |
| 174 | GET    | `/auth/sessions`                    | AuthController.getSessions              | —           |     | interactive   | **NONE-AUTH** |                                                                     |
| 175 | DELETE | `/auth/sessions/:id`                | AuthController.revokeSession            | —           |     | interactive   | **NONE-AUTH** |                                                                     |
| 176 | POST   | `/auth/setup`                       | AuthController.setup                    | —           |     | interactive   | **NONE-AUTH** |                                                                     |
| 177 | GET    | `/auth/setup-status`                | AuthController.setupStatus              | —           |     | interactive   | **NONE-AUTH** |                                                                     |

### `/authors`

| #   | Method | Path                                | Handler                                  | Permissions            | RKS | Key-forbidden | Coverage        | Tool(s) / notes                                                    |
| --- | ------ | ----------------------------------- | ---------------------------------------- | ---------------------- | --- | ------------- | --------------- | ------------------------------------------------------------------ |
| 178 | DELETE | `/authors`                          | AuthorsController.delete                 | library_edit_metadata  |     |               | HATCH-WRITE     |                                                                    |
| 179 | GET    | `/authors`                          | AuthorsController.findAll                | —                      |     |               | DEDICATED       | `list_authors`                                                     |
| 180 | GET    | `/authors/:id`                      | AuthorsController.findOne                | —                      |     |               | DEDICATED       | `get_author`                                                       |
| 181 | PATCH  | `/authors/:id`                      | AuthorsController.update                 | library_edit_metadata  |     |               | HATCH-WRITE     |                                                                    |
| 182 | GET    | `/authors/:id/books`                | AuthorsController.findBooks              | —                      |     |               | DEDICATED       | `get_author_books`                                                 |
| 183 | POST   | `/authors/:id/enrichment/refresh`   | AuthorsController.refreshEnrichment      | library_edit_metadata  |     |               | HATCH-WRITE     |                                                                    |
| 184 | DELETE | `/authors/:id/image`                | AuthorsController.deleteImage            | library_edit_metadata  |     |               | HATCH-WRITE     |                                                                    |
| 185 | GET    | `/authors/:id/image`                | AuthorsController.getImage               | —                      |     |               | DEDICATED       | `get_author_image`                                                 |
| 186 | POST   | `/authors/:id/image`                | AuthorsController.uploadImage            | library_edit_metadata  |     |               | HATCH-WRITE     |                                                                    |
| 187 | DELETE | `/authors/:id/metadata-match`       | AuthorsController.unpinMetadataMatch     | library_edit_metadata  |     |               | HATCH-WRITE     |                                                                    |
| 188 | PUT    | `/authors/:id/metadata-match`       | AuthorsController.pinMetadataMatch       | library_edit_metadata  |     |               | HATCH-WRITE     |                                                                    |
| 189 | GET    | `/authors/:id/thumbnail`            | AuthorsController.getThumbnail           | —                      |     |               | DEDICATED       | `get_author_image`                                                 |
| 190 | POST   | `/authors/bulk-refresh-metadata`    | AuthorsController.bulkRefreshMetadata    | library_edit_metadata  |     |               | HATCH-WRITE     |                                                                    |
| 191 | POST   | `/authors/enrichment/backfill`      | AuthorsController.enqueueBackfill        | manage_metadata_config |     |               | HATCH-WRITE     |                                                                    |
| 192 | POST   | `/authors/enrichment/backfill-all`  | AuthorsController.enqueueBackfillAll     | manage_metadata_config |     |               | HATCH-WRITE     |                                                                    |
| 193 | POST   | `/authors/enrichment/cancel`        | AuthorsController.cancelEnrichment       | manage_metadata_config |     |               | HATCH-WRITE     |                                                                    |
| 194 | GET    | `/authors/enrichment/config`        | AuthorsController.getEnrichmentConfig    | manage_metadata_config |     |               | HATCH-GET       |                                                                    |
| 195 | PUT    | `/authors/enrichment/config`        | AuthorsController.setEnrichmentConfig    | manage_metadata_config |     |               | HATCH-WRITE     |                                                                    |
| 196 | GET    | `/authors/enrichment/failed`        | AuthorsController.getFailedEnrichment    | manage_metadata_config |     |               | HATCH-GET       |                                                                    |
| 197 | POST   | `/authors/enrichment/pause`         | AuthorsController.pauseEnrichment        | manage_metadata_config |     |               | HATCH-WRITE     |                                                                    |
| 198 | POST   | `/authors/enrichment/preview-count` | AuthorsController.previewCount           | manage_metadata_config | yes |               | HATCH-READ-POST |                                                                    |
| 199 | POST   | `/authors/enrichment/resume`        | AuthorsController.resumeEnrichment       | manage_metadata_config |     |               | HATCH-WRITE     |                                                                    |
| 200 | POST   | `/authors/enrichment/retry-failed`  | AuthorsController.retryFailedEnrichment  | manage_metadata_config |     |               | HATCH-WRITE     |                                                                    |
| 201 | GET    | `/authors/jump-buckets`             | AuthorsController.findJumpBuckets        | —                      |     |               | HATCH-GET       |                                                                    |
| 202 | POST   | `/authors/merge`                    | AuthorsController.merge                  | library_edit_metadata  |     |               | HATCH-WRITE     |                                                                    |
| 203 | GET    | `/authors/metadata/lookup`          | AuthorsController.lookupMetadata         | —                      |     |               | HATCH-GET       |                                                                    |
| 204 | GET    | `/authors/metadata/preferences`     | AuthorsController.getMetadataPreferences | manage_metadata_config |     |               | HATCH-GET       |                                                                    |
| 205 | PUT    | `/authors/metadata/preferences`     | AuthorsController.setMetadataPreferences | manage_metadata_config |     |               | HATCH-WRITE     |                                                                    |
| 206 | GET    | `/authors/metadata/providers`       | AuthorsController.listMetadataProviders  | —                      |     |               | HATCH-GET       |                                                                    |
| 207 | GET    | `/authors/metadata/search`          | AuthorsController.searchMetadata         | —                      |     |               | DEDICATED       | `search_author_metadata`                                           |
| 208 | GET    | `/authors/metadata/stream`          | AuthorsController.streamMetadata         | —                      |     |               | **NONE-SSE**    | @Sse route missing from admin-routes.json (generator ignores @Sse) |

### `/book-dock`

| #   | Method | Path                                        | Handler                                      | Permissions                      | RKS | Key-forbidden | Coverage    | Tool(s) / notes                                |
| --- | ------ | ------------------------------------------- | -------------------------------------------- | -------------------------------- | --- | ------------- | ----------- | ---------------------------------------------- |
| 209 | GET    | `/book-dock/docks`                          | LibraryDockController.listUploadTargets      | book_dock_access                 |     |               | HATCH-GET   |                                                |
| 210 | PUT    | `/book-dock/docks/:libraryId`               | LibraryDockController.update                 | manage_book_dock                 |     |               | HATCH-WRITE |                                                |
| 211 | POST   | `/book-dock/docks/:libraryId/rename-folder` | LibraryDockController.renameFolder           | manage_book_dock                 |     |               | HATCH-WRITE |                                                |
| 212 | GET    | `/book-dock/docks/admin`                    | LibraryDockController.getAdmin               | manage_book_dock                 |     |               | HATCH-GET   |                                                |
| 213 | POST   | `/book-dock/docks/filing-check`             | LibraryDockController.checkFiling            | manage_book_dock                 |     |               | HATCH-WRITE |                                                |
| 214 | POST   | `/book-dock/docks/folders/adopt`            | LibraryDockController.adoptFolder            | manage_book_dock                 |     |               | HATCH-WRITE |                                                |
| 215 | POST   | `/book-dock/docks/folders/move-to-unsorted` | LibraryDockController.moveFolderToUnsorted   | manage_book_dock                 |     |               | HATCH-WRITE |                                                |
| 216 | POST   | `/book-dock/docks/folders/remove`           | LibraryDockController.removeFolder           | manage_book_dock                 |     |               | HATCH-WRITE |                                                |
| 217 | GET    | `/book-dock/files`                          | BookDockController.listFiles                 | book_dock_access                 |     |               | DEDICATED   | `list_book_dock_files`                         |
| 218 | DELETE | `/book-dock/files/:id`                      | BookDockController.discardFile               | book_dock_access                 |     |               | HATCH-WRITE |                                                |
| 219 | GET    | `/book-dock/files/:id`                      | BookDockController.getFile                   | book_dock_access                 |     |               | DEDICATED   | `get_book_dock_file`                           |
| 220 | PATCH  | `/book-dock/files/:id`                      | BookDockController.updateFile                | book_dock_access                 |     |               | DEDICATED   | `update_book_dock_file`                        |
| 221 | GET    | `/book-dock/files/:id/cover`                | BookDockController.getCover                  | book_dock_access                 |     |               | HATCH-GET   | binary body: `api_get` returns it text-decoded |
| 222 | POST   | `/book-dock/files/:id/keep-both`            | BookDockController.keepBoth                  | book_dock_access                 |     |               | HATCH-WRITE |                                                |
| 223 | POST   | `/book-dock/files/:id/refetch-metadata`     | BookDockController.refetchMetadata           | book_dock_access                 |     |               | HATCH-WRITE |                                                |
| 224 | POST   | `/book-dock/files/apply-fetched`            | BookDockController.applyFetched              | book_dock_access                 |     |               | DEDICATED   | `book_dock_apply_fetched`                      |
| 225 | POST   | `/book-dock/files/bulk-edit`                | BookDockController.bulkEdit                  | book_dock_access                 |     |               | HATCH-WRITE |                                                |
| 226 | POST   | `/book-dock/files/discard`                  | BookDockController.bulkDiscard               | book_dock_access                 |     |               | DEDICATED   | `book_dock_discard`                            |
| 227 | POST   | `/book-dock/files/preview-names`            | BookDockController.previewNames              | book_dock_access                 |     |               | HATCH-WRITE |                                                |
| 228 | POST   | `/book-dock/files/retry-fetch`              | BookDockController.retryFetch                | book_dock_access                 |     |               | DEDICATED   | `book_dock_retry_fetch`                        |
| 229 | POST   | `/book-dock/files/selection-summary`        | BookDockController.selectionSummary          | book_dock_access                 |     |               | HATCH-WRITE |                                                |
| 230 | POST   | `/book-dock/files/set-target`               | BookDockController.setTarget                 | book_dock_access                 |     |               | DEDICATED   | `book_dock_set_target`                         |
| 231 | POST   | `/book-dock/finalize`                       | BookDockController.finalize                  | book_dock_access, library_upload |     |               | DEDICATED   | `book_dock_finalize`                           |
| 232 | POST   | `/book-dock/finalize/discard-duplicates`    | BookDockController.discardFinalizeDuplicates | book_dock_access, library_upload |     |               | HATCH-WRITE |                                                |
| 233 | POST   | `/book-dock/finalize/preview`               | BookDockController.previewFinalize           | book_dock_access, library_upload |     |               | DEDICATED   | `book_dock_preview_finalize`                   |
| 234 | POST   | `/book-dock/pause`                          | BookDockController.pause                     | manage_book_dock                 |     |               | DEDICATED   | `book_dock_control`                            |
| 235 | POST   | `/book-dock/rescan`                         | BookDockController.rescan                    | manage_book_dock                 |     |               | DEDICATED   | `book_dock_control`                            |
| 236 | POST   | `/book-dock/resume`                         | BookDockController.resume                    | manage_book_dock                 |     |               | DEDICATED   | `book_dock_control`                            |
| 237 | GET    | `/book-dock/settings`                       | BookDockController.getSettings               | manage_book_dock                 |     |               | HATCH-GET   |                                                |
| 238 | PUT    | `/book-dock/settings`                       | BookDockController.updateSettings            | manage_book_dock                 |     |               | HATCH-WRITE |                                                |
| 239 | GET    | `/book-dock/statistics`                     | BookDockController.getStatistics             | book_dock_access                 |     |               | DEDICATED   | `get_book_dock_summary`                        |
| 240 | GET    | `/book-dock/summary`                        | BookDockController.getSummary                | book_dock_access                 |     |               | DEDICATED   | `get_book_dock_summary`                        |
| 241 | POST   | `/book-dock/upload`                         | BookDockController.upload                    | book_dock_access                 |     |               | HATCH-WRITE |                                                |

### `/book-duplicates`

| #   | Method | Path                                            | Handler                                   | Permissions          | RKS | Key-forbidden | Coverage    | Tool(s) / notes |
| --- | ------ | ----------------------------------------------- | ----------------------------------------- | -------------------- | --- | ------------- | ----------- | --------------- |
| 242 | GET    | `/book-duplicates/dismissals`                   | BookDuplicatesController.listDismissals   | library_delete_books |     |               | HATCH-GET   |                 |
| 243 | POST   | `/book-duplicates/dismissals`                   | BookDuplicatesController.dismissGroup     | library_delete_books |     |               | HATCH-WRITE |                 |
| 244 | DELETE | `/book-duplicates/dismissals/:bookIdA/:bookIdB` | BookDuplicatesController.restoreDismissal | library_delete_books |     |               | HATCH-WRITE |                 |
| 245 | POST   | `/book-duplicates/resolutions`                  | BookDuplicatesController.startResolution  | library_delete_books |     |               | HATCH-WRITE |                 |
| 246 | GET    | `/book-duplicates/resolutions/:jobId`           | BookDuplicatesController.getResolution    | library_delete_books |     |               | HATCH-GET   |                 |
| 247 | POST   | `/book-duplicates/scans`                        | BookDuplicatesController.createScan       | library_delete_books |     |               | HATCH-WRITE |                 |
| 248 | GET    | `/book-duplicates/scans/:scanId`                | BookDuplicatesController.getScan          | library_delete_books |     |               | HATCH-GET   |                 |
| 249 | GET    | `/book-duplicates/scans/:scanId/groups`         | BookDuplicatesController.getGroups        | library_delete_books |     |               | HATCH-GET   |                 |
| 250 | GET    | `/book-duplicates/scans/active`                 | BookDuplicatesController.getActiveScan    | library_delete_books |     |               | HATCH-GET   |                 |

### `/book-metadata-fetch`

| #   | Method | Path                                        | Handler                                         | Permissions            | RKS | Key-forbidden | Coverage        | Tool(s) / notes               |
| --- | ------ | ------------------------------------------- | ----------------------------------------------- | ---------------------- | --- | ------------- | --------------- | ----------------------------- |
| 251 | POST   | `/book-metadata-fetch/cancel`               | BookMetadataFetchController.cancel              | manage_metadata_config |     |               | DEDICATED       | `metadata_fetch_control`      |
| 252 | GET    | `/book-metadata-fetch/config`               | BookMetadataFetchController.getConfig           | manage_metadata_config |     |               | HATCH-GET       |                               |
| 253 | PUT    | `/book-metadata-fetch/config`               | BookMetadataFetchController.updateConfig        | manage_metadata_config |     |               | HATCH-WRITE     |                               |
| 254 | GET    | `/book-metadata-fetch/config/libraries`     | BookMetadataFetchController.listLibraryConfigs  | manage_metadata_config |     |               | HATCH-GET       |                               |
| 255 | GET    | `/book-metadata-fetch/config/libraries/:id` | BookMetadataFetchController.getLibraryConfig    | manage_metadata_config |     |               | HATCH-GET       |                               |
| 256 | PUT    | `/book-metadata-fetch/config/libraries/:id` | BookMetadataFetchController.updateLibraryConfig | manage_metadata_config |     |               | HATCH-WRITE     |                               |
| 257 | GET    | `/book-metadata-fetch/failed`               | BookMetadataFetchController.getFailedItems      | manage_metadata_config |     |               | DEDICATED       | `get_metadata_fetch_failures` |
| 258 | POST   | `/book-metadata-fetch/pause`                | BookMetadataFetchController.pause               | manage_metadata_config |     |               | DEDICATED       | `metadata_fetch_control`      |
| 259 | POST   | `/book-metadata-fetch/preview-books`        | BookMetadataFetchController.previewBooks        | manage_metadata_config | yes |               | HATCH-READ-POST |                               |
| 260 | POST   | `/book-metadata-fetch/preview-breakdown`    | BookMetadataFetchController.previewBreakdown    | manage_metadata_config | yes |               | HATCH-READ-POST |                               |
| 261 | POST   | `/book-metadata-fetch/preview-count`        | BookMetadataFetchController.previewCount        | manage_metadata_config | yes |               | HATCH-READ-POST |                               |
| 262 | POST   | `/book-metadata-fetch/resume`               | BookMetadataFetchController.resume              | manage_metadata_config |     |               | DEDICATED       | `metadata_fetch_control`      |
| 263 | POST   | `/book-metadata-fetch/retry-failed`         | BookMetadataFetchController.retryFailed         | manage_metadata_config |     |               | DEDICATED       | `metadata_fetch_control`      |
| 264 | POST   | `/book-metadata-fetch/run`                  | BookMetadataFetchController.triggerGlobal       | manage_metadata_config |     |               | DEDICATED       | `metadata_fetch_control`      |
| 265 | POST   | `/book-metadata-fetch/run/:libraryId`       | BookMetadataFetchController.triggerForLibrary   | manage_metadata_config |     |               | DEDICATED       | `metadata_fetch_control`      |
| 266 | GET    | `/book-metadata-fetch/status`               | BookMetadataFetchController.getStatus           | manage_metadata_config |     |               | DEDICATED       | `get_metadata_fetch_status`   |

### `/book-request-fulfilment`

| #   | Method | Path                                                             | Handler                                             | Permissions                                    | RKS | Key-forbidden | Coverage    | Tool(s) / notes                                |
| --- | ------ | ---------------------------------------------------------------- | --------------------------------------------------- | ---------------------------------------------- | --- | ------------- | ----------- | ---------------------------------------------- |
| 267 | GET    | `/book-request-fulfilment/:id/attempts`                          | BookRequestSelfFulfilController.attempts            | book_request_access, book_request_self_fulfill |     |               | HATCH-GET   |                                                |
| 268 | POST   | `/book-request-fulfilment/:id/discard-import`                    | BookRequestSelfFulfilController.discardImport       | book_request_access, book_request_self_fulfill |     |               | HATCH-WRITE |                                                |
| 269 | POST   | `/book-request-fulfilment/:id/downloads/:downloadId/select-unit` | BookRequestSelfFulfilController.selectReleaseUnit   | book_request_access, book_request_self_fulfill |     |               | HATCH-WRITE |                                                |
| 270 | POST   | `/book-request-fulfilment/:id/force-file`                        | BookRequestSelfFulfilController.forceFile           | book_request_access, book_request_self_fulfill |     |               | HATCH-WRITE |                                                |
| 271 | POST   | `/book-request-fulfilment/:id/grab`                              | BookRequestSelfFulfilController.grab                | book_request_access, book_request_self_fulfill |     |               | HATCH-WRITE |                                                |
| 272 | GET    | `/book-request-fulfilment/:id/releases`                          | BookRequestSelfFulfilController.listReleases        | book_request_access, book_request_self_fulfill |     |               | HATCH-GET   |                                                |
| 273 | POST   | `/book-request-fulfilment/:id/releases/inspect`                  | BookRequestSelfFulfilController.inspectRelease      | book_request_access, book_request_self_fulfill |     |               | HATCH-WRITE |                                                |
| 274 | POST   | `/book-request-fulfilment/:id/releases/search`                   | BookRequestSelfFulfilController.searchReleases      | book_request_access, book_request_self_fulfill |     |               | HATCH-WRITE |                                                |
| 275 | GET    | `/book-request-fulfilment/:id/review`                            | BookRequestSelfFulfilController.getReview           | book_request_access, book_request_self_fulfill |     |               | HATCH-GET   |                                                |
| 276 | GET    | `/book-request-fulfilment/:id/review/cover`                      | BookRequestSelfFulfilController.getReviewCover      | book_request_access, book_request_self_fulfill |     |               | HATCH-GET   | binary body: `api_get` returns it text-decoded |
| 277 | GET    | `/book-request-fulfilment/:id/seed`                              | BookRequestSelfFulfilController.seedStatus          | book_request_access, book_request_self_fulfill |     |               | HATCH-GET   |                                                |
| 278 | GET    | `/book-request-fulfilment/download-clients`                      | BookRequestSelfFulfilController.listDownloadClients | book_request_access, book_request_self_fulfill |     |               | HATCH-GET   |                                                |

### `/book-requests`

| #   | Method | Path                                              | Handler                                      | Permissions         | RKS | Key-forbidden | Coverage    | Tool(s) / notes            |
| --- | ------ | ------------------------------------------------- | -------------------------------------------- | ------------------- | --- | ------------- | ----------- | -------------------------- |
| 279 | GET    | `/book-requests`                                  | BookRequestController.listMine               | book_request_access |     |               | DEDICATED   | `list_my_book_requests`    |
| 280 | POST   | `/book-requests`                                  | BookRequestController.submit                 | book_request_access |     |               | DEDICATED   | `request_book`             |
| 281 | GET    | `/book-requests/:id`                              | BookRequestController.getOne                 | book_request_access |     |               | DEDICATED   | `get_book_request`         |
| 282 | POST   | `/book-requests/:id/cancel`                       | BookRequestController.cancel                 | book_request_access |     |               | HATCH-WRITE |                            |
| 283 | POST   | `/book-requests/:id/dismiss`                      | BookRequestController.dismiss                | book_request_access |     |               | HATCH-WRITE |                            |
| 284 | POST   | `/book-requests/:id/downloads/:downloadId/cancel` | BookRequestController.cancelDownload         | book_request_access |     |               | HATCH-WRITE |                            |
| 285 | POST   | `/book-requests/:id/language`                     | BookRequestController.setLanguage            | book_request_access |     |               | HATCH-WRITE |                            |
| 286 | POST   | `/book-requests/:id/restore`                      | BookRequestController.restore                | book_request_access |     |               | HATCH-WRITE |                            |
| 287 | DELETE | `/book-requests/:id/subscription`                 | BookRequestController.unsubscribe            | book_request_access |     |               | HATCH-WRITE |                            |
| 288 | POST   | `/book-requests/availability`                     | BookRequestController.checkAvailability      | book_request_access |     |               | DEDICATED   | `search_requestable_books` |
| 289 | POST   | `/book-requests/cancel`                           | BookRequestController.cancelMany             | book_request_access |     |               | HATCH-WRITE |                            |
| 290 | GET    | `/book-requests/default-destinations`             | BookRequestController.getDefaultDestinations | book_request_access |     |               | DEDICATED   | `search_requestable_books` |
| 291 | POST   | `/book-requests/dismiss`                          | BookRequestController.dismissMany            | book_request_access |     |               | HATCH-WRITE |                            |
| 292 | POST   | `/book-requests/leave`                            | BookRequestController.leaveMany              | book_request_access |     |               | HATCH-WRITE |                            |
| 293 | POST   | `/book-requests/pairs`                            | BookRequestController.submitPair             | book_request_access |     |               | HATCH-WRITE |                            |
| 294 | POST   | `/book-requests/restore`                          | BookRequestController.restoreMany            | book_request_access |     |               | HATCH-WRITE |                            |
| 295 | GET    | `/book-requests/selection`                        | BookRequestController.getSelection           | book_request_access |     |               | HATCH-GET   |                            |
| 296 | GET    | `/book-requests/source-status`                    | BookRequestController.getSourceStatus        | book_request_access |     |               | HATCH-GET   |                            |
| 297 | GET    | `/book-requests/summary`                          | BookRequestController.getSummary             | book_request_access |     |               | HATCH-GET   |                            |
| 298 | GET    | `/book-requests/view-counts`                      | BookRequestController.getViewCounts          | book_request_access |     |               | DEDICATED   | `list_my_book_requests`    |

### `/books`

| #   | Method | Path                                           | Handler                                      | Permissions                  | RKS | Key-forbidden | Coverage        | Tool(s) / notes                                              |
| --- | ------ | ---------------------------------------------- | -------------------------------------------- | ---------------------------- | --- | ------------- | --------------- | ------------------------------------------------------------ |
| 299 | DELETE | `/books`                                       | BookController.deleteBooks                   | library_delete_books         |     |               | HATCH-WRITE     |                                                              |
| 300 | GET    | `/books/:bookId/annotations`                   | AnnotationController.getAnnotations          | —                            |     |               | DEDICATED       | `get_annotations`                                            |
| 301 | POST   | `/books/:bookId/annotations`                   | AnnotationController.createAnnotation        | —                            |     |               | HATCH-WRITE     |                                                              |
| 302 | DELETE | `/books/:bookId/annotations/:annotationId`     | AnnotationController.deleteAnnotation        | —                            |     |               | HATCH-WRITE     |                                                              |
| 303 | PATCH  | `/books/:bookId/annotations/:annotationId`     | AnnotationController.updateAnnotation        | —                            |     |               | HATCH-WRITE     |                                                              |
| 304 | GET    | `/books/:bookId/bookmarks`                     | BookmarkController.getBookmarks              | —                            |     |               | DEDICATED       | `get_bookmarks`                                              |
| 305 | POST   | `/books/:bookId/bookmarks`                     | BookmarkController.createBookmark            | —                            |     |               | HATCH-WRITE     |                                                              |
| 306 | DELETE | `/books/:bookId/bookmarks/:bookmarkId`         | BookmarkController.deleteBookmark            | —                            |     |               | HATCH-WRITE     |                                                              |
| 307 | PATCH  | `/books/:bookId/bookmarks/:bookmarkId`         | BookmarkController.updateBookmark            | —                            |     |               | HATCH-WRITE     |                                                              |
| 308 | GET    | `/books/:bookId/chapters`                      | ChapterEditorController.getState             | —                            |     |               | HATCH-GET       |                                                              |
| 309 | PUT    | `/books/:bookId/chapters`                      | ChapterEditorController.save                 | library_edit_metadata        |     |               | HATCH-WRITE     |                                                              |
| 310 | POST   | `/books/:bookId/chapters/analyze`              | ChapterEditorController.analyze              | library_edit_metadata        |     |               | HATCH-WRITE     |                                                              |
| 311 | GET    | `/books/:bookId/chapters/ebook`                | ChapterEditorController.readEbook            | library_edit_metadata        |     |               | HATCH-GET       |                                                              |
| 312 | GET    | `/books/:bookId/chapters/embedded`             | ChapterEditorController.readEmbedded         | library_edit_metadata        |     |               | HATCH-GET       |                                                              |
| 313 | GET    | `/books/:bookId/chapters/jobs`                 | ChapterEditorController.latestJob            | library_edit_metadata        |     |               | HATCH-GET       |                                                              |
| 314 | GET    | `/books/:bookId/chapters/jobs/:jobId`          | ChapterEditorController.jobStatus            | library_edit_metadata        |     |               | HATCH-GET       |                                                              |
| 315 | POST   | `/books/:bookId/chapters/jobs/read`            | ChapterEditorController.startRead            | library_edit_metadata        |     |               | HATCH-WRITE     |                                                              |
| 316 | POST   | `/books/:bookId/chapters/jobs/revert`          | ChapterEditorController.startRevert          | library_edit_metadata        |     |               | HATCH-WRITE     |                                                              |
| 317 | POST   | `/books/:bookId/chapters/jobs/write`           | ChapterEditorController.startWrite           | library_edit_metadata        |     |               | HATCH-WRITE     |                                                              |
| 318 | GET    | `/books/:bookId/chapters/lookup`               | ChapterEditorController.lookup               | library_edit_metadata        |     |               | HATCH-GET       |                                                              |
| 319 | POST   | `/books/:bookId/chapters/revert`               | ChapterEditorController.revert               | library_edit_metadata        |     |               | HATCH-WRITE     |                                                              |
| 320 | GET    | `/books/:bookId/chapters/versions`             | ChapterEditorController.listVersions         | library_edit_metadata        |     |               | HATCH-GET       |                                                              |
| 321 | GET    | `/books/:bookId/chapters/versions/:versionId`  | ChapterEditorController.getVersion           | library_edit_metadata        |     |               | HATCH-GET       |                                                              |
| 322 | GET    | `/books/:bookId/chapters/waveform`             | ChapterEditorController.waveform             | library_edit_metadata        |     |               | HATCH-GET       | binary body: `api_get` returns it text-decoded               |
| 323 | POST   | `/books/:bookId/chapters/write`                | ChapterEditorController.writeToFiles         | library_edit_metadata        |     |               | HATCH-WRITE     |                                                              |
| 324 | GET    | `/books/:bookId/journal`                       | BookJournalController.list                   | —                            |     | App Attest    | **NONE-ATTEST** |                                                              |
| 325 | POST   | `/books/:bookId/journal`                       | BookJournalController.create                 | —                            |     | App Attest    | **NONE-ATTEST** |                                                              |
| 326 | DELETE | `/books/:bookId/journal/:clientId`             | BookJournalController.trash                  | —                            |     | App Attest    | **NONE-ATTEST** |                                                              |
| 327 | PATCH  | `/books/:bookId/journal/:clientId`             | BookJournalController.update                 | —                            |     | App Attest    | **NONE-ATTEST** |                                                              |
| 328 | DELETE | `/books/:bookId/journal/:clientId/permanent`   | BookJournalController.purge                  | —                            |     | App Attest    | **NONE-ATTEST** |                                                              |
| 329 | POST   | `/books/:bookId/journal/:clientId/restore`     | BookJournalController.restore                | —                            |     | App Attest    | **NONE-ATTEST** |                                                              |
| 330 | GET    | `/books/:bookId/read-aloud`                    | ReadAloudController.capability               | library_generate_read_aloud  |     |               | HATCH-GET       |                                                              |
| 331 | POST   | `/books/:bookId/read-aloud-jobs`               | ReadAloudController.create                   | library_generate_read_aloud  |     |               | HATCH-WRITE     |                                                              |
| 332 | GET    | `/books/:bookId/reading-attempts`              | ReadingAttemptController.list                | —                            |     |               | DEDICATED       | `get_reading_attempts`                                       |
| 333 | POST   | `/books/:bookId/reading-attempts`              | ReadingAttemptController.create              | —                            |     |               | HATCH-WRITE     |                                                              |
| 334 | DELETE | `/books/:bookId/reading-attempts/:attemptId`   | ReadingAttemptController.delete              | —                            |     |               | HATCH-WRITE     |                                                              |
| 335 | PATCH  | `/books/:bookId/reading-attempts/:attemptId`   | ReadingAttemptController.update              | —                            |     |               | HATCH-WRITE     |                                                              |
| 336 | POST   | `/books/:bookId/reading-attempts/start-reread` | ReadingAttemptController.startReread         | —                            |     |               | HATCH-WRITE     |                                                              |
| 337 | POST   | `/books/:bookId/reset-reading-state`           | ReadingStateController.resetBookReadingState | —                            |     |               | HATCH-WRITE     |                                                              |
| 338 | GET    | `/books/:bookId/sessions`                      | BookReadingSessionController.listSessions    | —                            |     |               | DEDICATED       | `get_reading_sessions`                                       |
| 339 | POST   | `/books/:bookId/sessions`                      | BookReadingSessionController.createSession   | —                            |     |               | HATCH-WRITE     |                                                              |
| 340 | DELETE | `/books/:bookId/sessions/:sessionId`           | BookReadingSessionController.deleteSession   | —                            |     |               | HATCH-WRITE     |                                                              |
| 341 | DELETE | `/books/:bookId/story-guide`                   | StoryGuidesController.remove                 | library_generate_story_guide |     |               | HATCH-WRITE     |                                                              |
| 342 | GET    | `/books/:bookId/story-guide`                   | StoryGuidesController.status                 | —                            |     |               | HATCH-GET       |                                                              |
| 343 | POST   | `/books/:bookId/story-guide`                   | StoryGuidesController.build                  | library_generate_story_guide |     |               | HATCH-WRITE     |                                                              |
| 344 | POST   | `/books/:bookId/story-guide/cancel`            | StoryGuidesController.cancel                 | library_generate_story_guide |     |               | HATCH-WRITE     |                                                              |
| 345 | POST   | `/books/:bookId/story-guide/retry`             | StoryGuidesController.retry                  | library_generate_story_guide |     |               | HATCH-WRITE     |                                                              |
| 346 | GET    | `/books/:id`                                   | BookController.getDetail                     | —                            |     |               | DEDICATED       | `get_book`, `list_chapters`, `get_chapter`, `search_in_book` |
| 347 | PATCH  | `/books/:id/added-at`                          | BookController.updateAddedAt                 | library_edit_metadata        |     |               | HATCH-WRITE     |                                                              |
| 348 | GET    | `/books/:id/audio-progress`                    | BookController.getAudioProgress              | —                            |     |               | DEDICATED       | `get_reading_progress`                                       |
| 349 | PATCH  | `/books/:id/audio-progress`                    | BookController.saveAudioProgress             | —                            |     |               | HATCH-WRITE     |                                                              |
| 350 | GET    | `/books/:id/author-books`                      | RecommendationController.getAuthorBooks      | —                            |     |               | DEDICATED       | `get_related_books`                                          |
| 351 | DELETE | `/books/:id/cover`                             | CoverController.deleteCover                  | library_edit_metadata        |     |               | HATCH-WRITE     |                                                              |
| 352 | GET    | `/books/:id/cover`                             | BookController.getCover                      | —                            |     |               | DEDICATED       | `get_book_cover`                                             |
| 353 | POST   | `/books/:id/cover`                             | CoverController.uploadCover                  | library_edit_metadata        |     |               | HATCH-WRITE     |                                                              |
| 354 | POST   | `/books/:id/cover/from-url`                    | CoverController.uploadCoverFromUrl           | library_edit_metadata        |     |               | HATCH-WRITE     |                                                              |
| 355 | GET    | `/books/:id/edition-suggestions`               | BookEditionSuggestionsController.suggest     | library_edit_metadata        |     |               | HATCH-GET       |                                                              |
| 356 | POST   | `/books/:id/embed-audio-cover`                 | BookController.embedAudioCover               | library_edit_metadata        |     |               | HATCH-WRITE     |                                                              |
| 357 | POST   | `/books/:id/files`                             | BookFileUploadController.addFileToBook       | library_upload               |     |               | HATCH-WRITE     |                                                              |
| 358 | GET    | `/books/:id/isbn-candidates`                   | BookController.getIsbnCandidates             | library_edit_metadata        |     |               | HATCH-GET       |                                                              |
| 359 | GET    | `/books/:id/kobo-state`                        | BookController.getKoboState                  | kobo_sync                    |     |               | HATCH-GET       |                                                              |
| 360 | DELETE | `/books/:id/link`                              | BookLinkController.unlink                    | library_edit_metadata        |     |               | HATCH-WRITE     |                                                              |
| 361 | PATCH  | `/books/:id/metadata`                          | BookController.updateMetadata                | library_edit_metadata        |     |               | DEDICATED       | `update_book_metadata`                                       |
| 362 | PATCH  | `/books/:id/metadata-and-locks`                | BookController.updateMetadataAndLocks        | library_edit_metadata        |     |               | HATCH-WRITE     |                                                              |
| 363 | GET    | `/books/:id/metadata-from-file`                | BookController.getMetadataFromFile           | library_edit_metadata        |     |               | HATCH-GET       |                                                              |
| 364 | PATCH  | `/books/:id/metadata-locks`                    | BookController.updateMetadataLocks           | library_edit_metadata        |     |               | DEDICATED       | `set_metadata_locks`                                         |
| 365 | PATCH  | `/books/:id/personal-note`                     | BookController.updatePersonalNote            | —                            |     |               | HATCH-WRITE     |                                                              |
| 366 | GET    | `/books/:id/progress`                          | BookController.getBookProgress               | —                            |     |               | DEDICATED       | `get_reading_progress`                                       |
| 367 | POST   | `/books/:id/re-extract-cover`                  | BookController.reExtractCover                | library_edit_metadata        |     |               | HATCH-WRITE     |                                                              |
| 368 | PATCH  | `/books/:id/read-aloud-sync`                   | BookController.updateReadAloudSync           | —                            |     |               | HATCH-WRITE     |                                                              |
| 369 | GET    | `/books/:id/recommendations`                   | RecommendationController.getRecommendations  | —                            |     |               | DEDICATED       | `get_related_books`                                          |
| 370 | POST   | `/books/:id/refresh-metadata`                  | BookController.refreshMetadata               | library_edit_metadata        |     |               | DEDICATED       | `preview_metadata_refresh`, `refresh_book_metadata`          |
| 371 | POST   | `/books/:id/rename-files`                      | BookFileUploadController.renameBookFiles     | library_edit_metadata        |     |               | HATCH-WRITE     |                                                              |
| 372 | GET    | `/books/:id/series-books`                      | RecommendationController.getSeriesBooks      | —                            |     |               | DEDICATED       | `get_related_books`                                          |
| 373 | PATCH  | `/books/:id/status`                            | BookController.setReadStatus                 | —                            |     |               | HATCH-WRITE     |                                                              |
| 374 | GET    | `/books/:id/thumbnail`                         | BookController.getThumbnail                  | —                            |     |               | DEDICATED       | `get_book_cover`                                             |
| 375 | POST   | `/books/:id/write-and-rename`                  | BookController.writeAndRename                | library_edit_metadata        |     |               | HATCH-WRITE     |                                                              |
| 376 | GET    | `/books/:id/write-log`                         | BookController.getWriteLog                   | library_edit_metadata        |     |               | HATCH-GET       |                                                              |
| 377 | POST   | `/books/bulk-edit-metadata`                    | BookController.bulkEditMetadata              | library_edit_metadata        |     |               | DEDICATED       | `bulk_edit_metadata`                                         |
| 378 | POST   | `/books/bulk-embed-audio-cover`                | BookController.bulkEmbedAudioCover           | library_edit_metadata        |     |               | HATCH-WRITE     |                                                              |
| 379 | POST   | `/books/bulk-re-extract-cover`                 | BookController.bulkReExtractCover            | library_edit_metadata        |     |               | HATCH-WRITE     |                                                              |
| 380 | POST   | `/books/bulk-refresh-metadata`                 | BookController.bulkRefreshMetadata           | library_edit_metadata        |     |               | DEDICATED       | `bulk_refresh_metadata`                                      |
| 381 | POST   | `/books/bulk-set-metadata`                     | BookController.bulkSetMetadata               | library_edit_metadata        |     |               | HATCH-WRITE     |                                                              |
| 382 | POST   | `/books/bulk-set-metadata-lock`                | BookController.bulkSetMetadataLock           | library_edit_metadata        |     |               | HATCH-WRITE     |                                                              |
| 383 | POST   | `/books/bulk-set-rating`                       | BookController.bulkSetRating                 | library_edit_metadata        |     |               | DEDICATED       | `set_rating`                                                 |
| 384 | POST   | `/books/bulk-set-status`                       | BookController.bulkSetStatus                 | —                            |     |               | DEDICATED       | `set_read_status`                                            |
| 385 | POST   | `/books/bulk-update-tags`                      | BookController.bulkUpdateTags                | library_edit_metadata        |     |               | HATCH-WRITE     |                                                              |
| 386 | GET    | `/books/cover/proxy`                           | CoverController.proxyImage                   | library_edit_metadata        |     |               | HATCH-GET       |                                                              |
| 387 | GET    | `/books/cover/search`                          | CoverController.searchCovers                 | library_edit_metadata        |     |               | HATCH-GET       |                                                              |
| 388 | POST   | `/books/embed-all`                             | BookController.embedAll                      | manage_app_settings          |     |               | HATCH-WRITE     |                                                              |
| 389 | POST   | `/books/export`                                | BookController.exportBooks                   | library_download             | yes |               | HATCH-READ-POST |                                                              |
| 390 | GET    | `/books/export/download`                       | BookController.exportBooksDownload           | library_download             |     |               | HATCH-GET       | binary body: `api_get` returns it text-decoded               |
| 391 | DELETE | `/books/files/:fileId`                         | BookController.deleteFile                    | library_delete_books         |     |               | HATCH-WRITE     |                                                              |
| 392 | PATCH  | `/books/files/:fileId`                         | BookController.renameFile                    | library_edit_metadata        |     |               | HATCH-WRITE     |                                                              |
| 393 | GET    | `/books/files/:fileId/audioless-epub/download` | BookController.downloadAudiolessEpub         | library_download             |     |               | HATCH-GET       | binary body: `api_get` returns it text-decoded               |
| 394 | GET    | `/books/files/:fileId/download`                | BookController.downloadFile                  | library_download             |     |               | HATCH-GET       | binary body: `api_get` returns it text-decoded               |
| 395 | DELETE | `/books/files/:fileId/progress`                | BookController.clearFileProgress             | —                            |     |               | HATCH-WRITE     |                                                              |
| 396 | GET    | `/books/files/:fileId/progress`                | BookController.getFileProgress               | —                            |     |               | HATCH-GET       |                                                              |
| 397 | POST   | `/books/files/:fileId/progress`                | BookController.saveFileProgress              | —                            |     |               | HATCH-WRITE     |                                                              |
| 398 | GET    | `/books/files/:fileId/serve`                   | BookController.serveFile                     | —                            |     |               | HATCH-GET       | binary body: `api_get` returns it text-decoded               |
| 399 | POST   | `/books/files/:fileId/sessions`                | ReadingSessionController.saveSession         | —                            |     |               | HATCH-WRITE     |                                                              |
| 400 | POST   | `/books/links`                                 | BookLinkController.link                      | library_edit_metadata        |     |               | HATCH-WRITE     |                                                              |
| 401 | PATCH  | `/books/links/:groupId`                        | BookLinkController.setLead                   | library_edit_metadata        |     |               | HATCH-WRITE     |                                                              |
| 402 | POST   | `/books/merge`                                 | BookMergeController.merge                    | library_merge_books          |     |               | HATCH-WRITE     |                                                              |
| 403 | GET    | `/books/merge/jobs/:jobId`                     | BookMergeController.getJob                   | library_merge_books          |     |               | HATCH-GET       |                                                              |
| 404 | POST   | `/books/merge/preview`                         | BookMergeController.preview                  | library_merge_books          | yes |               | HATCH-READ-POST |                                                              |
| 405 | POST   | `/books/metadata-export/download`              | BookController.downloadMetadataExport        | library_download             | yes |               | HATCH-READ-POST |                                                              |
| 406 | POST   | `/books/metadata-export/preflight`             | BookController.metadataExportPreflight       | library_download             | yes |               | HATCH-READ-POST |                                                              |
| 407 | POST   | `/books/move`                                  | BookMoveController.move                      | library_edit_metadata        |     |               | HATCH-WRITE     |                                                              |
| 408 | POST   | `/books/move/preview`                          | BookMoveController.preview                   | library_edit_metadata        | yes |               | HATCH-READ-POST |                                                              |
| 409 | POST   | `/books/query`                                 | BookController.globalQuery                   | —                            | yes |               | DEDICATED       | `query_books`                                                |
| 410 | GET    | `/books/search`                                | BookController.searchBooks                   | —                            |     |               | DEDICATED       | `search_books`                                               |

### `/browse-counts`

| #   | Method | Path             | Handler                          | Permissions | RKS | Key-forbidden | Coverage  | Tool(s) / notes |
| --- | ------ | ---------------- | -------------------------------- | ----------- | --- | ------------- | --------- | --------------- |
| 411 | GET    | `/browse-counts` | BrowseCountsController.getCounts | —           |     |               | HATCH-GET |                 |

### `/cbz`

| #   | Method | Path                                  | Handler                    | Permissions | RKS | Key-forbidden | Coverage  | Tool(s) / notes                                |
| --- | ------ | ------------------------------------- | -------------------------- | ----------- | --- | ------------- | --------- | ---------------------------------------------- |
| 412 | GET    | `/cbz/files/:fileId/pages`            | CbzController.getPageCount | —           |     |               | HATCH-GET |                                                |
| 413 | GET    | `/cbz/files/:fileId/pages/:pageIndex` | CbzController.getPage      | —           |     |               | HATCH-GET | binary body: `api_get` returns it text-decoded |

### `/chapter-health`

| #   | Method | Path                               | Handler                               | Permissions           | RKS | Key-forbidden | Coverage    | Tool(s) / notes |
| --- | ------ | ---------------------------------- | ------------------------------------- | --------------------- | --- | ------------- | ----------- | --------------- |
| 414 | GET    | `/chapter-health/books`            | ChapterHealthController.list          | library_edit_metadata |     |               | HATCH-GET   |                 |
| 415 | POST   | `/chapter-health/lookups`          | ChapterHealthController.enqueue       | library_edit_metadata |     |               | HATCH-WRITE |                 |
| 416 | DELETE | `/chapter-health/lookups/:bookId`  | ChapterHealthController.dismissReview | library_edit_metadata |     |               | HATCH-WRITE |                 |
| 417 | DELETE | `/chapter-health/lookups/finished` | ChapterHealthController.clearFinished | library_edit_metadata |     |               | HATCH-WRITE |                 |
| 418 | DELETE | `/chapter-health/lookups/queued`   | ChapterHealthController.cancel        | library_edit_metadata |     |               | HATCH-WRITE |                 |
| 419 | GET    | `/chapter-health/lookups/state`    | ChapterHealthController.state         | library_edit_metadata |     |               | HATCH-GET   |                 |
| 420 | GET    | `/chapter-health/summary`          | ChapterHealthController.summary       | library_edit_metadata |     |               | HATCH-GET   |                 |

### `/collections`

| #   | Method | Path                                  | Handler                                    | Permissions | RKS | Key-forbidden | Coverage        | Tool(s) / notes                |
| --- | ------ | ------------------------------------- | ------------------------------------------ | ----------- | --- | ------------- | --------------- | ------------------------------ |
| 421 | GET    | `/collections`                        | CollectionController.findAll               | —           |     |               | DEDICATED       | `list_collections`             |
| 422 | POST   | `/collections`                        | CollectionController.create                | —           |     |               | DEDICATED       | `create_collection`            |
| 423 | DELETE | `/collections/:id`                    | CollectionController.remove                | —           |     |               | DEDICATED       | `delete_collection`            |
| 424 | GET    | `/collections/:id`                    | CollectionController.findOne               | —           |     |               | DEDICATED       | `get_collection`               |
| 425 | PATCH  | `/collections/:id`                    | CollectionController.update                | —           |     |               | DEDICATED       | `update_collection`            |
| 426 | DELETE | `/collections/:id/books`              | CollectionController.removeBooks           | —           |     |               | DEDICATED       | `remove_books_from_collection` |
| 427 | GET    | `/collections/:id/books`              | CollectionController.getBooks              | —           |     |               | DEDICATED       | `get_collection_books`         |
| 428 | POST   | `/collections/:id/books`              | CollectionController.addBooks              | —           |     |               | DEDICATED       | `add_books_to_collection`      |
| 429 | POST   | `/collections/:id/books/jump-buckets` | CollectionController.queryJumpBuckets      | —           | yes |               | HATCH-READ-POST |                                |
| 430 | POST   | `/collections/:id/books/query`        | CollectionController.queryBooks            | —           | yes |               | HATCH-READ-POST |                                |
| 431 | POST   | `/collections/membership`             | CollectionController.findAllWithMembership | —           |     |               | HATCH-WRITE     |                                |
| 432 | POST   | `/collections/reorder`                | CollectionController.reorder               | —           |     |               | HATCH-WRITE     |                                |

### `/custom-icons`

| #   | Method | Path                        | Handler                         | Permissions  | RKS | Key-forbidden | Coverage    | Tool(s) / notes                                |
| --- | ------ | --------------------------- | ------------------------------- | ------------ | --- | ------------- | ----------- | ---------------------------------------------- |
| 433 | GET    | `/custom-icons`             | CustomIconController.catalog    | —            |     |               | HATCH-GET   |                                                |
| 434 | POST   | `/custom-icons`             | CustomIconController.upload     | manage_icons |     |               | HATCH-WRITE |                                                |
| 435 | DELETE | `/custom-icons/:slug`       | CustomIconController.remove     | manage_icons |     |               | HATCH-WRITE |                                                |
| 436 | PATCH  | `/custom-icons/:slug`       | CustomIconController.update     | manage_icons |     |               | HATCH-WRITE |                                                |
| 437 | GET    | `/custom-icons/:slug.svg`   | CustomIconController.serveSvg   | —            |     |               | HATCH-GET   | binary body: `api_get` returns it text-decoded |
| 438 | PATCH  | `/custom-icons/:slug/svg`   | CustomIconController.replaceSvg | manage_icons |     |               | HATCH-WRITE |                                                |
| 439 | GET    | `/custom-icons/:slug/usage` | CustomIconController.usage      | —            |     |               | HATCH-GET   |                                                |
| 440 | POST   | `/custom-icons/bulk-delete` | CustomIconController.bulkDelete | manage_icons |     |               | HATCH-WRITE |                                                |
| 441 | GET    | `/custom-icons/manage`      | CustomIconController.list       | —            |     |               | HATCH-GET   |                                                |
| 442 | POST   | `/custom-icons/stage`       | CustomIconController.stage      | manage_icons |     |               | HATCH-WRITE |                                                |

### `/custom-metadata`

| #   | Method | Path                                    | Handler                                         | Permissions      | RKS | Key-forbidden | Coverage    | Tool(s) / notes               |
| --- | ------ | --------------------------------------- | ----------------------------------------------- | ---------------- | --- | ------------- | ----------- | ----------------------------- |
| 443 | GET    | `/custom-metadata/fields`               | CustomMetadataController.listFields             | manage_libraries |     |               | HATCH-GET   |                               |
| 444 | POST   | `/custom-metadata/fields`               | CustomMetadataController.createField            | manage_libraries |     |               | HATCH-WRITE |                               |
| 445 | DELETE | `/custom-metadata/fields/:id`           | CustomMetadataController.archiveField           | manage_libraries |     |               | HATCH-WRITE |                               |
| 446 | PATCH  | `/custom-metadata/fields/:id`           | CustomMetadataController.updateField            | manage_libraries |     |               | HATCH-WRITE |                               |
| 447 | DELETE | `/custom-metadata/fields/:id/permanent` | CustomMetadataController.deleteFieldPermanently | manage_libraries |     |               | HATCH-WRITE |                               |
| 448 | POST   | `/custom-metadata/fields/:id/restore`   | CustomMetadataController.restoreField           | manage_libraries |     |               | HATCH-WRITE |                               |
| 449 | GET    | `/custom-metadata/fields/active`        | CustomMetadataController.listActiveFields       | —                |     |               | DEDICATED   | `list_custom_metadata_fields` |
| 450 | PATCH  | `/custom-metadata/fields/reorder`       | CustomMetadataController.reorderFields          | manage_libraries |     |               | HATCH-WRITE |                               |

### `/dashboard`

| #   | Method | Path                                      | Handler                                  | Permissions | RKS | Key-forbidden | Coverage        | Tool(s) / notes                                  |
| --- | ------ | ----------------------------------------- | ---------------------------------------- | ----------- | --- | ------------- | --------------- | ------------------------------------------------ |
| 451 | POST   | `/dashboard/refresh`                      | DashboardController.refresh              | —           |     | App Attest    | **NONE-ATTEST** |                                                  |
| 452 | GET    | `/dashboard/scrollers/:type`              | DashboardController.getScroller          | —           |     |               | DEDICATED       | `get_book_shelf`                                 |
| 453 | POST   | `/dashboard/scrollers/batch`              | DashboardController.getScrollers         | —           |     |               | HATCH-WRITE     |                                                  |
| 454 | POST   | `/dashboard/widgets/batch`                | DashboardController.getWidgets           | —           |     |               | DEDICATED       | `list_currently_reading`, `get_dashboard_widget` |
| 455 | GET    | `/dashboard/widgets/currently-reading`    | DashboardController.getCurrentlyReading  | —           |     | App Attest    | **NONE-ATTEST** |                                                  |
| 456 | GET    | `/dashboard/widgets/diversity-score`      | DashboardController.getDiversityScore    | —           |     |               | DEDICATED       | `get_dashboard_widget`                           |
| 457 | GET    | `/dashboard/widgets/highlight-of-the-day` | DashboardController.getHighlightOfTheDay | —           |     | App Attest    | **NONE-ATTEST** |                                                  |
| 458 | GET    | `/dashboard/widgets/highlights`           | DashboardController.getHighlights        | —           |     | App Attest    | **NONE-ATTEST** |                                                  |
| 459 | GET    | `/dashboard/widgets/library-overview`     | DashboardController.getLibraryOverview   | —           |     |               | DEDICATED       | `get_dashboard_widget`                           |
| 460 | GET    | `/dashboard/widgets/long-wait`            | DashboardController.getLongWait          | —           |     |               | DEDICATED       | `get_dashboard_widget`                           |
| 461 | GET    | `/dashboard/widgets/monthly-challenge`    | DashboardController.getMonthlyChallenge  | —           |     | App Attest    | **NONE-ATTEST** |                                                  |
| 462 | GET    | `/dashboard/widgets/neglected-gems`       | DashboardController.getNeglectedGems     | —           |     |               | DEDICATED       | `get_dashboard_widget`                           |
| 463 | GET    | `/dashboard/widgets/reading-dna`          | DashboardController.getReadingDna        | —           |     |               | DEDICATED       | `get_dashboard_widget`                           |
| 464 | GET    | `/dashboard/widgets/reading-goal`         | DashboardController.getReadingGoal       | —           |     | App Attest    | **NONE-ATTEST** |                                                  |
| 465 | GET    | `/dashboard/widgets/reading-rhythm`       | DashboardController.getReadingRhythm     | —           |     | App Attest    | **NONE-ATTEST** |                                                  |
| 466 | GET    | `/dashboard/widgets/reading-streak`       | DashboardController.getReadingStreak     | —           |     | App Attest    | **NONE-ATTEST** |                                                  |
| 467 | GET    | `/dashboard/widgets/year-projection`      | DashboardController.getYearProjection    | —           |     | App Attest    | **NONE-ATTEST** |                                                  |

### `/djvu`

| #   | Method | Path                                        | Handler                     | Permissions | RKS | Key-forbidden | Coverage  | Tool(s) / notes                                |
| --- | ------ | ------------------------------------------- | --------------------------- | ----------- | --- | ------------- | --------- | ---------------------------------------------- |
| 468 | GET    | `/djvu/files/:fileId/pages`                 | DjvuController.getPageCount | —           |     |               | HATCH-GET |                                                |
| 469 | GET    | `/djvu/files/:fileId/pages/:pageIndex`      | DjvuController.getPage      | —           |     |               | HATCH-GET | binary body: `api_get` returns it text-decoded |
| 470 | GET    | `/djvu/files/:fileId/pages/:pageIndex/text` | DjvuController.getPageText  | —           |     |               | HATCH-GET |                                                |

### `/email`

| #   | Method | Path                                               | Handler                                     | Permissions  | RKS | Key-forbidden | Coverage    | Tool(s) / notes |
| --- | ------ | -------------------------------------------------- | ------------------------------------------- | ------------ | --- | ------------- | ----------- | --------------- |
| 471 | GET    | `/email/admin/log`                                 | EmailAdminLogController.findAll             | manage_email |     |               | HATCH-GET   |                 |
| 472 | GET    | `/email/log`                                       | EmailSendLogController.findForUser          | email_send   |     |               | HATCH-GET   |                 |
| 473 | DELETE | `/email/log/:id`                                   | EmailSendLogController.remove               | email_send   |     |               | HATCH-WRITE |                 |
| 474 | POST   | `/email/log/:id/resend`                            | EmailSendLogController.resend               | email_send   |     |               | HATCH-WRITE |                 |
| 475 | GET    | `/email/log/attention`                             | EmailSendLogController.attention            | email_send   |     |               | HATCH-GET   |                 |
| 476 | GET    | `/email/log/summary`                               | EmailSendLogController.summary              | email_send   |     |               | HATCH-GET   |                 |
| 477 | GET    | `/email/preferences`                               | EmailPreferencesController.findForUser      | email_send   |     |               | HATCH-GET   |                 |
| 478 | PUT    | `/email/preferences`                               | EmailPreferencesController.upsert           | email_send   |     |               | HATCH-WRITE |                 |
| 479 | GET    | `/email/providers`                                 | EmailProviderController.findAll             | email_send   |     |               | HATCH-GET   |                 |
| 480 | POST   | `/email/providers`                                 | EmailProviderController.create              | manage_email |     |               | HATCH-WRITE |                 |
| 481 | DELETE | `/email/providers/:id`                             | EmailProviderController.remove              | manage_email |     |               | HATCH-WRITE |                 |
| 482 | GET    | `/email/providers/:id`                             | EmailProviderController.findOne             | email_send   |     |               | HATCH-GET   |                 |
| 483 | PUT    | `/email/providers/:id`                             | EmailProviderController.update              | manage_email |     |               | HATCH-WRITE |                 |
| 484 | PATCH  | `/email/providers/:id/default`                     | EmailProviderController.setDefault          | email_send   |     |               | HATCH-WRITE |                 |
| 485 | PATCH  | `/email/providers/:id/share`                       | EmailProviderController.toggleShared        | manage_email |     |               | HATCH-WRITE |                 |
| 486 | PATCH  | `/email/providers/:id/system`                      | EmailProviderController.setSystemProvider   | manage_email |     |               | HATCH-WRITE |                 |
| 487 | POST   | `/email/providers/:id/test`                        | EmailProviderController.testConnection      | manage_email |     |               | HATCH-WRITE |                 |
| 488 | DELETE | `/email/providers/system`                          | EmailProviderController.clearSystemProvider | manage_email |     |               | HATCH-WRITE |                 |
| 489 | GET    | `/email/recipient-groups`                          | EmailRecipientGroupController.findAll       | email_send   |     |               | HATCH-GET   |                 |
| 490 | POST   | `/email/recipient-groups`                          | EmailRecipientGroupController.create        | email_send   |     |               | HATCH-WRITE |                 |
| 491 | DELETE | `/email/recipient-groups/:id`                      | EmailRecipientGroupController.remove        | email_send   |     |               | HATCH-WRITE |                 |
| 492 | GET    | `/email/recipient-groups/:id`                      | EmailRecipientGroupController.findOne       | email_send   |     |               | HATCH-GET   |                 |
| 493 | PUT    | `/email/recipient-groups/:id`                      | EmailRecipientGroupController.update        | email_send   |     |               | HATCH-WRITE |                 |
| 494 | POST   | `/email/recipient-groups/:id/members`              | EmailRecipientGroupController.addMember     | email_send   |     |               | HATCH-WRITE |                 |
| 495 | DELETE | `/email/recipient-groups/:id/members/:recipientId` | EmailRecipientGroupController.removeMember  | email_send   |     |               | HATCH-WRITE |                 |
| 496 | GET    | `/email/recipients`                                | EmailRecipientController.findAll            | email_send   |     |               | HATCH-GET   |                 |
| 497 | POST   | `/email/recipients`                                | EmailRecipientController.create             | email_send   |     |               | HATCH-WRITE |                 |
| 498 | DELETE | `/email/recipients/:id`                            | EmailRecipientController.remove             | email_send   |     |               | HATCH-WRITE |                 |
| 499 | GET    | `/email/recipients/:id`                            | EmailRecipientController.findOne            | email_send   |     |               | HATCH-GET   |                 |
| 500 | PUT    | `/email/recipients/:id`                            | EmailRecipientController.update             | email_send   |     |               | HATCH-WRITE |                 |
| 501 | PATCH  | `/email/recipients/:id/default`                    | EmailRecipientController.setDefault         | email_send   |     |               | HATCH-WRITE |                 |
| 502 | POST   | `/email/recipients/:id/test`                       | EmailRecipientController.sendTest           | email_send   |     |               | HATCH-WRITE |                 |
| 503 | POST   | `/email/send`                                      | EmailSendController.send                    | email_send   |     |               | HATCH-WRITE |                 |
| 504 | POST   | `/email/send/quick/:bookId`                        | EmailSendController.quickSend               | email_send   |     |               | HATCH-WRITE |                 |
| 505 | GET    | `/email/templates`                                 | EmailTemplateController.findAll             | email_send   |     |               | HATCH-GET   |                 |
| 506 | POST   | `/email/templates`                                 | EmailTemplateController.create              | email_send   |     |               | HATCH-WRITE |                 |
| 507 | DELETE | `/email/templates/:id`                             | EmailTemplateController.remove              | email_send   |     |               | HATCH-WRITE |                 |
| 508 | GET    | `/email/templates/:id`                             | EmailTemplateController.findOne             | email_send   |     |               | HATCH-GET   |                 |
| 509 | PUT    | `/email/templates/:id`                             | EmailTemplateController.update              | email_send   |     |               | HATCH-WRITE |                 |
| 510 | PATCH  | `/email/templates/:id/default`                     | EmailTemplateController.setDefault          | email_send   |     |               | HATCH-WRITE |                 |
| 511 | POST   | `/email/templates/:id/preview`                     | EmailTemplateController.preview             | email_send   |     |               | HATCH-WRITE |                 |
| 512 | POST   | `/email/templates/preview`                         | EmailTemplateController.previewText         | email_send   |     |               | HATCH-WRITE |                 |

### `/entity-manager`

| #   | Method | Path                                               | Handler                                        | Permissions           | RKS | Key-forbidden | Coverage    | Tool(s) / notes |
| --- | ------ | -------------------------------------------------- | ---------------------------------------------- | --------------------- | --- | ------------- | ----------- | --------------- |
| 513 | GET    | `/entity-manager/:entityType/browse`               | EntityManagerController.browse                 | library_edit_metadata |     |               | HATCH-GET   |                 |
| 514 | POST   | `/entity-manager/:entityType/bulk-delete`          | EntityManagerController.bulkDelete             | library_edit_metadata |     |               | HATCH-WRITE |                 |
| 515 | POST   | `/entity-manager/:entityType/delete`               | EntityManagerController.deleteEntity           | library_edit_metadata |     |               | HATCH-WRITE |                 |
| 516 | POST   | `/entity-manager/:entityType/duplicates/dismiss`   | EntityManagerController.dismissPair            | library_edit_metadata |     |               | HATCH-WRITE |                 |
| 517 | GET    | `/entity-manager/:entityType/duplicates/dismissed` | EntityManagerController.getDismissedPairs      | library_edit_metadata |     |               | HATCH-GET   |                 |
| 518 | POST   | `/entity-manager/:entityType/duplicates/refresh`   | EntityManagerController.refreshDuplicates      | library_edit_metadata |     |               | HATCH-WRITE |                 |
| 519 | GET    | `/entity-manager/:entityType/duplicates/scan`      | EntityManagerController.scanDuplicates         | library_edit_metadata |     |               | HATCH-GET   |                 |
| 520 | GET    | `/entity-manager/:entityType/duplicates/status`    | EntityManagerController.getDuplicateScanStatus | library_edit_metadata |     |               | HATCH-GET   |                 |
| 521 | POST   | `/entity-manager/:entityType/duplicates/undismiss` | EntityManagerController.undismissPair          | library_edit_metadata |     |               | HATCH-WRITE |                 |
| 522 | GET    | `/entity-manager/:entityType/info/:entityId`       | EntityManagerController.getEntityInfo          | library_edit_metadata |     |               | HATCH-GET   |                 |
| 523 | POST   | `/entity-manager/:entityType/merge`                | EntityManagerController.merge                  | library_edit_metadata |     |               | HATCH-WRITE |                 |
| 524 | POST   | `/entity-manager/:entityType/rename`               | EntityManagerController.rename                 | library_edit_metadata |     |               | HATCH-WRITE |                 |
| 525 | POST   | `/entity-manager/:entityType/split`                | EntityManagerController.split                  | library_edit_metadata |     |               | HATCH-WRITE |                 |

### `/epub`

| #   | Method | Path                                 | Handler                            | Permissions | RKS | Key-forbidden | Coverage  | Tool(s) / notes                                                                                                                   |
| --- | ------ | ------------------------------------ | ---------------------------------- | ----------- | --- | ------------- | --------- | --------------------------------------------------------------------------------------------------------------------------------- |
| 526 | GET    | `/epub/:bookId/file/*`               | EpubController.getFile             | —           |     |               | DEDICATED | `list_chapters`, `get_chapter`, `search_in_book`; catalog `*` segment never matches in matchRoutes                                |
| 527 | GET    | `/epub/:bookId/info`                 | EpubController.getBookInfo         | —           |     |               | DEDICATED | `list_chapters`, `get_chapter`, `search_in_book`                                                                                  |
| 528 | GET    | `/epub/:bookId/media-overlay`        | EpubController.getMediaOverlay     | —           |     |               | HATCH-GET |                                                                                                                                   |
| 529 | GET    | `/epub/:bookId/media-overlay/file/*` | EpubController.getMediaOverlayFile | —           |     |               | HATCH-GET | binary body: `api_get` returns it text-decoded; catalog `*` segment never matches; api_get sends it with a not-in-catalog warning |

### `/fonts`

| #   | Method | Path              | Handler                     | Permissions | RKS | Key-forbidden | Coverage    | Tool(s) / notes                                |
| --- | ------ | ----------------- | --------------------------- | ----------- | --- | ------------- | ----------- | ---------------------------------------------- |
| 530 | GET    | `/fonts`          | FontController.list         | —           |     |               | HATCH-GET   |                                                |
| 531 | DELETE | `/fonts/:id`      | FontController.remove       | —           |     |               | HATCH-WRITE |                                                |
| 532 | PATCH  | `/fonts/:id`      | FontController.update       | —           |     |               | HATCH-WRITE |                                                |
| 533 | GET    | `/fonts/:id/file` | FontController.serveFile    | —           |     |               | HATCH-GET   | binary body: `api_get` returns it text-decoded |
| 534 | PATCH  | `/fonts/families` | FontController.renameFamily | —           |     |               | HATCH-WRITE |                                                |
| 535 | POST   | `/fonts/upload`   | FontController.upload       | —           |     |               | HATCH-WRITE |                                                |
| 536 | GET    | `/fonts/usage`    | FontController.usage        | —           |     |               | HATCH-GET   |                                                |

### `/genres`

| #   | Method | Path                             | Handler                           | Permissions | RKS | Key-forbidden | Coverage        | Tool(s) / notes   |
| --- | ------ | -------------------------------- | --------------------------------- | ----------- | --- | ------------- | --------------- | ----------------- |
| 537 | GET    | `/genres`                        | GenresController.findAll          | —           |     |               | DEDICATED       | `list_genres`     |
| 538 | GET    | `/genres/:id`                    | GenresController.findOne          | —           |     |               | DEDICATED       | `get_genre`       |
| 539 | POST   | `/genres/:id/books/jump-buckets` | GenresController.queryJumpBuckets | —           | yes |               | HATCH-READ-POST |                   |
| 540 | POST   | `/genres/:id/books/query`        | GenresController.queryBooks       | —           | yes |               | DEDICATED       | `get_genre_books` |
| 541 | GET    | `/genres/:id/similar`            | GenresController.findSimilar      | —           |     |               | DEDICATED       | `get_genre`       |

### `/hardcover`

| #   | Method | Path                                  | Handler                                   | Permissions    | RKS | Key-forbidden | Coverage     | Tool(s) / notes                                                    |
| --- | ------ | ------------------------------------- | ----------------------------------------- | -------------- | --- | ------------- | ------------ | ------------------------------------------------------------------ |
| 542 | GET    | `/hardcover/books`                    | HardcoverController.listLinkedBooks       | hardcover_sync |     |               | HATCH-GET    |                                                                    |
| 543 | PATCH  | `/hardcover/books/:bookId/edition`    | HardcoverController.setEdition            | hardcover_sync |     |               | HATCH-WRITE  |                                                                    |
| 544 | GET    | `/hardcover/books/:bookId/editions`   | HardcoverController.listEditions          | hardcover_sync |     |               | HATCH-GET    |                                                                    |
| 545 | POST   | `/hardcover/books/:bookId/sync`       | HardcoverController.syncBook              | hardcover_sync |     |               | HATCH-WRITE  |                                                                    |
| 546 | GET    | `/hardcover/books/:bookId/sync-state` | HardcoverController.getBookSyncState      | hardcover_sync |     |               | HATCH-GET    |                                                                    |
| 547 | PATCH  | `/hardcover/books/:bookId/sync-state` | HardcoverController.updateBookSyncState   | hardcover_sync |     |               | HATCH-WRITE  |                                                                    |
| 548 | POST   | `/hardcover/import/apply`             | HardcoverController.applyImport           | hardcover_sync |     |               | HATCH-WRITE  |                                                                    |
| 549 | POST   | `/hardcover/import/preview`           | HardcoverController.previewImport         | hardcover_sync |     |               | HATCH-WRITE  |                                                                    |
| 550 | DELETE | `/hardcover/settings`                 | HardcoverController.disconnectUser        | hardcover_sync |     |               | HATCH-WRITE  |                                                                    |
| 551 | GET    | `/hardcover/settings`                 | HardcoverController.getSettings           | hardcover_sync |     |               | HATCH-GET    |                                                                    |
| 552 | PATCH  | `/hardcover/settings`                 | HardcoverController.upsertSettings        | hardcover_sync |     |               | HATCH-WRITE  |                                                                    |
| 553 | DELETE | `/hardcover/sync`                     | HardcoverController.cancelSync            | hardcover_sync |     |               | HATCH-WRITE  |                                                                    |
| 554 | POST   | `/hardcover/sync`                     | HardcoverController.startSync             | hardcover_sync |     |               | HATCH-WRITE  |                                                                    |
| 555 | GET    | `/hardcover/sync/pending`             | HardcoverController.getSyncPendingSummary | hardcover_sync |     |               | HATCH-GET    |                                                                    |
| 556 | GET    | `/hardcover/sync/status`              | HardcoverController.getSyncStatus         | hardcover_sync |     |               | HATCH-GET    |                                                                    |
| 557 | GET    | `/hardcover/sync/stream`              | HardcoverController.getSyncStatusStream   | hardcover_sync |     |               | **NONE-SSE** | @Sse route missing from admin-routes.json (generator ignores @Sse) |
| 558 | POST   | `/hardcover/validate-token`           | HardcoverController.validateToken         | hardcover_sync |     |               | HATCH-WRITE  |                                                                    |

### `/health`

| #   | Method | Path      | Handler                | Permissions | RKS | Key-forbidden | Coverage  | Tool(s) / notes   |
| --- | ------ | --------- | ---------------------- | ----------- | --- | ------------- | --------- | ----------------- |
| 559 | GET    | `/health` | HealthController.check | —           |     |               | DEDICATED | `get_server_info` |

### `/jobs`

| #   | Method | Path            | Handler                | Permissions | RKS | Key-forbidden | Coverage             | Tool(s) / notes |
| --- | ------ | --------------- | ---------------------- | ----------- | --- | ------------- | -------------------- | --------------- |
| 560 | GET    | `/jobs`         | JobsController.list    | —           |     | interactive   | **NONE-INTERACTIVE** |                 |
| 561 | POST   | `/jobs/actions` | JobsController.act     | —           |     | interactive   | **NONE-INTERACTIVE** |                 |
| 562 | GET    | `/jobs/summary` | JobsController.summary | —           |     | interactive   | **NONE-INTERACTIVE** |                 |

### `/kobo`

| #   | Method | Path                                                 | Handler                               | Permissions | RKS | Key-forbidden | Coverage    | Tool(s) / notes |
| --- | ------ | ---------------------------------------------------- | ------------------------------------- | ----------- | --- | ------------- | ----------- | --------------- |
| 563 | GET    | `/kobo/devices`                                      | KoboUserController.listDevices        | kobo_sync   |     |               | HATCH-GET   |                 |
| 564 | POST   | `/kobo/devices`                                      | KoboUserController.createDevice       | kobo_sync   |     |               | HATCH-WRITE |                 |
| 565 | DELETE | `/kobo/devices/:id`                                  | KoboUserController.revokeDevice       | kobo_sync   |     |               | HATCH-WRITE |                 |
| 566 | PATCH  | `/kobo/devices/:id`                                  | KoboUserController.renameDevice       | kobo_sync   |     |               | HATCH-WRITE |                 |
| 567 | GET    | `/kobo/devices/:id/books/:bookId/delivery`           | KoboUserController.getDelivery        | kobo_sync   |     |               | HATCH-GET   |                 |
| 568 | POST   | `/kobo/devices/:id/books/:bookId/replacement`        | KoboUserController.prepareReplacement | kobo_sync   |     |               | HATCH-WRITE |                 |
| 569 | GET    | `/kobo/devices/:id/replacements/:deliveryId`         | KoboUserController.getReplacement     | kobo_sync   |     |               | HATCH-GET   |                 |
| 570 | POST   | `/kobo/devices/:id/replacements/:deliveryId/cancel`  | KoboUserController.cancelReplacement  | kobo_sync   |     |               | HATCH-WRITE |                 |
| 571 | POST   | `/kobo/devices/:id/replacements/:deliveryId/confirm` | KoboUserController.confirmReplacement | kobo_sync   |     |               | HATCH-WRITE |                 |
| 572 | POST   | `/kobo/devices/:id/replacements/:deliveryId/offer`   | KoboUserController.offerReplacement   | kobo_sync   |     |               | HATCH-WRITE |                 |
| 573 | GET    | `/kobo/history`                                      | KoboUserController.listHistory        | kobo_sync   |     |               | HATCH-GET   |                 |
| 574 | GET    | `/kobo/settings`                                     | KoboUserController.getSettings        | kobo_sync   |     |               | HATCH-GET   |                 |
| 575 | PATCH  | `/kobo/settings`                                     | KoboUserController.updateSettings     | kobo_sync   |     |               | HATCH-WRITE |                 |

### `/koreader`

| #   | Method | Path                                                 | Handler                                         | Permissions   | RKS | Key-forbidden | Coverage    | Tool(s) / notes                                |
| --- | ------ | ---------------------------------------------------- | ----------------------------------------------- | ------------- | --- | ------------- | ----------- | ---------------------------------------------- |
| 576 | GET    | `/koreader/books/:bookId/progress`                   | KoreaderController.getBookProgress              | koreader_sync |     |               | HATCH-GET   |                                                |
| 577 | POST   | `/koreader/books/:bookId/reset-hold/release`         | KoreaderController.releaseResetHold             | koreader_sync |     |               | HATCH-WRITE |                                                |
| 578 | DELETE | `/koreader/credentials`                              | KoreaderController.deleteCredentials            | koreader_sync |     |               | HATCH-WRITE |                                                |
| 579 | GET    | `/koreader/credentials`                              | KoreaderController.getCredentials               | koreader_sync |     |               | HATCH-GET   |                                                |
| 580 | PATCH  | `/koreader/credentials`                              | KoreaderController.updateCredentials            | koreader_sync |     |               | HATCH-WRITE |                                                |
| 581 | POST   | `/koreader/credentials`                              | KoreaderController.createCredentials            | koreader_sync |     |               | HATCH-WRITE |                                                |
| 582 | GET    | `/koreader/devices`                                  | KoreaderController.getDevices                   | koreader_sync |     |               | HATCH-GET   |                                                |
| 583 | DELETE | `/koreader/devices/:deviceId`                        | KoreaderController.removeDevice                 | koreader_sync |     |               | HATCH-WRITE |                                                |
| 584 | PATCH  | `/koreader/devices/:deviceId`                        | KoreaderController.updateDevice                 | koreader_sync |     |               | HATCH-WRITE |                                                |
| 585 | PATCH  | `/koreader/devices/:deviceId/delivery-settings`      | KoreaderDeliveryController.updateSettings       | koreader_sync |     |               | HATCH-WRITE |                                                |
| 586 | DELETE | `/koreader/devices/:deviceId/file-naming-pattern`    | KoreaderController.clearDeviceFileNamingPattern | koreader_sync |     |               | HATCH-WRITE |                                                |
| 587 | PUT    | `/koreader/devices/:deviceId/file-naming-pattern`    | KoreaderController.setDeviceFileNamingPattern   | koreader_sync |     |               | HATCH-WRITE |                                                |
| 588 | DELETE | `/koreader/devices/:deviceId/name`                   | KoreaderController.clearDeviceName              | koreader_sync |     |               | HATCH-WRITE |                                                |
| 589 | PUT    | `/koreader/devices/:deviceId/name`                   | KoreaderController.setDeviceName                | koreader_sync |     |               | HATCH-WRITE |                                                |
| 590 | GET    | `/koreader/file-naming-pattern`                      | KoreaderController.getFileNamingPattern         | koreader_sync |     |               | HATCH-GET   |                                                |
| 591 | PUT    | `/koreader/file-naming-pattern`                      | KoreaderController.setFileNamingPattern         | koreader_sync |     |               | HATCH-WRITE |                                                |
| 592 | GET    | `/koreader/hash-links`                               | KoreaderController.listManualHashLinks          | koreader_sync |     |               | HATCH-GET   |                                                |
| 593 | DELETE | `/koreader/hash-links/:hash`                         | KoreaderController.unlinkManualHashLink         | koreader_sync |     |               | HATCH-WRITE |                                                |
| 594 | PATCH  | `/koreader/hash-links/:hash`                         | KoreaderController.relinkManualHashLink         | koreader_sync |     |               | HATCH-WRITE |                                                |
| 595 | GET    | `/koreader/plugin-package`                           | KoreaderController.downloadPluginPackage        | koreader_sync |     |               | HATCH-GET   | binary body: `api_get` returns it text-decoded |
| 596 | POST   | `/koreader/plugin/annotations`                       | KoreaderPluginController.uploadAnnotations      | —             |     |               | HATCH-WRITE |                                                |
| 597 | POST   | `/koreader/plugin/annotations/exchange`              | KoreaderPluginController.exchangeAnnotations    | —             |     |               | HATCH-WRITE |                                                |
| 598 | POST   | `/koreader/plugin/annotations/exchange-ack`          | KoreaderPluginController.exchangeAnnotationsAck | —             |     |               | HATCH-WRITE |                                                |
| 599 | POST   | `/koreader/plugin/annotations/pending`               | KoreaderPluginController.pendingAnnotationBooks | —             |     |               | HATCH-WRITE |                                                |
| 600 | POST   | `/koreader/plugin/book-states`                       | KoreaderPluginController.uploadBookStates       | —             |     |               | HATCH-WRITE |                                                |
| 601 | POST   | `/koreader/plugin/bookmarks/exchange`                | KoreaderPluginController.exchangeBookmarks      | —             |     |               | HATCH-WRITE |                                                |
| 602 | POST   | `/koreader/plugin/bookmarks/exchange-ack`            | KoreaderPluginController.exchangeBookmarksAck   | —             |     |               | HATCH-WRITE |                                                |
| 603 | GET    | `/koreader/plugin/catalog/authors/:authorId/photo`   | KoreaderCatalogController.authorPhoto           | —             |     |               | HATCH-GET   | binary body: `api_get` returns it text-decoded |
| 604 | GET    | `/koreader/plugin/catalog/books`                     | KoreaderCatalogController.books                 | —             |     |               | HATCH-GET   |                                                |
| 605 | GET    | `/koreader/plugin/catalog/books/:bookId`             | KoreaderCatalogController.bookDetail            | —             |     |               | HATCH-GET   |                                                |
| 606 | PUT    | `/koreader/plugin/catalog/books/:bookId/rating`      | KoreaderCatalogController.setRating             | —             |     |               | HATCH-WRITE |                                                |
| 607 | PUT    | `/koreader/plugin/catalog/books/:bookId/read-status` | KoreaderCatalogController.setReadStatus         | —             |     |               | HATCH-WRITE |                                                |
| 608 | GET    | `/koreader/plugin/catalog/books/:bookId/thumbnail`   | KoreaderCatalogController.thumbnail             | —             |     |               | HATCH-GET   | binary body: `api_get` returns it text-decoded |
| 609 | POST   | `/koreader/plugin/catalog/books/query`               | KoreaderCatalogController.booksQuery            | —             |     |               | HATCH-WRITE |                                                |
| 610 | GET    | `/koreader/plugin/catalog/dashboard`                 | KoreaderCatalogController.dashboard             | —             |     |               | HATCH-GET   |                                                |
| 611 | GET    | `/koreader/plugin/catalog/dashboard/discover`        | KoreaderCatalogController.discover              | —             |     |               | HATCH-GET   |                                                |
| 612 | GET    | `/koreader/plugin/catalog/dashboard/sections/:type`  | KoreaderCatalogController.dashboardSection      | —             |     |               | HATCH-GET   |                                                |
| 613 | GET    | `/koreader/plugin/catalog/files/:fileId/download`    | KoreaderCatalogController.download              | —             |     |               | HATCH-GET   | binary body: `api_get` returns it text-decoded |
| 614 | GET    | `/koreader/plugin/catalog/manifest`                  | KoreaderCatalogController.manifest              | —             |     |               | HATCH-GET   |                                                |
| 615 | GET    | `/koreader/plugin/catalog/root`                      | KoreaderCatalogController.root                  | —             |     |               | HATCH-GET   |                                                |
| 616 | GET    | `/koreader/plugin/catalog/sections/:section`         | KoreaderCatalogController.sections              | —             |     |               | HATCH-GET   |                                                |
| 617 | GET    | `/koreader/plugin/delivery-settings/:deviceId`       | KoreaderDeliveryController.getSettings          | —             |     |               | HATCH-GET   |                                                |
| 618 | PUT    | `/koreader/plugin/delivery-settings/:deviceId`       | KoreaderDeliveryController.updatePluginSettings | —             |     |               | HATCH-WRITE |                                                |
| 619 | POST   | `/koreader/plugin/match-check`                       | KoreaderPluginController.matchCheck             | —             |     |               | HATCH-WRITE |                                                |
| 620 | GET    | `/koreader/plugin/package`                           | KoreaderPluginController.downloadUpdatePackage  | —             |     |               | HATCH-GET   | binary body: `api_get` returns it text-decoded |
| 621 | POST   | `/koreader/plugin/page-stats`                        | KoreaderPluginController.uploadPageStats        | —             |     |               | HATCH-WRITE |                                                |
| 622 | POST   | `/koreader/plugin/progress`                          | KoreaderPluginController.bulkProgress           | —             |     |               | HATCH-WRITE |                                                |
| 623 | POST   | `/koreader/plugin/sweeps`                            | KoreaderPluginController.sweepComplete          | —             |     |               | HATCH-WRITE |                                                |
| 624 | GET    | `/koreader/plugin/version`                           | KoreaderPluginController.getVersion             | —             |     |               | HATCH-GET   |                                                |
| 625 | GET    | `/koreader/sync-status`                              | KoreaderController.getSyncStatus                | koreader_sync |     |               | HATCH-GET   |                                                |
| 626 | PUT    | `/koreader/syncs/progress`                           | KoreaderController.saveProgress                 | —             |     |               | HATCH-WRITE |                                                |
| 627 | GET    | `/koreader/syncs/progress/:document`                 | KoreaderController.getProgress                  | —             |     |               | HATCH-GET   |                                                |
| 628 | POST   | `/koreader/test-connection`                          | KoreaderController.testConnection               | koreader_sync |     |               | HATCH-WRITE |                                                |
| 629 | DELETE | `/koreader/unmatched-books`                          | KoreaderController.dismissAllUnmatchedBooks     | koreader_sync |     |               | HATCH-WRITE |                                                |
| 630 | GET    | `/koreader/unmatched-books`                          | KoreaderController.listUnmatchedBooks           | koreader_sync |     |               | HATCH-GET   |                                                |
| 631 | DELETE | `/koreader/unmatched-books/:hash`                    | KoreaderController.dismissUnmatchedBook         | koreader_sync |     |               | HATCH-WRITE |                                                |
| 632 | POST   | `/koreader/unmatched-books/:hash/link`               | KoreaderController.linkUnmatchedBook            | koreader_sync |     |               | HATCH-WRITE |                                                |
| 633 | GET    | `/koreader/unmatched-books/suggestions`              | KoreaderController.listUnmatchedBookSuggestions | koreader_sync |     |               | HATCH-GET   |                                                |
| 634 | GET    | `/koreader/users/auth`                               | KoreaderController.authenticateKoreader         | —             |     |               | HATCH-GET   |                                                |
| 635 | POST   | `/koreader/users/create`                             | KoreaderController.registerKoreader             | —             |     |               | HATCH-WRITE |                                                |

### `/libraries`

| #   | Method | Path                                     | Handler                                 | Permissions           | RKS | Key-forbidden | Coverage        | Tool(s) / notes           |
| --- | ------ | ---------------------------------------- | --------------------------------------- | --------------------- | --- | ------------- | --------------- | ------------------------- |
| 636 | GET    | `/libraries`                             | LibraryController.findAll               | —                     |     |               | DEDICATED       | `list_libraries`          |
| 637 | POST   | `/libraries`                             | LibraryController.create                | manage_libraries      |     |               | HATCH-WRITE     |                           |
| 638 | DELETE | `/libraries/:id`                         | LibraryController.remove                | manage_libraries      |     |               | HATCH-WRITE     |                           |
| 639 | GET    | `/libraries/:id`                         | LibraryController.findOne               | —                     |     |               | DEDICATED       | `get_library`             |
| 640 | PATCH  | `/libraries/:id`                         | LibraryController.update                | manage_libraries      |     |               | HATCH-WRITE     |                           |
| 641 | POST   | `/libraries/:id/books`                   | LibraryController.queryBooks            | —                     | yes |               | HATCH-READ-POST |                           |
| 642 | POST   | `/libraries/:id/books/facets`            | LibraryController.getBookFacets         | —                     | yes |               | DEDICATED       | `get_library_facets`      |
| 643 | POST   | `/libraries/:id/books/jump-buckets`      | LibraryController.queryJumpBuckets      | —                     | yes |               | HATCH-READ-POST |                           |
| 644 | POST   | `/libraries/:id/bulk-rename/execute`     | LibraryController.executeBulkRename     | manage_libraries      |     |               | HATCH-WRITE     |                           |
| 645 | GET    | `/libraries/:id/bulk-rename/preview`     | LibraryController.getBulkRenamePreview  | manage_libraries      |     |               | HATCH-GET       |                           |
| 646 | GET    | `/libraries/:id/bulk-rename/status`      | LibraryController.getBulkRenameStatus   | manage_libraries      |     |               | HATCH-GET       |                           |
| 647 | GET    | `/libraries/:id/recompute-added-at`      | LibraryController.getAddedAtRecompute   | manage_libraries      |     |               | HATCH-GET       |                           |
| 648 | POST   | `/libraries/:id/recompute-added-at`      | LibraryController.recomputeAddedAt      | manage_libraries      |     |               | HATCH-WRITE     |                           |
| 649 | GET    | `/libraries/:id/stats`                   | LibraryController.getStats              | —                     |     |               | DEDICATED       | `list_libraries`          |
| 650 | POST   | `/libraries/:id/upload`                  | UploadController.uploadBook             | library_upload        |     |               | HATCH-WRITE     |                           |
| 651 | POST   | `/libraries/:id/write-metadata-to-files` | LibraryController.writeMetadataToFiles  | library_edit_metadata |     |               | DEDICATED       | `write_metadata_to_files` |
| 652 | GET    | `/libraries/:libraryId/access`           | LibraryController.getAccess             | manage_libraries      |     |               | HATCH-GET       |                           |
| 653 | POST   | `/libraries/:libraryId/access`           | LibraryController.grantAccess           | manage_libraries      |     |               | HATCH-WRITE     |                           |
| 654 | DELETE | `/libraries/:libraryId/access/:userId`   | LibraryController.revokeAccess          | manage_libraries      |     |               | HATCH-WRITE     |                           |
| 655 | PATCH  | `/libraries/:libraryId/access/:userId`   | LibraryController.updateAccess          | manage_libraries      |     |               | HATCH-WRITE     |                           |
| 656 | GET    | `/libraries/overview`                    | LibraryController.getOverview           | manage_libraries      |     |               | HATCH-GET       |                           |
| 657 | POST   | `/libraries/prescan`                     | LibraryController.prescan               | manage_libraries      |     |               | HATCH-WRITE     |                           |
| 658 | POST   | `/libraries/regex-metadata/preview`      | LibraryController.previewRegexMetadata  | manage_libraries      | yes |               | HATCH-READ-POST |                           |
| 659 | POST   | `/libraries/regex-metadata/validate`     | LibraryController.validateRegexMetadata | manage_libraries      | yes |               | HATCH-READ-POST |                           |
| 660 | POST   | `/libraries/reorder`                     | LibraryController.reorder               | manage_libraries      |     |               | HATCH-WRITE     |                           |

### `/maintenance`

| #   | Method | Path                                                   | Handler                                           | Permissions                                 | RKS | Key-forbidden | Coverage    | Tool(s) / notes         |
| --- | ------ | ------------------------------------------------------ | ------------------------------------------------- | ------------------------------------------- | --- | ------------- | ----------- | ----------------------- |
| 661 | GET    | `/maintenance/missing-resources`                       | MissingResourcesController.getSummary             | library_delete_books                        |     |               | DEDICATED   | `get_missing_resources` |
| 662 | GET    | `/maintenance/missing-resources/books`                 | MissingResourcesController.listMissingBooks       | library_delete_books                        |     |               | HATCH-GET   |                         |
| 663 | POST   | `/maintenance/missing-resources/books/clean`           | MissingResourcesController.cleanMissingBooks      | library_delete_books                        |     |               | HATCH-WRITE |                         |
| 664 | GET    | `/maintenance/missing-resources/broken-covers`         | MissingResourcesController.listBrokenCovers       | library_delete_books                        |     |               | HATCH-GET   |                         |
| 665 | POST   | `/maintenance/missing-resources/broken-covers/clean`   | MissingResourcesController.cleanBrokenCovers      | library_delete_books, library_edit_metadata |     |               | HATCH-WRITE |                         |
| 666 | GET    | `/maintenance/missing-resources/orphaned-covers`       | MissingResourcesController.listOrphanedCoverDirs  | library_delete_books                        |     |               | HATCH-GET   |                         |
| 667 | POST   | `/maintenance/missing-resources/orphaned-covers/clean` | MissingResourcesController.cleanOrphanedCoverDirs | library_delete_books, manage_libraries      |     |               | HATCH-WRITE |                         |
| 668 | GET    | `/maintenance/missing-resources/sweep`                 | MissingResourcesController.getSweep               | library_delete_books                        |     |               | HATCH-GET   |                         |
| 669 | POST   | `/maintenance/missing-resources/sweep`                 | MissingResourcesController.startSweep             | library_delete_books                        |     |               | HATCH-WRITE |                         |

### `/metadata-cache`

| #   | Method | Path                     | Handler                              | Permissions            | RKS | Key-forbidden | Coverage    | Tool(s) / notes |
| --- | ------ | ------------------------ | ------------------------------------ | ---------------------- | --- | ------------- | ----------- | --------------- |
| 670 | DELETE | `/metadata-cache`        | MetadataCacheController.clear        | manage_metadata_config |     |               | HATCH-WRITE |                 |
| 671 | GET    | `/metadata-cache/config` | MetadataCacheController.getConfig    | manage_metadata_config |     |               | HATCH-GET   |                 |
| 672 | PUT    | `/metadata-cache/config` | MetadataCacheController.updateConfig | manage_metadata_config |     |               | HATCH-WRITE |                 |
| 673 | GET    | `/metadata-cache/stats`  | MetadataCacheController.getStats     | manage_metadata_config |     |               | HATCH-GET   |                 |

### `/metadata-fetch`

| #   | Method | Path                                | Handler                                     | Permissions            | RKS | Key-forbidden | Coverage  | Tool(s) / notes                                                                                |
| --- | ------ | ----------------------------------- | ------------------------------------------- | ---------------------- | --- | ------------- | --------- | ---------------------------------------------------------------------------------------------- |
| 674 | GET    | `/metadata-fetch/lookup`            | MetadataFetchController.lookup              | —                      |     |               | DEDICATED | `request_book`                                                                                 |
| 675 | GET    | `/metadata-fetch/providers`         | MetadataFetchController.listProviders       | —                      |     |               | HATCH-GET |                                                                                                |
| 676 | GET    | `/metadata-fetch/providers/runtime` | MetadataFetchController.listProviderRuntime | manage_metadata_config |     |               | HATCH-GET |                                                                                                |
| 677 | GET    | `/metadata-fetch/stream`            | MetadataFetchController.stream              | —                      |     |               | DEDICATED | `search_requestable_books`; @Sse route missing from admin-routes.json (generator ignores @Sse) |

### `/metadata-http-providers`

| #   | Method | Path                                 | Handler                                      | Permissions            | RKS | Key-forbidden | Coverage    | Tool(s) / notes |
| --- | ------ | ------------------------------------ | -------------------------------------------- | ---------------------- | --- | ------------- | ----------- | --------------- |
| 678 | GET    | `/metadata-http-providers`           | MetadataHttpProviderController.list          | manage_metadata_config |     |               | HATCH-GET   |                 |
| 679 | POST   | `/metadata-http-providers`           | MetadataHttpProviderController.create        | manage_metadata_config |     |               | HATCH-WRITE |                 |
| 680 | DELETE | `/metadata-http-providers/:id`       | MetadataHttpProviderController.remove        | manage_metadata_config |     |               | HATCH-WRITE |                 |
| 681 | PATCH  | `/metadata-http-providers/:id`       | MetadataHttpProviderController.update        | manage_metadata_config |     |               | HATCH-WRITE |                 |
| 682 | POST   | `/metadata-http-providers/:id/test`  | MetadataHttpProviderController.test          | manage_metadata_config |     |               | HATCH-WRITE |                 |
| 683 | GET    | `/metadata-http-providers/directory` | MetadataHttpProviderController.directoryList | manage_metadata_config |     |               | HATCH-GET   |                 |

### `/metadata-preferences`

| #   | Method | Path                                        | Handler                                            | Permissions            | RKS | Key-forbidden | Coverage    | Tool(s) / notes |
| --- | ------ | ------------------------------------------- | -------------------------------------------------- | ---------------------- | --- | ------------- | ----------- | --------------- |
| 684 | DELETE | `/metadata-preferences/global`              | MetadataPreferencesController.resetGlobal          | manage_metadata_config |     |               | HATCH-WRITE |                 |
| 685 | GET    | `/metadata-preferences/global`              | MetadataPreferencesController.getGlobal            | manage_metadata_config |     |               | HATCH-GET   |                 |
| 686 | PUT    | `/metadata-preferences/global`              | MetadataPreferencesController.setGlobal            | manage_metadata_config |     |               | HATCH-WRITE |                 |
| 687 | DELETE | `/metadata-preferences/libraries/:id`       | MetadataPreferencesController.resetLibraryToGlobal | manage_metadata_config |     |               | HATCH-WRITE |                 |
| 688 | GET    | `/metadata-preferences/libraries/:id`       | MetadataPreferencesController.getForLibrary        | manage_metadata_config |     |               | HATCH-GET   |                 |
| 689 | PUT    | `/metadata-preferences/libraries/:id`       | MetadataPreferencesController.setLibraryOverrides  | manage_metadata_config |     |               | HATCH-WRITE |                 |
| 690 | GET    | `/metadata-preferences/provider-links`      | ProviderLinkSettingsController.getSettings         | —                      |     |               | HATCH-GET   |                 |
| 691 | GET    | `/metadata-preferences/providers`           | ProviderConfigController.getConfig                 | manage_metadata_config |     |               | HATCH-GET   |                 |
| 692 | PUT    | `/metadata-preferences/providers`           | ProviderConfigController.updateConfig              | manage_metadata_config |     |               | HATCH-WRITE |                 |
| 693 | POST   | `/metadata-preferences/providers/:key/test` | ProviderConfigController.testProvider              | manage_metadata_config |     |               | HATCH-WRITE |                 |

### `/metadata-providers`

| #   | Method | Path                            | Handler                             | Permissions | RKS | Key-forbidden | Coverage  | Tool(s) / notes                                |
| --- | ------ | ------------------------------- | ----------------------------------- | ----------- | --- | ------------- | --------- | ---------------------------------------------- |
| 694 | GET    | `/metadata-providers/:key/icon` | MetadataProviderIconController.icon | —           |     |               | HATCH-GET | binary body: `api_get` returns it text-decoded |

### `/metadata-score`

| #   | Method | Path                                 | Handler                                        | Permissions         | RKS | Key-forbidden | Coverage    | Tool(s) / notes |
| --- | ------ | ------------------------------------ | ---------------------------------------------- | ------------------- | --- | ------------- | ----------- | --------------- |
| 695 | POST   | `/metadata-score/recalculate`        | MetadataScoreController.recalculate            | manage_app_settings |     |               | HATCH-WRITE |                 |
| 696 | GET    | `/metadata-score/recalculate/status` | MetadataScoreController.getRecalculationStatus | manage_app_settings |     |               | HATCH-GET   |                 |
| 697 | GET    | `/metadata-score/weights`            | MetadataScoreController.getWeights             | —                   |     |               | HATCH-GET   |                 |
| 698 | PATCH  | `/metadata-score/weights`            | MetadataScoreController.updateWeights          | manage_app_settings |     |               | HATCH-WRITE |                 |

### `/metadata`

| #   | Method | Path                    | Handler                             | Permissions | RKS | Key-forbidden | Coverage  | Tool(s) / notes    |
| --- | ------ | ----------------------- | ----------------------------------- | ----------- | --- | ------------- | --------- | ------------------ |
| 699 | GET    | `/metadata/authors`     | CatalogController.searchAuthors     | —           |     |               | DEDICATED | `suggest_metadata` |
| 700 | GET    | `/metadata/collections` | CatalogController.searchCollections | —           |     |               | DEDICATED | `suggest_metadata` |
| 701 | GET    | `/metadata/genres`      | CatalogController.searchGenres      | —           |     |               | DEDICATED | `suggest_metadata` |
| 702 | GET    | `/metadata/languages`   | CatalogController.searchLanguages   | —           |     |               | DEDICATED | `suggest_metadata` |
| 703 | GET    | `/metadata/narrators`   | CatalogController.searchNarrators   | —           |     |               | DEDICATED | `suggest_metadata` |
| 704 | GET    | `/metadata/publishers`  | CatalogController.searchPublishers  | —           |     |               | DEDICATED | `suggest_metadata` |
| 705 | GET    | `/metadata/series`      | CatalogController.searchSeries      | —           |     |               | DEDICATED | `suggest_metadata` |
| 706 | GET    | `/metadata/tags`        | CatalogController.searchTags        | —           |     |               | DEDICATED | `suggest_metadata` |

### `/migration`

| #   | Method | Path                                              | Handler                                     | Permissions         | RKS | Key-forbidden | Coverage    | Tool(s) / notes |
| --- | ------ | ------------------------------------------------- | ------------------------------------------- | ------------------- | --- | ------------- | ----------- | --------------- |
| 707 | POST   | `/migration/plans/:id/resolve-duplicates`         | MigrationController.resolveDuplicateMatches | manage_app_settings |     |               | HATCH-WRITE |                 |
| 708 | POST   | `/migration/plans/dry-run`                        | MigrationController.createDryRunPlan        | manage_app_settings |     |               | HATCH-WRITE |                 |
| 709 | POST   | `/migration/profiles`                             | MigrationController.createProfile           | manage_app_settings |     |               | HATCH-WRITE |                 |
| 710 | POST   | `/migration/runs/:id/cancel`                      | MigrationController.cancelRun               | manage_app_settings |     |               | HATCH-WRITE |                 |
| 711 | GET    | `/migration/runs/:id/progress`                    | MigrationController.getRunProgress          | manage_app_settings |     |               | HATCH-GET   |                 |
| 712 | GET    | `/migration/runs/:id/report`                      | MigrationController.getRunReport            | manage_app_settings |     |               | HATCH-GET   |                 |
| 713 | GET    | `/migration/runs/:id/report/export`               | MigrationController.exportRunReport         | manage_app_settings |     |               | HATCH-GET   |                 |
| 714 | POST   | `/migration/runs/:id/retry`                       | MigrationController.retryRun                | manage_app_settings |     |               | HATCH-WRITE |                 |
| 715 | POST   | `/migration/runs/live`                            | MigrationController.startLiveRun            | manage_app_settings |     |               | HATCH-WRITE |                 |
| 716 | POST   | `/migration/sources`                              | MigrationController.createSource            | manage_app_settings |     |               | HATCH-WRITE |                 |
| 717 | DELETE | `/migration/sources/:id`                          | MigrationController.resetSource             | manage_app_settings |     |               | HATCH-WRITE |                 |
| 718 | POST   | `/migration/sources/:id/path-mappings/validate`   | MigrationController.validatePathMappings    | manage_app_settings |     |               | HATCH-WRITE |                 |
| 719 | GET    | `/migration/sources/:id/path-prefixes`            | MigrationController.getSourcePathPrefixes   | manage_app_settings |     |               | HATCH-GET   |                 |
| 720 | GET    | `/migration/sources/:id/user-mapping-suggestions` | MigrationController.suggestUserMappings     | manage_app_settings |     |               | HATCH-GET   |                 |
| 721 | POST   | `/migration/sources/:id/validate`                 | MigrationController.validateSourceById      | manage_app_settings |     |               | HATCH-WRITE |                 |
| 722 | POST   | `/migration/sources/test`                         | MigrationController.testSource              | manage_app_settings |     |               | HATCH-WRITE |                 |
| 723 | GET    | `/migration/state`                                | MigrationController.getWorkflowState        | manage_app_settings |     |               | HATCH-GET   |                 |
| 724 | GET    | `/migration/supported-types`                      | MigrationController.listSupportedTypes      | manage_app_settings |     |               | HATCH-GET   |                 |
| 725 | GET    | `/migration/target-users`                         | MigrationController.listTargetUsers         | manage_app_settings |     |               | HATCH-GET   |                 |

### `/mobile`

| #   | Method | Path                                                | Handler                          | Permissions                  | RKS | Key-forbidden | Coverage        | Tool(s) / notes |
| --- | ------ | --------------------------------------------------- | -------------------------------- | ---------------------------- | --- | ------------- | --------------- | --------------- |
| 726 | GET    | `/mobile/books/:bookId/story-edits`                 | StoryEditsController.list        | —                            |     | App Attest    | **NONE-ATTEST** |                 |
| 727 | PUT    | `/mobile/books/:bookId/story-edits/:id`             | StoryEditsController.put         | —                            |     | App Attest    | **NONE-ATTEST** |                 |
| 728 | POST   | `/mobile/books/files/:fileId/locate-text`           | PageLocatorController.locateText | —                            |     | App Attest    | **NONE-ATTEST** |                 |
| 729 | GET    | `/mobile/books/files/:fileId/story-guide`           | StoryGuideContentController.read | —                            |     | App Attest    | **NONE-ATTEST** |                 |
| 730 | GET    | `/mobile/books/files/:fileId/story-guide/fixes`     | StoryGuideFixesController.list   | library_generate_story_guide |     | App Attest    | **NONE-ATTEST** |                 |
| 731 | PUT    | `/mobile/books/files/:fileId/story-guide/fixes/:id` | StoryGuideFixesController.put    | library_generate_story_guide |     | App Attest    | **NONE-ATTEST** |                 |
| 732 | POST   | `/mobile/reading-help`                              | ReadingHelpController.answer     | —                            |     | App Attest    | **NONE-ATTEST** |                 |
| 733 | POST   | `/mobile/shelf-match`                               | ShelfMatchController.match       | —                            |     | App Attest    | **NONE-ATTEST** |                 |
| 734 | POST   | `/mobile/vision-scan`                               | VisionScanController.scan        | —                            |     | App Attest    | **NONE-ATTEST** |                 |
| 735 | POST   | `/mobile/visual-match`                              | VisualMatchController.match      | —                            |     | App Attest    | **NONE-ATTEST** |                 |
| 736 | GET    | `/mobile/year-review/:year`                         | YearReviewController.getYear     | —                            |     | App Attest    | **NONE-ATTEST** |                 |

### `/notebook`

| #   | Method | Path                    | Handler                      | Permissions | RKS | Key-forbidden | Coverage        | Tool(s) / notes |
| --- | ------ | ----------------------- | ---------------------------- | ----------- | --- | ------------- | --------------- | --------------- |
| 737 | GET    | `/notebook/books`       | NotebookController.books     | —           |     | App Attest    | **NONE-ATTEST** |                 |
| 738 | GET    | `/notebook/entries`     | NotebookController.entries   | —           |     | App Attest    | **NONE-ATTEST** |                 |
| 739 | GET    | `/notebook/on-this-day` | NotebookController.onThisDay | —           |     | App Attest    | **NONE-ATTEST** |                 |
| 740 | GET    | `/notebook/overview`    | NotebookController.overview  | —           |     | App Attest    | **NONE-ATTEST** |                 |
| 741 | GET    | `/notebook/review`      | NotebookController.review    | —           |     | App Attest    | **NONE-ATTEST** |                 |
| 742 | GET    | `/notebook/trash`       | NotebookController.trash     | —           |     |               | HATCH-GET       |                 |

### `/notifications`

| #   | Method | Path                          | Handler                               | Permissions         | RKS | Key-forbidden | Coverage    | Tool(s) / notes |
| --- | ------ | ----------------------------- | ------------------------------------- | ------------------- | --- | ------------- | ----------- | --------------- |
| 743 | DELETE | `/notifications`              | NotificationController.clearAll       | notification_access |     |               | HATCH-WRITE |                 |
| 744 | GET    | `/notifications`              | NotificationController.list           | notification_access |     |               | HATCH-GET   |                 |
| 745 | DELETE | `/notifications/:id`          | NotificationController.dismiss        | notification_access |     |               | HATCH-WRITE |                 |
| 746 | PATCH  | `/notifications/:id/read`     | NotificationController.markAsRead     | notification_access |     |               | HATCH-WRITE |                 |
| 747 | PATCH  | `/notifications/read-all`     | NotificationController.markAllAsRead  | notification_access |     |               | HATCH-WRITE |                 |
| 748 | GET    | `/notifications/unread-count` | NotificationController.getUnreadCount | notification_access |     |               | HATCH-GET   |                 |

### `/opds`

| #   | Method | Path    | Handler             | Permissions | RKS | Key-forbidden | Coverage  | Tool(s) / notes |
| --- | ------ | ------- | ------------------- | ----------- | --- | ------------- | --------- | --------------- |
| 749 | GET    | `/opds` | OpdsController.root | —           |     |               | HATCH-GET |                 |

### `/opds-users`

| #   | Method | Path              | Handler                    | Permissions | RKS | Key-forbidden | Coverage    | Tool(s) / notes |
| --- | ------ | ----------------- | -------------------------- | ----------- | --- | ------------- | ----------- | --------------- |
| 750 | GET    | `/opds-users`     | OpdsUserController.findAll | opds_access |     |               | HATCH-GET   |                 |
| 751 | POST   | `/opds-users`     | OpdsUserController.create  | opds_access |     |               | HATCH-WRITE |                 |
| 752 | DELETE | `/opds-users/:id` | OpdsUserController.delete  | opds_access |     |               | HATCH-WRITE |                 |
| 753 | PATCH  | `/opds-users/:id` | OpdsUserController.update  | opds_access |     |               | HATCH-WRITE |                 |

### `/opds`

| #   | Method | Path                      | Handler                          | Permissions | RKS | Key-forbidden | Coverage  | Tool(s) / notes                                |
| --- | ------ | ------------------------- | -------------------------------- | ----------- | --- | ------------- | --------- | ---------------------------------------------- |
| 754 | GET    | `/opds/:bookId/cover`     | OpdsController.cover             | —           |     |               | HATCH-GET | binary body: `api_get` returns it text-decoded |
| 755 | GET    | `/opds/:bookId/download`  | OpdsController.download          | —           |     |               | HATCH-GET | binary body: `api_get` returns it text-decoded |
| 756 | GET    | `/opds/:bookId/thumbnail` | OpdsController.thumbnail         | —           |     |               | HATCH-GET | binary body: `api_get` returns it text-decoded |
| 757 | GET    | `/opds/authors`           | OpdsController.authors           | —           |     |               | HATCH-GET |                                                |
| 758 | GET    | `/opds/catalog`           | OpdsController.catalog           | —           |     |               | HATCH-GET |                                                |
| 759 | GET    | `/opds/collections`       | OpdsController.collections       | —           |     |               | HATCH-GET |                                                |
| 760 | GET    | `/opds/libraries`         | OpdsController.libraries         | —           |     |               | HATCH-GET |                                                |
| 761 | GET    | `/opds/recent`            | OpdsController.recent            | —           |     |               | HATCH-GET |                                                |
| 762 | GET    | `/opds/search.opds`       | OpdsController.searchDescription | —           |     |               | HATCH-GET |                                                |
| 763 | GET    | `/opds/series`            | OpdsController.series            | —           |     |               | HATCH-GET |                                                |
| 764 | GET    | `/opds/smart-scopes`      | OpdsController.smartScopes       | —           |     |               | HATCH-GET |                                                |
| 765 | GET    | `/opds/surprise`          | OpdsController.surprise          | —           |     |               | HATCH-GET |                                                |

### `/path`

| #   | Method | Path              | Handler                        | Permissions      | RKS | Key-forbidden | Coverage    | Tool(s) / notes |
| --- | ------ | ----------------- | ------------------------------ | ---------------- | --- | ------------- | ----------- | --------------- |
| 766 | GET    | `/path`           | PathController.listDirectories | manage_libraries |     |               | HATCH-GET   |                 |
| 767 | POST   | `/path`           | PathController.createFolder    | manage_libraries |     |               | HATCH-WRITE |                 |
| 768 | GET    | `/path/config`    | PathController.getConfig       | manage_libraries |     |               | HATCH-GET   |                 |
| 769 | GET    | `/path/inspect`   | PathController.inspect         | manage_libraries |     |               | HATCH-GET   |                 |
| 770 | GET    | `/path/listing`   | PathController.listFolder      | manage_libraries |     |               | HATCH-GET   |                 |
| 771 | GET    | `/path/places`    | PathController.places          | manage_libraries |     |               | HATCH-GET   |                 |
| 772 | GET    | `/path/search`    | PathController.search          | manage_libraries |     |               | HATCH-GET   |                 |
| 773 | POST   | `/path/summaries` | PathController.summarize       | manage_libraries |     |               | HATCH-WRITE |                 |
| 774 | GET    | `/path/unclaimed` | PathController.unclaimed       | manage_libraries |     |               | HATCH-GET   |                 |

### `/read-aloud-jobs`

| #   | Method | Path                              | Handler                     | Permissions                 | RKS | Key-forbidden | Coverage    | Tool(s) / notes |
| --- | ------ | --------------------------------- | --------------------------- | --------------------------- | --- | ------------- | ----------- | --------------- |
| 775 | DELETE | `/read-aloud-jobs/:jobId`         | ReadAloudController.cancel  | library_generate_read_aloud |     |               | HATCH-WRITE |                 |
| 776 | GET    | `/read-aloud-jobs/:jobId`         | ReadAloudController.get     | library_generate_read_aloud |     |               | HATCH-GET   |                 |
| 777 | POST   | `/read-aloud-jobs/:jobId/dismiss` | ReadAloudController.dismiss | library_generate_read_aloud |     |               | HATCH-WRITE |                 |
| 778 | GET    | `/read-aloud-jobs/:jobId/events`  | ReadAloudController.events  | library_generate_read_aloud |     |               | HATCH-GET   |                 |
| 779 | POST   | `/read-aloud-jobs/:jobId/pause`   | ReadAloudController.pause   | library_generate_read_aloud |     |               | HATCH-WRITE |                 |
| 780 | POST   | `/read-aloud-jobs/:jobId/publish` | ReadAloudController.publish | library_generate_read_aloud |     |               | HATCH-WRITE |                 |
| 781 | GET    | `/read-aloud-jobs/:jobId/report`  | ReadAloudController.report  | library_generate_read_aloud |     |               | HATCH-GET   |                 |
| 782 | POST   | `/read-aloud-jobs/:jobId/resume`  | ReadAloudController.resume  | library_generate_read_aloud |     |               | HATCH-WRITE |                 |
| 783 | POST   | `/read-aloud-jobs/:jobId/resync`  | ReadAloudController.resync  | library_generate_read_aloud |     |               | HATCH-WRITE |                 |
| 784 | POST   | `/read-aloud-jobs/:jobId/retry`   | ReadAloudController.retry   | library_generate_read_aloud |     |               | HATCH-WRITE |                 |

### `/reader`

| #   | Method | Path                              | Handler                                      | Permissions | RKS | Key-forbidden | Coverage    | Tool(s) / notes |
| --- | ------ | --------------------------------- | -------------------------------------------- | ----------- | --- | ------------- | ----------- | --------------- |
| 785 | GET    | `/reader/defaults`                | ReaderPreferencesController.getAllDefaults   | —           |     |               | HATCH-GET   |                 |
| 786 | DELETE | `/reader/defaults/:formatGroup`   | ReaderPreferencesController.deleteDefault    | —           |     |               | HATCH-WRITE |                 |
| 787 | PATCH  | `/reader/defaults/:formatGroup`   | ReaderPreferencesController.patchDefault     | —           |     |               | HATCH-WRITE |                 |
| 788 | PUT    | `/reader/defaults/:formatGroup`   | ReaderPreferencesController.upsertDefault    | —           |     |               | HATCH-WRITE |                 |
| 789 | DELETE | `/reader/preferences/:bookFileId` | ReaderPreferencesController.deletePreference | —           |     |               | HATCH-WRITE |                 |
| 790 | GET    | `/reader/preferences/:bookFileId` | ReaderPreferencesController.getPreference    | —           |     |               | HATCH-GET   |                 |
| 791 | PATCH  | `/reader/preferences/:bookFileId` | ReaderPreferencesController.patchPreference  | —           |     |               | HATCH-WRITE |                 |
| 792 | PUT    | `/reader/preferences/:bookFileId` | ReaderPreferencesController.upsertPreference | —           |     |               | HATCH-WRITE |                 |

### `/reading-history`

| #   | Method | Path                                 | Handler                            | Permissions | RKS | Key-forbidden | Coverage    | Tool(s) / notes               |
| --- | ------ | ------------------------------------ | ---------------------------------- | ----------- | --- | ------------- | ----------- | ----------------------------- |
| 793 | GET    | `/reading-history`                   | ReadingHistoryController.list      | —           |     |               | DEDICATED   | `get_reading_history`         |
| 794 | GET    | `/reading-history/:attemptId/marks`  | ReadingHistoryController.marks     | —           |     |               | DEDICATED   | `get_reading_history_marks`   |
| 795 | PATCH  | `/reading-history/:attemptId/rating` | ReadingHistoryController.setRating | —           |     |               | HATCH-WRITE |                               |
| 796 | GET    | `/reading-history/summary`           | ReadingHistoryController.summary   | —           |     |               | DEDICATED   | `get_reading_history_summary` |

### `/reading-insights-sharing`

| #   | Method | Path                                          | Handler                                             | Permissions | RKS | Key-forbidden | Coverage    | Tool(s) / notes |
| --- | ------ | --------------------------------------------- | --------------------------------------------------- | ----------- | --- | ------------- | ----------- | --------------- |
| 797 | GET    | `/reading-insights-sharing/me`                | ReadingInsightsSharingController.getMySettings      | —           |     |               | HATCH-GET   |                 |
| 798 | PATCH  | `/reading-insights-sharing/me`                | ReadingInsightsSharingController.updateMySettings   | —           |     |               | HATCH-WRITE |                 |
| 799 | GET    | `/reading-insights-sharing/me/access-history` | ReadingInsightsSharingController.getMyAccessHistory | —           |     |               | HATCH-GET   |                 |
| 800 | GET    | `/reading-insights-sharing/me/preview`        | ReadingInsightsSharingController.getMyPreview       | —           |     |               | HATCH-GET   |                 |

### `/reading-progress`

| #   | Method | Path                        | Handler                         | Permissions | RKS | Key-forbidden | Coverage    | Tool(s) / notes         |
| --- | ------ | --------------------------- | ------------------------------- | ----------- | --- | ------------- | ----------- | ----------------------- |
| 801 | GET    | `/reading-progress`         | ReadingProgressController.list  | —           |     |               | DEDICATED   | `list_reading_progress` |
| 802 | PUT    | `/reading-progress`         | ReadingProgressController.save  | —           |     |               | HATCH-WRITE |                         |
| 803 | DELETE | `/reading-progress/:fileId` | ReadingProgressController.clear | —           |     |               | HATCH-WRITE |                         |

### `/readwise`

| #   | Method | Path                       | Handler                           | Permissions   | RKS | Key-forbidden | Coverage    | Tool(s) / notes |
| --- | ------ | -------------------------- | --------------------------------- | ------------- | --- | ------------- | ----------- | --------------- |
| 804 | GET    | `/readwise/settings`       | ReadwiseController.getSettings    | readwise_sync |     |               | HATCH-GET   |                 |
| 805 | PATCH  | `/readwise/settings`       | ReadwiseController.upsertSettings | readwise_sync |     |               | HATCH-WRITE |                 |
| 806 | POST   | `/readwise/validate-token` | ReadwiseController.validateToken  | readwise_sync |     |               | HATCH-WRITE |                 |

### `/release-notes`

| #   | Method | Path             | Handler                    | Permissions | RKS | Key-forbidden | Coverage  | Tool(s) / notes |
| --- | ------ | ---------------- | -------------------------- | ----------- | --- | ------------- | --------- | --------------- |
| 807 | GET    | `/release-notes` | ReleaseNotesController.get | —           |     |               | HATCH-GET |                 |

### `/scanner`

| #   | Method | Path                                            | Handler                                | Permissions      | RKS | Key-forbidden | Coverage    | Tool(s) / notes          |
| --- | ------ | ----------------------------------------------- | -------------------------------------- | ---------------- | --- | ------------- | ----------- | ------------------------ |
| 808 | GET    | `/scanner/libraries/:id/reapply-regex-metadata` | ScannerController.getRegexReapply      | manage_libraries |     |               | HATCH-GET   |                          |
| 809 | POST   | `/scanner/libraries/:id/reapply-regex-metadata` | ScannerController.reapplyRegexMetadata | manage_libraries |     |               | HATCH-WRITE |                          |
| 810 | POST   | `/scanner/libraries/:id/refresh-covers`         | ScannerController.refreshCovers        | manage_libraries |     |               | DEDICATED   | `refresh_library_covers` |
| 811 | POST   | `/scanner/libraries/:id/scan`                   | ScannerController.scan                 | manage_libraries |     |               | DEDICATED   | `scan_library`           |
| 812 | GET    | `/scanner/libraries/:id/scan-history`           | ScannerController.scanHistory          | manage_libraries |     |               | DEDICATED   | `get_scan_history`       |

### `/search`

| #   | Method | Path      | Handler                 | Permissions | RKS | Key-forbidden | Coverage  | Tool(s) / notes  |
| --- | ------ | --------- | ----------------------- | ----------- | --- | ------------- | --------- | ---------------- |
| 813 | GET    | `/search` | SearchController.search | —           |     |               | DEDICATED | `search_library` |

### `/series`

| #   | Method | Path                                   | Handler                       | Permissions | RKS | Key-forbidden | Coverage  | Tool(s) / notes        |
| --- | ------ | -------------------------------------- | ----------------------------- | ----------- | --- | ------------- | --------- | ---------------------- |
| 814 | GET    | `/series`                              | SeriesController.findAll      | —           |     |               | DEDICATED | `list_series`          |
| 815 | GET    | `/series/:seriesId/books`              | SeriesController.findBooks    | —           |     |               | DEDICATED | `get_series_books`     |
| 816 | GET    | `/series/:seriesId/books/:bookId/next` | SeriesController.findNextBook | —           |     |               | DEDICATED | `get_next_series_book` |

### `/server-fonts`

| #   | Method | Path                     | Handler                           | Permissions         | RKS | Key-forbidden | Coverage    | Tool(s) / notes |
| --- | ------ | ------------------------ | --------------------------------- | ------------------- | --- | ------------- | ----------- | --------------- |
| 817 | GET    | `/server-fonts`          | ServerFontController.list         | —                   |     |               | HATCH-GET   |                 |
| 818 | DELETE | `/server-fonts/:id`      | ServerFontController.remove       | manage_app_settings |     |               | HATCH-WRITE |                 |
| 819 | PATCH  | `/server-fonts/:id`      | ServerFontController.update       | manage_app_settings |     |               | HATCH-WRITE |                 |
| 820 | GET    | `/server-fonts/:id/file` | ServerFontController.serveFile    | —                   |     |               | HATCH-GET   |                 |
| 821 | PATCH  | `/server-fonts/families` | ServerFontController.renameFamily | manage_app_settings |     |               | HATCH-WRITE |                 |
| 822 | POST   | `/server-fonts/upload`   | ServerFontController.upload       | manage_app_settings |     |               | HATCH-WRITE |                 |
| 823 | GET    | `/server-fonts/usage`    | ServerFontController.usage        | manage_app_settings |     |               | HATCH-GET   |                 |

### `/server-identity`

| #   | Method | Path               | Handler                              | Permissions | RKS | Key-forbidden | Coverage  | Tool(s) / notes |
| --- | ------ | ------------------ | ------------------------------------ | ----------- | --- | ------------- | --------- | --------------- |
| 824 | GET    | `/server-identity` | ServerIdentityController.getIdentity | —           |     |               | HATCH-GET |                 |

### `/setup-overview`

| #   | Method | Path              | Handler                     | Permissions         | RKS | Key-forbidden | Coverage  | Tool(s) / notes |
| --- | ------ | ----------------- | --------------------------- | ------------------- | --- | ------------- | --------- | --------------- |
| 825 | GET    | `/setup-overview` | SetupOverviewController.get | manage_app_settings |     |               | HATCH-GET |                 |

### `/shared-reading-insights`

| #   | Method | Path                                             | Handler                                           | Permissions        | RKS | Key-forbidden | Coverage    | Tool(s) / notes |
| --- | ------ | ------------------------------------------------ | ------------------------------------------------- | ------------------ | --- | ------------- | ----------- | --------------- |
| 826 | GET    | `/shared-reading-insights/:userId/detailed`      | SharedReadingInsightsController.getDetailed       | view_user_activity |     |               | HATCH-GET   |                 |
| 827 | GET    | `/shared-reading-insights/:userId/summary`       | SharedReadingInsightsController.getSummary        | view_user_activity |     |               | HATCH-GET   |                 |
| 828 | POST   | `/shared-reading-insights/:userId/view-sessions` | SharedReadingInsightsController.createViewSession | view_user_activity |     |               | HATCH-WRITE |                 |

### `/smart-scopes`

| #   | Method | Path                                   | Handler                                | Permissions | RKS | Key-forbidden | Coverage        | Tool(s) / notes         |
| --- | ------ | -------------------------------------- | -------------------------------------- | ----------- | --- | ------------- | --------------- | ----------------------- |
| 829 | GET    | `/smart-scopes`                        | SmartScopeController.findAll           | —           |     |               | DEDICATED       | `list_smart_scopes`     |
| 830 | POST   | `/smart-scopes`                        | SmartScopeController.create            | —           |     |               | HATCH-WRITE     |                         |
| 831 | DELETE | `/smart-scopes/:id`                    | SmartScopeController.remove            | —           |     |               | HATCH-WRITE     |                         |
| 832 | GET    | `/smart-scopes/:id`                    | SmartScopeController.findOne           | —           |     |               | HATCH-GET       |                         |
| 833 | PATCH  | `/smart-scopes/:id`                    | SmartScopeController.update            | —           |     |               | HATCH-WRITE     |                         |
| 834 | GET    | `/smart-scopes/:id/books`              | SmartScopeController.executeSmartScope | —           |     | App Attest    | **NONE-ATTEST** |                         |
| 835 | POST   | `/smart-scopes/:id/books/jump-buckets` | SmartScopeController.queryJumpBuckets  | —           | yes |               | HATCH-READ-POST |                         |
| 836 | POST   | `/smart-scopes/:id/books/query`        | SmartScopeController.queryBooks        | —           | yes |               | DEDICATED       | `get_smart_scope_books` |
| 837 | PUT    | `/smart-scopes/:id/kobo-sync`          | SmartScopeController.setKoboSync       | —           |     |               | HATCH-WRITE     |                         |
| 838 | POST   | `/smart-scopes/reorder`                | SmartScopeController.reorder           | —           |     |               | HATCH-WRITE     |                         |

### `/statistics`

| #   | Method | Path                                        | Handler                                             | Permissions | RKS | Key-forbidden | Coverage  | Tool(s) / notes                                          |
| --- | ------ | ------------------------------------------- | --------------------------------------------------- | ----------- | --- | ------------- | --------- | -------------------------------------------------------- |
| 839 | GET    | `/statistics/acquisition-lag-scatter`       | StatisticsController.getAcquisitionLagScatter       | —           |     |               | DEDICATED | `get_library_statistic`; ⚠ STALE param handling (see §5) |
| 840 | GET    | `/statistics/books-added-over-time`         | StatisticsController.getBooksAddedOverTime          | —           |     |               | DEDICATED | `get_library_statistic`; ⚠ STALE param handling (see §5) |
| 841 | GET    | `/statistics/format-distribution`           | StatisticsController.getFormatDistribution          | —           |     |               | DEDICATED | `get_library_statistic`; ⚠ STALE param handling (see §5) |
| 842 | GET    | `/statistics/format-share-over-time`        | StatisticsController.getFormatShareOverTime         | —           |     |               | DEDICATED | `get_library_statistic`; ⚠ STALE param handling (see §5) |
| 843 | GET    | `/statistics/genre-cooccurrence`            | StatisticsController.getGenreCooccurrence           | —           |     |               | DEDICATED | `get_library_statistic`; ⚠ STALE param handling (see §5) |
| 844 | GET    | `/statistics/genre-distribution`            | StatisticsController.getGenreDistribution           | —           |     |               | DEDICATED | `get_library_statistic`; ⚠ STALE param handling (see §5) |
| 845 | GET    | `/statistics/language-distribution`         | StatisticsController.getLanguageDistribution        | —           |     |               | DEDICATED | `get_library_statistic`; ⚠ STALE param handling (see §5) |
| 846 | GET    | `/statistics/largest-books`                 | StatisticsController.getLargestBooks                | —           |     |               | DEDICATED | `get_library_statistic`; ⚠ STALE param handling (see §5) |
| 847 | GET    | `/statistics/library-integrity-gauge`       | StatisticsController.getLibraryIntegrityGauge       | —           |     |               | DEDICATED | `get_library_statistic`; ⚠ STALE param handling (see §5) |
| 848 | GET    | `/statistics/library-metadata-completeness` | StatisticsController.getLibraryMetadataCompleteness | —           |     |               | DEDICATED | `get_library_statistic`; ⚠ STALE param handling (see §5) |
| 849 | GET    | `/statistics/metadata-completeness`         | StatisticsController.getMetadataCompleteness        | —           |     |               | DEDICATED | `get_library_statistic`; ⚠ STALE param handling (see §5) |
| 850 | GET    | `/statistics/metadata-freshness-gauge`      | StatisticsController.getMetadataFreshnessGauge      | —           |     |               | DEDICATED | `get_library_statistic`; ⚠ STALE param handling (see §5) |
| 851 | GET    | `/statistics/metadata-score-distribution`   | StatisticsController.getMetadataScoreDistribution   | —           |     |               | DEDICATED | `get_library_statistic`; ⚠ STALE param handling (see §5) |
| 852 | GET    | `/statistics/page-count-distribution`       | StatisticsController.getPageCountDistribution       | —           |     |               | DEDICATED | `get_library_statistic`; ⚠ STALE param handling (see §5) |
| 853 | GET    | `/statistics/publication-decade`            | StatisticsController.getPublicationDecade           | —           |     |               | DEDICATED | `get_library_statistic`; ⚠ STALE param handling (see §5) |
| 854 | GET    | `/statistics/publication-year-timeline`     | StatisticsController.getPublicationYearTimeline     | —           |     |               | DEDICATED | `get_library_statistic`; ⚠ STALE param handling (see §5) |
| 855 | GET    | `/statistics/storage-by-format`             | StatisticsController.getStorageByFormat             | —           |     |               | DEDICATED | `get_library_statistic`; ⚠ STALE param handling (see §5) |
| 856 | GET    | `/statistics/summary`                       | StatisticsController.getSummary                     | —           |     |               | DEDICATED | `get_library_stats`                                      |
| 857 | GET    | `/statistics/top-authors`                   | StatisticsController.getTopAuthors                  | —           |     |               | DEDICATED | `get_library_statistic`; ⚠ STALE param handling (see §5) |
| 858 | GET    | `/statistics/top-series`                    | StatisticsController.getTopSeries                   | —           |     |               | DEDICATED | `get_library_statistic`; ⚠ STALE param handling (see §5) |

### `/storygraph`

| #   | Method | Path                                   | Handler                                    | Permissions     | RKS | Key-forbidden | Coverage     | Tool(s) / notes                                                    |
| --- | ------ | -------------------------------------- | ------------------------------------------ | --------------- | --- | ------------- | ------------ | ------------------------------------------------------------------ |
| 859 | GET    | `/storygraph/books`                    | StorygraphController.listLinkedBooks       | storygraph_sync |     |               | HATCH-GET    |                                                                    |
| 860 | PATCH  | `/storygraph/books/:bookId/edition`    | StorygraphController.setEdition            | storygraph_sync |     |               | HATCH-WRITE  |                                                                    |
| 861 | GET    | `/storygraph/books/:bookId/editions`   | StorygraphController.listEditions          | storygraph_sync |     |               | HATCH-GET    |                                                                    |
| 862 | PATCH  | `/storygraph/books/:bookId/link`       | StorygraphController.linkBookManually      | storygraph_sync |     |               | HATCH-WRITE  |                                                                    |
| 863 | POST   | `/storygraph/books/:bookId/rematch`    | StorygraphController.rematchBook           | storygraph_sync |     |               | HATCH-WRITE  |                                                                    |
| 864 | POST   | `/storygraph/books/:bookId/sync`       | StorygraphController.syncBook              | storygraph_sync |     |               | HATCH-WRITE  |                                                                    |
| 865 | GET    | `/storygraph/books/:bookId/sync-state` | StorygraphController.getBookSyncState      | storygraph_sync |     |               | HATCH-GET    |                                                                    |
| 866 | PATCH  | `/storygraph/books/:bookId/sync-state` | StorygraphController.updateBookSyncState   | storygraph_sync |     |               | HATCH-WRITE  |                                                                    |
| 867 | DELETE | `/storygraph/settings`                 | StorygraphController.disconnectUser        | storygraph_sync |     |               | HATCH-WRITE  |                                                                    |
| 868 | GET    | `/storygraph/settings`                 | StorygraphController.getSettings           | storygraph_sync |     |               | HATCH-GET    |                                                                    |
| 869 | PATCH  | `/storygraph/settings`                 | StorygraphController.upsertSettings        | storygraph_sync |     |               | HATCH-WRITE  |                                                                    |
| 870 | DELETE | `/storygraph/sync`                     | StorygraphController.cancelSync            | storygraph_sync |     |               | HATCH-WRITE  |                                                                    |
| 871 | POST   | `/storygraph/sync`                     | StorygraphController.startSync             | storygraph_sync |     |               | HATCH-WRITE  |                                                                    |
| 872 | GET    | `/storygraph/sync/failures`            | StorygraphController.listSyncFailures      | storygraph_sync |     |               | HATCH-GET    |                                                                    |
| 873 | GET    | `/storygraph/sync/pending`             | StorygraphController.getSyncPendingSummary | storygraph_sync |     |               | HATCH-GET    |                                                                    |
| 874 | GET    | `/storygraph/sync/status`              | StorygraphController.getSyncStatus         | storygraph_sync |     |               | HATCH-GET    |                                                                    |
| 875 | GET    | `/storygraph/sync/stream`              | StorygraphController.getSyncStatusStream   | storygraph_sync |     |               | **NONE-SSE** | @Sse route missing from admin-routes.json (generator ignores @Sse) |
| 876 | POST   | `/storygraph/validate-cookies`         | StorygraphController.validateCookies       | storygraph_sync |     |               | HATCH-WRITE  |                                                                    |

### `/tags`

| #   | Method | Path                           | Handler                         | Permissions | RKS | Key-forbidden | Coverage        | Tool(s) / notes   |
| --- | ------ | ------------------------------ | ------------------------------- | ----------- | --- | ------------- | --------------- | ----------------- |
| 877 | GET    | `/tags`                        | TagsController.findAll          | —           |     |               | DEDICATED       | `list_genres`     |
| 878 | GET    | `/tags/:id`                    | TagsController.findOne          | —           |     |               | DEDICATED       | `get_genre`       |
| 879 | POST   | `/tags/:id/books/jump-buckets` | TagsController.queryJumpBuckets | —           | yes |               | HATCH-READ-POST |                   |
| 880 | POST   | `/tags/:id/books/query`        | TagsController.queryBooks       | —           | yes |               | DEDICATED       | `get_genre_books` |
| 881 | GET    | `/tags/:id/similar`            | TagsController.findSimilar      | —           |     |               | DEDICATED       | `get_genre`       |

### `/tts`

| #   | Method | Path                                       | Handler                             | Permissions         | RKS | Key-forbidden | Coverage        | Tool(s) / notes |
| --- | ------ | ------------------------------------------ | ----------------------------------- | ------------------- | --- | ------------- | --------------- | --------------- |
| 882 | GET    | `/tts/admin/providers`                     | TtsAdminController.getAllProviders  | manage_app_settings |     |               | HATCH-GET       |                 |
| 883 | POST   | `/tts/admin/providers`                     | TtsAdminController.addProvider      | manage_app_settings |     |               | HATCH-WRITE     |                 |
| 884 | DELETE | `/tts/admin/providers/:id`                 | TtsAdminController.deleteProvider   | manage_app_settings |     |               | HATCH-WRITE     |                 |
| 885 | PUT    | `/tts/admin/providers/:id`                 | TtsAdminController.updateProvider   | manage_app_settings |     |               | HATCH-WRITE     |                 |
| 886 | POST   | `/tts/admin/providers/:id/test`            | TtsAdminController.testProvider     | manage_app_settings |     |               | HATCH-WRITE     |                 |
| 887 | GET    | `/tts/admin/providers/:id/voices/discover` | TtsAdminController.discoverVoices   | manage_app_settings |     |               | HATCH-GET       |                 |
| 888 | PUT    | `/tts/admin/providers/order`               | TtsAdminController.reorderProviders | manage_app_settings |     |               | HATCH-WRITE     |                 |
| 889 | DELETE | `/tts/position/:bookFileId`                | TtsController.deletePosition        | —                   |     |               | HATCH-WRITE     |                 |
| 890 | GET    | `/tts/position/:bookFileId`                | TtsController.getPosition           | —                   |     |               | HATCH-GET       |                 |
| 891 | PUT    | `/tts/position/:bookFileId`                | TtsController.savePosition          | —                   |     |               | HATCH-WRITE     |                 |
| 892 | GET    | `/tts/preferences`                         | TtsController.getUserPreferences    | —                   |     |               | HATCH-GET       |                 |
| 893 | PUT    | `/tts/preferences`                         | TtsController.saveUserPreferences   | —                   |     |               | HATCH-WRITE     |                 |
| 894 | DELETE | `/tts/preferences/book/:bookId`            | TtsController.deleteBookPreferences | —                   |     |               | HATCH-WRITE     |                 |
| 895 | GET    | `/tts/preferences/book/:bookId`            | TtsController.getBookPreferences    | —                   |     |               | HATCH-GET       |                 |
| 896 | PUT    | `/tts/preferences/book/:bookId`            | TtsController.saveBookPreferences   | —                   |     |               | HATCH-WRITE     |                 |
| 897 | POST   | `/tts/preview`                             | TtsController.previewVoice          | —                   |     |               | HATCH-WRITE     |                 |
| 898 | GET    | `/tts/providers`                           | TtsController.getProviders          | —                   |     |               | HATCH-GET       |                 |
| 899 | POST   | `/tts/synthesize`                          | TtsController.synthesize            | —                   |     |               | HATCH-WRITE     |                 |
| 900 | POST   | `/tts/synthesize/captioned`                | TtsController.synthesizeCaptioned   | —                   |     | App Attest    | **NONE-ATTEST** |                 |
| 901 | GET    | `/tts/text/:bookFileId/:chapterIndex`      | TtsController.getChapterText        | —                   |     |               | HATCH-GET       |                 |
| 902 | GET    | `/tts/voices`                              | TtsController.getVoices             | —                   |     |               | HATCH-GET       |                 |

### `/uploads`

| #   | Method | Path                    | Handler                              | Permissions | RKS | Key-forbidden | Coverage        | Tool(s) / notes |
| --- | ------ | ----------------------- | ------------------------------------ | ----------- | --- | ------------- | --------------- | --------------- |
| 903 | POST   | `/uploads`              | UploadSessionController.create       | —           |     | App Attest    | **NONE-ATTEST** |                 |
| 904 | DELETE | `/uploads/:id`          | UploadSessionController.cancel       | —           |     | App Attest    | **NONE-ATTEST** |                 |
| 905 | GET    | `/uploads/:id`          | UploadSessionController.get          | —           |     | App Attest    | **NONE-ATTEST** |                 |
| 906 | POST   | `/uploads/:id/chunks`   | UploadSessionController.appendChunk  | —           |     |               | HATCH-WRITE     |                 |
| 907 | POST   | `/uploads/:id/complete` | UploadSessionController.complete     | —           |     | App Attest    | **NONE-ATTEST** |                 |
| 908 | GET    | `/uploads/capabilities` | UploadSessionController.capabilities | —           |     | App Attest    | **NONE-ATTEST** |                 |

### `/user-preferences`

| #   | Method | Path                                  | Handler                                                        | Permissions | RKS | Key-forbidden | Coverage        | Tool(s) / notes |
| --- | ------ | ------------------------------------- | -------------------------------------------------------------- | ----------- | --- | ------------- | --------------- | --------------- |
| 909 | GET    | `/user-preferences/annotation-colors` | UserPreferencesController.getAnnotationColorNamePreferences    | —           |     | App Attest    | **NONE-ATTEST** |                 |
| 910 | PUT    | `/user-preferences/annotation-colors` | UserPreferencesController.upsertAnnotationColorNamePreferences | —           |     | App Attest    | **NONE-ATTEST** |                 |
| 911 | GET    | `/user-preferences/book-requests`     | UserPreferencesController.getBookRequestPreferences            | —           |     |               | HATCH-GET       |                 |
| 912 | PUT    | `/user-preferences/book-requests`     | UserPreferencesController.upsertBookRequestPreferences         | —           |     |               | HATCH-WRITE     |                 |
| 913 | GET    | `/user-preferences/cover-search`      | UserPreferencesController.getCoverSearchPreferences            | —           |     |               | HATCH-GET       |                 |
| 914 | PUT    | `/user-preferences/cover-search`      | UserPreferencesController.upsertCoverSearchPreferences         | —           |     |               | HATCH-WRITE     |                 |
| 915 | GET    | `/user-preferences/display`           | UserPreferencesController.getDisplayPreferences                | —           |     |               | HATCH-GET       |                 |
| 916 | PUT    | `/user-preferences/display`           | UserPreferencesController.upsertDisplayPreferences             | —           |     |               | HATCH-WRITE     |                 |
| 917 | GET    | `/user-preferences/locale`            | UserPreferencesController.getLocalePreferences                 | —           |     |               | HATCH-GET       |                 |
| 918 | PUT    | `/user-preferences/locale`            | UserPreferencesController.upsertLocalePreferences              | —           |     |               | HATCH-WRITE     |                 |
| 919 | GET    | `/user-preferences/read-aloud`        | UserPreferencesController.getReadAloudPreferences              | —           |     |               | HATCH-GET       |                 |
| 920 | PUT    | `/user-preferences/read-aloud`        | UserPreferencesController.upsertReadAloudPreferences           | —           |     |               | HATCH-WRITE     |                 |
| 921 | GET    | `/user-preferences/server-fonts`      | UserPreferencesController.getServerFontPreferences             | —           |     |               | HATCH-GET       |                 |
| 922 | PUT    | `/user-preferences/server-fonts`      | UserPreferencesController.upsertServerFontPreferences          | —           |     |               | HATCH-WRITE     |                 |
| 923 | GET    | `/user-preferences/theme`             | UserPreferencesController.getThemePreferences                  | —           |     |               | HATCH-GET       |                 |
| 924 | PUT    | `/user-preferences/theme`             | UserPreferencesController.upsertThemePreferences               | —           |     |               | HATCH-WRITE     |                 |
| 925 | GET    | `/user-preferences/whats-new`         | UserPreferencesController.getWhatsNewPreferences               | —           |     |               | HATCH-GET       |                 |
| 926 | PUT    | `/user-preferences/whats-new`         | UserPreferencesController.upsertWhatsNewPreferences            | —           |     |               | HATCH-WRITE     |                 |

### `/user-statistics`

| #   | Method | Path                                                 | Handler                                               | Permissions | RKS | Key-forbidden | Coverage        | Tool(s) / notes                                          |
| --- | ------ | ---------------------------------------------------- | ----------------------------------------------------- | ----------- | --- | ------------- | --------------- | -------------------------------------------------------- |
| 927 | GET    | `/user-statistics/activity-calendar/:year`           | UserStatisticsController.getActivityCalendar          | —           |     | App Attest    | **NONE-ATTEST** |                                                          |
| 928 | GET    | `/user-statistics/activity-days/:day`                | UserStatisticsController.getActivityDay               | —           |     | App Attest    | **NONE-ATTEST** |                                                          |
| 929 | GET    | `/user-statistics/activity-details/completion-speed` | UserStatisticsController.getActivityCompletionSpeed   | —           |     | App Attest    | **NONE-ATTEST** |                                                          |
| 930 | GET    | `/user-statistics/activity-details/genre-time`       | UserStatisticsController.getActivityGenreTime         | —           |     | App Attest    | **NONE-ATTEST** |                                                          |
| 931 | GET    | `/user-statistics/activity-details/pace`             | UserStatisticsController.getActivityPaceDetail        | —           |     | App Attest    | **NONE-ATTEST** |                                                          |
| 932 | GET    | `/user-statistics/activity-details/session-patterns` | UserStatisticsController.getActivitySessionPatterns   | —           |     | App Attest    | **NONE-ATTEST** |                                                          |
| 933 | GET    | `/user-statistics/activity-overview`                 | UserStatisticsController.getActivityOverview          | —           |     | App Attest    | **NONE-ATTEST** |                                                          |
| 934 | GET    | `/user-statistics/author-genre-chord`                | UserStatisticsController.getAuthorGenreChord          | —           |     |               | DEDICATED       | `get_reading_statistic`; ⚠ STALE param handling (see §5) |
| 935 | GET    | `/user-statistics/completion-latency`                | UserStatisticsController.getCompletionLatency         | —           |     |               | DEDICATED       | `get_reading_statistic`; ⚠ STALE param handling (see §5) |
| 936 | GET    | `/user-statistics/completion-race`                   | UserStatisticsController.getCompletionRace            | —           |     |               | DEDICATED       | `get_reading_statistic`; ⚠ STALE param handling (see §5) |
| 937 | GET    | `/user-statistics/completion-timeline`               | UserStatisticsController.getCompletionTimeline        | —           |     |               | DEDICATED       | `get_reading_statistic`; ⚠ STALE param handling (see §5) |
| 938 | GET    | `/user-statistics/daily-reading`                     | UserStatisticsController.getDailyReading              | —           |     |               | DEDICATED       | `get_reading_statistic`; ⚠ STALE param handling (see §5) |
| 939 | GET    | `/user-statistics/favorite-days`                     | UserStatisticsController.getFavoriteDays              | —           |     |               | DEDICATED       | `get_reading_statistic`; ⚠ STALE param handling (see §5) |
| 940 | GET    | `/user-statistics/genre-reading-time`                | UserStatisticsController.getGenreReadingTime          | —           |     |               | DEDICATED       | `get_reading_statistic`; ⚠ STALE param handling (see §5) |
| 941 | GET    | `/user-statistics/goal-trajectory`                   | UserStatisticsController.getGoalTrajectory            | —           |     |               | DEDICATED       | `get_reading_statistic`; ⚠ STALE param handling (see §5) |
| 942 | GET    | `/user-statistics/peak-hours`                        | UserStatisticsController.getPeakHours                 | —           |     |               | DEDICATED       | `get_reading_statistic`; ⚠ STALE param handling (see §5) |
| 943 | GET    | `/user-statistics/progress-funnel`                   | UserStatisticsController.getProgressFunnel            | —           |     |               | DEDICATED       | `get_reading_statistic`; ⚠ STALE param handling (see §5) |
| 944 | GET    | `/user-statistics/reading-heatmap`                   | UserStatisticsController.getReadingHeatmap            | —           |     |               | DEDICATED       | `get_reading_statistic`; ⚠ STALE param handling (see §5) |
| 945 | GET    | `/user-statistics/reading-pace`                      | UserStatisticsController.getReadingPace               | —           |     |               | DEDICATED       | `get_reading_statistic`; ⚠ STALE param handling (see §5) |
| 946 | GET    | `/user-statistics/reading-source-distribution`       | UserStatisticsController.getReadingSourceDistribution | —           |     |               | DEDICATED       | `get_reading_statistic`; ⚠ STALE param handling (see §5) |
| 947 | GET    | `/user-statistics/reading-survival`                  | UserStatisticsController.getReadingSurvival           | —           |     |               | DEDICATED       | `get_reading_statistic`; ⚠ STALE param handling (see §5) |
| 948 | GET    | `/user-statistics/session-archetypes`                | UserStatisticsController.getSessionArchetypes         | —           |     |               | DEDICATED       | `get_reading_statistic`; ⚠ STALE param handling (see §5) |
| 949 | GET    | `/user-statistics/session-timeline`                  | UserStatisticsController.getSessionTimeline           | —           |     |               | DEDICATED       | `get_reading_statistic`; ⚠ STALE param handling (see §5) |
| 950 | PATCH  | `/user-statistics/session-timeline/:sessionId`       | UserStatisticsController.updateSessionTimelineSession | —           |     |               | HATCH-WRITE     |                                                          |
| 951 | GET    | `/user-statistics/summary`                           | UserStatisticsController.getSummary                   | —           |     |               | DEDICATED       | `get_reading_stats`                                      |

### `/users`

| #   | Method | Path                                    | Handler                                        | Permissions      | RKS | Key-forbidden | Coverage             | Tool(s) / notes |
| --- | ------ | --------------------------------------- | ---------------------------------------------- | ---------------- | --- | ------------- | -------------------- | --------------- |
| 952 | GET    | `/users`                                | UserController.findAll                         | manage_users     |     |               | HATCH-GET            |                 |
| 953 | POST   | `/users`                                | UserController.createUser                      | manage_users     |     |               | HATCH-WRITE          |                 |
| 954 | DELETE | `/users/:id`                            | UserController.deleteUser                      | manage_users     |     |               | HATCH-WRITE          |                 |
| 955 | GET    | `/users/:id`                            | UserController.findById                        | manage_users     |     |               | HATCH-GET            |                 |
| 956 | PATCH  | `/users/:id`                            | UserController.updateUser                      | manage_users     |     |               | HATCH-WRITE          |                 |
| 957 | DELETE | `/users/:id/api-keys`                   | UserApiKeyController.revokeAll                 | manage_users     |     | interactive   | **NONE-INTERACTIVE** |                 |
| 958 | GET    | `/users/:id/api-keys`                   | UserApiKeyController.list                      | manage_users     |     | interactive   | **NONE-INTERACTIVE** |                 |
| 959 | POST   | `/users/:id/api-keys`                   | UserApiKeyController.create                    | manage_users     |     | interactive   | **NONE-INTERACTIVE** |                 |
| 960 | DELETE | `/users/:id/api-keys/:keyId`            | UserApiKeyController.revoke                    | manage_users     |     | interactive   | **NONE-INTERACTIVE** |                 |
| 961 | GET    | `/users/:id/avatar`                     | UserController.getAvatar                       | —                |     |               | HATCH-GET            |                 |
| 962 | GET    | `/users/:id/content-filters`            | UserController.getContentFilters               | manage_users     |     |               | HATCH-GET            |                 |
| 963 | PUT    | `/users/:id/content-filters`            | UserController.setContentFilters               | manage_users     |     |               | HATCH-WRITE          |                 |
| 964 | GET    | `/users/:id/libraries`                  | UserController.getLibraries                    | manage_users     |     |               | HATCH-GET            |                 |
| 965 | PUT    | `/users/:id/libraries`                  | UserController.setLibraries                    | manage_users     |     |               | HATCH-WRITE          |                 |
| 966 | GET    | `/users/:id/library-access`             | UserController.getLibraryGrants                | manage_users     |     |               | HATCH-GET            |                 |
| 967 | PUT    | `/users/:id/permissions`                | UserController.setPermissions                  | manage_users     |     | interactive   | **NONE-INTERACTIVE** |                 |
| 968 | POST   | `/users/:id/reset-password`             | UserController.adminResetPassword              | manage_users     |     | interactive   | **NONE-INTERACTIVE** |                 |
| 969 | PUT    | `/users/:id/superuser`                  | UserController.setSuperuser                    | manage_users     |     | interactive   | **NONE-INTERACTIVE** |                 |
| 970 | POST   | `/users/:id/unlock`                     | UserController.unlockUser                      | manage_users     |     |               | HATCH-WRITE          |                 |
| 971 | GET    | `/users/assignable`                     | UserController.findAssignable                  | manage_libraries |     |               | HATCH-GET            |                 |
| 972 | GET    | `/users/attention`                      | UserController.findNeedingAttention            | manage_users     |     |               | HATCH-GET            |                 |
| 973 | PATCH  | `/users/me`                             | UserController.updateMe                        | —                |     | interactive   | **NONE-INTERACTIVE** |                 |
| 974 | DELETE | `/users/me/avatar`                      | UserController.deleteMyAvatar                  | —                |     |               | HATCH-WRITE          |                 |
| 975 | POST   | `/users/me/avatar`                      | UserController.uploadMyAvatar                  | —                |     |               | HATCH-WRITE          |                 |
| 976 | GET    | `/users/me/content-filters`             | UserController.getMyContentFilters             | —                |     |               | HATCH-GET            |                 |
| 977 | PATCH  | `/users/me/reader-storage-mode`         | UserController.updateReaderStorageMode         | —                |     |               | HATCH-WRITE          |                 |
| 978 | PATCH  | `/users/me/series-collapse-preferences` | UserController.updateSeriesCollapsePreferences | —                |     |               | HATCH-WRITE          |                 |
| 979 | PATCH  | `/users/me/settings`                    | UserController.updateMySettings                | —                |     |               | HATCH-WRITE          |                 |
| 980 | PATCH  | `/users/me/theme-storage-mode`          | UserController.updateThemeStorageMode          | —                |     |               | HATCH-WRITE          |                 |
| 981 | POST   | `/users/shared`                         | UserController.createSharedUser                | manage_users     |     |               | HATCH-WRITE          |                 |
| 982 | GET    | `/users/summary`                        | UserController.summary                         | manage_users     |     |               | HATCH-GET            |                 |

### `/watch-downloads`

| #   | Method | Path                                          | Handler                                          | Permissions      | RKS | Key-forbidden | Coverage        | Tool(s) / notes                                |
| --- | ------ | --------------------------------------------- | ------------------------------------------------ | ---------------- | --- | ------------- | --------------- | ---------------------------------------------- |
| 983 | POST   | `/watch-downloads`                            | WatchDownloadController.create                   | library_download |     | App Attest    | **NONE-ATTEST** |                                                |
| 984 | GET    | `/watch-downloads/books/:bookId/cover`        | WatchDownloadController.downloadCover            | —                |     |               | HATCH-GET       | binary body: `api_get` returns it text-decoded |
| 985 | GET    | `/watch-downloads/files/:fileId`              | WatchDownloadController.downloadFile             | —                |     |               | HATCH-GET       | binary body: `api_get` returns it text-decoded |
| 986 | POST   | `/watch-downloads/media-overlay`              | WatchDownloadController.createMediaOverlay       | library_download |     | App Attest    | **NONE-ATTEST** |                                                |
| 987 | GET    | `/watch-downloads/media-overlay/files/:index` | WatchDownloadController.downloadMediaOverlayFile | —                |     |               | HATCH-GET       | binary body: `api_get` returns it text-decoded |
