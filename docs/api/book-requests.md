# Beta ebook request flow

Audited against BookOrbit v3.2.0. This is the MCP's explicit write exception; EPUB text and the existing library tools retain their earlier scope.

## Search and select

`search_requestable_books(query, author?, isbn?, providers?, limit?, fresh?, resultsPerProvider?)` returns `{query, mediaKind, preferredFormats, count, fresh, cacheHits, destination, results, warnings, incomplete, limitReached}`. Each choice contains `providerKey`, `providerId`, title/author/edition metadata, `cache` (`{fetchedAt, stale}` or null), and `availability: {ownedBookId, existingRequestId, existingRequestStatus, alreadySubscribed}`. Use the provider identity, not a library book ID, in the second call.

The search performs:

1. `GET /api/v1/book-requests/default-destinations`: verifies request access and reads the ebook destination default.
2. `GET /api/v1/metadata-fetch/stream?title=...&mediaKind=ebook&author=...&isbn=...&providers=...&cache=refresh&resultsPerProvider=...`: consume SSE candidate and `provider-status` events. Search is bounded to 5 results by default, maximum 20, and 2 MiB of streamed data. Early completion cancels the stream; incomplete searches/provider failures are reported.
3. Read-only `POST /api/v1/book-requests/availability` with `{items:[{title,author?,isbn13?,providerKey,providerId,mediaKind:"ebook"}]}`. No request is created by this POST.

## Metadata cache

