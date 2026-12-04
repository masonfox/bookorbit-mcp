# Spec Delta

## Purpose

Defines how the user's own (per-user) star rating is written through the MCP and how its exact half-star value is reported by read tools, matching BookOrbit v3.11.0's half-star personal ratings.

## ADDED Requirements

### Requirement: Half-star rating values are accepted

`set_rating` SHALL accept a `rating` of exactly 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5 or 5, or `null` to clear, and SHALL send that value unchanged to `POST /books/bulk-set-rating`.

#### Scenario: Half-star value is sent

- **WHEN** `set_rating` is called with `bookIds: [12]` and `rating: 4.5`
- **THEN** exactly one request `POST /books/bulk-set-rating` is sent with body `{ "bookIds": [12], "rating": 4.5 }`

#### Scenario: Whole-star value still works

- **WHEN** `set_rating` is called with `rating: 3`
- **THEN** the request body carries `"rating": 3`

#### Scenario: Clearing still works

- **WHEN** `set_rating` is called with `rating: null`
- **THEN** the request body carries `"rating": null`

### Requirement: Off-scale rating values are rejected before sending

`set_rating` SHALL reject any `rating` that is not `null` and not one of the ten half-star values, with a validation error and without sending a request.

#### Scenario: Zero is rejected

- **WHEN** `set_rating` is called with `rating: 0`
- **THEN** the tool returns a validation error and no request is sent

#### Scenario: Non-half-step value is rejected

- **WHEN** `set_rating` is called with `rating: 4.25`
- **THEN** the tool returns a validation error and no request is sent

#### Scenario: Out-of-range value is rejected

- **WHEN** `set_rating` is called with `rating: 5.5`
- **THEN** the tool returns a validation error and no request is sent

### Requirement: Rating guidance does not claim a metadata-edit permission

The `set_rating` description and any error hint for `POST /books/bulk-set-rating` SHALL NOT state that setting a personal rating requires the `library_edit_metadata` permission. The description SHALL state that half-star values are accepted.

#### Scenario: Description reflects v3.11 behavior

- **WHEN** a client lists tools
- **THEN** the `set_rating` description mentions half stars (0.5-5) and does not mention `library_edit_metadata`

#### Scenario: 403 falls back to the generic permission hint

- **WHEN** `POST /books/bulk-set-rating` answers 403 with message `Missing permission: library_edit_metadata`
- **THEN** the tool error shows the generic hint naming the missing permission, and does not say ratings require that permission despite being personal

### Requirement: Read tools report the exact rating

Every read tool that reports a book's or a read's `rating` SHALL also report `ratingExact`, set to BookOrbit's `ratingExact` when it is a number, otherwise to `rating` (or `null` when unrated). `rating` SHALL keep BookOrbit's whole-star value. This applies to `get_book`, `get_reading_history` reads and `get_reading_attempts` attempts.

#### Scenario: Half-star rating is reported exactly

- **WHEN** BookOrbit returns a book with `rating: 5` and `ratingExact: 4.5`
- **THEN** `get_book` returns `rating: 5` and `ratingExact: 4.5`

#### Scenario: Whole-star rating falls back

- **WHEN** BookOrbit returns a finished read with `rating: 4` and `ratingExact: null`
- **THEN** `get_reading_history` returns that read with `rating: 4` and `ratingExact: 4`

#### Scenario: Older server without the field

- **WHEN** BookOrbit returns an attempt with `rating: 3` and no `ratingExact` key
- **THEN** `get_reading_attempts` returns that attempt with `ratingExact: 3`

#### Scenario: Unrated

- **WHEN** BookOrbit returns `rating: null` and no `ratingExact`
- **THEN** the tool returns `rating: null` and `ratingExact: null`

### Requirement: Book-list items carry the rating when BookOrbit sends it

Book-list items from `query_books`, the search tools and the browse, shelf, series, genre and collection listings SHALL include `rating` and `ratingExact` (with the same fallback) whenever BookOrbit's item has a `rating` key. They SHALL omit both when it does not, so that absence is not misread as unrated.

#### Scenario: Card with a half-star rating

- **WHEN** `query_books` receives an item with `rating: 4` and `ratingExact: 3.5`
- **THEN** the returned book has `rating: 4` and `ratingExact: 3.5`

#### Scenario: Card without a rating key

- **WHEN** a search hit item has no `rating` key
- **THEN** the returned book has neither `rating` nor `ratingExact`
