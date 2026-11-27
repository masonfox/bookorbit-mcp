# Design

## Context

- **Repository state.** This local repo (`C:\Users\Mason Fox\git\bookorbit-mcp`) contains only an OpenSpec scaffolding commit (`445bbe8`) and has no remote. Upstream source lives at `joshstrange/bookorbit-mcp` (v0.4.0, 60 tools, Node ≥20, `@modelcontextprotocol/sdk` 1.29, zod 3, `node:test` + tsx). Planning inspected read-only clones of upstream `main` and BookOrbit `v3.10.0` in the session scratchpad.
- **Upstream seams used here:**
  - `buildServer(client, service)` in `src/build-server.ts`.
  - `createMcpHttpHandler(build)` in `src/http-server.ts`. It routes `/health`, `/mcp` and 404, and owns `rpcError` and `sendJson`.
  - `loadConfig` and `loadHttpConfig` in `src/config.ts`.
  - In `bookorbit-client.ts`:
    - `authFetch` adds auth and one re-auth on a 401.
    - `sendWrite` (POST/PATCH/DELETE) turns failures into `WriteNotSentError` or `WriteNotConfirmedError`.
    - `send` retries only GETs and listed query POSTs.
    - `rawFetch` hard-codes `AbortSignal.timeout(30_000)`.
    - `extractError` handles error bodies.
  - In `write-tools.ts` and `tool-utils.ts`: `writeGuard`, `ok`, `fail`, `errorText`, `guard` and `READ_ONLY_ANNOTATIONS`.
  - `metadata-stream.ts` already parses SSE for the request search.
  - The test harness `test/helpers.ts` has `recordingClient`, which records `{method, path, body}` from a fake `fetchImpl`.
- **BookOrbit v3.10.0 facts verified in source** (some differ from the original brief; the specs follow the source):
  - The global prefix is `api/v1`, excluding `api/kobo/:deviceToken/*`, `api/v3/*` and `api/UserStorage/*`. Those Kobo-compatible controllers are not under `/api/v1`, which is why roughly 1009 route decorators come out to about 984 catalog entries.
  - `ValidationPipe` runs with `whitelist` and `forbidNonWhitelisted`, so passthrough fields that are not in a DTO are rejected by BookOrbit with a 400. The MCP does not need to filter them.
  - `GET /book-dock/files` accepts only `status ∈ {pending, ready, error}`. `extracting` and `fetching` appear only on the file objects themselves.
  - `/book-dock/finalize/preview` needs both `book_dock_access` and `library_upload`, and it is not `@KeyReadSafe`, so a read key gets 403.
  - `GET /maintenance/missing-resources` requires **`library_delete_books`**, which is not in the key permission list from the brief. The README and the final hand-off must say so.
  - BookOrbit sets no server-side cap on bulk `bookIds`. The 50 and 200 limits are MCP-side safety limits.
  - `bulk-refresh-metadata` goes through `BulkRunsService.startAndStream`. The `X-Bulk-Run-Id` header comes with the 200, a 429 is returned before the stream starts when 10 runs are unfinished, and an empty selection answers at once with a `done` event and no run ID.
  - `write-metadata-to-files` sends unnamed `data:` events. Completion is `{done: true, processed, succeeded, failed, skipped}`, and a disconnect sets `isCancelled`.
  - `GET /libraries/:id` returns `{...library, folders}`, while the existing `list_libraries` tool drops folders.
  - `@InteractiveOnly`, `@AllowApiKey` and `@KeyReadSafe` are in `common/decorators/api-key-policy.decorator.ts`, and `@RequireAppAttest` is in `modules/app-attest/app-attest.guard.ts`. Controller paths are sometimes constants (`HEALTH_ROUTE`, `APP_INFO_ROUTE`, `RELEASE_NOTES_ROUTE`) or `@Controller()` with no path.

## Goals / Non-Goals

**Goals:**

- Keep upstream merges cheap. New behavior goes in new files, and edits to existing files are small additions in clearly marked blocks.
- Change nothing observable when `MCP_AUTH_TOKEN` and `BOOKORBIT_ADMIN_TOOLS` are unset, apart from the stderr warning.
- Reuse the existing write semantics (`sendWrite`, `writeGuard`) rather than inventing a second error model.

**Non-Goals:**

- OAuth or Cloudflare Access integration. The shared secret is the only inbound auth.
- Selection by query or `selectAll` for Book Dock or bulk book actions.
- Dedicated tools for clean/sweep maintenance endpoints, `/jobs`, `/api-keys`, or the Book Dock settings, uploads and library-dock admin. `api_write` covers what an API key may call.
- A compatibility layer for BookOrbit versions other than v3.10.0.
- Live tests against the real library. All tests use synthetic fixtures.

## Decisions

