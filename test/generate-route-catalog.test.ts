import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
// Importing the script must not run its CLI entry point (it would exit without arguments).
import { GeneratorError, generateCatalog } from "../scripts/generate-route-catalog.mts";

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURE = join(here, "fixtures", "route-catalog");

const route = (
  entries: ReturnType<typeof generateCatalog>,
  method: string,
  path: string,
) => entries.find((entry) => entry.method === method && entry.path === path);

/** Copies the fixture to a temp dir and adds one extra controller. */
function withExtraController(body: string, run: (root: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), "route-catalog-"));
  try {
    cpSync(FIXTURE, root, { recursive: true });
    writeFileSync(
      join(root, "server", "src", "modules", "bad.controller.ts"),
      body,
      "utf8",
    );
    run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("importing does not run main", () => {
  // Reaching this test at all means the import above did not call process.exit.
  assert.equal(typeof generateCatalog, "function");
});

test("resolves property-access paths from @bookorbit/types", () => {
  const entries = generateCatalog(FIXTURE);
  const overview = route(entries, "GET", "/statistics/library-overview");
  assert.ok(overview, "library-overview resolved through export * and as const");
  assert.equal(overview.handler, "StatsController.overview");
  assert.deepEqual(overview.permissions, ["view_stats"]);
  assert.equal(overview.readKeySafe, false);
  assert.equal(overview.apiKeyForbidden, false);

  const formats = route(entries, "GET", "/statistics/library-formats");
  assert.equal(formats?.apiKeyForbidden, true, "@RequireAppAttest forbids API keys");

  const growth = route(entries, "GET", "/statistics/library-growth");
  assert.ok(growth, "nested X.y.z through a satisfies object");
});

test("resolves imported string constants through export *", () => {
  const entries = generateCatalog(FIXTURE);
  const query = route(entries, "POST", "/statistics/books/query");
  assert.ok(query);
  assert.equal(query.readKeySafe, true);
  assert.equal(query.apiKeyForbidden, false);
});

test("resolves relative imports and local constants with InteractiveOnly/AllowApiKey", () => {
  const entries = generateCatalog(FIXTURE);
  assert.deepEqual(
    entries.map((entry) => `${entry.method} ${entry.path}`),
    [
      "GET /local/:id",
      "GET /local/items",
      "POST /statistics/books/query",
      "GET /statistics/library-formats",
      "GET /statistics/library-growth",
      "GET /statistics/library-overview",
    ],
  );
  assert.equal(route(entries, "GET", "/local/items")?.apiKeyForbidden, false);
  const detail = route(entries, "GET", "/local/:id");
  assert.equal(detail?.apiKeyForbidden, true);
  assert.deepEqual(detail?.permissions, ["manage_app_settings"]);
});

test("is deterministic", () => {
  assert.equal(
    JSON.stringify(generateCatalog(FIXTURE)),
    JSON.stringify(generateCatalog(FIXTURE)),
  );
});

test("fails loudly on unresolvable path expressions", () => {
  withExtraController(
    `import { LIBRARY_STATS_ROUTES } from "@bookorbit/types";
const name = "overview";
@Controller("bad")
export class BadController {
  @Get(LIBRARY_STATS_ROUTES[name])
  bad() {}
}
`,
    (root) => {
      assert.throws(
        () => generateCatalog(root),
        (error: unknown) =>
          error instanceof GeneratorError &&
          error.message.includes("bad.controller.ts") &&
          error.message.includes("LIBRARY_STATS_ROUTES[name]"),
      );
    },
  );
});

test("fails loudly on a missing property", () => {
  withExtraController(
    `import { LIBRARY_STATS_ROUTES } from "@bookorbit/types";
@Controller("bad")
export class BadController {
  @Get(LIBRARY_STATS_ROUTES.missing)
  bad() {}
}
`,
    (root) => {
      assert.throws(
        () => generateCatalog(root),
        (error: unknown) =>
          error instanceof GeneratorError &&
          error.message.includes("bad.controller.ts") &&
          error.message.includes("LIBRARY_STATS_ROUTES.missing"),
      );
    },
  );
});

test("fails loudly on an unknown package import", () => {
  withExtraController(
    `import { ROUTE } from "@bookorbit/other";
@Controller("bad")
export class BadController {
  @Get(ROUTE)
  bad() {}
}
`,
    (root) => {
      assert.throws(
        () => generateCatalog(root),
        (error: unknown) =>
          error instanceof GeneratorError &&
          error.message.includes("bad.controller.ts") &&
          error.message.includes("ROUTE"),
      );
    },
  );
});

test("the CLI still runs when executed directly", () => {
  const out = join(mkdtempSync(join(tmpdir(), "route-catalog-out-")), "routes.json");
  try {
    const log = execFileSync(
      process.execPath,
      [
        "--import",
        "tsx",
        join(here, "..", "scripts", "generate-route-catalog.mts"),
        FIXTURE,
        out,
      ],
      { encoding: "utf8" },
    );
    assert.match(log, /Wrote 6 routes \(2 apiKeyForbidden, 1 readKeySafe\)/);
  } finally {
    rmSync(dirname(out), { recursive: true, force: true });
  }
});
