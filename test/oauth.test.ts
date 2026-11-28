// Fork tests (masonfox/bookorbit-mcp): the built-in OAuth 2.1 server.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import {
  ACCESS_TTL_SECONDS,
  CODE_TTL_SECONDS,
  CONSENT_WINDOW_MS,
  REFRESH_TTL_SECONDS,
  createOAuthServer,
  createSigner,
  type OAuthServer,
} from "../src/oauth.js";

const SECRET = "c3".repeat(32); // synthetic 64-hex token
const OTHER_SECRET = "d4".repeat(32);
const PUBLIC_URL = "https://mcp.example.com";
const RESOURCE = `${PUBLIC_URL}/mcp`;
const CLAUDE_CB = "https://claude.ai/api/mcp/auth_callback";
const CLAUDE_COM_CB = "https://claude.com/api/mcp/auth_callback";
const INSPECTOR_CB = "http://localhost:6274/oauth/callback";
const REDIRECTS = [CLAUDE_CB, CLAUDE_COM_CB, INSPECTOR_CB];

// ---- signing ----

test("signed values round-trip and use the bo1.<kind>.<claims>.<mac> format", () => {
  const signer = createSigner(SECRET);
  const value = signer.sign("access", { cid: "x", aud: RESOURCE, exp: 2000 });
  assert.match(value, /^bo1\.access\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  assert.deepEqual(signer.verify("access", value, 1000), {
    cid: "x",
    aud: RESOURCE,
    exp: 2000,
  });
  // Values without exp never expire.
  const client = signer.sign("client", { redirect_uris: [CLAUDE_CB] });
  assert.ok(signer.verify("client", client, 1e12));
});

test("a tampered claim or MAC is rejected", () => {
  const signer = createSigner(SECRET);
  const value = signer.sign("access", { cid: "x", aud: RESOURCE, exp: 2000 });
  const [v, kind, body, mac] = value.split(".");
  const forged = Buffer.from(
    JSON.stringify({ cid: "x", aud: "https://evil.example/mcp", exp: 2000 }),
  ).toString("base64url");
  assert.equal(signer.verify("access", `${v}.${kind}.${forged}.${mac}`, 1000), undefined);
  const flipped = (mac[0] === "A" ? "B" : "A") + mac.slice(1);
  assert.equal(
    signer.verify("access", `${v}.${kind}.${body}.${flipped}`, 1000),
    undefined,
  );
  assert.equal(signer.verify("access", `${v}.${kind}.${body}.`, 1000), undefined);
  assert.equal(signer.verify("access", `${value}.extra`, 1000), undefined);
  assert.equal(signer.verify("access", "garbage", 1000), undefined);
  assert.equal(signer.verify("access", `bo2.${kind}.${body}.${mac}`, 1000), undefined);
});

test("a value of one kind is rejected as another kind", () => {
  const signer = createSigner(SECRET);
  const refresh = signer.sign("refresh", {
    cid: "x",
    aud: RESOURCE,
    exp: 2000,
    jti: "j",
  });
  assert.equal(signer.verify("access", refresh, 1000), undefined);
  // Relabelling the kind does not help: the MAC key is per kind.
  const relabelled = refresh.replace("bo1.refresh.", "bo1.access.");
  assert.equal(signer.verify("access", relabelled, 1000), undefined);
});

test("an expired value is rejected", () => {
  const signer = createSigner(SECRET);
  const value = signer.sign("code", { exp: 2000 });
  assert.ok(signer.verify("code", value, 2000));
  assert.equal(signer.verify("code", value, 2001), undefined);
  const badExp = signer.sign("code", { exp: "never" });
  assert.equal(signer.verify("code", badExp, 0), undefined);
});

test("a value signed under a different secret is rejected", () => {
  const value = createSigner(OTHER_SECRET).sign("access", { aud: RESOURCE, exp: 2000 });
  assert.equal(createSigner(SECRET).verify("access", value, 1000), undefined);
});

// ---- server harness ----

interface Harness {
  base: string;
  oauth: OAuthServer;
  clock: { ms: number };
}

async function startOAuth(
  t: TestContext,
  overrides: { secret?: string; clock?: { ms: number } } = {},
): Promise<Harness> {
  const clock = overrides.clock ?? { ms: Date.UTC(2026, 10, 28) };
  const oauth = createOAuthServer({
    publicUrl: PUBLIC_URL,
    secret: overrides.secret ?? SECRET,
    redirectUris: REDIRECTS,
    now: () => clock.ms,
  });
  const server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://localhost").pathname;
    oauth.handle(req, res, path).catch(() => {
      res.writeHead(500);
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  const { port } = server.address() as AddressInfo;
  return { base: `http://127.0.0.1:${port}`, oauth, clock };
}

function pkce() {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

async function register(base: string, body: unknown = { redirect_uris: [CLAUDE_CB] }) {
  return fetch(`${base}/oauth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

async function registerClient(base: string, redirect = CLAUDE_CB): Promise<string> {
  const res = await register(base, { client_name: "Claude", redirect_uris: [redirect] });
  assert.equal(res.status, 201);
  return (await res.json()).client_id;
}

function authorizeParams(
  clientId: string,
  challenge: string,
  extra: Record<string, string> = {},
): Record<string, string> {
  return {
    response_type: "code",
    client_id: clientId,
    redirect_uri: CLAUDE_CB,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state: "st-123",
    resource: RESOURCE,
    ...extra,
  };
}

function postForm(url: string, params: Record<string, string>) {
  return fetch(url, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params).toString(),
    redirect: "manual",
  });
}

function consent(
  base: string,
  params: Record<string, string>,
  secret = SECRET,
  action = "approve",
) {
  return postForm(`${base}/oauth/authorize`, { ...params, secret, action });
}

async function getCode(
  base: string,
  clientId: string,
  challenge: string,
): Promise<string> {
  const res = await consent(base, authorizeParams(clientId, challenge));
  assert.equal(res.status, 302);
  const location = new URL(res.headers.get("location")!);
  assert.equal(location.searchParams.get("state"), "st-123");
  return location.searchParams.get("code")!;
}

function exchange(base: string, params: Record<string, string>) {
  return postForm(`${base}/oauth/token`, params);
}

async function fullGrant(base: string) {
  const clientId = await registerClient(base);
  const { verifier, challenge } = pkce();
  const code = await getCode(base, clientId, challenge);
  const res = await exchange(base, {
    grant_type: "authorization_code",
    code,
    client_id: clientId,
    redirect_uri: CLAUDE_CB,
    code_verifier: verifier,
  });
  assert.equal(res.status, 200);
  return { clientId, tokens: await res.json(), code, verifier };
}

async function assertOAuthError(res: Response, status: number, error: string) {
  assert.equal(res.status, status);
  const body = await res.json();
  assert.equal(body.error, error);
  return body;
}

// ---- metadata and CORS ----

test("protected resource metadata is served on both paths without credentials", async (t) => {
  const { base } = await startOAuth(t);
  for (const path of [
    "/.well-known/oauth-protected-resource",
    "/.well-known/oauth-protected-resource/mcp",
  ]) {
    const res = await fetch(`${base}${path}`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("access-control-allow-origin"), "*");
    assert.match(res.headers.get("cache-control") ?? "", /max-age=300/);
    assert.deepEqual(await res.json(), {
      resource: RESOURCE,
      authorization_servers: [PUBLIC_URL],
      bearer_methods_supported: ["header"],
    });
  }
});

test("authorization server metadata lists endpoints under the public URL and only S256", async (t) => {
  const { base } = await startOAuth(t);
  const res = await fetch(`${base}/.well-known/oauth-authorization-server`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), {
    issuer: PUBLIC_URL,
    authorization_endpoint: `${PUBLIC_URL}/oauth/authorize`,
    token_endpoint: `${PUBLIC_URL}/oauth/token`,
    registration_endpoint: `${PUBLIC_URL}/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
  });
});

test("preflight to metadata, register and token is 204 with CORS; authorize has no CORS", async (t) => {
  const { base } = await startOAuth(t);
  for (const path of [
    "/.well-known/oauth-authorization-server",
    "/.well-known/oauth-protected-resource/mcp",
    "/oauth/register",
    "/oauth/token",
  ]) {
    const res = await fetch(`${base}${path}`, { method: "OPTIONS" });
    assert.equal(res.status, 204, path);
    assert.equal(res.headers.get("access-control-allow-origin"), "*");
    assert.match(res.headers.get("access-control-allow-methods") ?? "", /POST/);
    assert.match(res.headers.get("access-control-allow-headers") ?? "", /content-type/);
  }
  const authorize = await fetch(`${base}/oauth/authorize`);
  assert.equal(authorize.headers.get("access-control-allow-origin"), null);
  await authorize.arrayBuffer();
});

test("unknown OAuth paths are 404 and wrong methods are 405", async (t) => {
  const { base } = await startOAuth(t);
  for (const path of ["/oauth/other", "/.well-known/openid-configuration"]) {
    const res = await fetch(`${base}${path}`);
    assert.equal(res.status, 404, path);
    await res.arrayBuffer();
  }
  const getToken = await fetch(`${base}/oauth/token`);
  assert.equal(getToken.status, 405);
  await getToken.arrayBuffer();
});

test("verifyAccessToken and wwwAuthenticate", async (t) => {
  const { base, oauth, clock } = await startOAuth(t);
  assert.equal(
    oauth.wwwAuthenticate,
    `Bearer resource_metadata="${PUBLIC_URL}/.well-known/oauth-protected-resource/mcp"`,
  );
  const { tokens, clientId, code } = await fullGrant(base);
  assert.equal(oauth.verifyAccessToken(tokens.access_token), true);
  assert.equal(oauth.verifyAccessToken(tokens.refresh_token), false);
  assert.equal(oauth.verifyAccessToken(clientId), false);
  assert.equal(oauth.verifyAccessToken(code), false);
  assert.equal(oauth.verifyAccessToken(undefined), false);
  assert.equal(oauth.verifyAccessToken(SECRET), false);
  // Another resource's token, signed under the same secret, is refused.
  const foreign = createSigner(SECRET).sign("access", {
    cid: "x",
    aud: "https://other.example/mcp",
    exp: Math.floor(clock.ms / 1000) + 60,
  });
  assert.equal(oauth.verifyAccessToken(foreign), false);
  clock.ms += (ACCESS_TTL_SECONDS + 1) * 1000;
  assert.equal(oauth.verifyAccessToken(tokens.access_token), false);
});

// ---- registration ----

test("registering Claude returns 201 with a public client", async (t) => {
  const { base } = await startOAuth(t);
  const res = await register(base, { client_name: "Claude", redirect_uris: [CLAUDE_CB] });
  assert.equal(res.status, 201);
  assert.equal(res.headers.get("access-control-allow-origin"), "*");
  assert.equal(res.headers.get("cache-control"), "no-store");
  const body = await res.json();
  assert.match(body.client_id, /^bo1\.client\./);
  assert.deepEqual(body.redirect_uris, [CLAUDE_CB]);
  assert.equal(body.token_endpoint_auth_method, "none");
  assert.deepEqual(body.grant_types, ["authorization_code", "refresh_token"]);
  assert.deepEqual(body.response_types, ["code"]);
  assert.equal(body.client_secret, undefined);
});

test("an unlisted redirect URI is 400 invalid_redirect_uri", async (t) => {
  const { base } = await startOAuth(t);
  const body = await assertOAuthError(
    await register(base, { redirect_uris: ["https://attacker.example/cb"] }),
    400,
    "invalid_redirect_uri",
  );
  assert.equal(body.client_id, undefined);
  await assertOAuthError(
    await register(base, { redirect_uris: [CLAUDE_CB, "https://attacker.example/cb"] }),
    400,
    "invalid_redirect_uri",
  );
});

test("a malformed registration body is 400 invalid_client_metadata", async (t) => {
  const { base } = await startOAuth(t);
  for (const body of [
    "not json",
    "[]",
    "null",
    {},
    { redirect_uris: [] },
    { redirect_uris: "x" },
  ]) {
    await assertOAuthError(await register(base, body), 400, "invalid_client_metadata");
  }
  await assertOAuthError(
    await register(base, { redirect_uris: [CLAUDE_CB], client_name: 5 }),
    400,
    "invalid_client_metadata",
  );
});

test("a registration body over 64 KiB is refused", async (t) => {
  const { base } = await startOAuth(t);
  const res = await register(base, {
    redirect_uris: [CLAUDE_CB],
    pad: "x".repeat(70 * 1024),
  });
  assert.equal(res.status, 413);
  await res.arrayBuffer();
});

test("a confidential client request is registered as a public client", async (t) => {
  const { base } = await startOAuth(t);
  const res = await register(base, {
    redirect_uris: [CLAUDE_CB],
    token_endpoint_auth_method: "client_secret_post",
  });
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.token_endpoint_auth_method, "none");
  assert.equal(body.client_secret, undefined);
});

test("a client ID still works after recreating the server with the same secret", async (t) => {
  const first = await startOAuth(t);
  const clientId = await registerClient(first.base);
  const second = await startOAuth(t);
  const { challenge } = pkce();
  const res = await fetch(
    `${second.base}/oauth/authorize?${new URLSearchParams(authorizeParams(clientId, challenge))}`,
  );
  assert.equal(res.status, 200);
  assert.match(await res.text(), /<form/);
  // A different secret does not accept it.
  const rotated = await startOAuth(t, { secret: OTHER_SECRET });
  const refused = await fetch(
    `${rotated.base}/oauth/authorize?${new URLSearchParams(authorizeParams(clientId, challenge))}`,
  );
  assert.equal(refused.status, 400);
  await refused.arrayBuffer();
});

// ---- authorize ----

function authorizeGet(base: string, params: Record<string, string>) {
  return fetch(`${base}/oauth/authorize?${new URLSearchParams(params)}`, {
    redirect: "manual",
  });
}

test("the consent page is served with CSP, no-store and framing denied", async (t) => {
  const { base } = await startOAuth(t);
  const clientId = await registerClient(base);
  const res = await authorizeGet(base, authorizeParams(clientId, pkce().challenge));
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") ?? "", /text\/html/);
  const csp = res.headers.get("content-security-policy") ?? "";
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /form-action 'self' https:\/\/claude\.ai/);
  assert.equal(res.headers.get("x-frame-options"), "DENY");
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.equal(res.headers.get("referrer-policy"), "no-referrer");
  const html = await res.text();
  assert.match(html, /type="password"/);
  assert.match(html, /claude\.ai/);
  assert.ok(!html.includes(SECRET));
});

