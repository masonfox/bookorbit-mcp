import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { BookOrbitClient } from "../src/bookorbit-client.js";
import { BookService } from "../src/book-service.js";
import { BookCache } from "../src/cache.js";
import { registerTools } from "../src/tools.js";
import { buildServer } from "../src/build-server.js";
import { createMcpHttpHandler, type McpHttpHandlerOptions } from "../src/http-server.js";
// ---- fork: inbound auth ----
import { createHash, randomBytes } from "node:crypto";
import { createOAuthServer } from "../src/oauth.js";
// ---- end fork: inbound auth ----

const searchResult = {
  id: 1,
  title: "Synthetic Book",
  seriesName: null,
  authors: ["Synthetic Author"],
  libraryId: 1,
  libraryName: "Synthetic",
  updatedAt: null,
  formats: ["epub"],
};

const credentials = {
  accessToken: "synthetic-access",
  refreshToken: "synthetic-refresh",
  accessTokenExpiresAt: "2099-01-01T00:00:00.000Z",
  refreshTokenExpiresAt: "2099-02-01T00:00:00.000Z",
  sessionId: 1,
  user: { id: 12 },
};

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json" },
  });
}

/** A fake BookOrbit upstream that counts password logins. */
function fakeUpstream() {
  const stats = { logins: 0, searches: 0 };
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    if (url.pathname === "/api/v1/auth/login") {
      stats.logins++;
      // Resolve late so concurrent callers overlap on the in-flight login.
      await new Promise((resolve) => setTimeout(resolve, 20));
      return json(credentials);
    }
    if (url.pathname === "/api/v1/books/search") {
      stats.searches++;
      return json([searchResult]);
    }
    throw new Error(`Unexpected upstream request: ${url.pathname}`);
  }) as typeof fetch;
  return { stats, fetchImpl };
}

async function startHttp(t: TestContext, options: McpHttpHandlerOptions = {}) {
  const dir = await mkdtemp(join(tmpdir(), "bookorbit-http-"));
  const upstream = fakeUpstream();
  const client = new BookOrbitClient({
    baseUrl: "https://synthetic.invalid",
    username: "synthetic-user",
    password: "synthetic-password",
    fetchImpl: upstream.fetchImpl,
  });
  const service = new BookService(client, new BookCache(dir));
  const server = createServer(
    createMcpHttpHandler(() => buildServer(client, service), options),
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  });
  return { base, upstream, client, service };
}

async function connectClient(t: TestContext, base: string): Promise<Client> {
  const mcp = new Client({ name: "http-test-client", version: "1" });
  await mcp.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)));
  t.after(() => mcp.close());
  return mcp;
}

async function stdioToolNames(client: BookOrbitClient, service: BookService) {
  const server = new McpServer({ name: "reference", version: "0" });
  registerTools(server, client, service);
  const mcp = new Client({ name: "reference-client", version: "1" });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  await mcp.connect(clientSide);
  const { tools } = await mcp.listTools();
  await mcp.close();
  await server.close();
  return tools.map((tool) => tool.name);
}

test("initialize then tools/list over HTTP lists the same tools as stdio", async (t) => {
  const { base, client, service } = await startHttp(t);
  const mcp = await connectClient(t, base);
  assert.equal(mcp.getServerVersion()?.name, "bookorbit-mcp");
  const { tools } = await mcp.listTools();
  const expected = await stdioToolNames(client, service);
  assert.ok(expected.length > 0);
  assert.deepEqual(
    tools.map((tool) => tool.name),
    expected,
  );
});

test("two concurrent tool calls share one BookOrbit login", async (t) => {
  const { base, upstream } = await startHttp(t);
  const mcp = await connectClient(t, base);
  const results = await Promise.all([
    mcp.callTool({ name: "search_books", arguments: { query: "one" } }),
    mcp.callTool({ name: "search_books", arguments: { query: "two" } }),
  ]);
  for (const result of results) assert.notEqual(result.isError, true);
  assert.equal(upstream.stats.searches, 2);
  assert.equal(upstream.stats.logins, 1);
});

