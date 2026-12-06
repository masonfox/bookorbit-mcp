# Annotations: highlights and notes

These endpoints read, write and export the configured user's annotations and bookmarks (see [Writes](#writes) and [Export](#export)). All MCP annotation calls remain live and uncached; pages start at 1, page size defaults to 25 with maximum 100.

## Hub list

### `GET /api/v1/annotations`

MCP tool: `list_annotations(page?, pageSize?, …)`. The HTTP endpoint returns `{ items, total, page, pageSize, stats }`; the MCP uses `{ annotations, total, page, pageSize, stats }`. Hub stats include book count, notes count, and origin breakdown.

| Parameter                     | Accepted value                                                     |
| ----------------------------- | ------------------------------------------------------------------ |
| `page`, `pageSize`            | One-based page and bounded size.                                   |
| `bookId`                      | Positive book ID.                                                  |
| `search`, `chapter`           | Text/note search (maximum 200 chars), chapter title (maximum 500). |
| `colors`, `styles`, `origins` | Comma-separated values; origins: web/koreader/kobo/import.         |
| `dateFrom`, `dateTo`          | ISO date/time bounds.                                              |
| `hasNote`, `needsReview`      | Boolean note/review filters.                                       |
| `status`                      | `active` or `trashed`.                                             |
| `sortBy`, `sortDir`           | `createdAt`, `book`, `color`, or `origin`; `asc` or `desc`.        |

MCP `colors`, `styles`, and `origins` inputs are arrays of nonempty strings; the client serializes them as the comma-separated HTTP values listed above. Per-book `colors` uses the same array input convention.

Hub items extend the shared annotation fields with nullable `bookTitle`, `author`, `deletedAt`, and `jumpFileFormat`.

## Annotated book facets

### `GET /api/v1/annotations/books`

MCP tool: `list_annotated_books(q?, limit?, status?, selectedId?)`. Returns a **bounded facet/typeahead array**, not every annotated book. `q` searches title and author (trimmed, maximum 200 characters); `limit` defaults to 20 and has maximum 50. `status` is `active` or `trashed`. `selectedId` ensures the selected book's facet is included if it exists, even outside the search/limit, so the response can include one extra item.

The MCP wraps the HTTP array as `{ bookCount, limit, books }`. `bookCount` is the returned facet count, not an exhaustive total. Each facet is `{ bookId, bookTitle, author, count }`, with nullable title/author and annotation count for that book/status.

## Overview

### `GET /api/v1/annotations/overview`

MCP tool: `get_annotation_overview()`, without filters. Upstream also accepts the hub query DTO; this MCP tool requests the default overview.

The response includes `total`, `books`, `withNotes`, `needsReview`, `trashed`, origin/color breakdowns, the ranked book `shelf`, weekly marking activity, nullable `busiestWeek`, `longestQuietWeeks`, and device summaries. Weekly activity uses UTC Monday dates. `trashed` counts the whole trash independently of the status filter. Device summaries describe annotation sync state; this tool performs no sync mutation. Since v3.6 each device summary also has `deviceModel`, the model a KOReader device reports (null for Kobo).

## One book

### `GET /api/v1/books/{bookId}/annotations`

MCP tool: `get_annotations(bookId, page?, pageSize?, …)`. The MCP **always sends `page`**, default 1, and receives `{ items, total, page, pageSize, stats }`. It returns `{ bookId, annotations, annotationCount, page, pageSize, stats }`, where `annotationCount` is the upstream matching total, not the length of the current page. Page size defaults to 25, maximum 100. Direct HTTP calls without `page` can return an array; the MCP does not use that unbounded mode.

Per-book filters differ from the hub:

| Parameter                | Accepted value                                                     |
| ------------------------ | ------------------------------------------------------------------ |
| `bookFileId`             | Positive file ID.                                                  |
| `sortBy`, `sortDir`      | `position` or `createdAt`; `asc` or `desc`.                        |
| `colors`                 | Comma-separated colors.                                            |
| `search`, `chapter`      | Text/note search (maximum 200 chars), chapter title (maximum 500). |
| `dateFrom`, `dateTo`     | Date/time bounds.                                                  |
| `hasNote`, `needsReview` | Boolean note/review filters.                                       |

`styles`, `origins`, and `status` are hub filters; they are not per-book parameters. `bookFileId` is per-book, not a hub parameter.

Hub and per-book annotation items carry `starredAt` (when the reader starred it, else null) since v3.9; the MCP passes it through. There is no star filter.

Per-book stats retain total/color/origin counts, notes/review counts, chapter titles and breakdowns, and marking activity. Review counts deliberately remove the review filter when computing the review chip's total.

## Annotation locations and timestamps

