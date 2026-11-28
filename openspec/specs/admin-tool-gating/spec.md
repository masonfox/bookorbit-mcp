# admin-tool-gating Specification

## Purpose

TBD - created by archiving change add-admin-tools-and-inbound-auth. Update Purpose after archive.

## Requirements

### Requirement: Opt-in admin switch

The server SHALL read `BOOKORBIT_ADMIN_TOOLS`. The values `true`, `1`, `yes` and `on` (case-insensitive, trimmed) MUST enable admin tools. Unset, empty, `false`, `0`, `no` and `off` MUST disable them. Any other value MUST stop startup with an error that lists the accepted values.

#### Scenario: Default off

- **WHEN** `BOOKORBIT_ADMIN_TOOLS` is unset
- **THEN** `tools/list` returns exactly the upstream tool set and no admin tool

#### Scenario: Enabled

- **WHEN** `BOOKORBIT_ADMIN_TOOLS=yes`
- **THEN** `tools/list` includes every admin tool in addition to the upstream tools

#### Scenario: Unrecognized value

- **WHEN** `BOOKORBIT_ADMIN_TOOLS=enabled`
- **THEN** startup fails with a message that lists the accepted values

### Requirement: Same surface in stdio and HTTP

Admin gating SHALL apply the same way in stdio mode and HTTP mode, so both advertise an identical tool list for the same configuration.

#### Scenario: Both transports

- **WHEN** admin tools are enabled
- **THEN** stdio and HTTP mode both list the same admin tools

### Requirement: Admin server instructions

When admin tools are enabled, the server instructions sent in `initialize` SHALL be the upstream text followed by a short admin addendum, under 400 characters. The addendum says admin tools change library-wide state, should be used only on explicit request, and that IDs come from discovery tools. With admin off, the instructions MUST equal upstream's.

#### Scenario: Instructions with admin on

- **WHEN** a client initializes with admin tools enabled
- **THEN** the instructions start with the upstream text and end with the admin addendum

### Requirement: Write labelling and annotations

Every admin tool that can change server state SHALL have a description starting with `WRITE:` and `readOnlyHint: false`. Tools that discard, delete or overwrite data SHALL set `destructiveHint: true`. Read-only admin tools SHALL use read-only annotations. `openWorldHint` SHALL be true only when the operation contacts external metadata providers.

#### Scenario: Discard is destructive

- **WHEN** a client lists tools with admin enabled
- **THEN** `book_dock_discard` has a `WRITE:` description and `destructiveHint: true`

#### Scenario: Read tool annotations

- **WHEN** a client lists tools with admin enabled
- **THEN** `get_book_dock_summary` has `readOnlyHint: true`

### Requirement: Writes never retried

An admin write SHALL be sent at most once per tool call. A 5xx, timeout or lost connection after sending MUST produce a tool error saying the outcome is unconfirmed and naming what to check before trying again. A 4xx MUST be reported as a refusal. An authentication failure before sending MUST be reported as not applied.

#### Scenario: 502 on a write

- **WHEN** BookOrbit answers 502 to an admin write
- **THEN** exactly one request was sent, and the tool error says the outcome is unconfirmed and how to check it

#### Scenario: 403 on a write

- **WHEN** BookOrbit answers 403 with `API_KEY_READ_ONLY`
- **THEN** the tool error reports the refusal with the permission hint and no unconfirmed-outcome note

### Requirement: Bounded output

Admin tool output SHALL stay at or under about 60,000 characters. A longer result MUST be truncated, and the output MUST say it was truncated, give the original length, and say how to narrow the request (paging, limits or filters).

#### Scenario: Oversized response

- **WHEN** an admin read returns a 200,000-character body
- **THEN** the tool output stays within the cap and includes a truncation note

### Requirement: One-based paging

Admin tools that page SHALL accept one-based `page` values and translate them to whatever BookOrbit expects for that endpoint. Returned page numbers MUST also be one-based.

#### Scenario: Book Dock page 1

- **WHEN** `list_book_dock_files` is called with `page: 1`
- **THEN** the upstream request asks for the first page
