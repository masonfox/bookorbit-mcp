# Spec Delta

## Purpose

Library-wide statistics tools read the BookOrbit v3.13.0 Library Stats cards and send only the parameters those routes accept.

## ADDED Requirements

### Requirement: Library statistic kinds match BookOrbit v3.13.0

`get_library_statistic` SHALL accept exactly the 14 `LIBRARY_STATS_ROUTES` segments of v3.13.0 (`library-overview` … `library-growth`) plus `genre-distribution` and `metadata-score-distribution`. It SHALL fetch each kind with `GET /statistics/<kind>` and return `{ kind, data }` with BookOrbit's body unchanged.

#### Scenario: The kind list is exact

- **WHEN** the tool's `kind` enum is read
- **THEN** it is `library-overview`, `library-health`, `library-formats`, `library-storage`, `library-genres`, `library-series`, `library-published`, `library-length`, `library-languages`, `library-narrators`, `library-read`, `library-authors`, `library-publishers`, `library-growth`, `genre-distribution`, `metadata-score-distribution`

#### Scenario: A card is fetched

- **WHEN** `get_library_statistic` is called with `kind: "library-authors"`
- **THEN** exactly one request `GET /statistics/library-authors` is sent and the tool returns `{ kind: "library-authors", data: <body> }`

#### Scenario: A removed kind is rejected

- **WHEN** `get_library_statistic` is called with `kind: "top-authors"` (or any other kind removed in v3.13.0)
- **THEN** input validation fails and no request is sent

### Requirement: Library statistics send only libraryIds

Every library statistic request, and `get_library_stats`, SHALL send `libraryIds` as one repeated `libraryIds=<id>` query key per id, and no other query key. `libraryIds` SHALL accept only positive integers. The tool SHALL NOT accept `granularity` or `range`.

#### Scenario: libraryIds encoding

- **WHEN** `get_library_statistic` is called with `kind: "library-formats"` and `libraryIds: [1, 2]`
- **THEN** the request URL is `/statistics/library-formats?libraryIds=1&libraryIds=2`

#### Scenario: No filter

- **WHEN** `libraryIds` is omitted
- **THEN** the request URL has no query string

#### Scenario: Retired parameters are never sent

- **WHEN** a caller passes `granularity` or `range`
- **THEN** no request carries either key

### Requirement: Library totals come from the overview card

`get_library_stats` SHALL fetch `GET /statistics/library-overview`, with optional `libraryIds`, and return BookOrbit's overview body (`books`, `addedThisYear`, `storageBytes`, `authors`, `series`, `publishers`, `medianScore`, `lowScoreCount`, `libraryIds`) unchanged. It SHALL NOT request `/statistics/summary`. `get_library`'s per-library statistics SHALL keep using `GET /libraries/<id>/stats`.

#### Scenario: Totals for all libraries

- **WHEN** `get_library_stats` is called with no arguments
- **THEN** exactly one request `GET /statistics/library-overview` is sent and the overview body is returned

#### Scenario: Totals for selected libraries

- **WHEN** `get_library_stats` is called with `libraryIds: [3]`
- **THEN** the request is `GET /statistics/library-overview?libraryIds=3`
