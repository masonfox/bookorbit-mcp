# Spec Delta

## Purpose

Lets the configured user correct their own reading history (attempts, rereads, per-read ratings) and set the personal note shown by `get_book`, through dedicated default-mode tools.

## ADDED Requirements

### Requirement: Reading attempt edits

`create_reading_attempt`, `update_reading_attempt` and `delete_reading_attempt` SHALL send `POST /books/{bookId}/reading-attempts`, `PATCH /books/{bookId}/reading-attempts/{attemptId}` and `DELETE /books/{bookId}/reading-attempts/{attemptId}`. `outcome` MUST be `completed`, `skimmed` or `abandoned`; dates MUST be valid `YYYY-MM-DD` dates with the start not after the end; an update MUST require at least one field.

#### Scenario: Backfill a finished read

- **WHEN** `create_reading_attempt` is called with `outcome: "completed", startedOn: "2025-01-02", endedOn: "2025-01-20"`
- **THEN** one POST is sent with those fields and the created attempt is returned

#### Scenario: Dates out of order

- **WHEN** `startedOn` is after `endedOn`
- **THEN** the call is rejected before sending

### Requirement: Start a reread

`start_reread(bookId, resetProgress?)` SHALL send `POST /books/{bookId}/reading-attempts/start-reread` under the personal write retry policy (not resent after an outcome that may have been applied), with `resetProgress` only when supplied.

#### Scenario: Reread with reset

- **WHEN** called with `resetProgress: true`
- **THEN** one POST is sent with `{ resetProgress: true }`

### Requirement: Per-read rating

`set_read_rating(attemptId, rating)` SHALL send `PATCH /reading-history/{attemptId}/rating` with whole stars 1-5 or null to clear. Its description MUST distinguish it from `set_rating`, which rates the book.

#### Scenario: Clear rating

- **WHEN** called with `rating: null`
- **THEN** one PATCH is sent with `{ rating: null }`

### Requirement: Personal note

`set_personal_note(bookId, note)` SHALL send `PATCH /books/{bookId}/personal-note` with a note of at most 10,000 characters, or null to clear it.

#### Scenario: Too long

- **WHEN** the note exceeds 10,000 characters
- **THEN** the call is rejected before sending

#### Scenario: Set note

- **WHEN** called with `bookId: 8, note: "Lent to Sam"`
- **THEN** one `PATCH /books/8/personal-note` is sent with `{ note: "Lent to Sam" }`
