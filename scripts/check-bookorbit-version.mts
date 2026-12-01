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
 *   --commit   When a newer version is detected, `git add` + `git commit` the updated
 *              .bookorbit-version-watch.json in THIS repo (the one the script lives in).
 *              Without --commit the state file is still rewritten on disk but left staged
 *              for the caller to commit (or discard) — the weekly cron wrapper always
 *              passes --commit so the detection timestamp/version lands in git history.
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
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const STATE_FILE = join(REPO_ROOT, ".bookorbit-version-watch.json");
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

const VERSION_TAG = /^v?\d+\.\d+\.\d+$/;

/** Throws on anything but a full "vX.Y.Z" tag, so a malformed tag can't compare as NaN. */
function assertVersionTag(tag: unknown, source: string): asserts tag is string {
  if (typeof tag !== "string" || !VERSION_TAG.test(tag)) {
    throw new Error(
      `${source}: expected a vX.Y.Z version tag, got ${JSON.stringify(tag)}`,
    );
  }
}

function readState(): State {
  const raw = JSON.parse(readFileSync(STATE_FILE, "utf8"));
  assertVersionTag(raw.trackedVersion, `${STATE_FILE} "trackedVersion"`);
  return raw;
}

function writeState(state: State): void {
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2) + "\n");
}

/** Strict semver compare for "vX.Y.Z" tags (BookOrbit's tagging convention). Returns >0 if a>b. */
function compareVersions(a: string, b: string): number {
  assertVersionTag(a, "compareVersions");
  assertVersionTag(b, "compareVersions");
  const parse = (v: string) =>
    v
      .replace(/^v/, "")
      .split(".")
      .map((n) => parseInt(n, 10));
  const [a1, a2, a3] = parse(a);
  const [b1, b2, b3] = parse(b);
  if (a1 !== b1) return a1 - b1;
  if (a2 !== b2) return a2 - b2;
  return a3 - b3;
}

async function fetchLatestRelease(): Promise<{
  tag: string;
  url: string;
  body: string;
}> {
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

function commitStateFile(message: string): void {
  execFileSync("git", ["add", ".bookorbit-version-watch.json"], { cwd: REPO_ROOT });
  execFileSync("git", ["commit", "-m", message], { cwd: REPO_ROOT });
}

async function main(): Promise<void> {
  const shouldCommit = process.argv.includes("--commit");
  const state = readState();
  const { tag: latestVersion, url: releaseUrl, body } = await fetchLatestRelease();
  assertVersionTag(latestVersion, "GitHub latest release tag_name");
  const checkedAt = new Date().toISOString();

  const gapAuditNeeded = compareVersions(latestVersion, state.trackedVersion) > 0;

  state.lastCheckedAt = checkedAt;
  state.lastCheckedVersion = latestVersion;
  writeState(state);

  if (gapAuditNeeded && shouldCommit) {
    commitStateFile(
      `chore(version-watch): BookOrbit ${latestVersion} detected (tracked: ${state.trackedVersion})`,
    );
  } else if (shouldCommit) {
    // Still commit routine check-ins so lastCheckedAt has a git history, but only if it
    // actually changed something (avoids empty commits on repeated same-version checks).
    try {
      commitStateFile(`chore(version-watch): checked, still on ${state.trackedVersion}`);
    } catch {
      // Nothing changed (e.g. same latestVersion as last run within the same day) — fine.
    }
  }

  const result: CheckResult = {
    gapAuditNeeded,
    trackedVersion: state.trackedVersion,
    latestVersion,
    releaseUrl,
    releaseNotesExcerpt: body.slice(0, 500),
    checkedAt,
  };
  console.log(JSON.stringify(result));
}

main().catch((err) => {
  console.error(String(err?.stack ?? err));
  process.exit(1);
});
