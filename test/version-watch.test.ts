import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commitStateFile, compareVersions } from "../scripts/check-bookorbit-version.mts";

// Exercises the version-watch commit against a throwaway local repo (no network).

const STATE = ".bookorbit-version-watch.json";

// Git variables that redirect the repository, index or config (set, for example, while a
// git hook runs). Matching is by uppercased name because Windows env keys are
// case-insensitive, so a `git_dir` would still reach git.
const REDIRECTING_GIT_VARS = new Set([
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_COMMON_DIR",
  "GIT_NAMESPACE",
  "GIT_CONFIG",
  "GIT_CONFIG_GLOBAL",
  "GIT_CONFIG_SYSTEM",
  "GIT_CONFIG_COUNT",
  "GIT_CONFIG_PARAMETERS",
]);

function isRedirectingGitVar(name: string): boolean {
  const upper = name.toUpperCase();
  return (
    REDIRECTING_GIT_VARS.has(upper) ||
    upper.startsWith("GIT_CONFIG_KEY_") ||
    upper.startsWith("GIT_CONFIG_VALUE_")
  );
}

// Copies `source` without any redirecting git variable, then points global config at a
// file that does not exist and skips system config, so every git call stays in the temp repo.
function sanitizedGitEnv(
  source: NodeJS.ProcessEnv,
  globalConfig: string,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const name of Object.keys(source)) {
    if (!isRedirectingGitVar(name)) env[name] = source[name];
  }
  env.GIT_CONFIG_NOSYSTEM = "1";
  env.GIT_CONFIG_GLOBAL = globalConfig;
  return env;
}

const ISOLATION_DIR = mkdtempSync(join(tmpdir(), "version-watch-env-"));
after(() => rmSync(ISOLATION_DIR, { recursive: true, force: true }));
const GIT_ENV = sanitizedGitEnv(
  process.env,
  join(ISOLATION_DIR, "absent-global.gitconfig"),
);

function git(dir: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd: dir, encoding: "utf8", env: GIT_ENV }).trim();
}

function tempRepo(t: { after: (fn: () => void) => void }): string {
  const dir = mkdtempSync(join(tmpdir(), "version-watch-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const hooks = join(dir, ".test-hooks");
  mkdirSync(hooks);
  git(dir, "init", "-q");
  git(dir, "config", "--local", "user.name", "Test");
  git(dir, "config", "--local", "user.email", "test@example.invalid");
  git(dir, "config", "--local", "commit.gpgsign", "false");
  // Isolate from any global hooks; a test adds its own when it needs one.
  git(dir, "config", "--local", "core.hooksPath", hooks);
  writeFileSync(join(dir, STATE), '{"lastCheckedAt":null}\n');
  writeFileSync(join(dir, "other.txt"), "one\n");
  git(dir, "add", "--", STATE, "other.txt");
  git(dir, "commit", "-q", "-m", "initial");
  return dir;
}

test("the git env builder drops redirecting variables in any case", () => {
  const env = sanitizedGitEnv(
    {
      Git_Dir: "/elsewhere",
      git_work_tree: "/elsewhere",
      GIT_CONFIG_KEY_0: "user.name",
      git_config_value_0: "Someone",
      Git_Config_Parameters: "'user.name=Someone'",
      GIT_CONFIG_GLOBAL: "/elsewhere/.gitconfig",
      GIT_AUTHOR_NAME: "Kept",
      PATH: "/bin",
    },
    "/isolated/.gitconfig",
  );
  assert.deepEqual(env, {
    GIT_AUTHOR_NAME: "Kept",
    PATH: "/bin",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/isolated/.gitconfig",
  });
});

const commitCount = (dir: string) => Number(git(dir, "rev-list", "--count", "HEAD"));

test("only the state file is committed; other staged changes stay staged", (t) => {
  const dir = tempRepo(t);
  writeFileSync(join(dir, "other.txt"), "two\n");
  writeFileSync(join(dir, "unrelated.txt"), "new\n");
  git(dir, "add", "--", "other.txt", "unrelated.txt");
  writeFileSync(join(dir, STATE), '{"lastCheckedAt":"2026-12-01"}\n');

  assert.equal(commitStateFile("chore: state", dir, GIT_ENV), true);
  assert.equal(commitCount(dir), 2);
  assert.deepEqual(git(dir, "show", "--name-only", "--format=", "HEAD").split("\n"), [
    STATE,
  ]);
  assert.deepEqual(git(dir, "diff", "--cached", "--name-only").split("\n").sort(), [
    "other.txt",
    "unrelated.txt",
  ]);
});

test("an unchanged state file makes no commit", (t) => {
  const dir = tempRepo(t);
  assert.equal(commitStateFile("chore: state", dir, GIT_ENV), false);
  assert.equal(commitCount(dir), 1);
});

test("a failing commit throws instead of being reported as success", (t) => {
  const dir = tempRepo(t);
  writeFileSync(
    join(dir, ".test-hooks", "pre-commit"),
    "#!/bin/sh\necho VERSION_WATCH_HOOK_REJECT >&2\nexit 1\n",
    {
      mode: 0o755,
    },
  );
  writeFileSync(join(dir, STATE), '{"lastCheckedAt":"2026-12-01"}\n');
  // The hook's marker proves the commit itself was rejected, not some earlier git step.
  assert.throws(
    () => commitStateFile("chore: state", dir, GIT_ENV),
    (error: Error & { stderr?: Buffer | string }) =>
      String(error.stderr ?? "").includes("VERSION_WATCH_HOOK_REJECT") ||
      error.message.includes("VERSION_WATCH_HOOK_REJECT"),
  );
  assert.equal(commitCount(dir), 1);
});

test("version compare keeps full precision for long components", () => {
  assert.ok(compareVersions("v3.11.9007199254740993", "v3.11.9007199254740992") > 0);
  assert.ok(compareVersions("v3.11.9007199254740992", "v3.11.9007199254740993") < 0);
  assert.equal(compareVersions("v3.11.0", "3.11.0"), 0);
  assert.ok(compareVersions("v3.12.0", "v3.11.99") > 0);
});

test("version tags with leading zeros are rejected", () => {
  assert.throws(
    () => compareVersions("v3.011.0", "v3.11.0"),
    /expected a vX\.Y\.Z version tag/,
  );
  assert.throws(
    () => compareVersions("v3.11.0", "v03.11.0"),
    /expected a vX\.Y\.Z version tag/,
  );
});
