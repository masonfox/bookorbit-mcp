import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { readResponseBody, type BookOrbitClient } from "./bookorbit-client.js";

import {
  PERSONAL_READ_ANNOTATIONS,
  okPersonal,
  personalReadGuard,
} from "./personal-common.js";

/**
 * Fork: personal tools for account reads: notifications, achievements, browse
 * counts, metadata providers and audiobook state (P3; tasks 3.4-3.6 of
 * close-api-gaps). Read-only GETs on the configured user's own data, audited
 * against BookOrbit v3.10.0 controllers. None of these routes is
 * `@RequireAppAttest` or interactive-only (`apiKeyForbidden: false` in
 * src/admin-routes.json).
 */

// ---- input shapes ----

/** `ListNotificationsDto.limit`: integer 1-100 (BookOrbit default 20). */
export const MAX_NOTIFICATIONS_PAGE_SIZE = 100;

/** One-based MCP paging, translated to `ListNotificationsDto` `limit`/`offset`. */
export const listNotificationsInputShape = {
  page: z.number().int().min(1).default(1).describe("One-based page number (default 1)."),
  pageSize: z
    .number()
    .int()
    .min(1)
    .max(MAX_NOTIFICATIONS_PAGE_SIZE)
    .default(20)
    .describe(`Notifications per page, 1-${MAX_NOTIFICATIONS_PAGE_SIZE} (default 20).`),
};

/** `GET /achievements` (catalogue) or `GET /achievements/hints`; neither takes a query DTO. */
export const achievementsInputShape = {
  kind: z
    .enum(["catalogue", "hints"])
    .describe(
      "catalogue: every achievement and what you have earned. hints: what to do next to earn more.",
    ),
};

/** `GET /metadata-fetch/providers` (book; optional `bookId` never sent) or `GET /authors/metadata/providers`. */
export const metadataProvidersInputShape = {
  kind: z
    .enum(["book", "author"])
    .describe(
      "book: providers for search_requestable_books. author: providers for search_author_metadata.",
    ),
};

/** `AudiobookController` GETs under `/audiobooks/:bookId/`; asset content is never read. */
export const AUDIOBOOK_STATE_KINDS = ["bookmarks", "playback-state", "manifest"] as const;

export const audiobookStateInputShape = {
  bookId: z
    .number()
    .int()
    .positive()
    .describe(
      "An audiobook's book ID from search_library, search_books, query_books or a list_* tool.",
    ),
  kind: z
    .enum(AUDIOBOOK_STATE_KINDS)
    .describe(
      "bookmarks: your audiobook bookmarks. playback-state: where you are listening. manifest: the book's tracks and chapters.",
    ),
};

async function getJson(client: BookOrbitClient, path: string): Promise<unknown> {
  return readResponseBody(await client.adminRead(path));
}

export function registerPersonalReadTools(
  server: McpServer,
  client: BookOrbitClient,
): void {
  server.registerTool(
    "list_notifications",
    {
      title: "List notifications",
      annotations: PERSONAL_READ_ANNOTATIONS,
      description:
        "Your BookOrbit notifications, newest first, one page at a time (GET /notifications?limit&offset), plus your unread count (GET /notifications/unread-count). " +
        "Each has id, type, title, message, actionUrl, meta, read, count (occurrences collapsed into the row) and timestamps; total is the number of notifications you have. " +
        "Reading does not mark anything read. Needs notification_access (demo-restricted accounts are refused).",
      inputSchema: listNotificationsInputShape,
    },
    async ({ page, pageSize }) =>
      personalReadGuard(async () => {
        const offset = (page - 1) * pageSize;
        const list = await getJson(
          client,
          `/notifications?limit=${pageSize}&offset=${offset}`,
        );
        const unread = await getJson(client, "/notifications/unread-count");
        const l =
          typeof list === "object" && list !== null
            ? (list as { items?: unknown; total?: unknown })
            : {};
        const items = Array.isArray(l.items) ? l.items : null;
        const total = typeof l.total === "number" ? l.total : null;
        const unreadCount =
          typeof unread === "object" && unread !== null
            ? ((unread as { count?: unknown }).count ?? null)
            : null;
        return okPersonal({
          page,
          pageSize,
          total,
          hasMore:
            total !== null && items !== null ? offset + items.length < total : null,
          unreadCount,
          notifications: items ?? list,
        });
      }),
  );

  server.registerTool(
    "get_achievements",
    {
      title: "Get achievements",
      annotations: PERSONAL_READ_ANNOTATIONS,
      description:
        "Your BookOrbit achievements. kind catalogue (GET /achievements): every achievement by category with what you have earned, plus totalEarned and totalAvailable. " +
        "kind hints (GET /achievements/hints): suggestions for what to do next to earn more (e.g. reading pace toward the next tier). Read-only; claims no celebrations.",
      inputSchema: achievementsInputShape,
    },
    async ({ kind }) =>
      personalReadGuard(async () =>
        okPersonal({
          kind,
          achievements: await getJson(
            client,
            kind === "hints" ? "/achievements/hints" : "/achievements",
          ),
        }),
      ),
  );

  server.registerTool(
    "get_browse_counts",
    {
      title: "Get browse counts",
      annotations: PERSONAL_READ_ANNOTATIONS,
      description:
        "The counts behind BookOrbit's browse tabs for you (GET /browse-counts): authors, series, annotations and genres, limited to what you can see.",
      inputSchema: {},
    },
    async () =>
      personalReadGuard(async () =>
        okPersonal({ counts: await getJson(client, "/browse-counts") }),
      ),
  );

  server.registerTool(
    "list_metadata_providers",
    {
      title: "List metadata providers",
      annotations: PERSONAL_READ_ANNOTATIONS,
      description:
        "The metadata providers this server offers for searches, each with its key and label (book providers are the enabled ones). kind book (GET /metadata-fetch/providers): these keys are the valid providers values for search_requestable_books. " +
        "kind author (GET /authors/metadata/providers): these keys are the valid providers values for search_author_metadata (comma-separated there). " +
        "Lists configuration only; no provider is contacted.",
      inputSchema: metadataProvidersInputShape,
    },
    async ({ kind }) =>
      personalReadGuard(async () =>
        okPersonal({
          kind,
          providers: await getJson(
            client,
            kind === "author"
              ? "/authors/metadata/providers"
              : "/metadata-fetch/providers",
          ),
        }),
      ),
  );

  server.registerTool(
    "get_audiobook_state",
    {
      title: "Get audiobook state",
      annotations: PERSONAL_READ_ANNOTATIONS,
      description:
        "Your listening state for one audiobook (GET /audiobooks/{bookId}/{kind}). bookmarks: your audiobook bookmarks (position, chapter, title, note). " +
        "playback-state: your current track (assetId), position, percentage and completion, or null when you have not started. " +
        "manifest: the book's tracks (asset ID, file ID, format, duration, size) and chapters with total duration. " +
        "Listening state and track metadata only; never audio content. BookOrbit answers 404 for playback-state and manifest when the book has no audio files.",
      inputSchema: audiobookStateInputShape,
    },
    async ({ bookId, kind }) =>
      personalReadGuard(async () => {
        const state = await getJson(client, `/audiobooks/${bookId}/${kind}`);
        return okPersonal({
          bookId,
          kind,
          state,
          ...(state === null && kind === "playback-state"
            ? { note: "No playback state saved: you have not started this audiobook." }
            : {}),
        });
      }),
  );
}
