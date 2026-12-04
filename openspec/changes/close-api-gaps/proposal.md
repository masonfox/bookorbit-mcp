# Proposal

## Why

`API_GAP_REPORT.md` (audit of bookorbit-mcp 0.4.0-fox.1 against all 987 BookOrbit v3.10.0 `/api/v1` routes) found two stale tools that 400 on most kinds, two escape-hatch catalog defects, and a large class of personal, per-user writes and cheap reads that are reachable only through the admin-gated, destructive-labelled `api_write`/`api_get`. This change closes the gaps the report prioritizes (§3, §4 P2/P3, §5) and records every gap it leaves open, with the report's reason, so nothing is silently dropped.

## What Changes

**Fixes (report §3, §5)**

- `get_library_statistic` sends `granularity`/`range` only for `books-added-over-time`; for every other kind they are refused before sending with a clear message, and the description says so (§5.1).
- `get_reading_statistic` builds its query from a per-kind allowlist: `session-timeline` → `year`/`week`; `goal-trajectory` → `days`/`comparePrevious`/`goalBooks`; the other 14 kinds → `days`/`comparePrevious`. Parameters a kind does not accept are refused before sending; description, JSDoc and `docs/api/user-statistics.md` match (§5.2).
- The route-catalog generator includes `@Sse` routes (`Sse: "GET"`); `src/admin-routes.json` is regenerated (983 → 987 entries). `api_get` stops reading a `text/event-stream` response and returns an error instead of hanging to the 30 s timeout (§3.1).
- `matchRoutes()` treats a trailing `*` segment as "one or more remaining segments", so `/epub/:bookId/file/*` matches concrete paths (§3.2).
- `api_get` forwards an optional JSON `body` on `POST` routes the catalog marks `readKeySafe` (the 18 read-safe query POSTs, §4 P3 recommendation). It stays refused on every other POST.

**New default-mode personal tools (report §4 P2)** — per-user writes on the user's own data, in the same class as `set_read_status`/`set_rating`/collection writes. Registered without `BOOKORBIT_ADMIN_TOOLS`, labelled `WRITE:`, not retried after a possibly-applied outcome, unconfirmed outcomes reported.

- P2.1 Book requests: `manage_book_requests` (cancel / dismiss / restore / leave, 1-100 IDs via the bulk routes, per-ID result), `set_book_request_language`, `cancel_book_request_download`; read `get_book_request_sources` (`GET /book-requests/source-status`).
- P2.2 Annotations and bookmarks: `create_annotation`, `update_annotation`, `delete_annotation` (to trash), `purge_annotation` (permanent), `bulk_update_annotations` (trash / restore / restyle / star / unstar), `create_bookmark`, `update_bookmark`, `delete_bookmark`; read `export_annotations` (`GET /annotations/export`, md/csv/json, capped).
- P2.3 `set_personal_note` (`PATCH /books/:id/personal-note`).
- P2.4 `create_reading_attempt`, `update_reading_attempt`, `delete_reading_attempt`, `start_reread`, `set_read_rating` (per-read rating). `PATCH /books/:id/status` stays covered by `set_read_status`.
- P2.5 `get_smart_scope` (read: rule and default sort), `create_smart_scope`, `update_smart_scope`, `delete_smart_scope`, `reorder_smart_scopes`, `reorder_collections`, and read `get_collection_membership` (`GET /collections?bookIds=`, the read-safe equivalent of `POST /collections/membership`).

**New default-mode reads (report §4 P3)**: `list_notifications` (with unread count), `get_achievements` (catalogue or hints), `get_browse_counts`, `list_metadata_providers` (book or author providers, the valid `providers` values for `search_requestable_books` / `search_author_metadata`), `get_audiobook_state` (bookmarks, playback state or manifest).

**BREAKING (fork invariant only)**: with `BOOKORBIT_ADMIN_TOOLS` off, `tools/list` is no longer exactly upstream's 60 tools; it is upstream's tools plus the fork's personal tools. Server instructions stay upstream's. Upstream tool names, schemas and behavior are unchanged apart from the two statistics fixes.

### Deferred (not implemented; reason from the report)

