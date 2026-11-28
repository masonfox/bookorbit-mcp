# http-oauth Specification

## Purpose

Lets header-less MCP clients such as Claude custom connectors authenticate to the HTTP endpoint through a standard OAuth 2.1 flow, without putting the shared secret in the connector URL.

## Requirements

### Requirement: OAuth configuration

The HTTP server SHALL turn on OAuth only when `MCP_PUBLIC_URL` is set (surrounding whitespace trimmed, empty means unset). The value MUST be an absolute `https` origin, or `http` for `localhost`/`127.0.0.1`/`[::1]`, with no path other than `/`, no query and no fragment; one trailing slash is removed. When it is set but invalid, or set while `MCP_AUTH_TOKEN` is unset, startup MUST fail with an error naming the variable.

#### Scenario: Valid public URL

- **WHEN** `MCP_AUTH_TOKEN` is valid and `MCP_PUBLIC_URL` is `https://mcp.example.com/`
- **THEN** the server starts with OAuth on, using the issuer `https://mcp.example.com` and the resource `https://mcp.example.com/mcp`

#### Scenario: Public URL without a token

- **WHEN** `MCP_PUBLIC_URL` is set and `MCP_AUTH_TOKEN` is unset
- **THEN** startup fails with an error that says OAuth requires `MCP_AUTH_TOKEN`

#### Scenario: Invalid public URL

- **WHEN** `MCP_PUBLIC_URL` is `http://mcp.example.com`, `https://mcp.example.com/base`, or not a URL
- **THEN** startup fails with an error naming `MCP_PUBLIC_URL`

#### Scenario: OAuth off

- **WHEN** `MCP_PUBLIC_URL` is unset
- **THEN** every `/.well-known/*` and `/oauth/*` path answers 404 and `/mcp` behaves as before this change

### Requirement: Redirect URI allowlist configuration

The server SHALL read `MCP_OAUTH_REDIRECT_URIS` as a comma-separated list of absolute redirect URIs (each `https`, or `http` on a loopback host, with no fragment). When unset or empty it MUST default to `https://claude.ai/api/mcp/auth_callback` and `https://claude.com/api/mcp/auth_callback`. An invalid entry MUST stop startup with an error naming the variable.

#### Scenario: Default allowlist

- **WHEN** OAuth is on and `MCP_OAUTH_REDIRECT_URIS` is unset
- **THEN** only the two Claude callback URLs can be registered

#### Scenario: Custom allowlist

- **WHEN** `MCP_OAUTH_REDIRECT_URIS` is `https://claude.ai/api/mcp/auth_callback,http://localhost:6274/oauth/callback`
- **THEN** both URIs can be registered and the Claude.com callback cannot

#### Scenario: Invalid entry

- **WHEN** `MCP_OAUTH_REDIRECT_URIS` contains `ftp://example.com/cb`
- **THEN** startup fails with an error naming `MCP_OAUTH_REDIRECT_URIS`

### Requirement: Protected resource metadata

When OAuth is on, `GET /.well-known/oauth-protected-resource` and `GET /.well-known/oauth-protected-resource/mcp` SHALL answer 200 JSON (RFC 9728) with `resource` set to `<public URL>/mcp`, `authorization_servers` set to `[<public URL>]`, and `bearer_methods_supported` set to `["header"]`, without authentication.

#### Scenario: Fetch resource metadata

- **WHEN** a client requests `GET /.well-known/oauth-protected-resource/mcp` without credentials
- **THEN** the response is 200 JSON naming the resource and the authorization server

### Requirement: Authorization server metadata

When OAuth is on, `GET /.well-known/oauth-authorization-server` SHALL answer 200 JSON (RFC 8414) with `issuer`, `authorization_endpoint` (`/oauth/authorize`), `token_endpoint` (`/oauth/token`) and `registration_endpoint` (`/oauth/register`), all under the public URL. It MUST also list `response_types_supported: ["code"]`, the `authorization_code` and `refresh_token` grants, `code_challenge_methods_supported: ["S256"]` and `token_endpoint_auth_methods_supported: ["none"]`.

