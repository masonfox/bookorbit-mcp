# Spec Delta

## MODIFIED Requirements

### Requirement: Bearer authentication on /mcp

When a token is configured, a request to `/mcp` SHALL be served only if its `Authorization` header is `Bearer <value>` and the value either exactly matches the token or, when OAuth is on, is a valid OAuth access token for this resource. The scheme is case-insensitive. Matching against the static token MUST run in constant time with respect to the token contents.

#### Scenario: Correct bearer token

- **WHEN** a client sends `POST /mcp` with `Authorization: Bearer <token>` and a valid JSON-RPC body
- **THEN** the request is handled exactly as upstream handles it

#### Scenario: OAuth access token

- **WHEN** OAuth is on and a client sends `POST /mcp` with `Authorization: Bearer <access token>` issued by `/oauth/token`
- **THEN** the request is handled exactly as upstream handles it

#### Scenario: OAuth access token while OAuth is off

- **WHEN** OAuth is off and a client sends an access token issued while it was on
- **THEN** the server answers 401

#### Scenario: Missing header

- **WHEN** a client sends `POST /mcp` with no `Authorization` header
- **THEN** the server answers 401

#### Scenario: Wrong token

- **WHEN** a client sends `POST /mcp` with a different bearer value, including a prefix or extension of the real token
- **THEN** the server answers 401

### Requirement: Path token for header-less clients

When a token is configured and the path token is enabled, the server SHALL also accept `POST /mcp/<token>`, where the single path segment after `/mcp/` equals the token, and handle it like an authenticated `POST /mcp`. Other paths under `/mcp/` MUST answer 401, without revealing whether a path exists. When the path token is disabled, or no token is configured, every `/mcp/*` path MUST answer 404.

#### Scenario: Correct path token

- **WHEN** a client sends `POST /mcp/<token>` with no `Authorization` header
- **THEN** the request is handled as an authenticated MCP request

#### Scenario: Wrong path token

- **WHEN** a client sends `POST /mcp/<other>`
- **THEN** the server answers 401

#### Scenario: Path token while unset

- **WHEN** no token is configured and a client sends `POST /mcp/anything`
- **THEN** the server answers 404, as upstream does for unknown paths

#### Scenario: Path token disabled

- **WHEN** a token is configured, `MCP_AUTH_PATH_TOKEN=off`, and a client sends `POST /mcp/<token>`
- **THEN** the server answers 404 and the request is not handled

### Requirement: Unauthorized response shape

An authentication failure SHALL answer HTTP 401 with content type `application/json` and a JSON-RPC error body (`jsonrpc: "2.0"`, `id: null`, an error code and a message saying authentication is required). The `WWW-Authenticate` header MUST be `Bearer` when OAuth is off and `Bearer resource_metadata="<public URL>/.well-known/oauth-protected-resource/mcp"` when OAuth is on. The request body MUST NOT be passed to the MCP server.

#### Scenario: 401 body and header

- **WHEN** authentication fails and OAuth is off
- **THEN** the response is 401 with `WWW-Authenticate: Bearer` and a JSON-RPC error object

#### Scenario: 401 points to resource metadata

- **WHEN** authentication fails and OAuth is on with public URL `https://mcp.example.com`
- **THEN** `WWW-Authenticate` is `Bearer resource_metadata="https://mcp.example.com/.well-known/oauth-protected-resource/mcp"`

### Requirement: Token never logged

The server MUST NOT write the token to any log, error message or response. The startup line SHALL report only whether inbound auth is enabled, whether OAuth is on (with the public URL), and whether the path token is enabled. It SHALL show the endpoint as `/mcp`, never `/mcp/<token>`.

#### Scenario: Startup log

- **WHEN** the server starts with a token configured
- **THEN** stderr says inbound auth is enabled and contains no part of the token value

#### Scenario: Startup log with OAuth

- **WHEN** the server starts with a token, `MCP_PUBLIC_URL=https://mcp.example.com` and the path token disabled
- **THEN** stderr says OAuth is on for `https://mcp.example.com` and the path token is off, and contains no part of the token value

## ADDED Requirements

### Requirement: Path token switch configuration

The server SHALL read `MCP_AUTH_PATH_TOKEN`. `true`, `1`, `yes`, `on` (case-insensitive), unset or empty MUST enable the path token. `false`, `0`, `no` and `off` MUST disable it. Any other value MUST stop startup with an error naming the variable.

#### Scenario: Default on

- **WHEN** `MCP_AUTH_TOKEN` is set and `MCP_AUTH_PATH_TOKEN` is unset
- **THEN** `POST /mcp/<token>` is accepted

#### Scenario: Invalid value

- **WHEN** `MCP_AUTH_PATH_TOKEN` is `maybe`
- **THEN** startup fails with an error naming `MCP_AUTH_PATH_TOKEN`
