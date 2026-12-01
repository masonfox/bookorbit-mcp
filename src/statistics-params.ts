import { USER_STAT_KINDS, type LibraryStatKind, type UserStatKind } from "./types.js";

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

/** Extra `/user-statistics/{kind}` parameters. */
export type UserStatParam = "days" | "comparePrevious" | "year" | "week" | "goalBooks";

/** Kinds served with `UserDailyReadingQueryDto` (`days`, `comparePrevious`). */
const DAILY_READING_DTO_KINDS = USER_STAT_KINDS.filter((k) => k !== "session-timeline");

export const USER_STAT_PARAM_KINDS: Record<UserStatParam, readonly UserStatKind[]> = {
  // UserDailyReadingQueryDto, and UserGoalTrajectoryQueryDto which extends it.
  days: DAILY_READING_DTO_KINDS,
  comparePrevious: DAILY_READING_DTO_KINDS,
  // UserSessionTimelineQueryDto (extends UserStatisticsFilterQueryDto: no days).
  year: ["session-timeline"],
  week: ["session-timeline"],
  // UserGoalTrajectoryQueryDto.
  goalBooks: ["goal-trajectory"],
};

function describeKinds(kinds: readonly string[], all: readonly string[]): string {
  if (kinds.length === 1) return `only to ${kinds[0]}`;
  const excluded = all.filter((k) => !kinds.includes(k));
  if (excluded.length > 0 && excluded.length < kinds.length) {
    return `to every kind except ${excluded.join(", ")}`;
  }
  return `only to ${kinds.join(", ")}`;
}

function firstUnsupported<P extends string, K extends string>(
  kind: K,
  table: Record<P, readonly K[]>,
  allKinds: readonly K[],
  supplied: Partial<Record<P, unknown>>,
): string | null {
  for (const param of Object.keys(table) as P[]) {
    if (supplied[param] == null) continue;
    const kinds = table[param];
    if (!kinds.includes(kind)) {
      return (
        `'${param}' applies ${describeKinds(kinds, allKinds)}, not ${kind}; ` +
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
  return firstUnsupported(kind, LIBRARY_STAT_PARAM_KINDS, [], supplied);
}

/** A refusal message when `supplied` holds a parameter this reading kind rejects, else null. */
export function unsupportedUserStatParam(
  kind: UserStatKind,
  supplied: Partial<Record<UserStatParam, unknown>>,
): string | null {
  return firstUnsupported(kind, USER_STAT_PARAM_KINDS, USER_STAT_KINDS, supplied);
}
