# Spec Delta

## Purpose

Defines how the fork's default-mode personal tools (per-user writes and reads, usually on the configured user's own data; BookOrbit's permissions let a superuser or request manager act on other users' smart scopes or requests) are registered, labelled, guarded and bounded, independently of the opt-in admin tools.

## ADDED Requirements

### Requirement: Registered by default

The personal tools SHALL be registered in every configuration, in stdio and HTTP mode alike, without `BOOKORBIT_ADMIN_TOOLS`. Enabling admin tools MUST NOT remove or duplicate them. Server instructions MUST stay unchanged by them.

#### Scenario: Admin off

- **WHEN** the server starts with `BOOKORBIT_ADMIN_TOOLS` unset
- **THEN** `tools/list` contains every upstream tool and every personal tool, and no admin tool

#### Scenario: Admin on

- **WHEN** the server starts with `BOOKORBIT_ADMIN_TOOLS=true`
- **THEN** `tools/list` contains every upstream, personal and admin tool exactly once

### Requirement: Write labelling

Every personal tool that changes server state SHALL have a description starting with `WRITE:` and `readOnlyHint: false`. Tools that delete, trash, purge or overwrite data SHALL set `destructiveHint: true`. Personal reads SHALL use read-only annotations, with `openWorldHint` false.

#### Scenario: Purge is destructive

- **WHEN** a client lists the tools
- **THEN** `purge_annotation` starts with `WRITE:` and has `readOnlyHint: false` and `destructiveHint: true`

#### Scenario: Read is read-only

- **WHEN** a client lists the tools
- **THEN** `get_smart_scope` has `readOnlyHint: true`

### Requirement: Write retry policy

A personal write SHALL NOT be resent after an outcome that may have been applied (a 2xx, 5xx, timeout or lost connection); a request BookOrbit refused with 401, which was never applied, is re-sent once after the session is re-authenticated (refresh token, falling back to password login), as upstream's writes do.

#### Scenario: 401 refusal resent once

- **WHEN** `update_annotation` is called with password authentication and BookOrbit answers the PATCH with 401, which its auth guard sends before any handler runs
- **THEN** the client re-authenticates and sends the PATCH once more, and does not send it a third time

### Requirement: Write outcome reporting

A 5xx, timeout or lost connection after sending a personal write MUST produce a tool error saying the outcome is unconfirmed and naming what to check. A 4xx MUST be reported as a refusal without that note. An authentication failure before sending MUST be reported as not applied.

#### Scenario: Unconfirmed write

- **WHEN** `update_annotation` is called and BookOrbit answers 504
- **THEN** exactly one PATCH was sent and the error says the outcome is unconfirmed and how to check it

#### Scenario: Refusal

- **WHEN** `delete_bookmark` is called and BookOrbit answers 404
- **THEN** the tool returns an error with BookOrbit's message and no unconfirmed note

### Requirement: Input validated before sending

Personal tools SHALL validate IDs as positive integers and enforce the upstream DTO bounds (string lengths, enum values, array sizes) before sending. Invalid input MUST be rejected without any request.

#### Scenario: Too many IDs

- **WHEN** `manage_book_requests` is called with 101 request IDs
- **THEN** the call is rejected and no request is sent

### Requirement: Bounded output

Personal tool output, including error text, SHALL stay at or under about 60,000 characters. A longer result MUST be truncated with a note giving its length and how to narrow the request. The length is the original length, except for `export_annotations`, which stops reading the export at the cap and reports a lower bound.

#### Scenario: Large export

- **WHEN** `export_annotations` returns more than 60,000 characters
- **THEN** the output is truncated and says so, with a lower bound on the export's length ("at least N characters") and the filters to narrow by

#### Scenario: Long error

- **WHEN** a personal tool fails with an error message longer than the cap
- **THEN** only the message is shortened, with its original length and guidance to narrow the request or check BookOrbit's logs, and any outcome note stays whole
