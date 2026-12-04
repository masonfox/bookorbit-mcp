import assert from "node:assert/strict";
import { z } from "zod";
import { BookOrbitClient } from "../src/bookorbit-client.js";
import type { BookService } from "../src/book-service.js";
import { registerTools } from "../src/tools.js";

/** Shared synthetic harness: a real client over a fake upstream, and the registered tools. */
export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

export type Recorded = { method: string; path: string; body?: unknown };
type Upstream = (path: string, init: RequestInit) => Response | Promise<Response>;

/** A client whose requests are recorded as `METHOD`, `/path?query` (without `/api/v1`) and body. */
export function recordingClient(upstream: Upstream) {
  const requests: Recorded[] = [];
  const client = new BookOrbitClient({
    baseUrl: "https://bookorbit.invalid",
    token: "synthetic-session",
    retryDelayMs: 0,
    fetchImpl: (async (input: string | URL | Request, init: RequestInit = {}) => {
      const url = new URL(String(input));
      const path = url.pathname.replace("/api/v1", "") + url.search;
      requests.push({
        method: init.method ?? "GET",
        path,
        ...(init.body ? { body: JSON.parse(String(init.body)) } : {}),
      });
      return upstream(path, init);
    }) as typeof fetch,
  });
  return { client, requests };
}

type ToolConfig = {
  description?: string;
  inputSchema: z.ZodRawShape;
  annotations?: Record<string, boolean>;
};

/** Register every tool against `client`; `call` validates arguments like the MCP SDK does. */
export function tools(client: BookOrbitClient) {
  const handlers = new Map<string, (args: never) => Promise<unknown>>();
  const configs = new Map<string, ToolConfig>();
  const server = {
    registerTool(name: string, cfg: ToolConfig, fn: (args: never) => Promise<unknown>) {
      configs.set(name, cfg);
      handlers.set(name, fn);
    },
  };
  registerTools(server as never, client, {} as BookService);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const fn = handlers.get(name);
    assert.ok(fn, `missing tool ${name}`);
    const parsed = z.object(configs.get(name)!.inputSchema).parse(args);
    const result = (await fn(parsed as never)) as {
      isError?: boolean;
      content: Array<{ text: string }>;
    };
    return {
      result,
      text: result.content[0].text,
      data: result.isError ? null : JSON.parse(result.content[0].text),
    };
  };
  return { call, configs };
}

// ---- fork: admin test helpers ----
// Usage (admin tool tests):
//   const h = adminTools((path, init) => json({ id: 1 }));
//   const { result, text, data } = await h.call("get_library", { libraryId: 1 });
//   assert.deepEqual(h.requests, [{ method: "GET", path: "/libraries/1", headers: {...} }]);
//   h.configs.get("book_dock_discard")!.annotations  // registered annotations
//   h.names                                          // admin tool names, in order
// `upstream(path, init)` sees the path without `/api/v1` and with the query;
// `init.signal` is the caller's signal (abort tests). Requests record the
// method, path, parsed JSON body (or raw text) and lower-cased headers minus
// Authorization. `call` validates arguments with the tool's input shape like the
// SDK and returns the raw result, its first text, and `data` (parsed JSON, or
// null for an error or non-JSON text such as a truncated output).
// For protocol-level checks use `connectServer(upstream, { admin: true })`, which
// returns an SDK `Client` connected in memory to `buildServer(...)`.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildServer } from "../src/build-server.js";
import { registerAdminTools } from "../src/admin-tools.js";
import { registerPersonalTools } from "../src/personal-tools.js";

export type AdminRecorded = {
  method: string;
  path: string;
  body?: unknown;
  headers: Record<string, string>;
};

/** Like `recordingClient`, but also records headers and tolerates non-JSON bodies. */
export function adminRecordingClient(upstream: Upstream) {
  const requests: AdminRecorded[] = [];
  const client = new BookOrbitClient({
    baseUrl: "https://bookorbit.invalid",
    token: "synthetic-session",
    retryDelayMs: 0,
    fetchImpl: (async (input: string | URL | Request, init: RequestInit = {}) => {
      const url = new URL(String(input));
      const path = url.pathname.replace("/api/v1", "") + url.search;
      const headers: Record<string, string> = {};
      new Headers(init.headers).forEach((value, key) => {
        if (key !== "authorization") headers[key] = value;
      });
      let body: unknown;
      if (init.body != null) {
        try {
          body = JSON.parse(String(init.body));
        } catch {
          body = String(init.body);
        }
      }
      requests.push({
        method: init.method ?? "GET",
        path,
        ...(body !== undefined ? { body } : {}),
        headers,
      });
      return upstream(path, init);
    }) as typeof fetch,
  });
  return { client, requests };
}

/** Register only the admin tools over a recording client; see the usage note above. */
export function adminTools(upstream: Upstream) {
  return registeredTools(upstream, registerAdminTools);
}

/**
 * Register only the default-mode personal tools (src/personal-*.ts) over a
 * recording client. Same shape and usage as `adminTools`, e.g.
 *   const h = personalTools(() => json({ id: 1 }));
 *   const { result, text, data } = await h.call("get_smart_scope", { scopeId: 1 });
 */
export function personalTools(upstream: Upstream) {
  return registeredTools(upstream, registerPersonalTools);
}

function registeredTools(
  upstream: Upstream,
  register: (server: never, client: BookOrbitClient) => void,
) {
  const { client, requests } = adminRecordingClient(upstream);
  const handlers = new Map<string, (args: never) => Promise<unknown>>();
  const configs = new Map<string, ToolConfig & { title?: string }>();
  const server = {
    registerTool(name: string, cfg: ToolConfig, fn: (args: never) => Promise<unknown>) {
      assert.ok(!configs.has(name), `duplicate tool ${name}`);
      configs.set(name, cfg);
      handlers.set(name, fn);
    },
  };
  register(server as never, client);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const fn = handlers.get(name);
    assert.ok(fn, `missing tool ${name}`);
    const parsed = z.object(configs.get(name)!.inputSchema).parse(args);
    const result = (await fn(parsed as never)) as {
      isError?: boolean;
      content: Array<{ text: string }>;
    };
    const text = result.content[0].text;
    let data: unknown = null;
    if (!result.isError)
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
    return { result, text, data };
  };
  return { client, requests, call, configs, names: [...configs.keys()] };
}

/** An SDK client connected in memory to `buildServer` over a recording client. */
export async function connectServer(upstream: Upstream, opts: { admin?: boolean } = {}) {
  const { client, requests } = adminRecordingClient(upstream);
  const server = buildServer(client, {} as BookService, opts);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const mcp = new Client({ name: "admin-test", version: "0.0.0" });
  await Promise.all([server.connect(serverTransport), mcp.connect(clientTransport)]);
  return {
    mcp,
    requests,
    close: async () => {
      await mcp.close();
      await server.close();
    },
  };
}
// ---- end fork: admin test helpers ----
