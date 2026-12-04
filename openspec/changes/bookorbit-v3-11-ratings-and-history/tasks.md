# Tasks

## 1. Baseline

- [x] 1.1 Run `npm ci`, then `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm test` and `npm run build` on the branch before any change. Verify that all five pass, and record the test count.
  - Result: lint, typecheck, test (452 pass) and build passed. format:check failed on three version-watch files that predate this change; they were reformatted in aafe929.

## 2. B1: half-star `set_rating`

- [x] 2.1 In `src/write-schema.ts`, inside a `// ---- fork: BookOrbit v3.11 ----` block, change `setRatingInputShape.rating` to a nullable number in 0.5-5 whose doubled value is an integer, described as "Half stars 0.5-5 (0.5, 1, 1.5 … 5), or null to clear the rating. Required." In `test/rating-write.test.ts`, verify that 0.5, 3, 4.5, 5 and null are sent unchanged in one request, and that 0, 4.25, 5.5 and -1 are rejected with no request sent.
- [x] 2.2 In `src/write-tools.ts`, change the `set_rating` description to say "half stars 0.5-5, or null clears it" and drop the `library_edit_metadata` sentence. Point the read-back note at `get_book`'s `ratingExact`. Replace the assertion in `test/rating-write.test.ts` that the description mentions `library_edit_metadata` with one that it mentions half stars and does not mention that permission.
- [x] 2.3 In `src/error-hints.ts`, delete the `library_edit_metadata` + `/books/bulk-set-rating` special case, leaving a fork-block comment that explains why. In `test/error-hints.test.ts` and `test/rating-write.test.ts`, verify that a 403 `Missing permission: library_edit_metadata` on that path now yields the generic "lacks the BookOrbit permission library_edit_metadata" hint without the "personal" wording.
- [x] 2.4 Update the README writes table row and paragraph for `set_rating`, plus the API-key paragraph that says `set_rating` needs `library_edit_metadata`, and update `docs/api/reading-state-writes.md`. Each should state half stars, BookOrbit v3.11+, and no metadata-edit permission. Verify with `grep -rn "library_edit_metadata" README.md docs/api` that no rating-related mention says the permission is required; a mention that says BookOrbit v3.11 removed the gate is accurate history and allowed.
  - Phase 5 review: the remaining rating-related matches (`README.md` set_rating paragraph, `docs/api/authentication.md` permissions list, `docs/api/reading-state-writes.md`) each say the gate was removed, so the amended check passes.

## 3. G1: `ratingExact` on reads

- [x] 3.1 Add `ratingExact: nullableNumber.optional()` (in fork blocks) to the book `metadata` fields, the attempts item schema and `readingHistoryItemSchema` in `src/api-schemas.ts`, and add `ratingExact?: number | null` to the matching interfaces in `src/types.ts`. Verify with `npm run typecheck`, and with a client test showing that a payload containing `ratingExact: 4.5` parses and keeps the value.
- [x] 3.2 Add an `exactRating(item)` helper to `src/tool-utils.ts` that returns `ratingExact` when it is a number, otherwise `rating ?? null`. Verify with unit tests for (5, 4.5) → 4.5, (4, null) → 4, (3, absent) → 3 and (null, absent) → null.
- [x] 3.3 Add `ratingExact` to `get_book` (`src/tools.ts`), `shapeRead` (`src/reading-state-tools.ts`) and each `get_reading_attempts` item (`src/discovery-tools.ts`: spread the item and set the resolved value). Verify with tool tests covering the four spec scenarios under "Read tools report the exact rating", in `test/tools.test.ts`, `test/reading-history.test.ts` and the attempts test.
- [x] 3.4 In `shapeBookListItem`, emit `rating` and `ratingExact` only when the upstream item has a `rating` key. Verify with tests that a `query_books` item with (4, 3.5) returns both, and that a search hit with no `rating` key returns neither.
- [x] 3.5 Document `ratingExact` (resolved half-star value; `rating` stays whole stars) in the README read-tool notes and in `docs/api/books.md`, `docs/api/reading-history.md` and `docs/api/reading-attempts.md`. Verify by checking that the documented fallback rule matches the 3.2 helper.

## 4. G3: `delete_reading_history_entry`

- [x] 4.1 Add `deleteReadingHistoryEntry(attemptId)` to `src/bookorbit-client.ts` in a fork block. It should `assertRange` the id and call `sendWrite("/reading-history/<id>", "DELETE", undefined, "removing the read")`, cancel the body, and return `{ httpStatus, attemptId }`. Verify with a client test that one DELETE is sent to the exact path and that a 502 raises `WriteNotConfirmedError` after a single request.
- [x] 4.2 Add a `deleteReadingHistoryEntryInputShape` (`attemptId: positive int`) to `src/write-schema.ts`, and register the tool in `src/write-tools.ts`. Use the `WRITE:` description from the spec, annotations `{ readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false }`, and `writeGuard` with an after-send note to check `get_reading_history` before retrying. Verify with a new synthetic `test/reading-history-delete.test.ts`: on 204 it reports removed with the `attemptId`; `attemptId: 0` sends nothing; on 404 one request is sent and the hint is shown; on 502 one request is sent and the outcome is reported unconfirmed; the description and annotations are as specified.
- [x] 4.3 Add a 404 hint in `src/error-hints.ts` for `DELETE /reading-history/<id>`: only your own finished reads whose book was deleted (`bookId` null) can be removed; find them with `get_reading_history`. Verify with a case in `test/error-hints.test.ts`, and check that `GET /reading-history/<id>/marks` 404s are unaffected.
- [x] 4.4 In `test/admin-gating.test.ts`, add `FORK_USER_TOOL_COUNT = 1` and assert admin-off = 60 + 1 and admin-on = 61 + 29. Verify with `npm test`.
- [x] 4.5 Document the tool in the README writes table (and its counts: 61 tools, 52 reads, 9 writes; 90 with admin), in the `CLAUDE.md` overview and fork section (admin-off surface = upstream plus this personal write; 90 total), and in `docs/api/reading-history.md`. Verify with `grep -rn "60 tools\|89\b" README.md CLAUDE.md` that the counts are consistent.

## 5. Integration

- [x] 5.1 Run all five checks (`format:check`, `lint`, `typecheck`, `test`, `build`). Verify that all pass and that the test count rose by the tests added above.
- [x] 5.2 Run `node --import tsx scripts/mcp-check.mts` against the built server if a `.env` is present. It must not call any write. Verify that `delete_reading_history_entry` is listed and that `get_book` output includes `ratingExact`. Report the check separately, or record that it was skipped because no live server is configured.
  - Result (2026-12-01): skipped. This worktree has no `.env`, so no live BookOrbit server is configured. Offline results: all five checks pass, with 468 tests (baseline 452).

## Workflow follow-up

- Retargeting the baseline to v3.11.0 ("targets v3.10.0" wording, v3.10.0-pinned admin DTO values) is a separate change. The route catalog and version-watch tracked version were already moved to v3.11.0 by `d7ba12e`, and the catalog's version label now matches.
- Archive this change after review and merge.
