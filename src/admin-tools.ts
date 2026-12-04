import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  BookOrbitError,
  WriteNotConfirmedError,
  type BookOrbitClient,
} from "./bookorbit-client.js";
import { registerMetadataAdminTools } from "./admin-metadata-tools.js";
import { registerBookDockAdminTools } from "./admin-book-dock-tools.js";
import { registerMaintenanceAdminTools } from "./admin-maintenance-tools.js";
import { registerApiAdminTools } from "./admin-api-tools.js";
import {
  EXTERNAL_READ_ANNOTATIONS,
  READ_ONLY_ANNOTATIONS,
  errorText,
  fail,
  type ToolResult,
} from "./tool-utils.js";

/**
 * Fork: the opt-in admin tool surface (`BOOKORBIT_ADMIN_TOOLS`). Each group
 * lives in its own file; this module wires them up and holds the conventions
 * every admin tool shares (annotations, output cap, write guard).
 */

/** Appended to the server instructions when admin tools are on (under 400 characters). */
export const ADMIN_INSTRUCTIONS =
  "Admin tools are enabled: they change library-wide state (metadata, Book Dock imports, " +
  "scans, files) for every user. Use them only on the user's explicit request, take every " +
  "ID from a discovery or list tool, and never repeat a WRITE whose outcome was unconfirmed " +
  "without checking first.";

/** Register every admin tool group, in a fixed order. */
export function registerAdminTools(server: McpServer, client: BookOrbitClient): void {
  registerMetadataAdminTools(server, client);
  registerBookDockAdminTools(server, client);
  registerMaintenanceAdminTools(server, client);
  registerApiAdminTools(server, client);
}

// ---- annotations ----

/** Admin reads that touch only the configured BookOrbit server. */
export const ADMIN_READ_ANNOTATIONS = READ_ONLY_ANNOTATIONS;

/** Admin reads that make BookOrbit query external metadata providers. */
export const ADMIN_EXTERNAL_READ_ANNOTATIONS = EXTERNAL_READ_ANNOTATIONS;

/** A write that adds or starts something; repeating it may act twice. */
export const ADMIN_WRITE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;

/** A write that sets state to given values without discarding data; repeating it converges. */
export const ADMIN_IDEMPOTENT_WRITE_ANNOTATIONS = {
  ...ADMIN_WRITE_ANNOTATIONS,
  idempotentHint: true,
} as const;

/** A write that overwrites existing data; repeating it converges. */
export const ADMIN_OVERWRITE_ANNOTATIONS = {
  ...ADMIN_WRITE_ANNOTATIONS,
  destructiveHint: true,
  idempotentHint: true,
} as const;

/** A write that discards, deletes or irreversibly changes data. */
export const ADMIN_DESTRUCTIVE_ANNOTATIONS = {
  ...ADMIN_WRITE_ANNOTATIONS,
  destructiveHint: true,
} as const;

/** The same preset, for an operation that contacts external metadata providers. */
export function withOpenWorld<T extends { openWorldHint: boolean }>(
  preset: T,
): Omit<T, "openWorldHint"> & { openWorldHint: true } {
  return { ...preset, openWorldHint: true };
}

// ---- bounded output ----

/** Upper bound on an admin tool's text output, in characters. */
export const ADMIN_OUTPUT_CAP = 60_000;

const DEFAULT_NARROW_HINT =
  "Narrow the request with paging, a smaller limit or filters to see the rest.";

/**
 * Serialize `data` as pretty JSON. When the text is longer than `max`, cut it
 * and append a trailing note `{ truncated: true, originalLength, hint }`, so
 * the whole output stays within `max` characters. Strings are used as-is.
 */
export function capText(
  data: unknown,
  opts: { max?: number; hint?: string } = {},
): string {
  const max = opts.max ?? ADMIN_OUTPUT_CAP;
  const text =
    typeof data === "string" ? data : (JSON.stringify(data, null, 2) ?? "null");
  if (text.length <= max) return text;
  const note =
    "\n\n[output truncated] " +
    JSON.stringify({
      truncated: true,
      originalLength: text.length,
      hint: opts.hint ?? DEFAULT_NARROW_HINT,
    });
  return text.slice(0, Math.max(0, max - note.length)) + note;
}

/** `ok()` for admin tools: the serialized result, capped by `capText`. */
export function okCapped(
  data: unknown,
  opts: { max?: number; hint?: string } = {},
): ToolResult {
  return { content: [{ type: "text", text: capText(data, opts) }] };
}

// ---- write guard ----

/**
 * The note appended when a write may or may not have been applied. `check`
 * names what to inspect before trying again, e.g. "check the book with get_book".
 */
export function unconfirmedNote(check: string): string {
  return (
    "Outcome unconfirmed: the request was not retried after this outcome; BookOrbit may or " +
    `may not have applied it. Before trying again, ${check}.`
  );
}

/**
 * Run an admin write handler with upstream's `writeGuard` semantics: errors
 * become tool errors (with the remediation hint for known BookOrbit failures).
 * A 5xx, timeout or lost connection after sending (`WriteNotConfirmedError`)
 * adds `unconfirmedNote(check)`. A 4xx is a refusal, and a write whose
 * authentication failed (`WriteNotSentError`, whose message already says "not
 * applied") gets no note. A login or refresh error from a read the handler
 * makes before its write (a `BookOrbitError` on an `/auth/` path) adds
 * `NOT_APPLIED_AUTH_NOTE`. Never retries.
 */
export async function adminWriteGuard(
  fn: () => Promise<ToolResult>,
  check: string,
): Promise<ToolResult> {
  try {
    return await fn();
  } catch (error) {
    return fail(errorText(error) + writeGuardNote(error, check));
  }
}

/** Shown when authentication failed before a write was sent, so nothing changed. */
export const NOT_APPLIED_AUTH_NOTE =
  "Not applied: authentication failed before the request was sent.";

/** The guidance `adminWriteGuard` appends for `error` ("" for a plain refusal). */
export function writeGuardNote(error: unknown, check: string): string {
  if (error instanceof WriteNotConfirmedError) return `\n${unconfirmedNote(check)}`;
  if (!(error instanceof BookOrbitError)) return "";
  if (error.path.startsWith("/auth/")) return `\n${NOT_APPLIED_AUTH_NOTE}`;
  return error.status >= 500 ? `\n${unconfirmedNote(check)}` : "";
}
