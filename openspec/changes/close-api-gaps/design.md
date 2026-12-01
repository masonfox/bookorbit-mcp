# Design

## Context

See proposal.md for scope and the deferred list. Constraints that shape the approach:

- **Fork discipline (`CLAUDE.md`).** Edits to upstream files stay inside `// ---- fork: … ----` blocks or are small additions, so merges from `joshstrange/bookorbit-mcp` stay cheap. New behavior goes in fork-owned files.
- **Existing fork primitives.** `BookOrbitClient.adminRead(path, { method, body })` and `adminWrite(path, method, body, what)` are generic: authenticated, `/api/v1`-relative, writes sent via `sendWrite` and not retried after a possibly-applied outcome (4xx → `BookOrbitError`, 5xx/timeout → `WriteNotConfirmedError`, login failure → `WriteNotSentError`). `admin-tools.ts` already provides `adminWriteGuard`, `okCapped` (60k cap with a truncation note) and annotation presets.
- **Upstream writes** (`write-tools.ts`) keep their own local `writeGuard`; they are not changed.
- **Statistics bug** lives in upstream code (`tools.ts`, `bookorbit-client.ts`). It is a genuine upstream bug, so the fix is written to be upstreamable and is not wrapped in a fork block.
- BookOrbit v3.10.0 source is the contract: each worker re-reads the controller and DTO for every route it touches (`server/src/modules/**`, `packages/types/src/**` at `cf04f93`).

## Goals / Non-Goals

**Goals:**

- One fork-owned file per tool group so groups can be built in parallel without touching each other's files.
- New tools reuse the fork's request primitives and guard; no new HTTP plumbing in `bookorbit-client.ts`.
- Every new tool has synthetic tests that pin the method, path, query and body sent, input refusals, and write-failure reporting.

**Non-Goals:**

- No response-shape re-validation for the new tools beyond what is needed to report results (bodies are passed through, capped, like the admin tools). The report's source-only audit did not re-derive response shapes.
- No opt-out switch for the personal tools (see Decisions, D2).
- No change to upstream tool names, schemas or behavior other than the two statistics fixes.

## Decisions

**D1. Personal tools are a fork surface registered from `build-server.ts`.** A new `src/personal-tools.ts` exports `registerPersonalTools(server, client)`, and the shared conventions live in `src/personal-common.ts` (which does not import the registrar, so there is no import cycle); the registrar calls one registrar per group file: `personal-request-tools.ts` (P2.1), `personal-annotation-tools.ts` (P2.2), `personal-reading-tools.ts` (P2.3, P2.4), `personal-shelf-tools.ts` (P2.5), `personal-read-tools.ts` (P3). `buildServer` calls it unconditionally inside a fork block, after `registerTools` and before the admin tools. _Alternative:_ registering inside upstream `registerTools` — rejected, because `test/admin-gating.test.ts` derives "upstream tools" from `registerTools`, and it would put fork code in the most merge-sensitive upstream function.

**D2. Default-on, not admin-gated, no new env switch.** The task and report class these with `set_read_status`/`set_rating`/collection writes: per-user, low-risk, usually on the user's own data. BookOrbit enforces its own permissions (which let a superuser or request manager act on other users' smart scopes or requests through the same tools), and a read-only API key already refuses every write with `API_KEY_READ_ONLY`, which is the existing way to run read-only. _Alternative:_ a `BOOKORBIT_PERSONAL_TOOLS` opt-out — not added because nothing in the report or task asks for it; recorded under Open Questions for the owner.

**D3. Reuse `adminRead`/`adminWrite`, `adminWriteGuard`, `okCapped`.** These are generic despite the name. `personal-common.ts` re-exports them under neutral names (`personalWriteGuard`, annotation presets) so group files read naturally and a later rename touches one place. _Alternative:_ typed client methods per route in `bookorbit-client.ts` — rejected: ~30 methods inside an upstream file for pass-through bodies.