Verified against the v3.10.0 [metadata search DTO](https://github.com/bookorbit/bookorbit/blob/v3.10.0/server/src/modules/metadata-fetch/dto/metadata-search.dto.ts) and [cache types](https://github.com/bookorbit/bookorbit/blob/v3.10.0/packages/types/src/metadata-cache.ts). Since v3.4 BookOrbit saves provider answers (feature flag `metadata-search-cache`).

- `fresh: true` sends `cache=refresh`: every provider is asked live. A provider that fails may still be answered from the cache. `fresh` omitted or false sends nothing (`default`).
- A candidate the cache answered carries `cache: { fetchedAt, stale }`; `stale: true` means it was past its TTL and served only because the provider failed. The MCP returns it per result (null for live answers) and counts them in `cacheHits`. A malformed marker is ignored rather than dropping the candidate.
- `resultsPerProvider` (1–20; feature flag `metadata-search-results-per-provider`) sets how many candidates each provider returns; BookOrbit's default is 5. The MCP sends it only when given. `limit` still caps the total and stops reading the stream once reached, so this matters mainly with a single provider, where 5 would otherwise cap the results.

`search_author_metadata(q, region?, limit?, providers?, fresh?)` sends the same `cache=refresh` to `GET /api/v1/authors/metadata/search` (its DTO accepts `cache` but not `resultsPerProvider`). Its candidates pass through with their `cache` markers, and the MCP adds `cacheHits`.

## Provider keys

Since BookOrbit v3.6, an admin can register external metadata providers. A provider key is either one of the 12 built-ins (`google`, `goodreads`, `amazon`, `hardcover`, `openLibrary`, `itunes`, `audible`, `audnexus`, `librofm`, `comicvine`, `ranobedb`, `kobo`) or an external key matching `^[a-z][a-z0-9-]{1,31}$` that is not reserved. Reserved keys are the built-ins (compared lowercased, so `openlibrary` is refused) and `googlebooks`, `duckduckgo`, `any`, `all`, `none`, `auto`, `autofill`, `fetched`, `file`, `manual`, `custom`, `unknown`, `builtin` and `external`. LubimyCzytac moved out of the server and can return as an external provider under `lubimyczytac`; Aladin is closed.

The MCP accepts this syntax in `providers`, in candidate and `provider-status` events, and in `request_book`. Whether a key is registered and enabled is the server's decision; unknown keys in `providers` are dropped by BookOrbit, not rejected.

`GET /metadata-fetch/lookup` accepts external provider IDs of up to 512 characters, but `POST /book-requests`, the availability DTO and the `provider_id` column cap them at 255. The MCP keeps 255 for candidates and `request_book`, so a longer ID is skipped as unusable instead of failing the availability check for the whole search.

## Submit the selected record

`request_book(providerKey, providerId, language?, note?, targetLibraryId?, targetFolderId?, targetBookId?)` rehydrates the choice with `GET /api/v1/metadata-fetch/lookup?provider=...&id=...`, checks its provider identity, and submits canonical metadata through `POST /api/v1/book-requests`.

Search metadata for up to 100 provider identities is kept in memory for 15 minutes. Fresh detail values take precedence; selected search values fill omitted fields, such as Open Library work lookups omitting authors and ISBNs. Request/ownership state is never cached. After a server restart or expired/evicted selection, a sparse lookup requires another search before submission to retain those fields.

The submission sends `mediaKind:"ebook"` and `preferredFormats:["epub"]`. The authenticated account is the requester. BookOrbit decides approval, deduplication, subscription and automation. No `userId`, `selfServe`, manual approval, release-grab or other administrative override is exposed.

Optional `language` is the requested language; omitted means unrestricted, matching BookOrbit's request form. Note length is at most 2,000 characters. Destination IDs are positive integers; omitted IDs use the configured destination. The server may require a library when an auto-approved account has no configured default. A configured EPUB preference does not guarantee an available release or a successful import.

### `targetBookId`

Optional positive integer: the library book the arriving EPUB should join, for a format that book does not have yet (the DTO field has existed since v3.9; `/app-info` advertises it as `book-request-pairs`). BookOrbit checks it before writing anything:

| Condition                                                        | Result                                                                                                   |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Missing, not present, or in a library the requester cannot reach | 400 `SUBMIT_TARGET_BOOK_NOT_FOUND` `That book is not in a library you can reach`                         |
| The book already has **any** ebook-kind file                     | 400 `SUBMIT_TARGET_BOOK_HAS_MEDIUM` `That book already has a ebook`, `errorMeta: { mediaKind: "ebook" }` |

The ebook kind is judged by format and covers `epub`, `kepub`, `mobi`, `azw3`, `azw`, `fb2`, `pdf`, `djvu` and the comic formats `cbz`, `cbr`, `cb7`, `cbx`. So `targetBookId` cannot add an EPUB to a book that has only a MOBI, PDF or CBZ; it is useful for **audiobook-only** books. The MCP adds a hint for both codes and, as for every submission, never retries.

When the target's library is `book_per_folder` and, since v3.10, accepts an ebook format (an empty `allowedFormats` accepts everything), the request joins it: the target's library and folder **replace** any `targetLibraryId`/`targetFolderId` sent, and the response carries `targetBookId`. Otherwise BookOrbit silently drops the target, routes the request normally into a new book, and returns `targetBookId: null`. A submission folded into an existing live request attaches the target only if that request has the same destination library and no target yet. At import time (v3.10), if the target library refuses the downloaded file's format, the file goes to the instance default destination for ebooks when that is a different library with a folder that accepts it.

Response: `{requestId,title,authors,mediaKind,status,preferredFormats,subscribed,targetLibraryId,targetLibraryName,targetFolderId,matchedBookId,targetBookId,statusReason,createdAt,updatedAt}`. `subscribed:true` means BookOrbit folded the submission into an existing request. Subscriber identities and download details are omitted.

The beta request DTO stores integer series indices. Fractional metadata labels are omitted from that field rather than silently truncated; title, ISBN and provider identity preserve the selection. Provider record lookup failures prevent creation. A lost/invalid submission response is reported as uncertain and never retried automatically; inspect BookOrbit Requests before retrying.

## Follow up on your requests

Verified against the v3.10.0 [request controller](https://github.com/bookorbit/bookorbit/blob/v3.10.0/server/src/modules/book-request/book-request.controller.ts), [list DTO](https://github.com/bookorbit/bookorbit/blob/v3.10.0/server/src/modules/book-request/dto/list-book-requests.dto.ts) and [request types](https://github.com/bookorbit/bookorbit/blob/v3.10.0/packages/types/src/book-request.ts). All three routes are GETs under the class-level `book_request_access` permission (403 `Missing permission: book_request_access` without it), so API keys may call them.

`list_my_book_requests(view?, q?, status?, mediaKind?, sortBy?, sortDir?, page?, pageSize?)` calls, in parallel:

1. `GET /api/v1/book-requests?page=&limit=&view=&q=&status=&mediaKind=&sortBy=&sortDir=`: the requests the user made **or subscribes to**. Pages are **one-based** upstream too; the MCP's `pageSize` (default 25, maximum 100) is sent as `limit` (upstream default 20). The response is `{ items, total }` with no page echo. `view` maps to statuses: `needs_action` = pending, approved, needs_review, failed; `in_progress` = searching, grabbed, downloading, importing; `finished` = available; `closed` = rejected, cancelled; `hidden` = only the rows the user dismissed. Every other view, and no view, excludes dismissed rows. Default order is `createdAt desc`.
2. `GET /api/v1/book-requests/view-counts?q=&status=&mediaKind=`: `{ active, needs_action, in_progress, finished, closed, hidden, awaitingManualPick }`, grouped-row counts of the user's own requests under the same filters (page, sort and view are ignored). Returned as `viewCounts`.

The MCP whitelists the query parameters it sends. **`requesterUserId` is never sent**: the user route rejects it with 400 and only the admin route accepts it. `includeDismissed`, `selfServe` and `groupPairs` are not exposed. `GET /book-requests/summary` is not used: for non-admins its `pending`, `active` and `allTotal` are always 0, and `mine`/`mineTotal` repeat the view counts.

`get_book_request(requestId)` calls `GET /api/v1/book-requests/{id}`. 404 `Book request not found` (the hint points to `list_my_book_requests`); 403 `You cannot view this book request` unless the user is the requester, a subscriber, a permitted self-fulfiller or a manager.

Each `BookRequestItem` is shaped to: `requestId`, `title`, `subtitle`, `authors`, `seriesName`, `seriesIndex` (a **number** in requests, unlike library series labels), `isbn10`, `isbn13`, `publishedYear`, `language`, `providerKey`, `providerId`, `mediaKind`, `status`, `statusReason`, `failureCode`, `preferredFormats`, `note`, `requesterUsername`, `subscriberCount`, `targetLibraryId`, `targetLibraryName`, `targetFolderId`, `targetBookId`, `matchedBookId`, `decidedAt`, `decisionNote`, `selfServe`, `dismissed`, `companionRequestId`, `download` (`{ downloadId, status, progressPercent, errorMessage }` of the latest grab, or null; `downloadId` is what `cancel_book_request_download` takes), `createdAt` and `updatedAt`. Cover URLs, metadata sources, subscriber identities, decider names, failure metadata and release details are dropped.

`status`, `statusReason`, `failureCode` and `mediaKind` are validated as **open strings**, so values added upstream parse instead of failing the call. v3.10 holds an imported ebook for review as another edition when its embedded ISBN differs and its year is at least 3 years earlier; the reason `edition_mismatch` appears only on the review endpoints (not used here), and the list and detail show the request as `needs_review`. The `status` input filter is the closed v3.10 enum: `pending`, `approved`, `rejected`, `cancelled`, `searching`, `grabbed`, `downloading`, `importing`, `needs_review`, `available`, `failed`.

## Self-service writes (fork)

Fork personal tools, registered in every configuration (`src/personal-request-tools.ts`). Verified against the v3.10.0 [request controller](https://github.com/bookorbit/bookorbit/blob/v3.10.0/server/src/modules/book-request/book-request.controller.ts), [service](https://github.com/bookorbit/bookorbit/blob/v3.10.0/server/src/modules/book-request/book-request.service.ts), the [bulk](https://github.com/bookorbit/bookorbit/blob/v3.10.0/server/src/modules/book-request/dto/bulk-book-requests.dto.ts), [language](https://github.com/bookorbit/bookorbit/blob/v3.10.0/server/src/modules/book-request/dto/update-book-request-language.dto.ts) and [remove-download](https://github.com/bookorbit/bookorbit/blob/v3.10.0/server/src/modules/book-request/dto/remove-download.dto.ts) DTOs, and [language codes](https://github.com/bookorbit/bookorbit/blob/v3.10.0/packages/types/src/language.ts). Every route is under the class-level `book_request_access` permission; none is App-Attest-guarded or interactive-only, so API keys with write access may call them. Each write is labelled `WRITE:`, sent once and never retried: a 5xx, timeout or lost connection is reported as an unconfirmed outcome naming `list_my_book_requests` / `get_book_request`, and a 4xx as BookOrbit's refusal.

### `manage_book_requests(action, requestIds)`

`POST /api/v1/book-requests/{cancel|dismiss|restore|leave}` with `{ ids }`. `ids` is 1–100 positive integers (`BOOK_REQUEST_BULK_LIMIT`); the MCP drops duplicates before sending (BookOrbit does too).

| Action    | Per request                                                                                                                                                                                                                                                                 |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cancel`  | Requester or manager only; status must be `pending`, `approved`, `searching`, `grabbed`, `downloading`, `importing`, `needs_review` or `failed`. The active download is detached; its files are deleted only where the download client always deletes data with a transfer. |
| `dismiss` | Hides a settled request (`rejected`, `cancelled`, `available`, `failed`) from the caller's own list only.                                                                                                                                                                   |
| `restore` | Un-hides a dismissed request for the caller.                                                                                                                                                                                                                                |
| `leave`   | Stops following a request somebody else made. Refused for your own request (cancel or dismiss it) and while you are fulfilling it.                                                                                                                                          |

The action is **not atomic**: BookOrbit applies each ID in turn, rolls nothing back, and answers `BookRequestBulkResult` `{ updated: BookRequestItem[], failed: [{ id, title, reason, errorCode, errorMeta }], removed?: number[] }` (`removed` only for `leave`). The MCP returns `updatedIds`, `removedIds` (when present), `failedIds`, `updated` (`requestId`, `title`, `status`, `dismissed`) and `failed` (`requestId`, `title`, `reason`, `errorCode`). If that would exceed the 60,000-character output cap (100 IDs with long titles), the titles, `requestIds`, `updatedIds` and `failedIds` are dropped, with a note, so every per-ID outcome and reason still fits. An answer without both lists, or with a list member of the wrong shape (a non-object item or failure, a non-numeric removed ID), is passed through with a note. Annotations are destructive (the most cautious preset across the four actions).

### `set_book_request_language(requestId, language)`

`POST /api/v1/book-requests/{id}/language` with `{ language }`: one of the 64 two-letter `REQUEST_LANGUAGE_CODES`, or `null` to accept any language. The MCP rejects other values before sending. BookOrbit refuses with 400 once the request is `available`, and with 403 unless the caller is the requester or a manager. The answer is a `BookRequestItem`, shaped to `requestId`, `title`, `status`, `statusReason`, `language` and `download` (`{ downloadId, status, progressPercent }` or null).

### `cancel_book_request_download(requestId, downloadId)`

`POST /api/v1/book-requests/{id}/downloads/{downloadId}/cancel` with no body. `RemoveDownloadDto.deleteFiles` is optional and defaults to false, and the MCP never sends it. That flag governs only an external download client's own files, which stay. Files are still removed elsewhere (`download-removal.service.ts` `detach`, `direct-download.service.ts` `remove`): a direct download's downloaded files are always deleted, and a client download that BookOrbit stages locally has its staging directory cleared. Files already imported into the library are untouched. Only an active attempt (`queued`, `downloading`) can be cancelled (400 otherwise; 404 when the attempt belongs to another request). One 400 is not a clean refusal: "The download finished before it could be cancelled" (no errorCode) is raised after BookOrbit already detached the attempt and removed its working files, and before the cancellation resets the request to `approved`, while the download monitor and importer may still advance it. The MCP adds a partial-outcome note saying this cancellation did not reset the request and telling the caller, before acting again, to check the request with `get_book_request` and, where applicable, the transfer or its staging. On success, the request goes back to `approved` with its subscribers and approval intact; the answer is shaped like `set_book_request_language`'s.

`downloadId` is the attempt's `id` in BookOrbit's `download` object; `get_book_request` and `list_my_book_requests` show it as `download.downloadId`.

### `get_book_request_sources()`

`GET /api/v1/book-requests/source-status` → `{ configured, enabled }` indexer counts (`BookRequestSourceStatus`), returned as `sources`. Also allowed with `manage_app_settings`. `enabled: 0` means automatic searching cannot find releases, so a queued request with no source would look the same as one waiting its turn; the MCP adds a note in that case. Read-only.

## Permissions and verification

Requests require `book_request_access`; server-side library, approval and request limits remain authoritative. Search and lookup can be checked live. Submission is tested against synthetic API fixtures through the actual MCP transport; live smoke scripts never create requests.

Sources: [request controller](https://github.com/bookorbit/bookorbit/blob/v3.10.0/server/src/modules/book-request/book-request.controller.ts), [create DTO](https://github.com/bookorbit/bookorbit/blob/v3.10.0/server/src/modules/book-request/dto/create-book-request.dto.ts), [metadata controller](https://github.com/bookorbit/bookorbit/blob/v3.10.0/server/src/modules/metadata-fetch/metadata-fetch.controller.ts), [request contracts](https://github.com/bookorbit/bookorbit/blob/v3.10.0/packages/types/src/book-request.ts), and [upstream submission flow](https://github.com/bookorbit/bookorbit/blob/v3.10.0/client/src/features/book-requests/composables/useRequestSubmission.ts).