1. **Repository bootstrap (decided).** The project lives in a standalone repo, `masonfox/bookorbit-mcp`: a plain repository the user creates, not a GitHub fork. That way it can be private, and it doesn't depend on GitHub's fork relationship. In this directory:
   - Add `upstream` for joshstrange and fetch it. Pulling upstream changes works through this remote, fork or not.
   - Create `admin-tools` from `upstream/main` and cherry-pick the OpenSpec scaffolding commit onto it, so the PR carries the plan alongside the code.
   - Commit locally. Once the user has created `masonfox/bookorbit-mcp`, add it as `origin` and push.
   - Leave the old local-only `HEAD` history alone.

   _Alternatives:_ a GitHub fork was rejected because forks of public repos must be public. Cloning fresh elsewhere and copying `openspec/` over was rejected because it orphans this working directory.

2. **Auth check inside `createMcpHttpHandler`.**
   - Add an optional second parameter, `{ authToken?: string }`.
   - Precompute `sha256(token)` once.
   - For each request: route `/health` unchanged. For `/mcp`, hash the bearer value from `Authorization` (scheme compared case-insensitively) and compare with `timingSafeEqual`. For `/mcp/<seg>` with a token configured, hash and compare `<seg>`.
   - Hashing both sides makes the lengths equal, so `timingSafeEqual` never throws and the token length isn't revealed.
   - The check runs before the body is read, so unauthenticated uploads are not buffered. Their bodies are drained with `req.resume()`.
   - Unauthorized requests get `rpcError(res, 401, -32001, "Unauthorized: …")` plus `WWW-Authenticate: Bearer`.
   - `/mcp/*` returns 404 when no token is configured, which keeps upstream behavior.

   _Alternative:_ a wrapper handler in `http.ts`. Rejected because tests target `createMcpHttpHandler` directly and path routing already lives there.

3. **Config.** Add `loadInboundAuthConfig(env)` and `loadAdminToolsFlag(env)` to `config.ts` as new exports, leaving `loadConfig` and `loadHttpConfig` untouched. `http.ts` logs either "inbound auth enabled" or the unauthenticated warning, and the ready line stays `http://host:port/mcp`. `server.ts` (stdio) reads only the admin flag, since inbound auth is HTTP-only.

4. **`buildServer(client, service, opts?: { admin?: boolean })`.**
   - With `admin` set, it calls `registerAdminTools(server, client)` from `src/admin-tools.ts` and uses `SERVER_INSTRUCTIONS + " " + ADMIN_INSTRUCTIONS`.
   - `ADMIN_INSTRUCTIONS` is exported from `admin-tools.ts` so `build-server.ts` changes by only a few lines.
   - The default `opts` keeps the existing call sites and tests valid.

5. **Client additions** (one block in `bookorbit-client.ts`, marked `// ---- fork: admin API surface ----`):
   - `rawFetch(path, init)`: use `init.signal ?? AbortSignal.timeout(30_000)`. This is a one-line change that preserves the default.
   - `sendWrite`: widen `method` to include `"PUT"`, and add an optional `init` extra (headers and signal) so SSE writes can pass `Accept` and their own signal.
   - `adminRead(path, init?)` → `Response`: an `authFetch` GET, or a POST for read-safe routes, so it reuses `send`. GETs get upstream's single retry, and a read-safe POST is not retried unless upstream already lists it.
   - `adminWrite(path, method, body, what)` → `{ httpStatus, body }`. It wraps `sendWrite` and parses JSON, text or an empty body.
   - `adminStream(path, method, body, what, { signal })` → `Response`. It wraps `sendWrite` with a caller-supplied signal and `Accept: text/event-stream`. The caller reads the body.

   A generic SSE reader, `readSseEvents(response, { until, maxEvents, signal })`, goes in a new file, `src/admin-sse.ts`. It is shaped like `metadata-stream.ts` but stays separate, so upstream's file is untouched. It yields parsed `data:` JSON events and stops when `until(event)` returns true or the stream ends.

6. **Timeouts for SSE.**
   - `bulk_refresh_metadata` uses an `AbortController` with a 30-second budget. It returns as soon as the header and first event arrive, then calls `controller.abort()` and cancels the body. A server-side bulk run survives the disconnect.
   - `write_metadata_to_files` uses a 280-second budget, under typical 300-second gateway and Cloudflare limits. When it times out, it aborts and reports cancellation, because the server stops on disconnect.
   - In both cases a failure before any response falls into `sendWrite`'s unconfirmed path.

7. **Schemas in `src/admin-schema.ts`.**
   - The input shapes are zod raw shapes.
   - `updateBookMetadataInput` types the common fields (title, subtitle, description, publisher, publishedDate, publishedYear, editionName, originalPublishedYear, language, pageCount, seriesName, seriesIndex, seriesMemberships, isbn10, isbn13, authors, genres, tags, plus narrators via passthrough) with `.passthrough()`.
   - `BOOK_METADATA_LOCK_FIELDS` is copied as a const tuple, with a comment pinning it to `packages/types/src/metadata-lock.ts@v3.10.0`.
   - Bulk-edit `fields` is a `.strict()` object, so unknown keys fail locally with a clear message.

