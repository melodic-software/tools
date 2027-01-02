import { readFile } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";

import type { TargetConfig } from "../core/config-types.ts";
import {
  bareCheckoutError,
  FILTER_SKIP_REASON,
  GIT_FATAL_EXIT,
  MAX_CONFIG_BYTES,
  MAX_POINTER_BYTES,
  UNC_OR_DEVICE_PREFIX_PATTERN,
  UNSAFE_CROSS_USER_CONFIG_REASON,
} from "../core/git-policy-constants.ts";
import {
  finalizeWorkspaceResult,
  type GitWorkspaceSummary,
  type GitWorkspacesResult,
  makeErrorSummary,
  makeSkippedSummary,
  parsePorcelainBlock,
  type RepoLocation,
} from "../core/porcelain.ts";
import { deriveRepoSlugFromPath, extractOriginSlugFromSanitizedConfig } from "../core/repo-slug.ts";
import { type ExecPort, execFailed, formatExecError } from "./exec.ts";
import {
  checkLocalCrossUserRepoSafety,
  crossUserBareCheckoutScope,
  safeLstat,
} from "./git-cross-user.ts";
import {
  checkLocalRepoConfig,
  type DiscoveryState,
  discoverLocalGitDirs,
  LOCAL_GIT_CONCURRENCY,
  localBareCheckoutScope,
  probeLocalGoneBranches,
} from "./git-discovery.ts";
import { withPrivateCrossUserGitDir } from "./git-private-dir.ts";
import {
  readTrustedGitLineEndingDefaults,
  type TrustedGitLineEndingDefaults,
} from "./git-trusted-defaults.ts";

function buildCrossUserStatusArgs(
  safeDir: string,
  trustedDefaults?: TrustedGitLineEndingDefaults,
): string[] {
  const args = [
    "-c",
    `safe.directory=${safeDir}`,
    "--no-optional-locks",
    "-c",
    "core.fsmonitor=false",
  ];
  if (trustedDefaults?.excludesFile !== undefined) {
    args.push("-c", `core.excludesFile=${trustedDefaults.excludesFile}`);
  }
  if (trustedDefaults?.attributesFile !== undefined) {
    args.push("-c", `core.attributesFile=${trustedDefaults.attributesFile}`);
  }
  args.push(
    `--work-tree=${safeDir}`,
    "status",
    "--porcelain=v2",
    "--branch",
    "--ignore-submodules=all",
  );
  return args;
}

interface LocalRepoInspectOptions {
  readonly exec: ExecPort;
  readonly timeoutMs: number;
  readonly allowCrossUser: boolean;
  readonly dirtyPathLimit: number | undefined;
  readonly repoSlug?: string | undefined;
  readonly trustedDefaults?: TrustedGitLineEndingDefaults | undefined;
}

function slugMismatches(actual: string | undefined, expected: string | undefined): boolean {
  return (
    expected !== undefined &&
    actual !== undefined &&
    actual.toLowerCase() !== expected.toLowerCase()
  );
}

