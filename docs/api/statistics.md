# Library statistics

Analytics over the **whole library** (all books the caller can see), not the signed-in user's
personal reading; for that, see [user-statistics.md](user-statistics.md). Verified against
BookOrbit **v3.13.0** (`server/src/modules/statistics/statistics.controller.ts`,
`packages/types/src/library-statistics.ts`, tag `c79c0a5`).

v3.13.0 replaced the old statistics page with the **Library Stats** tab: an overview band and 13
cards, one `GET` route each, plus two charts that survived from earlier releases. All routes are
served by `StatisticsController` (`@Controller('statistics')`), are read-only `GET`s, and are
visibility-scoped to the caller.

## Shared query parameter

Every route takes `StatisticsFilterQueryDto`, whose only field is `libraryIds`:

| Param        | Type      | Description                                                                                                                                                                                                                                   |
| ------------ | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `libraryIds` | integer[] | Optional. Repeat the key (`?libraryIds=1&libraryIds=2`). Omitted: every library the caller can see **except those they hide from Statistics**. An explicit id still counts a hidden library. Each card answer echoes the ids in `libraryIds`. |

BookOrbit validates queries with `forbidNonWhitelisted`, so any other key is rejected with
**400**. The MCP sends `libraryIds` only, and accepts only positive integers for it.

## MCP mapping

- `get_library_stats(libraryIds?)` → `GET /statistics/library-overview`, body returned unchanged.
- `get_library_statistic(kind, libraryIds?)` → `GET /statistics/<kind>`, returned as
  `{ kind, data }` with `data` unchanged. `kind` is one of the 16 routes below.
- `list_libraries` still attaches `GET /libraries/:id/stats` per library (unchanged in v3.13.0).

## Library Stats cards

Each card answer extends `LibraryStatsScoped` (`libraryIds`: the libraries counted, ascending).
Months and years are in the reader's time zone; a blank string counts as missing; every linked
edition counts on its own. Lists are capped upstream (`LIBRARY_STATS_LIMITS`, e.g. 50 biggest
books, 12 genres, 50 series).