- **P1, App Attest (51 routes)**: `@RequireAppAttest` refuses every non-app client, and `checkPath` refuses them before sending. Permanent gap unless BookOrbit relaxes the guard. Includes the book journal, notebook (except `GET /notebook/trash`, already reachable via `api_get`), reading-activity statistics, the attested dashboard widget GETs (incl. `highlights`), `GET /smart-scopes/:id/books`, `/mobile/*`, annotation colour names, achievement celebrations, captioned TTS, `/uploads`, `/watch-downloads` POSTs.
- **Interactive-only routes (43)**: `@InteractiveOnly` refuses API keys; the catalog does not separate App Attest from interactive-only, so `checkPath` refuses both. Splitting the flag is a possible follow-up, not done here.
- **`/auth` policy routes (22)**: refused by design; only `GET /auth/me` is allowed.
- **P2.6 reading-progress writes**: out of scope per `CLAUDE.md` (reading-progress writes are excluded).
- **P4 administrative surface** (`/admin`, `/koreader`, `/email`, `/users`, `/app-settings`, `/migration`, `/storygraph`, `/hardcover`, `/entity-manager`, `/kobo`, `/opds`, `/book-request-fulfilment`, …): left to `api_write` by the fork's admin-tools scope. The report's admin candidates (author enrichment control, merge/duplicates, missing-resource drill-down, custom-field admin, library management, Book Dock settings) are noted for a future admin change; none is added here.
- **`/tts` and `/djvu` text extraction**: non-EPUB text paths, out of scope per `CLAUDE.md` (EPUB-only).
- **Other P3 reads** not given a dedicated tool (reachable via `api_get` in admin mode): user/reader preferences, reading-insights sharing, release notes, server identity, metadata-score weights, per-book metadata diagnostics (admin-tool companions), story-guide status (content is App Attest), annotation sync detail, `GET /book-requests/selection` (a select-all helper; `list_my_book_requests` already returns IDs). Each is low value as a dedicated tool or belongs with admin tools.
- **`deleteFiles` on request cancel**: `manage_book_requests` uses the bulk routes, which take IDs only; `cancel_book_request_download` keeps BookOrbit's default (`deleteFiles: false`). Deleting downloaded files stays out of the personal surface.

## Capabilities

### New Capabilities

- `personal-tool-surface`: how the fork's default-mode personal tools are registered, labelled, guarded (not retried after a possibly-applied outcome, unconfirmed reporting) and bounded.
- `statistics-tools`: per-kind query-parameter rules for `get_library_statistic` and `get_reading_statistic`.
- `book-request-self-service`: withdrawing, hiding, restoring, leaving and re-targeting the user's own book requests, and source status.
- `annotation-bookmark-writes`: creating, editing, trashing, restoring and purging the user's annotations and bookmarks, and exporting annotations.
- `reading-record-writes`: reading-attempt edits, rereads, per-read ratings and the personal note on a book.
- `shelf-organization`: smart-scope definition and management, and collection ordering and membership.
- `account-reads`: notifications, achievements, browse counts, metadata providers and audiobook state.

### Modified Capabilities

- `api-escape-hatch`: the catalog includes `@Sse` routes; `*` segments match the rest of the path; `api_get` accepts a body for read-safe POSTs and refuses event streams.
- `admin-tool-gating`: with admin off, `tools/list` is upstream's tools plus the personal tools rather than exactly upstream's.

## Impact

- Code: `src/tools.ts` and `src/bookorbit-client.ts` (statistics fixes only); fork files `scripts/generate-route-catalog.mts`, `src/admin-routes.ts`, `src/admin-routes.json`, `src/admin-api-tools.ts`, `src/admin-schema.ts`, `src/build-server.ts` (fork block); new fork files `src/personal-tools.ts` and one `src/personal-*-tools.ts` per group; `src/query-schema.ts` (export existing filter/sort schemas for reuse).
- Tests: new `test/personal-*.test.ts`; updates to `test/admin-gating.test.ts`, `test/admin-routes.test.ts`, `test/admin-api.test.ts`, statistics tests; `test/helpers.ts` fork block gains a personal-tools harness.
- Docs: `README.md` tool list, `CLAUDE.md` fork section (counts, approved writes), `CHANGELOG.md`, `docs/api/*` pages for each touched endpoint group, and a gap-resolution summary mapping every report gap to resolved or deferred.
- Tool count: default 60 → 91; admin mode 89 → 120.
- Permissions: the new writes need a write-access API key or password login; BookOrbit enforces its own permissions (`book_request_access`, `notification_access`, …).
