import { z } from "zod";

/**
 * Fork: input schemas for the opt-in admin tools, audited against BookOrbit
 * v3.10.0 DTOs. Each tool group owns one marked section below; add to your own
 * section only. Inputs are zod raw shapes (as `registerTool` expects).
 */

// ---- shared ----

/** A positive integer ID taken from a discovery or list tool, never guessed. */
export const adminId = (description: string) =>
  z.number().int().positive().describe(description);

/** A one-based MCP page number; translate per endpoint before sending. */
export const adminPage = z
  .number()
  .int()
  .min(1)
  .optional()
  .describe("Page number, starting at 1 (default 1).");

// ---- metadata (4.1) ----

// ---- book dock (5.1) ----

// ---- maintenance (6.x) ----

// ---- api escape hatch (7.x) ----
