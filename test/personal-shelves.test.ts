import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PERSONAL_DESTRUCTIVE_ANNOTATIONS,
  PERSONAL_IDEMPOTENT_WRITE_ANNOTATIONS,
  PERSONAL_OVERWRITE_ANNOTATIONS,
  PERSONAL_READ_ANNOTATIONS,
  PERSONAL_WRITE_ANNOTATIONS,
  definedFields,
} from "../src/personal-common.js";
import { json, personalTools } from "./helpers.js";

/** Synthetic tests for the personal shelf tools (tasks 6.1-6.4 of close-api-gaps). */

test("definedFields drops only undefined fields and keeps null, false and 0", () => {
  const body = definedFields({ a: undefined, b: null, c: false, d: 0, e: "", f: "x" });
  assert.deepEqual(body, { b: null, c: false, d: 0, e: "", f: "x" });
  assert.equal(Object.hasOwn(body, "a"), false);
  assert.deepEqual(definedFields({ a: undefined }), {});
});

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

// ---- 6.2 create / update / delete ----

const RULE = SCOPE.filter;

test("smart-scope writes are labelled WRITE: with the right annotations", () => {
  const h = personalTools(() => json({}));
  const expect = {
    create_smart_scope: PERSONAL_WRITE_ANNOTATIONS,
    update_smart_scope: PERSONAL_OVERWRITE_ANNOTATIONS,
    delete_smart_scope: PERSONAL_DESTRUCTIVE_ANNOTATIONS,
  };
  for (const [name, annotations] of Object.entries(expect)) {
    const cfg = h.configs.get(name)!;
    assert.match(cfg.description!, /^WRITE:/, name);
    assert.deepEqual(cfg.annotations, annotations, name);
    assert.equal(cfg.annotations!.readOnlyHint, false, name);
  }
  assert.equal(h.configs.get("delete_smart_scope")!.annotations!.destructiveHint, true);
});

test("create_smart_scope POSTs only the supplied fields and returns the scope ID", async () => {
  const h = personalTools(() => json({ ...SCOPE, bookCount: 3 }, 201));
  const { result, data } = await h.call("create_smart_scope", {
    name: "Unread SF",
    icon: "  Rocket ",
    filter: RULE,
    defaultSort: [{ field: "title", dir: "asc" }],
    coverAspectRatio: "1/1",
  });
  assert.equal(result.isError, undefined);
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].method, "POST");
  assert.equal(h.requests[0].path, "/smart-scopes");
  assert.deepEqual(h.requests[0].body, {
    name: "Unread SF",
    icon: "Rocket",
    filter: RULE,
    defaultSort: [{ field: "title", dir: "asc" }],
    coverAspectRatio: "1/1",
  });
  assert.equal((data as { scopeId: number }).scopeId, 4);
  assert.equal((data as { httpStatus: number }).httpStatus, 201);
});

test("create_smart_scope sends isPublic and syncToKobo only when given", async () => {
  const h = personalTools(() => json(SCOPE, 201));
  await h.call("create_smart_scope", {
    name: "S",
    icon: "custom:my-icon",
    isPublic: true,
    syncToKobo: false,
  });
  assert.deepEqual(h.requests[0].body, {
    name: "S",
    icon: "custom:my-icon",
    isPublic: true,
    syncToKobo: false,
  });
});

test("create_smart_scope refuses invalid input before sending", async () => {
  const h = personalTools(() => json(SCOPE, 201));
  const bad = [
    // an operator query_books does not accept for the field
    {
      name: "S",
      icon: "Rocket",
      filter: {
        type: "group",
        join: "AND",
        rules: [{ type: "rule", field: "title", operator: "includesAll", value: ["x"] }],
      },
    },
    {
      name: "S",
      icon: "Rocket",
      filter: { type: "rule", field: "title", operator: "eq" },
    },
    {
      name: "S",
      icon: "Rocket",
      defaultSort: [{ field: "collectionOrder", dir: "asc" }],
    },
    { name: "S", icon: "Rocket", defaultSort: [{ field: "nope", dir: "asc" }] },
    { name: "S", icon: "Rocket", coverAspectRatio: "3/4" },
    { name: "S", icon: "   " },
    { name: "S", icon: "x".repeat(101) },
    { name: "S", icon: "custom:Bad_Icon" },
    { name: "   ", icon: "Rocket" },
    { name: "x".repeat(256), icon: "Rocket" },
    { icon: "Rocket" },
    { name: "S" },
  ];
  for (const args of bad)
    await assert.rejects(h.call("create_smart_scope", args), JSON.stringify(args));
  assert.equal(h.requests.length, 0);
});

