// Shared by the version-watch tests: a git environment that keeps every git call inside the
// test's temp repos.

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
export function sanitizedGitEnv(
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