test("an unknown client or unregistered redirect gets a 400 page without redirect", async (t) => {
  const { base } = await startOAuth(t);
  const clientId = await registerClient(base);
  const { challenge } = pkce();
  for (const params of [
    authorizeParams("bo1.client.forged.mac", challenge),
    authorizeParams(clientId, challenge, { redirect_uri: CLAUDE_COM_CB }),
    authorizeParams(clientId, challenge, { redirect_uri: "https://attacker.example/cb" }),
  ]) {
    const res = await authorizeGet(base, params);
    assert.equal(res.status, 400);
    assert.equal(res.headers.get("location"), null);
    assert.match(await res.text(), /Authorization error/);
  }
});

test("missing or plain PKCE redirects with invalid_request and the state", async (t) => {
  const { base } = await startOAuth(t);
  const clientId = await registerClient(base);
  const { challenge } = pkce();
  const missing = authorizeParams(clientId, challenge);
  delete missing.code_challenge;
  for (const params of [
    missing,
    authorizeParams(clientId, challenge, { code_challenge_method: "plain" }),
  ]) {
    const res = await authorizeGet(base, params);
    assert.equal(res.status, 302);
    const location = new URL(res.headers.get("location")!);
    assert.equal(location.origin + location.pathname, CLAUDE_CB);
    assert.equal(location.searchParams.get("error"), "invalid_request");
    assert.equal(location.searchParams.get("state"), "st-123");
    assert.equal(location.searchParams.get("code"), null);
  }
  const badType = await authorizeGet(
    base,
    authorizeParams(clientId, challenge, { response_type: "token" }),
  );
  assert.equal(
    new URL(badType.headers.get("location")!).searchParams.get("error"),
    "unsupported_response_type",
  );
});

