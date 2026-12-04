# Decision

**Disposition: proceed.** Date: 2026-12-01.

## Reviewed artifact

- Proposal commit: `fdf88be` (`docs(openspec): propose BookOrbit v3.11 ratings and history change`), covering `proposal.md`, `design.md`, `tasks.md` and the `personal-ratings` and `reading-history-cleanup` delta specs.
- Source findings: B1, G1, G2 and G3 in `docs/coverage-review-2026-12.md`.
- Approved by Mason.

## Verdicts

**Implementer (Claude).** Proceed. I re-checked the proposal against the audit:

- B1: the proposal widens `set_rating` to exactly `PERSONAL_RATING_VALUES` (0.5-5 in half steps, or `null`), validated before sending. It drops the `library_edit_metadata` claim from the description, README and API docs, and deletes the special-case 403 hint so the generic permission hint covers any future gate. This matches the audit's fix, including its request to keep a generic fallback.
- G1: `ratingExact` is added on every read that already reports `rating`, plus book-list items, with the fallback to `rating` that BookOrbit documents. Because BookOrbit sends `ratingExact: null` for whole stars, resolving the value in the MCP (design decision 3) is needed so agents do not read a whole-star rating as unrated. `rating` keeps its meaning, so the change is additive.
- G3: `delete_reading_history_entry(attemptId)` is a `WRITE:` tool with `destructiveHint: true`, is sent once and never retried, and reports 404s with the null-`bookId` rule. That matches the audit's scoping. It is always registered, like the other personal writes, which follows the CLAUDE.md approved-writes pattern.
- G2: deferring it is consistent with the audit, which marked it optional, and avoids two overlapping rating writes.

The tasks have concrete verification steps, the edits to upstream files stay inside fork blocks, and the tool-count bookkeeping (`FORK_USER_TOOL_COUNT`) keeps the gating test meaningful. I have no blocking concerns.

**Dev coordinator bot.** Proceed, no concerns. It independently re-read `proposal.md` and `tasks.md` against B1, G1 and G3, and confirmed that the scope, non-goals, acceptance criteria and test plan are sound and that the reasoning for deferring G2 is adequate.

## Test plan

1. Baseline: all five checks (`format:check`, `lint`, `typecheck`, `test`, `build`) pass before any change, and the test count is recorded.
2. B1: synthetic tests check that 0.5, 3, 4.5, 5 and `null` are sent unchanged and that 0, 4.25, 5.5 and -1 are rejected with no request sent. The description mentions half stars and not `library_edit_metadata`. A 403 on `/books/bulk-set-rating` produces the generic permission hint.
3. G1: a client test checks that `ratingExact` parses. Helper unit tests cover (5, 4.5) → 4.5, (4, null) → 4, (3, absent) → 3 and (null, absent) → null. Tool tests cover `get_book`, `get_reading_history`, `get_reading_attempts`, and list items with and without a `rating` key.
4. G3: a client test checks for exactly one DELETE to the exact path, and that a 502 raises `WriteNotConfirmedError` after one request. Tool tests cover 204 removal, `attemptId: 0` rejected before sending, a 404 hint after one request, an unconfirmed 502, the description and the annotations. A hint test checks that `/marks` 404s are unaffected. The gating test checks 61 tools with admin off and 90 with it on.
5. Integration: all five checks pass and the test count rises. The live `mcp-check` runs only if a `.env` is present, calls no writes, and is reported separately from offline results.

## Key assumptions and tradeoffs

- The target is BookOrbit v3.11.0 behavior, but the project baseline is not retargeted here (route catalog, version-watch, "targets v3.10.0" wording). That is a follow-up change.
- Against a v3.10 server, half stars return a 400 upstream and the delete route returns a 404. This is accepted and documented as "BookOrbit v3.11+".
- `ratingExact` is a resolved value, not a raw passthrough. List items emit rating fields only when BookOrbit's item has a `rating` key, so nothing is misreported as unrated.
- The delete tool does no pre-flight read, because there is no get-by-attempt route and BookOrbit's predicate is authoritative. The tool is idempotent in effect but is never retried.
- The fork drifts slightly further from upstream. This is mitigated by fenced `// ---- fork: BookOrbit v3.11 ----` blocks.

## Phase 5 discuss-tier decisions

Date: 2026-12-01. Source: multi-review run `mr-20261201-1702` (triage items 12–16, verdicts A, B-redirect, M, N and L). The decisions were made by the implementer (Claude) under the dev coordinator's standing rule for this phase. Prefer fixing the spec, docs, metadata or wording so they accurately describe existing, pre-existing or correctly scoped behavior, rather than touching shared or upstream code paths (such as `authFetch` or redirect handling) that are out of scope and used by every other write. Change code only when this change itself introduced the defect and the fix is small and local to files it already touches. The autofix tiers had already settled at 476/476 tests.

### 1. Password-login 401 replay on `DELETE /reading-history/:id` (security-1, correctness-1, spec-conventions-1)

