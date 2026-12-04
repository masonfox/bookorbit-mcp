# Spec Delta

## Purpose

Defines which query parameters the statistics chart tools send for each chart kind, so every request matches BookOrbit's per-route DTO under its `forbidNonWhitelisted` validation.

## ADDED Requirements

### Requirement: Library statistic parameters per kind

`get_library_statistic` SHALL send `granularity` and `range` only for `kind: "books-added-over-time"`. For every other kind, a call that supplies either MUST be refused before sending with a message naming the parameter and the one kind that accepts it. `libraryIds` SHALL be sent for every kind.

#### Scenario: Supported kind

- **WHEN** called with `kind: "books-added-over-time", granularity: "yearly", range: "all-time"`
- **THEN** one `GET /statistics/books-added-over-time?granularity=yearly&range=all-time` is sent

#### Scenario: Unsupported kind refused

- **WHEN** called with `kind: "top-authors", range: "last-year"`
- **THEN** no request is sent and the error says `range` applies only to `books-added-over-time`

### Requirement: Reading statistic parameters per kind

`get_reading_statistic` SHALL accept, besides `libraryIds`: `year`/`week` only for `session-timeline`; `days`, `comparePrevious` and `goalBooks` only for `goal-trajectory`; `days` and `comparePrevious` for the other 14 kinds. A parameter the kind does not accept MUST be refused before sending, naming the parameter and the kinds that accept it.

#### Scenario: Session timeline

- **WHEN** called with `kind: "session-timeline", year: 2026, week: 10`
- **THEN** one `GET /user-statistics/session-timeline?year=2026&week=10` is sent

#### Scenario: days refused for session timeline

- **WHEN** called with `kind: "session-timeline", days: 30`
- **THEN** no request is sent and the error names `days`

#### Scenario: goalBooks only for goal trajectory

- **WHEN** called with `kind: "daily-reading", goalBooks: 12`
- **THEN** no request is sent; with `kind: "goal-trajectory", goalBooks: 12` the parameter is sent

### Requirement: Accurate descriptions

The tool descriptions SHALL state which kinds accept each optional parameter and that other combinations are rejected, and MUST NOT say that unused parameters are ignored.

#### Scenario: Description text

- **WHEN** a client lists the tools
- **THEN** neither statistics description says the server ignores parameters
