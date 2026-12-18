# Spec Delta

## Purpose

`scripts/generate-route-catalog.mts` builds `src/admin-routes.json` from a BookOrbit checkout. It resolves the route path forms BookOrbit v3.13.0 uses, and fails loudly on anything it cannot resolve.

## ADDED Requirements

### Requirement: Resolve property-access and workspace-package path constants

Besides string literals, identifiers, arrays and `{ path }` objects, a path argument SHALL resolve when it is a property access `X.y` on a `const` object literal (optionally `as const`/`satisfies`). Constants SHALL resolve when declared locally, imported relatively, or imported from `@bookorbit/types` (`packages/types/src/index.ts`, following `export * from`). An unresolvable expression SHALL stop generation with an error naming the file and expression; it SHALL never be skipped.

#### Scenario: Property access from the types package

- **WHEN** a fixture controller has `@Get(LIBRARY_STATS_ROUTES.overview)`, with `LIBRARY_STATS_ROUTES` imported from `@bookorbit/types` and defined `as const` in a module re-exported by the package index
- **THEN** the catalog contains `GET /statistics/library-overview`

#### Scenario: Imported string constant

- **WHEN** a fixture controller has `@Post(STATISTICS_BOOKS_QUERY_ROUTE)` imported from `@bookorbit/types` with `@KeyReadSafe()`
- **THEN** the catalog contains `POST /statistics/books/query` with `readKeySafe: true`

#### Scenario: Unresolvable expression

- **WHEN** a fixture path argument is `ROUTES[name]` or refers to a missing property
- **THEN** generation throws an error that names the file and the expression

### Requirement: Catalog matches the pinned BookOrbit version

The committed catalog SHALL be generated from BookOrbit `v3.13.0` and `ROUTE_CATALOG_VERSION` SHALL be `"v3.13.0"`. Running the generator twice on the same checkout SHALL produce byte-identical output, and running it on `v3.12.0` SHALL reproduce the previous v3.12.0 catalog byte for byte.

#### Scenario: v3.13.0 catalog

- **WHEN** the generator runs against a `v3.13.0` checkout
- **THEN** it writes 1021 routes, 126 `apiKeyForbidden` and 25 `readKeySafe`, including `GET /statistics/library-overview` and without `GET /statistics/summary`
