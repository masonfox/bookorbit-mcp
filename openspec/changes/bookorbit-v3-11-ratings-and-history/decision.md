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