**D4. Input validation in Zod, mirroring the DTOs.** Each group file declares its input shapes at the top (the pattern `write-schema.ts` uses), with bounds and enums copied from the v3.10.0 DTO/constant and a comment naming it. Cross-field rules (at least one update field, date order, restyle needs colour or style) are checked in the handler before sending, reported via `fail()` with "No request was sent." Smart-scope `filter`/`defaultSort` reuse the `query_books` rule and sort schemas from `query-schema.ts`, exported for the purpose.

**D5. Bulk results reported per ID.** BookOrbit's bulk request actions return `{ updated, failed }` / `removed`; the tool output keeps those arrays so partial success is visible, and the description says the bulk call is not atomic where upstream processes rows one by one.

**D6. Statistics: refuse rather than drop.** Misplaced parameters are refused before sending, naming the parameter and the kinds that take it, like `metadata_fetch_control`. Silently dropping `days: 30` on `session-timeline` would return an unrequested window as if it were the requested one. The client method builds its query from a per-kind allowlist table, so the tool and client cannot drift.

**D7. SSE handling.** The generator maps `Sse` to `GET`. `api_get` checks the response `content-type`; on `text/event-stream` it cancels the body and returns an error (BookOrbit's SSE handlers flush headers immediately, so this returns at once). _Alternative:_ a catalog `sse` flag and refusal before sending — rejected: it changes every entry's shape for 4 routes, and the response check also covers SSE routes missing from the catalog.

**D8. Wildcard matching.** A compiled segment `*` in the last position matches one or more remaining non-empty segments. Specificity ordering treats `*` as less specific than a literal or `:param`.

**D9. `api_get` body.** `apiGetInputShape` gains an optional `body` (JSON object or array). It is sent only on a POST that passed the `readKeySafe` check; a body with GET is refused before sending.

**D10. Test harness.** `test/helpers.ts`'s fork block gains `personalTools(upstream)`, mirroring `adminTools` (recording client, `call`, `configs`, `names`). Each group has its own `test/personal-*.test.ts`. `test/admin-gating.test.ts` gains `PERSONAL_TOOL_COUNT` / `PERSONAL_WRITE_TOOL_COUNT` and asserts the default surface is upstream + personal.

**D11. Work split for parallel workers.** A scaffold commit (registrar, five empty group registrars, test helper, gating test wiring) lands first on the branch. Then five independent workers, each owning disjoint files: (A) fixes cluster; (B) requests + account reads; (C) annotations/bookmarks; (D) reading records + personal note; (E) shelves. Shared docs (`README.md`, `CLAUDE.md`, `CHANGELOG.md`, gap-resolution summary, final counts) are written once at integration. Each worker owns its `docs/api/*` page(s).

## Risks / Trade-offs

- [Tool count grows from 60 to 91 by default; context cost for clients] → Group related actions into one tool where upstream offers a bulk route (`manage_book_requests`, `bulk_update_annotations`, kind-dispatched reads), and keep descriptions short.
- [Passed-through bodies can change shape upstream] → Tools return capped JSON and do not depend on fields beyond IDs/result arrays they report; live checks stay read-only.
- [`create_annotation` needs a CFI the model may not have] → The description says to take locations from `get_annotations`/`get_bookmarks`; a text-only annotation is allowed only if the DTO allows it.
- [Destructive personal tools default-on] → `WRITE:` labelling, `destructiveHint`, explicit IDs only, not retried after a possibly-applied outcome, and `purge_annotation` states it is permanent.
- [Upstream merge conflicts] → Only the statistics methods/descriptions and small fork blocks touch upstream files.

## Migration Plan

No data migration. Deploy as a new image; with admin off, clients see 31 more tools. Rollback is the previous image. The gateway contract (port, `/mcp`, `/health`, env names) is unchanged.

## Open Questions

- **Owner decision (does not block implementation):** should the personal tools get an opt-out env switch for deployments that want the old exact-upstream default surface? Implemented default-on per the task; adding a switch later would be additive.