#### Scenario: Fetch server metadata

- **WHEN** a client requests `GET /.well-known/oauth-authorization-server`
- **THEN** the response is 200 JSON whose endpoints all start with the configured public URL and which advertises only `S256`

### Requirement: Dynamic client registration

`POST /oauth/register` SHALL accept an RFC 7591 JSON request, without authentication. If every `redirect_uris` entry is on the allowlist, it MUST answer 201 with a `client_id`, the registered `redirect_uris`, `token_endpoint_auth_method: "none"`, and the supported grant and response types. Otherwise it MUST answer 400 with `invalid_redirect_uri` or `invalid_client_metadata`. Bodies over 64 KiB MUST be refused.

#### Scenario: Register Claude

- **WHEN** a client registers with `redirect_uris: ["https://claude.ai/api/mcp/auth_callback"]`
- **THEN** the response is 201 with a `client_id` and `token_endpoint_auth_method: "none"`

#### Scenario: Unlisted redirect URI

- **WHEN** a client registers with `redirect_uris: ["https://attacker.example/cb"]`
- **THEN** the response is 400 `invalid_redirect_uri` and no client ID is issued

#### Scenario: Confidential client requested

- **WHEN** a client asks for `token_endpoint_auth_method: "client_secret_post"`
- **THEN** the registration succeeds as a public client with `token_endpoint_auth_method: "none"` and no client secret

#### Scenario: Registration survives restart

- **WHEN** a client registers, the server restarts with the same `MCP_AUTH_TOKEN`, and the client then calls `/oauth/authorize`
- **THEN** the client ID is still accepted

### Requirement: Authorization request validation

`GET /oauth/authorize` SHALL require `response_type=code`, a known `client_id`, a `redirect_uri` that exactly matches one registered for that client, a `code_challenge` with `code_challenge_method=S256`, and, if `resource` is present, a value equal to `<public URL>/mcp`. An unknown client or a mismatched redirect URI MUST get a 400 error page with no redirect. Any other invalid parameter MUST redirect to the registered URI with an OAuth `error` and the original `state`.

#### Scenario: Mismatched redirect URI

- **WHEN** the `redirect_uri` is not registered for the `client_id`
- **THEN** the server answers a 400 HTML error page and does not redirect

#### Scenario: Missing PKCE

- **WHEN** the request has no `code_challenge`, or uses `code_challenge_method=plain`
- **THEN** the server redirects to the registered URI with `error=invalid_request` and the original `state`

#### Scenario: Wrong resource

- **WHEN** `resource` is `https://other.example/mcp`
- **THEN** the server redirects with `error=invalid_target`

### Requirement: Owner consent

For a valid authorization request, the server SHALL answer an HTML consent page that names the client and posts the request to `/oauth/authorize` together with a secret field. The approval MUST succeed only when that field equals `MCP_AUTH_TOKEN` (compared in constant time). The page MUST be served with `Cache-Control: no-store`, a restrictive `Content-Security-Policy`, and framing denied. The secret MUST NOT be accepted from the query string.

#### Scenario: Correct secret

- **WHEN** the owner submits the consent form with the correct token
- **THEN** the server answers 302 to the registered redirect URI with a `code` and the original `state`

#### Scenario: Wrong secret

- **WHEN** the owner submits the form with a wrong token
- **THEN** the server answers 401 with the consent page and an error message, and issues no code

#### Scenario: Owner denies

- **WHEN** the owner presses Deny
- **THEN** the server redirects with `error=access_denied` and the original `state`

#### Scenario: Secret in the query string

- **WHEN** a request carries the token as a query parameter of `/oauth/authorize`
- **THEN** the server ignores it and issues no code

### Requirement: Consent attempt limiting

The server SHALL count failed consent submissions per process. After 5 failures within 15 minutes it MUST answer 429 to further consent submissions until the window expires, even when the secret is correct.

