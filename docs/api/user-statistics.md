# Reading statistics

Personal reading analytics for the **signed-in user**, as opposed to the library-wide cards in
[statistics.md](statistics.md). Verified against BookOrbit **v3.13.0**
(`server/src/modules/user-statistics/user-statistics.controller.ts` and `dto/`,
`packages/types/src/my-reading-statistics.ts`, tag `c79c0a5`). The controller is mounted at
`/api/v1/user-statistics`.

v3.13.0 replaced the old reading charts with the **My Reading** cards. They work in the user's own
time zone, and most take a `period`: a four-digit year or `last-12-months` (default: the current
year). The session timeline and the summary survive from earlier releases.

## Parameters per route

BookOrbit validates queries with `forbidNonWhitelisted`, so a parameter the route's DTO doesn't
declare is rejected with **400**. Every route accepts `libraryIds` (repeated key; omitted means
every visible library except those hidden from Statistics; an explicit id still counts a hidden
one).

| MCP `kind`                                                                                                                              | Route (`/user-statistics/…`) | DTO                                                     | Also accepts                                                                                                                           |
| --------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- | ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `reading-year`, `reading-calendar`, `reading-rhythm`, `nightstand`, `finished-books`, `genre-hours`, `where-you-stop`, `session-length` | `<kind>`                     | `ReadingStatsQueryDto`                                  | `period` (`^(\d{4}\|last-12-months)$`)                                                                                                 |
| `reading-day`                                                                                                                           | `reading-day/:day`           | `UserStatisticsFilterQueryDto` + path `day`             | `day` in the path, **required**: a real `YYYY-MM-DD` date (`isDateKey`), else 400 `Invalid reading day`                                |
| `where-you-stop-books`                                                                                                                  | `where-you-stop/books`       | `StoppedBooksQueryDto` (extends `ReadingStatsQueryDto`) | `period`; `stage` **required** (`before-25`, `25-to-50`, `50-to-75`, `after-75`); `medium` (`all`, `reading`, `listening`). ≤ 50 books |
| `session-timeline`                                                                                                                      | `session-timeline`           | `UserSessionTimelineQueryDto`                           | `year` (1970-2100), `week` (1-53)                                                                                                      |
| (`get_reading_stats`)                                                                                                                   | `summary`                    | `UserStatisticsFilterQueryDto`                          | nothing else                                                                                                                           |

`get_reading_statistic(kind, …)` returns `{ kind, data }` with `data` unchanged. It refuses a
misplaced parameter, a missing required one (`day`, `stage`) and an invalid `period` or `day`
before sending. The nightstand accepts `period` but ignores it (it always shows now).

## Not offered: App Attest routes

`activity-overview`, `activity-calendar/:year`, `activity-days/:day` and
`activity-details/{session-patterns,completion-speed,genre-time,pace}` carry
`@RequireAppAttest()`. The MCP never calls an App Attest route (see the repository's
CLAUDE.md), so they have no kind. `PATCH session-timeline/:sessionId` is a write and is out of
scope.

## My Reading cards

| Route                  | Response type             | Top-level fields                                                                                                                                                                                   |
| ---------------------- | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `reading-year`         | `ReadingYearResponse`     | `period`, `availableYears`, `totalSeconds`, `previousTotalSeconds`, `finishedCount`, `goalBooks`, `goalReachedOn`, `currentStreak`, `longestStreak`, `longestStreakEnd`, `daysRead`, `daysElapsed` |
| `reading-calendar`     | `ReadingCalendarResponse` | `period`, `days[]` (time per day), `parts[]` (time by medium and format)                                                                                                                           |
| `reading-day/:day`     | `ReadingDayResponse`      | `day`, `timezone`, `readingSeconds`, `listeningSeconds`, `sessionsCount`, `sessions[]` (a session past midnight is split)                                                                          |
| `reading-rhythm`       | `ReadingRhythmResponse`   | `period`, `cells[]` (reading/listening seconds and sessions by weekday and hour)                                                                                                                   |
| `nightstand`           | `NightstandResponse`      | `total`, `books[]` (books in play now, with a `stalled` flag)                                                                                                                                      |
| `finished-books`       | `FinishedBooksResponse`   | `period`, `goalBooks`, `books[]`, `truncated`, `months[]`                                                                                                                                          |
| `genre-hours`          | `GenreHoursResponse`      | `period`, `totalSeconds`, `genres[]` (each book once, under its most common genre), `moreGenresCount`, `moreGenresSeconds`                                                                         |
| `where-you-stop`       | `WhereYouStopResponse`    | `period`, `current`, `previous` (stop funnels for `all`, `reading`, `listening`)                                                                                                                   |
| `where-you-stop/books` | `StoppedBooksResponse`    | `stage`, `medium`, `total`, `books[]` (at most 50; `progress` 0-100 is the furthest reached in the period)                                                                                         |
| `session-length`       | `SessionLengthResponse`   | `period`, `typicalSeconds` (time-weighted typical sitting), `buckets[]`, `weeks[]`                                                                                                                 |

