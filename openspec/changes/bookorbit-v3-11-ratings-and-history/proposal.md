# Proposal

## Why

BookOrbit v3.11.0 added half-star personal ratings and the ability to remove finished reads of deleted books. `docs/coverage-review-2026-12.md` found that this breaks `set_rating` (B1) and leaves two gaps (G1, G3). `set_rating` rejects valid values such as `4.5` client-side. Its description, README text and 403 hint still claim a `library_edit_metadata` gate that v3.11.0 removed. Every read tool rounds ratings to whole stars, so a half star written by the fixed tool could never be read back. And no tool can remove a stale history entry for a book that has since left the library.

## What Changes

- **B1, `set_rating` accepts half stars.** `rating` accepts the ten values in BookOrbit's `PERSONAL_RATING_VALUES` (0.5, 1, 1.5, … 5) or `null` to clear. Anything else, including `0`, `0.25` and `5.5`, is still rejected before sending. The tool description, the README and `docs/api/reading-state-writes.md` drop the claim that ratings need `library_edit_metadata`.
- **B1, stale 403 hint removed.** The special case in `error-hints.ts` that tells users to get `library_edit_metadata` for `POST /books/bulk-set-rating` is deleted. A 403 on that path falls through to the existing generic "the account lacks permission X" hint, which stays correct if a later BookOrbit version reintroduces a gate.
- **G1, `ratingExact` on reads.** This is additive. Where a read tool already returns `rating`, it also returns `ratingExact`: the half-star value, or `rating` when BookOrbit sends none. BookOrbit sends `ratingExact` only for fractional ratings and `null` for whole stars, so the fallback is needed for whole-star values too. The tools are `get_book`, `get_reading_history`, `get_reading_attempts`, and the book-list tools built on the shared book-list shaping (`query_books`, `search_books`/`search_library` hits, browse, shelf, series, genre and collection listings). The list tools do not return `rating` today; they gain `rating` and `ratingExact` whenever BookOrbit's item carries a rating field. `rating` keeps its current whole-star meaning.
- **G3, new write tool `delete_reading_history_entry(attemptId)`.** It calls `DELETE /reading-history/:attemptId`, which removes one of the user's own finished reads whose book has been deleted (BookOrbit soft-deletes it). It is labelled `WRITE:` and annotated `readOnlyHint: false` and `destructiveHint: true`. It is sent once and never retried, and it reports a 404 as "not found, not yours, or the book still exists". It is always registered, not admin-gated, like the other personal writes. The tool count goes from 60 to 61 with admin tools off (52 reads, 9 writes) and from 89 to 90 with them on.
- **G2 deferred.** `PATCH /books/:id/personal-rating` is not added. Once B1 is fixed, `set_rating` with a single `bookId` covers the same write with the same permissions (none). A second rating tool would give agents two overlapping writes to choose between. The reasoning is recorded in design.md.

No **BREAKING** changes. Read output only gains fields. `set_rating` accepts every value it accepted before.

## Capabilities

### New Capabilities

- `personal-ratings`: how the user's own star rating is written (accepted values, permission guidance) and how its exact half-star value is reported by read tools.
- `reading-history-cleanup`: removing the user's own finished-read entries for books that no longer exist, and how that write reports its outcome.

### Modified Capabilities

<!-- None. The existing specs (admin-tool-gating, api-escape-hatch, book-dock-admin, book-metadata-admin, http-inbound-auth, library-maintenance) cover fork admin/auth behavior only. Admin gating is unaffected; the always-on tool count change is recorded in the tool-count test and CLAUDE.md, not in a spec requirement. -->

## Impact

- **Code (upstream-owned files, edits in `// ---- fork: BookOrbit v3.11 ----` blocks):** `src/write-schema.ts` (rating validator, new `attemptId` input shape), `src/write-tools.ts` (`set_rating` description, new tool registration), `src/error-hints.ts` (drop the special case, add a 404 hint for the new route), `src/bookorbit-client.ts` (`deleteReadingHistoryEntry`), `src/api-schemas.ts` and `src/types.ts` (`ratingExact`), `src/tool-utils.ts`, `src/tools.ts`, `src/reading-state-tools.ts` and `src/discovery-tools.ts` (output shaping).
- **Tests:** `test/rating-write.test.ts` and `test/error-hints.test.ts` (both pin the stale permission text), `test/reading-history.test.ts`, the tool-shaping tests, a new synthetic delete test, and `test/admin-gating.test.ts` (counts).
- **Docs:** the README tool table, counts and API-key notes; `CLAUDE.md` counts and fork notes; `docs/api/reading-state-writes.md` and `docs/api/reading-history.md`.
- **Compatibility:** against a v3.10.0 server, BookOrbit itself rejects a half-star `set_rating` (400), the delete route does not exist (404), and `ratingExact` is simply absent, so reads fall back to `rating`. This change does not retarget the project's baseline from v3.10.0 (route catalog regeneration, version-watch baseline). That is separate work.
- **Upstream merge:** `joshstrange/bookorbit-mcp` (0.6.2, 61 commits ahead of `main`) has not handled v3.11 yet. Keeping the edits in marked fork blocks keeps a later merge, or an upstream PR, mechanical.
- **Dependencies:** none.
