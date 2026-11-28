# Design

## Context

- `createMcpHttpHandler(build, { authToken })` in `src/http-server.ts` is a single raw `node:http` handler. It routes `/health`, `/mcp` and `/mcp/<token>`. It compares sha256 digests with `timingSafeEqual`, rejects with 401 before reading the body, and reads bodies with `readBody(req, limit)`. The auth code sits inside the upstream file, and the fork keeps its edits there small.
- `src/config.ts` has `loadInboundAuthConfig(env)`, which validates `MCP_AUTH_TOKEN` (`^[A-Za-z0-9_-]{32,}$`). `src/http.ts` wires it in and logs only whether auth is on.
- Deployment: a Docker container on an internal network, published through a Cloudflare tunnel, with no Cloudflare Access in front. The client is a Claude custom connector, which cannot send custom headers but does implement the MCP authorization spec. That spec covers protected-resource metadata discovery from the 401 `WWW-Authenticate` header, falling back to `/.well-known/oauth-authorization-server` on the MCP origin; DCR; authorization code with PKCE; the `resource` parameter; and refresh. Claude's callback URLs are `https://claude.ai/api/mcp/auth_callback` and `https://claude.com/api/mcp/auth_callback`.
- The SDK (`@modelcontextprotocol/sdk` 1.29) ships `mcpAuthRouter` and handlers, but they are Express middleware with a pluggable provider and stateful client store. This project's HTTP mode uses no Express.
- There is one user and no database. The cache volume holds book text only.

## Goals / Non-Goals

**Goals:**

- The Claude connector URL becomes `https://<host>/mcp`, with no secret in any URL.
- Keep everything inside the existing container: no new service, no database, no new npm dependency.
- Make credential state survive container restarts and image updates, so the connector doesn't need re-authorizing after every deploy.
- Keep one revocation lever: rotating `MCP_AUTH_TOKEN` invalidates everything.

**Non-Goals:**

- Multiple users, scopes or per-client permissions. Every token grants the full tool surface, as the static token does today.
- OpenID Connect, an `id_token`, `/.well-known/openid-configuration`, token introspection and the revocation endpoint.
- Confidential clients with client secrets, and the `client_credentials` grant.
- Delegating to an external IdP (Cloudflare Access, Authentik, GitHub).
- Refresh-token reuse detection. It needs server-side state; see Risks.

## Decisions

1. **A built-in minimal authorization server, not an external IdP.** The server is both the AS and the RS, and the owner's credential is the existing `MCP_AUTH_TOKEN`, entered once on a consent page.
   _Alternatives:_
   - Cloudflare Access with its MCP OAuth support, or a self-hosted IdP such as Authentik. Both are viable, but each adds infrastructure and configuration outside this repo.
   - A query-string token (`/mcp?token=`). It is still in the URL, so it doesn't solve the problem.
   - Claude's "OAuth client ID/secret" advanced settings. They still need an authorization server.

2. **Stateless, HMAC-signed artifacts.** Client IDs, authorization codes, access tokens and refresh tokens all use the form `bo1.<kind>.<base64url JSON claims>.<base64url HMAC-SHA256>`.
   - Keys are derived per kind with HKDF-SHA256 from `MCP_AUTH_TOKEN` (salt `bookorbit-mcp-oauth`, info = kind), so one kind's MAC can never verify as another's.
   - Claims:
     - client: `redirect_uris`, `client_name`, `iat`
     - code: `cid`, `ru`, `cc` (the challenge), `aud`, `exp`, `jti`
     - access: `cid`, `aud`, `exp`
     - refresh: `cid`, `aud`, `exp`, `jti`
   - `cid` is a sha256 of the client ID, so tokens stay short.
   - Verification checks the MAC with `timingSafeEqual` before parsing the JSON, then checks kind, expiry and audience.

   Signing gives restart survival and one-lever revocation (Goals) with no store.
   _Alternatives:_
   - An in-memory store, which loses every connector on each deploy.
   - A JSON file in `/cache`, which needs atomic writes, pruning and secret-at-rest handling.
   - JWT via a library, which would be a new dependency for no gain.

3. **Single use of codes in memory.** A `Map<jti, exp>` is pruned on each insert. A restart within the 2-minute code lifetime could let a code be replayed, but only with the matching PKCE verifier, which only the legitimate client holds. This is acceptable.

4. **Lifetimes.** Codes last 2 minutes, access tokens 1 hour and refresh tokens 30 days, with a new refresh token on every refresh (sliding). These are constants, not env vars, to keep configuration small.

5. **Public URL from env, never from `Host` or `X-Forwarded-*`.** Behind the tunnel, Host-derived URLs can be spoofed and would put attacker origins in metadata and in `resource_metadata`. `MCP_PUBLIC_URL` is the opt-in switch and the single source for the issuer, the endpoints and the audience.

