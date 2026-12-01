import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { readResponseBody, type BookOrbitClient } from "./bookorbit-client.js";
import {
  ADMIN_DESTRUCTIVE_ANNOTATIONS,
  ADMIN_READ_ANNOTATIONS,
  adminWriteGuard,
  okCapped,
} from "./admin-tools.js";
import {
  apiGetInputShape,
  apiWriteInputShape,
  listApiRoutesInputShape,
} from "./admin-schema.js";
import {
  ROUTE_CATALOG_VERSION,
  ROUTE_SEARCH_DEFAULT_LIMIT,
  checkPath,
  searchRoutes,
  type PathCheck,
  type RouteEntry,
} from "./admin-routes.js";
import { fail, guard, type ToolResult } from "./tool-utils.js";

/**
 * Fork: generic API escape hatch tools (task 7.3): list_api_routes, api_get
 * and api_write, guarded by the route catalog and path policy in
 * admin-routes.ts (design decision 9). A refused path never sends a request.
 * Schemas live in the api escape hatch section of admin-schema.ts.
 */

type QueryValue = string | number | boolean;

/** Builds `?a=1&id=1&id=2` with `URLSearchParams`; arrays become repeated keys. */
export function buildQuery(
  query: Record<string, QueryValue | QueryValue[]> = {},
): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    for (const item of Array.isArray(value) ? value : [value])
      params.append(key, String(item));
  }
  const text = params.toString();
  return text ? `?${text}` : "";
}

/** A refusal as a tool error: the reason, then the hint. Nothing was sent. */
function refusal(check: Extract<PathCheck, { ok: false }>): ToolResult {
  return fail(`${check.message}\nHint: ${check.hint}\nNo request was sent.`);
}

/** The catalog entry, as shown in tool output. */
const routeSummary = (route: RouteEntry) => ({
  method: route.method,
  path: route.path,
  handler: route.handler,
  permissions: route.permissions,
  readKeySafe: route.readKeySafe,
});

/** Appends an unknown-route warning to an error result, so it is never lost. */
function withWarning(result: ToolResult, warning: string | undefined): ToolResult {
  const [first, ...rest] = result.content;
  if (!result.isError || !warning || first?.type !== "text") return result;
  return {
    ...result,
    content: [{ type: "text", text: `${first.text}\nWarning: ${warning}` }, ...rest],
  };
}

/** Dedicated tools that cover what a streaming route offers, by path prefix. */
const STREAM_ALTERNATIVES: Array<[prefix: string, hint: string]> = [
  ["/metadata-fetch/", "For external book metadata search use search_requestable_books."],
  [
    "/authors/metadata/",
    "For external author metadata search use search_author_metadata.",
  ],
];

/**
 * An `@Sse` route answers `text/event-stream` and never ends, so reading its body would hang
 * until the client timeout. Cancel the body right away (without awaiting it) and return an error.
 */
function eventStreamRefusal(
  res: Response,
  request: string,
  path: string,
): ToolResult | null {
  const type = res.headers.get("content-type") ?? "";
  if (!/^\s*text\/event-stream\b/i.test(type)) return null;
  void res.body?.cancel().catch(() => {});
  const alternative = STREAM_ALTERNATIVES.find(([prefix]) =>
    path.startsWith(prefix),
  )?.[1];
  return fail(
    `${request} answered with text/event-stream: the route streams server-sent events and is ` +
      "not readable through api_get. The stream was closed without reading it." +
      (alternative ? `\nHint: ${alternative}` : ""),
  );
}

const BODY_HINT =
  "Narrow the request with query parameters (paging, a smaller size or filters) to see the rest.";

