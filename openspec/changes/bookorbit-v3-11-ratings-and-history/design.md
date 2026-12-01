# Design

## Context

See proposal.md for the motivation. These facts come from the BookOrbit `v3.11.0` tag:

- `packages/types/src/book.ts` exports `PERSONAL_RATING_VALUES = [0.5, 1, 1.5, … 5]`. `BulkSetRatingDto.rating` is `@IsOptional() @IsIn(PERSONAL_RATING_VALUES)`, so `0` and quarter steps are a 400 upstream.
- `server/src/common/utils/rating.utils.ts` stores `rating = Math.round(value)` and `ratingExact = Number.isInteger(value) ? null : value`. `ratingExact` is therefore **null for whole stars**, not a copy of `rating`. The shared types mark it `?: number | null` on `ReadingAttempt`, `BookCard`, `BookDetail` and `ReadingHistoryItem`, each with the comment "Fall back to rating".
- `ReadingHistoryController.remove` (`DELETE /reading-history/:attemptId`, 204) calls `softDeleteRemovedBookRead`. That updates `deletedAt` only where the attempt id matches, the user is the caller, `bookId IS NULL`, `outcome IS NOT NULL` and `deletedAt IS NULL`, within visible libraries. Any miss is a 404 `Read not found`. There is no permission decorator.

On the MCP side, `setRatingInputShape` is an `int().min(1).max(5)`. `shapeBookListItem` does not return `rating`. `shapeRead`, `get_book` and the passthrough attempts list return `rating` only. `sendWrite` already supports `DELETE`, sends once, and raises `WriteNotConfirmedError` for uncertain outcomes. `test/admin-gating.test.ts` derives the admin-off tool set from `registerTools`, and the count is pinned at 60.

## Goals / Non-Goals

**Goals:**

- Make `set_rating` accept exactly BookOrbit's value set and stop citing a removed permission.
- Report half-star precision everywhere a rating is already reported, plus on book-list items.
- Add the one new cleanup write with the same safety posture as the existing personal writes.

**Non-Goals:**

- Retargeting the project baseline to v3.11.0: the "targets v3.10.0" wording and the v3.10.0-pinned admin DTO values in `src/admin-schema.ts`. That is a follow-up change. (The audit commit `d7ba12e` on this branch already regenerated `src/admin-routes.json` from v3.11.0 and moved the version-watch tracked version to v3.11.0; Phase 5 review synced `ROUTE_CATALOG_VERSION` and the regeneration instructions to that catalog.)
- `PATCH /reading-history/:attemptId/rating`, the per-read rating that has existed since v3.10 and now also takes half stars. No tool exists for it today and none was requested.
- Changing `get_reading_history_summary`'s `averageRating`. It is already a plain number and may now be fractional, which needs no code change.

## Decisions

**1. Validate against the explicit value set, not just a range.**
`rating: z.number().min(0.5).max(5).refine(v => Number.isInteger(v * 2))`, nullable. Doubling and checking for an integer is exact for every float that can be a half step, unlike `multipleOf(0.5)` edge cases. A literal `z.union` of ten values would give worse error text. _Consequence:_ the JSON Schema that `tools/list` publishes carries only `minimum: 0.5`, `maximum: 5` and `null`, because the SDK's converter drops the `refine`. The half-step rule is stated in the field description ("Half stars 0.5-5 (0.5, 1, 1.5 … 5)") and enforced at runtime, so a value like 4.25 is rejected before sending. This is accepted (Phase 5 review). _Alternative:_ accept any number and let BookOrbit 400. Rejected: CLAUDE.md asks tools to validate inputs, and catching the error before sending avoids an HTTP round trip and a confusing upstream message.

**2. Delete the special-case 403 hint rather than rewording it.**
The generic branch in `error-hints.ts` already produces "The account lacks the BookOrbit permission X…". That stays correct if a future release reintroduces a gate, and it doesn't claim a requirement that no longer exists. _Alternative:_ keep a softened rating-specific hint. Rejected: it would describe the v3.10 server, which this fork is moving off.