test("GET /mcp is 405", async (t) => {
  const { base } = await startHttp(t);
  const res = await fetch(`${base}/mcp`, {
    headers: { accept: "text/event-stream" },
  });
  assert.equal(res.status, 405);
  const body = await res.json();
  assert.equal(body.jsonrpc, "2.0");
  assert.equal(typeof body.error.code, "number");
  const del = await fetch(`${base}/mcp`, { method: "DELETE" });
  assert.equal(del.status, 405);
  assert.equal((await del.json()).jsonrpc, "2.0");
});

test('GET /health is 200 {"ok":true}', async (t) => {
  const { base } = await startHttp(t);
  const res = await fetch(`${base}/health`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") ?? "", /application\/json/);
  assert.deepEqual(await res.json(), { ok: true });
});

test("unknown path is 404", async (t) => {
  const { base } = await startHttp(t);
  const res = await fetch(`${base}/nope`);
  assert.equal(res.status, 404);
  await res.arrayBuffer();
});

test("a 5 MiB body is 413", async (t) => {
  const { base } = await startHttp(t);
  const res = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "x" }).padEnd(
      5 * 1024 * 1024,
      " ",
    ),
  });
  assert.equal(res.status, 413);
  const body = await res.json();
  assert.equal(body.jsonrpc, "2.0");
});

test("a throw while building the per-request server is a 500, and the process keeps serving", async (t) => {
  let builds = 0;
  const server = createServer(
    createMcpHttpHandler(() => {
      builds++;
      throw new Error("synthetic build failure");
    }),
  );
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);
  process.on("unhandledRejection", onUnhandled);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    process.off("unhandledRejection", onUnhandled);
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  const { port } = server.address() as AddressInfo;
  const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    signal: AbortSignal.timeout(2000),
  });
  assert.equal(res.status, 500);
  assert.equal((await res.json()).error.code, -32603);
  assert.equal(builds, 1);
  const health = await fetch(`http://127.0.0.1:${port}/health`);
  assert.equal(health.status, 200);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(unhandled, []);
});

test("a chunked body over 4 MiB is 413 and the connection is closed", async (t) => {
  const { base } = await startHttp(t);
  const chunk = new Uint8Array(1024 * 1024).fill(32);
  let sent = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent++ < 5) controller.enqueue(chunk);
      else controller.close();
    },
  });
  const res = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body,
    duplex: "half",
  } as RequestInit);
  assert.equal(res.status, 413);
  assert.equal(res.headers.get("connection"), "close");
  assert.equal((await res.json()).jsonrpc, "2.0");
});

// ---- inbound auth (authToken) ----

const AUTH_TOKEN = "f0".repeat(32); // synthetic 64-hex token

const initializeBody = JSON.stringify({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "auth-test", version: "1" },
  },
});

function postMcp(url: string, headers: Record<string, string> = {}) {
  return fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...headers,
    },
    body: initializeBody,
  });
}

async function assertUnauthorized(res: Response) {
  assert.equal(res.status, 401);
  assert.equal(res.headers.get("www-authenticate"), "Bearer");
  assert.match(res.headers.get("content-type") ?? "", /application\/json/);
  const text = await res.text();
  assert.ok(!text.includes(AUTH_TOKEN));
  const body = JSON.parse(text);
  assert.equal(body.jsonrpc, "2.0");
  assert.equal(body.id, null);
  assert.equal(typeof body.error.code, "number");
  assert.match(body.error.message, /authentication is required/i);
}

test("with a token, POST /mcp without credentials is 401 with WWW-Authenticate", async (t) => {
  const { base } = await startHttp(t, { authToken: AUTH_TOKEN });
  await assertUnauthorized(await postMcp(`${base}/mcp`));
  // GET is rejected by auth too, before the method check.
  await assertUnauthorized(await fetch(`${base}/mcp`));
});

