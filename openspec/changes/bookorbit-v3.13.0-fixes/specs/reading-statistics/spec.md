# Spec Delta

## Purpose

The personal reading-statistics chart tool reads BookOrbit v3.13.0's My Reading cards and the surviving session timeline. It never calls an App-Attest-guarded route, and it refuses any parameter a card's DTO would reject before sending.

## ADDED Requirements

### Requirement: Reading statistic kinds match BookOrbit v3.13.0

`get_reading_statistic` SHALL accept exactly `session-timeline` and the unguarded v3.13.0 My Reading cards, and no kind SHALL map to an `activity-*` route. `reading-day` SHALL request `/user-statistics/reading-day/<day>`, `where-you-stop-books` SHALL request `/user-statistics/where-you-stop/books`, and every other kind SHALL request `/user-statistics/<kind>`. The tool SHALL return `{ kind, data }` with BookOrbit's body unchanged.

#### Scenario: The kind list is exact

- **WHEN** the tool's `kind` enum is read
- **THEN** it is `session-timeline`, `reading-year`, `reading-calendar`, `reading-day`, `reading-rhythm`, `nightstand`, `finished-books`, `genre-hours`, `where-you-stop`, `where-you-stop-books`, `session-length`

#### Scenario: A removed kind is rejected

- **WHEN** `get_reading_statistic` is called with `kind: "daily-reading"`
- **THEN** input validation fails and no request is sent

#### Scenario: Card with a path date

- **WHEN** `get_reading_statistic` is called with `kind: "reading-day"`, `day: "2026-12-01"` and `libraryIds: [2]`
- **THEN** the request is `GET /user-statistics/reading-day/2026-12-01?libraryIds=2`

#### Scenario: Stopped books

- **WHEN** `get_reading_statistic` is called with `kind: "where-you-stop-books"`, `stage: "25-to-50"`, `medium: "listening"` and `period: "last-12-months"`
- **THEN** the request is `GET /user-statistics/where-you-stop/books` with exactly the query keys `period`, `stage` and `medium`

### Requirement: Per-kind parameters follow the v3.13.0 DTOs

Every kind SHALL accept `libraryIds` (positive integers, repeated keys). Other parameters SHALL be accepted only by the kinds whose v3.13.0 DTO declares them (table in design.md). `day` is required for `reading-day` and `stage` for `where-you-stop-books`. A misplaced or missing parameter SHALL be refused, naming it, before any request is sent, in both the tool and the client. `days`, `comparePrevious` and `goalBooks` SHALL NOT be accepted.

#### Scenario: Parameter table

- **WHEN** parameters are checked
- **THEN** `period` (a four-digit year or `last-12-months`) applies to `reading-year`, `reading-calendar`, `reading-rhythm`, `nightstand`, `finished-books`, `genre-hours`, `where-you-stop`, `session-length` and `where-you-stop-books`; `year` (1970-2100) and `week` (1-53) apply to `session-timeline`; `day` (a real `YYYY-MM-DD` date) applies to `reading-day`; `stage` (`before-25`, `25-to-50`, `50-to-75`, `after-75`) and `medium` (`all`, `reading`, `listening`) apply to `where-you-stop-books`

#### Scenario: Parameter on the wrong kind

- **WHEN** `get_reading_statistic` is called with `kind: "session-timeline"` and `period: "2026"`
- **THEN** the tool fails with a message that `period` does not apply to `session-timeline`, and no request is sent

#### Scenario: Missing required parameter

- **WHEN** `get_reading_statistic` is called with `kind: "where-you-stop-books"` and no `stage`, or `kind: "reading-day"` and no `day`
- **THEN** the tool fails, naming the missing parameter, and no request is sent

#### Scenario: Invalid values

- **WHEN** `period` is `"2026-01"` or `day` is `"2026-02-30"`
- **THEN** the tool fails before sending

### Requirement: Reading totals stay on the summary route

`get_reading_stats` SHALL keep requesting `GET /user-statistics/summary`.

#### Scenario: Summary unchanged

- **WHEN** `get_reading_stats` is called
- **THEN** exactly one request `GET /user-statistics/summary` is sent