export function registerApiAdminTools(server: McpServer, client: BookOrbitClient): void {
  server.registerTool(
    "list_api_routes",
    {
      title: "List BookOrbit API routes",
      annotations: ADMIN_READ_ANNOTATIONS,
      description:
        `Search the committed BookOrbit ${ROUTE_CATALOG_VERSION} API route catalog (no network call) for use with api_get and api_write. ` +
        "Filters: search (case-insensitive substring of path or handler), method, prefix (e.g. /book-dock); " +
        `limit 1-200 (default ${ROUTE_SEARCH_DEFAULT_LIMIT}). Returns { total, routes } where each route has method, path (relative to /api/v1, ` +
        ":param segments), handler, permissions, readKeySafe (a POST api_get may call, with an optional JSON body) and apiKeyForbidden (both request tools refuse it).",
      inputSchema: listApiRoutesInputShape,
    },
    async ({ search, method, prefix, limit }) =>
      guard(async () => {
        const result = searchRoutes({ search, method, prefix, limit });
        return okCapped(
          {
            catalogVersion: ROUTE_CATALOG_VERSION,
            total: result.total,
            returned: result.routes.length,
            routes: result.routes,
          },
          { hint: "Use search, method, prefix or a smaller limit to narrow the list." },
        );
      }),
  );

  server.registerTool(
    "api_get",
    {
      title: "BookOrbit API read",
      annotations: ADMIN_READ_ANNOTATIONS,
      description:
        "Escape hatch: send one read request to any BookOrbit /api/v1 path not covered by a dedicated tool, and return the status and body (capped). " +
        "Sends GET, or a POST only when list_api_routes marks the route readKeySafe, with an optional JSON body (object or array); other POSTs are refused (use api_write), and a body with GET is refused. " +
        "Refuses, without sending, paths with '..', a URL scheme, '//', '\\', '?', '#', /auth routes other than /auth/me, and routes BookOrbit closes to API keys (e.g. /jobs, App Attest routes). " +
        `A path missing from the ${ROUTE_CATALOG_VERSION} catalog is still sent, with a warning. Find paths with list_api_routes; query values go in query (arrays repeat the key). ` +
        "Server-sent event streams (text/event-stream) are closed at once and reported as an error.",
      inputSchema: apiGetInputShape,
    },
    async ({ path, query, method, body }) => {
      const verb = method ?? "GET";
      if (verb === "GET" && body !== undefined) {
        return fail(
          "Refused: a body can only be sent with method POST to a readKeySafe route.\n" +
            "Hint: Put GET parameters in query, or set method: POST for a read-safe query route.\n" +
            "No request was sent.",
        );
      }
      const check = checkPath(verb, path, { readOnly: true });
      if (!check.ok) return refusal(check);
      const target = check.path + buildQuery(query);
      const result = await guard(async () => {
        // checkPath (readOnly) only lets a POST through for a readKeySafe route.
        const res = await client.adminRead(
          target,
          body === undefined ? { method: verb } : { method: verb, body },
        );
        const streaming = eventStreamRefusal(res, `${verb} ${target}`, check.path);
        if (streaming) return streaming;
        return okCapped(
          {
            ...(check.warning ? { warning: check.warning } : {}),
            request: `${verb} ${target}`,
            ...(check.route ? { route: routeSummary(check.route) } : {}),
            httpStatus: res.status,
            body: await readResponseBody(res),
          },
          { hint: BODY_HINT },
        );
      });
      return withWarning(result, check.warning);
    },
  );

  server.registerTool(
    "api_write",
    {
      title: "BookOrbit API write",
      annotations: ADMIN_DESTRUCTIVE_ANNOTATIONS,
      description:
        "WRITE: Escape hatch: send one POST, PUT, PATCH or DELETE to any BookOrbit /api/v1 path not covered by a dedicated tool, with an optional JSON body; returns the status and body (capped). " +
        "Can change or delete any data the API key's permissions allow. Use only on the user's explicit request, after checking the route with list_api_routes and its DTO. " +
        "Refuses, without sending, paths with '..', a URL scheme, '//', '\\', '?', '#', /auth routes, and routes BookOrbit closes to API keys (e.g. /jobs, App Attest routes). " +
        `A path missing from the ${ROUTE_CATALOG_VERSION} catalog is still sent, with a warning. Sent once, never retried; a 5xx or timeout is reported as unconfirmed.`,
      inputSchema: apiWriteInputShape,
    },
    async ({ method, path, query, body }) => {
      const check = checkPath(method, path);
      if (!check.ok) return refusal(check);
      const target = check.path + buildQuery(query);
      const result = await adminWriteGuard(async () => {
        const res = await client.adminWrite(
          target,
          method,
          body,
          `the ${method} ${check.path} request`,
        );
        return okCapped(
          {
            ...(check.warning ? { warning: check.warning } : {}),
            request: `${method} ${target}`,
            ...(check.route ? { route: routeSummary(check.route) } : {}),
            httpStatus: res.httpStatus,
            body: res.body,
          },
          { hint: BODY_HINT },
        );
      }, `read the affected resource with api_get (or a dedicated tool) to see whether ${method} ${check.path} took effect`);
      return withWarning(result, check.warning);
    },
  );
}