test("create_smart_scope accepts custom sort fields and custom-field rules", async () => {
  const h = personalTools(() => json(SCOPE, 201));
  const { result } = await h.call("create_smart_scope", {
    name: "S",
    icon: "Rocket",
    filter: {
      type: "group",
      join: "OR",
      rules: [{ type: "rule", field: "custom:12", operator: "isTrue" }],
    },
    defaultSort: [{ field: "custom:12", dir: "desc" }],
  });
  assert.equal(result.isError, undefined);
  assert.equal(h.requests.length, 1);
});

test("create_smart_scope: 504 is unconfirmed, 400 is a plain refusal", async () => {
  const h = personalTools(() => json({ message: "Gateway Timeout" }, 504));
  const { result, text } = await h.call("create_smart_scope", {
    name: "S",
    icon: "Rocket",
  });
  assert.equal(result.isError, true);
  assert.match(text, /Outcome unconfirmed/);
  assert.match(text, /list_smart_scopes/);
  assert.equal(h.requests.length, 1);

  const r = personalTools(() => json({ message: "Invalid filter" }, 400));
  const refused = await r.call("create_smart_scope", { name: "S", icon: "Rocket" });
  assert.equal(refused.result.isError, true);
  assert.match(refused.text, /Invalid filter/);
  assert.doesNotMatch(refused.text, /Outcome unconfirmed/);
  assert.equal(r.requests.length, 1);
});

test("update_smart_scope PATCHes only the supplied fields; filter null clears", async () => {
  const h = personalTools(() => json({ ...SCOPE, filter: null, bookCount: 0 }));
  const { result, data } = await h.call("update_smart_scope", {
    scopeId: 4,
    filter: null,
    syncToKobo: true,
    defaultSort: [],
  });
  assert.equal(result.isError, undefined);
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].method, "PATCH");
  assert.equal(h.requests[0].path, "/smart-scopes/4");
  assert.deepEqual(h.requests[0].body, {
    filter: null,
    syncToKobo: true,
    defaultSort: [],
  });
  assert.equal((data as { scopeId: number }).scopeId, 4);
});

test("update_smart_scope never uses the kobo-sync route", async () => {
  const h = personalTools(() => json(SCOPE));
  await h.call("update_smart_scope", { scopeId: 4, syncToKobo: false });
  assert.deepEqual(
    h.requests.map((r) => `${r.method} ${r.path}`),
    ["PATCH /smart-scopes/4"],
  );
  assert.deepEqual(h.requests[0].body, { syncToKobo: false });
});

test("update_smart_scope refuses an empty update and an invalid rule before sending", async () => {
  const h = personalTools(() => json(SCOPE));
  const empty = await h.call("update_smart_scope", { scopeId: 4 });
  assert.equal(empty.result.isError, true);
  assert.match(empty.text, /at least one/);
  assert.match(empty.text, /No request was sent/);
  await assert.rejects(
    h.call("update_smart_scope", {
      scopeId: 4,
      filter: {
        type: "group",
        join: "XOR",
        rules: [{ type: "rule", field: "title", operator: "eq", value: "x" }],
      },
    }),
  );
  await assert.rejects(
    h.call("update_smart_scope", {
      scopeId: 4,
      filter: { type: "group", join: "AND", rules: [] },
    }),
  );
  assert.equal(h.requests.length, 0);
});

test("update_smart_scope: 502 is unconfirmed, 403 is a plain refusal", async () => {
  const h = personalTools(() => json({ message: "Bad Gateway" }, 502));
  const { text } = await h.call("update_smart_scope", { scopeId: 4, name: "N" });
  assert.match(text, /Outcome unconfirmed/);
  assert.match(text, /get_smart_scope/);
  assert.equal(h.requests.length, 1);

  const r = personalTools(() => json({ message: "Cannot modify this smartScope" }, 403));
  const refused = await r.call("update_smart_scope", { scopeId: 4, name: "N" });
  assert.equal(refused.result.isError, true);
  assert.match(refused.text, /Cannot modify/);
  assert.doesNotMatch(refused.text, /Outcome unconfirmed/);
});

