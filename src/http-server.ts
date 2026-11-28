// ---- fork: inbound auth ----
import { createHash, timingSafeEqual } from "node:crypto";
// ---- end fork: inbound auth ----
import type { IncomingMessage, ServerResponse } from "node:http";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
// ---- fork: inbound auth ----
import type { OAuthServer } from "./oauth.js";
// ---- end fork: inbound auth ----

/** Largest accepted POST /mcp body. */
export const MAX_BODY_BYTES = 4 * 1024 * 1024;
/** How long an oversized upload may keep streaming after its 413. */
const DRAIN_AFTER_413_MS = 5_000;

export class BodyTooLargeError extends Error {}

function sendJson(res: ServerResponse, status: number, body: unknown, extra = {}): void {
  if (res.headersSent) {
    res.end();
    return;
  }
  res.writeHead(status, { "content-type": "application/json", ...extra });
  res.end(JSON.stringify(body));
}

function rpcError(res: ServerResponse, status: number, code: number, message: string) {
  sendJson(res, status, { jsonrpc: "2.0", error: { code, message }, id: null });
}

export function readBody(req: IncomingMessage, limit: number): Promise<string> {
  const declared = Number(req.headers["content-length"]);
  if (Number.isFinite(declared) && declared > limit) {
    req.resume();
    return Promise.reject(new BodyTooLargeError());
  }
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let tooLarge = false;
    req.on("data", (chunk: Buffer) => {
      if (tooLarge) return;
      size += chunk.length;
      if (size > limit) {
        tooLarge = true;
        chunks.length = 0;
        reject(new BodyTooLargeError());
        return; // keep draining so the client can read the 413
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!tooLarge) resolve(Buffer.concat(chunks).toString("utf8"));
    });
    req.on("error", reject);
  });
}

/** Resolve when `req` has been fully read, or after `ms`, whichever is first. */
function drainFor(req: IncomingMessage, ms: number): Promise<void> {
  if (req.readableEnded) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref();
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    req.once("end", done);
    req.once("error", done);
    req.once("close", done);
    req.resume();
  });
}

// ---- fork: inbound auth ----
export interface McpHttpHandlerOptions {
  /** Shared secret required on `/mcp` (Bearer header or `/mcp/<token>`); unset leaves `/mcp` open. */
  authToken?: string;
  /** OAuth server: serves `/.well-known/*` and `/oauth/*`; its access tokens are accepted on `/mcp`. */
  oauth?: OAuthServer;
  /** Accept `/mcp/<token>` for header-less clients (default true); false makes every `/mcp/*` a 404. */
  pathToken?: boolean;
}

function sha256(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/** Constant-time match: both sides are sha256 digests, so lengths are always equal. */
function matchesToken(candidate: string | undefined, expected: Buffer): boolean {
  if (candidate === undefined) return false;
  return timingSafeEqual(sha256(candidate), expected);
}

/** The credential from `Authorization: Bearer <value>`; the scheme is case-insensitive. */
function bearerValue(req: IncomingMessage): string | undefined {
  const header = req.headers.authorization;
  if (!header) return undefined;
  return /^bearer (.+)$/i.exec(header)?.[1];
}

/** 401 without reading the body: the upload is drained, never buffered or parsed. */
function unauthorized(
  req: IncomingMessage,
  res: ServerResponse,
  oauth: OAuthServer | undefined,
): void {
  req.resume();
  res.setHeader("www-authenticate", oauth?.wwwAuthenticate ?? "Bearer");
  rpcError(res, 401, -32001, "Unauthorized: authentication is required.");
}
// ---- end fork: inbound auth ----

/**
 * Stateless MCP Streamable HTTP handler. Every POST /mcp gets a fresh server
 * from `build()` and its own transport, both closed with the response.
 *
 * With `authToken`, `/mcp` requires `Authorization: Bearer <token>`, and
 * `/mcp/<token>` is accepted as an authenticated `/mcp` for header-less
 * clients (unless `pathToken` is false, which makes every `/mcp/*` a 404).
 * `/health` stays open. With `oauth`, `/.well-known/*` and `/oauth/*` are
 * served by it and its access tokens are accepted as Bearer credentials.
 * The token is never logged or echoed.
 */
export function createMcpHttpHandler(
  build: () => McpServer,
  options: McpHttpHandlerOptions = {},
): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  // ---- fork: inbound auth ----
  const tokenDigest = options.authToken ? sha256(options.authToken) : undefined;
  const { oauth } = options;
  const pathToken = options.pathToken !== false;
  // ---- end fork: inbound auth ----
  return async (req, res) => {
    const path = new URL(req.url ?? "/", "http://localhost").pathname;

    if (path === "/health") {
      if (req.method !== "GET" && req.method !== "HEAD") {
        sendJson(res, 405, { ok: false }, { allow: "GET, HEAD" });
        return;
      }
      sendJson(res, 200, { ok: true });
      return;
    }

    // ---- fork: inbound auth ----
    if (oauth && (path.startsWith("/.well-known/") || path.startsWith("/oauth/"))) {
      await oauth.handle(req, res, path);
      return;
    }
    if (tokenDigest && pathToken && path.startsWith("/mcp/")) {
      // One segment equal to the token; any other /mcp/* is 401, so the
      // response never reveals which paths exist.
      if (!matchesToken(path.slice("/mcp/".length), tokenDigest)) {
        unauthorized(req, res, oauth);
        return;
      }
    } else if (path !== "/mcp") {
      sendJson(res, 404, { error: "Not found" });
      return;
    } else if (tokenDigest) {
      const bearer = bearerValue(req);
      if (!matchesToken(bearer, tokenDigest) && !oauth?.verifyAccessToken(bearer)) {
        unauthorized(req, res, oauth);
        return;
      }
    }
    // ---- end fork: inbound auth ----

    if (req.method !== "POST") {
      res.setHeader("allow", "POST");
      rpcError(res, 405, -32000, "Method not allowed.");
      return;
    }

    let parsed: unknown;
    try {
      const raw = await readBody(req, MAX_BODY_BYTES);
      parsed = JSON.parse(raw);
    } catch (error) {
      if (error instanceof BodyTooLargeError) {
        // Answer once the upload has drained (so the client can read the 413),
        // or after a deadline; then close the socket so an endless upload
        // can't hold it open.
        await drainFor(req, DRAIN_AFTER_413_MS);
        res.setHeader("connection", "close");
        res.on("finish", () => req.destroy());
        rpcError(res, 413, -32600, `Request body exceeds ${MAX_BODY_BYTES} bytes.`);
      } else if (error instanceof SyntaxError) {
        rpcError(res, 400, -32700, "Parse error: invalid JSON.");
      } else {
        rpcError(res, 400, -32600, "Could not read request body.");
      }
      return;
    }

    try {
      const server = build();
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      res.on("close", () => {
        transport.close().catch(() => {});
        server.close().catch(() => {});
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, parsed);
    } catch (error) {
      console.error(`MCP HTTP request failed: ${(error as Error).message}`);
      rpcError(res, 500, -32603, "Internal server error.");
    }
  };
}