test("with a token, a wrong Bearer, a prefix or an extension of the token is 401", async (t) => {
  const { base } = await startHttp(t, { authToken: AUTH_TOKEN });
  for (const value of [
    "wrong",
    AUTH_TOKEN.slice(0, -1),
    AUTH_TOKEN.slice(0, 32),
    `${AUTH_TOKEN}0`,
    "",
  ]) {
    await assertUnauthorized(
      await postMcp(`${base}/mcp`, { authorization: `Bearer ${value}` }),
    );
  }
  // The right value under another scheme is not a Bearer credential.
  await assertUnauthorized(
    await postMcp(`${base}/mcp`, { authorization: `Basic ${AUTH_TOKEN}` }),
  );
  await assertUnauthorized(await postMcp(`${base}/mcp`, { authorization: AUTH_TOKEN }));
});

test("a rejected request never reaches the MCP server", async (t) => {
  let builds = 0;
  const server = createServer(
    createMcpHttpHandler(
      () => {
        builds++;
        throw new Error("should not build");
      },
      { authToken: AUTH_TOKEN },
    ),
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  const { port } = server.address() as AddressInfo;
  await assertUnauthorized(await postMcp(`http://127.0.0.1:${port}/mcp`));
  await assertUnauthorized(await postMcp(`http://127.0.0.1:${port}/mcp/wrong`));
  assert.equal(builds, 0);
});

test("with a token, the correct Bearer completes MCP initialize", async (t) => {
  const { base } = await startHttp(t, { authToken: AUTH_TOKEN });
  const mcp = new Client({ name: "http-auth-client", version: "1" });
  await mcp.connect(
    new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${AUTH_TOKEN}` } },
    }),
  );
  t.after(() => mcp.close());
  assert.equal(mcp.getServerVersion()?.name, "bookorbit-mcp");
  const { tools } = await mcp.listTools();
  assert.ok(tools.length > 0);
  // The scheme is case-insensitive.
  const res = await postMcp(`${base}/mcp`, { authorization: `bearer ${AUTH_TOKEN}` });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).result.serverInfo.name, "bookorbit-mcp");
});

test("with a token, POST /mcp/<token> completes MCP initialize without a header", async (t) => {
  const { base } = await startHttp(t, { authToken: AUTH_TOKEN });
  const res = await postMcp(`${base}/mcp/${AUTH_TOKEN}`);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).result.serverInfo.name, "bookorbit-mcp");
  const mcp = new Client({ name: "http-path-client", version: "1" });
  await mcp.connect(
    new StreamableHTTPClientTransport(new URL(`${base}/mcp/${AUTH_TOKEN}`)),
  );
  t.after(() => mcp.close());
  assert.ok((await mcp.listTools()).tools.length > 0);
});

test("with a token, a wrong path token or extra path segments are 401", async (t) => {
  const { base } = await startHttp(t, { authToken: AUTH_TOKEN });
  for (const path of [
    "/mcp/wrong",
    `/mcp/${AUTH_TOKEN.slice(0, -1)}`,
    `/mcp/${AUTH_TOKEN}/extra`,
    "/mcp/",
  ]) {
    await assertUnauthorized(await postMcp(`${base}${path}`));
  }
  // On /mcp/*, the path segment is the credential; a correct Bearer does not rescue a wrong one.
  await assertUnauthorized(
    await postMcp(`${base}/mcp/wrong`, { authorization: `Bearer ${AUTH_TOKEN}` }),
  );
});

test("with a token, /health stays open", async (t) => {
  const { base } = await startHttp(t, { authToken: AUTH_TOKEN });
  const res = await fetch(`${base}/health`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
  const head = await fetch(`${base}/health`, { method: "HEAD" });
  assert.equal(head.status, 200);
  const post = await fetch(`${base}/health`, { method: "POST" });
  assert.equal(post.status, 405);
  await post.arrayBuffer();
});

test("without a token, /mcp is open and /mcp/<anything> is 404", async (t) => {
  const { base } = await startHttp(t);
  const res = await postMcp(`${base}/mcp`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("www-authenticate"), null);
  assert.equal((await res.json()).result.serverInfo.name, "bookorbit-mcp");
  const sub = await postMcp(`${base}/mcp/x`);
  assert.equal(sub.status, 404);
  await sub.arrayBuffer();
  const withToken = await postMcp(`${base}/mcp/${AUTH_TOKEN}`);
  assert.equal(withToken.status, 404);
  await withToken.arrayBuffer();
});

// ---- fork: inbound auth (OAuth and path token) ----

const PUBLIC_URL = "https://mcp.example.com";
const REDIRECT_URI = "https://claude.ai/api/mcp/auth_callback";
const RESOURCE_METADATA = `Bearer resource_metadata="${PUBLIC_URL}/.well-known/oauth-protected-resource/mcp"`;

function syntheticOAuth(now?: () => number) {
  return createOAuthServer({
    publicUrl: PUBLIC_URL,
    secret: AUTH_TOKEN,
    redirectUris: [REDIRECT_URI],
    now,
  });
}

interface FlowArtifacts {
  clientId: string;
  verifier: string;
  code: string;
  accessToken: string;
  refreshToken: string;
}

function postForm(url: string, fields: Record<string, string>, init: RequestInit = {}) {
  return fetch(url, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields).toString(),
    ...init,
  });
}

/** register → authorize GET → consent POST → token, against a running handler. */
async function runOAuthFlow(base: string): Promise<FlowArtifacts> {
  const registered = await fetch(`${base}/oauth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ client_name: "Synthetic", redirect_uris: [REDIRECT_URI] }),
  });
  assert.equal(registered.status, 201);
  const { client_id: clientId } = (await registered.json()) as { client_id: string };

  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const request = {
    response_type: "code",
    client_id: clientId,
    redirect_uri: REDIRECT_URI,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state: "synthetic-state",
    resource: `${PUBLIC_URL}/mcp`,
  };
  const page = await fetch(`${base}/oauth/authorize?${new URLSearchParams(request)}`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-type") ?? "", /text\/html/);
  assert.match(await page.text(), /<form/);

  const consent = await postForm(
    `${base}/oauth/authorize`,
    { ...request, secret: AUTH_TOKEN, action: "approve" },
    { redirect: "manual" },
  );
  assert.equal(consent.status, 302);
  const location = new URL(consent.headers.get("location") ?? "");
  assert.equal(`${location.origin}${location.pathname}`, REDIRECT_URI);
  assert.equal(location.searchParams.get("state"), "synthetic-state");
  const code = location.searchParams.get("code") ?? "";
  assert.ok(code);

  const token = await postForm(`${base}/oauth/token`, {
    grant_type: "authorization_code",
    code,
    client_id: clientId,
    redirect_uri: REDIRECT_URI,
    code_verifier: verifier,
    resource: `${PUBLIC_URL}/mcp`,
  });
  assert.equal(token.status, 200);
  const tokens = (await token.json()) as { access_token: string; refresh_token: string };
  return {
    clientId,
    verifier,
    code,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
  };
}

