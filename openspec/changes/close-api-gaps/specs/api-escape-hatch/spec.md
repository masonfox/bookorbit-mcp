# Spec Delta

## MODIFIED Requirements

### Requirement: Committed route catalog

The repository SHALL include a route catalog generated from BookOrbit v3.10.0's controllers, and the script that generates it. Each entry has the method, the path without `/api/v1` using `:param` segments, the handler name, the required permissions, `readKeySafe` (`@KeyReadSafe`), and `apiKeyForbidden`. `@Sse` handlers SHALL be catalogued as `GET` routes.

#### Scenario: Catalog size and shape

- **WHEN** the committed catalog is loaded
- **THEN** it holds 987 entries, each with all six fields

#### Scenario: Interactive-only controller

- **WHEN** the catalog lists `GET /jobs`
- **THEN** that entry has `apiKeyForbidden: true`

#### Scenario: AllowApiKey exception

- **WHEN** a handler on an `@InteractiveOnly` controller carries `@AllowApiKey`
- **THEN** its entry has `apiKeyForbidden: false`

#### Scenario: Read-safe POST

- **WHEN** the catalog lists `POST /books/query`
- **THEN** that entry has `readKeySafe: true`

#### Scenario: SSE routes included

- **WHEN** the catalog is searched for `/metadata-fetch/stream`
- **THEN** a `GET` entry for `MetadataFetchController.stream` is returned, as are the three other v3.10.0 `@Sse` routes

#### Scenario: Reproducible

- **WHEN** the generator runs against a v3.10.0 checkout
- **THEN** its output matches the committed catalog byte for byte

### Requirement: Generic read request

`api_get(path, query?, body?)` SHALL send a `GET`, or a `POST` only when the catalog marks that route `readKeySafe`; for such a POST it sends `body` as JSON when given, and no body otherwise. It uses read-only annotations and returns the status and body within the output cap. A `POST` to a route that is not read-safe MUST be refused and pointed at `api_write`. A `body` with `GET` MUST be refused before sending.

#### Scenario: GET passthrough

- **WHEN** called with `path: "/libraries/2", query: { a: "1" }`
- **THEN** one `GET /libraries/2?a=1` is sent

#### Scenario: Unsafe POST refused

- **WHEN** called with method POST for `/books/bulk-edit-metadata`
- **THEN** the tool refuses and names `api_write`

#### Scenario: Read-safe POST with body

- **WHEN** called with `method: "POST", path: "/collections/3/books/query", body: { page: 0, size: 10 }`
- **THEN** one POST is sent with that JSON body

#### Scenario: Body on GET refused

- **WHEN** called with `method: "GET"` and a body
- **THEN** the tool refuses without sending

### Requirement: Refused routes

Both request tools MUST refuse, before sending, any path that matches a catalog entry with `apiKeyForbidden`, including App Attest routes; any `/auth` path except `GET /auth/me`; and any path containing `..`, a lone `.` segment, a URL scheme, `//`, a backslash, a fragment or an embedded query. Each refusal gives a hint.

#### Scenario: Jobs refused

- **WHEN** `api_get` is called for `/jobs`
- **THEN** the tool refuses and says the route refuses API keys and progress is visible in BookOrbit's Jobs page

#### Scenario: Auth refused

- **WHEN** `api_write` is called for `POST /auth/logout`
- **THEN** the tool refuses

#### Scenario: auth/me allowed

- **WHEN** `api_get` is called for `/auth/me`
- **THEN** the request is sent

#### Scenario: Traversal refused

- **WHEN** the path is `/books/../api-keys` or `https://evil.example/x`
- **THEN** the tool refuses without sending

#### Scenario: Dot segment refused

- **WHEN** the path is `/./auth/sessions`, `/books/./42` or `/books/.`, which the URL parser would send without the `.` segment
- **THEN** the tool refuses without sending

### Requirement: Uncatalogued paths

A path that matches no catalog entry (concrete segments matched against `:param` segments, and a trailing `*` segment matched against one or more remaining segments) SHALL still be sent, if no refusal applies. The result MUST include a warning that the route was not found in the v3.10.0 catalog.

#### Scenario: Unknown route

- **WHEN** `api_get` is called for `/does-not-exist`
- **THEN** the request is sent, and the result carries the not-in-catalog warning

#### Scenario: Param match

- **WHEN** `api_get` is called for `/books/42`
- **THEN** it matches the `GET /books/:id` entry and carries no warning

#### Scenario: Wildcard match

- **WHEN** `api_get` is called for `/epub/42/file/OEBPS/ch1.xhtml`
- **THEN** it matches the `GET /epub/:bookId/file/*` entry and carries no warning

#### Scenario: Wildcard needs a segment

- **WHEN** the path is `/epub/42/file`
- **THEN** it does not match `GET /epub/:bookId/file/*`

## ADDED Requirements

### Requirement: Event streams not read

`api_get` SHALL NOT wait on a server-sent event stream. When the response's content type is `text/event-stream`, it MUST cancel the body and return an error that says the route streams events and is not readable through `api_get`, without waiting for the request timeout.

#### Scenario: SSE route

- **WHEN** `api_get` is called for `/authors/metadata/stream` and BookOrbit answers with `text/event-stream`
- **THEN** the tool returns an error promptly and the response body is cancelled
