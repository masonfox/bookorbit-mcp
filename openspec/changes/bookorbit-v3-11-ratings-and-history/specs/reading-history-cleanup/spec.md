# Spec Delta

## Purpose

Lets the user remove their own finished-read history entries for books that have since been deleted from the library, through an explicit, never-retried MCP write.

## ADDED Requirements

### Requirement: Delete a finished read of a deleted book

The server SHALL expose a `delete_reading_history_entry` tool that takes one positive integer `attemptId` and sends exactly one `DELETE /reading-history/<attemptId>` request. A 204 response SHALL be reported as removed, with the `attemptId` echoed.

"Exactly one request" counts attempts at the write, not authentication round trips. With password login, a 401 answer means BookOrbit's authentication guard refused the request before the route ran, so it was not applied; the client then re-authenticates and re-sends the same request once, as it does for every authenticated request and every other write. That single re-send after a successful re-login is not a retry. If re-authentication fails, the write is reported as not sent. A static session token or API key is never re-sent after a 401.

#### Scenario: Re-sent once after a refused 401 with password login

- **WHEN** the client uses password login, BookOrbit answers the first `DELETE /reading-history/77` with 401, and re-login succeeds
- **THEN** the same DELETE is sent once more and its answer decides the outcome; no further request is sent

#### Scenario: Entry removed

- **WHEN** `delete_reading_history_entry` is called with `attemptId: 77` and BookOrbit answers 204
- **THEN** exactly one request `DELETE /reading-history/77` was sent and the tool reports the entry removed for `attemptId` 77

#### Scenario: Invalid id rejected before sending

- **WHEN** the tool is called with `attemptId: 0` or a non-integer
- **THEN** it returns a validation error and sends no request

### Requirement: The tool is a labelled, explicit write

The tool description SHALL start with `WRITE:`, SHALL state that only the user's own finished reads whose `bookId` is null (book deleted) can be removed, and SHALL point to `get_reading_history` for the `attemptId`. Its annotations SHALL be `readOnlyHint: false`, `destructiveHint: true`, `openWorldHint: false`. It SHALL be registered whether or not admin tools are enabled.

#### Scenario: Annotations and label

- **WHEN** a client lists tools with admin tools off
- **THEN** `delete_reading_history_entry` is listed, its description starts with `WRITE:`, and it has `readOnlyHint: false` and `destructiveHint: true`

### Requirement: Not-found is explained, not retried

A 404 from the delete route SHALL be reported as a tool error whose hint says the read was not found, is not the user's, or still belongs to an existing book (only reads with a null `bookId` can be removed), and that `get_reading_history` shows the candidates. The request SHALL NOT be retried.

#### Scenario: Read of an existing book

- **WHEN** BookOrbit answers 404 `Read not found`
- **THEN** exactly one request was sent and the tool error includes the hint about null `bookId` and `get_reading_history`

### Requirement: Uncertain outcomes are reported, never retried

When the request may have reached BookOrbit but its outcome is unconfirmed (a dropped connection, a gateway error or a timeout after sending), the tool SHALL send no second request and SHALL report the outcome as unconfirmed, advising a check with `get_reading_history` before trying again.

#### Scenario: Gateway error after sending

- **WHEN** BookOrbit answers 502 to the delete
- **THEN** exactly one request was sent and the tool error says the removal is unconfirmed and to check `get_reading_history`