**Finding.** `deleteReadingHistoryEntry` → `sendWrite` → `authFetch`. With password login, a 401 is followed by re-authentication and one re-send of the same request, which conflicts with the cleanup spec's literal "exactly one DELETE".
**Options.** (1) Clarify the spec and docs: a single re-send after a 401 and a successful re-login is not a retry. (2) Add a `noAuthReplay` opt-out to the shared auth path. (3) Defer as a cross-cutting follow-up.
**Decision: option 1, no code change.** The verifier confirmed the behavior is pre-existing: `setRating` and `deleteCollection` used the same path on `main`. `authFetch` serves every authenticated request. A 401 comes from BookOrbit's authentication guard before the route runs, so the first request was not applied, and `WriteNotSentError` already encodes that assumption. Option 2 would change the shared auth path for one tool and leave the other writes inconsistent, which the rule excludes. The spec now defines "exactly one request" as attempts at the write, adds a password-login 401 scenario, and the README, `docs/api/README.md` and `docs/api/reading-history.md` describe the re-send. Commit `5ce795d`. If the project later wants no replay for any write, that is a cross-cutting change covering all writes, not this tool alone.

### 2. Fetch follows redirects for writes (security-2, redirect part)

**Finding.** `rawFetch` uses fetch's default `redirect: "follow"`. A 303 turns the DELETE into a GET, and a 307 or 308 re-sends the DELETE to the target.
**Options.** (a) Set `redirect: "manual"` for this write, or for all writes, in the shared transport. (b) Document the behavior.
**Decision: (b), docs only.** The verifier confirmed this is pre-existing transport behavior shared by every request on `main`, and found no evidence that BookOrbit redirects API routes. The part this change introduced, reporting `removed: true` after any 2xx, was already fixed in tier 2 (`5dc7885`): only a 204 confirms removal, so a 303 redirect that ends at a 200 page is reported as unconfirmed. The remaining case is a 307/308 proxy that forwards the DELETE and gets a 204, which `docs/api/reading-history.md` and `docs/api/README.md` now describe, with the advice to set `BOOKORBIT_URL` to the final origin. Commit `8547afb`. A `redirect: "manual"` policy would belong in a follow-up covering every write.

### 3. Route catalog labelled v3.10.0 while the committed catalog is v3.11.0 (spec-conventions-8, maintainability-3)

**Finding.** `d7ba12e` (the coverage audit, on this branch) regenerated `src/admin-routes.json` from v3.11.0, but `ROUTE_CATALOG_VERSION`, the README `list_api_routes` row and the CLAUDE.md regeneration command still said v3.10.0. Following the CLAUDE.md command would also have overwritten the catalog with the older route set.
**Decision: fix the label and instructions.** This is metadata that this branch made inaccurate, so the fix belongs here, and it touches only fork-owned files plus docs. No test pins the version string. `ROUTE_CATALOG_VERSION` is now `v3.11.0` (it feeds `list_api_routes`' `catalogVersion` and the refusal and warning text). The README row and regeneration note and the CLAUDE.md command now name v3.11.0. The design non-goal and the tasks follow-up now record that the catalog and the version-watch tracked version already moved in `d7ba12e`. The remaining baseline retarget (the "targets v3.10.0" wording and the v3.10.0-pinned admin DTO values in `src/admin-schema.ts`) stays a follow-up, as the original decision intended. That decision's "Key assumptions" bullet above is superseded on these two points. Commit `47f1663`. Four admin tests (`test/admin-api.test.ts`, `test/admin-routes.test.ts`) matched the old label inside the not-in-catalog warning. They still check that the warning is emitted, and only their expected version text moved to v3.11.0 (commit after `1f2eac4`). No warning or refusal behavior changed.

### 4. `tools/list` drops the half-star step constraint (maintainability-1)

**Finding.** The SDK's Zod-to-JSON-Schema converter drops `.refine`, so `set_rating`'s published schema shows a 0.5–5 range with no step. The verifier confirmed that `multipleOf(0.5)` would be emitted.
**Options.** (a) Switch to `multipleOf(0.5)` or a literal union. (b) Keep the schema and document the gap.
**Decision: (b).** Design decision 1 explicitly considered and rejected both `multipleOf(0.5)` (edge cases) and a literal `z.union` (worse error text). Overriding that recorded design choice is not a review autofix, and the rule favors accurate documentation. The step is stated in the field description and enforced before sending, so an off-step value never reaches BookOrbit. Design decision 1 now records the `tools/list` consequence as accepted, and `docs/api/reading-state-writes.md` mentions it. Commit `6bacd2b`. Revisit only if a client is found to rely solely on the JSON Schema.

### 5. Task 2.4's literal grep check fails (spec-conventions-5)

**Finding.** Task 2.4 requires no rating-related `library_edit_metadata` match, but three docs mention the permission. Each one correctly says v3.11 removed the gate.
**Decision: amend the task wording.** The functional requirement, that no doc says rating needs the permission, is met, and the historical mention helps v3.10 users. The acceptance check now allows mentions that the gate was removed, with a Phase 5 note listing the three matches. Commit `14ee232`.

### Outcome

All five were resolved with spec, docs or metadata changes. The only source edit is a version-label string constant in a fork-owned file, plus the four test expectations that quoted it. No shared or upstream code path changed, and no tested external behavior changed. Follow-ups, if wanted, are a project-wide no-auth-replay and no-redirect policy for every write, and the remaining v3.11.0 baseline retarget.