Shared annotation items preserve IDs, `cfi`, nullable `jumpFileId` and `pageno`, text, color, style, note, chapter title/index, origin, `positionStatus`, `highlightedAt`, `createdAt`, nullable/optional `updatedAt`, and PDF position data where supplied. Position status is `exact`, `repaired`, `failed`, `pending`, or null. `highlightedAt` records the source highlight time, which can differ from local creation time.

BookOrbit annotation chapter indices/CFIs describe its reader model. They are not MCP `list_chapters`/`get_chapter` TOC-section indices. Use locators and titles for context rather than substituting an annotation index as an MCP chapter number. Preserving PDF location metadata does not add PDF text extraction.

Verified against [annotation types](https://raw.githubusercontent.com/bookorbit/bookorbit/v3.10.0/packages/types/src/annotation.ts), [response DTO](https://raw.githubusercontent.com/bookorbit/bookorbit/v3.10.0/server/src/modules/annotation/dto/annotation-response.dto.ts), [hub DTO](https://raw.githubusercontent.com/bookorbit/bookorbit/v3.10.0/server/src/modules/annotation/dto/annotation-hub.dto.ts), [per-book DTO](https://raw.githubusercontent.com/bookorbit/bookorbit/v3.10.0/server/src/modules/annotation/dto/annotation-query.dto.ts), [hub service](https://raw.githubusercontent.com/bookorbit/bookorbit/v3.10.0/server/src/modules/annotation/annotation-hub.service.ts), and [per-book controller](https://raw.githubusercontent.com/bookorbit/bookorbit/v3.10.0/server/src/modules/annotation/annotation.controller.ts).

## Writes

These default-mode personal tools change the configured user's own annotations and bookmarks. Each description starts with `WRITE:`; each write is sent once and never retried. A 5xx, timeout or lost connection is reported as an unconfirmed outcome naming the read tool to check first; a 4xx is reported as BookOrbit's refusal. Input is checked against the v3.10.0 DTOs before sending, and only the fields the caller gives are sent (BookOrbit rejects unknown properties). No special permission is needed beyond access to the book; a read-only API key refuses every write with `API_KEY_READ_ONLY`.

Annotation locations are BookOrbit reader locators. Take `cfi`, `jumpFileId` (sent as `bookFileId`) and `pdf` from `get_annotations`/`list_annotations`, and bookmark CFIs from `get_bookmarks`. MCP `list_chapters` section indices and `get_chapter` offsets are not CFIs.

| MCP tool                  | Route                                            | Body                                                                                                                    |
| ------------------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `create_annotation`       | `POST /api/v1/books/{bookId}/annotations`        | `CreateAnnotationDto { text, cfi? (1-2000) \| pdf?, bookFileId?, color? (≤ 20), style?, note?, chapterTitle? (≤ 500) }` |
| `update_annotation`       | `PATCH /api/v1/books/{bookId}/annotations/{id}`  | `UpdateAnnotationDto { note? (null clears), color?, style?, starred? }`; at least one                                   |
| `delete_annotation`       | `DELETE /api/v1/books/{bookId}/annotations/{id}` | none; 204                                                                                                               |
| `purge_annotation`        | `DELETE /api/v1/annotations/{id}`                | none; 204                                                                                                               |
| `bulk_update_annotations` | `POST /api/v1/annotations/bulk`                  | `AnnotationBulkDto { ids (1-500), action, color?, style? }`                                                             |
| `create_bookmark`         | `POST /api/v1/books/{bookId}/bookmarks`          | `CreateBookmarkDto { cfi (1-2000), title (1-500), bookFileId? }`                                                        |
| `update_bookmark`         | `PATCH /api/v1/books/{bookId}/bookmarks/{id}`    | `UpdateBookmarkDto { title? (trimmed, 1-500), note? (trimmed, ≤ 4000; null or blank clears) }`; at least one            |
| `delete_bookmark`         | `DELETE /api/v1/books/{bookId}/bookmarks/{id}`   | none; 204                                                                                                               |

**Create.** `CreateAnnotationDto` needs exactly one of `cfi` or `pdf`. `pdf` is `{ page (integer ≥ 0), rect, rects (≥ 1) }`, each rectangle `{ x, y, width > 0, height > 0 }`, and needs `bookFileId` of a PDF file. `text` must be non-empty with a `cfi`; a PDF highlight may have empty text. BookOrbit checks that `bookFileId` belongs to the book. `color` defaults to `yellow` and `style` to `highlight`; styles are `ANNOTATION_STYLES`: `highlight`, `underline`, `strikethrough`, `squiggly`, `invert`. The MCP refuses an empty colour. The tool returns `{ httpStatus, bookId, annotation }` with the new annotation and its `id`.

**Update.** Only active annotations of the configured user can be updated; a trashed one is a 404. Toggling `starred` alone does not bump the version synced devices pull. Returns `{ httpStatus, bookId, annotationId, annotation }`.

**Trash, restore, purge.** `delete_annotation` is a soft delete: it sets `deletedAt` and the annotation moves to the trash (`list_annotations` with `status: "trashed"`). Restore uses `bulk_update_annotations` with action `restore` (the single-row `POST /annotations/{id}/restore` route is not exposed). `purge_annotation` is permanent and cannot be undone. It deletes only an annotation that is already in the trash (otherwise 404 "not found in trash"), and BookOrbit refuses with 409 `ANNOTATION_PURGE_PENDING_DEVICE_SYNC` while a synced KOReader/Kobo device has not acknowledged the deletion.

**Bulk.** Actions are `ANNOTATION_BULK_ACTIONS`: `trash`, `restore`, `restyle`, `star`, `unstar`. `restyle` needs `color`, `style` or both; the other actions refuse them before sending. The MCP de-duplicates `annotationIds` before sending. BookOrbit answers `{ affected }` and silently skips rows it does not apply to: other users' annotations, annotations in libraries the user cannot access, and rows in the wrong state (`trash` skips trashed rows, `restore` skips active ones, `restyle` skips trashed ones, `star`/`unstar` skip trashed rows and rows already in that state). The MCP returns `{ httpStatus, action, requested, affected }` with a `note` when `affected` is lower than `requested`.

**Bookmarks.** `create_bookmark` returns an existing live bookmark at the same CFI unchanged rather than adding a second one, and brings a deleted bookmark at that CFI back with the new title. Without `bookFileId`, BookOrbit picks the file it thinks the CFI came from. `delete_bookmark` is a soft delete with no restore route; creating a bookmark at the same CFI restores it. A missing bookmark is a 404 refusal.

## Export

### `GET /api/v1/annotations/export`

MCP tool: `export_annotations(format?, bookId?, search?, chapter?, colors?, styles?, origins?, dateFrom?, dateTo?, hasNote?, needsReview?, status?)`, read-only. `format` is `md` (default), `csv` or `json` (`AnnotationExportQueryDto`). The filters are the hub filters above with `list_annotations`' input shapes; list filters are sent comma-separated and dates filter on the highlight time. `AnnotationExportQueryDto` also accepts `page`, `pageSize`, `sortBy` and `sortDir`, but the export ignores them, so the MCP does not offer them.

BookOrbit exports at most 5000 annotations, book by book and in reading order within each book, and answers with `text/markdown`, `text/csv` or `application/json` (UTF-8) and an attachment filename. The MCP checks that the content type matches the requested format and returns the body text unchanged. The body is read incrementally: once it passes about 60,000 characters the rest of the stream is cancelled rather than downloaded, and the output is cut with a trailing note giving a lower bound on its length (`at least N characters`, N being the characters read before stopping) and the filters to narrow by.

Verified against the v3.10.0 [per-book controller](https://raw.githubusercontent.com/bookorbit/bookorbit/v3.10.0/server/src/modules/annotation/annotation.controller.ts), [hub controller](https://raw.githubusercontent.com/bookorbit/bookorbit/v3.10.0/server/src/modules/annotation/annotation-hub.controller.ts), [create DTO](https://raw.githubusercontent.com/bookorbit/bookorbit/v3.10.0/server/src/modules/annotation/dto/create-annotation.dto.ts), [update DTO](https://raw.githubusercontent.com/bookorbit/bookorbit/v3.10.0/server/src/modules/annotation/dto/update-annotation.dto.ts), [hub DTO](https://raw.githubusercontent.com/bookorbit/bookorbit/v3.10.0/server/src/modules/annotation/dto/annotation-hub.dto.ts), [annotation service](https://raw.githubusercontent.com/bookorbit/bookorbit/v3.10.0/server/src/modules/annotation/annotation.service.ts), [hub service](https://raw.githubusercontent.com/bookorbit/bookorbit/v3.10.0/server/src/modules/annotation/annotation-hub.service.ts), [export service](https://raw.githubusercontent.com/bookorbit/bookorbit/v3.10.0/server/src/modules/annotation/annotation-export.service.ts), [bookmark controller](https://raw.githubusercontent.com/bookorbit/bookorbit/v3.10.0/server/src/modules/bookmark/bookmark.controller.ts) and [bookmark service](https://raw.githubusercontent.com/bookorbit/bookorbit/v3.10.0/server/src/modules/bookmark/bookmark.service.ts).

Annotation position retry, the single-row restore route, sync detail and device sync operations remain outside this MCP's scope.
