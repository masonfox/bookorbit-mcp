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
import { registerPersonalTools } from "../src/personal-tools.js";
import { buildServer } from "../src/build-server.js";
import { createMcpHttpHandler, type McpHttpHandlerOptions } from "../src/http-server.js";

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
  registerPersonalTools(server, client); // fork: buildServer always registers these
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