test("a wrong resource redirects with invalid_target", async (t) => {
  const { base } = await startOAuth(t);
  const clientId = await registerClient(base);
  const res = await authorizeGet(
    base,
    authorizeParams(clientId, pkce().challenge, {
      resource: "https://other.example/mcp",
    }),
  );
  assert.equal(res.status, 302);
  assert.equal(
    new URL(res.headers.get("location")!).searchParams.get("error"),
    "invalid_target",
  );
});

test("approving with the correct secret redirects with a code and the state", async (t) => {
  const { base } = await startOAuth(t);
  const clientId = await registerClient(base);
  const code = await getCode(base, clientId, pkce().challenge);
  assert.match(code, /^bo1\.code\./);
});

test("a wrong secret answers 401 with the consent page and no code", async (t) => {
  const { base } = await startOAuth(t);
  const clientId = await registerClient(base);
  const res = await consent(
    base,
    authorizeParams(clientId, pkce().challenge),
    OTHER_SECRET,
  );
  assert.equal(res.status, 401);
  assert.equal(res.headers.get("location"), null);
  const html = await res.text();
  assert.match(html, /incorrect/);
  assert.match(html, /<form/);
  assert.ok(!html.includes(OTHER_SECRET));
});

test("denying redirects with access_denied and the state", async (t) => {
  const { base } = await startOAuth(t);
  const clientId = await registerClient(base);
  const res = await consent(
    base,
    authorizeParams(clientId, pkce().challenge),
    "",
    "deny",
  );
  assert.equal(res.status, 302);
  const location = new URL(res.headers.get("location")!);
  assert.equal(location.searchParams.get("error"), "access_denied");
  assert.equal(location.searchParams.get("state"), "st-123");
  assert.equal(location.searchParams.get("code"), null);
});

