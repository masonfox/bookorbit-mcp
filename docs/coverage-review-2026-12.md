# Coverage review, December 2026

Reviewed 2026-12-01 for bookorbit-mcp v0.4.0-fox.1 (89 tools) against BookOrbit **v3.11.0** (previous tracked baseline: v3.10.0, per `docs/coverage-review-2026-11.md`'s Outcome section).

- **BookOrbit:** the v3.11.0 release notes and changelog (https://github.com/bookorbit/bookorbit/releases/tag/v3.11.0), plus a targeted source diff between tags `v3.10.0` (`cf04f93`) and `v3.11.0` (`17ffd73`) of the controllers, DTOs and shared types the client touches — `server/src/modules/book/book.controller.ts` and its `dto/`, `packages/types/src/book.ts`, `server/src/modules/reading-history/*`, `server/src/common/utils/rating.utils.ts` — plus a re-run of `scripts/generate-route-catalog.mts` against a fresh `v3.11.0` checkout to diff the full admin route catalog (997 → 1011 routes) for anything our admin escape-hatch tools or permission checks assume.
- Not diffed line-by-line this round (additive/UI-only per the changelog, or admin-only and out of scope per the Nov review's policy): Smart Scope new rule types (narrator, series-gap, story-arc filters, template sharing), the comic/manga volume-vs-chapter-vs-issue series-unit split beyond the one new field confirmed below, the book-request upload-to-close-request admin flow, and the Library Dock tag-editing addition.

No live calls were made against a running BookOrbit instance; all findings are from reading the v3.10.0→v3.11.0 source diff and the regenerated route catalog.

## Outcome (2026-12-01)

One breakage (B1) and three gaps (G1–G3) found, all stemming from a single v3.11.0 feature: half-star personal ratings (`feat(books): support personal half-star ratings`, closes #1429/#2212). No regressions found elsewhere — the v3.10.0→v3.11.0 admin route diff is otherwise purely additive (14 new routes: book-request upload-to-close endpoints, `app-settings/invitation-lifetime`, `app-settings/starting-permissions`, `metadata/story-arcs`, `users/:id/kindle-recipients`, plus the three rating/history routes below), and five `/uploads/*` session routes had their `apiKeyForbidden` flag cleared (now API-key-usable) with no corresponding MCP tool affected.

## Breakages

| ID | Breakage | Affected tools | Proposed fix | Effort |
| --- | --- | --- | --- | --- |
| B1 | **Rating schema and guidance are stale.** v3.11.0 dropped the `library_edit_metadata` permission requirement from `POST /books/bulk-set-rating` entirely (confirmed in both the source diff and the regenerated route catalog: the route's `permissions` array is now empty) and widened accepted values from whole stars 1–5 to the ten half-star increments in `PERSONAL_RATING_VALUES` (`0.5, 1, 1.5, … 5`). Our `write-schema.ts` still validates/describes `set_rating`'s `rating` field as "Whole stars 1-5, or null to clear the rating" — so a valid call like `rating: 4.5` is rejected client-side before the request is ever sent. `error-hints.ts` still hard-codes "BookOrbit requires the library_edit_metadata permission to set ratings... ask an admin to grant it" for 403s on this path, which is now flatly wrong and would send users/admins chasing a permission grant they don't need. | `set_rating` (write-tools.ts, write-schema.ts), `error-hints.ts` | Widen `write-schema.ts`'s `rating` validator to accept the `PERSONAL_RATING_VALUES` set (or any 0.5-aligned value 0.5–5) instead of whole integers; update the tool description accordingly. Remove or down-rank the `library_edit_metadata` remediation hint for `/books/bulk-set-rating` in `error-hints.ts` (keep a generic fallback in case a future BookOrbit version reintroduces a gate). | S |

## Gaps: BookOrbit features since v3.10.0

| ID | Feature | Source | Proposed tool or change | R/W | Effort |
| --- | --- | --- | --- | --- | --- |
| G1 | `ratingExact` field: the exact half-star value (e.g. `4.5`), additive alongside the existing `rating` field which stays rounded to the nearest whole star for older-client compatibility. Present on `BookCard`, `BookDetail` and `ReadingAttempt`. | v3.11.0 | Add `ratingExact` to the Zod schemas in `api-schemas.ts`/`types.ts` and surface it from `get_book`, `query_books`, `get_reading_history` and friends (fall back to `rating` when absent, per BookOrbit's own compatibility note). Without this, reads silently round away the precision B1's fix would let writes set. | R | S |
| G2 | `PATCH /books/:id/personal-rating`: a new single-book rating endpoint (no `@RequirePermission` at all — any user with book access can use it), separate from the bulk endpoint. | v3.11.0 | Optional. `set_rating`'s existing bulk endpoint already handles the single-book case fine once B1 is fixed, so this is a nice-to-have alternate path, not a gap in capability. Low priority. | W | S |
| G3 | `DELETE /reading-history/:attemptId`: lets a reader remove a finished-read entry for a book that's since been deleted from the library (204 on success, 404 if not found or not the caller's own). Confirmed as a new row in the regenerated route catalog. | v3.11.0 | New write tool, e.g. `delete_reading_history_entry(attemptId)`, scoped like `request_book`: explicit, `readOnlyHint: false`, destructive-but-scoped (only works on reads whose `bookId` is already null). `get_reading_history` already returns `attemptId`, so no discovery gap. | W | S |

Observed but not proposed (admin-only, or additive to data our tools already pass through opaquely, consistent with the Nov review's "not proposed" policy):

- **Book-request upload-to-close.** New admin/approver routes (`/admin/book-requests/:id/upload*`, `/book-request-fulfilment/:id/upload*`) let an approver upload files directly to close a request instead of waiting on a release. Admin/approver write workflow, same category as the request-pairs and Library Dock writes the Nov review already excluded.
- **Smart Scope new rule types** (narrator, series-gap, story-arc filters) and **template sharing/import**. Our `list_smart_scopes`/`get_smart_scope_books` tools pass scope IDs and filter bodies through opaquely with no client-side enum of rule types, so these are usable today with no code change.
- **`app-settings/invitation-lifetime`, `app-settings/starting-permissions`, `users/:id/kindle-recipients`.** New admin-settings routes, already reachable via the generic `api_get`/`api_write` escape-hatch tools now that the refreshed `src/admin-routes.json` includes them — no dedicated tool needed.
- **`metadata/story-arcs`.** New metadata facet endpoint backing the story-arc Smart Scope rule; out of scope until/unless a Smart-Scope-rule-specific gap is raised.

## Recommendation

1. **Must do:** B1. It's a one-line schema widening plus a stale-hint removal, Small effort, and it's the only thing actively blocking functionality BookOrbit now supports.
2. **High value, small effort:** G1 (otherwise every read tool silently rounds away the precision B1 unlocks) and G3 (closes a real, newly-possible cleanup action with no tool today).
3. **Your call:** G2 is optional — only worth it if an agent workflow specifically wants single-book semantics over the bulk endpoint's atomic-batch behavior.