/** Collect everything written to stderr (console.error included) until `restore()`. */
function captureStderr() {
  const chunks: string[] = [];
  const originalWrite = process.stderr.write;
  const originalError = console.error;
  process.stderr.write = ((chunk: string | Uint8Array, ...rest: unknown[]) => {
    chunks.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
    const callback = rest.find((arg) => typeof arg === "function") as
      (() => void) | undefined;
    callback?.();
    return true;
  }) as typeof process.stderr.write;
  console.error = (...args: unknown[]) => {
    chunks.push(`${args.map(String).join(" ")}\n`);
  };
  return {
    text: () => chunks.join(""),
    restore() {
      process.stderr.write = originalWrite;
      console.error = originalError;
    },
  };
}

test("OAuth: full flow reaches /mcp with access tokens, refresh rotates, nothing secret is logged", async (t) => {
  let clock = Date.now();
  const stderr = captureStderr();
  t.after(() => stderr.restore());
  const { base } = await startHttp(t, {
    authToken: AUTH_TOKEN,
    oauth: syntheticOAuth(() => clock),
  });

  const flow = await runOAuthFlow(base);
  const init = await postMcp(`${base}/mcp`, {
    authorization: `Bearer ${flow.accessToken}`,
  });
  assert.equal(init.status, 200);
  assert.equal((await init.json()).result.serverInfo.name, "bookorbit-mcp");

  const refreshed = await postForm(`${base}/oauth/token`, {
    grant_type: "refresh_token",
    refresh_token: flow.refreshToken,
    client_id: flow.clientId,
  });
  assert.equal(refreshed.status, 200);
  const next = (await refreshed.json()) as {
    access_token: string;
    refresh_token: string;
  };
  assert.notEqual(next.refresh_token, flow.refreshToken);
  const again = await postMcp(`${base}/mcp`, {
    authorization: `Bearer ${next.access_token}`,
  });
  assert.equal(again.status, 200);
  assert.equal((await again.json()).result.serverInfo.name, "bookorbit-mcp");

  // A refresh token is not an access token.
  const misuse = await postMcp(`${base}/mcp`, {
    authorization: `Bearer ${next.refresh_token}`,
  });
  assert.equal(misuse.status, 401);
  assert.equal(misuse.headers.get("www-authenticate"), RESOURCE_METADATA);
  await misuse.arrayBuffer();

  // Access tokens expire after an hour.
  clock += 61 * 60 * 1000;
  const expired = await postMcp(`${base}/mcp`, {
    authorization: `Bearer ${next.access_token}`,
  });
  assert.equal(expired.status, 401);
  await expired.arrayBuffer();

  stderr.restore();
  const logged = stderr.text();
  for (const secret of [
    AUTH_TOKEN,
    flow.code,
    flow.verifier,
    flow.accessToken,
    flow.refreshToken,
    next.access_token,
    next.refresh_token,
  ]) {
    assert.ok(!logged.includes(secret), "stderr must not contain secrets or tokens");
  }
});

