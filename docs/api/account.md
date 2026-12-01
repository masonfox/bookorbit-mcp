# Account reads (fork)

Fork personal tools, registered in every configuration (`src/personal-read-tools.ts`). They are read-only GETs on the configured user's own data, with read-only annotations, wrapped in the standard read guard (a GET is retried once on 502/503/504 or a network error, like every upstream read) and capped at about 60,000 characters of output. Audited against BookOrbit v3.10.0. None of these routes is `@RequireAppAttest` or interactive-only (`apiKeyForbidden: false` in `src/admin-routes.json`), so API keys may call them.

## Notifications

`list_notifications(page = 1, pageSize = 20)` reads, in order:

1. `GET /api/v1/notifications?limit={pageSize}&offset={(page - 1) * pageSize}`. [`ListNotificationsDto`](https://github.com/bookorbit/bookorbit/blob/v3.10.0/server/src/modules/notification/dto/list-notifications.dto.ts) takes `limit` (integer 1–100, default 20) and `offset` (integer ≥ 0, default 0); the MCP's one-based `page` and `pageSize` (1–100) are translated to them. The answer is `{ items, total }`.
2. `GET /api/v1/notifications/unread-count` → `{ count }`.

Output: `{ page, pageSize, total, hasMore, unreadCount, notifications }`. Each `NotificationItem` has `id`, `type`, `title`, `message`, `actionUrl`, `meta`, `read`, `count` (occurrences collapsed into the row), `createdAt` and `updatedAt`, newest first. Reading marks nothing read; the mark-read, dismiss and clear routes are not exposed.

The [notification controller](https://github.com/bookorbit/bookorbit/blob/v3.10.0/server/src/modules/notification/notification.controller.ts) requires `notification_access` and refuses demo-restricted accounts.

## Achievements

`get_achievements(kind)` reads [`AchievementController`](https://github.com/bookorbit/bookorbit/blob/v3.10.0/server/src/modules/achievement/achievement.controller.ts):

| `kind`      | Route                            | Answer                                                                                                                                        |
| ----------- | -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `catalogue` | `GET /api/v1/achievements`       | `AchievementCatalogueResponse`: `{ categories, totalEarned, totalAvailable }`, localized by `Accept-Language`.                                |
| `hints`     | `GET /api/v1/achievements/hints` | `AchievementHintsResponse`: `{ hints }`, suggestions toward the next achievements (the hint kinds grow over time; unknown ones pass through). |

Neither route takes a query DTO or a permission beyond authentication. The celebration claim/acknowledge routes are `@RequireAppAttest` and are not used; the admin backfill is not exposed. Output: `{ kind, achievements }`.

## Browse counts

`get_browse_counts()` reads `GET /api/v1/browse-counts` ([controller](https://github.com/bookorbit/bookorbit/blob/v3.10.0/server/src/modules/browse-counts/browse-counts.controller.ts)) → `BrowseCounts` `{ authors, series, annotations, genres? }`, scoped to what the user can see. Output: `{ counts }`.

## Metadata providers

`list_metadata_providers(kind)`:

| `kind`   | Route                                    | Answer                                                                                                                                                                           | Feeds                                                                                             |
| -------- | ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `book`   | `GET /api/v1/metadata-fetch/providers`   | `MetadataProviderInfo[]`: `key`, `label`, `identifiable`, and for external providers `source`, `iconUrl`, `color`; optional cover priorities. Only enabled providers are listed. | `providers` of `search_requestable_books` (sent to `GET /metadata-fetch/stream`)                  |
| `author` | `GET /api/v1/authors/metadata/providers` | `AuthorMetadataProviderInfo[]`: `key`, `label`, `identifiable`, `supportedFields`.                                                                                               | `providers` of `search_author_metadata` (comma-separated, sent to `GET /authors/metadata/search`) |

Both lists identify a provider by `key`, which is exactly what the two search tools' `providers` inputs take. The book route's optional `bookId` query (per-library preferences) is never sent. Neither route needs a permission beyond authentication, and no provider is contacted. Output: `{ kind, providers }`.

## Audiobook state

`get_audiobook_state(bookId, kind)` reads [`AudiobookController`](https://github.com/bookorbit/bookorbit/blob/v3.10.0/server/src/modules/audiobook/audiobook.controller.ts) `GET /api/v1/audiobooks/{bookId}/{kind}`:

| `kind`           | Answer                                                                                                                                                                                       |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bookmarks`      | `AudiobookBookmark[]`: `id`, `bookId`, `positionMs`, `chapterId`, `title`, `note`, timestamps. Book access is checked; any accessible book answers (possibly `[]`).                          |
| `playback-state` | `AudiobookPlaybackState` `{ assetId, positionMs, percentage, completed, capturedAt, revision, manifestRevision }`, or an empty body (returned as `null`, with a note) when nothing is saved. |
| `manifest`       | `AudiobookManifest`: `book` (id, title, authors, narrators, hasCover), `assets` (assetId, fileId, sequence, format, durationMs, sizeBytes, etag), `chapters` and `totalDurationMs`.          |

`playback-state` and `manifest` answer 404 `Book has no audiobook assets` for a book without audio files. Merged books resolve to their surviving ID (`@ResolvesMergedBook`). The asset content route (`/audiobooks/{bookId}/assets/{assetId}/content`) and the playback/bookmark writes are not used: the tool returns listening state and track metadata only, never audio. Output: `{ bookId, kind, state }`.
