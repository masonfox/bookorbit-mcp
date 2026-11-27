# Tasks

## 1. Repository, branch and baseline

- [ ] 1.1 Add `upstream` (`joshstrange/bookorbit-mcp`) and fetch it. Once the user has created the standalone repo `masonfox/bookorbit-mcp` (a plain repository, not a GitHub fork), add it as `origin` and fetch it. Verify with `git remote -v` and `gh repo view masonfox/bookorbit-mcp`.
- [x] 1.2 Create branch `admin-tools` from `upstream/main` and cherry-pick the OpenSpec scaffolding commit (`445bbe8`) and this change's planning files onto it. Verify that `git log` shows upstream history plus the OpenSpec commits, and that `openspec status --change add-admin-tools-and-inbound-auth` still resolves.
- [x] 1.3 Run `npm ci`, then `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm test` and `npm run build` before any change. Verify that all five pass and that 267 tests pass, and record the baseline.
- [x] 1.4 Clone BookOrbit `v3.10.0` (`--depth 1`) to a scratch directory outside the repo for the generator and DTO reference. Verify that `server/src/modules/book-dock/book-dock.controller.ts` exists there.

## 2. Inbound auth for HTTP mode

- [x] 2.1 Add `loadInboundAuthConfig(env)` to `src/config.ts`: trim the value, treat empty as unset, validate `^[A-Za-z0-9_-]{32,}$`, and on failure throw an error that suggests `openssl rand -hex 32` and never includes the value. Verify with new cases in `test/config.test.ts` for valid, short, bad characters and empty values.
- [x] 2.2 Extend `createMcpHttpHandler(build, { authToken? })` in `src/http-server.ts`:
  - compare sha256 digests with `timingSafeEqual` for the Bearer header and for `POST /mcp/<token>`
  - answer failures with 401 plus `WWW-Authenticate: Bearer` and a JSON-RPC error, without reading the body
  - leave `/health` unchanged
  - return 404 for `/mcp/*` when no token is set

  Verify with the 2.4 tests.

- [x] 2.3 Wire `src/http.ts`: pass the token to the handler, print "inbound auth enabled" or the unauthenticated warning on stderr, and keep the ready line at `/mcp` with no token. Verify by running `MCP_AUTH_TOKEN=<64 hex> node --import tsx src/http.ts` with a dummy `BOOKORBIT_URL` and API key, and checking that stderr contains no token text.
- [x] 2.4 Add tests to `test/http-server.test.ts` covering:
  - no credentials → 401 + `WWW-Authenticate`
  - wrong Bearer, and a prefix of the token → 401
  - correct Bearer → MCP `initialize` succeeds
  - correct path token → succeeds
  - wrong path token → 401
  - `/health` open with a token set
  - unset token → upstream behavior and `/mcp/x` returns 404

  Verify that `npm test` passes.

## 3. Admin gating and client surface

- [x] 3.1 Add `loadAdminToolsFlag(env)` to `src/config.ts`, accepting true/1/yes/on and false/0/no/off/empty and rejecting anything else. Verify with `test/config.test.ts` cases.
- [x] 3.2 Change `buildServer(client, service, opts = {})` so that `opts.admin` calls `registerAdminTools` and appends `ADMIN_INSTRUCTIONS`. Create `src/admin-tools.ts` with an empty `registerAdminTools` and the `ADMIN_INSTRUCTIONS` constant (under 400 characters). Wire the flag in `src/http.ts` and `src/server.ts`. Verify with a test that the default `tools/list` equals the upstream set and the instructions are unchanged, and that admin on appends the addendum.
- [x] 3.3 In `src/bookorbit-client.ts`:
  - make `rawFetch` use `init.signal ?? AbortSignal.timeout(30_000)`
  - widen `sendWrite` to accept `PUT` and an optional headers/signal extra
  - add a marked `// ---- fork: admin API surface ----` section with `adminRead`, `adminWrite` and `adminStream`

  Verify with `test/admin-client.test.ts`:
  - a GET retries once on 503
  - a write is sent once on 502 and raises `WriteNotConfirmedError`
  - a PUT body is JSON
  - a caller signal aborts the request

- [x] 3.4 Create `src/admin-sse.ts` with `readSseEvents` (parse `data:` lines, multi-line data, CRLF, comments, `until` predicate, max events, abort). Verify with unit tests on synthetic SSE byte streams split across chunks.
- [x] 3.5 Add shared helpers in `src/admin-tools.ts`: `capText` (60k characters with a truncation note), admin annotation presets, and an `adminWriteGuard` that reuses upstream's `writeGuard` semantics. Verify with unit tests for truncation and for the unconfirmed-note text.

