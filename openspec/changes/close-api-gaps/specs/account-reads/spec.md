# Spec Delta

## Purpose

Gives the configured user read-only access to their notifications, achievements, browse counts, the valid metadata provider names, and audiobook listening state, without the admin escape hatch.

## ADDED Requirements

### Requirement: Notifications

`list_notifications(page?, pageSize?)` SHALL read `GET /notifications` with BookOrbit's `limit`/`offset` (limit at most 100) translated from one-based paging, and include the unread count from `GET /notifications/unread-count`.

#### Scenario: Second page

- **WHEN** called with `page: 2, pageSize: 20`
- **THEN** `GET /notifications?limit=20&offset=20` and the unread count are read

### Requirement: Achievements

`get_achievements(kind)` SHALL read `GET /achievements` for `kind: "catalogue"` and `GET /achievements/hints` for `kind: "hints"`.

#### Scenario: Hints

- **WHEN** called with `kind: "hints"`
- **THEN** one `GET /achievements/hints` is sent

### Requirement: Browse counts

`get_browse_counts()` SHALL read `GET /browse-counts` and return the counts behind the browse tabs.

#### Scenario: Counts

- **WHEN** called
- **THEN** one GET is sent and its body is returned

### Requirement: Metadata providers

`list_metadata_providers(kind)` SHALL read `GET /metadata-fetch/providers` for `kind: "book"` and `GET /authors/metadata/providers` for `kind: "author"`, and its description MUST say these are the valid `providers` values for `search_requestable_books` and `search_author_metadata`.

#### Scenario: Author providers

- **WHEN** called with `kind: "author"`
- **THEN** one `GET /authors/metadata/providers` is sent

### Requirement: Audiobook state

`get_audiobook_state(bookId, kind)` SHALL read `GET /audiobooks/{bookId}/bookmarks`, `/playback-state` or `/manifest` for `kind` of `bookmarks`, `playback-state` or `manifest`, within the output cap. It returns listening state and track metadata only, never audio content.

#### Scenario: Playback state

- **WHEN** called with `bookId: 3, kind: "playback-state"`
- **THEN** one `GET /audiobooks/3/playback-state` is sent
