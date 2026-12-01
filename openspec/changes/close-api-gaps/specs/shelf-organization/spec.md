# Spec Delta

## Purpose

Lets the configured user read and manage smart-scope definitions (rule, default sort, visibility) and order their smart scopes and collections, and see which collections contain given books.

## ADDED Requirements

### Requirement: Smart-scope detail

`get_smart_scope(scopeId)` SHALL read `GET /smart-scopes/{id}` and return the scope's name, icon, visibility, `filter` rule and `defaultSort`.

#### Scenario: Read the rule

- **WHEN** called with a scope ID from `list_smart_scopes`
- **THEN** one GET is sent and the result includes `filter` and `defaultSort`

### Requirement: Smart-scope create and update

`create_smart_scope` and `update_smart_scope` SHALL send `POST /smart-scopes` and `PATCH /smart-scopes/{id}` with fields validated like `CreateSmartScopeDto`: name up to 255 characters, icon up to 100, `filter` using the same rule grammar as `query_books`, `defaultSort` using its sort fields, `isPublic`, `syncToKobo` and `coverAspectRatio`. An update MUST require at least one field.

#### Scenario: Create with rule

- **WHEN** `create_smart_scope` is called with a name, icon and a filter rule
- **THEN** one POST is sent with those fields and the created scope ID is returned

#### Scenario: Invalid rule

- **WHEN** the filter uses an operator `query_books` does not accept
- **THEN** the call is rejected before sending

### Requirement: Smart-scope delete

`delete_smart_scope(scopeId)` SHALL send `DELETE /smart-scopes/{id}` under the personal write retry policy (not resent after an outcome that may have been applied); the books are untouched.

#### Scenario: Delete

- **WHEN** called with a scope ID
- **THEN** one DELETE is sent

### Requirement: Reorder smart scopes and collections

`reorder_smart_scopes(order)` and `reorder_collections(order)` SHALL send `POST /smart-scopes/reorder` and `POST /collections/reorder` with the list of `{ id, displayOrder }` pairs, rejecting duplicate IDs before sending.

#### Scenario: Duplicate ID

- **WHEN** `reorder_collections` is called with the same ID twice
- **THEN** the call is rejected before sending

### Requirement: Collection membership

`get_collection_membership(bookIds)` SHALL send `GET /collections?bookIds=<comma-separated IDs>` with 1-50 de-duplicated book IDs and return the user's own collections, each with `memberCount`: how many of the given books (that the user can see) it contains. It is a read and MUST use read-only annotations; because it is a GET, a read-only API key may call it.

#### Scenario: Membership

- **WHEN** called with `bookIds: [1, 2, 1]`
- **THEN** one GET is sent to `/collections?bookIds=1,2` and collections are returned with their `memberCount`
