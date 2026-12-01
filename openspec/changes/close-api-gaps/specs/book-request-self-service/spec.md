# Spec Delta

## Purpose

Lets the configured user withdraw, hide, restore, leave and re-target their own book requests, and see whether request sources are configured, without the admin escape hatch.

## ADDED Requirements

### Requirement: Bulk request actions

`manage_book_requests(action, requestIds)` SHALL accept `action` of `cancel`, `dismiss`, `restore` or `leave` and 1-100 request IDs (duplicates dropped), and send one `POST /book-requests/{action}` with `{ ids }`. The result MUST report BookOrbit's per-request outcome (which IDs changed and which failed, with reasons) when it returns one.

#### Scenario: Cancel two requests

- **WHEN** called with `action: "cancel", requestIds: [4, 4, 9]`
- **THEN** one `POST /book-requests/cancel` is sent with `{ ids: [4, 9] }` and the result lists updated and failed IDs

#### Scenario: Partial failure reported

- **WHEN** BookOrbit's answer lists request 9 as failed
- **THEN** the tool result names request 9 as failed and does not claim it changed

### Requirement: Request language

`set_book_request_language(requestId, language)` SHALL send `POST /book-requests/{id}/language` with `{ language }`, where `language` is one of BookOrbit's request language codes or null to clear it.

#### Scenario: Clear language

- **WHEN** called with `requestId: 3, language: null`
- **THEN** one POST is sent with `{ language: null }`

#### Scenario: Unknown code

- **WHEN** called with a code BookOrbit does not list
- **THEN** the call is rejected before sending

### Requirement: Cancel an active download

`cancel_book_request_download(requestId, downloadId)` SHALL send `POST /book-requests/{id}/downloads/{downloadId}/cancel` with no body, keeping BookOrbit's default `deleteFiles: false`. Its description SHALL say what that default does not protect: a direct download's downloaded files are deleted and a locally staged client download's staging is cleared; only an external download client's own files are left, and files already imported into the library are untouched.

#### Scenario: Cancel download

- **WHEN** called with `requestId: 3, downloadId: 7`
- **THEN** one `POST /book-requests/3/downloads/7/cancel` is sent, and it is not resent after an outcome that may have been applied

### Requirement: Request source status

`get_book_request_sources()` SHALL read `GET /book-requests/source-status` and return it, so a caller can tell a queued request with no configured source from one waiting its turn.

#### Scenario: Read status

- **WHEN** called
- **THEN** one GET is sent and its body is returned
