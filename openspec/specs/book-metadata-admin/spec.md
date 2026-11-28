# book-metadata-admin Specification

## Purpose

TBD - created by archiving change add-admin-tools-and-inbound-auth. Update Purpose after archive.

## Requirements

### Requirement: Update book metadata

`update_book_metadata(bookId, metadata, syncFileWrite?)` SHALL send `PATCH /books/{bookId}/metadata` with `metadata` as the body, adding `?syncFileWrite=true` only when requested. Common fields are typed explicitly; any other `UpdateBookMetadataDto` field passes through for BookOrbit to validate. The description MUST say locked fields are silently ignored.

#### Scenario: Typed fields sent

- **WHEN** called with `bookId: 7, metadata: { title: "T", authors: ["A"], seriesIndex: "2" }`
- **THEN** one `PATCH /books/7/metadata` is sent with exactly that body and no query

#### Scenario: Passthrough field

- **WHEN** `metadata` includes `hardcoverId: "x"`, which is not typed explicitly
- **THEN** the field is included in the body unchanged

#### Scenario: Empty metadata refused

- **WHEN** `metadata` is `{}`
- **THEN** the tool refuses before sending

#### Scenario: Sync file write

- **WHEN** `syncFileWrite: true`
- **THEN** the request path is `/books/7/metadata?syncFileWrite=true`

### Requirement: Replace metadata locks

`set_metadata_locks(bookId, lockedFields)` SHALL send `PATCH /books/{bookId}/metadata-locks` with `{ lockedFields }`, where each entry is one of BookOrbit v3.10.0's `BOOK_METADATA_LOCK_FIELDS`. The description MUST say the list replaces the whole lock set and an empty list unlocks every field. The tool SHALL be marked destructive.

#### Scenario: Lock set sent

- **WHEN** called with `lockedFields: ["title", "cover"]`
- **THEN** one `PATCH /books/{id}/metadata-locks` is sent with `{ "lockedFields": ["title", "cover"] }`

#### Scenario: Unknown field refused

- **WHEN** `lockedFields` contains `"bogus"`
- **THEN** input validation rejects the call before sending

### Requirement: Preview metadata refresh

`preview_metadata_refresh(bookId)` SHALL send `POST /books/{bookId}/refresh-metadata?preview=true` and return the proposed metadata. It changes nothing, and its description MUST say that a read-only API key still gets 403 because BookOrbit does not mark the route read-safe. It SHALL use read-only and open-world annotations.

#### Scenario: Preview request

- **WHEN** called with `bookId: 7`
- **THEN** one `POST /books/7/refresh-metadata?preview=true` is sent and the result is returned within the output cap

### Requirement: Refresh one book's metadata

`refresh_book_metadata(bookId)` SHALL send `POST /books/{bookId}/refresh-metadata` once, labelled `WRITE:` and marked destructive, since it overwrites unlocked fields from providers.

#### Scenario: Refresh request

- **WHEN** called with `bookId: 7`
- **THEN** exactly one `POST /books/7/refresh-metadata` is sent with no query string

### Requirement: Bulk edit metadata

`bulk_edit_metadata(bookIds, fields)` SHALL accept 1–50 unique positive book IDs and send `POST /books/bulk-edit-metadata` with `{ bookIds, fields }`. Allowed fields: authors, genres, tags and narrators take `{mode: add|remove|replace, values}`; seriesName, publisher, language and editionName take `{value}`; the year fields take an integer or null; seriesMemberships takes a list.

#### Scenario: Valid bulk edit

- **WHEN** called with `bookIds: [1, 2], fields: { genres: { mode: "add", values: ["Sci-Fi"] }, publishedYear: { value: null } }`
- **THEN** one request is sent with that body

#### Scenario: Too many IDs

- **WHEN** 51 book IDs are given
- **THEN** input validation rejects the call

#### Scenario: Add with no values

- **WHEN** `authors: { mode: "add", values: [] }`
- **THEN** the tool refuses before sending

#### Scenario: Unknown field

- **WHEN** `fields` contains `title`
- **THEN** input validation rejects the call

#### Scenario: No fields

- **WHEN** `fields` is `{}`
- **THEN** the tool refuses before sending

### Requirement: Start a bulk metadata refresh

`bulk_refresh_metadata(bookIds, ignoreCache?)` SHALL accept 1–200 unique book IDs and send `POST /books/bulk-refresh-metadata` once. It SHALL read the `X-Bulk-Run-Id` header and the first SSE event, then disconnect, and return the run id and that event. The description MUST say disconnecting does not cancel the run, progress shows on BookOrbit's Jobs page, and only 10 runs may be unfinished.

#### Scenario: Run started

- **WHEN** BookOrbit answers 200 with `X-Bulk-Run-Id: r-1` and an SSE stream whose first event is a progress event
- **THEN** the tool returns `runId: "r-1"` and that event, and the response body is cancelled

#### Scenario: Run limit reached

- **WHEN** BookOrbit answers 429
- **THEN** the tool error says 10 bulk runs are already unfinished, and nothing was started

#### Scenario: No first event in time

- **WHEN** the header arrives but no event comes within the read timeout
- **THEN** the tool still returns the run id and says the run continues on the server

#### Scenario: Stream lost before the header

- **WHEN** the connection fails before a response arrives
- **THEN** the tool reports an unconfirmed outcome and suggests checking the Jobs page before retrying
