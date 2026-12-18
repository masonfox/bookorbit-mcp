import { z } from "zod";
import { USER_STAT_KINDS, type UserStatKind } from "./types.js";

/**
 * Which optional query parameters each statistics route accepts. BookOrbit
 * validates queries with `forbidNonWhitelisted`, so a parameter the route's DTO
 * doesn't declare is rejected with 400 rather than ignored. `libraryIds` is
 * accepted by every kind and isn't listed. Every `/statistics/{kind}` route takes
 * `StatisticsFilterQueryDto` (`libraryIds` only), so the library kinds have no table.
 * Both the client and the tools check against these tables so they can't drift.
 */

/**
 * The `libraryIds` filter shared by every statistics tool: repeated `libraryIds=<id>` keys.
 * Library ids are serial, so only positive integers are accepted.
 */
export function libraryIdsSchema() {
  return z
    .array(z.number().int().positive())
    .optional()
    .describe(
      "Restrict to these library ids. When omitted, BookOrbit counts every library the user " +
        "can see except those they hide from Statistics; an explicit id still counts a " +
        "hidden library.",
    );
}

/** Extra `/user-statistics/{kind}` parameters (BookOrbit v3.13.0 DTOs). */
export type UserStatParam = "period" | "day" | "stage" | "medium" | "year" | "week";

/** Kinds served with `ReadingStatsQueryDto` (`period`). */
const READING_STATS_DTO_KINDS = [
  "reading-year",
  "reading-calendar",
  "reading-rhythm",
  "nightstand",
  "finished-books",
  "genre-hours",
  "where-you-stop",
  "session-length",
] as const satisfies readonly UserStatKind[];

export const USER_STAT_PARAM_KINDS: Record<UserStatParam, readonly UserStatKind[]> = {
  // ReadingStatsQueryDto, and StoppedBooksQueryDto which extends it.
  period: [...READING_STATS_DTO_KINDS, "where-you-stop-books"],
  // Path parameter of /user-statistics/reading-day/:day.
  day: ["reading-day"],
  // StoppedBooksQueryDto.
  stage: ["where-you-stop-books"],
  medium: ["where-you-stop-books"],
  // UserSessionTimelineQueryDto.
  year: ["session-timeline"],
  week: ["session-timeline"],
};

/** Parameters a kind cannot be sent without. */
export const USER_STAT_REQUIRED_PARAMS: Partial<
  Record<UserStatKind, readonly UserStatParam[]>
> = {
  "reading-day": ["day"],
  "where-you-stop-books": ["stage"],
};

/** `ReadingStatsQueryDto.period`: a four-digit year or `last-12-months`. */
export const READING_STATS_PERIOD_PATTERN = /^(\d{4}|last-12-months)$/;

/** `StoppedBooksQueryDto` values. */
export const STOP_STAGES = ["before-25", "25-to-50", "50-to-75", "after-75"] as const;
export const STOP_MEDIA = ["all", "reading", "listening"] as const;

const DATE_KEY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A real calendar date as `YYYY-MM-DD` (BookOrbit's `isDateKey`; year 0 is refused). */
export function isDateKey(value: string): boolean {
  const match = DATE_KEY_PATTERN.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (year === 0) return false;
  const date = new Date(Date.UTC(2000, month - 1, day));
  date.setUTCFullYear(year);
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() + 1 === month &&
    date.getUTCDate() === day
  );
}

/**
 * The request path of a reading kind. The value doubles as the path segment, except
 * `reading-day` (`reading-day/<day>`) and `where-you-stop-books` (`where-you-stop/books`).
 */
export function userStatisticPath(kind: UserStatKind, day?: string): string {
  if (kind === "reading-day") {
    if (day == null || !isDateKey(day)) {
      throw new Error(`'day' must be a real YYYY-MM-DD date for reading-day.`);
    }
    return `/user-statistics/reading-day/${day}`;
  }
  if (kind === "where-you-stop-books") return "/user-statistics/where-you-stop/books";
  return `/user-statistics/${kind}`;
}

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

/** A refusal message when `supplied` holds a parameter this reading kind rejects, else null. */
export function unsupportedUserStatParam(
  kind: UserStatKind,
  supplied: Partial<Record<UserStatParam, unknown>>,
): string | null {
  return firstUnsupported(kind, USER_STAT_PARAM_KINDS, USER_STAT_KINDS, supplied);
}

/** A refusal message when `supplied` lacks a parameter this reading kind requires, else null. */
export function missingUserStatParam(
  kind: UserStatKind,
  supplied: Partial<Record<UserStatParam, unknown>>,
): string | null {
  for (const param of USER_STAT_REQUIRED_PARAMS[kind] ?? []) {
    if (supplied[param] == null) {
      return `'${param}' is required for ${kind}; BookOrbit rejects the request without it.`;
    }
  }
  return null;
}

/**
 * Every pre-send check for a reading kind: misplaced or missing parameters and invalid
 * `period`/`day` values. Returns the first refusal message, or null.
 */
export function userStatRefusal(
  kind: UserStatKind,
  supplied: Partial<Record<UserStatParam, unknown>>,
): string | null {
  const refusal =
    unsupportedUserStatParam(kind, supplied) ?? missingUserStatParam(kind, supplied);
  if (refusal) return refusal;
  const { period, day } = supplied;
  if (period != null && !READING_STATS_PERIOD_PATTERN.test(String(period))) {
    return `'period' must be a four-digit year or last-12-months, not ${JSON.stringify(period)}.`;
  }
  if (day != null && !isDateKey(String(day))) {
    return `'day' must be a real YYYY-MM-DD date, not ${JSON.stringify(day)}.`;
  }
  return null;
}
