import { test } from "node:test";
import assert from "node:assert/strict";
import { PERSONAL_READ_ANNOTATIONS } from "../src/personal-tools.js";
import { json, personalTools } from "./helpers.js";

/** Synthetic tests for the personal shelf tools (tasks 6.1-6.4 of close-api-gaps). */

const SCOPE = {
  id: 4,
  userId: 1,
  name: "Unread SF",
  icon: "Rocket",
  filter: {
    type: "group",
    join: "AND",
    rules: [{ type: "rule", field: "genre", operator: "includesAny", value: ["SF"] }],
  },
  defaultSort: [{ field: "addedAt", dir: "desc" }],
  isPublic: false,
  coverAspectRatio: "2/3",
  syncToKobo: false,
  displayOrder: 0,
  isOwner: true,
  koboSyncEnabled: false,
};

// ---- 6.1 get_smart_scope ----

test("get_smart_scope reads GET /smart-scopes/{id} with read-only annotations", async () => {
  const h = personalTools(() => json(SCOPE));
  const cfg = h.configs.get("get_smart_scope")!;
  assert.deepEqual(cfg.annotations, PERSONAL_READ_ANNOTATIONS);
  assert.equal(cfg.annotations!.readOnlyHint, true);
  assert.doesNotMatch(cfg.description!, /^WRITE:/);
  const { result, data } = await h.call("get_smart_scope", { scopeId: 4 });
  assert.equal(result.isError, undefined);
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].method, "GET");
  assert.equal(h.requests[0].path, "/smart-scopes/4");
  assert.equal(h.requests[0].body, undefined);
  const scope = (data as { scope: typeof SCOPE }).scope;
  assert.deepEqual(scope.filter, SCOPE.filter);
  assert.deepEqual(scope.defaultSort, SCOPE.defaultSort);
});

test("get_smart_scope refuses a non-positive ID before sending", async () => {
  const h = personalTools(() => json(SCOPE));
  await assert.rejects(h.call("get_smart_scope", { scopeId: 0 }));
  assert.equal(h.requests.length, 0);
});

test("get_smart_scope reports a 403 as an error", async () => {
  const h = personalTools(() => json({ message: "No access to this smartScope" }, 403));
  const { result, text } = await h.call("get_smart_scope", { scopeId: 9 });
  assert.equal(result.isError, true);
  assert.match(text, /No access/);
});
