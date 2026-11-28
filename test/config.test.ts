import { test } from "node:test";
import assert from "node:assert/strict";
import { authNotice, loadConfig, loadHttpConfig } from "../src/config.js";
import { loadInboundAuthConfig } from "../src/config.js";
import { loadAdminToolsFlag } from "../src/config.js";
import { loadOAuthConfig, loadPathTokenFlag } from "../src/config.js";

test("HTTP mode listens on 0.0.0.0:8000 by default", () => {
  assert.deepEqual(loadHttpConfig({}), { host: "0.0.0.0", port: 8000 });
});

test("MCP_HTTP_HOST and MCP_HTTP_PORT override the listener", () => {
  assert.deepEqual(
    loadHttpConfig({ MCP_HTTP_HOST: "127.0.0.1", MCP_HTTP_PORT: "9123" }),
    {
      host: "127.0.0.1",
      port: 9123,
    },
  );
});

test("an invalid MCP_HTTP_PORT is rejected", () => {
  for (const bad of ["0", "65536", "80a", "-1", "1.5"])
    assert.throws(() => loadHttpConfig({ MCP_HTTP_PORT: bad }), /MCP_HTTP_PORT/);
});

// Synthetic and obviously fake: "bok_" plus 49 base62 characters, as the format requires.
const FAKE_KEY = `bok_${"SyntheticFakeKeyForTests".padEnd(49, "0")}`;
const URL_ONLY = { BOOKORBIT_URL: "https://bookorbit.invalid" };

test("BOOKORBIT_API_KEY alone configures key mode without password or token", () => {
  const config = loadConfig({ ...URL_ONLY, BOOKORBIT_API_KEY: ` ${FAKE_KEY} ` });
  assert.equal(config.authMode, "api_key");
  assert.deepEqual(config.client, { baseUrl: URL_ONLY.BOOKORBIT_URL, apiKey: FAKE_KEY });
  assert.deepEqual(config.ignoredAuthVariables, []);
});

test("a malformed API key is rejected without echoing it", () => {
  for (const bad of [
    "bok_short",
    `${FAKE_KEY}0`,
    `bok_${"Synthetic-Fake".padEnd(49, "0")}`,
    FAKE_KEY.replace("bok_", "key_"),
  ]) {
    assert.throws(
      () => loadConfig({ ...URL_ONLY, BOOKORBIT_API_KEY: bad }),
      (error: Error) =>
        /BOOKORBIT_API_KEY/.test(error.message) && !error.message.includes(bad),
    );
  }
});

test("an API key in BOOKORBIT_TOKEN is rejected with a hint to use BOOKORBIT_API_KEY", () => {
  assert.throws(
    () => loadConfig({ ...URL_ONLY, BOOKORBIT_TOKEN: FAKE_KEY }),
    (error: Error) =>
      /BOOKORBIT_API_KEY/.test(error.message) && !error.message.includes(FAKE_KEY),
  );
});

test("auth precedence is API key, then static token, then username and password", () => {
  const all = loadConfig({
    ...URL_ONLY,
    BOOKORBIT_API_KEY: FAKE_KEY,
    BOOKORBIT_TOKEN: "synthetic-session",
    BOOKORBIT_USERNAME: "synthetic-user",
    BOOKORBIT_PASSWORD: "synthetic-password",
  });
  assert.equal(all.authMode, "api_key");
  assert.deepEqual(all.client, { baseUrl: URL_ONLY.BOOKORBIT_URL, apiKey: FAKE_KEY });
  assert.deepEqual(all.ignoredAuthVariables, [
    "BOOKORBIT_TOKEN",
    "BOOKORBIT_USERNAME",
    "BOOKORBIT_PASSWORD",
  ]);

  const token = loadConfig({
    ...URL_ONLY,
    BOOKORBIT_TOKEN: "synthetic-session",
    BOOKORBIT_USERNAME: "synthetic-user",
    BOOKORBIT_PASSWORD: "synthetic-password",
  });
  assert.equal(token.authMode, "token");
  assert.deepEqual(token.client, {
    baseUrl: URL_ONLY.BOOKORBIT_URL,
    token: "synthetic-session",
  });
  assert.deepEqual(token.ignoredAuthVariables, [
    "BOOKORBIT_USERNAME",
    "BOOKORBIT_PASSWORD",
  ]);

  const password = loadConfig({
    ...URL_ONLY,
    BOOKORBIT_USERNAME: "synthetic-user",
    BOOKORBIT_PASSWORD: "synthetic-password",
  });
  assert.equal(password.authMode, "password");
  assert.deepEqual(password.client, {
    baseUrl: URL_ONLY.BOOKORBIT_URL,
    username: "synthetic-user",
    password: "synthetic-password",
  });
});

test("missing credentials name every supported auth method", () => {
  assert.throws(
    () => loadConfig({ ...URL_ONLY, BOOKORBIT_USERNAME: "synthetic-user" }),
    /BOOKORBIT_API_KEY.*BOOKORBIT_USERNAME.*BOOKORBIT_TOKEN/s,
  );
});

