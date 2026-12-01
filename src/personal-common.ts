import {
  ADMIN_DESTRUCTIVE_ANNOTATIONS,
  ADMIN_IDEMPOTENT_WRITE_ANNOTATIONS,
  ADMIN_OUTPUT_CAP,
  ADMIN_OVERWRITE_ANNOTATIONS,
  ADMIN_WRITE_ANNOTATIONS,
  adminWriteGuard,
  capText,
  okCapped,
} from "./admin-tools.js";
import { READ_ONLY_ANNOTATIONS, fail, type ToolResult } from "./tool-utils.js";

/**
 * Fork: conventions shared by the personal tool groups (openspec change
 * close-api-gaps): MCP hint presets, the output cap, the write guard and
 * input helpers. Kept apart from the registrar (`personal-tools.ts`) so the
 * group files do not import the module that imports them.
 */

// ---- annotations (MCP tool hints) ----

/** Reads that touch only the configured BookOrbit server. */
export const PERSONAL_READ_ANNOTATIONS = READ_ONLY_ANNOTATIONS;

/** A write that adds or starts something; repeating it may act twice. */
export const PERSONAL_WRITE_ANNOTATIONS = ADMIN_WRITE_ANNOTATIONS;

/** A write that sets state to given values without discarding data; repeating it converges. */
export const PERSONAL_IDEMPOTENT_WRITE_ANNOTATIONS = ADMIN_IDEMPOTENT_WRITE_ANNOTATIONS;

/** A write that overwrites existing data; repeating it converges. */
export const PERSONAL_OVERWRITE_ANNOTATIONS = ADMIN_OVERWRITE_ANNOTATIONS;

/** A write that discards, deletes or irreversibly changes data. */
export const PERSONAL_DESTRUCTIVE_ANNOTATIONS = ADMIN_DESTRUCTIVE_ANNOTATIONS;

// ---- bounded output and write guard ----

/** Upper bound on a personal tool's text output, in characters. */
export const PERSONAL_OUTPUT_CAP = ADMIN_OUTPUT_CAP;

/** `ok()` capped at `PERSONAL_OUTPUT_CAP`, with a truncation note; see `capText`. */
export const okPersonal = okCapped;
export { capText };

/**
 * Run a personal write handler: errors become tool errors; a 5xx, timeout or
 * lost connection after sending adds an unconfirmed-outcome note naming
 * `check` (what to inspect before trying again). A 4xx is a refusal and a
 * failed login is "not applied". Never retries. Same semantics as admin writes.
 */
export const personalWriteGuard: (
  fn: () => Promise<ToolResult>,
  check: string,
) => Promise<ToolResult> = adminWriteGuard;

/**
 * Copy the keys whose value is not `undefined`, keeping `null`, `false` and
 * `0`, so a write sends only the fields the caller gave (the DTOs forbid
 * extras, and an empty result means an empty update).
 */
export function definedFields<T extends object>(fields: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  ) as Partial<T>;
}

/** An input refusal found before sending: the reason, then that nothing was sent. */
export function refuseInput(message: string): ToolResult {
  return fail(`${message}\nNo request was sent.`);
}