## 4. Metadata editing tools

- [ ] 4.1 In `src/admin-schema.ts`, add the `updateBookMetadata` shape (typed common fields plus passthrough), the `BOOK_METADATA_LOCK_FIELDS` tuple pinned to v3.10.0, the bulk-edit `fields` strict schema with an add/remove non-empty refinement, and the bookId limits (50 and 200). Verify with schema unit tests.
- [ ] 4.2 Register `update_book_metadata`, `set_metadata_locks`, `preview_metadata_refresh` and `refresh_book_metadata`, with descriptions noting locked fields and that a read-only key gets 403 on preview. Verify with `test/admin-metadata.test.ts`, which records the method, path, query and body for each and checks the annotations and `WRITE:` prefixes.
- [ ] 4.3 Register `bulk_edit_metadata`. Verify with tests for the body shape, more than 50 IDs rejected, an empty add rejected, unknown fields rejected, and a 502 producing an unconfirmed note after a single request.
- [ ] 4.4 Register `bulk_refresh_metadata` using `adminStream` with a 30-second budget: read `X-Bulk-Run-Id` and the first event, then abort. Verify with tests for:
  - returns the run ID and first event, and the body is cancelled
  - 429 message about 10 unfinished runs
  - header present but no event before timeout still returns the run ID
  - an empty-selection `done` with no header is reported
  - network failure → unconfirmed

## 5. Book Dock tools

- [ ] 5.1 Add the Book Dock schemas (list filters with status pending|ready|error, `limit` ≤100, hold and dock values, `fileIds` 1–100 unique, finalize overrides, and the both-or-neither default destination). Verify with schema unit tests.
- [ ] 5.2 Register `get_book_dock_summary`, `list_book_dock_files`, `get_book_dock_file` and `get_library` (with folders). Verify with `test/admin-book-dock.test.ts` route and query assertions, and folder shaping.
- [ ] 5.3 Register `update_book_dock_file`, `book_dock_apply_fetched`, `book_dock_retry_fetch`, `book_dock_set_target`, `book_dock_discard` and `book_dock_control`. Verify with tests that bodies contain only `fileIds` plus targets (never `selectAll`), that a 204 is handled for discard and rescan, and that annotations are correct (discard is destructive).
- [ ] 5.4 Register `book_dock_preview_finalize` (read-only hint, description says a write key and `library_upload` are required) and `book_dock_finalize` (not idempotent, with a `list_book_dock_files` check note). Verify with tests for the body, a half-destination refused, and a 503 on finalize sending once and returning an unconfirmed note.

## 6. Library maintenance tools

- [ ] 6.1 Register `scan_library` (202 → started), `get_scan_history` (default limit 5, max 50) and `refresh_library_covers`. Verify with `test/admin-maintenance.test.ts` route assertions.
- [ ] 6.2 Register `get_metadata_fetch_status`, `get_metadata_fetch_failures` and `metadata_fetch_control` (run, run/:libraryId, pause, resume, cancel, retry-failed; misplaced arguments refused). Verify with tests for each action's path.
- [ ] 6.3 Register `get_missing_resources` with the `library_delete_books` note, and confirm that no clean or sweep tool exists. Verify with a test of the route and a test that no registered tool name contains `clean`.
- [ ] 6.4 Register `write_metadata_to_files` (dry run by default, `adminStream` with a 280-second budget that can be overridden in tests, read until `done: true`, bounded sample of progress events). Verify with tests for:
  - the done summary returned
  - the default query `dryRun=true`
  - a timeout (short test budget) reporting cancel-on-disconnect
  - a stream ending without `done` reported as incomplete/unconfirmed

## 7. Route catalog and escape hatch

- [x] 7.1 Write `scripts/generate-route-catalog.mts` (TypeScript compiler API). It takes a BookOrbit checkout path, resolves controller path constants, skips prefix-excluded controllers, maps `Permission` enum names to values, and computes `readKeySafe` and `apiKeyForbidden` (InteractiveOnly without AllowApiKey, or RequireAppAttest). It writes sorted JSON to `src/admin-routes.json`. Verify that a run against v3.10.0 produces about 984 entries, that `GET /jobs` is forbidden, that `POST /books/query` is read-safe, and that a second run yields an identical file.
- [x] 7.2 Create `src/admin-routes.ts` with a JSON import, the segment matcher, `findRoute`, `searchRoutes` and `checkPath`, applying the refusal order from design decision 9. Verify with `test/admin-routes.test.ts`:
  - `:param` matching (`/books/42`)
  - `..`, scheme, `//`, backslash, `?` and `#` refused
  - `/auth/logout` refused while `GET /auth/me` is allowed
  - App Attest and interactive routes refused with hints
  - unknown routes allowed with a warning
