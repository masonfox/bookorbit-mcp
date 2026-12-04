import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ADMIN_DESTRUCTIVE_ANNOTATIONS,
  ADMIN_INSTRUCTIONS,
  ADMIN_OUTPUT_CAP,
  ADMIN_OVERWRITE_ANNOTATIONS,
  ADMIN_READ_ANNOTATIONS,
  ADMIN_WRITE_ANNOTATIONS,
  adminWriteGuard,
  capText,
  registerAdminTools,
  okCapped,
  unconfirmedNote,
  withOpenWorld,
} from "../src/admin-tools.js";
import {
  BookOrbitClient,
  BookOrbitError,
  WriteNotConfirmedError,
  WriteNotSentError,
} from "../src/bookorbit-client.js";
import { registerPersonalTools } from "../src/personal-tools.js";
import { registerWriteTools } from "../src/write-tools.js";
import { errorText, ok } from "../src/tool-utils.js";
import { adminRecordingClient, adminTools, json } from "./helpers.js";

test("ADMIN_INSTRUCTIONS is under 400 characters and says when to use admin tools", () => {
  assert.ok(ADMIN_INSTRUCTIONS.length < 400, `${ADMIN_INSTRUCTIONS.length} characters`);
  assert.match(ADMIN_INSTRUCTIONS, /library-wide/);
  assert.match(ADMIN_INSTRUCTIONS, /explicit request/);
  assert.match(ADMIN_INSTRUCTIONS, /discovery or list tool/);
});

test("capText leaves short output unchanged", () => {
  const data = { a: 1, b: ["x"] };
  assert.equal(capText(data), JSON.stringify(data, null, 2));
  assert.equal(capText("plain"), "plain");
});

test("capText truncates a 200,000-character body within the cap with a note", () => {
  const data = { body: "x".repeat(200_000) };
  const original = JSON.stringify(data, null, 2);
  const text = capText(data);
  assert.ok(text.length <= ADMIN_OUTPUT_CAP, `${text.length}`);
  assert.ok(text.length > ADMIN_OUTPUT_CAP - 500);
  const note = JSON.parse(text.slice(text.lastIndexOf("{")));
  assert.deepEqual(note, {
    truncated: true,
    originalLength: original.length,
    hint: "Narrow the request with paging, a smaller limit or filters to see the rest.",
  });
  assert.match(text, /\[output truncated\]/);
});

test("capText honours a custom cap and hint", () => {
  const text = capText("y".repeat(1000), { max: 300, hint: "Use a smaller limit." });
  assert.ok(text.length <= 300);
  assert.match(text, /"originalLength":1000/);
  assert.match(text, /Use a smaller limit\./);
});

test("okCapped wraps capped text as a tool result", () => {
  const result = okCapped({ a: 1 });
  assert.deepEqual(result, ok({ a: 1 }));
  assert.ok(okCapped("z".repeat(70_000)).content[0].type === "text");
});

test("annotation presets follow the write labelling rules", () => {
  assert.equal(ADMIN_READ_ANNOTATIONS.readOnlyHint, true);
  assert.equal(ADMIN_WRITE_ANNOTATIONS.readOnlyHint, false);
  assert.equal(ADMIN_WRITE_ANNOTATIONS.destructiveHint, false);
  assert.equal(ADMIN_DESTRUCTIVE_ANNOTATIONS.destructiveHint, true);
  assert.equal(ADMIN_DESTRUCTIVE_ANNOTATIONS.idempotentHint, false);
  assert.equal(ADMIN_OVERWRITE_ANNOTATIONS.idempotentHint, true);
  for (const preset of [
    ADMIN_READ_ANNOTATIONS,
    ADMIN_WRITE_ANNOTATIONS,
    ADMIN_DESTRUCTIVE_ANNOTATIONS,
    ADMIN_OVERWRITE_ANNOTATIONS,
  ])
    assert.equal(preset.openWorldHint, false);
  assert.deepEqual(withOpenWorld(ADMIN_WRITE_ANNOTATIONS), {
    ...ADMIN_WRITE_ANNOTATIONS,
    openWorldHint: true,
  });
});

