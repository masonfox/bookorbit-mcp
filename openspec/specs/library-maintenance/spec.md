# library-maintenance Specification

## Purpose

TBD - created by archiving change add-admin-tools-and-inbound-auth. Update Purpose after archive.

## Requirements

### Requirement: Library scan

`scan_library(libraryId)` SHALL send `POST /scanner/libraries/{libraryId}/scan` once. It is labelled `WRITE:` and needs `manage_libraries`. A 202 response MUST be reported as "scan started", with a pointer to `get_scan_history` for checking progress.

#### Scenario: Scan accepted

- **WHEN** BookOrbit answers 202
- **THEN** the tool reports `httpStatus: 202` and that the scan has started

### Requirement: Scan history

`get_scan_history(libraryId, limit?)` SHALL call `GET /scanner/libraries/{libraryId}/scan-history?limit=N`, with `limit` from 1 to 50 (default 5). It is read-only.

#### Scenario: Default limit

- **WHEN** called without `limit`
- **THEN** the request uses `limit=5`

### Requirement: Refresh library covers

`refresh_library_covers(libraryId)` SHALL send `POST /scanner/libraries/{libraryId}/refresh-covers` once, labelled `WRITE:`.

#### Scenario: Cover refresh

- **WHEN** called with `libraryId: 2`
- **THEN** one `POST /scanner/libraries/2/refresh-covers` is sent

### Requirement: Metadata fetch status and failures

`get_metadata_fetch_status()` SHALL call `GET /book-metadata-fetch/status`. `get_metadata_fetch_failures(page?, limit?)` SHALL call `GET /book-metadata-fetch/failed` with a one-based `page` and `limit` from 1 to 100 (default 50). Both are read-only and need `manage_metadata_config`.

#### Scenario: Failures page

- **WHEN** called with `page: 2, limit: 25`
- **THEN** the request is `GET /book-metadata-fetch/failed?page=2&limit=25`

### Requirement: Metadata fetch control

`metadata_fetch_control(action, libraryId?, ignoreCache?)` SHALL map `run` to `POST /book-metadata-fetch/run`, or to `/run/{libraryId}` when a library is given. It maps `pause`, `resume`, `cancel` and `retry_failed` to `/pause`, `/resume`, `/cancel` and `/retry-failed`. It is labelled `WRITE:` and open-world. `libraryId` and `ignoreCache` are refused for actions that do not use them.

#### Scenario: Run one library

- **WHEN** called with `action: "run", libraryId: 3`
- **THEN** one `POST /book-metadata-fetch/run/3` is sent

#### Scenario: Misplaced libraryId

- **WHEN** called with `action: "pause", libraryId: 3`
- **THEN** the tool refuses before sending

### Requirement: Missing resources report

`get_missing_resources()` SHALL call `GET /maintenance/missing-resources` and return the report. It is read-only. The description MUST say BookOrbit requires the `library_delete_books` permission for this route. The MCP SHALL NOT offer any of the clean or sweep endpoints as dedicated tools.

#### Scenario: Missing permission hint

- **WHEN** BookOrbit answers 403
- **THEN** the error says the key needs `library_delete_books`

### Requirement: Write metadata to files

`write_metadata_to_files(libraryId, dryRun = true)` SHALL send `POST /libraries/{libraryId}/write-metadata-to-files?dryRun=<bool>` and read the SSE stream until an event with `done: true` arrives or about 280 seconds pass. On `done` it returns processed, succeeded, failed and skipped, plus a bounded sample of progress events. The tool is labelled `WRITE:` and marked destructive, because `dryRun: false` rewrites book files.

#### Scenario: Dry run completes

- **WHEN** the stream sends progress events and then `{"done": true, "processed": 3, "succeeded": 3, "failed": 0, "skipped": 0}`
- **THEN** the tool returns that summary with `dryRun: true`

#### Scenario: Default is dry run

- **WHEN** called with only `libraryId`
- **THEN** the request query is `dryRun=true`

#### Scenario: Timeout cancels the run

- **WHEN** no `done` event arrives before the deadline
- **THEN** the tool disconnects and returns an error saying the disconnect cancelled the run on the server, so some files may have been written already, and that it can be re-run

#### Scenario: Stream ends without done

- **WHEN** the stream closes before any `done` event
- **THEN** the tool reports an unconfirmed, incomplete outcome
