# Tasks

## 1. Baseline

- [x] 1.1 Create branch `oauth-inbound-auth` from `main`, run `npm ci`, then run the five checks (`npm run format:check`, `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`). Verify that all pass and record the test count.

## 2. Configuration

- [x] 2.1 Add `loadPathTokenFlag(env)` to `src/config.ts`: `true|1|yes|on`, unset or empty means on; `false|0|no|off` means off; anything else throws an error naming `MCP_AUTH_PATH_TOKEN`. Verify with new cases in `test/config.test.ts` for each value class.
- [x] 2.2 Add `loadOAuthConfig(env, authToken)` to `src/config.ts`:
  - `MCP_PUBLIC_URL` is trimmed, and empty means OAuth is off.
  - The URL must be https, or http on a loopback host; it must be an origin only, and one trailing slash is stripped.
  - Setting it without a token is an error.
  - `MCP_OAUTH_REDIRECT_URIS` is a comma list of https or loopback-http URIs with no fragment, defaulting to the two Claude callbacks.

  Errors name the variable and never echo the token. Verify with `test/config.test.ts` cases covering every scenario in the `http-oauth` "OAuth configuration" and "Redirect URI allowlist configuration" requirements.

## 3. OAuth core (`src/oauth.ts`)

- [x] 3.1 Implement signing helpers: HKDF-derived per-kind keys, `sign(kind, claims)` and `verify(kind, value, now)`, using the `bo1.<kind>.<claims>.<mac>` format with an HMAC check through `timingSafeEqual` before JSON parsing. Verify with unit tests in `test/oauth.test.ts`:
  - round trip
  - a tampered claim or MAC is rejected
  - a value of one kind is rejected as another kind
  - an expired value is rejected
  - a value signed under a different secret is rejected
- [x] 3.2 Implement `createOAuthServer({ publicUrl, secret, redirectUris, now? })` with:
  - the metadata handlers (both protected-resource paths and the authorization-server path)
  - CORS and `OPTIONS` handling for metadata, register and token
  - `verifyAccessToken(value)`
  - the `wwwAuthenticate` string

  Verify with tests that the metadata JSON matches the spec fields and that preflight returns 204 with CORS headers.

- [ ] 3.3 Implement `POST /oauth/register`:
  - JSON body capped at 64 KiB
  - allowlist check
  - secret auth methods downgraded to `none`
  - 201 with a signed client ID

  Verify with tests for Claude registration, an unlisted URI (400 `invalid_redirect_uri`), a malformed body (400 `invalid_client_metadata`), a confidential client request (returned as `none`), and a client ID that still verifies after recreating the server with the same secret.

- [ ] 3.4 Implement `GET`/`POST /oauth/authorize`:
  - validation in spec order
  - the consent HTML with escaping and the security headers from design decision 7
  - the secret taken only from the POST body
  - Approve → 302 with `code` and `state`; Deny → `access_denied`
  - the 5-in-15-minutes failure limiter returning 429

  Verify with tests for:
  - bad client or redirect → 400 page without redirect
  - missing or plain PKCE → redirect with `invalid_request`
  - wrong `resource` → `invalid_target`
  - wrong secret → 401 page
  - secret in the query is ignored
  - lockout on the sixth attempt
  - CSP, `no-store` and `X-Frame-Options` headers present
  - a client name containing `<script>` is escaped

- [ ] 3.5 Implement `POST /oauth/token`:
  - `authorization_code` grant: PKCE S256 check, client and redirect binding, 2-minute expiry, in-memory single-use `jti` map with pruning
  - `refresh_token` grant: client binding, 30-day expiry, rotation
  - `unsupported_grant_type` for anything else
  - `no-store` on responses

  Verify with tests for every "Authorization code exchange" and "Refresh token grant" scenario. Advance the injected `now` to test expiry.

## 4. HTTP integration