| Route (`/statistics/…`) | Response type                    | Top-level fields                                                                                                                             |
| ----------------------- | -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `library-overview`      | `LibraryStatsOverviewResponse`   | `books`, `addedThisYear`, `storageBytes`, `authors`, `series`, `publishers`, `medianScore` (0-100 or null), `lowScoreCount`                  |
| `library-health`        | `LibraryStatsHealthResponse`     | `totalBooks`, `medianScore`, `unscoredCount`, `grades[]`, `freshness`, `missing` (per field), `libraries[]`, `moreLibraries`, `filesMissing` |
| `library-formats`       | `LibraryStatsFormatsResponse`    | `totalBooks`, `formats[]` (`format`, `books`), `libraries[]`, `moreLibraries`, `links[]`                                                     |
| `library-storage`       | `LibraryStatsStorageResponse`    | `totalBytes`, `formats[]` (with up to 7 biggest books each), `otherBytes`, `biggest[]` (up to 50)                                            |
| `library-genres`        | `LibraryStatsGenresResponse`     | `totalBooks`, `genres[]`, `genreTotal`, `noGenreCount`, `links[]` (genre pairings)                                                           |
| `library-series`        | `LibraryStatsSeriesResponse`     | `total`, `withGaps`, `series[]` (with a ladder of owned/missing positions)                                                                   |
| `library-published`     | `LibraryStatsPublishedResponse`  | `totalBooks`, `years[]` (`year`, `books`; only years with books), `unknownCount`                                                             |
| `library-length`        | `LibraryStatsLengthResponse`     | `pages` (bins and curve), `pagesUnknown`, `listening` (bins and curve)                                                                       |
| `library-languages`     | `LibraryStatsLanguagesResponse`  | `totalBooks`, `languages[]`, `languageTotal`, `noLanguageCount`, `spellingCount`                                                             |
| `library-narrators`     | `LibraryStatsNarratorsResponse`  | `audiobookCount`, `totalSeconds`, `longest`, `narrators[]`, `narratorTotal`, `noNarratorCount`                                               |
| `library-read`          | `LibraryStatsReadResponse`       | `counts` (`finished`, `reading`, `paused`, `notStarted`, `total`; the caller's own statuses), `libraries[]`, `moreLibraries`                 |
| `library-authors`       | `LibraryStatsAuthorsResponse`    | `authors[]` (`id`, `name`, `books`), `authorTotal`, `singleBookAuthors`                                                                      |
| `library-publishers`    | `LibraryStatsPublishersResponse` | `totalBooks`, `publishers[]` (`name`, `books`), `publisherTotal`, `noPublisherCount`                                                         |
| `library-growth`        | `LibraryStatsGrowthResponse`     | `formats[]` (top primary formats), `before`, `months[]` (`month` YYYY-MM, `added`, `byFormat[]`)                                             |

The old summary's `totalGenres`, `totalLanguages` and publication-year range have no field in the
overview. Use `library-genres` (`genreTotal`), `library-languages` (`languageTotal`) and
`library-published` (`years`) instead.

**Example** (`library-overview`):

```json
{
  "libraryIds": [1, 3],
  "books": 1200,
  "addedThisYear": 85,
  "storageBytes": 5368709120,
  "authors": 640,
  "series": 210,
  "publishers": 180,
  "medianScore": 81,
  "lowScoreCount": 37
}
```

## Surviving charts

The two older charts below still exist in v3.13.0, with `libraryIds` only.

### `GET /api/v1/statistics/genre-distribution`

**Purpose:** Count of books per genre — a bar chart. Capped at the top 25 genres.
**Auth:** Bearer JWT required.
**Query params:** `libraryIds`.
**Returns:** `application/json` — `StatisticsResult<GenreDistributionItem>`.

| Field           | Type   | Description                   |
| --------------- | ------ | ----------------------------- |
| `items[].id`    | number | Genre id.                     |
| `items[].genre` | string | Genre name.                   |
| `items[].count` | number | Books tagged with that genre. |
| `unknownCount`  | number | Books with no genre.          |

**Example:**

```json
{
  "items": [
    { "id": 4, "genre": "Genre", "count": 300 },
    { "id": 9, "genre": "Genre", "count": 250 }
  ],
  "unknownCount": 40
}
```

---

### `GET /api/v1/statistics/metadata-score-distribution`

**Purpose:** Histogram of per-book metadata-quality scores (0–100) across ten bins, plus
percentile markers.
**Auth:** Bearer JWT required.
**Query params:** `libraryIds`.
**Returns:** `application/json` — a `MetadataScoreDistribution` object (no `items` envelope). Ten
bins are always returned, covering `0–9`, `10–19`, … `90–100`.

| Field             | Type           | Description                           |
| ----------------- | -------------- | ------------------------------------- |
| `bins[].minScore` | number         | Bin lower bound (`0`, `10`, … `90`).  |
| `bins[].maxScore` | number         | Bin upper bound (`9`, `19`, … `100`). |
| `bins[].count`    | number         | Books whose score falls in the bin.   |
| `unknownCount`    | number         | Books with no computed score.         |
| `totalCount`      | number         | Books with a score.                   |
| `percentile25`    | number \| null | 25th-percentile score.                |
| `percentile50`    | number \| null | Median score.                         |
| `percentile75`    | number \| null | 75th-percentile score.                |
| `percentile90`    | number \| null | 90th-percentile score.                |

**Example:**

```json
{
  "bins": [
    { "minScore": 0, "maxScore": 9, "count": 5 },
    { "minScore": 90, "maxScore": 100, "count": 400 }
  ],
  "unknownCount": 20,
  "totalCount": 1180,
  "percentile25": 55,
  "percentile50": 72,
  "percentile75": 88,
  "percentile90": 95
}
```

## Not offered as tools

- `POST /statistics/books/query` and `POST /statistics/books/jump-buckets` (`@KeyReadSafe`) list
  the books behind a card number. They take a `lens` and `libraryIds` in the query string and a
  `BookQuery` body. Use `query_books` for book lists; admins can reach the lens routes through
  `api_write`.

## Removed in v3.13.0

`GET /statistics/summary` and these 17 charts no longer exist (404): `books-added-over-time`,
`format-distribution`, `format-share-over-time`, `genre-cooccurrence`, `language-distribution`,
`largest-books`, `page-count-distribution`, `publication-decade`, `publication-year-timeline`,
`storage-by-format`, `top-authors`, `top-series`, `acquisition-lag-scatter`,
`library-integrity-gauge`, `library-metadata-completeness`, `metadata-completeness`,
`metadata-freshness-gauge`. The `granularity`/`range` parameters went with
`books-added-over-time`.
