import {
  ADMIN_DESTRUCTIVE_ANNOTATIONS,
  ADMIN_IDEMPOTENT_WRITE_ANNOTATIONS,
  ADMIN_OUTPUT_CAP,
  ADMIN_OVERWRITE_ANNOTATIONS,
  ADMIN_WRITE_ANNOTATIONS,
  capText,
  okCapped,
  writeGuardNote,
} from "./admin-tools.js";
import { READ_ONLY_ANNOTATIONS, errorText, fail, type ToolResult } from "./tool-utils.js";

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
 * A tool error's text within `PERSONAL_OUTPUT_CAP`: `errorText(error)` then
 * `guidance` (not-applied, unconfirmed or partial-outcome notes, with their
 * own leading newline). When too long, only the error's message is shortened,
 * with a marker giving its original length and how to narrow the request; the
 * status, path, remediation hint and guidance stay whole.
 */
export function personalErrorText(error: unknown, guidance = ""): string {
  const text = errorText(error);
  if (text.length + guidance.length <= PERSONAL_OUTPUT_CAP) return text + guidance;
  const message = error instanceof Error ? error.message : "";
  const at = message ? text.indexOf(message) : -1;
  const marker = ` … [message truncated from ${(at >= 0 ? message : text).length} characters; narrow the request or check BookOrbit's logs for the full message]`;
  if (at >= 0) {
    const budget =
      PERSONAL_OUTPUT_CAP -
      (text.length - message.length) -
      guidance.length -
      marker.length;
    if (budget > 0)
      return (
        text.slice(0, at) +
        message.slice(0, budget) +
        marker +
        text.slice(at + message.length) +
        guidance
      );
  }
  return (
    text.slice(0, Math.max(0, PERSONAL_OUTPUT_CAP - guidance.length - marker.length)) +
    marker +
    guidance
  );
}

/** `fail()` with `personalErrorText`: the capped error, then its guidance whole. */
export function personalError(error: unknown, guidance = ""): ToolResult {
  return fail(personalErrorText(error, guidance));
}

/** Run a personal read handler: errors become capped tool errors (see `personalErrorText`). */
export async function personalReadGuard(
  fn: () => Promise<ToolResult>,
): Promise<ToolResult> {
  try {
    return await fn();
  } catch (error) {
    return personalError(error);
  }
}

/**
 * Run a personal write handler: errors become tool errors; a 5xx, timeout or
 * lost connection after sending adds an unconfirmed-outcome note naming
 * `check` (what to inspect before trying again). A 4xx is a refusal and a
 * failed login is "not applied". Never retries. Same semantics as admin
 * writes (`adminWriteGuard`), with the error text capped by
 * `personalErrorText` so the note at the end survives.
 */
export async function personalWriteGuard(
  fn: () => Promise<ToolResult>,
  check: string,
): Promise<ToolResult> {
  try {
    return await fn();
  } catch (error) {
    return personalError(error, writeGuardNote(error, check));
  }
}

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