const CHECK = "check the book with get_book";

test("adminWriteGuard adds the unconfirmed note after a 502, with one request sent", async () => {
  const { client, requests } = adminRecordingClient(
    () => new Response("bad gateway", { status: 502 }),
  );
  const result = await adminWriteGuard(async () => {
    await client.adminWrite("/books/1/metadata", "PATCH", { title: "T" }, "the update");
    return ok({});
  }, CHECK);
  assert.equal(requests.length, 1);
  assert.equal(result.isError, true);
  const text = (result.content[0] as { text: string }).text;
  assert.match(text, /Could not confirm the update/);
  assert.ok(text.endsWith(unconfirmedNote(CHECK)));
  assert.equal(
    unconfirmedNote(CHECK),
    "Outcome unconfirmed: the request was not retried after this outcome; BookOrbit may or " +
      "may not have applied it. Before trying again, check the book with get_book.",
  );
});

test("adminWriteGuard reports a 403 read-only refusal with the hint and no note", async () => {
  const { client } = adminRecordingClient(() =>
    json({ message: "Read-only key", errorCode: "API_KEY_READ_ONLY" }, 403),
  );
  const result = await adminWriteGuard(async () => {
    await client.adminWrite("/books/1/metadata", "PATCH", {}, "the update");
    return ok({});
  }, CHECK);
  const text = (result.content[0] as { text: string }).text;
  assert.equal(result.isError, true);
  assert.match(text, /BookOrbit error \(403\)/);
  assert.match(text, /Hint: .*read-only key/);
  assert.doesNotMatch(text, /Outcome unconfirmed/);
});

test("adminWriteGuard leaves the note off for not-sent and local errors", async () => {
  for (const error of [
    new WriteNotSentError("The update was not applied: authentication failed."),
    new BookOrbitError("Bad gateway", 502, "/auth/refresh"),
    new Error("bookIds must have at most 50 entries"),
  ]) {
    const result = await adminWriteGuard(async () => {
      throw error;
    }, CHECK);
    assert.equal(result.isError, true);
    assert.doesNotMatch((result.content[0] as { text: string }).text, /unconfirmed/);
  }
  const result = await adminWriteGuard(async () => {
    throw new WriteNotConfirmedError("Could not confirm the update.");
  }, CHECK);
  assert.match((result.content[0] as { text: string }).text, /Outcome unconfirmed/);
});

/**
 * Personal, admin and upstream write tools over a password-mode client whose
 * login fails: by default BookOrbit rejects it; `login` can replace that.
 */
function rejectedLoginTools(
  login: () => Response = () =>
    json({ statusCode: 401, message: "Invalid credentials" }, 401),
) {
  const requests: string[] = [];
  const client = new BookOrbitClient({
    baseUrl: "https://bookorbit.invalid",
    username: "synthetic-user",
    password: "synthetic-password",
    retryDelayMs: 0,
    fetchImpl: (async (input: string | URL | Request, init: RequestInit = {}) => {
      const path = new URL(String(input)).pathname.replace("/api/v1", "");
      requests.push(`${init.method ?? "GET"} ${path}`);
      if (path === "/auth/login") return login();
      return json({ id: 1 });
    }) as typeof fetch,
  });
  const handlers = new Map<string, (args: never) => Promise<unknown>>();
  const server = {
    registerTool(name: string, _cfg: unknown, fn: (args: never) => Promise<unknown>) {
      handlers.set(name, fn);
    },
  };
  registerPersonalTools(server as never, client);
  registerAdminTools(server as never, client);
  registerWriteTools(server as never, client);
  const call = async (name: string, args: Record<string, unknown>) =>
    (await handlers.get(name)!(args as never)) as {
      isError?: boolean;
      content: Array<{ text: string }>;
    };
  return { requests, call };
}

