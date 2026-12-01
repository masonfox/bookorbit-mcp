import { z } from "zod";
import { filterSchema, sortSchema } from "./query-schema.js";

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

/** `COVER_ASPECT_RATIOS` in packages/types/src/library.ts. */
export const COVER_ASPECT_RATIOS = ["2/3", "1/1"] as const;
/** `ICON_VALUE_MAX_LENGTH` in packages/types/src/custom-icon.ts. */
const ICON_VALUE_MAX_LENGTH = 100;
/** `CUSTOM_ICON_VALUE_REGEX` in server/src/common/utils/icon-value.utils.ts. */
const CUSTOM_ICON = /^custom:[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** CreateSmartScopeDto.name: `@IsString @MaxLength(255)`, unique per owner; blank is refused here. */
const scopeName = z
  .string()
  .max(255)
  .refine((name) => name.trim() !== "", "Name must not be blank")
  .describe("Scope name, at most 255 characters; unique among your smart scopes.");
/** CreateSmartScopeDto.icon: trimmed, non-empty, at most 100; `normalizeIconValue` checks custom: refs. */
const scopeIcon = z
  .string()
  .trim()
  .min(1)
  .max(ICON_VALUE_MAX_LENGTH)
  .refine(
    (icon) => !icon.startsWith("custom:") || CUSTOM_ICON.test(icon),
    "A custom icon must look like custom:my-icon (lowercase letters, digits and single hyphens)",
  )
  .describe(
    "A Lucide icon name as the BookOrbit web picker emits it (PascalCase, e.g. Sparkles), or custom:<slug>; trimmed.",
  );
const scopeFilter = filterSchema.describe(
  "The saved rule, in the query_books filter grammar: nested AND/OR groups of field/operator/value rules, maximum depth five.",
);
/** SortSpecDto (`isSortField`); query_books' sort schema, which also refuses collectionOrder (no collection context in a scope). */
const scopeSort = sortSchema.describe(
  "Default sort in the query_books sort grammar (at most 5 tiers), used when a scope query passes no sort. [] means no default.",
);
const scopeIsPublic = z
  .boolean()
  .describe("true lets other users see and use (but not change) the scope.");
const scopeSyncToKobo = z
  .boolean()
  .describe("Whether the scope's books sync to your Kobo devices.");
const scopeCoverAspectRatio = z
  .enum(COVER_ASPECT_RATIOS)
  .describe("Cover shape for the scope's grid: 2/3 (portrait) or 1/1 (square).");

/** CreateSmartScopeDto. */
export const createSmartScopeInputShape = {
  name: scopeName,
  icon: scopeIcon,
  filter: scopeFilter
    .optional()
    .describe(
      "The saved rule in the query_books filter grammar. Omitted, the scope matches no books until a filter is set.",
    ),
  defaultSort: scopeSort.optional(),
  isPublic: scopeIsPublic
    .optional()
    .describe("Default false. " + scopeIsPublic.description),
  syncToKobo: scopeSyncToKobo
    .optional()
    .describe("Default false. " + scopeSyncToKobo.description),
  coverAspectRatio: scopeCoverAspectRatio.optional(),
};

/** UpdateSmartScopeDto: every field optional; filter null clears the rule (`validateGroupRule(null)`). */
export const updateSmartScopeInputShape = {
  scopeId: scopeId.describe(
    "A smart scope you own (or any, as a superuser), from list_smart_scopes.",
  ),
  name: scopeName.optional(),
  icon: scopeIcon.optional(),
  filter: scopeFilter
    .nullable()
    .optional()
    .describe(
      "Replacement rule in the query_books filter grammar; null clears it (the scope then matches no books); omit to keep it.",
    ),
  defaultSort: scopeSort.optional(),
  isPublic: scopeIsPublic.optional(),
  syncToKobo: scopeSyncToKobo.optional(),
  coverAspectRatio: scopeCoverAspectRatio.optional(),
};

export const deleteSmartScopeInputShape = {
  scopeId: scopeId.describe(
    "A smart scope you own (or any, as a superuser), from list_smart_scopes.",
  ),
};

/** SmartScopeOrderItem / CollectionOrderItem: `id` int >= 1, `displayOrder` int >= 0. */
const displayOrder = z
  .number()
  .int()
  .min(0)
  .describe("New position; lower comes first (ties sort by name).");

/** ReorderSmartScopesDto: `order` non-empty, IDs unique (checked in the handler). */
export const reorderSmartScopesInputShape = {
  order: z
    .array(z.object({ scopeId, displayOrder }).strict())
    .min(1)
    .describe(
      "Smart scopes you own, each with its new displayOrder; IDs must be unique. Scopes you leave out keep their current displayOrder.",
    ),
};

const collectionId = z
  .number()
  .int()
  .positive()
  .describe("A collection you own, from list_collections.");

/** ReorderCollectionsDto: `order` non-empty; the service refuses duplicate IDs (checked in the handler). */
export const reorderCollectionsInputShape = {
  order: z
    .array(z.object({ collectionId, displayOrder }).strict())
    .min(1)
    .describe(
      "Collections you own, each with its new displayOrder; IDs must be unique. Collections you leave out keep their current displayOrder.",
    ),
};

/** The MCP's own cap (CollectionBooksDto has none); duplicates are dropped before sending. */
export const MAX_MEMBERSHIP_BOOK_IDS = 50;

/** CollectionBooksDto (BulkSelectionDto): explicit `bookIds`, ints >= 1; `query` is never sent. */
export const collectionMembershipInputShape = {
  bookIds: z
    .array(z.number().int().positive())
    .min(1)
    .max(MAX_MEMBERSHIP_BOOK_IDS)
    .describe(
      `Book IDs (from search_books, search_library or query_books), 1-${MAX_MEMBERSHIP_BOOK_IDS}; duplicates are dropped.`,
    ),
};
