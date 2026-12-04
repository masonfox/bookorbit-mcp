# Spec Delta

## MODIFIED Requirements

### Requirement: Opt-in admin switch

The server SHALL read `BOOKORBIT_ADMIN_TOOLS`. The values `true`, `1`, `yes` and `on` (case-insensitive, trimmed) MUST enable admin tools. Unset, empty, `false`, `0`, `no` and `off` MUST disable them. Any other value MUST stop startup with an error that lists the accepted values.

#### Scenario: Default off

- **WHEN** `BOOKORBIT_ADMIN_TOOLS` is unset
- **THEN** `tools/list` returns exactly the upstream tool set plus the fork's personal tools, and no admin tool

#### Scenario: Enabled

- **WHEN** `BOOKORBIT_ADMIN_TOOLS=yes`
- **THEN** `tools/list` includes every admin tool in addition to the upstream and personal tools

#### Scenario: Unrecognized value

- **WHEN** `BOOKORBIT_ADMIN_TOOLS=enabled`
- **THEN** startup fails with a message that lists the accepted values