#### Scenario: Lockout

- **WHEN** 5 wrong secrets are submitted within 15 minutes and a sixth submission follows
- **THEN** the sixth answers 429 and issues no code, even if its secret is correct

### Requirement: Authorization code exchange

`POST /oauth/token` with `grant_type=authorization_code` SHALL require a form-encoded `code`, `client_id`, `redirect_uri` and `code_verifier`. It MUST issue tokens only when the code is valid, unexpired (at most 2 minutes old), not used before, and bound to the same client and redirect URI, and when `BASE64URL(SHA256(code_verifier))` equals the code challenge. Failures MUST answer 400 `invalid_grant` or `invalid_request`.

#### Scenario: Successful exchange

- **WHEN** a client exchanges a fresh code with the matching verifier
- **THEN** the response is 200 JSON with `access_token`, `token_type: "Bearer"`, `expires_in`, and `refresh_token`, sent with `Cache-Control: no-store`

#### Scenario: Wrong verifier

- **WHEN** the `code_verifier` does not match the challenge
- **THEN** the response is 400 `invalid_grant`

#### Scenario: Code reuse

- **WHEN** a code that has already been exchanged is presented again
- **THEN** the response is 400 `invalid_grant`

#### Scenario: Expired code

- **WHEN** a code is presented more than 2 minutes after it was issued
- **THEN** the response is 400 `invalid_grant`

### Requirement: Refresh token grant

`POST /oauth/token` with `grant_type=refresh_token` SHALL accept an unexpired refresh token (at most 30 days old) issued to the same `client_id`. It MUST return a new access token and a new refresh token. Invalid, expired or mismatched refresh tokens MUST answer 400 `invalid_grant`, and other grant types 400 `unsupported_grant_type`.

#### Scenario: Refresh

- **WHEN** a client presents a valid refresh token
- **THEN** the response is 200 with a new access token and a new refresh token

#### Scenario: Refresh token from another client

- **WHEN** the refresh token was issued to a different `client_id`
- **THEN** the response is 400 `invalid_grant`

#### Scenario: Unsupported grant

- **WHEN** `grant_type=client_credentials`
- **THEN** the response is 400 `unsupported_grant_type`

### Requirement: Access token validity

An access token SHALL be valid for at most 1 hour and only for the resource `<public URL>/mcp`. Authorization codes, refresh tokens and client IDs MUST NOT be accepted as access tokens. When `MCP_AUTH_TOKEN` changes, every previously issued client ID, code, access token and refresh token MUST become invalid.

#### Scenario: Expired access token

- **WHEN** a client sends an access token older than 1 hour to `/mcp`
- **THEN** the server answers 401

#### Scenario: Refresh token used as bearer

- **WHEN** a client sends a refresh token as `Authorization: Bearer` to `/mcp`
- **THEN** the server answers 401

#### Scenario: Secret rotation revokes

- **WHEN** the server restarts with a different `MCP_AUTH_TOKEN`
- **THEN** previously issued access tokens, refresh tokens and client IDs are rejected

### Requirement: Browser-friendly OAuth endpoints

The metadata, registration and token endpoints SHALL answer CORS preflight (`OPTIONS`) with 204 and include `Access-Control-Allow-Origin: *` on their responses, so browser-based MCP clients can complete the flow. `/oauth/authorize` and `/mcp` MUST NOT add CORS headers.

#### Scenario: Preflight to token endpoint

- **WHEN** a browser sends `OPTIONS /oauth/token`
- **THEN** the server answers 204 with `Access-Control-Allow-Origin: *` and the allowed methods and headers

### Requirement: OAuth secrets never logged

The server MUST NOT write `MCP_AUTH_TOKEN`, authorization codes, access tokens, refresh tokens or PKCE verifiers to any log or error message. Error responses MUST NOT echo them.

#### Scenario: Failed exchange log

- **WHEN** a token exchange fails
- **THEN** no part of the presented code, verifier or token appears in stderr or in the response body
