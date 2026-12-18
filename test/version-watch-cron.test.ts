import { after, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runCheck } from "../scripts/check-bookorbit-version.mts";
import { sanitizedGitEnv } from "./git-env.js";

// Exercises scripts/bookorbit-version-cron.sh by sourcing it in bash and replacing its SSH
// transport (`remote_exec`) with local execution of the same command lines, against a temp
// bare "origin" and a stale clone. No network, no ssh, no hermes.

const STATE = ".bookorbit-version-watch.json";
const fwd = (p: string) => p.replace(/\\/g, "/");
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const WRAPPER = fwd(join(REPO_ROOT, "scripts", "bookorbit-version-cron.sh"));

// On Windows, `bash` on PATH can be WSL's launcher; prefer Git for Windows' bash.
function resolveBash(): string {
  if (process.env.VERSION_WATCH_TEST_BASH) return process.env.VERSION_WATCH_TEST_BASH;
  if (process.platform === "win32") {
    for (const candidate of [
      "C:/Program Files/Git/bin/bash.exe",
      "C:/Program Files/Git/usr/bin/bash.exe",
    ]) {
      if (existsSync(candidate)) return candidate;
    }
  }
  return "bash";
}
const BASH = resolveBash();

const ISOLATION_DIR = mkdtempSync(join(tmpdir(), "version-watch-cron-env-"));
after(() => rmSync(ISOLATION_DIR, { recursive: true, force: true }));
const GIT_ENV: NodeJS.ProcessEnv = {
  ...sanitizedGitEnv(process.env, join(ISOLATION_DIR, "absent-global.gitconfig")),
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.invalid",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.invalid",
};
// Never let the caller's real deployment settings leak into a test.
for (const name of [
  "BOOKORBIT_SSH_ALIAS",
  "BOOKORBIT_WIN_REPO_PATH",
  "BOOKORBIT_VERSION_WATCH_LOG",
  "HERMES_BIN",
]) {
  delete GIT_ENV[name];
}

function git(dir: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd: dir, encoding: "utf8", env: GIT_ENV }).trim();
}

function stateJson(trackedVersion: string): string {
  return (
    JSON.stringify(
      {
        trackedVersion,
        trackedAt: "2026-12-05",
        lastCheckedAt: null,
        lastCheckedVersion: null,
        lastGapAuditTaskId: null,
        lastGapAuditCreatedAt: null,
      },
      null,
      2,
    ) + "\n"
  );
}

function commitState(dir: string, trackedVersion: string, message: string): string {
  writeFileSync(join(dir, STATE), stateJson(trackedVersion));
  git(dir, "add", "--", STATE);
  git(dir, "commit", "-q", "-m", message);
  return git(dir, "rev-parse", "HEAD");
}

// The fixture clone is passed to the wrapper as BOOKORBIT_WIN_REPO_PATH, so its resolved
// path must satisfy the wrapper's allowlist. The host temp dir may not (e.g. an `@` in it),
// so fall back to an ignored repo-local dir.
const SAFE_TARGET_PATH = /^[A-Za-z0-9 _./:-]+$/;
function fixtureBase(): string | undefined {
  for (const candidate of [
    tmpdir(),
    join(REPO_ROOT, "node_modules", ".cache", "version-watch-cron-test"),
  ]) {
    try {
      mkdirSync(candidate, { recursive: true });
      const resolved = fwd(realpathSync.native(candidate));
      if (SAFE_TARGET_PATH.test(resolved)) return resolved;
    } catch {
      // Not creatable or resolvable: try the next candidate.
    }
  }
  return undefined;
}
const FIXTURE_BASE = fixtureBase();
const NO_FIXTURE_BASE =
  "no writable fixture dir whose path matches the wrapper's allowlist " +
  "(letters, digits, spaces and _ . / : -); neither the temp dir nor " +
  "node_modules/.cache/version-watch-cron-test qualifies";

