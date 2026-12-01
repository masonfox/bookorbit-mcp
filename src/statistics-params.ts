import type { LibraryStatKind } from "./types.js";

/**
 * Which optional query parameters each statistics chart route accepts. BookOrbit
 * validates queries with `forbidNonWhitelisted`, so a parameter the route's DTO
 * doesn't declare is rejected with 400 rather than ignored. `libraryIds` is
 * accepted by every kind and isn't listed. Both the client and the tools check
 * against these tables so they can't drift.
 */

/** Extra `/statistics/{kind}` parameters (`BooksOverTimeQueryDto`); every other kind uses `StatisticsFilterQueryDto`. */
export type LibraryStatParam = "granularity" | "range";

export const LIBRARY_STAT_PARAM_KINDS: Record<
  LibraryStatParam,
  readonly LibraryStatKind[]
> = {
  granularity: ["books-added-over-time"],
  range: ["books-added-over-time"],
};

function describeKinds(kinds: readonly string[]): string {
  return `only to ${kinds.join(", ")}`;
}

function firstUnsupported<P extends string, K extends string>(
  kind: K,
  table: Record<P, readonly K[]>,
  supplied: Partial<Record<P, unknown>>,
): string | null {
  for (const param of Object.keys(table) as P[]) {
    if (supplied[param] == null) continue;
    const kinds = table[param];
    if (!kinds.includes(kind)) {
      return (
        `'${param}' applies ${describeKinds(kinds)}, not ${kind}; ` +
        `BookOrbit rejects it there (400). Omit it for this kind.`
      );
    }
  }
  return null;
}

/** A refusal message when `supplied` holds a parameter this library kind rejects, else null. */
export function unsupportedLibraryStatParam(
  kind: LibraryStatKind,
  supplied: Partial<Record<LibraryStatParam, unknown>>,
): string | null {
  return firstUnsupported(kind, LIBRARY_STAT_PARAM_KINDS, supplied);
}