test("the startup notice names ignored auth variables but never their values", () => {
  const config = loadConfig({
    ...URL_ONLY,
    BOOKORBIT_API_KEY: FAKE_KEY,
    BOOKORBIT_PASSWORD: "synthetic-password",
  });
  const notice = authNotice(config);
  assert.match(notice!, /BOOKORBIT_API_KEY.*ignoring BOOKORBIT_PASSWORD/);
  assert.ok(!notice!.includes(FAKE_KEY) && !notice!.includes("synthetic-password"));
  assert.equal(
    authNotice(loadConfig({ ...URL_ONLY, BOOKORBIT_API_KEY: FAKE_KEY })),
    undefined,
  );
});

// ---- inbound auth (MCP_AUTH_TOKEN) ----

const VALID_INBOUND_TOKEN = "a1".repeat(32); // 64 hex characters, synthetic

test("a 64-character hex MCP_AUTH_TOKEN enables inbound auth", () => {
  assert.deepEqual(loadInboundAuthConfig({ MCP_AUTH_TOKEN: VALID_INBOUND_TOKEN }), {
    authToken: VALID_INBOUND_TOKEN,
  });
  assert.deepEqual(
    loadInboundAuthConfig({ MCP_AUTH_TOKEN: `  ${VALID_INBOUND_TOKEN}\n` }),
    { authToken: VALID_INBOUND_TOKEN },
  );
  const urlSafe = "Ab_-".repeat(8);
  assert.equal(loadInboundAuthConfig({ MCP_AUTH_TOKEN: urlSafe }).authToken, urlSafe);
});

test("an empty or whitespace MCP_AUTH_TOKEN is treated as unset", () => {
  for (const value of [undefined, "", "   ", "\t\n"])
    assert.equal(loadInboundAuthConfig({ MCP_AUTH_TOKEN: value }).authToken, undefined);
  assert.equal(loadInboundAuthConfig({}).authToken, undefined);
});

test("a short MCP_AUTH_TOKEN is rejected with guidance and without echoing it", () => {
  const short = "b".repeat(31);
  assert.throws(
    () => loadInboundAuthConfig({ MCP_AUTH_TOKEN: short }),
    (error: Error) =>
      error.message.includes("MCP_AUTH_TOKEN") &&
      error.message.includes("32") &&
      error.message.includes("openssl rand -hex 32") &&
      !error.message.includes(short),
  );
});

test("an MCP_AUTH_TOKEN with invalid characters is rejected without echoing it", () => {
  for (const bad of ["/", "+", "=", " "]) {
    const value = `c${"d".repeat(20)}${bad}${"e".repeat(20)}`;
    assert.throws(
      () => loadInboundAuthConfig({ MCP_AUTH_TOKEN: value }),
      (error: Error) =>
        error.message.includes("openssl rand -hex 32") &&
        !error.message.includes(value) &&
        !error.message.includes("ddddd"),
    );
  }
});

test("BOOKORBIT_ADMIN_TOOLS is off when unset or empty", () => {
  assert.equal(loadAdminToolsFlag({}), false);
  assert.equal(loadAdminToolsFlag({ BOOKORBIT_ADMIN_TOOLS: "" }), false);
  assert.equal(loadAdminToolsFlag({ BOOKORBIT_ADMIN_TOOLS: "   " }), false);
});

test("BOOKORBIT_ADMIN_TOOLS accepts true/1/yes/on, case-insensitive and trimmed", () => {
  for (const value of ["true", "1", "yes", "on", " YES ", "On", "TRUE"])
    assert.equal(loadAdminToolsFlag({ BOOKORBIT_ADMIN_TOOLS: value }), true, value);
});

test("BOOKORBIT_ADMIN_TOOLS accepts false/0/no/off", () => {
  for (const value of ["false", "0", "no", "off", " Off ", "FALSE"])
    assert.equal(loadAdminToolsFlag({ BOOKORBIT_ADMIN_TOOLS: value }), false, value);
});

test("an unrecognized BOOKORBIT_ADMIN_TOOLS stops startup listing accepted values", () => {
  for (const value of ["enabled", "2", "y", "disable"])
    assert.throws(
      () => loadAdminToolsFlag({ BOOKORBIT_ADMIN_TOOLS: value }),
      (error: Error) =>
        /BOOKORBIT_ADMIN_TOOLS/.test(error.message) &&
        /true, 1, yes, on/.test(error.message) &&
        /false, 0, no, off/.test(error.message),
    );
});

// ---- fork: inbound auth (OAuth and path token) ----

test("MCP_AUTH_PATH_TOKEN is on when unset, empty or true/1/yes/on", () => {
  assert.equal(loadPathTokenFlag({}), true);
  for (const value of ["", "  ", "true", "1", "yes", "on", " ON ", "True"]) {
    assert.equal(loadPathTokenFlag({ MCP_AUTH_PATH_TOKEN: value }), true, value);
  }
});