/** A test that needs `staleFixture`; skipped with a reason when no safe fixture dir exists. */
function fixtureTest(name: string, fn: (t: TestContext) => void | Promise<void>) {
  test(name, (t) => {
    if (!FIXTURE_BASE) {
      t.skip(NO_FIXTURE_BASE);
      return;
    }
    return fn(t);
  });
}

interface Fixture {
  root: string;
  origin: string;
  clone: string;
  log: string;
  /** origin/main's commit (state v3.12.0), which the clone has not fetched yet. */
  mainSha: string;
  /** The clone's local-only check-in commit (state v3.10.0) on its stale branch. */
  staleSha: string;
}

/**
 * Reproduces the production drift: the clone sits on a local `bookorbit-version-watch`
 * branch carrying a local-only check-in commit on top of an old main (trackedVersion
 * v3.10.0), with an uncommitted on-disk state edit, while origin/main has moved on to
 * v3.12.0 and the clone has not fetched it. A local branch and a tag named `origin/main`
 * point at the stale commit, so an unqualified `origin/main` would resolve to it.
 */
function staleFixture(t: { after: (fn: () => void) => void }): Fixture {
  if (!FIXTURE_BASE) throw new Error(NO_FIXTURE_BASE);
  // The long path: the wrapper rejects 8.3 short names such as `USERNA~1` (`~` is not an
  // allowed path character).
  const root = fwd(
    realpathSync.native(mkdtempSync(join(FIXTURE_BASE, "version-watch-cron-"))),
  );
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const origin = `${root}/origin.git`;
  const seed = `${root}/seed`;
  const clone = `${root}/clone with space`;
  execFileSync("git", ["init", "-q", "--bare", origin], { env: GIT_ENV });
  execFileSync("git", ["init", "-q", seed], { env: GIT_ENV });
  git(seed, "checkout", "-q", "-b", "main");
  git(seed, "config", "--local", "commit.gpgsign", "false");
  commitState(seed, "v3.10.0", "seed: tracked v3.10.0");
  git(seed, "remote", "add", "origin", origin);
  git(seed, "push", "-q", "origin", "main");
  git(origin, "symbolic-ref", "HEAD", "refs/heads/main");

  execFileSync("git", ["clone", "-q", origin, clone], { env: GIT_ENV });
  git(clone, "config", "--local", "commit.gpgsign", "false");
  git(clone, "checkout", "-q", "-b", "bookorbit-version-watch");
  writeFileSync(
    join(clone, STATE),
    stateJson("v3.10.0").replace(
      '"lastCheckedAt": null',
      '"lastCheckedAt": "2026-12-14"',
    ),
  );
  git(clone, "commit", "-q", "-am", "chore(version-watch): BookOrbit v3.12.0 detected");
  const staleSha = git(clone, "rev-parse", "HEAD");
  // A local branch and a tag that shadow the short name `origin/main`; the sync must still
  // use the remote-tracking ref.
  git(clone, "update-ref", "refs/heads/origin/main", staleSha);
  git(clone, "update-ref", "refs/tags/origin/main", staleSha);
  // The previous run's on-disk-only state edit.
  writeFileSync(
    join(clone, STATE),
    stateJson("v3.10.0").replace(
      '"lastCheckedAt": null',
      '"lastCheckedAt": "2026-12-15"',
    ),
  );

  // origin/main moves on (the v3.12 audit's PR) after the clone last fetched.
  const mainSha = commitState(seed, "v3.12.0", "chore: audit against v3.12.0");
  git(seed, "push", "-q", "origin", "main");

  return { root, origin, clone, log: `${root}/watch.log`, mainSha, staleSha };
}

interface BashResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

