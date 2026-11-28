# Proposal

## Why

Claude custom connectors can't send custom headers, so today the only way to connect Claude to this server through the Cloudflare tunnel is to put `MCP_AUTH_TOKEN` in the URL (`https://<host>/mcp/<token>`). A token in the URL can leak through Cloudflare, proxy and client logs, connector settings and screenshots. Claude connectors do support the MCP authorization spec, which is OAuth 2.1 with PKCE, discovery metadata and dynamic client registration. If the server speaks that protocol, the connector URL can be plain `https://<host>/mcp`, and the secret is typed only once, into a consent page served by this server.

## What Changes

- **OAuth 2.1 authorization for HTTP mode (opt-in):** setting `MCP_PUBLIC_URL` (the external base URL, such as `https://mcp.example.com`) together with `MCP_AUTH_TOKEN` turns on a minimal built-in authorization server for one user:
  - Discovery: protected resource metadata (RFC 9728) and authorization server metadata (RFC 8414) under `/.well-known/`.
  - Dynamic client registration (RFC 7591) at `/oauth/register`, restricted to an allowlist of redirect URIs. By default the list holds Claude's callback URLs; `MCP_OAUTH_REDIRECT_URIS` overrides it.
  - `/oauth/authorize`: a consent page where the owner proves identity by entering `MCP_AUTH_TOKEN` in a POST form, never in a URL. PKCE `S256` is required.
  - `/oauth/token`: authorization-code and refresh-token grants issue short-lived access tokens and rotating refresh tokens.
  - Clients, codes and tokens are stateless HMAC-signed values keyed from `MCP_AUTH_TOKEN`. No database or volume is needed, they survive restarts, and rotating `MCP_AUTH_TOKEN` revokes everything at once.
- **`/mcp` accepts OAuth access tokens** as `Authorization: Bearer` alongside the static token. When OAuth is on, a 401 adds `resource_metadata` to `WWW-Authenticate` so clients can discover the authorization server.
- **The path token can be turned off:** `MCP_AUTH_PATH_TOKEN=false|0|no|off` refuses `POST /mcp/<token>` (with a 404 response), so an old leaked URL stops working without rotating the token. Default: on, so existing connectors keep working until they are migrated.
- Docs: the README's Cloudflare/connector section switches to the OAuth flow (connector URL `https://<host>/mcp`, then paste the token once on the consent page) and documents the new env vars and the steps to migrate off the path token. `CLAUDE.md` gets updated fork notes. Version `0.4.0-fox.2`.

Not breaking: with `MCP_PUBLIC_URL` unset, behavior is exactly as it is today. Port 8000, `/mcp`, `/health`, the existing env names and the image name do not change.

## Capabilities

### New Capabilities

- `http-oauth`: the built-in OAuth 2.1 authorization server for HTTP mode. This covers configuration, discovery metadata, client registration, the consent flow, token issuance and refresh, and token validation.

### Modified Capabilities

- `http-inbound-auth`: bearer authentication also accepts OAuth access tokens; the 401 `WWW-Authenticate` header carries `resource_metadata` when OAuth is on; the path token can be turned off; the startup log reports OAuth status.

## Impact

- **New files**: `src/oauth.ts` (endpoints, signing, consent page), `test/oauth.test.ts`.
- **Edits inside fork blocks**: `src/config.ts` (OAuth and path-token env loaders), `src/http-server.ts` (route `/.well-known/*` and `/oauth/*`, accept OAuth bearers, extend 401 header, path-token switch), `src/http.ts` (wiring and log line), `test/http-server.test.ts`.
- **Docs/version**: `README.md`, `CLAUDE.md`, `package.json`, `package-lock.json`, `src/version.ts`.
- **Dependencies**: none new; uses `node:crypto` and the SDK's existing auth types where convenient.
- **Operations**: the operator sets `MCP_PUBLIC_URL` in compose, re-adds the Claude connector with the plain `/mcp` URL, then optionally sets `MCP_AUTH_PATH_TOKEN=off`. The MCP gateway's contract (port, `/mcp`, `/health`, the existing env names) is unaffected.
