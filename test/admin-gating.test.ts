import { test } from "node:test";
import assert from "node:assert/strict";
import { SERVER_INSTRUCTIONS } from "../src/build-server.js";
import { ADMIN_INSTRUCTIONS } from "../src/admin-tools.js";
import type { BookService } from "../src/book-service.js";
import { registerTools } from "../src/tools.js";
import { adminRecordingClient, adminTools, connectServer, json } from "./helpers.js";

/** Upstream v0.4.0 advertises 60 tools. */
const UPSTREAM_TOOL_COUNT = 60;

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

test("admin off: tools/list equals the upstream set and instructions are unchanged", async (t) => {
  const server = await connectServer(() => json({}));
  t.after(server.close);
  const { tools } = await server.mcp.listTools();
  const names = tools.map((tool) => tool.name);
  assert.equal(names.length, UPSTREAM_TOOL_COUNT);
  assert.deepEqual([...names].sort(), [...upstreamToolNames()].sort());
  assert.equal(server.mcp.getInstructions(), SERVER_INSTRUCTIONS);
  assert.equal(server.requests.length, 0);
});

test("admin off is the default for explicit false too", async (t) => {
  const server = await connectServer(() => json({}), { admin: false });
  t.after(server.close);
  const { tools } = await server.mcp.listTools();
  assert.equal(tools.length, UPSTREAM_TOOL_COUNT);
  assert.equal(server.mcp.getInstructions(), SERVER_INSTRUCTIONS);
});

test("admin on: upstream tools plus every admin tool, and the instructions addendum", async (t) => {
  const server = await connectServer(() => json({}), { admin: true });
  t.after(server.close);
  const { tools } = await server.mcp.listTools();
  const names = tools.map((tool) => tool.name);
  const adminNames = adminTools(() => json({})).names;
  assert.deepEqual([...names].sort(), [...upstreamToolNames(), ...adminNames].sort());
  assert.equal(names.length, UPSTREAM_TOOL_COUNT + adminNames.length);
  const instructions = server.mcp.getInstructions() ?? "";
  assert.ok(instructions.startsWith(SERVER_INSTRUCTIONS));
  assert.ok(instructions.endsWith(ADMIN_INSTRUCTIONS));
  assert.equal(instructions, `${SERVER_INSTRUCTIONS} ${ADMIN_INSTRUCTIONS}`);
});