- [x] 4.1 In `src/http-server.ts`, inside `// ---- fork: inbound auth ----` blocks (also wrapping the existing auth code):
  - add `oauth?` and `pathToken?` options
  - delegate `/.well-known/*` and `/oauth/*` to `oauth.handle`, so they return 404 without it
  - accept `oauth.verifyAccessToken` in the bearer check
  - make `/mcp/*` return 404 when `pathToken === false`
  - use `oauth.wwwAuthenticate` in 401 responses
  - export `readBody`

  Verify that the existing `test/http-server.test.ts` auth tests still pass unchanged.

- [x] 4.2 Add tests to `test/http-server.test.ts` (or `test/oauth.test.ts`) that run the real handler on an ephemeral port:
  - full flow: register → authorize GET → consent POST → token → `POST /mcp` initialize with the access token succeeds → refresh → the new access token works
  - a refresh token used as the bearer → 401
  - with OAuth on, a 401 carries `resource_metadata`
  - with OAuth off, `/.well-known/oauth-authorization-server` → 404 and an old access token → 401
  - `pathToken: false` → `/mcp/<token>` returns 404 while the static bearer still works
  - no secret, code or token text in captured stderr
- [x] 4.3 Wire `src/http.ts`: load both new configs, build the OAuth server when `publicUrl` is set, pass `oauth` and `pathToken` to the handler, and extend the startup line (OAuth on/off with the public URL, path token on/off, never the token). Verify by running `MCP_AUTH_TOKEN=<64 hex> MCP_PUBLIC_URL=http://localhost:8000 MCP_AUTH_PATH_TOKEN=off BOOKORBIT_URL=http://x BOOKORBIT_API_KEY=bok_x node --import tsx src/http.ts`, checking the stderr line, and confirming with `curl` that `/.well-known/oauth-authorization-server` returns metadata and `/mcp/<token>` returns 404.

## 5. Docs and release

- [x] 5.1 Update the `README.md` fork section:
  - env table rows for `MCP_PUBLIC_URL`, `MCP_OAUTH_REDIRECT_URIS` and `MCP_AUTH_PATH_TOKEN`
  - rewrite "Inbound auth" to describe the OAuth flow, its endpoints, token lifetimes, and rotation as revocation
  - the compose example with `MCP_PUBLIC_URL`
  - "Cloudflare tunnel and Claude connector" using the plain `/mcp` URL, the consent step and the migration steps from design.md

  Verify that `npm run format:check` passes and that the documented env names match `config.ts`.

- [x] 5.2 Update the `CLAUDE.md` fork notes: OAuth in HTTP mode is opt-in with `MCP_PUBLIC_URL`; the path token can be turned off; `src/oauth.ts` and `test/oauth.test.ts` are added to the fork files list; tokens and codes are never logged. Bump the version to `0.4.0-fox.2` in `package.json`, `package-lock.json` and `src/version.ts`. Verify with `grep -rn "0.4.0-fox.1"` returning no source hits.
- [x] 5.3 Run all five checks. Verify that they pass and that the test count is the baseline plus the new tests.

## 6. Live verification

- [ ] 6.1 Run the built server locally with `MCP_PUBLIC_URL=http://localhost:8000` and `MCP_OAUTH_REDIRECT_URIS` including MCP Inspector's callback, then complete the OAuth connect in MCP Inspector and call `get_server_info`. Verify that the call succeeds with no token in any URL. Report separately if this step is skipped.
  - Note (2026-11-28): Inspector run skipped by the owner, who will verify with 6.2 instead. Substitute evidence: the built server on port 8123 with OAuth on and the path token off, driven by the MCP SDK's OAuth client (discovery from the 401, registration, consent POST, PKCE exchange). initialize, tools/list (60 tools) and get_server_info succeeded, `/mcp/<token>` answered 404, and no secret appeared in any URL or in stderr.
- [ ] 6.2 After deployment, add a Claude connector with `https://<host>/mcp`, approve on the consent page, and call a read tool. Verify that the call succeeds, then confirm that the old path-token URL returns 404 once `MCP_AUTH_PATH_TOKEN=off`. This is the user's step; report it as pending if it was not done.

## Workflow follow-up

- Open a PR to `masonfox/bookorbit-mcp` `main`, then archive the change once it is merged.
