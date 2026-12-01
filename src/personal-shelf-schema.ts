import { z } from "zod";

/**
 * Input shapes for the personal shelf tools (smart scopes, collection order and
 * membership), audited against BookOrbit v3.10.0 DTOs under
 * server/src/modules/{smart-scope,collection}/dto.
 */

export const scopeId = z
  .number()
  .int()
  .positive()
  .describe("A smart scope ID from list_smart_scopes.");

export const getSmartScopeInputShape = { scopeId };
