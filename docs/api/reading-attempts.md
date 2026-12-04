# Reading attempts

### `GET /api/v1/books/{bookId}/reading-attempts`

MCP tool: `get_reading_attempts(bookId, page?, pageSize?)`. The server checks book access and returns the configured user's history. Pagination is server-side and one-based: MCP default page 1, page size 25, maximum 100. The HTTP response is `{ items, total, page, pageSize }`; the MCP returns `{ bookId, attempts, total, page, pageSize }`.

| Item field                       | Meaning                                                                 |
| -------------------------------- | ----------------------------------------------------------------------- |
| `id`, `bookId`                   | Attempt and book IDs.                                                   |
| `startedOn`, `endedOn`           | Nullable date strings; keep them as dates rather than inventing times.  |
| `outcome`                        | `completed`, `skimmed`, `abandoned`, or null for an unfinished attempt. |
| `origin`                         | `manual`, `bookorbit`, `kobo`, `koreader`, `hardcover`, or `migration`. |
| `externalProvider`, `externalId` | Nullable source references.                                             |
| `rating`                         | This read's own 1–5 stars, or null (BookOrbit v3.6+).                   |
| `ratingExact`                    | v3.11+: the half-star value, or null for a whole star.                  |
| `totalSessions`, `totalSeconds`  | Session count and duration in seconds.                                  |
| `createdAt`, `updatedAt`         | Stored timestamps.                                                      |

MCP `get_reading_attempts` passes each attempt through and sets `ratingExact` on it. The MCP resolves `ratingExact` to BookOrbit's `ratingExact` when it is a number, otherwise to `rating` (null when unrated), so it is always the rating to read.

This tool only reads attempts; the write tools below create, edit and delete them. Results remain live and uncached.

## Writes (fork: default-mode personal tools)

Every route here is scoped to the configured user and needs only access to the book: no permission, and no App Attest. They are not HTTP GETs, so a read-only API key gets 403 `API_KEY_READ_ONLY`; use a password login or a write key. Each tool is labelled `WRITE:`, sent once and never retried. A 5xx or timeout is reported as unconfirmed, with a pointer to `get_reading_attempts`. After every create, update or delete, BookOrbit recomputes the book's read status from its attempts. An open attempt gives `reading`, or `on_hold` if the book was on hold, or `rereading` if there's a completed read. Otherwise `want_to_read` and `unread` stay as they are, and the latest outcome sets `read`, `skimmed` or `abandoned`.

Dates are `YYYY-MM-DD`. The DTO only checks the pattern. The MCP also refuses impossible calendar dates such as `2025-02-30`, and an end day before the start day when both are given, without sending anything. The service checks the same order against the stored dates (400 `endedOn must be on or after startedOn`). It does not refuse future dates or attempts that overlap.

### `POST /api/v1/books/{bookId}/reading-attempts`

MCP tool: `create_reading_attempt(bookId, outcome, startedOn?, endedOn?)`. Body `CreateReadingAttemptDto`: `outcome` (required, `completed` | `skimmed` | `abandoned`), plus optional `startedOn` and `endedOn`. The MCP sends a date only when one is given. BookOrbit inserts a closed attempt with `origin: "manual"` and returns it (`ReadingAttempt`, 201). It doesn't touch an open attempt. Calling it again adds another attempt.

### `PATCH /api/v1/books/{bookId}/reading-attempts/{attemptId}`

MCP tool: `update_reading_attempt(bookId, attemptId, outcome?, startedOn?, endedOn?)`. Body `UpdateReadingAttemptDto`: every field is optional. An omitted field keeps its stored value, and `null` clears `startedOn` or `endedOn`. The MCP needs at least one field and sends only the fields given. The DTO also accepts `outcome: null`, which reopens an attempt that has no end day; with an end day, it gets a 400. The MCP doesn't offer it: use `start_reread` to begin a new read. Setting an outcome on an open attempt closes it. An end day on an attempt left without an outcome gets 400 `A closed attempt requires an outcome`. An unknown attempt gets 404 `Reading attempt not found`. Returns the updated attempt.

### `DELETE /api/v1/books/{bookId}/reading-attempts/{attemptId}`

MCP tool: `delete_reading_attempt(bookId, attemptId)`. A soft delete: the attempt and its per-read rating leave every listing, and no route restores them. Returns 204. The MCP reports `{ httpStatus, bookId, attemptId, deleted: true }`.

### `POST /api/v1/books/{bookId}/reading-attempts/start-reread`

MCP tool: `start_reread(bookId, resetProgress?)`. Body `StartRereadDto`: `{ resetProgress?: boolean }`. The MCP sends `resetProgress` only when it's given, and otherwise `{}`. Unless `resetProgress` is `false`, BookOrbit first clears the user's saved position on every file of the book: ebook and audiobook progress, KOReader per-device positions, and the Kobo reading state. The position can't be recovered, so the tool is marked destructive. BookOrbit then sets the status to `rereading`:

- With no completed read yet, it first records an undated completed read (`origin: "migration"`).
- With no open attempt, it opens one starting today. An existing open attempt is kept.

Returns the book's `UserBookStatus` (`{ status, source, startedAt, finishedAt, updatedAt }`), which the MCP returns as `status`.

Per-read ratings are set through `PATCH /reading-history/{attemptId}/rating`: see [reading history](reading-history.md).

Verified against [shared book types](https://raw.githubusercontent.com/bookorbit/bookorbit/v3.10.0/packages/types/src/book.ts), [request DTO](https://raw.githubusercontent.com/bookorbit/bookorbit/v3.10.0/server/src/modules/user-book-status/dto/reading-attempt.dto.ts), and [controller](https://raw.githubusercontent.com/bookorbit/bookorbit/v3.10.0/server/src/modules/book/reading-attempt.controller.ts).
