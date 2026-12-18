# Spec Delta

## Purpose

`get_series_books` accepts every sort that BookOrbit v3.13.0's series book list accepts (`SERIES_BOOK_SORTS`).

## ADDED Requirements

### Requirement: Series books sort by published date

`get_series_books` `sort` SHALL accept `seriesIndex`, `title`, `addedAt` and `publishedDate`, and SHALL forward the chosen value as the `sort` query parameter of `GET /series/<id>/books`.

#### Scenario: Sort a magazine series by issue date

- **WHEN** `get_series_books` is called with `seriesId: 5` and `sort: "publishedDate"`
- **THEN** the request is `GET /series/5/books` with `sort=publishedDate`

#### Scenario: Unknown sort rejected

- **WHEN** `sort` is `"rating"`
- **THEN** input validation fails and no request is sent