test("delete_smart_scope sends one DELETE without a body", async () => {
  const h = personalTools(() => new Response(null, { status: 204 }));
  const { result, data } = await h.call("delete_smart_scope", { scopeId: 4 });
  assert.equal(result.isError, undefined);
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].method, "DELETE");
  assert.equal(h.requests[0].path, "/smart-scopes/4");
  assert.equal(h.requests[0].body, undefined);
  assert.deepEqual(data, { httpStatus: 204, deleted: true, scopeId: 4 });
});

test("delete_smart_scope: 504 is unconfirmed, 404 is a plain refusal", async () => {
  const h = personalTools(() => json({ message: "Gateway Timeout" }, 504));
  const { text } = await h.call("delete_smart_scope", { scopeId: 4 });
  assert.match(text, /Outcome unconfirmed/);
  assert.equal(h.requests.length, 1);

  const r = personalTools(() => json({ message: "SmartScope not found" }, 404));
  const refused = await r.call("delete_smart_scope", { scopeId: 4 });
  assert.equal(refused.result.isError, true);
  assert.doesNotMatch(refused.text, /Outcome unconfirmed/);
  await assert.rejects(r.call("delete_smart_scope", { scopeId: -1 }));
  assert.equal(r.requests.length, 1);
});

// ---- 6.3 reorder ----

test("reorder tools are idempotent WRITE: tools", () => {
  const h = personalTools(() => json({}));
  for (const name of ["reorder_smart_scopes", "reorder_collections"]) {
    const cfg = h.configs.get(name)!;
    assert.match(cfg.description!, /^WRITE:/, name);
    assert.deepEqual(cfg.annotations, PERSONAL_IDEMPOTENT_WRITE_ANNOTATIONS, name);
  }
});

test("reorder_smart_scopes POSTs { order: [{ id, displayOrder }] }", async () => {
  const h = personalTools(() => new Response(null, { status: 204 }));
  const { result, data } = await h.call("reorder_smart_scopes", {
    order: [
      { scopeId: 4, displayOrder: 0 },
      { scopeId: 2, displayOrder: 1 },
    ],
  });
  assert.equal(result.isError, undefined);
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].method, "POST");
  assert.equal(h.requests[0].path, "/smart-scopes/reorder");
  assert.deepEqual(h.requests[0].body, {
    order: [
      { id: 4, displayOrder: 0 },
      { id: 2, displayOrder: 1 },
    ],
  });
  assert.equal((data as { httpStatus: number }).httpStatus, 204);
});

test("reorder_collections POSTs { order: [{ id, displayOrder }] }", async () => {
  const h = personalTools(() => new Response(null, { status: 204 }));
  const { result } = await h.call("reorder_collections", {
    order: [{ collectionId: 7, displayOrder: 3 }],
  });
  assert.equal(result.isError, undefined);
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].method, "POST");
  assert.equal(h.requests[0].path, "/collections/reorder");
  assert.deepEqual(h.requests[0].body, { order: [{ id: 7, displayOrder: 3 }] });
});

test("reorder tools refuse duplicate IDs and bad entries before sending", async () => {
  const h = personalTools(() => new Response(null, { status: 204 }));
  const dupScopes = await h.call("reorder_smart_scopes", {
    order: [
      { scopeId: 4, displayOrder: 0 },
      { scopeId: 4, displayOrder: 1 },
    ],
  });
  assert.equal(dupScopes.result.isError, true);
  assert.match(dupScopes.text, /repeated: 4/);
  assert.match(dupScopes.text, /No request was sent/);
  const dupCollections = await h.call("reorder_collections", {
    order: [
      { collectionId: 1, displayOrder: 0 },
      { collectionId: 2, displayOrder: 1 },
      { collectionId: 1, displayOrder: 2 },
    ],
  });
  assert.equal(dupCollections.result.isError, true);
  assert.match(dupCollections.text, /repeated: 1/);
  for (const order of [
    [],
    [{ collectionId: 1, displayOrder: -1 }],
    [{ collectionId: 0, displayOrder: 0 }],
    [{ collectionId: 1, displayOrder: 0.5 }],
    [{ id: 1, displayOrder: 0 }],
  ])
    await assert.rejects(h.call("reorder_collections", { order }), JSON.stringify(order));
  assert.equal(h.requests.length, 0);
});

