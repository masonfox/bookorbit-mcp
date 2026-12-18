# Spec Delta

## Purpose

Read tools understand BookOrbit v3.13.0 CAWPILE ratings: they can filter and sort by them and don't drop them from book and history payloads. CAWPILE writes are out of scope.

## ADDED Requirements

### Requirement: CAWPILE filter fields

`query_books` rule validation SHALL accept BookOrbit's `CAWPILE_RULE_FIELDS` (`cawpileScore`, `cawpileKind`, `cawpileC` … `cawpileE`) with BookOrbit's operator table and value checks, and SHALL reject an invalid CAWPILE rule before any request is sent.

#### Scenario: Operators and values

- **WHEN** a CAWPILE rule is validated
- **THEN** `cawpileKind` allows `eq`/`notEq` with `"fiction"` or `"nonfiction"`; the other fields allow `eq`, `notEq`, `gt`, `gte`, `lt`, `lte`, `between`, `isEmpty`, `isNotEmpty`; `cawpileScore` values (and `valueTo`) are numbers 1-10 with at most one decimal; slot values are whole numbers 1-10; `isEmpty`/`isNotEmpty` take no value

#### Scenario: Valid CAWPILE filters pass

- **WHEN** `query_books` is called with rules `cawpileScore gte 7.5`, `cawpileKind eq "fiction"` and `cawpileC between 6 and 9`
- **THEN** the query validates and `POST /books/query` is sent with those rules unchanged

#### Scenario: Invalid CAWPILE filters fail

- **WHEN** a rule is `cawpileKind gt "fiction"`, `cawpileC eq 7.5`, `cawpileScore eq 11`, `cawpileScore eq 7.25` or `cawpileKind eq "poetry"`
- **THEN** validation fails and no request is sent

### Requirement: CAWPILE sort fields

`query_books` sort validation SHALL accept `cawpileScore` and `cawpileC` … `cawpileE` as sort fields, and SHALL reject `cawpileKind`.

#### Scenario: Sort by CAWPILE score

- **WHEN** `query_books` is called with `sort: [{ field: "cawpileScore", dir: "desc" }]`
- **THEN** the query validates and the sort is sent unchanged

### Requirement: CAWPILE payloads are kept

`get_book` and each item of `get_reading_history` SHALL include `cawpile` whenever BookOrbit's payload has that key: the object `{ variant, scores, score }` unchanged, or `null`. They SHALL omit it when BookOrbit omits it. `get_reading_attempts` SHALL keep passing each attempt's `cawpile` through.

#### Scenario: Book with a CAWPILE rating

- **WHEN** BookOrbit's book detail has `cawpile: { variant: "fiction", scores: { c: 8, a: 7, w: 9, p: 6, i: 8, l: 7, e: 9 }, score: 7.7 }`
- **THEN** `get_book` returns the same `cawpile` object

#### Scenario: Unrated read

- **WHEN** a reading-history item has `cawpile: null`
- **THEN** that `get_reading_history` item has `cawpile: null`
