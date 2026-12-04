# Reading history

The signed-in user's finished reads: completed, skimmed or abandoned reading attempts across the library. Feature flag `reading-history` (BookOrbit v3.6+). The controller has no permission or App Attest guard, so sessions and API keys (including read keys) can call every `GET` route below; the `DELETE` and rating `PATCH` routes need any authenticated session (password login or static session token) or a write-access API key; read keys cannot call them. Whole-history views leave out libraries hidden from Stats; a request for one `bookId` uses every visible library. Results are live and uncached.

These tools replace the removed `get_reading_activity` where possible: see [reading activity](reading-activity.md) for the App-Attest-guarded routes that have no replacement.

Verified against the v3.10.0 [controller](https://github.com/bookorbit/bookorbit/blob/v3.10.0/server/src/modules/reading-history/reading-history.controller.ts), [query DTO](https://github.com/bookorbit/bookorbit/blob/v3.10.0/server/src/modules/reading-history/dto/reading-history-query.dto.ts) and [shared types](https://github.com/bookorbit/bookorbit/blob/v3.10.0/packages/types/src/reading-history.ts).

**Per-work counting (v3.10).** Linked editions count as one work: `readNumber` and `completedReads` are counted per work, so finishing the audiobook after the ebook is a reread; the summary's `books` counts distinct works and `mostReread` groups by work. The rating owner stays per book.

## `GET /api/v1/reading-history`

MCP tool: `get_reading_history(page?, pageSize?, year?, quarter?, outcomes?, search?, bookId?, sort?)`.

| Query      | Type                                    | Notes                                                                                    |
| ---------- | --------------------------------------- | ---------------------------------------------------------------------------------------- |
| `year`     | integer 1000–9999                       | Optional.                                                                                |
| `quarter`  | integer 1–4                             | Needs `year`, otherwise 400 `A quarter needs a year`; the MCP refuses it before sending. |
| `outcomes` | `completed` \| `skimmed` \| `abandoned` | Comma-separated. **Default: completed only.**                                            |
| `search`   | string, ≤200                            | Title or author fragment (case-insensitive).                                             |
| `bookId`   | integer ≥1                              | One book's reads.                                                                        |
| `sort`     | `newest` \| `oldest`                    | By finish date; default `newest`.                                                        |
| `offset`   | integer ≥0                              | Default 0.                                                                               |
| `limit`    | integer 1–200                           | Default 100.                                                                             |

**Paging is offset/limit.** The MCP keeps its 1-based `page` and `pageSize` (default 25, maximum 100) and sends `offset = (page - 1) * pageSize`, `limit = pageSize`. The response `{ items, offset, limit, total, months }` is translated back to `page = offset / limit + 1` and `pageSize = limit`; the MCP adds `hasMore`.

`months` (`{ month: "YYYY-MM" | "undated", reads, completed, rereads, pages, seconds }[]`) is sent **only with the first page** (`offset` 0) and is `null` otherwise. It counts every read that matches the filters, not only the current page.

Each item (`ReadingHistoryItem`) is returned with `id` renamed to **`attemptId`** and `coverVersion` dropped:

| Field                                           | Notes                                                                    |
| ----------------------------------------------- | ------------------------------------------------------------------------ |
| `attemptId`                                     | The reading attempt; use it with `get_reading_history_marks`.            |
| `bookId`                                        | Null once the book was deleted; `title`/`authors` keep the snapshot.     |
| `title`, `authors`, `seriesName`, `seriesIndex` | `seriesIndex` is a string label.                                         |
| `format`, `pageCount`                           | Nullable.                                                                |
| `startedOn`, `endedOn`                          | `YYYY-MM-DD` or null.                                                    |
| `outcome`                                       | `completed`, `skimmed` or `abandoned`; validated as an open string.      |
| `readNumber`, `completedReads`                  | Which finish of the work this was (null unless completed), and how many. |
| `progressPercent`                               | 0–100, for skimmed and abandoned reads.                                  |
| `sessions`, `seconds`, `sources`                | Session count, reading seconds, and apps/devices (`web`, `koreader`, …). |
| `rating`                                        | 1–5; the latest completed read falls back to the book's rating.          |
| `ratingExact`                                   | v3.11+: half-star value, or null for a whole star; see below.            |
| `highlightCount`, `journalCount`, `removedAt`   | Marks made during the read; when the book was removed.                   |

```json
{
  "total": 60,
  "page": 1,
  "pageSize": 25,
  "hasMore": true,
  "months": [
    {
      "month": "2026-03",
      "reads": 1,
      "completed": 1,
      "rereads": 0,
      "pages": 300,
      "seconds": 36000
    }
  ],
  "reads": [
    {
      "attemptId": 9001,
      "bookId": 101,
      "title": "Example Title",
      "authors": ["Example Author"],
      "seriesName": null,
      "seriesIndex": null,
      "format": "epub",
      "pageCount": 300,
      "startedOn": "2026-03-01",
      "endedOn": "2026-03-20",
      "outcome": "completed",
      "readNumber": 1,
      "completedReads": 1,
      "progressPercent": null,
      "sessions": 12,
      "seconds": 36000,
      "sources": ["web", "koreader"],
      "rating": 5,
      "ratingExact": 4.5,
      "highlightCount": 3,
      "journalCount": 0,
      "removedAt": null
    }
  ]
}
```

Each MCP read also has `ratingExact`. The MCP resolves `ratingExact` to BookOrbit's `ratingExact` when it is a number, otherwise to `rating` (null when unrated), so it is always the rating to read. `rating` keeps BookOrbit's whole-star value.

## `GET /api/v1/reading-history/summary`

MCP tool: `get_reading_history_summary(year?, quarter?)`. Both absent means all time; `quarter` needs `year`. BookOrbit caches the answer for 60 seconds per user. The MCP validates `year`, `quarter`, `reads`, `books`, `rereads` and `outcomes` and passes the rest through:

`years` (`{ year, reads }[]`, newest first), `undatedReads`, `reads`, `books` (distinct works), `rereads`, `pages`, `seconds` (every session in the period, finished or not), `daysRead`, `averageRating`, `ratedReads`, `notCounted` (skimmed plus abandoned; never in the totals), `outcomes` (`{ completed, skimmed, abandoned }`), `months` (`{ month: 1-12, reads, rereads, seconds }[]` for the whole year, `[]` for all time), `records` (`longestBook`, `mostReread`, `longestRead`, `fastest`, each `{ item: { id, bookId, title, coverVersion, removedAt }, value } | null`), `formats`, `sources` and `goal` (`{ target, reached, metOn } | null`).

## `GET /api/v1/reading-history/{attemptId}/marks`

MCP tool: `get_reading_history_marks(attemptId)`. A bounded preview: at most 3 highlights (`{ id, text, note, color, chapterTitle, createdAt }`) and 2 journal entries (`{ id, body, chapterTitle, createdAt }`) made between the read's start and finish; `highlightCount` and `journalCount` are the totals. A read whose book was deleted, or that has no `endedOn`, returns zeros and empty arrays. Another user's attempt is 404 `Read not found`; the MCP hint points to `get_reading_history`.

## `PATCH /api/v1/reading-history/{attemptId}/rating`

MCP tool: `set_read_rating(attemptId, rating)` (fork: default-mode personal tool, labelled `WRITE:`, sent once and never retried). The body is `UpdateReadRatingDto` `{ rating }`: whole stars 1–5, or `null` to clear; `rating` must be present. The MCP refuses other values before sending.

This rates one finished read. `set_rating` rates the book as a whole, so with this tool each reread can carry its own rating. `attemptId` is the `attemptId` from `get_reading_history`, or the `id` of a closed attempt from `get_reading_attempts`. An open attempt, a deleted attempt or another user's attempt gets 404 `Read not found`.

If the attempt is the book's latest completed read, BookOrbit also sets the book's rating to the same value, through the bulk rating path. A book whose `rating` field is locked keeps its rating, and no error is raised. The answer is `{ rating, bookRatingChanged }`. `bookRatingChanged` says whether the book's rating was targeted, and stays true even when a lock skipped it. The route needs no permission. A read-only API key gets 403 `API_KEY_READ_ONLY`, because it is not a GET. The reading-history summary cache for the user is cleared.

## `DELETE /api/v1/reading-history/{attemptId}`

MCP tool: `delete_reading_history_entry(attemptId)` (`WRITE:`, BookOrbit v3.11+). Verified against the v3.11.0 `ReadingHistoryController.remove` and `softDeleteRemovedBookRead`. There is no permission decorator, but it is a write: a read API key is refused (`readKeySafe: false` in the route catalog), so it needs any authenticated session (password login or static session token) or a write-access API key; read keys cannot call it.

- **What it removes:** one finished read, by soft delete (`deletedAt` is set). It matches only when the attempt id is the caller's own, its `bookId` is null (the book was deleted), its `outcome` is set (finished), it is not already removed, and it is in a visible library.
- **Response:** `204 No Content`. The MCP returns `{ httpStatus, attemptId, removed: true }` only for a 204. Another successful (2xx) status, including a redirect followed to a 200 page, is reported as unconfirmed, with the same `get_reading_history` note as a 5xx, and is never resent. BookOrbit does not redirect this route, but the client follows redirects for every request (fetch's default, shared by all tools): a proxy answering 307 or 308 would have the DELETE sent to the redirect target, and a 204 from there is reported as removed. Set `BOOKORBIT_URL` to the final origin so no redirect is involved. A 4xx is an ordinary tool error (a 404 carries the hint below); 5xx responses and timeouts are unconfirmed as described under **Never retried**.
- **Not found:** any miss is 404 `Read not found`, including a read of a book that still exists. The tool error's hint explains the null-`bookId` rule and points to `get_reading_history`. A v3.10 server has no such route and also answers 404.
- **Never retried.** After a 5xx, timeout or dropped connection the outcome is unconfirmed; check `get_reading_history` before trying again (a repeat is a 404 if the first one succeeded). The tool is annotated destructive and idempotent. With password login, a 401 (refused by the authentication guard, so not applied) is followed by one re-login and one re-send of the same request, as for every authenticated request; that is not a retry. A static token or API key is never re-sent.

`attemptId` is the `attemptId` of a `get_reading_history` read whose `bookId` is null.