test("a secret in the query string is ignored", async (t) => {
  const { base } = await startOAuth(t);
  const clientId = await registerClient(base);
  const params = authorizeParams(clientId, pkce().challenge);
  const query = new URLSearchParams({ ...params, secret: SECRET, action: "approve" });
  const get = await fetch(`${base}/oauth/authorize?${query}`, { redirect: "manual" });
  assert.equal(get.status, 200);
  assert.equal(get.headers.get("location"), null);
  await get.arrayBuffer();
  // A POST reads only its body: the query secret does not approve.
  const post = await fetch(`${base}/oauth/authorize?${query}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ ...params, action: "approve" }).toString(),
    redirect: "manual",
  });
  assert.equal(post.status, 401);
  assert.equal(post.headers.get("location"), null);
  await post.arrayBuffer();
});

test("the sixth consent submission after five failures is 429, even with the right secret", async (t) => {
  const { base, clock } = await startOAuth(t);
  const clientId = await registerClient(base);
  const params = authorizeParams(clientId, pkce().challenge);
  for (let i = 0; i < 5; i++) {
    const res = await consent(base, params, OTHER_SECRET);
    assert.equal(res.status, 401);
    await res.arrayBuffer();
  }
  const locked = await consent(base, params, SECRET);
  assert.equal(locked.status, 429);
  assert.equal(locked.headers.get("location"), null);
  await locked.arrayBuffer();
  clock.ms += CONSENT_WINDOW_MS + 1;
  const after = await consent(base, params, SECRET);
  assert.equal(after.status, 302);
  assert.ok(new URL(after.headers.get("location")!).searchParams.get("code"));
});

test("a client name containing markup is escaped on the consent page", async (t) => {
  const { base } = await startOAuth(t);
  const res = await register(base, {
    client_name: '<script>alert("x")</script>',
    redirect_uris: [CLAUDE_CB],
  });
  const { client_id: clientId } = await res.json();
  const page = await authorizeGet(
    base,
    authorizeParams(clientId, pkce().challenge, { state: '"><script>bad()</script>' }),
  );
  const html = await page.text();
  assert.ok(!html.includes("<script>"));
  assert.match(html, /&lt;script&gt;alert\(&quot;x&quot;\)&lt;\/script&gt;/);
});

// ---- token: authorization code ----

test("a fresh code with the matching verifier yields tokens with no-store", async (t) => {
  const { base } = await startOAuth(t);
  const clientId = await registerClient(base);
  const { verifier, challenge } = pkce();
  const code = await getCode(base, clientId, challenge);
  const res = await exchange(base, {
    grant_type: "authorization_code",
    code,
    client_id: clientId,
    redirect_uri: CLAUDE_CB,
    code_verifier: verifier,
    resource: RESOURCE,
  });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.equal(res.headers.get("access-control-allow-origin"), "*");
  const body = await res.json();
  assert.match(body.access_token, /^bo1\.access\./);
  assert.match(body.refresh_token, /^bo1\.refresh\./);
  assert.equal(body.token_type, "Bearer");
  assert.equal(body.expires_in, ACCESS_TTL_SECONDS);
});

test("a wrong verifier is invalid_grant and the response never echoes inputs", async (t) => {
  const { base } = await startOAuth(t);
  const clientId = await registerClient(base);
  const { challenge } = pkce();
  const code = await getCode(base, clientId, challenge);
  const wrongVerifier = pkce().verifier;
  const res = await exchange(base, {
    grant_type: "authorization_code",
    code,
    client_id: clientId,
    redirect_uri: CLAUDE_CB,
    code_verifier: wrongVerifier,
  });
  assert.equal(res.status, 400);
  const text = await res.text();
  assert.equal(JSON.parse(text).error, "invalid_grant");
  for (const secret of [code, wrongVerifier, SECRET]) assert.ok(!text.includes(secret));
});

test("a code cannot be exchanged twice", async (t) => {
  const { base } = await startOAuth(t);
  const { clientId, code, verifier } = await fullGrant(base);
  await assertOAuthError(
    await exchange(base, {
      grant_type: "authorization_code",
      code,
      client_id: clientId,
      redirect_uri: CLAUDE_CB,
      code_verifier: verifier,
    }),
    400,
    "invalid_grant",
  );
});

test("a code older than 2 minutes is invalid_grant", async (t) => {
  const { base, clock } = await startOAuth(t);
  const clientId = await registerClient(base);
  const { verifier, challenge } = pkce();
  const code = await getCode(base, clientId, challenge);
  clock.ms += (CODE_TTL_SECONDS + 1) * 1000;
  await assertOAuthError(
    await exchange(base, {
      grant_type: "authorization_code",
      code,
      client_id: clientId,
      redirect_uri: CLAUDE_CB,
      code_verifier: verifier,
    }),
    400,
    "invalid_grant",
  );
});

test("a code is bound to its client and redirect URI", async (t) => {
  const { base } = await startOAuth(t);
  const clientId = await registerClient(base);
  const otherClient = await registerClient(base, INSPECTOR_CB);
  assert.notEqual(otherClient, clientId);
  const { verifier, challenge } = pkce();
  const exchangeWith = async (overrides: Record<string, string>) => {
    const code = await getCode(base, clientId, challenge);
    return exchange(base, {
      grant_type: "authorization_code",
      code,
      client_id: clientId,
      redirect_uri: CLAUDE_CB,
      code_verifier: verifier,
      ...overrides,
    });
  };
  await assertOAuthError(
    await exchangeWith({ client_id: "bo1.client.forged.mac" }),
    400,
    "invalid_grant",
  );
  await assertOAuthError(
    await exchangeWith({ redirect_uri: CLAUDE_COM_CB }),
    400,
    "invalid_grant",
  );
  await assertOAuthError(
    await exchangeWith({ resource: "https://other.example/mcp" }),
    400,
    "invalid_target",
  );
  await assertOAuthError(
    await exchangeWith({ client_id: otherClient }),
    400,
    "invalid_grant",
  );
});

test("missing token parameters are invalid_request", async (t) => {
  const { base } = await startOAuth(t);
  await assertOAuthError(
    await exchange(base, { grant_type: "authorization_code", code: "x" }),
    400,
    "invalid_request",
  );
  await assertOAuthError(await exchange(base, {}), 400, "invalid_request");
  await assertOAuthError(
    await exchange(base, { grant_type: "refresh_token", client_id: "x" }),
    400,
    "invalid_request",
  );
});

test("other grant types are unsupported_grant_type", async (t) => {
  const { base } = await startOAuth(t);
  for (const grant of ["client_credentials", "password", "implicit"]) {
    await assertOAuthError(
      await exchange(base, { grant_type: grant }),
      400,
      "unsupported_grant_type",
    );
  }
});

// ---- token: refresh ----

test("a refresh returns a new access token and a new refresh token", async (t) => {
  const { base, oauth, clock } = await startOAuth(t);
  const { clientId, tokens } = await fullGrant(base);
  clock.ms += 5000;
  const res = await exchange(base, {
    grant_type: "refresh_token",
    refresh_token: tokens.refresh_token,
    client_id: clientId,
  });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  const next = await res.json();
  assert.notEqual(next.access_token, tokens.access_token);
  assert.notEqual(next.refresh_token, tokens.refresh_token);
  assert.equal(oauth.verifyAccessToken(next.access_token), true);
  // The rotated refresh token works too.
  const again = await exchange(base, {
    grant_type: "refresh_token",
    refresh_token: next.refresh_token,
    client_id: clientId,
  });
  assert.equal(again.status, 200);
  await again.arrayBuffer();
});

test("a refresh token from another client is invalid_grant", async (t) => {
  const { base } = await startOAuth(t);
  const { tokens } = await fullGrant(base);
  const other = await register(base, {
    client_name: "Inspector",
    redirect_uris: [INSPECTOR_CB],
  });
  const { client_id: otherClient } = await other.json();
  await assertOAuthError(
    await exchange(base, {
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
      client_id: otherClient,
    }),
    400,
    "invalid_grant",
  );
});

test("an expired, malformed or access-token refresh is invalid_grant", async (t) => {
  const { base, clock } = await startOAuth(t);
  const { clientId, tokens } = await fullGrant(base);
  for (const refresh of [tokens.access_token, "bo1.refresh.x.y", "garbage"]) {
    await assertOAuthError(
      await exchange(base, {
        grant_type: "refresh_token",
        refresh_token: refresh,
        client_id: clientId,
      }),
      400,
      "invalid_grant",
    );
  }
  clock.ms += (REFRESH_TTL_SECONDS + 1) * 1000;
  await assertOAuthError(
    await exchange(base, {
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
      client_id: clientId,
    }),
    400,
    "invalid_grant",
  );
});

test("rotating the secret revokes client IDs, access and refresh tokens", async (t) => {
  const clock = { ms: Date.UTC(2026, 10, 28) };
  const first = await startOAuth(t, { clock });
  const { clientId, tokens } = await fullGrant(first.base);
  const rotated = await startOAuth(t, { secret: OTHER_SECRET, clock });
  assert.equal(rotated.oauth.verifyAccessToken(tokens.access_token), false);
  await assertOAuthError(
    await exchange(rotated.base, {
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
      client_id: clientId,
    }),
    400,
    "invalid_grant",
  );
});
