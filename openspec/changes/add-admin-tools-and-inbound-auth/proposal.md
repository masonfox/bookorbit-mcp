# Proposal

## Why

Upstream `bookorbit-mcp` (joshstrange, v0.4.0) is a single-user, mostly read-only MCP server: it deliberately leaves administrative writes and library metadata edits out of scope, and its HTTP mode has no inbound authentication. This fork will run in Docker next to a self-hosted BookOrbit v3.10.0 and be published through a Cloudflare tunnel as a Claude custom connector. Exposing it publicly needs a shared-secret gate, and managing the library from Claude needs metadata editing, Book Dock (import queue), scan/maintenance tools and a guarded escape hatch to the rest of the API.

## What Changes

- Maintain this as a standalone repo, `masonfox/bookorbit-mcp` (a plain repository, not a GitHub fork; `origin` = that repo, `upstream` = joshstrange). Work lands on branch `admin-tools` and goes to a PR against that repo's `main`, never upstream.
- **Inbound auth for HTTP mode**: optional `MCP_AUTH_TOKEN` (≥32 chars of `[A-Za-z0-9_-]`). When set, `POST /mcp` requires `Authorization: Bearer <token>`, and `POST /mcp/<token>` is also accepted because Claude custom connectors cannot send custom headers. Comparison is constant-time. Failures get a 401 JSON-RPC error with `WWW-Authenticate: Bearer`. `/health` stays open. When the token is unset, behavior is unchanged apart from a stderr warning. Port, `/mcp`, `/health`, existing env names and the image name do not change.
- **Admin tool gating**: `BOOKORBIT_ADMIN_TOOLS=true|1|yes|on` (default off) registers the admin tool set and appends short admin instructions in both stdio and HTTP modes. With it off, the tool surface is identical to upstream's.
- **Metadata editing tools**: `update_book_metadata`, `set_metadata_locks`, `preview_metadata_refresh`, `refresh_book_metadata`, `bulk_edit_metadata` (≤50 books) and `bulk_refresh_metadata` (≤200 books, an SSE bulk run; the tool returns the run id).
- **Book Dock tools**: summary/statistics, list/get files, update a file, apply fetched metadata, retry fetch, set target, preview finalize, finalize, discard, and pause/resume/rescan. Selection uses explicit `fileIds` only. A new `get_library` read exposes library folder IDs for targets.
- **Library maintenance tools**: scan library, scan history, refresh covers, metadata-fetch status/failures/control, missing-resources report (read only), and `write_metadata_to_files` (an SSE stream read to completion, `dryRun` by default).
- **Generic API escape hatch**: a committed route catalog (`src/admin-routes.json`, about 984 routes, generated from BookOrbit v3.10.0 controllers by a committed script), plus `list_api_routes`, `api_get` and `api_write`. These refuse key-forbidden, App Attest and `/auth/*` routes (except `/auth/me`) and unsafe paths.
- Client additions in one marked section of `bookorbit-client.ts`: a generic authenticated read, a generic non-retried write (`sendWrite` widened to `PUT`), an SSE stream reader, and `rawFetch` accepting a caller `signal`.
- Docs: a README section ("Fork additions: admin tools and inbound auth") covering env vars, key permissions, a Dockge `compose.yaml`, Cloudflare tunnel notes and the connector URL. Also `CLAUDE.md` scope notes, version `0.4.0-fox.1`, and an optional GHCR publish workflow. Upstream's Docker Hub workflow stays untouched.

No breaking changes: every addition is opt-in through env vars.

## Capabilities

### New Capabilities

- `http-inbound-auth`: shared-secret bearer/path-token authentication for the Streamable HTTP endpoint, with its configuration validation and logging rules.
- `admin-tool-gating`: the opt-in switch for the admin tool surface and the conventions every admin tool follows (WRITE labelling, annotations, no retries, unconfirmed-outcome notes, bounded output).
- `book-metadata-admin`: editing, locking, previewing and refreshing book metadata, single and bulk.
- `book-dock-admin`: inspecting and acting on Book Dock import files, plus the library folder lookup that targets need.
- `library-maintenance`: library scans, cover refresh, the metadata-fetch queue, the missing-resources report, and writing metadata to files.
- `api-escape-hatch`: the generated route catalog and the guarded generic request tools.

### Modified Capabilities

<!-- None: the project has no existing specs. Upstream behavior is preserved when the new env vars are unset. -->

## Impact

- **New files**: `src/admin-tools.ts`, `src/admin-schema.ts`, `src/admin-routes.ts`, `src/admin-routes.json`, `scripts/generate-route-catalog.*`, new test files, an optional `.github/workflows/ghcr.yml`.
- **Minimal edits**: `src/build-server.ts` (options and instructions), `src/http.ts`, `src/server.ts`, `src/config.ts` (two env loaders), `src/http-server.ts` (auth check and path token), `src/bookorbit-client.ts` (one marked section plus a `signal` passthrough and a `PUT` widening), `test/http-server.test.ts`, `README.md`, `CLAUDE.md`, `package.json`/`package-lock.json` and `src/version.ts` (version).
- **APIs**: no change to existing MCP tools or HTTP routes. New tools appear only when admin gating is on.
- **Dependencies**: none new at runtime. The catalog generator may use the TypeScript compiler API already in devDependencies.
- **Operations**: the BookOrbit API key needs read-and-write access and the permissions listed in the README. Merging from upstream stays straightforward because most of the code is in new files.