const loginNetworkFailure = () => {
  throw new TypeError("fetch failed");
};

test("a rejected password login before a personal write says the note was not applied", async () => {
  const h = rejectedLoginTools();
  const result = await h.call("set_personal_note", { bookId: 7, note: "synthetic" });
  assert.equal(result.isError, true);
  assert.deepEqual(h.requests, ["POST /auth/login"]);
  assert.ok(
    result.content[0].text.includes(
      "was not applied: authentication failed before BookOrbit accepted it (BookOrbit error (401) on /auth/login: Invalid credentials)",
    ),
    result.content[0].text,
  );
  assert.doesNotMatch(result.content[0].text, /unconfirmed/i);
});

test("a rejected password login before an admin write says the scan was not applied", async () => {
  const h = rejectedLoginTools();
  const result = await h.call("scan_library", { libraryId: 4 });
  assert.equal(result.isError, true);
  assert.deepEqual(h.requests, ["POST /auth/login"]);
  assert.match(result.content[0].text, /was not applied: authentication failed/);
  assert.doesNotMatch(result.content[0].text, /unconfirmed/i);
});

test("a login network failure before a personal write says it was not applied", async () => {
  const h = rejectedLoginTools(loginNetworkFailure);
  const result = await h.call("set_personal_note", { bookId: 7, note: "synthetic" });
  assert.equal(result.isError, true);
  assert.deepEqual(h.requests, ["POST /auth/login"]);
  assert.ok(
    result.content[0].text.includes(
      "was not applied: authentication failed before BookOrbit accepted it (fetch failed)",
    ),
    result.content[0].text,
  );
  assert.doesNotMatch(result.content[0].text, /unconfirmed/i);
});

test("a login network failure before an upstream write says the rating was not applied", async () => {
  const h = rejectedLoginTools(loginNetworkFailure);
  const result = await h.call("set_rating", { bookIds: [7], rating: 4 });
  assert.equal(result.isError, true);
  assert.deepEqual(h.requests, ["POST /auth/login"]);
  assert.ok(
    result.content[0].text.includes(
      "was not applied: authentication failed before BookOrbit accepted it (fetch failed)",
    ),
    result.content[0].text,
  );
  assert.doesNotMatch(result.content[0].text, /unconfirmed|may or may not/i);
});

test("an unreadable login response before a personal write says it was not applied", async () => {
  const h = rejectedLoginTools(() => new Response("not json", { status: 200 }));
  const result = await h.call("set_personal_note", { bookId: 7, note: "synthetic" });
  assert.equal(result.isError, true);
  assert.deepEqual(h.requests, ["POST /auth/login"]);
  assert.match(result.content[0].text, /was not applied: authentication failed/);
  assert.doesNotMatch(result.content[0].text, /unconfirmed/i);
});

test("adminWriteGuard passes a successful result through", async () => {
  const result = await adminWriteGuard(async () => ok({ done: true }), CHECK);
  assert.deepEqual(result, ok({ done: true }));
});

test("adminTools helper registers the admin groups without duplicates", () => {
  const h = adminTools(() => json({}));
  assert.ok(Array.isArray(h.names));
  assert.equal(new Set(h.names).size, h.names.length);
  for (const name of h.names) {
    const annotations = h.configs.get(name)!.annotations ?? {};
    if (annotations.readOnlyHint === false)
      assert.match(h.configs.get(name)!.description ?? "", /^WRITE:/, name);
  }
});

test("errorText keeps the remediation hint of the auth error behind WriteNotSentError", () => {
  const cause = new BookOrbitError(
    "Rate limited",
    403,
    "/auth/login",
    "APP_ATTEST_REQUIRED",
  );
  const text = errorText(
    new WriteNotSentError("Rating was not applied: authentication failed.", { cause }),
  );
  assert.match(text, /^Error: Rating was not applied/);
  assert.match(text, /\nHint: .*App Attest/);
});