6. **Redirect-URI allowlist at registration.** Registration is open, as DCR requires, but only allowlisted redirect URIs can be registered. This stops a phishing flow in which an attacker's client gets the owner to approve on the real consent page and then receives the code. The default is the two Claude callbacks, and `MCP_OAUTH_REDIRECT_URIS` adds others, such as MCP Inspector or a Claude Code loopback. Requested secret-based auth methods are downgraded to `none` (RFC 7591 lets the server substitute), because Claude handles public clients with PKCE.

7. **Consent page.**
   - `GET /oauth/authorize` validates the request (spec order: client and redirect URI first, so the server never redirects to an unverified URI), then renders a small self-contained HTML form.
   - The form shows the client name, the redirect host, a password field and Approve/Deny buttons. Hidden fields carry the validated request parameters.
   - `POST` re-validates every parameter from the body; nothing is trusted from the earlier GET.
   - Headers: `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; form-action 'self' <redirect origin>; frame-ancestors 'none'`, plus `X-Frame-Options: DENY`, `Cache-Control: no-store` and `Referrer-Policy: no-referrer`. `form-action` includes the redirect origin because Chrome enforces it on the post-submit 302.
   - All interpolated values are HTML-escaped.
   - The page carries no CSRF token, because the POST already requires the secret.

8. **Brute-force limit.** A process-wide sliding window allows 5 failures per 15 minutes, then answers 429. The token has at least 32 random characters, so this guards against weak tokens and log noise rather than real guessing. It is global, not per IP, because the tunnel hides client IPs and there is one user.

9. **Integration point in `http-server.ts`.** The existing inbound-auth edits carry no fork markers. This change wraps them, together with three new hooks, in `// ---- fork: inbound auth ----` blocks so upstream merges stay easy:
   - `McpHttpHandlerOptions` gains `oauth?: OAuthServer` and `pathToken?: boolean` (default `true`).
   - Before the `/mcp` routing, `/.well-known/*` and `/oauth/*` are delegated to `oauth.handle(req, res, path)` when `oauth` is set. Without it they fall through to the existing 404.
   - The bearer check becomes `matchesToken(v) || oauth?.verifyAccessToken(v)`, and `unauthorized()` uses `oauth?.wwwAuthenticate ?? "Bearer"`.

   Everything else lives in a new fork file, `src/oauth.ts`: a `createOAuthServer({ publicUrl, secret, redirectUris, now? })` factory. `now` is injectable for expiry tests. Body reading for `/oauth/*` uses a 64 KiB cap; `readBody` is exported from `http-server.ts` instead of being duplicated.

10. **Config.** Add `loadOAuthConfig(env, authToken)` and `loadPathTokenFlag(env)` to `config.ts` as new exports. The flag parser has the same shape as `loadAdminToolsFlag`. `http.ts` builds the OAuth server when `publicUrl` is set and logs `inbound auth enabled; OAuth on for <publicUrl>; path token on|off`.

## Risks / Trade-offs

- **[Stateless refresh tokens can't be individually revoked, and reuse isn't detected]** → Mitigations: 30-day expiry, and rotating `MCP_AUTH_TOKEN` revokes everything (documented as the response to any suspected leak). Refresh tokens travel only server-to-server between Claude and this host.
- **[Consent secret is the same as the static bearer token]** → It is typed into a page this server serves over HTTPS and never stored by Claude. Operators who drop header clients can rotate freely. A separate `MCP_OAUTH_PASSWORD` was considered and rejected as an extra secret to manage for one user.
- **[Spec drift in Claude's OAuth client]** (for example, a requirement for `/.well-known/openid-configuration` or CIMD client IDs) → The flow is covered by protocol tests, and the README says to check the connector after Claude updates. Client ID Metadata Documents can be added later without changing token formats.
- **[Misconfigured `MCP_PUBLIC_URL`]** (for example, an http scheme or the wrong host) → Validation at startup, and the startup log prints the URL so it can be compared with the tunnel hostname.
- **[Cloudflare caching `/.well-known/*`]** → Responses send `Cache-Control: no-store` (tokens) or `max-age=300` at most (metadata).

## Migration Plan

1. Deploy `0.4.0-fox.2` with `MCP_PUBLIC_URL=https://<tunnel host>` added to compose. Existing path-token connectors keep working.
2. In Claude, remove the old connector and add `https://<host>/mcp`. Claude opens the consent page; paste `MCP_AUTH_TOKEN` and approve.
3. Once the connector works, set `MCP_AUTH_PATH_TOKEN=off` and, because the old URL may be in logs, rotate `MCP_AUTH_TOKEN`. Then reconnect once more, since rotation revokes the OAuth grant too.
4. Rollback: unset `MCP_PUBLIC_URL` and `MCP_AUTH_PATH_TOKEN`, then re-add the path-token connector. No data needs migrating.