/** Sources the wrapper, then runs `body` in the same bash process. */
function sourced(body: string, env: NodeJS.ProcessEnv = {}): BashResult {
  const script = `source "${WRAPPER}"\n${body}\n`;
  const result = spawnSync(BASH, ["-c", script], {
    encoding: "utf8",
    env: { ...GIT_ENV, ...env },
  });
  if (result.error) throw result.error;
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

// Runs each remote command line locally, exactly as ssh would hand it to the remote shell.
const LOCAL_TRANSPORT = `remote_exec() { bash -c "$1"; }`;

function fixtureEnv(f: Fixture): NodeJS.ProcessEnv {
  return { BOOKORBIT_WIN_REPO_PATH: f.clone, BOOKORBIT_VERSION_WATCH_LOG: f.log };
}

const trackedVersion = (dir: string) =>
  JSON.parse(readFileSync(join(dir, STATE), "utf8")).trackedVersion;

fixtureTest("sync brings a stale checkout to origin/main's baseline", (t) => {
  const f = staleFixture(t);
  assert.equal(trackedVersion(f.clone), "v3.10.0");

  const r = sourced(`${LOCAL_TRANSPORT}\nsync_checkout`, fixtureEnv(f));
  assert.equal(r.status, 0, r.stderr + r.stdout);

  assert.equal(git(f.clone, "rev-parse", "HEAD"), f.mainSha);
  assert.equal(git(f.clone, "rev-parse", "refs/remotes/origin/main"), f.mainSha);
  assert.equal(trackedVersion(f.clone), "v3.12.0");
  assert.equal(git(f.clone, "status", "--porcelain"), "");
  // Detached, and the old branch (with its local-only commit) is left alone.
  const symbolic = spawnSync("git", ["symbolic-ref", "-q", "HEAD"], {
    cwd: f.clone,
    env: GIT_ENV,
  });
  assert.notEqual(symbolic.status, 0, "HEAD should be detached");
  assert.equal(git(f.clone, "rev-parse", "bookorbit-version-watch"), f.staleSha);
  assert.match(
    readFileSync(f.log, "utf8"),
    new RegExp(`synced .* to origin/main \\(${f.mainSha}\\)`),
  );
});

fixtureTest("a failed fetch fails the sync loudly and leaves the checkout alone", (t) => {
  const f = staleFixture(t);
  git(f.clone, "remote", "set-url", "origin", `${f.root}/missing.git`);

  const r = sourced(`${LOCAL_TRANSPORT}\nsync_checkout`, fixtureEnv(f));
  assert.notEqual(r.status, 0);
  assert.match(r.stdout, /ERROR: sync step failed: git fetch origin/);
  assert.match(readFileSync(f.log, "utf8"), /ERROR: sync step failed: git fetch origin/);
  assert.equal(git(f.clone, "rev-parse", "HEAD"), f.staleSha);
});

fixtureTest("a target without its own .git never syncs an enclosing repo", (t) => {
  const f = staleFixture(t);
  const sub = `${f.clone}/not-a-repo`;
  mkdirSync(sub);
  const trackingBefore = git(f.clone, "rev-parse", "refs/remotes/origin/main");

  const r = sourced(`${LOCAL_TRANSPORT}\nsync_checkout`, {
    ...fixtureEnv(f),
    BOOKORBIT_WIN_REPO_PATH: sub,
  });
  assert.notEqual(r.status, 0);
  assert.match(readFileSync(f.log, "utf8"), /ERROR: sync step failed: git fetch origin/);
  assert.equal(git(f.clone, "rev-parse", "HEAD"), f.staleSha);
  assert.equal(git(f.clone, "rev-parse", "refs/remotes/origin/main"), trackingBefore);
});

fixtureTest("sync works in a linked worktree (.git is a file)", (t) => {
  const f = staleFixture(t);
  const linked = `${f.root}/linked worktree`;
  git(f.clone, "worktree", "add", "-q", "--detach", linked, f.staleSha);

  const r = sourced(`${LOCAL_TRANSPORT}\nsync_checkout`, {
    ...fixtureEnv(f),
    BOOKORBIT_WIN_REPO_PATH: linked,
  });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.equal(git(linked, "rev-parse", "HEAD"), f.mainSha);
  assert.equal(trackedVersion(linked), "v3.12.0");
});

fixtureTest("main stops before the detector when the sync fails", (t) => {
  const f = staleFixture(t);
  const calls = `${f.root}/calls.txt`;
  const hermes = `${f.root}/hermes`;
  writeFileSync(hermes, `#!/bin/sh\necho "$@" >> "${f.root}/hermes-calls.txt"\n`, {
    mode: 0o755,
  });
  const r = sourced(
    `remote_exec() { printf '%s\\n' "$1" >> "${calls}"; case "$1" in *fetch*) return 128;; esac; }\nmain`,
    { ...fixtureEnv(f), HERMES_BIN: hermes },
  );
  assert.notEqual(r.status, 0);
  const sent = readFileSync(calls, "utf8");
  assert.match(sent, /fetch origin/);
  assert.doesNotMatch(sent, /check-bookorbit-version/);
  assert.match(readFileSync(f.log, "utf8"), /detector not run/);
  assert.equal(existsSync(`${f.root}/hermes-calls.txt`), false);
});

for (const [name, revParse] of [
  ["a single hash", (f: Fixture) => `${f.mainSha}\n`],
  ["two different hashes", (f: Fixture) => `${f.staleSha}\n${f.mainSha}\n`],
] as const) {
  fixtureTest(`a HEAD check returning ${name} fails the sync`, (t) => {
    const f = staleFixture(t);
    const calls = `${f.root}/calls.txt`;
    const hermes = `${f.root}/hermes`;
    writeFileSync(hermes, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    const r = sourced(
      `remote_exec() {
  printf '%s\\n' "$1" >> "${calls}"
  case "$1" in
    *rev-parse*) printf '${revParse(f).replace(/\n/g, "\\n")}' ;;
    git*) : ;;
    *) return 99 ;;
  esac
}
main`,
      { ...fixtureEnv(f), HERMES_BIN: hermes },
    );
    assert.notEqual(r.status, 0);
    const log = readFileSync(f.log, "utf8");
    assert.match(log, /ERROR: sync check failed/);
    assert.match(log, /detector not run/);
    assert.doesNotMatch(readFileSync(calls, "utf8"), /check-bookorbit-version/);
  });
}

fixtureTest("the routine detector command never commits", async (t) => {
  const f = staleFixture(t);
  const cmd = sourced("detector_command", fixtureEnv(f));
  assert.equal(cmd.status, 0, cmd.stderr);
  // One double-quoted -Command (cmd cannot split it), a literal path (no wildcards), and a
  // failed Set-Location stops before node with a non-zero exit.
  assert.equal(
    cmd.stdout,
    `powershell -NoProfile -Command "Set-Location -LiteralPath '${f.clone}' -ErrorAction Stop; ` +
      `node --import tsx scripts/check-bookorbit-version.mts"`,
  );
  assert.doesNotMatch(cmd.stdout, /--commit/);

  const sync = sourced(`${LOCAL_TRANSPORT}\nsync_checkout`, fixtureEnv(f));
  assert.equal(sync.status, 0, sync.stderr + sync.stdout);
  const commitsBefore = git(f.clone, "rev-list", "--count", "HEAD");

  // What `detector_command` runs: no --commit, so commit is false.
  const result = await runCheck({
    commit: cmd.stdout.includes("--commit"),
    repoDir: f.clone,
    env: GIT_ENV,
    fetchRelease: async () => ({
      tag: "v3.13.0",
      url: "https://github.com/bookorbit/bookorbit/releases/tag/v3.13.0",
      body: "notes",
    }),
  });
  assert.equal(result.trackedVersion, "v3.12.0");
  assert.equal(result.gapAuditNeeded, true);
  assert.equal(git(f.clone, "rev-list", "--count", "HEAD"), commitsBefore);
  assert.equal(git(f.clone, "rev-parse", "HEAD"), f.mainSha);
  // The check is recorded on disk only, and the next sync discards it.
  assert.equal(git(f.clone, "status", "--porcelain"), `M ${STATE}`);
  assert.equal(sourced(`${LOCAL_TRANSPORT}\nsync_checkout`, fixtureEnv(f)).status, 0);
  assert.equal(git(f.clone, "status", "--porcelain"), "");
});

function mainWithDetectorOutput(f: Fixture, json: object) {
  const hermes = `${f.root}/hermes`;
  const hermesCalls = `${f.root}/hermes-calls.txt`;
  writeFileSync(
    hermes,
    `#!/bin/sh\nprintf '%s\\n' "$*" >> "${hermesCalls}"\ncat >> "${f.root}/hermes-body.txt"\necho '{"id":"t_test"}'\n`,
    { mode: 0o755 },
  );
  const line = JSON.stringify(json);
  const detectorCalls = `${f.root}/detector-calls.txt`;
  const stub = `remote_exec() {
  case "$1" in
    *rev-parse*) printf '%s\\n%s\\n' ${f.mainSha} ${f.mainSha} ;;
    *check-bookorbit-version*)
      printf '%s\\n' "$1" >> "${detectorCalls}"
      printf '%s\\n%s\\n' 'pq-kex banner' '${line}' ;;
    git*) : ;;
    *) return 99 ;;
  esac
}`;
  const r = sourced(`${stub}\nmain`, { ...fixtureEnv(f), HERMES_BIN: hermes });

  // The exact command main sent is detector_command's, which never commits.
  const expected = sourced("detector_command", fixtureEnv(f));
  assert.equal(expected.status, 0, expected.stderr);
  const sent = readFileSync(detectorCalls, "utf8");
  assert.equal(sent, `${expected.stdout}\n`);
  assert.doesNotMatch(sent, /--commit/);
  return { r, hermesCalls };
}

fixtureTest("a gapAuditNeeded result creates one idempotent task", (t) => {
  const f = staleFixture(t);
  const { r, hermesCalls } = mainWithDetectorOutput(f, {
    gapAuditNeeded: true,
    trackedVersion: "v3.12.0",
    latestVersion: "v3.13.0",
    releaseUrl: "https://example.invalid/v3.13.0",
    releaseNotesExcerpt: "",
    checkedAt: "2026-12-18T00:00:00.000Z",
  });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const calls = readFileSync(hermesCalls, "utf8").trim().split("\n");
  assert.equal(calls.length, 1);
  assert.match(
    calls[0],
    /^kanban create Audit bookorbit-mcp vs BookOrbit v3\.13\.0 API /,
  );
  assert.match(calls[0], /--assignee dev/);
  assert.match(calls[0], /--idempotency-key bookorbit-audit-v3\.13\.0/);
  const body = readFileSync(`${f.root}/hermes-body.txt`, "utf8");
  assert.match(
    body,
    /4\. Update \.bookorbit-version-watch\.json: set trackedVersion to v3\.13\.0/,
  );
});

fixtureTest("no task without a gap", (t) => {
  const f = staleFixture(t);
  const { r, hermesCalls } = mainWithDetectorOutput(f, {
    gapAuditNeeded: false,
    trackedVersion: "v3.12.0",
    latestVersion: "v3.12.0",
    releaseUrl: null,
    releaseNotesExcerpt: null,
    checkedAt: "2026-12-18T00:00:00.000Z",
  });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.equal(existsSync(hermesCalls), false);
  assert.match(readFileSync(f.log, "utf8"), /nothing to do/);
});

for (const [name, override] of [
  [
    "a command substitution in the path",
    { BOOKORBIT_WIN_REPO_PATH: "C:/x/$(touch pwned)" },
  ],
  ["a cmd variable in the path", { BOOKORBIT_WIN_REPO_PATH: "C:/x/%USERNAME%" }],
  ["a cmd separator in the path", { BOOKORBIT_WIN_REPO_PATH: "C:/x/a&b" }],
  ["a PowerShell wildcard in the path", { BOOKORBIT_WIN_REPO_PATH: "C:/x/[a]" }],
  ["a quote in the path", { BOOKORBIT_WIN_REPO_PATH: "C:/x/it's" }],
  ["an ssh option as the alias", { BOOKORBIT_SSH_ALIAS: "-oProxyCommand=x" }],
] as const) {
  fixtureTest(`${name} is rejected before anything is sent`, (t) => {
    const f = staleFixture(t);
    const calls = `${f.root}/calls.txt`;
    const hermes = `${f.root}/hermes`;
    writeFileSync(hermes, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    const record = `remote_exec() { printf '%s\\n' "$1" >> "${calls}"; }`;
    const env = { ...fixtureEnv(f), HERMES_BIN: hermes, ...override };

    const viaMain = sourced(`${record}\nmain`, env);
    assert.notEqual(viaMain.status, 0);
    assert.match(viaMain.stderr, /ERROR: BOOKORBIT_(WIN_REPO_PATH|SSH_ALIAS)/);
    const viaSync = sourced(`${record}\nsync_checkout`, env);
    assert.notEqual(viaSync.status, 0);
    assert.match(viaSync.stderr, /ERROR: BOOKORBIT_(WIN_REPO_PATH|SSH_ALIAS)/);
    assert.equal(existsSync(calls), false);
    assert.equal(git(f.clone, "rev-parse", "HEAD"), f.staleSha);
  });
}

for (const [name, override] of [
  ["path", { BOOKORBIT_WIN_REPO_PATH: "C:/bad\nFAKE synced" }],
  ["alias", { BOOKORBIT_SSH_ALIAS: "pc\nFAKE synced" }],
] as const) {
  fixtureTest(`a rejected ${name} is not echoed, so it cannot forge log lines`, (t) => {
    const f = staleFixture(t);
    const calls = `${f.root}/calls.txt`;
    const record = `remote_exec() { printf '%s\\n' "$1" >> "${calls}"; }`;
    const r = sourced(`${record}\nsync_checkout`, { ...fixtureEnv(f), ...override });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /ERROR: BOOKORBIT_(WIN_REPO_PATH|SSH_ALIAS)/);
    assert.doesNotMatch(r.stderr, /FAKE synced/);
    const log = readFileSync(f.log, "utf8");
    assert.doesNotMatch(log, /FAKE synced/);
    assert.equal(log.trim().split("\n").length, 1);
    assert.match(log, /^\S+ ERROR: BOOKORBIT_(WIN_REPO_PATH|SSH_ALIAS) /);
    assert.equal(existsSync(calls), false);
  });
}

test("sourcing the wrapper runs nothing and keeps strict mode", (t) => {
  const root = mkdtempSync(join(tmpdir(), "version-watch-cron-src-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const log = fwd(join(root, "watch.log"));
  const r = sourced(`echo sourced; echo "$-"; shopt -o pipefail`, {
    BOOKORBIT_VERSION_WATCH_LOG: log,
  });
  assert.equal(r.status, 0, r.stderr);
  const [first, flags, pipefail] = r.stdout.trim().split("\n");
  assert.equal(first, "sourced");
  assert.match(flags, /e/);
  assert.match(flags, /u/);
  assert.match(pipefail, /on/);
  assert.equal(existsSync(log), false);
  assert.match(readFileSync(WRAPPER, "utf8"), /^set -euo pipefail$/m);
});

test("target defaults match the deployed copy and env overrides them", () => {
  const show = `printf '%s\\n%s\\n' "$SSH_ALIAS" "$WIN_REPO_PATH"
ssh() { printf '%s|' "$@"; }
remote_exec "$(remote_git status)"`;
  const defaults = sourced(show);
  assert.equal(defaults.status, 0, defaults.stderr);
  assert.equal(
    defaults.stdout,
    "pc\nC:/Users/Mason Fox/orca/workspaces/bookorbit-mcp/bookorbit-version-watch\n" +
      'pc|git -C "C:/Users/Mason Fox/orca/workspaces/bookorbit-mcp/bookorbit-version-watch" --git-dir=.git --work-tree=. status|',
  );
  const overridden = sourced(show, {
    BOOKORBIT_SSH_ALIAS: "other",
    BOOKORBIT_WIN_REPO_PATH: "/x/y",
  });
  assert.equal(
    overridden.stdout,
    'other\n/x/y\nother|git -C "/x/y" --git-dir=.git --work-tree=. status|',
  );
});
