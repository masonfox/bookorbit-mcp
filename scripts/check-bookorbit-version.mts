/**
 * Weekly BookOrbit version-watch: checks GitHub for a BookOrbit release newer than the
 * version this MCP has been evaluated against, and reports whether a gap audit is needed.
 *
 * This script ONLY detects + records state. It does not touch MCP code, does not run the
 * API diff itself, and does not create any dev task — see scripts/bookorbit-version-cron.sh
 * for the wrapper that does the triggering. Keeping detection and triggering separate means
 * this script can be re-run safely (e.g. by hand, to check "are we behind?") without side
 * effects beyond the state file.
 *
 * Usage: node --import tsx scripts/check-bookorbit-version.mts [--commit]
 *   (default)  rewrites lastCheckedAt/lastCheckedVersion in .bookorbit-version-watch.json
 *              on disk only; nothing is staged or committed. This is what the weekly cron
 *              wrapper runs: it first syncs its cron-only worktree to origin/main, so the
 *              tracked baseline is always main's, and the next sync discards the on-disk
 *              edit. Routine runs must never commit, or that worktree diverges from main.
 *   --commit   manual use only: `git add` + `git commit` the updated state file in THIS
 *              repo (the one the script lives in), and only that file: the commit uses a
 *              pathspec, so anything else already staged stays staged and uncommitted. An
 *              unchanged state file makes no commit; any other git failure exits 1.
 *
 * Exit codes:
 *   0  ran successfully (newer version or not — check the JSON on stdout)
 *   1  unexpected error (network failure, malformed state file, git failure under --commit)
 *
 * Stdout: a single JSON line (easy for the cron wrapper to parse with `node -e` / `jq`):
 *   {
 *     "gapAuditNeeded": boolean,
 *     "trackedVersion": string,          // version the MCP was last evaluated against
 *     "latestVersion": string,           // latest BookOrbit release tag on GitHub
 *     "releaseUrl": string | null,       // html_url of the latest release (null on error)
 *     "releaseNotesExcerpt": string | null,
 *     "checkedAt": string                // ISO 8601
 *   }
 */
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const STATE_FILE_NAME = ".bookorbit-version-watch.json";
const GITHUB_REPO = "bookorbit/bookorbit"; // the BookOrbit *application*, not this MCP repo
const RELEASES_API = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;
const FALLBACK_FEED = `https://github.com/${GITHUB_REPO}/releases.atom`;

interface State {
  trackedVersion: string;
  trackedAt: string;
  trackedNote?: string;
  lastCheckedAt: string | null;
  lastCheckedVersion: string | null;
  lastGapAuditTaskId: string | null;
  lastGapAuditCreatedAt: string | null;
}

interface CheckResult {
  gapAuditNeeded: boolean;
  trackedVersion: string;
  latestVersion: string;
  releaseUrl: string | null;
  releaseNotesExcerpt: string | null;
  checkedAt: string;
}

// Canonical components only (no leading zeros), so each version has one spelling.
const VERSION_TAG = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

/** Throws on anything but a full "vX.Y.Z" tag, so a malformed tag can't compare as NaN. */
function assertVersionTag(tag: unknown, source: string): asserts tag is string {
  if (typeof tag !== "string" || !VERSION_TAG.test(tag)) {
    throw new Error(
      `${source}: expected a vX.Y.Z version tag, got ${JSON.stringify(tag)}`,
    );
  }
}

function readState(stateFile: string): State {
  const raw = JSON.parse(readFileSync(stateFile, "utf8"));
  assertVersionTag(raw.trackedVersion, `${stateFile} "trackedVersion"`);
  return raw;
}

function writeState(stateFile: string, state: State): void {
  writeFileSync(stateFile, JSON.stringify(state, null, 2) + "\n");
}

/**
 * Strict semver compare for "vX.Y.Z" tags (BookOrbit's tagging convention). Returns >0 if
 * a>b, <0 if a<b and 0 if equal. Components are compared as BigInt so long numbers keep
 * full precision and distinct tags never compare equal.
 */
export function compareVersions(a: string, b: string): number {
  assertVersionTag(a, "compareVersions");
  assertVersionTag(b, "compareVersions");
  const parse = (v: string) => v.replace(/^v/, "").split(".").map(BigInt);
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
  }
  return 0;
}

export interface LatestRelease {
  tag: string;
  url: string;
  body: string;
}

