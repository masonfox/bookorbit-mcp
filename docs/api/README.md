# BookOrbit HTTP API reference

This reference supports **bookorbit-mcp v0.4.0** against **BookOrbit v3.10.0**, re-audited **2026-11-27** from source. The pinned stable commit is `cf04f93832a0a89323da16fd82f32ffbc8f59fde` (`v3.10.0`). The original audit (2026-10-02) pinned v3.2.0 `d1b3fae7f701ba5e0e95192804aeec95ad49353b`; the re-audit diffed every consumed controller, DTO and shared type v3.2.0 → v3.9.0 → v3.10.0 and wrote new pages for the endpoints added since. See the [coverage review](../coverage-review-2026-11.md).

The live `GET /api/docs-json` identified v3.2.0 and **655 paths** during the original audit; the November re-audit made no live calls. It establishes routes and request schemas, but many response schemas are opaque. Pinned upstream controllers, DTOs, services, and shared types establish the selected response contracts documented here. A future live spec may describe a different release; it does not replace this versioned audit.

**Read-only is semantic.** `POST /books/query` reads library data; HTTP authentication POSTs establish/refresh the configured account session. The explicit write exceptions are `request_book` (beta), the reading-state writes, the collection writes and the v3.11 `delete_reading_history_entry`; see [Writes](#writes). The other tools inspect data. The broader reference includes historical HTTP reader/image/download routes that are not MCP tools.

## Base URL, authentication, and paging

Library endpoints use `<BOOKORBIT_URL>/api/v1/...`. Configure the instance base URL, without `/api/v1`; the client strips a trailing slash. Bearer authentication is required unless a page explicitly says otherwise. See [authentication.md](authentication.md) for API keys, native login, rotating refresh tokens, and static-session requirements.

**Retries.** `isRetryableRequest` in `src/bookorbit-client.ts` is an explicit allowlist: `GET` routes outside `/auth/*`, and the read-only query POSTs `/books/query`, `/smart-scopes/{id}/books/query`, `/genres/{id}/books/query`, `/tags/{id}/books/query` (with or without `?libraryId=`), `/libraries/{id}/books/facets` and `/dashboard/widgets/batch`. Those are retried once, after 300 ms, on 502, 503, 504 or a network error; a timeout is retried only for a `GET`. Auth routes, `POST /book-requests/availability`, `POST /book-requests`, `POST /books/bulk-set-status`, `POST /books/bulk-set-rating`, the collection writes and any other write are never retried, so an uncertain write is never repeated. Separately, `authFetch` re-sends any request once after a 401 when password login can re-authenticate; a 401 is a refusal before the route runs, so this re-send is not a retry of an uncertain write, and static tokens and API keys are never re-sent. `rawFetch` uses fetch's default redirect handling for every request, reads and writes alike: a 303 turns the request into a `GET`, and a 307 or 308 re-sends the same method and body to the target. BookOrbit's API routes do not redirect, so configure `BOOKORBIT_URL` as the final origin rather than an address behind a redirecting proxy.

MCP pages are **one-based**. Upstream browse, `/genres`/`/tags` and the `.../books/query` pages are **zero-based**. `/reading-history` uses **offset/limit**. Upstream annotations, book sessions, reading attempts and `/book-requests` are **one-based**. Bookmarks and `/reading-progress` return unpaged arrays; the MCP slices them locally. Pages below describe HTTP conventions and explicitly identify MCP shaping where they differ.

All examples are synthetic placeholders. Nullable fields stay nullable, series indices are string labels, and author representations differ: detail objects provide IDs; search/cards provide display names.

## Audited contracts and additions

| Reference                                                       | Contracts                                                                       |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| [Authentication](authentication.md)                             | API keys, native password login, body refresh, active-session static JWTs       |
| [Global search](search.md)                                      | `/search` groups, matched fields, limits                                        |
| [Structured query](query.md)                                    | Read-only `/books/query`, nested filters, sorting, zero-based wire pagination   |
| [Custom metadata](custom-metadata.md)                           | Active fields for `custom:<id>` rules/sorts                                     |
| [Books](books.md)                                               | Search/detail, per-book annotations/bookmarks/sessions and progress             |
| [EPUB reader](epub.md)                                          | File selection, nullable TOC, structure/files and MCP cache behavior            |
| [Annotations](annotations.md)                                   | Hub filters, bounded book facets, overview, per-book pagination and locators    |
| [Series](series.md)                                             | Browse, string indices, next candidate and exact file format                    |
| [Genres and tags](genres.md)                                    | `/genres` and `/tags` index, detail, similar names, book query POST (v3.9+)     |
| [Library facets](libraries.md#post-apiv1librariesidbooksfacets) | Read-only per-library format counts under a query filter (v3.5+)                |
| [Reading attempts](reading-attempts.md)                         | Server-paginated attempt history and outcomes                                   |
| [Reading history](reading-history.md)                           | Finished reads (offset/limit), summary, per-read marks (v3.6+)                  |
| [Reading activity](reading-activity.md)                         | Unavailable since v3.7 (App Attest); no MCP tool                                |
| [Dashboard](dashboard.md)                                       | Widget batch, App Attest routing, resume IDs, shelf envelope                    |
| [Server info](server-info.md)                                   | `/health`, `/app-info` version and features, `/auth/me` identity                |
| [Collection writes](collections.md#writes)                      | Create, update, delete, add/remove books; ownership and 409/403/404 handling    |
| [Reading-state writes](reading-state-writes.md)                 | `bulk-set-status` and `bulk-set-rating`: selection, side effects, permissions   |
| [Smart scopes](smart-scopes.md) (fork)                          | Scope detail, create/update/delete with the `query_books` rule grammar, reorder |
| [Account reads](account.md) (fork)                              | Notifications, achievements, browse counts, metadata providers, audiobook state |

## Additional reference pages

[Authors](authors.md), [collections](collections.md), [libraries](libraries.md), [metadata facets](metadata.md), [library statistics](statistics.md), [user statistics](user-statistics.md), [reader preferences](reader.md), [comic reader](cbz.md), and [OPDS](opds.md) retain useful endpoint descriptions. Only selected claims were rechecked in this v3.2.0 audit; detailed legacy examples on these pages are illustrative, not a complete verified response schema. Follow their pinned source links where present and verify any new consumed field against the target release before implementing it.

The [project README](../../README.md) lists the **61 MCP tools** (upstream's 60 plus the fork's `delete_reading_history_entry`). HTTP routes documented here do not imply additional MCP functionality. EPUB text, local single-user operation, and library inspection plus beta ebook requests define this release's scope. Conversion, local non-EPUB parsing, new audiobook/PDF/comic content tools, administrative request workflows, podcasts (disabled upstream in v3.2), exports, RAG, administrative writes, and integration mutations are excluded.

## Source discipline

Use the [v3.10.0 source tree](https://github.com/bookorbit/bookorbit/tree/cf04f93832a0a89323da16fd82f32ffbc8f59fde) as the primary contract source. Individual pages link directly to raw shared types and server code at `v3.10.0`. Controller route and DTO validation establish accepted inputs; shared types plus service/DTO response mapping establish payload fields. The original sanitized live audit (v3.2.0) verified deployment/version and representative responses without storing real book content or credentials; the v3.10.0 re-audit is source-only, so run the live checks before relying on a newly consumed field.

## Writes

**Fork audit note, BookOrbit v3.13.0 (2026-12-18):** [library statistics](statistics.md) and [user statistics](user-statistics.md) were rewritten from the v3.13.0 source (`c79c0a58346e229905ce894886e9cfe1333302fc`), and the [query](query.md#cawpile-fields-v3130) CAWPILE fields and the [series](series.md) `publishedDate` sort were checked against it. Other pages keep their earlier audit. See the [v3.13 coverage review](../coverage-review-2026-12-v3.13.md).

**Fork (`masonfox/bookorbit-mcp`):** the default-mode personal tools add self-service book-request writes ([book requests](book-requests.md#self-service-writes-fork)), annotation and bookmark writes plus export ([annotations](annotations.md#writes)), reading-attempt, per-read rating and personal-note writes ([reading attempts](reading-attempts.md), [reading history](reading-history.md), [books](books.md)), and smart-scope and collection ordering/membership ([smart scopes](smart-scopes.md), [collections](collections.md)). Each is sent once and never retried. [../api-gap-resolution.md](../api-gap-resolution.md) maps them to the API gap audit.

MCP v0.3.0 added [book requests](book-requests.md): a bounded metadata search and `POST /book-requests` for the selected record. The search and availability pass are read-only. v0.4.0 adds [reading-state writes](reading-state-writes.md) (`set_read_status` and `set_rating`, `POST /books/bulk-set-status` and `/books/bulk-set-rating`) and [collection writes](collections.md#writes) for collections the user owns. The fork adds [`delete_reading_history_entry`](reading-history.md#delete-apiv1reading-historyattemptid) (`DELETE /reading-history/{attemptId}`, BookOrbit v3.11+). Every write needs an authenticated session (password login or static session token) or a write-access API key (read keys cannot write), sends explicit IDs only (never a `query` selection), and is never retried. The historical read-only API audit still describes the other tools.
