# Tasks

Every task: verify against the v3.10.0 controller/DTO it touches, add synthetic tests, run `npm run format:check && npm run lint && npm run typecheck && npm test && npm run build`, then commit that task alone.

## 1. Scaffold (serial, before fan-out)

- [x] 1.1 Add `src/personal-tools.ts` (registrar, neutral re-exports of `adminWriteGuard`/`okCapped`/annotation presets) and five empty group registrars (`personal-request-tools.ts`, `personal-annotation-tools.ts`, `personal-reading-tools.ts`, `personal-shelf-tools.ts`, `personal-read-tools.ts`); call `registerPersonalTools` from a fork block in `build-server.ts`; add `personalTools(upstream)` to the fork block of `test/helpers.ts`; make `test/admin-gating.test.ts` derive the default surface as upstream + personal names. Verify: all five checks pass with zero personal tools registered.

## 2. Fixes cluster (worker A)

- [x] 2.1 `get_library_statistic`: send `granularity`/`range` only for `books-added-over-time`, refuse them before sending for other kinds, fix the description and client JSDoc, update `docs/api/statistics.md`. Verify: tests for the supported kind's query and a refused `top-authors` + `range` call with zero requests.
- [x] 2.2 `get_reading_statistic`: per-kind allowlist (report §5.2 table) in the client, refusal naming the parameter and accepting kinds, description/JSDoc fixed, `docs/api/user-statistics.md` states unknown parameters are rejected. Verify: tests for `session-timeline` year/week, refused `session-timeline` + `days`, refused `daily-reading` + `goalBooks`, sent `goal-trajectory` + `goalBooks`.
- [x] 2.3 `matchRoutes()`: a trailing `*` segment matches one or more remaining segments and ranks below literals and params. Verify: `test/admin-routes.test.ts` cases for `/epub/42/file/OEBPS/ch1.xhtml` (matches, no warning in `api_get`) and `/epub/42/file` (no match).
- [x] 2.4 Generator maps `Sse` → `GET`; regenerate `src/admin-routes.json` from the v3.10.0 checkout (987 entries); `api_get` cancels and errors on a `text/event-stream` response. Verify: catalog test asserts 987 entries and the four SSE routes; `api_get` test with an endless SSE body returns an error promptly and cancels the body; regeneration is byte-identical on rerun.
- [x] 2.5 `api_get` optional `body` for read-safe POSTs (refused with GET; non-read-safe POSTs still refused). Update the description and `list_api_routes`'s `readKeySafe` hint. Verify: tests for a bodied `POST /collections/3/books/query`, a refused GET with body, and the existing unsafe-POST refusal.

## 3. Book requests and account reads (worker B)

- [x] 3.1 `manage_book_requests` (cancel/dismiss/restore/leave via `POST /book-requests/{action}`, 1-`BOOK_REQUEST_BULK_LIMIT` IDs, de-duplicated, per-ID result). Verify: tests for body, duplicate removal, 101 IDs refused, partial failure reported, 504 unconfirmed note.
- [x] 3.2 `set_book_request_language` (`REQUEST_LANGUAGE_CODES` or null) and `cancel_book_request_download`. Verify: tests for paths/bodies, unknown code refused, null sent.
- [x] 3.3 `get_book_request_sources` (`GET /book-requests/source-status`); document 3.1-3.3 in `docs/api/book-requests.md`. Verify: test for the GET and read-only annotations.
- [x] 3.4 `list_notifications` (one-based paging → `limit`/`offset`, limit ≤ 100, plus unread count). Verify: test for `page: 2, pageSize: 20` → `limit=20&offset=20` and the unread-count GET.
- [x] 3.5 `get_achievements` (catalogue | hints) and `get_browse_counts`. Verify: tests for each path.
- [x] 3.6 `list_metadata_providers` (book | author) and `get_audiobook_state` (bookmarks | playback-state | manifest); document 3.4-3.6 in a new `docs/api/account.md`. Verify: tests for each path; descriptions name `search_requestable_books`/`search_author_metadata`.

## 4. Annotations and bookmarks (worker C)

- [x] 4.1 `create_annotation` and `update_annotation` (DTO bounds, `ANNOTATION_STYLES`, at least one update field). Verify: tests for bodies, empty update refused, 504 unconfirmed.
- [x] 4.2 `delete_annotation` (trash), `purge_annotation` (permanent, destructive), `bulk_update_annotations` (`ANNOTATION_BULK_ACTIONS`, 1-500 IDs, restyle rules). Verify: tests for paths, annotations hints, restyle without colour/style refused, colour on `star` refused.
- [x] 4.3 `create_bookmark`, `update_bookmark`, `delete_bookmark`. Verify: tests for bodies, empty update refused, 404 refusal without unconfirmed note.
- [x] 4.4 `export_annotations` (`md|csv|json` + hub filters, capped); document 4.1-4.4 in `docs/api/annotations.md`. Verify: test for query string and truncation of a >60k export.

## 5. Reading records (worker D)

- [x] 5.1 `create_reading_attempt`, `update_reading_attempt`, `delete_reading_attempt` (outcomes, date validity and order, at least one update field). Verify: tests for bodies, refused date order, empty update refused.
- [x] 5.2 `start_reread` and `set_read_rating` (1-5 or null; description distinguishes it from `set_rating`). Verify: tests for bodies and `rating: null`.
- [x] 5.3 `set_personal_note` (≤ 10,000 chars or null); document 5.1-5.3 in `docs/api/reading-attempts.md`, `docs/api/reading-history.md` and `docs/api/books.md`. Verify: tests for body, null, over-length refused.

## 6. Smart scopes and collections (worker E)

- [x] 6.1 `get_smart_scope` (`GET /smart-scopes/:id`). Verify: test for the GET.
- [x] 6.2 `create_smart_scope`, `update_smart_scope` (incl. `syncToKobo`, unless the PATCH DTO lacks it, then via `PUT /smart-scopes/:id/kobo-sync`), `delete_smart_scope`; filter/sort reuse `query-schema.ts`. Verify: tests for bodies, invalid rule refused, empty update refused, delete path.
- [x] 6.3 `reorder_smart_scopes` and `reorder_collections` (`{ id, displayOrder }`, unique IDs). Verify: tests for bodies and duplicate refusal.
- [x] 6.4 `get_collection_membership` (implemented as the read-safe `GET /collections?bookIds=` after source review; 1-50 book IDs, read-only annotations); document 6.1-6.4 in `docs/api/collections.md` and a new `docs/api/smart-scopes.md`. Verify: test for body and annotations.

## 7. Integration (serial, after groups 2-6 merge)

- [x] 7.1 Pin `PERSONAL_TOOL_COUNT`/`PERSONAL_WRITE_TOOL_COUNT` in `test/admin-gating.test.ts`; update `README.md` tool list, `CLAUDE.md` fork section (counts, approved writes, new files), `CHANGELOG.md`, `docs/api/README.md`. Verify: gating tests pass and counts in docs match.
- [ ] 7.2 Write `docs/api-gap-resolution.md` mapping every `API_GAP_REPORT.md` gap to resolved (tool) or deferred (reason). Verify: every §3, §4 (P1-P4, interactive-only, P3 rows) and §5 item appears.
- [ ] 7.3 Full check run (format, lint, typecheck, test, build) on the merged branch and a protocol-level `tools/list` check in both admin modes. Verify: all pass; `git status` clean.

## Workflow follow-up

- Self-review / multi-review of the branch, fixing findings in separate commits.
- Archive the change after review (not part of this branch's tracked tasks).
