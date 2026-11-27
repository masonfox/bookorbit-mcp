import { homedir } from "node:os";
import { join } from "node:path";
import type { ClientConfig } from "./bookorbit-client.js";

export type AuthMode = "api_key" | "token" | "password";

export interface AppConfig {
  client: ClientConfig;
  cacheDir: string;
  /** The one auth method in use; see `loadConfig` for the precedence. */
  authMode: AuthMode;
  /** Configured auth variables that lose to a higher-precedence method (names only). */
  ignoredAuthVariables: string[];
}

/** BookOrbit API key shape: `bok_`, a 43-character base62 secret and a 6-character checksum. */
export const API_KEY_PATTERN = /^bok_[0-9A-Za-z]{49}$/;

/**
 * Build config from environment variables, validating required fields.
 *
 * Exactly one auth method is used. Precedence: `BOOKORBIT_API_KEY`, then
 * `BOOKORBIT_TOKEN`, then `BOOKORBIT_USERNAME` + `BOOKORBIT_PASSWORD`. The
 * losing variables are not passed to the client and are reported by name.
 * Error messages never include a credential value.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const baseUrl = env.BOOKORBIT_URL?.trim();
  if (!baseUrl) {
    throw new Error("BOOKORBIT_URL is required (e.g. https://bookorbit.example.com).");
  }

  const apiKey = env.BOOKORBIT_API_KEY?.trim() || undefined;
  const username = env.BOOKORBIT_USERNAME?.trim() || undefined;
  const password = env.BOOKORBIT_PASSWORD || undefined;
  const token = env.BOOKORBIT_TOKEN?.trim() || undefined;

  if (apiKey && !API_KEY_PATTERN.test(apiKey)) {
    throw new Error(
      "BOOKORBIT_API_KEY is not a valid BookOrbit API key: expected bok_ followed by " +
        "49 letters and digits (53 characters). Copy the whole key from BookOrbit.",
    );
  }
  if (token?.startsWith("bok_")) {
    throw new Error(
      "BOOKORBIT_TOKEN holds a BookOrbit API key (bok_...). Set it as BOOKORBIT_API_KEY " +
        "instead; BOOKORBIT_TOKEN is for session JWTs only.",
    );
  }

  const cacheDir = env.CACHE_DIR?.trim() || join(homedir(), ".cache", "bookorbit-mcp");
  const present = (names: string[]) => names.filter((name) => env[name]?.trim());
  const passwordVars = ["BOOKORBIT_USERNAME", "BOOKORBIT_PASSWORD"];

  if (apiKey) {
    return {
      client: { baseUrl, apiKey },
      cacheDir,
      authMode: "api_key",
      ignoredAuthVariables: present(["BOOKORBIT_TOKEN", ...passwordVars]),
    };
  }
  if (token) {
    return {
      client: { baseUrl, token },
      cacheDir,
      authMode: "token",
      ignoredAuthVariables: present(passwordVars),
    };
  }
  if (!(username && password)) {
    throw new Error(
      "Provide BOOKORBIT_API_KEY, or BOOKORBIT_USERNAME and BOOKORBIT_PASSWORD, " +
        "or a static BOOKORBIT_TOKEN.",
    );
  }
  return {
    client: { baseUrl, username, password },
    cacheDir,
    authMode: "password",
    ignoredAuthVariables: [],
  };
}

export interface HttpConfig {
  host: string;
  port: number;
}

/** Listener settings for HTTP mode (`MCP_HTTP_HOST`, `MCP_HTTP_PORT`). */
export function loadHttpConfig(env: NodeJS.ProcessEnv = process.env): HttpConfig {
  const host = env.MCP_HTTP_HOST?.trim() || "0.0.0.0";
  const rawPort = env.MCP_HTTP_PORT?.trim() || "8000";
  const port = Number(rawPort);
  if (!/^\d+$/.test(rawPort) || port < 1 || port > 65535) {
    throw new Error(
      `MCP_HTTP_PORT must be an integer from 1 to 65535 (got "${rawPort}").`,
    );
  }
  return { host, port };
}

export interface InboundAuthConfig {
  /** Shared secret for `/mcp`; undefined means inbound auth is off. */
  authToken?: string;
}

/** Allowed inbound token shape: at least 32 URL-safe characters. */
export const INBOUND_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,}$/;

/**
 * Inbound auth for HTTP mode (`MCP_AUTH_TOKEN`). Empty or whitespace-only
 * means unset. Error messages never include the value.
 */
export function loadInboundAuthConfig(
  env: NodeJS.ProcessEnv = process.env,
): InboundAuthConfig {
  const authToken = env.MCP_AUTH_TOKEN?.trim() || undefined;
  if (authToken && !INBOUND_TOKEN_PATTERN.test(authToken)) {
    throw new Error(
      "MCP_AUTH_TOKEN must be at least 32 characters of A-Z, a-z, 0-9, '_' or '-'. " +
        "Generate one with: openssl rand -hex 32",
    );
  }
  return { authToken };
}

const AUTH_VARIABLE: Record<AuthMode, string> = {
  api_key: "BOOKORBIT_API_KEY",
  token: "BOOKORBIT_TOKEN",
  password: "BOOKORBIT_USERNAME/BOOKORBIT_PASSWORD",
};

/** A stderr notice when lower-precedence auth variables are set; names only, never values. */
export function authNotice(config: AppConfig): string | undefined {
  if (!config.ignoredAuthVariables.length) return undefined;
  return (
    `bookorbit-mcp: authenticating with ${AUTH_VARIABLE[config.authMode]}; ` +
    `ignoring ${config.ignoredAuthVariables.join(", ")}.`
  );
}

const ADMIN_FLAG_ON = new Set(["true", "1", "yes", "on"]);
const ADMIN_FLAG_OFF = new Set(["", "false", "0", "no", "off"]);

/**
 * Admin tool switch (`BOOKORBIT_ADMIN_TOOLS`), off by default. Accepts
 * true/1/yes/on and false/0/no/off/empty (trimmed, case-insensitive); any
 * other value stops startup.
 */
export function loadAdminToolsFlag(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = (env.BOOKORBIT_ADMIN_TOOLS ?? "").trim().toLowerCase();
  if (ADMIN_FLAG_ON.has(value)) return true;
  if (ADMIN_FLAG_OFF.has(value)) return false;
  throw new Error(
    "BOOKORBIT_ADMIN_TOOLS must be one of true, 1, yes, on (enable) or " +
      "false, 0, no, off or empty (disable).",
  );
}
