export const LIBRARY_STATS_ROUTES = {
  overview: "library-overview",
  formats: "library-formats",
} as const;

type RouteMap = Record<string, Record<string, string>>;

export const NESTED_ROUTES = {
  cards: { growth: "library-growth" },
} satisfies RouteMap;

export const STATISTICS_BOOKS_QUERY_ROUTE = "books/query";
