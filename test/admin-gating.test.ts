import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { buildServer, SERVER_INSTRUCTIONS } from "../src/build-server.js";
import { createMcpHttpHandler } from "../src/http-server.js";
import { ADMIN_INSTRUCTIONS } from "../src/admin-tools.js";
import type { BookService } from "../src/book-service.js";
import { registerTools } from "../src/tools.js";
import {
  adminRecordingClient,
  adminTools,
  connectServer,
  json,
  personalTools,
} from "./helpers.js";

/** Upstream v0.4.0 advertises 60 tools (`registerTools`). */
const UPSTREAM_TOOL_COUNT = 60;

/** Always-on fork tools in `registerTools` (BookOrbit v3.11: delete_reading_history_entry). */
const FORK_USER_TOOL_COUNT = 1;
/** `registerTools`: upstream 60 plus the v3.11 write (61); personal tools add 31 (92 admin off, 121 admin on). */
const BASE_TOOL_COUNT = UPSTREAM_TOOL_COUNT + FORK_USER_TOOL_COUNT;

/** Admin tools registered with BOOKORBIT_ADMIN_TOOLS on; CLAUDE.md quotes these counts. */
const ADMIN_TOOL_COUNT = 29;
const ADMIN_WRITE_TOOL_COUNT = 17;

/** Personal tools registered in every configuration; CLAUDE.md quotes these counts. */
const PERSONAL_TOOL_COUNT = 31;
const PERSONAL_WRITE_TOOL_COUNT = 22;

/** The names upstream's `registerTools` registers, without the fork's admin tools. */
function upstreamToolNames(): string[] {
  const names: string[] = [];
  const { client } = adminRecordingClient(() => json({}));
  registerTools(
    { registerTool: (name: string) => void names.push(name) } as never,
    client,
    {} as BookService,
  );
  return names;
}

/** The fork's default-mode personal tools (src/personal-*.ts), registered whatever the admin switch. */
const personalToolNames = (): string[] => personalTools(() => json({})).names;

/** What tools/list advertises with admin off: upstream plus the personal tools. */
const defaultToolNames = (): string[] => [...upstreamToolNames(), ...personalToolNames()];

test("admin off: tools/list is upstream plus personal tools and instructions are unchanged", async (t) => {
  const server = await connectServer(() => json({}));
  t.after(server.close);
  const { tools } = await server.mcp.listTools();
  const names = tools.map((tool) => tool.name);
  assert.equal(upstreamToolNames().length, BASE_TOOL_COUNT);
  assert.equal(names.length, defaultToolNames().length);
  assert.deepEqual([...names].sort(), [...defaultToolNames()].sort());
  assert.equal(server.mcp.getInstructions(), SERVER_INSTRUCTIONS);
  assert.equal(server.requests.length, 0);
});

test("admin off is the default for explicit false too", async (t) => {
  const server = await connectServer(() => json({}), { admin: false });
  t.after(server.close);
  const { tools } = await server.mcp.listTools();
  assert.equal(tools.length, defaultToolNames().length);
  assert.equal(server.mcp.getInstructions(), SERVER_INSTRUCTIONS);
});

test("admin on: upstream and personal tools plus every admin tool, and the instructions addendum", async (t) => {
  const server = await connectServer(() => json({}), { admin: true });
  t.after(server.close);
  const { tools } = await server.mcp.listTools();
  const names = tools.map((tool) => tool.name);
  const adminNames = adminTools(() => json({})).names;
  assert.deepEqual([...names].sort(), [...defaultToolNames(), ...adminNames].sort());
  assert.equal(names.length, defaultToolNames().length + adminNames.length);
  const instructions = server.mcp.getInstructions() ?? "";
  assert.ok(instructions.startsWith(SERVER_INSTRUCTIONS));
  assert.ok(instructions.endsWith(ADMIN_INSTRUCTIONS));
  assert.equal(instructions, `${SERVER_INSTRUCTIONS} ${ADMIN_INSTRUCTIONS}`);
});

// ---- 9.1: protocol-level check over Streamable HTTP with inbound auth ----

const HTTP_AUTH_TOKEN = "0123456789abcdef".repeat(4);

async function listToolsOverHttp(t: TestContext, admin: boolean) {
  const { client, requests } = adminRecordingClient(() => json({}));
  const server = createServer(
    createMcpHttpHandler(() => buildServer(client, {} as BookService, { admin }), {
      authToken: HTTP_AUTH_TOKEN,
    }),
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  const { port } = server.address() as AddressInfo;
  const mcp = new Client({ name: "admin-http-check", version: "1" });
  await mcp.connect(
    new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${HTTP_AUTH_TOKEN}` } },
    }),
  );
  t.after(() => mcp.close());
  const { tools } = await mcp.listTools();
  return { names: tools.map((tool) => tool.name), requests };
}

test("over HTTP with a Bearer token, admin on lists every admin tool", async (t) => {
  const { names, requests } = await listToolsOverHttp(t, true);
  const adminNames = adminTools(() => json({})).names;
  assert.ok(adminNames.length > 0);
  for (const name of adminNames) assert.ok(names.includes(name), `missing ${name}`);
  assert.equal(names.length, defaultToolNames().length + adminNames.length);
  assert.equal(requests.length, 0);
});

test("over HTTP with a Bearer token, admin off lists exactly the upstream and personal tools", async (t) => {
  const { names } = await listToolsOverHttp(t, false);
  assert.equal(names.length, defaultToolNames().length);
  assert.deepEqual([...names].sort(), [...defaultToolNames()].sort());
});

test("admin tool counts by kind (reported for CLAUDE.md)", () => {
  const { names, configs } = adminTools(() => json({}));
  const writes = names.filter((name) =>
    configs.get(name)!.description?.startsWith("WRITE:"),
  );
  assert.equal(names.length, ADMIN_TOOL_COUNT);
  assert.equal(BASE_TOOL_COUNT, 61);
  assert.equal(BASE_TOOL_COUNT + PERSONAL_TOOL_COUNT + ADMIN_TOOL_COUNT, 121);
  assert.equal(writes.length, ADMIN_WRITE_TOOL_COUNT);
});

test("personal tool counts by kind (reported for CLAUDE.md)", () => {
  const { names, configs } = personalTools(() => json({}));
  const writes = names.filter((name) =>
    configs.get(name)!.description?.startsWith("WRITE:"),
  );
  assert.equal(names.length, PERSONAL_TOOL_COUNT);
  assert.equal(writes.length, PERSONAL_WRITE_TOOL_COUNT);
  assert.equal(defaultToolNames().length, BASE_TOOL_COUNT + PERSONAL_TOOL_COUNT);
});

test("personal tools: WRITE label matches readOnlyHint, and no name collides", () => {
  const { names, configs } = personalTools(() => json({}));
  for (const name of names) {
    const { description, annotations } = configs.get(name)!;
    const write = description?.startsWith("WRITE:") ?? false;
    assert.equal(annotations?.readOnlyHint, !write, name);
    assert.equal(annotations?.openWorldHint, false, name);
  }
  const all = [...defaultToolNames(), ...adminTools(() => json({})).names];
  assert.equal(new Set(all).size, all.length);
});