test("reorder_smart_scopes: 504 is unconfirmed; 403 warns of a partial save", async () => {
  const h = personalTools(() => json({ message: "Gateway Timeout" }, 504));
  const { text } = await h.call("reorder_smart_scopes", {
    order: [{ scopeId: 4, displayOrder: 0 }],
  });
  assert.match(text, /Outcome unconfirmed/);
  assert.equal(h.requests.length, 1);

  const r = personalTools(() =>
    json({ message: "Cannot reorder one or more smartScopes" }, 403),
  );
  const refused = await r.call("reorder_smart_scopes", {
    order: [{ scopeId: 4, displayOrder: 0 }],
  });
  assert.equal(refused.result.isError, true);
  assert.match(refused.text, /Cannot reorder/);
  assert.match(refused.text, /not atomic/);
  assert.doesNotMatch(refused.text, /Outcome unconfirmed/);
  assert.equal(r.requests.length, 1);
});

test("reorder_collections: 504 is unconfirmed, 403 is a plain refusal", async () => {
  const h = personalTools(() => json({ message: "Gateway Timeout" }, 504));
  const { text } = await h.call("reorder_collections", {
    order: [{ collectionId: 7, displayOrder: 0 }],
  });
  assert.match(text, /Outcome unconfirmed/);
  assert.match(text, /list_collections/);
  assert.equal(h.requests.length, 1);

  const r = personalTools(() =>
    json({ message: "Cannot reorder one or more collections" }, 403),
  );
  const refused = await r.call("reorder_collections", {
    order: [{ collectionId: 7, displayOrder: 0 }],
  });
  assert.equal(refused.result.isError, true);
  assert.match(refused.text, /Cannot reorder/);
  assert.doesNotMatch(refused.text, /Outcome unconfirmed|not atomic/);
});

// ---- 6.4 get_collection_membership ----

const MEMBERSHIP = [
  { id: 7, userId: 1, name: "Shelf", isOwner: true, bookCount: 5, memberCount: 2 },
  { id: 8, userId: 1, name: "Other", isOwner: true, bookCount: 3, memberCount: 0 },
];

test("get_collection_membership is a read-only tool on the read-safe GET", () => {
  const h = personalTools(() => json([]));
  const cfg = h.configs.get("get_collection_membership")!;
  assert.deepEqual(cfg.annotations, PERSONAL_READ_ANNOTATIONS);
  assert.equal(cfg.annotations!.readOnlyHint, true);
  assert.equal(cfg.annotations!.openWorldHint, false);
  assert.doesNotMatch(cfg.description!, /^WRITE:/);
  assert.match(cfg.description!, /GET \/collections\?bookIds=/);
  assert.doesNotMatch(cfg.description!, /API_KEY_READ_ONLY|POST/);
});

test("get_collection_membership GETs comma-separated de-duplicated bookIds and returns the rows", async () => {
  const h = personalTools(() => json(MEMBERSHIP));
  const { result, data } = await h.call("get_collection_membership", {
    bookIds: [1, 2, 1, 30],
  });
  assert.equal(result.isError, undefined);
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].method, "GET");
  assert.equal(h.requests[0].path, "/collections?bookIds=1,2,30");
  assert.equal(h.requests[0].body, undefined);
  assert.deepEqual(data, { bookIds: [1, 2, 30], collections: MEMBERSHIP });
});

test("get_collection_membership refuses 0 or 51 IDs and non-positive IDs before sending", async () => {
  const h = personalTools(() => json(MEMBERSHIP));
  for (const bookIds of [[], Array.from({ length: 51 }, (_, i) => i + 1), [0], [1.5]])
    await assert.rejects(h.call("get_collection_membership", { bookIds }));
  assert.equal(h.requests.length, 0);
});

test("get_collection_membership retries a 504 once like any GET and reports errors", async () => {
  const h = personalTools(() => json({ message: "Gateway Timeout" }, 504));
  const { result, text } = await h.call("get_collection_membership", { bookIds: [1] });
  assert.equal(result.isError, true);
  assert.doesNotMatch(text, /Outcome unconfirmed/);
  assert.equal(h.requests.length, 2);
  assert.ok(h.requests.every((r) => r.method === "GET"));

  const r = personalTools(() => json({ message: "Bad Request" }, 400));
  const refused = await r.call("get_collection_membership", { bookIds: [1] });
  assert.equal(refused.result.isError, true);
  assert.equal(r.requests.length, 1);
});
