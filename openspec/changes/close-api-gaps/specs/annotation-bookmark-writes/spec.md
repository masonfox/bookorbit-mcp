# Spec Delta

## Purpose

Lets the configured user create, edit, trash, restore and permanently delete their own annotations and bookmarks, and export their annotations, through dedicated default-mode tools.

## ADDED Requirements

### Requirement: Create an annotation

`create_annotation(bookId, ...)` SHALL send `POST /books/{bookId}/annotations` with the fields of BookOrbit's `CreateAnnotationDto` that the caller supplies (text, location, file, colour, style, note, chapter title), validated against the DTO's bounds and enums, and return the created annotation with its ID.

#### Scenario: Highlight with note

- **WHEN** called with a book ID, text, a CFI and a note
- **THEN** one POST is sent with those fields and the result contains the new annotation ID

### Requirement: Update an annotation

`update_annotation(bookId, annotationId, ...)` SHALL send `PATCH /books/{bookId}/annotations/{annotationId}` with only the supplied fields among `note` (null clears it), `color`, `style` and `starred`, and MUST require at least one.

#### Scenario: Add a note

- **WHEN** called with `note: "Key idea"`
- **THEN** one PATCH is sent with `{ note: "Key idea" }`

#### Scenario: Nothing to change

- **WHEN** called with no field to change
- **THEN** the call is rejected before sending

### Requirement: Trash and purge

`delete_annotation` SHALL move one annotation to the trash (`DELETE /books/{bookId}/annotations/{annotationId}`). `purge_annotation` SHALL permanently delete one annotation (`DELETE /annotations/{annotationId}`) and its description MUST say it cannot be undone. Restoring from the trash is `bulk_update_annotations` with action `restore`.

#### Scenario: Purge labelled

- **WHEN** a client lists the tools
- **THEN** `purge_annotation`'s description says the deletion is permanent

#### Scenario: Trash one annotation

- **WHEN** `delete_annotation` is called with `bookId: 5, annotationId: 12`
- **THEN** one `DELETE /books/5/annotations/12` is sent

### Requirement: Bulk annotation actions

`bulk_update_annotations(action, annotationIds, color?, style?)` SHALL send `POST /annotations/bulk` with an action of `trash`, `restore`, `restyle`, `star` or `unstar` and 1-500 IDs. `restyle` MUST require `color` or `style`; other actions MUST NOT accept them.

#### Scenario: Restyle without style

- **WHEN** called with `action: "restyle"` and neither colour nor style
- **THEN** the call is rejected before sending

### Requirement: Bookmark writes

`create_bookmark`, `update_bookmark` and `delete_bookmark` SHALL send `POST /books/{bookId}/bookmarks`, `PATCH /books/{bookId}/bookmarks/{bookmarkId}` and `DELETE /books/{bookId}/bookmarks/{bookmarkId}` with fields validated against BookOrbit's bookmark DTOs. An update MUST require at least one field.

#### Scenario: Rename bookmark

- **WHEN** `update_bookmark` is called with a new title
- **THEN** one PATCH is sent with `{ title }`

### Requirement: Annotation export

`export_annotations(format, filters...)` SHALL read `GET /annotations/export` in `md`, `csv` or `json` format with the annotation hub filters `list_annotations` supports, and return the export within the output cap.

#### Scenario: Markdown export

- **WHEN** called with `format: "md"` and a book filter
- **THEN** one GET is sent with `format=md` and the filter, and the text is returned
