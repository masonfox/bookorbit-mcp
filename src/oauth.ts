// Fork file (masonfox/bookorbit-mcp): a minimal, stateless OAuth 2.1
// authorization server for HTTP mode, so header-less clients such as Claude
// custom connectors can authenticate without a secret in the URL.
//
// Clients, codes and tokens are HMAC-signed values keyed from MCP_AUTH_TOKEN:
// no store is needed, they survive restarts, and rotating the token revokes
// everything. Nothing here logs or echoes a secret, code, token or verifier.

import {
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { BodyTooLargeError, readBody } from "./http-server.js";

/** Largest accepted body for `/oauth/*`. */
export const OAUTH_MAX_BODY_BYTES = 64 * 1024;
/** Authorization code lifetime, in seconds. */
export const CODE_TTL_SECONDS = 2 * 60;
/** Access token lifetime, in seconds. */
export const ACCESS_TTL_SECONDS = 60 * 60;
/** Refresh token lifetime, in seconds; each refresh issues a new one. */
export const REFRESH_TTL_SECONDS = 30 * 24 * 60 * 60;
/** Failed consent submissions allowed per window before answering 429. */
export const CONSENT_MAX_FAILURES = 5;
/** Consent failure window, in milliseconds. */
export const CONSENT_WINDOW_MS = 15 * 60 * 1000;

const FORMAT_VERSION = "bo1";
const HKDF_SALT = "bookorbit-mcp-oauth";
const MAX_CLIENT_NAME = 100;
const MAX_REDIRECT_URIS = 10;
const PKCE_CHALLENGE = /^[A-Za-z0-9_-]{43}$/;
const PKCE_VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;

export type TokenKind = "client" | "code" | "access" | "refresh";
export type Claims = Record<string, unknown>;

// ---- signing ----

export interface Signer {
  /** `bo1.<kind>.<base64url JSON claims>.<base64url HMAC-SHA256>`. */
  sign(kind: TokenKind, claims: Claims): string;
  /**
   * The claims if the MAC (checked first, in constant time) and kind match and
   * any numeric `exp` (seconds) is not before `nowSeconds`; otherwise undefined.
   */
  verify(kind: TokenKind, value: string, nowSeconds: number): Claims | undefined;
}

/** Per-kind HKDF-SHA256 keys from `secret`, so one kind never verifies as another. */
export function createSigner(secret: string): Signer {
  const keys = new Map<string, Buffer>();
  const keyFor = (kind: string) => {
    let key = keys.get(kind);
    if (!key) {
      key = Buffer.from(hkdfSync("sha256", secret, HKDF_SALT, kind, 32));
      keys.set(kind, key);
    }
    return key;
  };
  const mac = (kind: string, payload: string) =>
    createHmac("sha256", keyFor(kind)).update(payload, "utf8").digest();

  return {
    sign(kind, claims) {
      const body = Buffer.from(JSON.stringify(claims), "utf8").toString("base64url");
      const payload = `${FORMAT_VERSION}.${kind}.${body}`;
      return `${payload}.${mac(kind, payload).toString("base64url")}`;
    },
    verify(kind, value, nowSeconds) {
      if (typeof value !== "string" || value.length > 8192) return undefined;
      const parts = value.split(".");
      if (parts.length !== 4) return undefined;
      const [version, valueKind, body, signature] = parts;
      if (version !== FORMAT_VERSION || valueKind !== kind) return undefined;
      const given = Buffer.from(signature, "base64url");
      const expected = mac(kind, `${version}.${valueKind}.${body}`);
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
        return undefined;
      }
      let claims: unknown;
      try {
        claims = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
      } catch {
        return undefined;
      }
      if (!claims || typeof claims !== "object" || Array.isArray(claims))
        return undefined;
      const exp = (claims as Claims).exp;
      if (exp !== undefined && (typeof exp !== "number" || nowSeconds > exp))
        return undefined;
      return claims as Claims;
    },
  };
}

// ---- server ----