- [ ] 7.3 Register `list_api_routes`, `api_get` (GET, or POST only when read-safe) and `api_write` (`WRITE:`, destructive, sent once). Verify with tests that refusals send no request, unknown-route warnings appear in the output, and `api_write` on a 504 sends once and reports an unconfirmed outcome.
- [x] 7.4 Make sure `src/admin-routes.json` is emitted to `dist/` and that Prettier and ESLint ignore or accept it. Verify that `npm run build` creates `dist/admin-routes.json` and that `npm run format:check` and `npm run lint` pass.

## 8. Docs, version and delivery files

- [ ] 8.1 Add the README section "Fork additions: admin tools and inbound auth":
  - the env vars (`MCP_AUTH_TOKEN`, `BOOKORBIT_ADMIN_TOOLS`)
  - the per-group key permissions, including `library_delete_books` for missing resources and `library_upload` for preview/finalize
  - a Dockge `compose.yaml` on the external `foxlan` network (build from this repo, `BOOKORBIT_URL=http://bookorbit:3000`, `BOOKORBIT_API_KEY`, `BOOKORBIT_ADMIN_TOOLS=true`, `MCP_AUTH_TOKEN`, a `/cache` volume with `CACHE_DIR=/cache`)
  - Cloudflare tunnel notes (no Cloudflare Access; the long-stream timeout caveat)
  - the connector URL `https://<host>/mcp/<MCP_AUTH_TOKEN>`

  Verify that the README renders and that the compose snippet passes `docker compose config` if Docker is available locally (otherwise note it was skipped).

- [ ] 8.2 Update the `CLAUDE.md` Scope section with fork notes (admin tools, inbound auth, new files, merge-from-upstream guidance) and the new tool counts. Verify that the text matches the registered tool counts reported by a test.
- [ ] 8.3 Bump the version to `0.4.0-fox.1` in `package.json`, `package-lock.json` and `src/version.ts`. Verify that `get_server_info` and the server-info test report it.
- [ ] 8.4 Add `.github/workflows/ghcr.yml` (repository guard `github.repository == 'masonfox/bookorbit-mcp'`, push to `ghcr.io/masonfox/bookorbit-mcp` with `GITHUB_TOKEN`), leaving `container-image.yml` untouched. Verify with `git diff upstream/main -- .github/workflows/container-image.yml`, which should be empty, and a YAML lint/parse.

## 9. Integration and delivery

- [ ] 9.1 Run a protocol-level check: with the built server, admin on and a fake upstream, `tools/list` over HTTP with a Bearer token shows every admin tool, and admin off shows exactly the upstream count. Verify with a test in `test/mcp-protocol.test.ts` or `test/admin-gating.test.ts`.
- [ ] 9.2 Run all five checks (`format:check`, `lint`, `typecheck`, `test`, `build`). Verify that all pass, and report the test count (267 plus the new ones).
- [ ] 9.3 Audit the diff for secrets and real data: no `.env`, `bok_` keys, tokens or real library titles; fixtures are synthetic. Verify with `git diff upstream/main --stat` and `git grep -nE "bok_[0-9A-Za-z]{10}|foxnas"` returning nothing sensitive.
- [ ] 9.4 Make small, logical commits per group locally. Once `origin` exists, push `admin-tools` to it and open a PR against `masonfox/bookorbit-mcp:main` (`gh pr create --repo masonfox/bookorbit-mcp --base main`). Verify that the PR URL resolves and its base repo is `masonfox/bookorbit-mcp`, not upstream.

## Workflow follow-up

- Hand off: the PR link, the env vars to set, and API key creation steps (Settings > You > API keys, Read and write, with permissions `library_edit_metadata`, `book_dock_access`, `manage_book_dock`, `library_upload`, `manage_libraries` and `manage_metadata_config`). Flag that `get_missing_resources` also needs `library_delete_books`.
- Live smoke test after deployment: connect from Claude through the tunnel, run `get_server_info`, a `preview_metadata_refresh`, and a `write_metadata_to_files` dry run on a small library to confirm the tunnel timeout behavior.
- Archive this change after the PR merges into `masonfox/bookorbit-mcp`'s `main`.
