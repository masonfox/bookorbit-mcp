# book-dock-admin Specification

## Purpose

TBD - created by archiving change add-admin-tools-and-inbound-auth. Update Purpose after archive.

## Requirements

### Requirement: Book Dock overview

`get_book_dock_summary()` SHALL call `GET /book-dock/summary` and `GET /book-dock/statistics` and return both. It is read-only and needs the `book_dock_access` permission.

#### Scenario: Summary and statistics

- **WHEN** the tool is called
- **THEN** both GETs are sent and their bodies are returned under `summary` and `statistics`

### Requirement: List Book Dock files

`list_book_dock_files` SHALL call `GET /book-dock/files` with the given filters: `status` (pending, ready or error, the only values v3.10.0's list filter accepts), `needsReview`, `readyToFile`, `search` (≤500 characters), `dock` (`unsorted` or a library-dock ID), `hold`, `sort`, `order`, a one-based `page`, and `limit` from 1 to 100 (default 20).

#### Scenario: Filtered list

- **WHEN** called with `status: "ready", page: 2, limit: 50`
- **THEN** the request is `GET /book-dock/files?status=ready&page=2&limit=50`

#### Scenario: Limit too large

- **WHEN** `limit: 101`
- **THEN** input validation rejects the call

#### Scenario: Transient status refused

- **WHEN** `status: "fetching"`
- **THEN** input validation rejects the call, and the error says only pending, ready and error can be filtered

### Requirement: Get one Book Dock file

`get_book_dock_file(fileId)` SHALL call `GET /book-dock/files/{fileId}` and return the file within the output cap. The file's status may be pending, extracting, fetching, ready or error.

#### Scenario: File detail

- **WHEN** called with `fileId: 9`
- **THEN** `GET /book-dock/files/9` is sent

### Requirement: Update a Book Dock file

`update_book_dock_file(fileId, selectedMetadata?, targetLibraryId?, targetFolderId?)` SHALL send `PATCH /book-dock/files/{fileId}` with only the fields provided. A null target clears it. At least one field is required. The tool is labelled `WRITE:` and marked destructive, because it overwrites the selected metadata.

#### Scenario: Set target only

- **WHEN** called with `fileId: 9, targetLibraryId: 2, targetFolderId: 5`
- **THEN** the body is `{ "targetLibraryId": 2, "targetFolderId": 5 }`

#### Scenario: Nothing to change

- **WHEN** only `fileId` is given
- **THEN** the tool refuses before sending

### Requirement: Explicit file selection for bulk actions

Book Dock bulk tools SHALL take a non-empty list of unique positive `fileIds` (at most 100) and MUST NOT send `selectAll`, `excludedIds` or filter-based selection.

#### Scenario: Body excludes selectAll

- **WHEN** `book_dock_apply_fetched` is called with `fileIds: [1, 2]`
- **THEN** the body is exactly `{ "fileIds": [1, 2] }`

#### Scenario: Empty selection refused

- **WHEN** `fileIds` is `[]`
- **THEN** input validation rejects the call

### Requirement: Bulk file actions

These tools SHALL send one `POST` each, labelled `WRITE:`: `book_dock_apply_fetched` to `/book-dock/files/apply-fetched`, `book_dock_retry_fetch` to `/book-dock/files/retry-fetch`, and `book_dock_set_target(fileIds, targetLibraryId, targetFolderId)` to `/book-dock/files/set-target`. Apply-fetched and set-target are destructive.

#### Scenario: Set target body

- **WHEN** `book_dock_set_target` is called with `fileIds: [3], targetLibraryId: 2, targetFolderId: 5`
- **THEN** one `POST /book-dock/files/set-target` is sent with `{ "fileIds": [3], "targetLibraryId": 2, "targetFolderId": 5 }`

### Requirement: Preview and finalize filing

`book_dock_preview_finalize` and `book_dock_finalize` SHALL take `fileIds`, an optional `defaultLibraryId` and `defaultFolderId` (both or neither), and optional per-file `overrides` (`fileId` plus optional `libraryId`, `folderId`, `targetFileName` and `joinBook.bookId`). They post to `/book-dock/finalize/preview` and `/book-dock/finalize`. Both need `library_upload`.

#### Scenario: Preview is read-only in effect

- **WHEN** a client lists tools
- **THEN** `book_dock_preview_finalize` has `readOnlyHint: true` and its description says it files nothing but still needs a write key and `library_upload`

#### Scenario: Half a default destination

- **WHEN** `defaultLibraryId` is given without `defaultFolderId`
- **THEN** the tool refuses before sending

#### Scenario: Finalize is a non-idempotent write

- **WHEN** a client lists tools
- **THEN** `book_dock_finalize` is labelled `WRITE:` with `idempotentHint: false`, and its unconfirmed-outcome note says to check `list_book_dock_files` before retrying

### Requirement: Discard files

`book_dock_discard(fileIds)` SHALL send `POST /book-dock/files/discard` with `{ fileIds }`, labelled `WRITE:` and marked destructive. The description MUST say the files are removed from the dock and cannot be recovered through the MCP.

#### Scenario: Discard returns 204

- **WHEN** BookOrbit answers 204
- **THEN** the tool reports success with the discarded IDs

### Requirement: Dock processing control

`book_dock_control(action)` SHALL map `pause` to `POST /book-dock/pause`, `resume` to `POST /book-dock/resume` and `rescan` to `POST /book-dock/rescan`. It is labelled `WRITE:` and needs `manage_book_dock`.

#### Scenario: Rescan

- **WHEN** called with `action: "rescan"`
- **THEN** one `POST /book-dock/rescan` is sent

### Requirement: Library folder lookup

`get_library(libraryId)` SHALL call `GET /libraries/{libraryId}` and return the library's ID, name and other fields, plus its `folders` (ID and path), so targets can be set without guessing folder IDs. It SHALL be registered only when admin tools are enabled.

#### Scenario: Folders exposed

- **WHEN** BookOrbit returns a library with two folders
- **THEN** the output lists both folders with `folderId` and `path`
