# api-escape-hatch Specification

## Purpose

TBD - created by archiving change add-admin-tools-and-inbound-auth. Update Purpose after archive.

## Requirements

### Requirement: Committed route catalog

The repository SHALL include a route catalog generated from BookOrbit v3.10.0's controllers, and the script that generates it. Each entry has the method, the path without `/api/v1` using `:param` segments, the handler name, the required permissions, `readKeySafe` (`@KeyReadSafe`), and `apiKeyForbidden`.

#### Scenario: Catalog size and shape

- **WHEN** the committed catalog is loaded
- **THEN** it holds about 984 entries, each with all six fields

#### Scenario: Interactive-only controller

- **WHEN** the catalog lists `GET /jobs`
- **THEN** that entry has `apiKeyForbidden: true`

#### Scenario: AllowApiKey exception

- **WHEN** a handler on an `@InteractiveOnly` controller carries `@AllowApiKey`
- **THEN** its entry has `apiKeyForbidden: false`

#### Scenario: Read-safe POST

- **WHEN** the catalog lists `POST /books/query`
- **THEN** that entry has `readKeySafe: true`

#### Scenario: Reproducible

- **WHEN** the generator runs against a v3.10.0 checkout
- **THEN** its output matches the committed catalog byte for byte

### Requirement: Catalog search

`list_api_routes(search?, method?, prefix?, limit?)` SHALL filter the catalog by case-insensitive substring (on path or handler), by method, and by path prefix, and return at most `limit` entries (1 to 200, default 50), plus the total match count. It is read-only and makes no network calls.

#### Scenario: Prefix filter

- **WHEN** called with `prefix: "/book-dock", method: "POST"`
- **THEN** only POST routes under `/book-dock` are returned, with `total` set

### Requirement: Generic read request

`api_get(path, query?)` SHALL send a `GET`, or a `POST` with no body only when the catalog marks that route `readKeySafe`. It uses read-only annotations and returns the status and body within the output cap. A `POST` to a route that is not read-safe MUST be refused and pointed at `api_write`.

#### Scenario: GET passthrough

- **WHEN** called with `path: "/libraries/2", query: { a: "1" }`
- **THEN** one `GET /libraries/2?a=1` is sent

#### Scenario: Unsafe POST refused

- **WHEN** called with method POST for `/books/bulk-edit-metadata`
- **THEN** the tool refuses and names `api_write`

### Requirement: Generic write request

`api_write(method, path, query?, body?)` SHALL accept POST, PUT, PATCH or DELETE, send the request once with a JSON body when one is given, and report unconfirmed outcomes like other admin writes. It is labelled `WRITE:` and marked destructive and not idempotent.

#### Scenario: PUT sent once

- **WHEN** called with `method: "PUT", path: "/book-dock/settings", body: {...}` and BookOrbit answers 504
- **THEN** exactly one PUT was sent, and the error says the outcome is unconfirmed

### Requirement: Refused routes

Both request tools MUST refuse, before sending, any path that matches a catalog entry with `apiKeyForbidden`, including App Attest routes; any `/auth` path except `GET /auth/me`; and any path containing `..`, a URL scheme, `//`, a backslash, a fragment or an embedded query. Each refusal gives a hint.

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

### Requirement: Uncatalogued paths

A path that matches no catalog entry (concrete segments matched against `:param` segments) SHALL still be sent, if no refusal applies. The result MUST include a warning that the route was not found in the v3.10.0 catalog.

#### Scenario: Unknown route

- **WHEN** `api_get` is called for `/does-not-exist`
- **THEN** the request is sent, and the result carries the not-in-catalog warning

#### Scenario: Param match

- **WHEN** `api_get` is called for `/books/42`
- **THEN** it matches the `GET /books/:id` entry and carries no warning