test("OAuth on: a 401 on /mcp carries resource_metadata, and the static Bearer still works", async (t) => {
  const { base } = await startHttp(t, { authToken: AUTH_TOKEN, oauth: syntheticOAuth() });
  const res = await postMcp(`${base}/mcp`);
  assert.equal(res.status, 401);
  assert.equal(res.headers.get("www-authenticate"), RESOURCE_METADATA);
  await res.arrayBuffer();
  const wrongPath = await postMcp(`${base}/mcp/wrong`);
  assert.equal(wrongPath.status, 401);
  assert.equal(wrongPath.headers.get("www-authenticate"), RESOURCE_METADATA);
  await wrongPath.arrayBuffer();
  const bearer = await postMcp(`${base}/mcp`, { authorization: `Bearer ${AUTH_TOKEN}` });
  assert.equal(bearer.status, 200);
  await bearer.arrayBuffer();
  const metadata = await fetch(`${base}/.well-known/oauth-authorization-server`);
  assert.equal(metadata.status, 200);
  assert.equal((await metadata.json()).issuer, PUBLIC_URL);
});

test("OAuth off: OAuth paths are 404 and OAuth access tokens are rejected", async (t) => {
  const issuer = await startHttp(t, { authToken: AUTH_TOKEN, oauth: syntheticOAuth() });
  const { accessToken } = await runOAuthFlow(issuer.base);

  const { base } = await startHttp(t, { authToken: AUTH_TOKEN });
  for (const path of [
    "/.well-known/oauth-authorization-server",
    "/.well-known/oauth-protected-resource/mcp",
    "/oauth/register",
  ]) {
    const res = await fetch(`${base}${path}`);
    assert.equal(res.status, 404, path);
    await res.arrayBuffer();
  }
  await assertUnauthorized(
    await postMcp(`${base}/mcp`, { authorization: `Bearer ${accessToken}` }),
  );
});

test("pathToken false: /mcp/<token> is 404 while the static Bearer still works", async (t) => {
  for (const oauth of [undefined, syntheticOAuth()]) {
    const { base } = await startHttp(t, {
      authToken: AUTH_TOKEN,
      oauth,
      pathToken: false,
    });
    for (const path of [`/mcp/${AUTH_TOKEN}`, "/mcp/wrong", "/mcp/"]) {
      const res = await postMcp(`${base}${path}`);
      assert.equal(res.status, 404, path);
      await res.arrayBuffer();
    }
    const res = await postMcp(`${base}/mcp`, { authorization: `Bearer ${AUTH_TOKEN}` });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).result.serverInfo.name, "bookorbit-mcp");
  }
});

// ---- end fork: inbound auth (OAuth and path token) ----