async function fetchLatestRelease(): Promise<LatestRelease> {
  const res = await fetch(RELEASES_API, {
    headers: {
      Accept: "application/vnd.github+json",
      "User-Agent": "bookorbit-mcp-version-watch",
    },
  });
  if (!res.ok) {
    throw new Error(
      `GitHub releases API returned ${res.status} for ${RELEASES_API}. ` +
        `If this is rate-limiting (403, X-RateLimit-Remaining: 0), fall back to parsing ` +
        `${FALLBACK_FEED} (Atom; no rate limit) instead of retrying the API immediately.`,
    );
  }
  const json = (await res.json()) as { tag_name: string; html_url: string; body: string };
  return { tag: json.tag_name, url: json.html_url, body: json.body ?? "" };
}

/**
 * Commits only the state file in `repoDir`. Returns false (no commit) when the file has no
 * change to commit; throws on any git failure (hook rejection, index lock, no identity).
 * The pathspec on `git commit` commits just that path, so other staged entries stay staged.
 */
export function commitStateFile(
  message: string,
  repoDir: string = REPO_ROOT,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  execFileSync("git", ["add", "--", STATE_FILE_NAME], { cwd: repoDir, env });
  const diff = spawnSync("git", ["diff", "--cached", "--quiet", "--", STATE_FILE_NAME], {
    cwd: repoDir,
    env,
  });
  if (diff.error) throw diff.error;
  if (diff.status === 0) return false;
  if (diff.status !== 1) {
    throw new Error(
      `git diff --cached failed (exit ${diff.status}): ${String(diff.stderr).trim()}`,
    );
  }
  execFileSync("git", ["commit", "-m", message, "--", STATE_FILE_NAME], {
    cwd: repoDir,
    env,
  });
  return true;
}

export interface RunCheckOptions {
  /** Commit the state file (manual use only; the cron wrapper never passes --commit). */
  commit: boolean;
  /** Repo whose .bookorbit-version-watch.json is read, written and (with commit) committed. */
  repoDir?: string;
  fetchRelease?: () => Promise<LatestRelease>;
  env?: NodeJS.ProcessEnv;
}

/** One detector run: read the baseline, compare with the latest release, record the check. */
export async function runCheck({
  commit,
  repoDir = REPO_ROOT,
  fetchRelease = fetchLatestRelease,
  env = process.env,
}: RunCheckOptions): Promise<CheckResult> {
  const stateFile = join(repoDir, STATE_FILE_NAME);
  const state = readState(stateFile);
  const { tag: latestVersion, url: releaseUrl, body } = await fetchRelease();
  assertVersionTag(latestVersion, "GitHub latest release tag_name");
  const checkedAt = new Date().toISOString();

  const gapAuditNeeded = compareVersions(latestVersion, state.trackedVersion) > 0;

  state.lastCheckedAt = checkedAt;
  state.lastCheckedVersion = latestVersion;
  writeState(stateFile, state);

  if (commit) {
    // An unchanged state file makes no commit; a real git failure propagates and exits 1.
    commitStateFile(
      gapAuditNeeded
        ? `chore(version-watch): BookOrbit ${latestVersion} detected (tracked: ${state.trackedVersion})`
        : `chore(version-watch): checked, still on ${state.trackedVersion}`,
      repoDir,
      env,
    );
  }

  return {
    gapAuditNeeded,
    trackedVersion: state.trackedVersion,
    latestVersion,
    releaseUrl,
    releaseNotesExcerpt: body.slice(0, 500),
    checkedAt,
  };
}

async function main(): Promise<void> {
  const result = await runCheck({ commit: process.argv.includes("--commit") });
  console.log(JSON.stringify(result));
}

/** True when this file is the entry point, so importing it (e.g. from tests) runs nothing. */
function isEntryPoint(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  // Real paths, so running the script through a symlink still counts as the entry point.
  const real = (p: string) => {
    try {
      return realpathSync(p);
    } catch {
      return resolve(p);
    }
  };
  const normalize = (p: string) =>
    process.platform === "win32" ? real(p).toLowerCase() : real(p);
  return normalize(entry) === normalize(fileURLToPath(import.meta.url));
}

if (isEntryPoint()) {
  main().catch((err) => {
    console.error(String(err?.stack ?? err));
    process.exit(1);
  });
}
