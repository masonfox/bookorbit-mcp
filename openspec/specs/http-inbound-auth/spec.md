# http-inbound-auth Specification

## Purpose

TBD - created by archiving change add-admin-tools-and-inbound-auth. Update Purpose after archive.

## Requirements

### Requirement: Token configuration validation

The HTTP server SHALL read an optional `MCP_AUTH_TOKEN`. A set value MUST be at least 32 characters of `[A-Za-z0-9_-]` only, with surrounding whitespace trimmed. Any other value MUST stop startup with an error that names the variable, states the rule, suggests `openssl rand -hex 32`, and never includes the value.

#### Scenario: Valid token accepted

- **WHEN** `MCP_AUTH_TOKEN` is a 64-character hex string
- **THEN** the server starts with inbound authentication enabled

#### Scenario: Too short

- **WHEN** `MCP_AUTH_TOKEN` is 31 valid characters
- **THEN** startup fails with a message that mentions the 32-character minimum and `openssl rand -hex 32`, and does not echo the value

#### Scenario: Invalid characters

- **WHEN** `MCP_AUTH_TOKEN` contains `/`, `+`, `=` or a space inside the value
- **THEN** startup fails with the same guidance

#### Scenario: Empty means unset

- **WHEN** `MCP_AUTH_TOKEN` is empty or only whitespace
- **THEN** the server treats the token as unset

### Requirement: Bearer authentication on /mcp

When a token is configured, a request to `/mcp` SHALL be served only if its `Authorization` header is `Bearer <token>` with an exact match. The scheme is case-insensitive. Matching MUST run in constant time with respect to the token contents.

#### Scenario: Correct bearer token

- **WHEN** a client sends `POST /mcp` with `Authorization: Bearer <token>` and a valid JSON-RPC body
- **THEN** the request is handled exactly as upstream handles it

#### Scenario: Missing header

- **WHEN** a client sends `POST /mcp` with no `Authorization` header
- **THEN** the server answers 401

#### Scenario: Wrong token

- **WHEN** a client sends `POST /mcp` with a different bearer value, including a prefix or extension of the real token
- **THEN** the server answers 401

### Requirement: Path token for header-less clients

When a token is configured, the server SHALL also accept `POST /mcp/<token>`, where the single path segment after `/mcp/` equals the token, and handle it like an authenticated `POST /mcp`. Other paths under `/mcp/` MUST answer 401, without revealing whether a path exists.

#### Scenario: Correct path token

- **WHEN** a client sends `POST /mcp/<token>` with no `Authorization` header
- **THEN** the request is handled as an authenticated MCP request

#### Scenario: Wrong path token

- **WHEN** a client sends `POST /mcp/<other>`
- **THEN** the server answers 401

#### Scenario: Path token while unset

- **WHEN** no token is configured and a client sends `POST /mcp/anything`
- **THEN** the server answers 404, as upstream does for unknown paths

### Requirement: Unauthorized response shape

An authentication failure SHALL answer HTTP 401 with header `WWW-Authenticate: Bearer`, content type `application/json`, and a JSON-RPC error body (`jsonrpc: "2.0"`, `id: null`, an error code and a message saying authentication is required). The request body MUST NOT be passed to the MCP server.

#### Scenario: 401 body and header

- **WHEN** authentication fails
- **THEN** the response is 401 with `WWW-Authenticate: Bearer` and a JSON-RPC error object

### Requirement: Health stays open

`GET /health` and `HEAD /health` SHALL answer exactly as upstream does, whether or not a token is configured.

#### Scenario: Health without credentials

- **WHEN** a token is configured and a client requests `GET /health` without credentials
- **THEN** the server answers 200 `{ "ok": true }`

### Requirement: Unset token preserves upstream behavior

When no token is configured, the HTTP server SHALL behave exactly as upstream, keeping port 8000, `POST /mcp`, `/health`, the env names and the image name. At startup it MUST print a stderr warning that `/mcp` is unauthenticated and that `MCP_AUTH_TOKEN` should be set before exposing the server.

#### Scenario: No token configured

- **WHEN** `MCP_AUTH_TOKEN` is unset and a client sends `POST /mcp` without credentials
- **THEN** the request is handled, and a warning was printed to stderr at startup

### Requirement: Token never logged

The server MUST NOT write the token to any log, error message or response. The startup line SHALL report only whether inbound auth is enabled and SHALL show the endpoint as `/mcp`, never `/mcp/<token>`.

#### Scenario: Startup log

- **WHEN** the server starts with a token configured
- **THEN** stderr says inbound auth is enabled and contains no part of the token value
