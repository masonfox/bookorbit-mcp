# Smart scopes

A smart scope is a saved dynamic filter: a `GroupRule` (the same grammar as [`POST /books/query`](query.md)) plus a default sort, stored on the server and evaluated live. Scopes belong to one user; a scope marked `isPublic` can be read and used by every user, and a superuser can read, change and delete any scope.

Verified against BookOrbit v3.10.0 source: the [smart-scope controller](https://github.com/bookorbit/bookorbit/blob/v3.10.0/server/src/modules/smart-scope/smart-scope.controller.ts), [service](https://github.com/bookorbit/bookorbit/blob/v3.10.0/server/src/modules/smart-scope/smart-scope.service.ts), [repository](https://github.com/bookorbit/bookorbit/blob/v3.10.0/server/src/modules/smart-scope/smart-scope.repository.ts), the [create](https://github.com/bookorbit/bookorbit/blob/v3.10.0/server/src/modules/smart-scope/dto/create-smart-scope.dto.ts), [update](https://github.com/bookorbit/bookorbit/blob/v3.10.0/server/src/modules/smart-scope/dto/update-smart-scope.dto.ts) and [reorder](https://github.com/bookorbit/bookorbit/blob/v3.10.0/server/src/modules/smart-scope/dto/reorder-smart-scopes.dto.ts) DTOs, the `smart_scopes` table and `packages/types/src/query.ts` (`isSortField`). No live server was used; examples are synthetic.

| MCP tool                                | Route                                        | Status | Annotations                     |
| --------------------------------------- | -------------------------------------------- | ------ | ------------------------------- |
| `list_smart_scopes` (upstream tool)     | `GET /api/v1/smart-scopes`                   | 200    | read-only                       |
| `get_smart_scope(scopeId)`              | `GET /api/v1/smart-scopes/{id}`              | 200    | read-only                       |
| `get_smart_scope_books` (upstream tool) | `POST /api/v1/smart-scopes/{id}/books/query` | 200    | read-only                       |
| `create_smart_scope(name, icon, …)`     | `POST /api/v1/smart-scopes`                  | 201    | not destructive, not idempotent |
| `update_smart_scope(scopeId, …)`        | `PATCH /api/v1/smart-scopes/{id}`            | 200    | destructive, idempotent         |
| `delete_smart_scope(scopeId)`           | `DELETE /api/v1/smart-scopes/{id}`           | 204    | destructive, not idempotent     |
| `reorder_smart_scopes(order)`           | `POST /api/v1/smart-scopes/reorder`          | 204    | not destructive, idempotent     |

All are `openWorldHint: false`. The writes start their description with `WRITE:` and are **never retried**; after a 5xx, a timeout or a lost connection the tool reports the outcome as unconfirmed and names the read to check (`list_smart_scopes` or `get_smart_scope`). None of these routes needs a BookOrbit permission. A write needs a password login or a **write** API key (a read key gets 403 `API_KEY_READ_ONLY`). `GET /smart-scopes/{id}/books` is App-Attest-guarded and never called.

## Scope shape

`GET /smart-scopes/{id}`, create and update return the table row plus two computed fields:

```ts
{
  id: number;
  userId: number;
  name: string;
  icon: string | null;
  filter: GroupRule | null;   // null matches no books
  defaultSort: SortSpec[];    // [] = no default
  isPublic: boolean;
  coverAspectRatio: "2/3" | "1/1";
  syncToKobo: boolean;        // the owner's flag
  displayOrder: number;
  createdAt: string;
  updatedAt: string;
  isOwner: boolean;
  koboSyncEnabled: boolean;   // owner: syncToKobo; others: whether they subscribed this shared scope
  bookCount?: number | null;  // create/update only; null if the stored filter no longer validates
}
```

`get_smart_scope` returns it as `scope`; create returns `{ httpStatus, scopeId, scope }`, update `{ httpStatus, scopeId, scope }`.

## `GET /api/v1/smart-scopes/{id}`

Readable by the owner, by anyone when `isPublic`, and by a superuser. Otherwise 403 `No access to this smartScope`; an unknown ID is 404 `SmartScope not found`.

## `POST /api/v1/smart-scopes`

| Field              | Rule                                                                                                                                                                                                                                                   |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `name`             | required string, at most 255 characters, not trimmed upstream. Upstream accepts an empty string; the MCP refuses a blank name. Unique per owner (database constraint).                                                                                 |
| `icon`             | required; trimmed, non-empty, at most 100 (`ICON_VALUE_MAX_LENGTH`). A `custom:` icon must match `^custom:[a-z0-9]+(?:-[a-z0-9]+)*$`. Lucide names are not checked.                                                                                    |
| `filter`           | optional `GroupRule`, checked by `validateGroupRule` (400 `Invalid filter`). The MCP validates it with the `query_books` filter schema first. Omitted, the scope stores `null` and matches no books.                                                   |
| `defaultSort`      | optional array of `{ field, dir }`; `field` must pass `isSortField` (a built-in sort field or `custom:<id>`). The MCP uses the `query_books` sort schema: at most 5 tiers, and `collectionOrder` is refused because a scope has no collection context. |
| `isPublic`         | optional boolean, default `false`                                                                                                                                                                                                                      |
| `syncToKobo`       | optional boolean, default `false`                                                                                                                                                                                                                      |
| `coverAspectRatio` | optional, `"2/3"` or `"1/1"` (`COVER_ASPECT_RATIOS`); the column defaults to `"2/3"`                                                                                                                                                                   |

The MCP sends only the fields the caller gave (the global `ValidationPipe` forbids unknown properties). **A duplicate name is not translated to a 409**: the unique violation surfaces as a 500, which the tool reports as unconfirmed, so check `list_smart_scopes`.

```json
// request
{
  "name": "Unread SF",
  "icon": "Rocket",
  "filter": {
    "type": "group",
    "join": "AND",
    "rules": [
      {
        "type": "rule",
        "field": "genre",
        "operator": "includesAny",
        "value": ["Science Fiction"]
      },
      { "type": "rule", "field": "readProgress", "operator": "isUnread" }
    ]
  },
  "defaultSort": [{ "field": "addedAt", "dir": "desc" }]
}
// 201: the scope with bookCount
```

## `PATCH /api/v1/smart-scopes/{id}`

Every create field is optional, with the same rules. `filter: null` clears the rule (the scope then matches no books); an omitted field is kept; `defaultSort: []` clears the default sort. The MCP requires at least one field and sends only those given. Only the owner or a superuser may update (403 `Cannot modify this smartScope`); a superuser's update stays on the owner's row.

**Kobo sync.** `UpdateSmartScopeDto` declares `syncToKobo`, so the MCP sends it in the PATCH and does not use `PUT /smart-scopes/{id}/kobo-sync` (`{ enabled }`). That route matters only for a non-owner opting in or out of someone else's **public** scope on their own Kobo (a subscription row); the MCP does not expose it.

## `DELETE /api/v1/smart-scopes/{id}`

204 with no body. Only the owner or a superuser may delete (403 `Cannot delete this smartScope`); an unknown ID is 404. Other users' Kobo subscriptions to the scope are deleted with it (cascade); books are untouched. A replay is 404.

## `POST /api/v1/smart-scopes/reorder`

Body `{ "order": [{ "id": 4, "displayOrder": 0 }, …] }`: non-empty, `id` integer ≥ 1, `displayOrder` integer ≥ 0, IDs unique (`@ArrayUnique`, and the service also refuses duplicates with 400). The MCP takes `[{ scopeId, displayOrder }]` and refuses duplicates before sending. 204 with no body.

- **Partial lists are allowed.** Only the listed scopes are updated; the others keep their `displayOrder`. Lists sort by `displayOrder`, then `name`, so ties are possible.
- **Only your own scopes.** Each row is updated `WHERE id = ? AND userId = <you>`, even for a superuser.
- **Not atomic.** The updates run in a transaction that commits, and only then does the service compare the updated count with the list length. If any ID is not a scope you own, BookOrbit answers **403 `Cannot reorder one or more smartScopes` after saving the new order of the scopes you do own**. `reorder_smart_scopes` adds a note saying so to that 403. (Collections differ: see [collections](collections.md#post-apiv1collectionsreorder).)