test("MCP_AUTH_PATH_TOKEN accepts false/0/no/off", () => {
  for (const value of ["false", "0", "no", "off", " OFF ", "False"]) {
    assert.equal(loadPathTokenFlag({ MCP_AUTH_PATH_TOKEN: value }), false, value);
  }
});

test("an unrecognized MCP_AUTH_PATH_TOKEN stops startup naming the variable", () => {
  for (const value of ["maybe", "2", "enabled"]) {
    assert.throws(
      () => loadPathTokenFlag({ MCP_AUTH_PATH_TOKEN: value }),
      /MCP_AUTH_PATH_TOKEN/,
      value,
    );
  }
});

const CLAUDE_CALLBACKS = [
  "https://claude.ai/api/mcp/auth_callback",
  "https://claude.com/api/mcp/auth_callback",
];

test("OAuth is off when MCP_PUBLIC_URL is unset or empty", () => {
  assert.deepEqual(loadOAuthConfig({}, VALID_INBOUND_TOKEN), {
    redirectUris: CLAUDE_CALLBACKS,
  });
  assert.equal(
    loadOAuthConfig({ MCP_PUBLIC_URL: "  " }, VALID_INBOUND_TOKEN).publicUrl,
    undefined,
  );
  // Without a public URL, a missing token is fine.
  assert.equal(loadOAuthConfig({}, undefined).publicUrl, undefined);
});

test("a valid MCP_PUBLIC_URL turns OAuth on with one trailing slash removed", () => {
  assert.equal(
    loadOAuthConfig({ MCP_PUBLIC_URL: " https://mcp.example.com/ " }, VALID_INBOUND_TOKEN)
      .publicUrl,
    "https://mcp.example.com",
  );
  assert.equal(
    loadOAuthConfig(
      { MCP_PUBLIC_URL: "https://mcp.example.com:8443" },
      VALID_INBOUND_TOKEN,
    ).publicUrl,
    "https://mcp.example.com:8443",
  );
  for (const local of [
    "http://localhost:8000",
    "http://127.0.0.1:8000",
    "http://[::1]:8000",
  ]) {
    assert.equal(
      loadOAuthConfig({ MCP_PUBLIC_URL: local }, VALID_INBOUND_TOKEN).publicUrl,
      local,
    );
  }
});

test("MCP_PUBLIC_URL without MCP_AUTH_TOKEN stops startup", () => {
  assert.throws(
    () => loadOAuthConfig({ MCP_PUBLIC_URL: "https://mcp.example.com" }, undefined),
    /OAuth.*requires MCP_AUTH_TOKEN/,
  );
});

test("an invalid MCP_PUBLIC_URL stops startup naming the variable", () => {
  for (const value of [
    "http://mcp.example.com",
    "https://mcp.example.com/base",
    "https://mcp.example.com//",
    "https://mcp.example.com/?x=1",
    "https://mcp.example.com/#frag",
    "https://user:pw@mcp.example.com",
    "ftp://mcp.example.com",
    "mcp.example.com",
    "not a url",
  ]) {
    assert.throws(
      () => loadOAuthConfig({ MCP_PUBLIC_URL: value }, VALID_INBOUND_TOKEN),
      (error: Error) =>
        /MCP_PUBLIC_URL/.test(error.message) &&
        !error.message.includes(VALID_INBOUND_TOKEN),
      value,
    );
  }
});

test("MCP_OAUTH_REDIRECT_URIS defaults to the Claude callbacks", () => {
  const config = loadOAuthConfig(
    { MCP_PUBLIC_URL: "https://mcp.example.com", MCP_OAUTH_REDIRECT_URIS: " " },
    VALID_INBOUND_TOKEN,
  );
  assert.deepEqual(config.redirectUris, CLAUDE_CALLBACKS);
});

test("MCP_OAUTH_REDIRECT_URIS replaces the allowlist", () => {
  const config = loadOAuthConfig(
    {
      MCP_PUBLIC_URL: "https://mcp.example.com",
      MCP_OAUTH_REDIRECT_URIS:
        "https://claude.ai/api/mcp/auth_callback, http://localhost:6274/oauth/callback",
    },
    VALID_INBOUND_TOKEN,
  );
  assert.deepEqual(config.redirectUris, [
    "https://claude.ai/api/mcp/auth_callback",
    "http://localhost:6274/oauth/callback",
  ]);
  assert.ok(!config.redirectUris.includes("https://claude.com/api/mcp/auth_callback"));
});

test("an invalid MCP_OAUTH_REDIRECT_URIS entry stops startup naming the variable", () => {
  for (const value of [
    "ftp://example.com/cb",
    "http://example.com/cb",
    "https://claude.ai/cb#frag",
    "/relative/cb",
  ]) {
    assert.throws(
      () =>
        loadOAuthConfig(
          { MCP_PUBLIC_URL: "https://mcp.example.com", MCP_OAUTH_REDIRECT_URIS: value },
          VALID_INBOUND_TOKEN,
        ),
      /MCP_OAUTH_REDIRECT_URIS/,
      value,
    );
  }
});