Every `period` object is `{ key, startDay, endDay, today, previousStartDay, previousEndDay,
timezone }`.

---

### `GET /api/v1/user-statistics/summary`

**Purpose:** Top-line counts of the user's tracked/started/in-progress/completed books plus mean
progress — the headline numbers for a reading-stats page.
**Auth:** Bearer JWT required.
**Query params:** `libraryIds` only.
**Returns:** `application/json` — a single `UserStatisticsSummary` object.

| Field                 | Type   | Description                                                          |
| --------------------- | ------ | -------------------------------------------------------------------- |
| `trackedBooks`        | number | Books the user has any reading state for                             |
| `startedBooks`        | number | Books with at least one recorded reading session                     |
| `inProgressBooks`     | number | Started but not completed                                            |
| `completedBooks`      | number | Books marked/detected as finished                                    |
| `meanProgressPercent` | number | Mean progress across tracked books, `0`–`100`, rounded to 2 decimals |

**Example:**

```json
{
  "trackedBooks": 120,
  "startedBooks": 85,
  "inProgressBooks": 30,
  "completedBooks": 55,
  "meanProgressPercent": 62.5
}
```

---

### `GET /api/v1/user-statistics/session-timeline`

**Purpose:** Every individual reading session for one ISO week, as a timeline (start/end/duration
per session) — the data behind a week-view calendar of reading sessions.
**Auth:** Bearer JWT required.
**Query params:** `libraryIds`, plus:

| Param  | Type                   | Description                                                                                   |
| ------ | ---------------------- | --------------------------------------------------------------------------------------------- |
| `year` | integer, `1970`–`2100` | ISO week-year. Default: the current ISO week-year.                                            |
| `week` | integer, `1`–`53`      | ISO week number. Default: the current ISO week; clamped to the number of ISO weeks in `year`. |

**Returns:** `application/json` — a single `UserReadingSessionTimeline` object wrapping the week's
sessions (capped at 3000).

| Field                     | Type           | Description                                       |
| ------------------------- | -------------- | ------------------------------------------------- |
| `year`                    | number         | Resolved ISO week-year                            |
| `week`                    | number         | Resolved ISO week number                          |
| `weekStart`               | string         | Monday of the week, `YYYY-MM-DD` (UTC)            |
| `weekEnd`                 | string         | Sunday of the week, `YYYY-MM-DD` (UTC)            |
| `items`                   | array          | Sessions in the week (see below)                  |
| `items[].sessionId`       | number         | Reading-session id                                |
| `items[].bookId`          | number         | Book id                                           |
| `items[].bookTitle`       | string \| null | Book title                                        |
| `items[].bookFormat`      | string \| null | File format, e.g. `"epub"`                        |
| `items[].bookSource`      | string         | Source bucket: `bookorbit`, `koreader`, or `kobo` |
| `items[].startedAt`       | string         | Session start, ISO 8601                           |
| `items[].endedAt`         | string         | Session end, ISO 8601                             |
| `items[].durationSeconds` | number         | Session length in seconds                         |

**Example:**

```json
{
  "year": 2024,
  "week": 1,
  "weekStart": "2024-01-01",
  "weekEnd": "2024-01-07",
  "items": [
    {
      "sessionId": 456,
      "bookId": 123,
      "bookTitle": "Book Title",
      "bookFormat": "epub",
      "bookSource": "bookorbit",
      "startedAt": "2024-01-01T21:00:00Z",
      "endedAt": "2024-01-01T21:45:00Z",
      "durationSeconds": 2700
    }
  ]
}
```

> The controller also exposes `PATCH /api/v1/user-statistics/session-timeline/:sessionId` to
> drag a session to a new time. It is a write operation and therefore out of scope for this
> read-only reference.

---

## Removed in v3.13.0

These 15 charts no longer exist (404): `daily-reading`, `reading-heatmap`, `reading-pace`,
`peak-hours`, `favorite-days`, `session-archetypes`, `completion-timeline`,
`completion-latency`, `completion-race`, `progress-funnel`, `reading-survival`,
`goal-trajectory`, `genre-reading-time`, `author-genre-chord`, `reading-source-distribution`.
Their `days`, `comparePrevious` and `goalBooks` parameters went with them.