const GIT_INCLUDE_SECTION_PATTERN = /^[ \t]*\[[ \t]*include(?:if\b|[ \t]*["\]])/im;

function hasGitIncludeDirective(configText: string | undefined): boolean {
  return configText !== undefined && GIT_INCLUDE_SECTION_PATTERN.test(configText);
}

async function readBoundedRegularFile(
  filePath: string,
  maxBytes: number,
): Promise<string | undefined> {
  if (UNC_OR_DEVICE_PREFIX_PATTERN.test(filePath)) {
    return undefined;
  }
  const st = await safeLstat(filePath);
  if (st === undefined || st.isSymbolicLink() || !st.isFile() || st.size > maxBytes) {
    return undefined;
  }
  try {
    const text = await readFile(filePath, "utf8");
    return text.includes("\0") ? undefined : text;
  } catch {
    return undefined;
  }
}

function isSafeSingleLineTarget(raw: string | undefined): raw is string {
  return (
    raw !== undefined &&
    raw !== "" &&
    !/[\r\n]/.test(raw) &&
    !UNC_OR_DEVICE_PREFIX_PATTERN.test(raw)
  );
}

async function resolveFastWorktreeDirs(
  repoPath: string,
): Promise<{ readonly gitDir: string; readonly commonDir: string } | undefined> {
  const pointer = (await readBoundedRegularFile(join(repoPath, ".git"), MAX_POINTER_BYTES))?.trim();
  const rawTarget =
    pointer === undefined ? undefined : /^gitdir:\s*(.+)$/i.exec(pointer)?.[1]?.trim();
  if (!isSafeSingleLineTarget(rawTarget)) {
    return undefined;
  }
  const gitDir = isAbsolute(rawTarget) ? rawTarget : resolve(repoPath, rawTarget);
  if (UNC_OR_DEVICE_PREFIX_PATTERN.test(gitDir)) {
    return undefined;
  }
  const commonDirRaw = (
    await readBoundedRegularFile(join(gitDir, "commondir"), MAX_POINTER_BYTES)
  )?.trim();
  if (commonDirRaw === undefined || commonDirRaw === "") {
    return { gitDir, commonDir: gitDir };
  }
  if (!isSafeSingleLineTarget(commonDirRaw)) {
    return undefined;
  }
  const commonDir = isAbsolute(commonDirRaw) ? commonDirRaw : resolve(gitDir, commonDirRaw);
  return UNC_OR_DEVICE_PREFIX_PATTERN.test(commonDir) ? undefined : { gitDir, commonDir };
}

async function readLocalOriginSlugFast(item: RepoLocation): Promise<string | undefined> {
  if (item.isWorktree) {
    const dirs = await resolveFastWorktreeDirs(item.path);
    if (dirs === undefined) {
      return undefined;
    }
    const worktreeConfig = await readBoundedRegularFile(
      join(dirs.gitDir, "config.worktree"),
      MAX_CONFIG_BYTES,
    );
    const mainConfig =
      (await readBoundedRegularFile(join(dirs.commonDir, "config"), MAX_CONFIG_BYTES)) ?? "";
    if (hasGitIncludeDirective(mainConfig) || hasGitIncludeDirective(worktreeConfig)) {
      return undefined;
    }
    return extractOriginSlugFromSanitizedConfig(mainConfig, worktreeConfig);
  }
  const gitDir = join(item.path, ".git");
  if ((await safeLstat(join(gitDir, "config.worktree"))) !== undefined) {
    return undefined;
  }
  const configText = await readBoundedRegularFile(join(gitDir, "config"), MAX_CONFIG_BYTES);
  if (configText === undefined || hasGitIncludeDirective(configText)) {
    return undefined;
  }
  return extractOriginSlugFromSanitizedConfig(configText);
}

async function inspectLocalCrossUserRepo(
  item: RepoLocation,
  options: LocalRepoInspectOptions,
): Promise<GitWorkspaceSummary | undefined> {
  const { exec, timeoutMs, dirtyPathLimit, repoSlug: filterSlug, trustedDefaults } = options;
  const safety = await checkLocalCrossUserRepoSafety(item.path);
  if (!safety.safe) {
    if (slugMismatches(deriveRepoSlugFromPath(item.path), filterSlug)) {
      return undefined;
    }
    return makeSkippedSummary(item, UNSAFE_CROSS_USER_CONFIG_REASON);
  }
  const repoSlug = extractOriginSlugFromSanitizedConfig(
    safety.sanitizedConfig,
    safety.sanitizedWorktreeConfig,
  );
  if (slugMismatches(repoSlug ?? deriveRepoSlugFromPath(item.path), filterSlug)) {
    return undefined;
  }
  const summary = await withPrivateCrossUserGitDir(
    safety,
    async (privateGit) => {
      const { env, safeDir } = privateGit;
      const bareScope = await crossUserBareCheckoutScope(item, safety, privateGit, exec, timeoutMs);
      if (bareScope !== undefined) {
        return makeErrorSummary(item, bareCheckoutError(bareScope), repoSlug);
      }
      const res = await exec.execFile("git", buildCrossUserStatusArgs(safeDir, trustedDefaults), {
        timeoutMs,
        env,
      });
      if (execFailed(res)) {
        return makeErrorSummary(item, formatExecError(res));
      }
      const gone = item.isWorktree
        ? undefined
        : await probeLocalGoneBranches(item.path, exec, timeoutMs, { safeDir, env });
      return parsePorcelainBlock(item.path, item.isWorktree, res.stdout.split(/\r?\n/), {
        goneBranchCount: gone?.ok ? gone.count : undefined,
        repoSlug,
        dirtyPathLimit,
      });
    },
    { exec, trustedDefaults },
  );
  return summary ?? makeSkippedSummary(item, UNSAFE_CROSS_USER_CONFIG_REASON);
}

type PreStatusOutcome =
  | { readonly kind: "skip" }
  | { readonly kind: "summary"; readonly summary: GitWorkspaceSummary }
  | { readonly kind: "proceed"; readonly repoSlug?: string | undefined };

async function precheckLocalRepo(
  item: RepoLocation,
  options: LocalRepoInspectOptions,
): Promise<PreStatusOutcome> {
  const { exec, timeoutMs, repoSlug: filterSlug } = options;
  if (filterSlug !== undefined) {
    const fastOriginSlug = await readLocalOriginSlugFast(item);
    if (fastOriginSlug !== undefined && slugMismatches(fastOriginSlug, filterSlug)) {
      return { kind: "skip" };
    }
  }
  const cfgCheck = await checkLocalRepoConfig(item.path, exec, timeoutMs);
  if (cfgCheck.kind === "filter") {
    const effectiveSlug = cfgCheck.repoSlug ?? deriveRepoSlugFromPath(item.path);
    return slugMismatches(effectiveSlug, filterSlug)
      ? { kind: "skip" }
      : {
          kind: "summary",
          summary: makeSkippedSummary(item, FILTER_SKIP_REASON, cfgCheck.repoSlug),
        };
  }
  if (cfgCheck.kind !== "ok") {
    if (slugMismatches(deriveRepoSlugFromPath(item.path), filterSlug)) {
      return { kind: "skip" };
    }
    return {
      kind: "summary",
      summary: makeErrorSummary(item, `git config check failed: ${cfgCheck.detail}`),
    };
  }
  const effectiveSlug = cfgCheck.repoSlug ?? deriveRepoSlugFromPath(item.path);
  return slugMismatches(effectiveSlug, filterSlug)
    ? { kind: "skip" }
    : { kind: "proceed", repoSlug: cfgCheck.repoSlug };
}

async function inspectLocalRepo(
  item: RepoLocation,
  options: LocalRepoInspectOptions,
): Promise<GitWorkspaceSummary | undefined> {
  const { exec, timeoutMs, allowCrossUser, dirtyPathLimit } = options;
  if (allowCrossUser) {
    return await inspectLocalCrossUserRepo(item, options);
  }
  const precheck = await precheckLocalRepo(item, options);
  if (precheck.kind === "skip") {
    return undefined;
  }
  if (precheck.kind === "summary") {
    return precheck.summary;
  }

  const res = await exec.execFile(
    "git",
    [
      "--no-optional-locks",
      "-c",
      "core.fsmonitor=false",
      "-C",
      item.path,
      "status",
      "--porcelain=v2",
      "--branch",
      "--ignore-submodules=all",
    ],
    { timeoutMs, env: { GIT_NO_LAZY_FETCH: "1" } },
  );
  if (res.exitCode === GIT_FATAL_EXIT && !res.timedOut && !res.truncated) {
    const scope = await localBareCheckoutScope(item, exec, timeoutMs);
    if (scope !== undefined) {
      return makeErrorSummary(item, bareCheckoutError(scope), precheck.repoSlug);
    }
  }
  if (execFailed(res)) {
    return makeErrorSummary(item, formatExecError(res));
  }

  let goneBranchCount: number | undefined;
  if (!item.isWorktree) {
    const gone = await probeLocalGoneBranches(item.path, exec, timeoutMs);
    goneBranchCount = gone.ok ? gone.count : undefined;
  }
  return parsePorcelainBlock(item.path, item.isWorktree, res.stdout.split(/\r?\n/), {
    goneBranchCount,
    repoSlug: precheck.repoSlug,
    dirtyPathLimit,
  });
}

export async function probeLocalWorkspaces(
  target: TargetConfig,
  roots: readonly string[],
  maxRepos: number,
  options: {
    readonly exec: ExecPort;
    readonly includeClean: boolean;
    readonly startedAt: number;
    readonly dirtyPathLimit: number | undefined;
    readonly repoSlug?: string | undefined;
  },
): Promise<GitWorkspacesResult> {
  const state: DiscoveryState = { seen: new Set(), out: [], limit: maxRepos + 1 };
  const unavailableRoots: string[] = [];
  for (const root of roots) {
    if (!(await discoverLocalGitDirs(root, 0, state))) {
      unavailableRoots.push(root);
    }
  }

  const repos = state.out.slice(0, maxRepos);
  const all: GitWorkspaceSummary[] = [];
  const perRepoTimeout = Math.min(4000, target.timeoutMs);
  const allowCrossUser = Boolean(target.allowCrossUserGitRepos);
  const trustedDefaults =
    allowCrossUser && repos.length > 0
      ? await readTrustedGitLineEndingDefaults(options.exec, perRepoTimeout)
      : undefined;
  let cursor = 0;
  const workerCount = Math.min(LOCAL_GIT_CONCURRENCY, repos.length);
  const workers = Array.from({ length: workerCount }, async () => {
    while (cursor < repos.length) {
      const item = repos[cursor];
      cursor += 1;
      if (item !== undefined) {
        const inspected = await inspectLocalRepo(item, {
          exec: options.exec,
          timeoutMs: perRepoTimeout,
          allowCrossUser,
          dirtyPathLimit: options.dirtyPathLimit,
          repoSlug: options.repoSlug,
          trustedDefaults,
        });
        if (inspected !== undefined) {
          all.push(inspected);
        }
      }
    }
  });
  await Promise.all(workers);

  return finalizeWorkspaceResult(target, all, unavailableRoots, {
    includeClean: options.includeClean,
    durationMs: Date.now() - options.startedAt,
    truncated: state.out.length > maxRepos,
  });
}