8. **Route catalog.**
   - `scripts/generate-route-catalog.mts` uses the TypeScript compiler API (`typescript` is already a devDependency) over `server/src/**/*.controller.ts` in a v3.10.0 checkout whose path is passed as an argument. Using the AST rather than regex is more robust to decorator layout.
   - It resolves `@Controller('x')`, `@Controller({ path })`, `@Controller()` and identifier constants by looking up `const X = '...'` in the imported module.
   - It skips the controllers excluded from the `api/v1` prefix.
   - Each entry gets: the method decorators (`Get`/`Post`/`Put`/`Patch`/`Delete`/`All`); `@RequirePermission` arguments from the class and method, as `Permission.X` enum names mapped to their string values by reading the `Permission` enum; `@KeyReadSafe` as `readKeySafe`; and `apiKeyForbidden = ((classInteractive || methodInteractive) && !methodAllow) || appAttest`.
   - The script writes sorted, two-space JSON to `src/admin-routes.json`.
   - `src/admin-routes.ts` imports the JSON. Upstream's `tsconfig` already sets `resolveJsonModule`, so `tsc` emits it into `dist/` and `npm run build` stays a single step. The file compiles each path into a segment matcher and exports `findRoute(method, path)`, `searchRoutes` and `checkPath`.

9. **Escape-hatch policy order.** Normalize, then refuse unsafe syntax (`..`, a scheme, `//`, `\`, `?`, `#`, a non-leading-slash path), then refuse `/auth*` other than `GET /auth/me`, then look up the catalog and refuse `apiKeyForbidden`. Unknown routes are allowed with a warning. `api_get` with POST requires a catalog hit with `readKeySafe`. Query values are built with `URLSearchParams`, and arrays are appended as repeated keys.

10. **Output cap.** `capText(json, 60_000)` in `admin-tools.ts` serializes the result. When the text is longer, it truncates and appends `{ truncated: true, originalLength, hint }` as trailing text. The MCP `ok()` helper is used for small results.

11. **Version.** Use `0.4.0-fox.1` in `package.json`, `package-lock.json` (root entries) and `src/version.ts`. `server-info` reports it automatically.

12. **GHCR workflow (optional, included).** Add a new `.github/workflows/ghcr.yml` that runs on pushes to `main` and on tags in this repository only (`if: github.repository == 'masonfox/bookorbit-mcp'`), and pushes `ghcr.io/masonfox/bookorbit-mcp` with `GITHUB_TOKEN`. The existing Docker Hub workflow stays untouched.

## Risks / Trade-offs

- **The path token can leak** through proxy, Cloudflare or Claude logs. → Mitigation: the README recommends a 64-hex token, rotating it, keeping it out of screenshots, and still sending the header where a client supports it. `/mcp` accepts both forms.
- **Admin tools give an LLM library-wide write power.** → Mitigation: off by default, every write labelled `WRITE:` with destructive hints, `dryRun` defaulting to true, no `selectAll`, and the server instructions requiring an explicit user request. A scoped API key is the real boundary.
- **`api_write` can reach any key-permitted route.** → Mitigation: catalog-based refusals, refusing `/auth`, and relying on API key permissions. The README tells users to grant only the permissions they need.
- **The catalog drifts when BookOrbit upgrades.** → Mitigation: the catalog is pinned to v3.10.0, unknown routes produce a warning, and the generator is committed so it can be re-run.
- **A missing `library_delete_books` permission breaks `get_missing_resources`.** → Mitigation: the tool description, README and hand-off all say so. The user decides whether to grant it.
- **A 280-second stream can exceed Cloudflare's roughly 100-second proxy read timeout for the MCP request itself**, because the tool call holds the HTTP response open. → Mitigation: the README warns that full-library writes should run with `dryRun` first, or be split; the tool reports cancellation clearly. This needs live confirmation (see the open questions).
- **Edits to upstream files cause merge conflicts.** → Mitigation: edits are limited to marked blocks and optional parameters.

## Migration Plan

1. Deploy: build the image from `masonfox/bookorbit-mcp`, set env vars in Dockge, and point the Cloudflare tunnel at `http://bookorbit-mcp:8000`.
2. Add the connector in Claude with the path-token URL.
3. Rollback: unset `BOOKORBIT_ADMIN_TOOLS` to return to upstream's tool surface, or run upstream's image. No data migration is needed.

## Open Questions

- Does Cloudflare's tunnel or proxy timeout cut a long `write_metadata_to_files` call before 280 seconds? This only changes the README guidance or the default timeout value, not the design.
- The exact count of catalog entries (about 984 expected). The generator output is authoritative; a big difference means the generator needs checking, not a change to the specs.
