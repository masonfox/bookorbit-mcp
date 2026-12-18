import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ROUTE_CATALOG,
  ROUTE_CATALOG_VERSION,
  checkPath,
  findRoute,
  matchRoutes,
  matchRoutesIn,
  searchRoutes,
  type PathCheck,
} from "../src/admin-routes.js";

const entry = (method: string, path: string) =>
  ROUTE_CATALOG.find((route) => route.method === method && route.path === path);

function refused(check: PathCheck) {
  assert.equal(check.ok, false, `expected a refusal, got ${JSON.stringify(check)}`);
  return check as Extract<PathCheck, { ok: false }>;
}

function allowed(check: PathCheck) {
  assert.equal(
    check.ok,
    true,
    `expected the path to be allowed, got ${JSON.stringify(check)}`,
  );
  return check as Extract<PathCheck, { ok: true }>;
}

test("catalog holds 1021 entries with all six fields", () => {
  assert.equal(ROUTE_CATALOG.length, 1021);
  for (const route of ROUTE_CATALOG) {
    assert.deepEqual(Object.keys(route), [
      "method",
      "path",
      "handler",
      "permissions",
      "readKeySafe",
      "apiKeyForbidden",
    ]);
    assert.match(route.method, /^(GET|POST|PUT|PATCH|DELETE|ALL)$/);
    assert.match(route.path, /^\//);
    assert.doesNotMatch(route.path, /^\/api\/v1/);
    assert.ok(Array.isArray(route.permissions));
    assert.equal(typeof route.readKeySafe, "boolean");
    assert.equal(typeof route.apiKeyForbidden, "boolean");
  }
  assert.ok(!ROUTE_CATALOG.some((route) => route.path.startsWith("/kobo/:deviceToken")));
});

test("catalog is the v3.13.0 one", () => {
  assert.equal(ROUTE_CATALOG_VERSION, "v3.13.0");
  assert.equal(ROUTE_CATALOG.filter((route) => route.apiKeyForbidden).length, 126);
  assert.equal(ROUTE_CATALOG.filter((route) => route.readKeySafe).length, 25);
  assert.ok(
    entry("GET", "/statistics/library-overview"),
    "library-overview card present",
  );
  assert.equal(entry("GET", "/statistics/summary"), undefined, "summary removed");
  assert.equal(entry("POST", "/statistics/books/query")?.readKeySafe, true);
  // Story guides and AI jobs are interactive-only in v3.13.0 (API keys refused).
  assert.equal(entry("GET", "/books/:bookId/story-guide")?.apiKeyForbidden, true);
  assert.equal(entry("GET", "/ai/jobs")?.apiKeyForbidden, true);
});

test("catalog includes the four @Sse routes as GET", () => {
  const sse = [
    ["/metadata-fetch/stream", "MetadataFetchController.stream", []],
    ["/authors/metadata/stream", "AuthorsController.streamMetadata", []],
    [
      "/hardcover/sync/stream",
      "HardcoverController.getSyncStatusStream",
      ["hardcover_sync"],
    ],
    [
      "/storygraph/sync/stream",
      "StorygraphController.getSyncStatusStream",
      ["storygraph_sync"],
    ],
  ] as const;
  for (const [path, handler, permissions] of sse) {
    const route = entry("GET", path);
    assert.ok(route, path);
    assert.equal(route.handler, handler);
    assert.deepEqual(route.permissions, permissions);
    assert.equal(route.apiKeyForbidden, false);
  }
  assert.equal(
    searchRoutes({ search: "/metadata-fetch/stream" }).routes[0]?.method,
    "GET",
  );
});

test("catalog records the v3.10.0 policy flags", () => {
  assert.equal(entry("GET", "/jobs")?.apiKeyForbidden, true);
  assert.equal(entry("POST", "/books/query")?.readKeySafe, true);
  // AllowApiKey on an InteractiveOnly controller.
  assert.equal(entry("GET", "/auth/me")?.apiKeyForbidden, false);
  // RequireAppAttest.
  assert.equal(entry("GET", "/smart-scopes/:id/books")?.apiKeyForbidden, true);
  // Inherited handlers from the taxonomy base controller.
  assert.equal(entry("POST", "/genres/:id/books/query")?.readKeySafe, true);
  assert.equal(entry("POST", "/tags/:id/books/query")?.readKeySafe, true);
  assert.deepEqual(entry("POST", "/book-dock/finalize/preview")?.permissions, [
    "book_dock_access",
    "library_upload",
  ]);
});

test("findRoute matches :param segments and prefers literal segments", () => {
  assert.equal(findRoute("GET", "/books/42")?.path, "/books/:id");
  assert.equal(findRoute("get", "/books/42/")?.path, "/books/:id");
  assert.equal(findRoute("POST", "/books/query")?.path, "/books/query");
  assert.equal(findRoute("GET", "/libraries/2")?.path, "/libraries/:id");
  assert.equal(findRoute("GET", "/does-not-exist"), undefined);
  assert.equal(findRoute("DELETE", "/books/query"), undefined);
  assert.ok(
    matchRoutes("GET", "/BOOKS/42").length > 0,
    "literal segments are case-insensitive",
  );
});

test("a trailing * matches one or more remaining segments", () => {
  assert.equal(
    findRoute("GET", "/epub/42/file/OEBPS/ch1.xhtml")?.path,
    "/epub/:bookId/file/*",
  );
  assert.equal(findRoute("GET", "/epub/42/file/ch1.xhtml")?.path, "/epub/:bookId/file/*");
  assert.equal(
    findRoute("GET", "/epub/42/media-overlay/file/OEBPS/smil/ch1.smil")?.path,
    "/epub/:bookId/media-overlay/file/*",
  );
  // The wildcard needs at least one segment.
  assert.ok(
    !matchRoutes("GET", "/epub/42/file").some((r) => r.path === "/epub/:bookId/file/*"),
  );
  assert.ok(
    !matchRoutes("GET", "/epub/42/file/").some((r) => r.path === "/epub/:bookId/file/*"),
  );
  const check = allowed(checkPath("GET", "/epub/42/file/OEBPS/ch1.xhtml"));
  assert.equal(check.route?.path, "/epub/:bookId/file/*");
  assert.equal(check.warning, undefined);
});

test("a trailing * ranks below literal and :param segments", () => {
  const route = (path: string) => ({
    method: "GET",
    path,
    handler: `Synthetic.${path}`,
    permissions: [],
    readKeySafe: false,
    apiKeyForbidden: false,
  });
  const synthetic = [
    route("/files/*"),
    route("/files/:name"),
    route("/files/readme"),
    route("/files/:name/*"),
  ];
  const order = (path: string) =>
    matchRoutesIn(synthetic, "GET", path).map((r) => r.path);
  assert.deepEqual(order("/files/readme"), ["/files/readme", "/files/:name", "/files/*"]);
  assert.deepEqual(order("/files/a/b"), ["/files/:name/*", "/files/*"]);
  assert.deepEqual(order("/files"), []);
});

test("checkPath allows a catalogued param route without a warning", () => {
  const check = allowed(checkPath("GET", "/books/42"));
  assert.equal(check.path, "/books/42");
  assert.equal(check.route?.path, "/books/:id");
  assert.equal(check.warning, undefined);
});

test("checkPath normalizes an /api/v1 prefix and a trailing slash", () => {
  const check = allowed(checkPath("GET", " /api/v1/books/42/ "));
  assert.equal(check.path, "/books/42");
  assert.equal(check.route?.path, "/books/:id");
});

test("checkPath refuses unsafe path syntax", () => {
  for (const path of [
    "/books/../api-keys",
    "..",
    "https://evil.example/x",
    "http:/x",
    "//evil.example/x",
    "/books//42",
    "/books\\42",
    "/books/42?x=1",
    "/books/42#frag",
    "/books/%2e%2e/api-keys",
    "/books%2F42",
    "/books/4 2",
    "books/42",
    "",
  ]) {
    const check = refused(checkPath("GET", path));
    assert.equal(check.reason, "unsafe-path", path);
    assert.match(check.hint, /starts with '\/'/);
  }
});

test("checkPath refuses a lone '.' segment, which fetch would remove before sending", () => {
  for (const path of ["/./auth/sessions", "/.", "/books/./42", "/books/.", "/books/./"]) {
    const check = refused(checkPath("GET", path));
    assert.equal(check.reason, "unsafe-path", path);
    assert.match(check.message, /'\.' segment/, path);
  }
  assert.equal(checkPath("GET", "/files/.hidden").ok, true);
});

test("an allowed path is sent exactly as checked", () => {
  for (const raw of [
    "/books/42",
    "/files/.hidden",
    "/epub/42/file/OEBPS/ch1.xhtml",
    "/does-not-exist/9",
    "/api/v1/libraries/2/",
  ]) {
    const check = allowed(checkPath("GET", raw));
    assert.equal(new URL(check.path, "https://x.invalid").pathname, check.path, raw);
  }
});

test("checkPath refuses /auth routes except GET /auth/me", () => {
  for (const [method, path] of [
    ["POST", "/auth/logout"],
    ["GET", "/auth"],
    ["POST", "/auth/me"],
    ["GET", "/Auth/sessions"],
    ["GET", "/api/v1/auth/oidc/config"],
  ]) {
    const check = refused(checkPath(method, path));
    assert.equal(check.reason, "auth-route", `${method} ${path}`);
    assert.match(check.hint, /GET \/auth\/me/);
  }
  const me = allowed(checkPath("GET", "/auth/me"));
  assert.equal(me.route?.handler, "AuthController.me");
  assert.equal(me.warning, undefined);
  // /authors is not an auth route.
  assert.equal(checkPath("GET", "/authors").ok, true);
});

test("checkPath refuses interactive-only routes with a hint", () => {
  const jobs = refused(checkPath("GET", "/jobs"));
  assert.equal(jobs.reason, "api-key-forbidden");
  assert.match(jobs.message, /refuses API keys/);
  assert.match(jobs.hint, /Jobs page/);
  assert.equal(jobs.route?.path, "/jobs");

  const keys = refused(checkPath("GET", "/api-keys"));
  assert.equal(keys.reason, "api-key-forbidden");
  assert.match(keys.hint, /API keys/);
});

test("checkPath refuses App Attest routes with a hint", () => {
  const check = refused(checkPath("GET", "/smart-scopes/7/books"));
  assert.equal(check.reason, "api-key-forbidden");
  assert.equal(check.route?.path, "/smart-scopes/:id/books");
  assert.match(check.hint, /App Attest/);
});

test("checkPath allows unknown routes with a not-in-catalog warning", () => {
  const check = allowed(checkPath("GET", "/does-not-exist"));
  assert.equal(check.path, "/does-not-exist");
  assert.equal(check.route, undefined);
  assert.match(check.warning ?? "", /not found in the BookOrbit v3.13.0 route catalog/);

  const write = allowed(checkPath("PUT", "/does-not-exist/9"));
  assert.match(write.warning ?? "", /PUT \/does-not-exist\/9/);
});

test("readOnly allows GET and read-safe POST, refuses other writes", () => {
  assert.equal(
    allowed(checkPath("POST", "/books/query", { readOnly: true })).route?.readKeySafe,
    true,
  );
  assert.equal(
    allowed(checkPath("GET", "/libraries/2", { readOnly: true })).warning,
    undefined,
  );

  const unsafe = refused(
    checkPath("POST", "/books/bulk-edit-metadata", { readOnly: true }),
  );
  assert.equal(unsafe.reason, "not-read-safe");
  assert.match(unsafe.hint, /api_write/);

  assert.equal(
    refused(checkPath("POST", "/nope", { readOnly: true })).reason,
    "not-read-safe",
  );
  assert.equal(
    refused(checkPath("DELETE", "/books/42", { readOnly: true })).reason,
    "not-read-safe",
  );
  // Without readOnly the same POST is allowed (api_write).
  assert.equal(checkPath("POST", "/books/bulk-edit-metadata").ok, true);
});

test("searchRoutes filters by prefix, method and search with total and limit", () => {
  const dock = searchRoutes({ prefix: "/book-dock", method: "post" });
  assert.ok(dock.total > 0);
  assert.equal(dock.routes.length, Math.min(dock.total, 50));
  for (const route of dock.routes) {
    assert.equal(route.method, "POST");
    assert.ok(route.path.startsWith("/book-dock"));
  }

  const byHandler = searchRoutes({ search: "bookdockcontroller.previewfinalize" });
  assert.deepEqual(
    byHandler.routes.map((route) => `${route.method} ${route.path}`),
    ["POST /book-dock/finalize/preview"],
  );

  const all = searchRoutes();
  assert.equal(all.total, ROUTE_CATALOG.length);
  assert.equal(all.routes.length, 50);
  assert.equal(searchRoutes({ limit: 1000 }).routes.length, 200);
  assert.equal(searchRoutes({ limit: 0 }).routes.length, 1);
  assert.equal(searchRoutes({ search: "zz-no-such-route" }).total, 0);
});