export interface OAuthServerOptions {
  /** External origin without a trailing slash, e.g. `https://mcp.example.com`. */
  publicUrl: string;
  /** `MCP_AUTH_TOKEN`: the signing secret and the consent password. */
  secret: string;
  /** Redirect URIs clients may register. */
  redirectUris: readonly string[];
  /** Clock in milliseconds; injectable for expiry tests. */
  now?: () => number;
}

export interface OAuthServer {
  /** Serve a `/.well-known/*` or `/oauth/*` request (404 for unknown paths). */
  handle(req: IncomingMessage, res: ServerResponse, path: string): Promise<void>;
  /** Whether `value` is a current access token for this resource. */
  verifyAccessToken(value: string | undefined): boolean;
  /** `WWW-Authenticate` value for 401s on `/mcp`. */
  readonly wwwAuthenticate: string;
}

const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "authorization, content-type, mcp-protocol-version",
  "access-control-max-age": "86400",
};

const NO_STORE = { "cache-control": "no-store", pragma: "no-cache" };

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(JSON.stringify(body));
}

function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (ch) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        ch
      ] as string,
  );
}

function sha256Digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/** Short, stable client reference carried in codes and tokens. */
function clientRef(clientId: string): string {
  return sha256Digest(clientId).subarray(0, 16).toString("base64url");
}

/** Validated authorization request parameters. */
interface AuthorizeRequest {
  clientId: string;
  clientName: string;
  redirectUri: string;
  codeChallenge: string;
  state?: string;
  resource?: string;
  scope?: string;
}

type AuthorizeCheck =
  | { kind: "page"; status: number; message: string }
  | { kind: "redirect"; redirectUri: string; error: string; state?: string }
  | { kind: "ok"; request: AuthorizeRequest };

class OAuthError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly description: string,
  ) {
    super(code);
  }
}