**3. `ratingExact` is the resolved value, and `rating` is left as BookOrbit sends it.**
Output `ratingExact = typeof raw.ratingExact === "number" ? raw.ratingExact : (raw.rating ?? null)`, through one helper in `tool-utils.ts` shared by all shapers. Agents can then read `ratingExact` alone. _Alternatives:_ (a) pass BookOrbit's raw `ratingExact` (null for whole stars). Rejected: agents would have to know the fallback rule, and a null next to `rating: 4` looks like "unrated". (b) Overwrite `rating` with the precise value. Rejected: it silently changes an existing field's meaning for clients that treat it as whole stars.

**4. Book-list items include `rating`/`ratingExact` only when BookOrbit's item has a `rating` key.**
Some list sources (search hits, some facets) may not carry personal fields. Emitting `null` there would misreport "unrated". The `in` check keeps each item's output bounded and honest. `get_reading_attempts` currently passes items through raw. It will spread the item and set the resolved `ratingExact`, so the passthrough behavior is otherwise preserved.

**5. `delete_reading_history_entry` lives in `write-tools.ts` and is always registered.**
It is a personal write, like `set_rating` and the collection writes, and BookOrbit scopes it to the caller's own deleted-book reads. It belongs with those, not behind `BOOKORBIT_ADMIN_TOOLS`. Annotations are `readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false`. Repeating it changes nothing further (the second call is a 404), and it is still never retried. It uses the existing `writeGuard` with an after-send note that points to `get_reading_history`. There is no pre-flight read: BookOrbit has no get-by-attemptId route, and its own predicate (null `bookId`, finished, caller-owned) is authoritative. A pre-check would also add a race. A 404 hint keyed on `DELETE` + `/reading-history/<id>` explains the null-`bookId` rule.

**6. Fork-block placement and tool-count bookkeeping.**
Every edit to an upstream-owned file goes inside `// ---- fork: BookOrbit v3.11 ----` markers, following the CLAUDE.md merge convention. In `test/admin-gating.test.ts`, `UPSTREAM_TOOL_COUNT` stays 60, meaning upstream. A new `FORK_USER_TOOL_COUNT = 1` is added, and the admin-off assertions use `UPSTREAM_TOOL_COUNT + FORK_USER_TOOL_COUNT`. The name-set comparison already follows `registerTools`, so it needs no change. CLAUDE.md's "with it off, the tool surface matches upstream exactly" becomes "upstream plus the fork's v3.11 personal write". _Alternative:_ a separate `registerForkUserTools` called from `build-server.ts`. Rejected: it would break the `registerTools`-derived set, and the test file would need more churn than the count change.

**7. G2 (`PATCH /books/:id/personal-rating`) is deferred.**
After B1, `set_rating({ bookIds: [id], rating })` performs the same single-book write. Both routes are now ungated, and the bulk route is atomic. The PATCH route's advantages are a per-book response body and single-book semantics. No current agent workflow needs either, since `get_book` already confirms the result. A second rating write tool would make agents choose between two near-identical writes and would add to the tool count. Revisit if a workflow needs the PATCH response, for example to confirm a locked-rating skip without a follow-up read.

## Risks / Trade-offs

- [The fork drifts further from upstream (61 commits behind)] → The edits are small and fenced in fork blocks. If upstream ships its own v3.11 support, take theirs and drop these blocks during the merge.
- [A v3.10 server rejects `4.5` with a 400 that says nothing about versions] → Acceptable: the project is moving to v3.11, and the README notes that half stars need BookOrbit v3.11+.
- [A list source sends `rating` but never `ratingExact`] → The fallback reports the whole-star value, which is the best information available.
- [An agent deletes the wrong history entry] → Only reads of already-deleted books qualify, and BookOrbit soft-deletes. The tool is `WRITE:`-labelled, needs the user's explicit request, and reports exactly which `attemptId` was removed.

## Migration Plan

No data or config migration. Deploying is a normal image rebuild. Rolling back to the prior image restores whole-star validation and drops the new tool. No server-side state depends on the MCP version.