export function createOAuthServer(options: OAuthServerOptions): OAuthServer {
  const publicUrl = options.publicUrl.replace(/\/$/, "");
  const resource = `${publicUrl}/mcp`;
  const resourceMetadataUrl = `${publicUrl}/.well-known/oauth-protected-resource/mcp`;
  const allowlist = new Set(options.redirectUris);
  const signer = createSigner(options.secret);
  const secretDigest = sha256Digest(options.secret);
  const now = options.now ?? Date.now;
  const nowSeconds = () => Math.floor(now() / 1000);
  /** Exchanged authorization code IDs and their expiry (seconds). */
  const usedCodes = new Map<string, number>();
  /** Timestamps (ms) of failed consent submissions. */
  let failures: number[] = [];

  const protectedResourceMetadata = {
    resource,
    authorization_servers: [publicUrl],
    bearer_methods_supported: ["header"],
  };
  const authorizationServerMetadata = {
    issuer: publicUrl,
    authorization_endpoint: `${publicUrl}/oauth/authorize`,
    token_endpoint: `${publicUrl}/oauth/token`,
    registration_endpoint: `${publicUrl}/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
  };

  function lockedOut(): boolean {
    const cutoff = now() - CONSENT_WINDOW_MS;
    failures = failures.filter((at) => at > cutoff);
    return failures.length >= CONSENT_MAX_FAILURES;
  }

  function markCodeUsed(jti: string, exp: number): boolean {
    const current = nowSeconds();
    for (const [id, expiry] of usedCodes) if (expiry < current) usedCodes.delete(id);
    if (usedCodes.has(jti)) return false;
    usedCodes.set(jti, exp);
    return true;
  }

  function verifyClient(clientId: string | undefined) {
    if (!clientId) return undefined;
    const claims = signer.verify("client", clientId, nowSeconds());
    if (!claims || !Array.isArray(claims.redirect_uris)) return undefined;
    return {
      redirectUris: claims.redirect_uris.filter(
        (u): u is string => typeof u === "string",
      ),
      clientName: typeof claims.client_name === "string" ? claims.client_name : "",
    };
  }

  function issueTokens(cid: string) {
    const current = nowSeconds();
    return {
      access_token: signer.sign("access", {
        cid,
        aud: resource,
        exp: current + ACCESS_TTL_SECONDS,
      }),
      token_type: "Bearer",
      expires_in: ACCESS_TTL_SECONDS,
      refresh_token: signer.sign("refresh", {
        cid,
        aud: resource,
        exp: current + REFRESH_TTL_SECONDS,
        jti: randomBytes(16).toString("base64url"),
      }),
    };
  }

  /** Validate in spec order: client and redirect URI before anything that redirects. */
  function checkAuthorize(params: URLSearchParams): AuthorizeCheck {
    const clientId = params.get("client_id") ?? undefined;
    const client = verifyClient(clientId);
    if (!client || !clientId) {
      return { kind: "page", status: 400, message: "Unknown or invalid client." };
    }
    const redirectUri = params.get("redirect_uri") ?? "";
    if (!client.redirectUris.includes(redirectUri) || !allowlist.has(redirectUri)) {
      return {
        kind: "page",
        status: 400,
        message: "The redirect URI is not registered for this client.",
      };
    }
    const state = params.get("state") ?? undefined;
    const fail = (error: string): AuthorizeCheck => ({
      kind: "redirect",
      redirectUri,
      error,
      state,
    });
    if (params.get("response_type") !== "code") return fail("unsupported_response_type");
    const codeChallenge = params.get("code_challenge") ?? "";
    if (
      params.get("code_challenge_method") !== "S256" ||
      !PKCE_CHALLENGE.test(codeChallenge)
    ) {
      return fail("invalid_request");
    }
    const requested = params.get("resource");
    if (requested !== null && requested !== resource) return fail("invalid_target");
    return {
      kind: "ok",
      request: {
        clientId,
        clientName: client.clientName,
        redirectUri,
        codeChallenge,
        state,
        resource: requested ?? undefined,
        scope: params.get("scope") ?? undefined,
      },
    };
  }

  function redirect(
    res: ServerResponse,
    target: string,
    params: Record<string, string | undefined>,
  ) {
    const url = new URL(target);
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) url.searchParams.set(key, value);
    }
    res.writeHead(302, {
      location: url.toString(),
      ...NO_STORE,
      "referrer-policy": "no-referrer",
    });
    res.end();
  }

  function sendPage(
    res: ServerResponse,
    status: number,
    body: string,
    formActionOrigin?: string,
  ): void {
    const formAction = formActionOrigin ? `'self' ${formActionOrigin}` : "'self'";
    res.writeHead(status, {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": `default-src 'none'; style-src 'unsafe-inline'; form-action ${formAction}; frame-ancestors 'none'`,
      "x-frame-options": "DENY",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      ...NO_STORE,
    });
    res.end(body);
  }

  function pageShell(title: string, inner: string): string {
    return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
body{font:16px/1.5 system-ui,sans-serif;margin:0;padding:24px 16px;background:#f6f6f4;color:#1d1d1b}
main{max-width:420px;margin:40px auto;background:#fff;border:1px solid #ddd;border-radius:10px;padding:24px}
h1{font-size:20px;margin:0 0 12px}p{margin:0 0 12px}.err{color:#a3261b;font-weight:600}
label{display:block;font-weight:600;margin:16px 0 6px}input[type=password]{width:100%;box-sizing:border-box;padding:8px;font:inherit;border:1px solid #bbb;border-radius:6px}
.row{display:flex;gap:8px;margin-top:16px}button{flex:1;padding:10px;font:inherit;border-radius:6px;border:1px solid #888;background:#fff;cursor:pointer}
button[value=approve]{background:#1d1d1b;color:#fff;border-color:#1d1d1b}code{word-break:break-all}
@media (prefers-color-scheme: dark){body{background:#161615;color:#eee}main{background:#222;border-color:#444}input[type=password]{background:#161615;color:#eee;border-color:#555}button{background:#2c2c2a;color:#eee;border-color:#666}button[value=approve]{background:#eee;color:#161615}.err{color:#ff8a7a}}
</style></head><body><main>${inner}</main></body></html>`;
  }

  function errorPage(res: ServerResponse, status: number, message: string): void {
    sendPage(
      res,
      status,
      pageShell(
        "Authorization error",
        `<h1>Authorization error</h1><p>${escapeHtml(message)}</p>`,
      ),
    );
  }

  function consentPage(
    res: ServerResponse,
    status: number,
    request: AuthorizeRequest,
    error?: string,
  ) {
    const redirect = new URL(request.redirectUri);
    const hidden: Record<string, string | undefined> = {
      response_type: "code",
      client_id: request.clientId,
      redirect_uri: request.redirectUri,
      code_challenge: request.codeChallenge,
      code_challenge_method: "S256",
      state: request.state,
      resource: request.resource,
      scope: request.scope,
    };
    const fields = Object.entries(hidden)
      .filter(([, value]) => value !== undefined)
      .map(
        ([name, value]) =>
          `<input type="hidden" name="${name}" value="${escapeHtml(value as string)}">`,
      )
      .join("");
    const name = request.clientName || "An MCP client";
    const inner = `<h1>Authorize access to BookOrbit MCP</h1>
<p><strong>${escapeHtml(name)}</strong> wants to use this server's tools. After approval you will be sent to <code>${escapeHtml(redirect.host)}</code>.</p>
${error ? `<p class="err">${escapeHtml(error)}</p>` : ""}
<form method="post" action="/oauth/authorize">${fields}
<label for="secret">Server access token</label>
<input id="secret" name="secret" type="password" autocomplete="current-password" autofocus>
<div class="row"><button type="submit" name="action" value="deny">Deny</button><button type="submit" name="action" value="approve">Approve</button></div>
</form>`;
    sendPage(res, status, pageShell("Authorize BookOrbit MCP", inner), redirect.origin);
  }

  async function readParams(req: IncomingMessage): Promise<URLSearchParams> {
    return new URLSearchParams(await readBody(req, OAUTH_MAX_BODY_BYTES));
  }

  async function handleAuthorize(
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    if (req.method !== "GET" && req.method !== "POST") {
      req.resume();
      res.writeHead(405, { allow: "GET, POST" });
      res.end();
      return;
    }
    // GET takes the request from the query; POST only from the body, so a
    // secret in the query string is never read.
    const params =
      req.method === "GET"
        ? new URL(req.url ?? "/", "http://localhost").searchParams
        : await readParams(req);
    const check = checkAuthorize(params);
    if (check.kind === "page") return errorPage(res, check.status, check.message);
    if (check.kind === "redirect") {
      return redirect(res, check.redirectUri, { error: check.error, state: check.state });
    }
    const { request } = check;
    if (req.method === "GET") return consentPage(res, 200, request);

    if (lockedOut()) {
      return errorPage(res, 429, "Too many failed attempts. Try again later.");
    }
    if (params.get("action") === "deny") {
      return redirect(res, request.redirectUri, {
        error: "access_denied",
        state: request.state,
      });
    }
    const secret = params.get("secret") ?? "";
    if (
      params.get("action") !== "approve" ||
      !timingSafeEqual(sha256Digest(secret), secretDigest)
    ) {
      failures.push(now());
      return consentPage(res, 401, request, "The access token is incorrect.");
    }
    const code = signer.sign("code", {
      cid: clientRef(request.clientId),
      ru: request.redirectUri,
      cc: request.codeChallenge,
      aud: resource,
      exp: nowSeconds() + CODE_TTL_SECONDS,
      jti: randomBytes(16).toString("base64url"),
    });
    redirect(res, request.redirectUri, { code, state: request.state });
  }

  async function handleRegister(
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    let body: unknown;
    try {
      body = JSON.parse(await readBody(req, OAUTH_MAX_BODY_BYTES));
    } catch (error) {
      if (error instanceof BodyTooLargeError)
        throw new OAuthError(
          413,
          "invalid_client_metadata",
          "Request body is too large.",
        );
      throw new OAuthError(
        400,
        "invalid_client_metadata",
        "The body must be a JSON object.",
      );
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new OAuthError(
        400,
        "invalid_client_metadata",
        "The body must be a JSON object.",
      );
    }
    const metadata = body as Record<string, unknown>;
    const uris = metadata.redirect_uris;
    if (
      !Array.isArray(uris) ||
      uris.length === 0 ||
      uris.length > MAX_REDIRECT_URIS ||
      !uris.every((u) => typeof u === "string")
    ) {
      throw new OAuthError(
        400,
        "invalid_client_metadata",
        "redirect_uris must be a non-empty array of strings.",
      );
    }
    if (!uris.every((u) => allowlist.has(u))) {
      throw new OAuthError(
        400,
        "invalid_redirect_uri",
        "A redirect URI is not allowed by this server.",
      );
    }
    if (metadata.client_name !== undefined && typeof metadata.client_name !== "string") {
      throw new OAuthError(
        400,
        "invalid_client_metadata",
        "client_name must be a string.",
      );
    }
    const clientName = (metadata.client_name ?? "").trim().slice(0, MAX_CLIENT_NAME);
    const issuedAt = nowSeconds();
    const redirectUris = [...new Set(uris as string[])];
    const clientId = signer.sign("client", {
      redirect_uris: redirectUris,
      client_name: clientName,
      iat: issuedAt,
    });
    // Secret-based auth methods are downgraded to "none" (RFC 7591 §3.2.1).
    sendJson(
      res,
      201,
      {
        client_id: clientId,
        client_id_issued_at: issuedAt,
        ...(clientName ? { client_name: clientName } : {}),
        redirect_uris: redirectUris,
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
      },
      { ...CORS_HEADERS, ...NO_STORE },
    );
  }

  async function handleToken(req: IncomingMessage, res: ServerResponse): Promise<void> {
    let params: URLSearchParams;
    try {
      params = await readParams(req);
    } catch (error) {
      if (error instanceof BodyTooLargeError)
        throw new OAuthError(413, "invalid_request", "Request body is too large.");
      throw new OAuthError(400, "invalid_request", "Could not read the request body.");
    }
    const grantType = params.get("grant_type");
    const current = nowSeconds();
    const invalidGrant = (description: string) =>
      new OAuthError(400, "invalid_grant", description);

    if (grantType === "authorization_code") {
      const code = params.get("code");
      const clientId = params.get("client_id");
      const redirectUri = params.get("redirect_uri");
      const verifier = params.get("code_verifier");
      if (!code || !clientId || !redirectUri || !verifier) {
        throw new OAuthError(
          400,
          "invalid_request",
          "code, client_id, redirect_uri and code_verifier are required.",
        );
      }
      if (!PKCE_VERIFIER.test(verifier)) {
        throw new OAuthError(400, "invalid_request", "code_verifier is malformed.");
      }
      const claims = signer.verify("code", code, current);
      if (!claims || typeof claims.jti !== "string" || typeof claims.exp !== "number") {
        throw invalidGrant("The authorization code is invalid or expired.");
      }
      // Burn the code on its first valid presentation, whatever the outcome.
      if (!markCodeUsed(claims.jti, claims.exp)) {
        throw invalidGrant("The authorization code has already been used.");
      }
      if (!verifyClient(clientId) || claims.cid !== clientRef(clientId)) {
        throw invalidGrant("The authorization code was issued to another client.");
      }
      if (claims.ru !== redirectUri)
        throw invalidGrant("The redirect URI does not match.");
      if (claims.aud !== resource)
        throw invalidGrant("The authorization code is for another resource.");
      const requested = params.get("resource");
      if (requested !== null && requested !== resource) {
        throw new OAuthError(400, "invalid_target", "Unknown resource.");
      }
      const challenge = createHash("sha256")
        .update(verifier, "ascii")
        .digest("base64url");
      if (typeof claims.cc !== "string" || challenge !== claims.cc) {
        throw invalidGrant("PKCE verification failed.");
      }
      return sendJson(res, 200, issueTokens(claims.cid as string), {
        ...CORS_HEADERS,
        ...NO_STORE,
      });
    }

    if (grantType === "refresh_token") {
      const token = params.get("refresh_token");
      const clientId = params.get("client_id");
      if (!token || !clientId) {
        throw new OAuthError(
          400,
          "invalid_request",
          "refresh_token and client_id are required.",
        );
      }
      const claims = signer.verify("refresh", token, current);
      if (!claims || typeof claims.cid !== "string" || claims.aud !== resource) {
        throw invalidGrant("The refresh token is invalid or expired.");
      }
      if (!verifyClient(clientId) || claims.cid !== clientRef(clientId)) {
        throw invalidGrant("The refresh token was issued to another client.");
      }
      const requested = params.get("resource");
      if (requested !== null && requested !== resource) {
        throw new OAuthError(400, "invalid_target", "Unknown resource.");
      }
      return sendJson(res, 200, issueTokens(claims.cid), {
        ...CORS_HEADERS,
        ...NO_STORE,
      });
    }

    if (!grantType)
      throw new OAuthError(400, "invalid_request", "grant_type is required.");
    throw new OAuthError(
      400,
      "unsupported_grant_type",
      "Only authorization_code and refresh_token are supported.",
    );
  }

  /** JSON endpoints: CORS, preflight, method check and OAuth error responses. */
  async function corsEndpoint(
    req: IncomingMessage,
    res: ServerResponse,
    methods: string[],
    run: () => Promise<void> | void,
  ): Promise<void> {
    if (req.method === "OPTIONS") {
      req.resume();
      res.writeHead(204, CORS_HEADERS);
      res.end();
      return;
    }
    if (!methods.includes(req.method ?? "")) {
      req.resume();
      res.writeHead(405, { allow: [...methods, "OPTIONS"].join(", "), ...CORS_HEADERS });
      res.end();
      return;
    }
    try {
      await run();
    } catch (error) {
      if (!(error instanceof OAuthError)) throw error;
      if (error.status === 413) res.setHeader("connection", "close");
      sendJson(
        res,
        error.status,
        { error: error.code, error_description: error.description },
        { ...CORS_HEADERS, ...NO_STORE },
      );
    }
  }

  const metadataHeaders = { ...CORS_HEADERS, "cache-control": "public, max-age=300" };

  return {
    wwwAuthenticate: `Bearer resource_metadata="${resourceMetadataUrl}"`,

    verifyAccessToken(value) {
      if (!value) return false;
      const claims = signer.verify("access", value, nowSeconds());
      return !!claims && claims.aud === resource && typeof claims.cid === "string";
    },

    async handle(req, res, path) {
      switch (path) {
        case "/.well-known/oauth-protected-resource":
        case "/.well-known/oauth-protected-resource/mcp":
          return corsEndpoint(req, res, ["GET", "HEAD"], () =>
            sendJson(res, 200, protectedResourceMetadata, metadataHeaders),
          );
        case "/.well-known/oauth-authorization-server":
          return corsEndpoint(req, res, ["GET", "HEAD"], () =>
            sendJson(res, 200, authorizationServerMetadata, metadataHeaders),
          );
        case "/oauth/register":
          return corsEndpoint(req, res, ["POST"], () => handleRegister(req, res));
        case "/oauth/token":
          return corsEndpoint(req, res, ["POST"], () => handleToken(req, res));
        case "/oauth/authorize":
          try {
            return await handleAuthorize(req, res);
          } catch (error) {
            if (error instanceof BodyTooLargeError) {
              res.setHeader("connection", "close");
              return errorPage(res, 413, "Request body is too large.");
            }
            throw error;
          }
        default:
          req.resume();
          sendJson(res, 404, { error: "Not found" });
      }
    },
  };
}
