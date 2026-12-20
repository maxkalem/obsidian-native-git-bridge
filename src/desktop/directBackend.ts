import { EMPTY_TREE_HASH, PROGRESS_DIR, PROTOCOL_VERSION, RUNNER_SHIPPED_VERSION } from "../constants";
import { collapseProgress } from "../ops/progressStream";
import { redactRemoteUrl } from "../git/remoteUrl";
import { redact } from "../ops/OperationLog";
import type { BridgeErrorInfo, BridgeRequest, BridgeResult } from "../types";
import { stripTrailingNewlines, type Exec, type ExecResult } from "./gitExec";
import { helperArgs, NO_ASKPASS_ARGS, silentEnv, type LoginSource } from "./loginProbe";

/**
 * Desktop runs Git directly. Keep responses and protected-path checks
 * compatible with the Termux runner so the UI can use the same request format.
 */
export const DIRECT_ACTIONS: ReadonlySet<string> = new Set([
  "ping",
  "status",
  "fetch",
  "pull",
  "commit",
  "push",
  "sync",
  "push-check",
  "abort-merge",
  "stage-file",
  "unstage-file",
  "stage-all",
  "unstage-all",
  "file-log",
  "repo-log",
  "show-file-at-commit",
  "diff-file",
  "restore-file",
  "resolve-conflict",
  "discard-file",
  "discard-all",
  "reset-all",
  "apply-patch",
  "exclude-add",
  "exclude-remove",
  "exclude-list",
  "gitignore-list",
  "check-ignore",
  "gitignore-add",
  "gitignore-remove",
  "branch-list",
  "branch-create",
  "branch-switch",
  "branch-delete",
  "branch-merge",
  "untrack-file",
  "verify-sparse-safety",
  "sparse-reapply",
  "sparse-exclude-add",
  "sparse-exclude-remove",
  "unstage-protected",
  "hide-outside-vault",
  "repair-reset-upstream",
  "repair-drop-backup",
  "abort-rebase",
  "continue-rebase",
  "diagnostics",
  "identity-drop-global",
  "init-repo",
  "set-remote",
  "adopt-remote",
  "remote-branches",
  "clone-into-vault",
  "maintenance-scan",
  "maintenance-prune",
  "maintenance-repack",
  "repo-shallow",
  "repo-unshallow",
  "repair-deepen",
  "submodule-add",
  "submodule-update",
  "submodule-commit",
  "repo-partial-enable",
  "repo-partial-disable",
  "repair-triage",
  "repair-scan",
  "repair-fetch-missing",
  "repair-refetch",
  "repair-stale-lock",
  "repair-sparse-definition",
]);

/** Actions that can run where there is no repository yet: they are how one comes to be. */
const BOOTSTRAP_ACTIONS: ReadonlySet<string> = new Set(["init-repo", "remote-branches", "clone-into-vault"]);

export interface DirectDeps {
  exec: Exec;
  gitPath: string;
  /** The repository's top folder, absolute. Empty when the vault is not in a repository. */
  repoDir: string;
  /** Where the vault sits below `repoDir`, forward slashes, empty when they are the same folder. */
  vaultInRepo: string;
  /**
   * The plugin's own queue folder (requests, results, progress), relative to
   * the repository; empty when there is none to speak of. It is state of
   * this computer and must never be committed.
   */
  runtimeInRepo: string;
  /**
   * The repository's folder inside the vault, forward slashes (the `inside`
   * layout a device chose); "" when the repository is the vault or above it.
   */
  repoInVault?: string;
  /**
   * Where a repository that does not exist yet is created or cloned, when
   * the device's layout puts it somewhere other than the vault; "" for the vault.
   */
  targetDir?: string;
  /** The vault's folder, absolute. A repository that does not exist yet is created here. */
  vaultDir: string;
  /** The plugin's queue folder, absolute; empty when not known. A clone is downloaded inside it first. */
  runtimeDir: string;
  /** Move a file or a folder; false when that failed. Both ends are on the same disk. */
  rename: (from: string, to: string) => Promise<boolean>;
  /** Delete a folder with everything in it; a folder that is not there is not an error. */
  removeTree: (absolutePath: string) => Promise<void>;
  /**
   * Remove the folders below and including this one that hold nothing at
   * all, deepest first. A folder with anything in it, a file git ignores
   * included, stays. Optional: where it is absent, empty folders stay.
   */
  pruneEmptyFolders?: (absolutePath: string) => Promise<void>;
  /** The files directly in a folder, with their sizes in bytes; empty when the folder cannot be read. */
  listFiles: (absolutePath: string) => Promise<{ name: string; size: number; mtimeMs?: number }[]>;
  /**
   * The git commands running on this computer right now that write the
   * index, one "pid git <command> <how long>" per entry; empty when there
   * are none or it cannot be told. Asked only when a lock has to be judged.
   */
  gitProcesses?: () => Promise<string[]>;
  /**
   * Takes git's progress output as it arrives. Set by `runDirect` for the
   * request in hand; absent where there is no queue folder to write it to.
   */
  progress?: (text: string) => void;
  /** The login source to run network commands with; null leaves git to its configuration. */
  login: () => Promise<LoginSource | null>;
  /**
   * Why there is no repository to work in, when git gave a reason worth
   * repeating: its own words, already without secrets. Empty otherwise.
   */
  repoProblem?: string;
  /** Whether a login is known to work: true, false, or null for "not asked yet". */
  loginKnown: () => boolean | null;
  readText: (absolutePath: string) => Promise<string | null>;
  kindOf: (absolutePath: string) => Promise<"file" | "dir" | "none">;
  /** Delete one file; a file that is not there is not an error. */
  removeFile: (absolutePath: string) => Promise<void>;
  /** Write a whole text file, creating its folder when it is not there. False when that failed. */
  writeText: (absolutePath: string, content: string) => Promise<boolean>;
  /** Resolve a path git printed (relative to the repository, or absolute) to an absolute one. */
  resolve: (base: string, p: string) => string;
  now: () => Date;
}

/** The status fields, in the runner's order. The contract test reads this list. */
export const STATUS_FIELDS = [
  "branchInfo",
  "submoduleStatus",
  "vaultInRepo",
  "repoInVault",
  "gitignoreList",
  "excludeList",
  "shallow",
  "partialFilter",
  "credsConfigured",
  "sparseEnabled",
  "sparseCone",
  "sparseList",
  "skipWorktreeCount",
  "lastCommit",
  "remoteUrl",
  "rescueBranches",
  "untrackedChildren",
  "mergeInProgress",
  "mergeMsg",
  "rebaseInProgress",
  "userNameScopes",
  "userEmailScopes",
  "credHelperScopes",
] as const;

class ActionError extends Error {
  /** Fields a failure still reports, the way the runner attaches them to an error result. */
  data: Record<string, string> = {};

  constructor(
    readonly info: BridgeErrorInfo,
    readonly exitCode = 1
  ) {
    super(info.message);
  }

  with(data: Record<string, string>): this {
    this.data = data;
    return this;
  }
}

function fail(code: string, message: string, res?: ExecResult): ActionError {
  return new ActionError(
    {
      code,
      message,
      stdout: res ? redact(stripTrailingNewlines(res.stdout)) : "",
      stderr: res ? redact(stripTrailingNewlines(res.stderr)) : "",
    },
    res && res.code > 0 ? res.code : 1
  );
}

/**
 * A partial clone can fetch on a local operation. Retain stderr when classifying
 * a failed lazy fetch.
 */
export function explainPromisorFailure(info: BridgeErrorInfo): BridgeErrorInfo {
  if (!/from promisor remote/.test(info.stderr ?? "")) return info;
  return {
    ...info,
    message:
      "This needs the network: this copy of the repository downloads part of its history only when it is needed, " +
      "and the remote cannot be reached now. Nothing was changed. Try again when the device is online." +
      ` (${info.message})`,
  };
}

export async function runDirect(req: BridgeRequest, deps: DirectDeps): Promise<BridgeResult> {
  const startedAt = deps.now().toISOString();
  const base = {
    protocolVersion: PROTOCOL_VERSION,
    id: req.id,
    action: req.action,
    startedAt,
    // The plugin compares this with the version each action first appeared
    // in. Answering with the version this build was written against keeps
    // that gate out of the way: there is no older desktop backend to meet.
    runnerVersion: RUNNER_SHIPPED_VERSION,
  };
  // From here on the request's own copy: derived copies keep the sink, and
  // the nested-repository list below is keyed by this very object.
  deps = { ...deps, progress: progressSink(req, deps) };
  try {
    const data = await dispatch(req, deps);
    const nested = nestedLeftOut.get(deps);
    if (nested !== undefined) data["nestedExcluded"] = nested.join("\n");
    return { ...base, ok: true, exitCode: 0, finishedAt: deps.now().toISOString(), data, error: null };
  } catch (e) {
    const err =
      e instanceof ActionError
        ? e
        : new ActionError({
            code: "RUNNER_INTERNAL",
            message: `Unexpected failure: ${redact(e instanceof Error ? e.message : String(e))}`,
          });
    return {
      ...base,
      ok: false,
      exitCode: err.exitCode,
      finishedAt: deps.now().toISOString(),
      data: await withStatusAfterFailure(req, deps, err),
      error: explainPromisorFailure(err.info),
    };
  }
}

/**
 * Folders one request left out of the index because each is a repository of
 * its own. Kept beside the request's `deps`, which is made anew for every
 * request, so the answer can name them whichever action did the staging.
 */
const nestedLeftOut = new WeakMap<DirectDeps, string[]>();

/** Actions that change nothing, so a failure of theirs leaves the panel's picture true. */
const READ_ONLY_ACTIONS: ReadonlySet<string> = new Set([
  "ping",
  "status",
  "file-log",
  "repo-log",
  "show-file-at-commit",
  "diff-file",
  "push-check",
  "exclude-list",
  "gitignore-list",
  "check-ignore",
  "branch-list",
  "verify-sparse-safety",
  "diagnostics",
  "remote-branches",
  "maintenance-scan",
  "repair-triage",
]);

/**
 * Refresh status after failures too. A failed pull can leave conflicts or a
 * failed commit can leave staged files.
 */
async function withStatusAfterFailure(
  req: BridgeRequest,
  deps: DirectDeps,
  err: ActionError
): Promise<Record<string, string>> {
  if (deps.repoDir === "" || READ_ONLY_ACTIONS.has(req.action) || !DIRECT_ACTIONS.has(req.action)) return err.data;
  try {
    return { ...err.data, ...(await collectStatusFields(deps)) };
  } catch {
    return err.data;
  }
}

async function dispatch(req: BridgeRequest, deps: DirectDeps): Promise<Record<string, string>> {
  if (!DIRECT_ACTIONS.has(req.action)) {
    throw fail(
      "UNSUPPORTED",
      `'${req.action}' is not available on this computer. It belongs to the Android setup (Termux and its saved credentials) and has no counterpart on a desktop.`
    );
  }
  if (req.action === "ping") {
    return { pong: "pong", runnerVersion: String(RUNNER_SHIPPED_VERSION), profileId: "" };
  }
  if (BOOTSTRAP_ACTIONS.has(req.action)) {
    // These three work in the vault's folder whether or not it is a
    // repository yet, so git is started there.
    const here: DirectDeps = {
      ...deps,
      repoDir: deps.repoDir !== "" ? deps.repoDir : (deps.targetDir ?? "") !== "" ? deps.targetDir! : deps.vaultDir,
    };
    if (here.repoDir === "") throw fail("REPO_MISSING", "The vault's folder is not known.");
    if (req.action === "init-repo") return actionInitRepo(req, deps, here);
    if (req.action === "remote-branches") return actionRemoteBranches(req, here);
    return actionCloneIntoVault(req, deps, here);
  }
  if (deps.repoDir === "") {
    const why = deps.repoProblem ?? "";
    if (/dubious ownership/i.test(why)) {
      // Windows mostly: a folder created by another account, an elevated
      // prompt or a different installer. git names the fix itself, and the
      // user has to be the one to run it: it changes their global settings.
      throw new ActionError({
        code: "REPO_MISSING",
        message:
          "git refuses this repository because its folder belongs to another account on this computer. " +
          "Run the command git prints below once in a terminal, then refresh.",
        stdout: "",
        stderr: why,
      });
    }
    throw fail("REPO_MISSING", "This vault is not inside a Git repository.");
  }
  if (req.action === "fetch") {
    const res = await gitNet(deps, ["fetch", "--prune"], req.timeoutSeconds);
    if (res.code !== 0) throw fail("GIT_FAILED", "git fetch failed.", res);
    const fields = await collectStatusFields(deps);
    return { ...fields, fetchOutput: redact(stripTrailingNewlines(res.stdout)) };
  }
  if (req.action === "pull") return actionPull(req, deps);
  if (req.action === "commit") return actionCommit(req, deps);
  if (req.action === "push") return actionPush(req, deps);
  if (req.action === "sync") return actionSync(req, deps);
  if (req.action === "push-check") return actionPushCheck(deps);
  if (req.action === "abort-merge") {
    if (!(await mergeInProgress(deps))) throw fail("BAD_REQUEST", "No merge in progress; nothing to abort.");
    const res = await git(deps, ["merge", "--abort"]);
    if (res.code !== 0) throw fail("GIT_FAILED", "git merge --abort failed.", res);
    return collectStatusFields(deps);
  }
  if (req.action === "stage-file") return actionStageFile(req, deps);
  if (req.action === "unstage-file") return actionUnstageFile(req, deps);
  if (req.action === "stage-all") return actionStageAll(req, deps);
  if (req.action === "unstage-all") return actionUnstageAll(req, deps);
  if (req.action === "file-log") return actionLog(req, deps, true);
  if (req.action === "repo-log") return actionLog(req, deps, false);
  if (req.action === "show-file-at-commit") return actionShowFileAtCommit(req, deps);
  if (req.action === "diff-file") return actionDiffFile(req, deps);
  if (req.action === "restore-file") return actionRestoreFile(req, deps);
  if (req.action === "resolve-conflict") return actionResolveConflict(req, deps);
  if (req.action === "discard-file") return actionDiscardFile(req, deps);
  if (req.action === "discard-all") return actionRestoreEverything(req, deps, false);
  if (req.action === "reset-all") return actionRestoreEverything(req, deps, true);
  if (req.action === "apply-patch") return actionApplyPatch(req, deps);
  if (req.action === "exclude-add") return actionExcludeAdd(req, deps);
  if (req.action === "exclude-remove") return actionExcludeRemove(req, deps);
  if (req.action === "exclude-list") return { excludeList: await readRuleFile(deps, await excludeFile(deps)) };
  if (req.action === "gitignore-list") return { gitignoreList: await readRuleFile(deps, gitignoreFile(deps)) };
  if (req.action === "check-ignore") return actionCheckIgnore(req, deps);
  if (req.action === "branch-list") return branchList(deps);
  if (req.action === "branch-create") return actionBranchCreate(req, deps);
  if (req.action === "branch-switch") return actionBranchSwitch(req, deps);
  if (req.action === "branch-delete") return actionBranchDelete(req, deps);
  if (req.action === "branch-merge") return actionBranchMerge(req, deps);
  if (req.action === "gitignore-add") return actionGitignoreChange(req, deps, true);
  if (req.action === "gitignore-remove") return actionGitignoreChange(req, deps, false);
  if (req.action === "untrack-file") return actionUntrackFile(req, deps);
  if (req.action === "verify-sparse-safety") return actionVerifySparseSafety(req, deps);
  if (req.action === "sparse-reapply") return actionSparseReapply(deps);
  if (req.action === "sparse-exclude-add") return actionSparseExclude(req, deps, true);
  if (req.action === "sparse-exclude-remove") return actionSparseExclude(req, deps, false);
  if (req.action === "unstage-protected") return actionUnstageProtected(req, deps);
  if (req.action === "hide-outside-vault") return actionHideOutsideVault(deps);
  if (req.action === "repair-reset-upstream") return actionResetToUpstream(deps);
  if (req.action === "repair-drop-backup") return actionDropBackup(req, deps);
  if (req.action === "abort-rebase") return actionAbortRebase(deps);
  if (req.action === "continue-rebase") return actionContinueRebase(deps);
  if (req.action === "diagnostics") return actionDiagnostics(deps);
  if (req.action === "identity-drop-global") return actionIdentityDropGlobal(deps);
  if (req.action === "set-remote") return actionSetRemote(req, deps);
  if (req.action === "adopt-remote") return actionAdoptRemote(req, deps);
  if (req.action === "maintenance-scan") return actionMaintenanceScan(deps);
  if (req.action === "maintenance-prune") return actionMaintenancePrune(req, deps);
  if (req.action === "maintenance-repack") return actionMaintenanceRepack(deps);
  if (req.action === "repo-shallow") return actionRepoShallow(req, deps);
  if (req.action === "repo-unshallow") return actionRepoUnshallow(deps);
  if (req.action === "repair-deepen") return actionRepairDeepen(deps);
  if (req.action === "submodule-add") return actionSubmoduleAdd(req, deps);
  if (req.action === "submodule-update") return actionSubmoduleUpdate(req, deps);
  if (req.action === "submodule-commit") return actionSubmoduleCommit(req, deps);
  if (req.action === "repo-partial-enable") return actionRepoPartialEnable(deps);
  if (req.action === "repo-partial-disable") return actionRepoPartialDisable(deps);
  if (req.action === "repair-triage") return actionRepairTriage(deps);
  if (req.action === "repair-scan") return actionRepairScan(deps);
  if (req.action === "repair-fetch-missing") return actionRepairFetchMissing(req, deps);
  if (req.action === "repair-refetch") return actionRepairRefetch(deps);
  if (req.action === "repair-stale-lock") return actionRepairStaleLock(deps);
  if (req.action === "repair-sparse-definition") return actionRepairSparseDefinition(deps);
  return collectStatusFields(deps);
}

// ---- staging, history, diffs, conflicts ------------------------------------

/** The runner's `valid_commitish`: HEAD or a hash, with at most one trailing `^`. Nothing else. */
export function validCommitish(c: string): boolean {
  return /^(HEAD|[0-9a-fA-F]{4,40})\^?$/.test(c);
}

function strArg(req: BridgeRequest, name: string, fallback = ""): string {
  const v = req.args[name];
  return typeof v === "string" ? v : fallback;
}

function pathArg(req: BridgeRequest): string {
  const path = strArg(req, "path");
  if (!validRelPath(path)) throw fail("BAD_REQUEST", "Invalid file path.");
  return path;
}

function isUnder(path: string, base: string): boolean {
  return path === base || path.startsWith(base + "/");
}

/** No per-path action may touch a protected sparse path. */
function refuseIfProtected(path: string, protectedPaths: readonly string[], what = "touch"): void {
  const hit = protectedPaths.find((p) => isUnder(path, p));
  if (hit === undefined) return;
  throw fail(
    "SAFETY_BLOCKED",
    what === "touch"
      ? `Refusing to touch a protected sparse path (${hit}).`
      : `Refusing to ${what} a protected sparse path (${hit}).`
  );
}

/**
 * Excludes for every protected path that lies below `base`. Staging the
 * folder "Notes" must not sweep in a protected "Notes/Private".
 */
function protectedExcludesUnder(base: string, protectedPaths: readonly string[]): string[] {
  return protectedPaths.filter((p) => base === "." || p.startsWith(base + "/")).map((p) => `:(exclude)${p}`);
}

async function actionStageFile(req: BridgeRequest, deps: DirectDeps): Promise<Record<string, string>> {
  const path = pathArg(req);
  const mode = strArg(req, "mode", "all");
  const protectedPaths = protectedPathsOf(req);
  refuseIfProtected(path, protectedPaths);
  const excludes = protectedExcludesUnder(path, protectedPaths);
  if (mode === "all") {
    const res = await addExcluding(deps, [], [path, ...excludes]);
    if (res.code !== 0) throw fail("GIT_FAILED", "git add failed.", res);
  } else if (mode === "update") {
    // Tracked changes only: a folder row of the Changes group must not pick
    // up the untracked files below it.
    const res = await git(deps, ["add", "-u", "--", path, ...excludes]);
    if (res.code !== 0) throw fail("GIT_FAILED", "git add -u failed.", res);
  } else {
    throw fail("BAD_REQUEST", "Invalid stage mode (must be 'all' or 'update').");
  }
  await keepNestedReposOut(deps);
  return collectStatusFields(deps);
}

async function actionUnstageFile(req: BridgeRequest, deps: DirectDeps): Promise<Record<string, string>> {
  const path = pathArg(req);
  const protectedPaths = protectedPathsOf(req);
  // Unstaging a protected path only puts the last commit's entry back into
  // the index, the safe direction (clearProtectedIndex).
  if (protectedPaths.some((p) => isUnder(path, p))) {
    const cleared = await clearProtectedIndex(deps, await stagedUnderProtected(deps, [path]));
    return { ...(await collectStatusFields(deps)), ...protectedUnstageFields(cleared) };
  }
  const spec = [path, ...protectedExcludesUnder(path, protectedPaths)];
  let res = await git(deps, ["restore", "--staged", "--", ...spec]);
  if (res.code !== 0) {
    // A repository without a commit has nothing to restore from.
    res = await git(deps, ["rm", "--cached", "-q", "--", ...spec]);
    if (res.code !== 0) throw fail("GIT_FAILED", "git restore --staged failed.", res);
  }
  const under = protectedPaths.filter((p) => path === "." || p.startsWith(path + "/"));
  const cleared = await clearProtectedIndex(deps, await stagedUnderProtected(deps, under));
  return { ...(await collectStatusFields(deps)), ...protectedUnstageFields(cleared) };
}

async function actionStageAll(req: BridgeRequest, deps: DirectDeps): Promise<Record<string, string>> {
  const protectedPaths = protectedPathsOf(req);
  await safetyGate(deps, protectedPaths);
  const res = await stageAllExceptProtected(deps, protectedPaths);
  if (res.code !== 0) throw fail("GIT_FAILED", "git add failed.", res);
  await safetyGate(deps, protectedPaths);
  return collectStatusFields(deps);
}

async function actionUnstageAll(req: BridgeRequest, deps: DirectDeps): Promise<Record<string, string>> {
  const protectedPaths = protectedPathsOf(req);
  // The protected paths first: index plumbing that reads no blob, so it still
  // runs when the rest needs the network in a partial clone.
  const cleared = await clearProtectedIndex(deps, await stagedUnderProtected(deps, protectedPaths));
  const spec = [".", ...protectedPaths.map((p) => `:(exclude)${p}`)];
  let res = await git(deps, ["restore", "--staged", "--", ...spec]);
  if (res.code !== 0) {
    res = await git(deps, ["reset", "-q", "--", ...spec]);
    if (res.code !== 0) throw fail("GIT_FAILED", "Unstaging failed.", res);
  }
  return { ...(await collectStatusFields(deps)), ...protectedUnstageFields(cleared) };
}

/** Staged entries under the given paths: where the index differs from HEAD. Trees only, no blob. */
async function stagedUnderProtected(deps: DirectDeps, bases: readonly string[]): Promise<string[]> {
  if (bases.length === 0) return [];
  const hasHead = (await git(deps, ["rev-parse", "--verify", "--quiet", "HEAD"])).code === 0;
  const res = hasHead
    ? await git(deps, ["diff-index", "--cached", "--name-only", "-z", "--no-renames", "HEAD", "--", ...bases])
    : await git(deps, ["ls-files", "--cached", "-z", "--", ...bases]);
  return splitNul(res.stdout);
}

interface ProtectedCleared {
  removed: string[];
  restored: string[];
  unmerged: string[];
}

/** First record of `-z` output whose path (after the tab) is exactly `path`. */
function exactRecord(z: string, path: string): string | undefined {
  return splitNul(z).find((r) => r.slice(r.indexOf("\t") + 1) === path);
}

/**
 * Restore protected index entries from HEAD. Drop staged additions without
 * removing the files on disk.
 */
async function clearProtectedIndex(deps: DirectDeps, paths: readonly string[]): Promise<ProtectedCleared> {
  const done: ProtectedCleared = { removed: [], restored: [], unmerged: [] };
  if (paths.length === 0) return done;
  const hasHead = (await git(deps, ["rev-parse", "--verify", "--quiet", "HEAD"])).code === 0;
  const cacheinfo: string[] = [];
  const skip: string[] = [];
  for (const path of paths) {
    if (exactRecord((await git(deps, ["ls-files", "-u", "-z", "--", path])).stdout, path) !== undefined) {
      done.unmerged.push(path);
      continue;
    }
    const head = hasHead ? exactRecord((await git(deps, ["ls-tree", "-z", "HEAD", "--", path])).stdout, path) : undefined;
    const idx = exactRecord((await git(deps, ["ls-files", "-s", "-z", "--", path])).stdout, path);
    if (head === undefined) {
      if (idx !== undefined) done.removed.push(path);
      continue;
    }
    const [headMode, , headOid] = head.slice(0, head.indexOf("\t")).split(" ");
    if (idx !== undefined) {
      const [idxMode, idxOid] = idx.slice(0, idx.indexOf("\t")).split(" ");
      if (idxMode === headMode && idxOid === headOid) continue;
    }
    done.restored.push(path);
    cacheinfo.push("--cacheinfo", `${headMode},${headOid},${path}`);
    if ((await deps.kindOf(deps.resolve(deps.repoDir, path))) === "none") skip.push(path);
  }
  if (done.removed.length > 0) {
    const res = await git(deps, ["update-index", "--force-remove", "--", ...done.removed]);
    if (res.code !== 0) throw fail("GIT_FAILED", "git update-index --force-remove failed.", res);
  }
  if (cacheinfo.length > 0) {
    const res = await git(deps, ["update-index", "--add", ...cacheinfo]);
    if (res.code !== 0) throw fail("GIT_FAILED", "Putting the committed version back into the index failed.", res);
    if (skip.length > 0) await git(deps, ["update-index", "--skip-worktree", "--", ...skip]);
  }
  if (done.unmerged.length > 0) {
    const res = await git(deps, ["reset", "-q", "--", ...done.unmerged]);
    if (res.code !== 0) {
      throw fail("GIT_FAILED", "git reset (restore the committed version of a conflicted protected path) failed.", res);
    }
  }
  return done;
}

function protectedUnstageFields(c: ProtectedCleared): Record<string, string> {
  return {
    unstagedProtected: c.removed.join("\n"),
    unstagedProtectedCount: String(c.removed.length),
    restoredProtected: c.restored.join("\n"),
    restoredProtectedCount: String(c.restored.length),
    protectedUnstagedTotal: String(c.removed.length + c.restored.length),
    resolvedProtected: c.unmerged.join("\n"),
    resolvedProtectedCount: String(c.unmerged.length),
  };
}

function boundedInt(v: unknown, fallback: number, min: number, max: number, maxDigits: number): number {
  const s = typeof v === "number" ? String(v) : typeof v === "string" ? v : "";
  if (!new RegExp(`^[0-9]{1,${maxDigits}}$`).test(s)) return fallback;
  return Math.min(max, Math.max(min, Number(s)));
}

const LOG_FORMAT = "--format=%x1e%H%x1f%cI%x1f%an%x1f%s";
const EXTENDED_LOG_FORMAT = "--format=%x1e%H%x1f%cI%x1f%an%x1f%P%x1f%D%x1f%s";

/** `file-log` (one path, renames followed) and `repo-log`, in the record format the history panels parse. */
async function actionLog(req: BridgeRequest, deps: DirectDeps, forFile: boolean): Promise<Record<string, string>> {
  const path = forFile ? pathArg(req) : "";
  const limit = boundedInt(req.args["limit"], 30, 1, 100, 3);
  const skip = boundedInt(req.args["skip"], 0, 0, 999999, 6);
  // A repository nobody has committed to yet has no history, which is an
  // empty list and not a failure: git itself answers that case with an error.
  const born = (await git(deps, ["rev-parse", "--verify", "-q", "HEAD"])).code === 0;
  // The branch graph asks for more: parents and ref names, an order that
  // keeps a branch together, and the branches the panel's two switches name.
  // Both switches are read as fixed values and never reach git as text.
  if (!forFile && req.args["extended"] === true) {
    const scope = req.args["scope"] === "all" ? "all" : "current";
    const remotes = req.args["remotes"] === true;
    const revs = ["HEAD"];
    const deco = ["--decorate-refs=HEAD", "--decorate-refs=refs/heads/", "--decorate-refs=refs/tags/"];
    if (scope === "all") revs.push("--branches");
    if (remotes) {
      deco.push("--decorate-refs=refs/remotes/");
      if (scope === "all") revs.push("--remotes");
      else if ((await git(deps, ["rev-parse", "-q", "--verify", "@{upstream}^{commit}"])).code === 0) {
        revs.push("@{upstream}");
      }
    }
    // A merge that stopped halfway: the commit being merged in joins the list
    // whatever the switches say, and both ends are named, so the panel can
    // draw the merge that does not exist yet.
    const mergeHead = born ? await out(deps, ["rev-parse", "-q", "--verify", "MERGE_HEAD^{commit}"]) : "";
    const head = mergeHead !== "" ? await out(deps, ["rev-parse", "-q", "--verify", "HEAD^{commit}"]) : "";
    if (mergeHead !== "") revs.push(mergeHead);
    const res = born
      ? await git(deps, [
          "log",
          "--topo-order",
          "--name-status",
          "--find-renames",
          `--max-count=${limit}`,
          `--skip=${skip}`,
          ...deco,
          EXTENDED_LOG_FORMAT,
          ...revs,
          "--",
        ])
      : { code: 0, stdout: "", stderr: "" };
    if (res.code !== 0) throw fail("GIT_FAILED", "git log failed.", res);
    return {
      log: stripTrailingNewlines(res.stdout),
      limit: String(limit),
      skip: String(skip),
      ...(born ? { extended: "1", scope, remotes: String(remotes), mergeHead, head } : {}),
      // How many files the merge still has in conflict: the history panel says
      // it on the merge row, and it may be open when no status has been read.
      ...(mergeHead !== ""
        ? { mergeConflicts: String((await conflictedFiles(deps)).split("\n").filter((l) => l !== "").length) }
        : {}),
    };
  }
  const args = forFile
    ? ["log", "--follow", "--raw", "--numstat", `--max-count=${limit}`, `--skip=${skip}`, LOG_FORMAT, "--", path]
    : ["log", "--name-status", "--find-renames", `--max-count=${limit}`, `--skip=${skip}`, LOG_FORMAT];
  const res = born ? await git(deps, args) : { code: 0, stdout: "", stderr: "" };
  if (res.code !== 0) throw fail("GIT_FAILED", "git log failed.", res);
  const log = stripTrailingNewlines(res.stdout);
  return forFile
    ? { log, path, limit: String(limit), skip: String(skip) }
    : { log, limit: String(limit), skip: String(skip) };
}

const MAX_SHOW_BYTES = 1048576;
const MAX_DIFF_BYTES = 102400;
const FIELD_MAX_BYTES = 4194304;

async function existsAtCommit(deps: DirectDeps, commit: string, path: string): Promise<boolean> {
  return (await git(deps, ["cat-file", "-e", `${commit}:${path}`])).code === 0;
}

async function actionShowFileAtCommit(req: BridgeRequest, deps: DirectDeps): Promise<Record<string, string>> {
  const path = pathArg(req);
  const commit = strArg(req, "commit");
  if (!validCommitish(commit)) throw fail("BAD_REQUEST", "Invalid commit reference.");
  if (!(await existsAtCommit(deps, commit, path))) {
    throw fail("FILE_ABSENT", "The file does not exist at that commit.");
  }
  const size = Number(await out(deps, ["cat-file", "-s", `${commit}:${path}`])) || 0;
  if (size > MAX_SHOW_BYTES) {
    throw fail("TOO_LARGE", `File is ${size} bytes at that commit (limit ${MAX_SHOW_BYTES}).`);
  }
  // The bytes as they are, never through a text decoding: the file may be
  // an image, or text in some other encoding.
  const res = await deps.exec(deps.gitPath, ["show", `${commit}:${path}`], {
    cwd: deps.repoDir,
    env: silentEnv(false),
    stdoutBase64: true,
  });
  if (res.code !== 0) throw fail("GIT_FAILED", "git show failed.");
  return { contentBase64: res.stdout, size: String(size), commit, path };
}

const utf8Length = (s: string): number => new TextEncoder().encode(s).length;

/**
 * Strip only trailing line feeds. Other whitespace can be part of the patch
 * context.
 */
const stripLineFeeds = (s: string): string => s.replace(/\n+$/, "");

/**
 * Keep whole hunks of a unified diff up to a budget in bytes, the runner's
 * `trim_diff_to_hunks`. A hunk cut in the middle cannot be staged or applied
 * and only makes every reader put up with a broken tail.
 */
export function trimDiffToHunks(
  diff: string,
  limitBytes: number
): { kept: string; shown: number; total: number; totalBytes: number } {
  if (diff === "") return { kept: "", shown: 0, total: 0, totalBytes: 0 };
  let totalBytes = 0;
  let preamble = "";
  const hunks: { text: string; size: number }[] = [];
  for (const line of diff.split("\n")) {
    const size = utf8Length(line) + 1;
    totalBytes += size;
    if (line.startsWith("@@")) hunks.push({ text: "", size: 0 });
    const last = hunks[hunks.length - 1];
    if (last === undefined) preamble += line + "\n";
    else {
      last.text += line + "\n";
      last.size += size;
    }
  }
  let used = utf8Length(preamble);
  let shown = 0;
  let kept = preamble;
  for (const h of hunks) {
    if (used + h.size > limitBytes) break;
    kept += h.text;
    used += h.size;
    shown++;
  }
  return { kept: stripLineFeeds(kept), shown, total: hunks.length, totalBytes };
}

async function actionDiffFile(req: BridgeRequest, deps: DirectDeps): Promise<Record<string, string>> {
  const path = pathArg(req);
  const askedFrom = strArg(req, "from");
  let from = askedFrom;
  const to = strArg(req, "to", "WORKTREE");
  // A repository with no commit yet has no HEAD, and git stops with "bad
  // revision 'HEAD'". The empty tree stands in for it, so a file staged
  // before the first commit shows as all added.
  if (from === "HEAD" && (await git(deps, ["rev-parse", "--verify", "-q", "HEAD^{commit}"])).code !== 0) {
    from = EMPTY_TREE_HASH;
  }
  let args: string[];
  // Two pseudo-refs. A staged row is HEAD against the index, an unstaged row
  // the index against the working tree; showing HEAD against the working
  // tree for both made a staged-then-edited file look the same in both rows.
  if (from === "INDEX") {
    if (to !== "WORKTREE") throw fail("BAD_REQUEST", "'from: INDEX' only diffs against WORKTREE.");
    args = ["diff", "--find-renames", "--", path];
  } else {
    if (!validCommitish(from)) throw fail("BAD_REQUEST", "Invalid 'from' commit.");
    if (to === "INDEX") args = ["diff", "--cached", "--find-renames", from, "--", path];
    else if (to === "WORKTREE") args = ["diff", "--find-renames", from, "--", path];
    else {
      if (!validCommitish(to)) throw fail("BAD_REQUEST", "Invalid 'to' commit.");
      args = ["diff", "--find-renames", from, to, "--", path];
    }
  }
  const res = await git(deps, args);
  if (res.code > 1 || res.code < 0) throw fail("GIT_FAILED", "git diff failed.", res);
  const asked = req.args["maxBytes"];
  const wanted =
    (typeof asked === "number" && Number.isInteger(asked) && asked >= 0) ||
    (typeof asked === "string" && /^[0-9]+$/.test(asked))
      ? Number(asked)
      : MAX_DIFF_BYTES;
  const limit = Math.min(wanted, FIELD_MAX_BYTES);
  const trimmed = trimDiffToHunks(stripLineFeeds(res.stdout), limit);
  return {
    diff: trimmed.kept,
    truncated: String(trimmed.shown < trimmed.total),
    hunksShown: String(trimmed.shown),
    hunksTotal: String(trimmed.total),
    diffBytesTotal: String(trimmed.totalBytes),
    diffBytesLimit: String(limit),
    from: askedFrom,
    to,
    path,
  };
}

async function actionRestoreFile(req: BridgeRequest, deps: DirectDeps): Promise<Record<string, string>> {
  const path = pathArg(req);
  const commit = strArg(req, "commit");
  if (!validCommitish(commit)) throw fail("BAD_REQUEST", "Invalid commit reference.");
  refuseIfProtected(path, protectedPathsOf(req), "restore into");
  if (!(await existsAtCommit(deps, commit, path))) {
    throw fail("FILE_ABSENT", "The file does not exist at that commit.");
  }
  const res = await git(deps, ["restore", `--source=${commit}`, "--worktree", "--", path]);
  if (res.code !== 0) throw fail("GIT_FAILED", "git restore failed.", res);
  return { ...(await collectStatusFields(deps)), restored: "true", restoredPath: path, restoredFrom: commit };
}

/**
 * Selecting the deleted side of a conflict means removing the file before
 * staging.
 */
async function actionResolveConflict(req: BridgeRequest, deps: DirectDeps): Promise<Record<string, string>> {
  const path = pathArg(req);
  const side = strArg(req, "side");
  if (side !== "ours" && side !== "theirs") {
    throw fail("BAD_REQUEST", "Invalid side (must be 'ours' or 'theirs').");
  }
  refuseIfProtected(path, protectedPathsOf(req), "resolve inside");
  const stages = (await out(deps, ["ls-files", "-u", "--", path]))
    .split(/\r?\n/)
    .map((line) => /^\S+ \S+ (\d)\t/.exec(line)?.[1])
    .filter((s): s is string => s !== undefined);
  if (stages.length === 0) {
    throw fail("BAD_REQUEST", "The file is not in a conflicted (unmerged) state.");
  }
  const wantedStage = side === "ours" ? "2" : "3";
  if (!stages.includes(wantedStage)) {
    const res = await git(deps, ["rm", "-f", "--cached", "--", path]);
    if (res.code !== 0) throw fail("GIT_FAILED", "git rm (accept the deletion) failed.", res);
    await deps.removeFile(deps.resolve(deps.repoDir, path));
    return { ...(await collectStatusFields(deps)), resolvedBy: "deleted" };
  }
  const checkout = await git(deps, ["checkout", `--${side}`, "--", path]);
  if (checkout.code !== 0) throw fail("GIT_FAILED", `git checkout --${side} failed.`, checkout);
  const added = await git(deps, ["add", "--", path]);
  if (added.code !== 0) throw fail("GIT_FAILED", "git add (mark resolved) failed.", added);
  return { ...(await collectStatusFields(deps)), resolvedBy: "kept" };
}

// ---- discarding, single blocks of a diff, the exclude file ------------------

/**
 * Restore tracked paths in the index and work tree. For untracked directories,
 * delete only the files Git lists so ignored files survive.
 */
async function actionDiscardFile(req: BridgeRequest, deps: DirectDeps): Promise<Record<string, string>> {
  const path = pathArg(req);
  const protectedPaths = protectedPathsOf(req);
  refuseIfProtected(path, protectedPaths);
  const spec = [path, ...protectedExcludesUnder(path, protectedPaths)];
  // Decided with the protected paths already left out: a folder whose only
  // tracked content is protected has nothing for `git restore` to act on.
  const tracked = (await out(deps, ["ls-files", "--", ...spec])) !== "";
  if (tracked) {
    const res = await git(deps, ["restore", "--staged", "--worktree", "--", ...spec]);
    if (res.code !== 0) throw fail("GIT_FAILED", "git restore failed.", res);
  } else if ((await deps.kindOf(deps.resolve(deps.repoDir, path))) === "dir") {
    const files = splitNul((await git(deps, ["ls-files", "--others", "--exclude-standard", "-z", "--", ...spec])).stdout);
    for (const f of files) {
      // git printed these, but they are still checked like any other path
      // before one of them is handed to a delete.
      if (!validRelPath(f) || !isUnder(f, path)) throw fail("GIT_FAILED", "Could not delete untracked file.");
      await deps.removeFile(deps.resolve(deps.repoDir, f));
    }
    // git does not see an empty folder, so the panel would say the folder
    // is gone while Obsidian's file list still shows its shell.
    await deps.pruneEmptyFolders?.(deps.resolve(deps.repoDir, path));
  } else {
    await deps.removeFile(deps.resolve(deps.repoDir, path));
  }
  return { ...(await collectStatusFields(deps)), discarded: path, wasTracked: String(tracked) };
}

/**
 * Discard restores unstaged changes from the index. Reset restores tracked paths
 * from HEAD. Handle untracked files separately.
 */
async function actionRestoreEverything(
  req: BridgeRequest,
  deps: DirectDeps,
  indexToo: boolean
): Promise<Record<string, string>> {
  const spec = [".", ...protectedPathsOf(req).map((p) => `:(exclude)${p}`)];
  if (!indexToo) {
    const res = await git(deps, ["restore", "--worktree", "--", ...spec]);
    if (res.code !== 0) throw fail("GIT_FAILED", "git restore --worktree failed.", res);
    return collectStatusFields(deps);
  }
  let res = await git(deps, ["restore", "--staged", "--worktree", "--", ...spec]);
  if (res.code !== 0) {
    // No commit yet: restore has no source, so the index is emptied instead.
    res = await git(deps, ["reset", "-q", "--", ...spec]);
    if (res.code !== 0) throw fail("GIT_FAILED", "Reset failed.", res);
  }
  return collectStatusFields(deps);
}

/**
 * Validate the paths in every patch header. A request can name one file while
 * its patch changes another.
 */
export function patchPaths(patch: string): string[] | null {
  const paths = new Set<string>();
  let oldLeft = 0;
  let newLeft = 0;
  let hunks = 0;
  const lines = patch.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  for (const line of lines) {
    if (line.startsWith("\\")) continue;
    if (oldLeft > 0 || newLeft > 0) {
      const mark = line === "" ? " " : line[0];
      if (mark === " ") {
        oldLeft--;
        newLeft--;
      } else if (mark === "-") oldLeft--;
      else if (mark === "+") newLeft--;
      else return null;
      if (oldLeft < 0 || newLeft < 0) return null;
      continue;
    }
    const hunk = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(line);
    if (hunk) {
      oldLeft = hunk[1] === undefined ? 1 : Number(hunk[1]);
      newLeft = hunk[2] === undefined ? 1 : Number(hunk[2]);
      hunks++;
      continue;
    }
    const header = /^(?:---|\+\+\+) (.*)$/.exec(line);
    if (!header) return null;
    const named = header[1] ?? "";
    if (named !== "/dev/null") paths.add(named.replace(/^[abciwo]\//, ""));
  }
  if (oldLeft > 0 || newLeft > 0 || hunks === 0) return null;
  return [...paths];
}

/**
 * Apply to the index for staging and unstaging. Reverse on disk for discard.
 * Reject a stale hunk instead of guessing its position.
 */
async function actionApplyPatch(req: BridgeRequest, deps: DirectDeps): Promise<Record<string, string>> {
  const protectedPaths = protectedPathsOf(req);
  const target = strArg(req, "target", "index");
  if (target !== "index" && target !== "worktree") {
    throw fail("BAD_REQUEST", "Invalid target (must be 'index' or 'worktree').");
  }
  const rawReverse = req.args["reverse"] ?? false;
  const reverse = rawReverse === true || rawReverse === "true";
  if (!reverse && rawReverse !== false && rawReverse !== "false") throw fail("BAD_REQUEST", "Invalid reverse flag.");
  const patch = strArg(req, "patch");
  if (patch === "") throw fail("BAD_REQUEST", "Empty patch.");
  if (utf8Length(patch) > FIELD_MAX_BYTES) throw fail("BAD_REQUEST", "The patch is too large.");

  const paths = patchPaths(patch);
  if (paths === null) throw fail("BAD_REQUEST", "The patch is not in the form this plugin builds.");
  if (paths.length !== 1) {
    throw fail("BAD_REQUEST", `A patch must touch exactly one path; this one names ${paths.length}.`);
  }
  const path = paths[0] ?? "";
  if (!validRelPath(path)) throw fail("BAD_REQUEST", `Invalid path in patch: ${path}`);
  refuseIfProtected(path, protectedPaths);

  const args = ["apply", "--whitespace=nowarn"];
  if (target === "index") args.push("--cached");
  if (reverse) args.push("-R");
  const res = await deps.exec(deps.gitPath, ["-c", "core.quotePath=false", "-c", "core.pager=cat", ...args, "-"], {
    cwd: deps.repoDir,
    env: silentEnv(false),
    stdin: patch,
  });
  if (res.code !== 0) {
    throw fail(
      "GIT_FAILED",
      "git apply failed; the diff this patch came from is probably out of date. Refresh the diff and try again.",
      res
    );
  }
  return {
    ...(await collectStatusFields(deps)),
    appliedPath: path,
    appliedTarget: target,
    appliedReverse: String(reverse),
  };
}

// ---- the two rule files: .git/info/exclude and .gitignore -------------------

async function excludeFile(deps: DirectDeps): Promise<string> {
  const rel = await out(deps, ["rev-parse", "--git-path", "info/exclude"]);
  if (rel === "") throw fail("GIT_FAILED", "Could not find the exclude file.");
  return deps.resolve(deps.repoDir, rel);
}

function gitignoreFile(deps: DirectDeps): string {
  return deps.resolve(deps.repoDir, ".gitignore");
}

async function readRuleFile(deps: DirectDeps, file: string): Promise<string> {
  return stripTrailingNewlines(((await deps.readText(file)) ?? "").replace(/^\uFEFF/, ""));
}

/**
 * Preserve existing line endings and terminate the last line before appending a
 * new rule.
 */
async function addRuleLine(deps: DirectDeps, file: string, line: string, what: string): Promise<void> {
  const current = (await deps.readText(file)) ?? "";
  // A byte-order mark in front of the first line is not part of its rule.
  if (current.replace(/^\uFEFF/, "").split(/\r?\n/).includes(line)) return;
  const eol = current.includes("\r\n") ? "\r\n" : "\n";
  const base = current === "" || current.endsWith("\n") ? current : current + eol;
  if (!(await deps.writeText(file, `${base}${line}${eol}`))) throw fail("GIT_FAILED", `Could not write ${what}.`);
}

/** Drop every line that is exactly one of `lines`; every other line stays as it is, ending included. */
async function removeRuleLines(deps: DirectDeps, file: string, lines: readonly string[], what: string): Promise<void> {
  const current = await deps.readText(file);
  if (current === null) return;
  // The byte-order mark some editors put in front of the file belongs to
  // the file, not to its first rule: it is set aside and put back.
  const bom = current.startsWith("\uFEFF") ? "\uFEFF" : "";
  const kept = current
    .slice(bom.length)
    .split(/(?<=\n)/)
    .filter((l) => !lines.includes(l.replace(/\r?\n$/, "")));
  const next = bom + kept.join("");
  if (next === current) return;
  if (!(await deps.writeText(file, next))) throw fail("GIT_FAILED", `Could not write ${what}.`);
}

/**
 * Add a local exclusion before moving files to vault trash so a later git add
 * cannot stage them again.
 */
async function actionExcludeAdd(req: BridgeRequest, deps: DirectDeps): Promise<Record<string, string>> {
  const path = pathArg(req);
  await addRuleLine(deps, await excludeFile(deps), `/${path}`, "the exclude file");
  return collectStatusFields(deps);
}

async function actionExcludeRemove(req: BridgeRequest, deps: DirectDeps): Promise<Record<string, string>> {
  const path = pathArg(req);
  // The four spellings one path can have been written in, by this plugin or by hand.
  await removeRuleLines(deps, await excludeFile(deps), [`/${path}`, path, `/${path}/`, `${path}/`], "the exclude file");
  return collectStatusFields(deps);
}

/**
 * Allow ignore syntax but reject oversized rules, control characters and
 * embedded line breaks.
 */
export function validIgnorePattern(p: string): boolean {
  if (p === "" || p.length > 512) return false;
  // eslint-disable-next-line no-control-regex
  return !/[\u0000-\u001f\u007f]/.test(p);
}

/**
 * `.gitignore` is tracked, unlike the exclude file, so a change to it
 * travels to every other device. The plugin has asked the user by name
 * before it sends this.
 */
async function actionGitignoreChange(req: BridgeRequest, deps: DirectDeps, add: boolean): Promise<Record<string, string>> {
  const pattern = strArg(req, "pattern");
  if (!validIgnorePattern(pattern)) throw fail("BAD_REQUEST", "Invalid .gitignore pattern.");
  if (add) await addRuleLine(deps, gitignoreFile(deps), pattern, ".gitignore");
  else await removeRuleLines(deps, gitignoreFile(deps), [pattern], ".gitignore");
  return collectStatusFields(deps);
}

/**
 * Stop tracking one file and keep it on disk. The index gets a staged
 * deletion for the user to commit; the file itself is untouched and becomes
 * untracked, which is the state an ignore rule can finally act on.
 */
async function actionUntrackFile(req: BridgeRequest, deps: DirectDeps): Promise<Record<string, string>> {
  const path = pathArg(req);
  refuseIfProtected(path, protectedPathsOf(req));
  // An exact index entry. A path may hold glob characters and a folder
  // matches its children; either way git would otherwise answer for
  // something other than what was named.
  const entries = splitNul((await git(deps, ["ls-files", "-z", "--", path])).stdout);
  if (!entries.includes(path)) throw fail("BAD_REQUEST", `Not a tracked file: ${path}`);
  const res = await git(deps, ["update-index", "--force-remove", "--", path]);
  if (res.code !== 0) throw fail("GIT_FAILED", "git update-index --force-remove failed.", res);
  return { ...(await collectStatusFields(deps)), untrackedPath: path };
}

// ---- sparse checkout: the check and the reapply -----------------------------

/** What the safety gate looks at, reported and not judged. */
async function actionVerifySparseSafety(req: BridgeRequest, deps: DirectDeps): Promise<Record<string, string>> {
  const protectedPaths = protectedPathsOf(req);
  if (protectedPaths.length === 0) throw fail("BAD_REQUEST", "No protectedPaths provided.");
  const status = stripTrailingNewlines(
    (await git(deps, ["status", "--porcelain=v1", "-uall", "--", ...protectedPaths])).stdout
  );
  const staged = stripTrailingNewlines(
    (await git(deps, ["diff", "--cached", "--name-status", "--", ...protectedPaths])).stdout
  );
  return { statusProtected: status, stagedProtected: staged, protectedPaths: protectedPaths.join("\n") };
}

async function actionSparseReapply(deps: DirectDeps): Promise<Record<string, string>> {
  if ((await out(deps, ["config", "--get", "core.sparseCheckout"])) !== "true") {
    throw fail("GIT_FAILED", "core.sparseCheckout is not enabled in this repository.");
  }
  const res = await git(deps, ["sparse-checkout", "reapply"]);
  if (res.code !== 0) throw fail("GIT_FAILED", "git sparse-checkout reapply failed.", res);
  return {
    reapplyOutput: stripTrailingNewlines(res.stdout),
    sparseList: await out(deps, ["sparse-checkout", "list"]),
  };
}

/**
 * Write a list of sparse patterns and prove the write. After `git
 * sparse-checkout set` the file is read back and three things must hold:
 * the include-everything base `/*` is there, neither `!/*/` nor `!/*` is
 * (either one hides far more than was asked), and cone mode is off. If one
 * fails, git wrote something other than what was asked: the previous file
 * and settings are put back, or sparse is switched off again when it was
 * off before, and the action fails quoting what git wrote. No second write.
 */
async function sparseWriteVerified(deps: DirectDeps, patterns: readonly string[]): Promise<void> {
  const wasEnabled = await out(deps, ["config", "--get", "core.sparseCheckout"]);
  const wasCone = await out(deps, ["config", "--get", "core.sparseCheckoutCone"]);
  const rel = await out(deps, ["rev-parse", "--git-path", "info/sparse-checkout"]);
  if (rel === "") throw fail("GIT_FAILED", "Could not find the sparse-checkout file.");
  const file = deps.resolve(deps.repoDir, rel);
  const saved = await deps.readText(file);
  const res = await deps.exec(
    deps.gitPath,
    ["-c", "core.quotePath=false", "-c", "core.pager=cat", "sparse-checkout", "set", "--no-cone", "--stdin"],
    { cwd: deps.repoDir, env: silentEnv(false), stdin: patterns.join("\n") + "\n" }
  );
  if (res.code !== 0) throw fail("GIT_FAILED", "git sparse-checkout set failed.", res);
  const written = stripTrailingNewlines((await deps.readText(file)) ?? "");
  const lines = written.split(/\r?\n/);
  const coneNow = await out(deps, ["config", "--get", "core.sparseCheckoutCone"]);
  if (lines.includes("/*") && !lines.includes("!/*/") && !lines.includes("!/*") && coneNow !== "true") return;

  if (wasEnabled === "true") {
    const text = saved ?? "";
    await deps.writeText(file, text === "" || text.endsWith("\n") ? text : text + "\n");
    if (wasCone !== "") await git(deps, ["config", "core.sparseCheckoutCone", wasCone]);
    else await git(deps, ["config", "--unset", "core.sparseCheckoutCone"]);
    await git(deps, ["sparse-checkout", "reapply"]);
  } else {
    await git(deps, ["sparse-checkout", "disable"]);
    await deps.removeFile(file);
  }
  throw new ActionError({
    code: "GIT_FAILED",
    message:
      "git sparse-checkout wrote a pattern set that would hide the wrong files; the previous state was restored and nothing changed. It wrote what is listed below.",
    stdout: written,
    stderr: "",
  });
}

/** The four spellings an exclusion of one path can have been written in. */
function exclusionSpellings(path: string): string[] {
  return [`!/${path}`, `!/${path}/`, `!${path}`, `!${path}/`];
}

async function refuseConeSparse(deps: DirectDeps): Promise<void> {
  if ((await out(deps, ["config", "--get", "core.sparseCheckoutCone"])) === "true") {
    throw fail(
      "GIT_FAILED",
      "This repository uses cone-mode sparse checkout; per-path exclusions need pattern (non-cone) mode."
    );
  }
}

/**
 * Start with an include-all rule when enabling sparse checkout so the first
 * exclusion hides only the selected path.
 */
async function actionSparseExclude(req: BridgeRequest, deps: DirectDeps, add: boolean): Promise<Record<string, string>> {
  const path = pathArg(req);
  const enabled = (await out(deps, ["config", "--get", "core.sparseCheckout"])) === "true";
  if (!add && !enabled) {
    throw fail("GIT_FAILED", "Sparse checkout is not enabled in this repository, so there is no exclusion to remove.");
  }
  await refuseConeSparse(deps);
  const current = enabled ? (await out(deps, ["sparse-checkout", "list"])).split(/\r?\n/).filter((l) => l !== "") : ["/*"];
  const spellings = exclusionSpellings(path);
  if (add) {
    // Hiding a path that holds staged content strands it: the files leave
    // the disk and their index entries stay, a state nothing on the panel
    // can act on. Refusing here stops it arising.
    const staged = await out(deps, ["diff", "--cached", "--name-only", "--", path]);
    if (staged !== "") {
      throw new ActionError({
        code: "GIT_FAILED",
        message: `Cannot hide '${path}': staged changes exist under it, and hiding it would strand them in the index. Commit or unstage the paths listed below first.`,
        stdout: staged,
        stderr: "",
      });
    }
    if (!current.some((l) => spellings.includes(l))) await sparseWriteVerified(deps, [...current, `!/${path}`]);
    return { ...(await collectStatusFields(deps)), sparseExcluded: path };
  }
  const kept = current.filter((l) => !spellings.includes(l));
  if (kept.length !== current.length) await sparseWriteVerified(deps, kept);
  return { ...(await collectStatusFields(deps)), sparseUnexcluded: path };
}

/**
 * For a vault below the repository root, hide unrelated top-level folders on
 * this device. Keep root files.
 */
async function actionHideOutsideVault(deps: DirectDeps): Promise<Record<string, string>> {
  await refuseConeSparse(deps);
  if (deps.vaultInRepo === "") {
    throw fail("BAD_REQUEST", "The vault is not a folder inside this repository, so there is nothing outside it to hide.");
  }
  const keep = deps.vaultInRepo.split("/")[0] ?? "";
  const enabled = (await out(deps, ["config", "--get", "core.sparseCheckout"])) === "true";
  const patterns = enabled ? (await out(deps, ["sparse-checkout", "list"])).split(/\r?\n/).filter((l) => l !== "") : ["/*"];
  const hidden: string[] = [];
  const stagedUnder: string[] = [];
  // Top-level folders of the last commit. A repository without one has
  // nothing tracked to hide, and only the exclude half applies.
  for (const dir of splitNul((await git(deps, ["ls-tree", "-d", "-z", "--name-only", "HEAD"])).stdout)) {
    if (dir === keep || !validRelPath(dir)) continue;
    if ((await out(deps, ["diff", "--cached", "--name-only", "--", dir])) !== "") {
      stagedUnder.push(dir);
      continue;
    }
    if (!patterns.some((l) => exclusionSpellings(dir).includes(l))) {
      patterns.push(`!/${dir}`);
      hidden.push(dir);
    }
  }
  if (stagedUnder.length > 0) {
    throw new ActionError({
      code: "GIT_FAILED",
      message:
        "Cannot hide the folders outside the vault: staged changes exist under the ones listed below, and hiding them would strand those changes in the index. Commit or unstage them first.",
      stdout: stagedUnder.join("\n"),
      stderr: "",
    });
  }
  if (hidden.length > 0) await sparseWriteVerified(deps, patterns);

  const file = await excludeFile(deps);
  const excluded: string[] = [];
  const untracked = splitNul((await git(deps, ["ls-files", "--others", "--exclude-standard", "--directory", "-z"])).stdout);
  for (const entry of untracked) {
    const isDir = entry.endsWith("/");
    const name = isDir ? entry.slice(0, -1) : entry;
    // Top-level entries only, and never the folder that leads to the vault.
    if (name.includes("/") || name === keep || !validRelPath(name)) continue;
    await addRuleLine(deps, file, isDir ? `/${name}/` : `/${name}`, "the exclude file");
    excluded.push(name);
  }
  return {
    ...(await collectStatusFields(deps)),
    hiddenOutside: hidden.join("\n"),
    excludedOutside: excluded.join("\n"),
    vaultTopFolder: keep,
    excludeList: await readRuleFile(deps, file),
  };
}

/**
 * Validate all paths before unstaging protected entries. Leave the files on
 * disk.
 */
async function actionUnstageProtected(req: BridgeRequest, deps: DirectDeps): Promise<Record<string, string>> {
  const protectedPaths = protectedPathsOf(req);
  if (protectedPaths.length === 0) throw fail("BAD_REQUEST", "No protectedPaths provided.");
  const raw = req.args["paths"];
  const paths = Array.isArray(raw) ? raw.filter((p): p is string => typeof p === "string" && p !== "") : [];
  if (paths.length === 0) throw fail("BAD_REQUEST", "No paths provided.");
  for (const path of paths) {
    if (!validRelPath(path)) throw fail("BAD_REQUEST", "Invalid file path.");
    if (!protectedPaths.some((p) => isUnder(path, p))) {
      throw fail(
        "BAD_REQUEST",
        `Not a protected sparse path: ${path}. This action only clears protected paths out of the index.`
      );
    }
  }
  const cleared = await clearProtectedIndex(deps, paths);
  return { ...(await collectStatusFields(deps)), ...protectedUnstageFields(cleared) };
}

// ---- leaving local-only states: commits that cannot be pushed, a rebase -------

async function rebaseInProgress(deps: DirectDeps): Promise<boolean> {
  for (const name of ["rebase-merge", "rebase-apply"]) {
    const p = await out(deps, ["rev-parse", "--git-path", name]);
    if (p !== "" && (await deps.kindOf(deps.resolve(deps.repoDir, p))) === "dir") return true;
  }
  return false;
}

/** The timestamp the runner puts into a backup branch's name: 20261211T101500Z. */
function backupStamp(now: Date): string {
  return now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
}

/**
 * Back up the old branch tip before resetting the index and branch to the
 * upstream. Local files remain as uncommitted changes.
 */
async function actionResetToUpstream(deps: DirectDeps): Promise<Record<string, string>> {
  if (await mergeInProgress(deps)) throw fail("CONFLICT", "A merge is in progress. Resolve or abort it first.");
  if (await rebaseInProgress(deps)) throw fail("CONFLICT", "A rebase is in progress. Finish or abort it first.");
  const branch = await out(deps, ["symbolic-ref", "--short", "-q", "HEAD"]);
  if (branch === "") throw fail("GIT_FAILED", "Detached HEAD; there is no branch to rebuild.");
  if ((await git(deps, ["rev-parse", "--verify", "--quiet", "@{upstream}"])).code !== 0) {
    throw fail("GIT_FAILED", "This branch has no upstream, so there is no remote state to rebuild on.");
  }
  const oldHead = await out(deps, ["rev-parse", "HEAD"]);
  const backup = `ngb-rescue-${backupStamp(deps.now())}`;
  if ((await git(deps, ["update-ref", `refs/heads/${backup}`, "HEAD"])).code !== 0) {
    throw fail("GIT_FAILED", "Could not write the backup branch; nothing was changed.");
  }
  const res = await git(deps, ["reset", "--mixed", "@{upstream}"]);
  if (res.code !== 0) {
    await git(deps, ["update-ref", "-d", `refs/heads/${backup}`]);
    throw fail("GIT_FAILED", "git reset failed; the branch was not moved.", res);
  }
  // The reset cleared the marks that keep hidden files out of the status.
  // Put the sparse state back before anything reads it, or every hidden
  // file shows as deleted.
  await reapplySparseIfEnabled(deps, "after the reset");
  return {
    ...(await collectStatusFields(deps)),
    backupRef: backup,
    oldHead,
    newHead: await out(deps, ["rev-parse", "HEAD"]),
  };
}

/**
 * Delete a backup branch the reset above left, and only that: the name
 * pattern is the allow-list, so this cannot serve as a general branch delete.
 */
async function actionDropBackup(req: BridgeRequest, deps: DirectDeps): Promise<Record<string, string>> {
  const ref = strArg(req, "ref");
  if (!/^ngb-rescue-[0-9TZ]{6,32}$/.test(ref)) throw fail("BAD_REQUEST", "Not a repair backup branch.");
  if ((await out(deps, ["symbolic-ref", "--short", "-q", "HEAD"])) === ref) {
    throw fail("GIT_FAILED", "The backup branch is checked out; switch away from it first.");
  }
  if ((await git(deps, ["rev-parse", "--verify", "--quiet", `refs/heads/${ref}`])).code !== 0) {
    throw fail("GIT_FAILED", "There is no backup branch by that name; it may already be deleted.");
  }
  const res = await git(deps, ["branch", "-D", ref]);
  if (res.code !== 0) throw fail("GIT_FAILED", "Could not delete the backup branch.", res);
  return { ...(await collectStatusFields(deps)), droppedRef: ref };
}

/**
 * The two exits from an unfinished rebase. Nothing in this plugin starts
 * one: it can only be here because it was started in a terminal or another
 * Git client.
 */
async function actionAbortRebase(deps: DirectDeps): Promise<Record<string, string>> {
  if (!(await rebaseInProgress(deps))) throw fail("BAD_REQUEST", "No rebase in progress; nothing to abort.");
  const res = await git(deps, ["rebase", "--abort"]);
  if (res.code !== 0) throw fail("GIT_FAILED", "git rebase --abort failed.", res);
  return collectStatusFields(deps);
}

async function actionContinueRebase(deps: DirectDeps): Promise<Record<string, string>> {
  if (!(await rebaseInProgress(deps))) throw fail("BAD_REQUEST", "No rebase in progress; nothing to continue.");
  // Refused while anything is unmerged: git would open an editor to ask,
  // and there is no terminal here for it to open one in.
  const unmerged = new Set(
    (await out(deps, ["ls-files", "-u"]))
      .split(/\r?\n/)
      .map((l) => l.slice(l.indexOf("\t") + 1))
      .filter((p) => p !== "")
  ).size;
  if (unmerged > 0) {
    throw fail("CONFLICT", `${unmerged} file(s) are still conflicted. Resolve them first, then continue.`);
  }
  // GIT_EDITOR=true accepts the message git already prepared and never prompts.
  const res = await deps.exec(deps.gitPath, ["-c", "core.quotePath=false", "-c", "core.pager=cat", "rebase", "--continue"], {
    cwd: deps.repoDir,
    env: { ...silentEnv(false), GIT_EDITOR: "true" },
  });
  if (res.code !== 0) throw fail("GIT_FAILED", "git rebase --continue failed.", res);
  return collectStatusFields(deps);
}

/** A username alone can be a token. Report only the result of the URL check. */
export function secretInAddress(url: string): boolean {
  const userinfo = /^https?:\/\/([^/@]*)@/.exec(url)?.[1];
  if (userinfo === undefined) return false;
  if (userinfo.includes(":")) return true;
  if (/^(ghp_|gho_|ghu_|ghs_|ghr_|github_pat_|glpat-)/.test(userinfo)) return true;
  // Account names are short. Whatever is longer than any of them is a key.
  return userinfo.length > 39;
}

/**
 * What git itself says about this repository, for the diagnostics window.
 * Names and counts only: no value of a credential helper is read, and the
 * remote's address goes out without whatever login it may carry.
 */
async function actionDiagnostics(deps: DirectDeps): Promise<Record<string, string>> {
  const rawUrl = await out(deps, ["remote", "get-url", "origin"]);
  const known = deps.loginKnown();
  const login = known === null ? "login not asked yet" : known ? "a login on this computer was accepted" : "no login accepted";
  const authMethod = secretInAddress(rawUrl)
    ? "https (credentials embedded in the address; move them to a credential helper)"
    : /^https?:\/\/[^/]*@/.test(rawUrl)
      ? `https (the address names an account; ${login})`
      : /^https?:\/\//.test(rawUrl)
      ? `https (${login})`
      : /^(git@|ssh:\/\/)/.test(rawUrl)
        ? "ssh"
        : rawUrl === ""
          ? "no remote"
          : "other";
  let skip = 0;
  for (const line of (await out(deps, ["ls-files", "-v"])).split("\n")) if (line.startsWith("S ")) skip++;
  const patterns = (await out(deps, ["sparse-checkout", "list"])).split(/\r?\n/).filter((l) => l !== "").length;
  return {
    gitVersion: await out(deps, ["--version"]),
    repoRoot: (await out(deps, ["rev-parse", "--show-toplevel"])) || "unknown",
    insideWorkTree: (await out(deps, ["rev-parse", "--is-inside-work-tree"])) || "false",
    sparseEnabled: await out(deps, ["config", "--get", "core.sparseCheckout"]),
    sparseCone: await out(deps, ["config", "--get", "core.sparseCheckoutCone"]),
    sparsePatternCount: String(patterns),
    skipWorktreeCount: String(skip),
    remoteUrl: redactRemoteUrl(rawUrl),
    safeDirectory: (await out(deps, ["config", "--global", "--get-all", "safe.directory"])).split(/\r?\n/).join(" "),
    authMethod,
    runtimeDir: deps.runtimeInRepo,
    runnerVersion: String(RUNNER_SHIPPED_VERSION),
  };
}

/**
 * Require a repository-local identity before removing the global one. The
 * removal affects other repositories too.
 */
async function actionIdentityDropGlobal(deps: DirectDeps): Promise<Record<string, string>> {
  const local = new Set(
    (await out(deps, ["config", "--local", "--name-only", "--get-regexp", "^user\\.(name|email)$"]))
      .split(/\r?\n/)
      .map((k) => k.trim().toLowerCase())
      .filter((k) => k !== "")
  );
  if (local.size !== 2) {
    throw fail(
      "GIT_FAILED",
      "This repository has no local identity, so the global one is what lets commits happen. Set the local identity first; then the global one can be removed."
    );
  }
  await git(deps, ["config", "--global", "--unset-all", "user.name"]);
  await git(deps, ["config", "--global", "--unset-all", "user.email"]);
  return { ...(await collectStatusFields(deps)), identityDroppedGlobal: "true" };
}

// ---- giving a vault a repository: create, point at a remote, clone ----------

const MAX_URL_LENGTH = 2048;
const INVALID_URL =
  "Invalid remote URL. Use https://host/owner/repo.git, ssh://host/path, git@host:owner/repo.git or file:///absolute/path. " +
  "A URL with a password in it is refused: keep credentials in a credential helper or an SSH key.";

/**
 * Accept only the runner's supported URL forms. Reject option prefixes, embedded
 * credentials and external transport helpers.
 */
export function validRemoteUrl(u: string): boolean {
  if (u === "" || u.length > MAX_URL_LENGTH || u.startsWith("-")) return false;
  if (!/^[!-~]+$/.test(u)) return false;
  if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\/[^/@]*:[^/@]*@/.test(u)) return false;
  if (/^https:\/\/[^/@]+@/i.test(u)) return false;
  if (u.startsWith("https://") || u.startsWith("ssh://") || u.startsWith("file:///")) return true;
  return /^[A-Za-z0-9._-]+@[A-Za-z0-9._-]+:[^ ]+$/.test(u);
}

/** The runner's `valid_branch_name`: a safe subset of git's own rules. */
export function validBranchName(b: string): boolean {
  if (b === "" || b.length > 100) return false;
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(b)) return false;
  return !(b.includes("..") || b.endsWith(".lock") || b.endsWith("/") || b.includes("//"));
}

/** The exclude lines a repository gets the moment it exists: the queue folder and Obsidian's trash. */
async function writeFirstExcludes(here: DirectDeps): Promise<void> {
  await excludeRuntimeDir(here);
  try {
    await addRuleLine(here, await excludeFile(here), ".trash/", "the exclude file");
  } catch {
    /* as for the queue folder: the worst of it is an untracked folder in the panel */
  }
}

/**
 * Initialization may succeed even if a later setup step fails. Report the
 * existing repository accurately.
 */
async function actionInitRepo(req: BridgeRequest, deps: DirectDeps, here: DirectDeps): Promise<Record<string, string>> {
  const branch = strArg(req, "branch", "main");
  const initial = req.args["initialCommit"] === true;
  const stageExisting = req.args["stageExisting"] === true;
  const protectedPaths = stageExisting ? protectedPathsOf(req) : [];
  if (!validBranchName(branch)) throw fail("BAD_REQUEST", "Invalid branch name.");
  if (deps.repoDir !== "") {
    throw fail(
      "REPO_EXISTS",
      deps.repoDir === deps.vaultDir
        ? "This vault is already a git repository; refusing to re-initialise it."
        : "This vault already lies inside a git repository; creating another one inside it is not done from here."
    );
  }
  let res = await git(here, ["init", "-b", branch]);
  if (res.code !== 0) {
    // git before 2.28 has no -b; set the branch afterwards.
    res = await git(here, ["init"]);
    if (res.code !== 0) throw fail("GIT_FAILED", "git init failed.", res);
    await git(here, ["symbolic-ref", "HEAD", `refs/heads/${branch}`]);
  }
  await writeFirstExcludes(here);

  const partial = async (message: string, from?: ExecResult): Promise<ActionError> =>
    fail("GIT_FAILED", `The repository was created (${branch}). ${message}`, from).with({
      ...(await collectStatusFields(here)),
      initialised: "true",
      branch,
      committed: "false",
    });
  let committed = false;
  if (initial) {
    try {
      await requireIdentity(here);
    } catch {
      throw await partial(
        "The first commit was not made: git user.name and user.email are not configured. Set both in a terminal, then commit from the plugin."
      );
    }
    const message = messageOf(req) || "Initial commit (native git bridge)";
    if (message.length > 1000) throw await partial("The commit message is longer than 1000 characters.");
    const added = await stageAllExceptProtected(here, []);
    if (added.code !== 0) throw await partial("Staging the vault's files failed.", added);
    if (await stagedChangesExist(here)) {
      const made = await git(here, ["commit", "-m", message]);
      if (made.code !== 0) throw await partial("The first commit failed.", made);
      committed = true;
    }
  }
  // Staged, not committed: what the vault already holds shows in the panel
  // as work to send, and the user decides when it is committed.
  let stagedExisting = false;
  if (stageExisting && !initial) stagedExisting = (await stageAllExceptProtected(here, protectedPaths)).code === 0;
  return {
    ...(await collectStatusFields(here)),
    initialised: "true",
    branch,
    committed: String(committed),
    excludedOutside: "",
    stagedExisting: String(stagedExisting),
  };
}

/** Saving the address and probing the remote have separate outcomes. */
async function actionSetRemote(req: BridgeRequest, deps: DirectDeps): Promise<Record<string, string>> {
  const url = strArg(req, "url");
  if (!validRemoteUrl(url)) throw fail("BAD_REQUEST", INVALID_URL);
  const existing = await out(deps, ["remote", "get-url", "origin"]);
  const res =
    existing !== ""
      ? await git(deps, ["remote", "set-url", "origin", url])
      : await git(deps, ["remote", "add", "origin", url]);
  if (res.code !== 0) throw fail("GIT_FAILED", existing !== "" ? "git remote set-url failed." : "git remote add failed.", res);
  const listed = await gitNet(deps, ["ls-remote", "--heads", "origin"], 30);
  const reachable = listed.code === 0;
  const remoteBranches = reachable
    ? listed.stdout
        .split(/\r?\n/)
        .map((l) => /refs\/heads\/(.+)$/.exec(l)?.[1] ?? "")
        .filter((b) => b !== "")
        .join("\n")
    : "";
  const localCommits = (await git(deps, ["rev-parse", "--verify", "-q", "HEAD"])).code === 0;
  // A branch that follows nothing cannot be pulled. When the remote has a
  // branch of the same name, follow it, the way a clone would have. Whether
  // the two histories can be merged is still git's call at pull time.
  const cur = await out(deps, ["symbolic-ref", "--short", "-q", "HEAD"]);
  if (
    localCommits &&
    cur !== "" &&
    remoteBranches.split("\n").includes(cur) &&
    (await out(deps, ["config", "--get", `branch.${cur}.remote`])) === ""
  ) {
    await git(deps, ["config", `branch.${cur}.remote`, "origin"]);
    await git(deps, ["config", `branch.${cur}.merge`, `refs/heads/${cur}`]);
  }
  return {
    ...(await collectStatusFields(deps)),
    remoteSet: "true",
    previousRemote: redactRemoteUrl(existing),
    remoteReachable: String(reachable),
    remoteBranches,
    localCommits: String(localCommits),
  };
}

/** The remote's branches and its default, before anything is cloned. Works where there is no repository. */
async function actionRemoteBranches(req: BridgeRequest, here: DirectDeps): Promise<Record<string, string>> {
  const url = strArg(req, "url");
  if (!validRemoteUrl(url)) throw fail("BAD_REQUEST", INVALID_URL);
  const res = await gitNet(here, ["ls-remote", "--symref", "--", url, "HEAD", "refs/heads/*"], 60);
  if (res.code !== 0) throw fail("GIT_FAILED", "Could not list the remote's branches.", res);
  const lines = res.stdout.split(/\r?\n/);
  const branches = lines.map((l) => /^[0-9a-f]+\s+refs\/heads\/(.+)$/.exec(l)?.[1] ?? "").filter((b) => b !== "");
  const head = lines.map((l) => /^ref: refs\/heads\/(.+)\s+HEAD$/.exec(l)?.[1] ?? "").find((b) => b !== "") ?? "";
  return { branches: branches.join("\n"), defaultBranch: head };
}

async function remoteBranchNames(deps: DirectDeps): Promise<string[]> {
  return (await out(deps, ["for-each-ref", "--format=%(refname)", "refs/remotes/origin"]))
    .split(/\r?\n/)
    .filter((r) => r !== "" && r !== "refs/remotes/origin/HEAD")
    .map((r) => r.replace(/^refs\/remotes\/origin\//, ""));
}

/**
 * Which branch to follow when the remote does not say: the one asked for,
 * then main, then master, then the only one there is. Null when the choice
 * is not obvious, and then nothing is chosen for the user.
 */
async function pickRemoteBranch(deps: DirectDeps, wanted: string): Promise<string | null> {
  const names = await remoteBranchNames(deps);
  if (wanted !== "") return names.includes(wanted) ? wanted : null;
  for (const b of ["main", "master"]) if (names.includes(b)) return b;
  return names.length === 1 ? (names[0] ?? null) : null;
}

/**
 * Populate the index first and check out only missing files. Existing vault
 * contents appear as local changes.
 */
async function materializeFromRef(deps: DirectDeps, ref: string): Promise<string> {
  const res = await git(deps, ["reset", "-q", ref]);
  if (res.code !== 0) throw fail("GIT_FAILED", "Linking the working tree to the repository failed.", res);
  const missing = (await git(deps, ["ls-files", "-z", "--deleted"])).stdout;
  if (missing === "") return "";
  const wrote = await deps.exec(deps.gitPath, ["-c", "core.quotePath=false", "checkout-index", "-z", "--stdin", "-u"], {
    cwd: deps.repoDir,
    env: silentEnv(false),
    stdin: missing,
  });
  return wrote.code === 0 ? "" : redact(stripTrailingNewlines(wrote.stderr)) || "some files could not be written";
}

/** Compare overlapping paths after loading the incoming tree into the index. */
async function onlyDiffering(deps: DirectDeps, collisions: readonly string[]): Promise<string[]> {
  if (collisions.length === 0) return [];
  const changed = new Set(splitNul((await git(deps, ["diff", "--name-only", "-z"])).stdout));
  return collisions.filter((c) => changed.has(c));
}

/** Tracked paths of a commit that already exist in the folder: the only ones a checkout could have destroyed. */
async function collisionsWith(deps: DirectDeps, ref: string): Promise<{ collisions: string[]; all: string[] }> {
  const all = splitNul((await git(deps, ["ls-tree", "-r", "-z", "--name-only", ref])).stdout);
  const collisions: string[] = [];
  for (const f of all) if ((await deps.kindOf(deps.resolve(deps.repoDir, f))) !== "none") collisions.push(f);
  return { collisions, all };
}

/**
 * Adopt the remote only before the first local commit. Unrelated histories need
 * a manual merge.
 */
async function actionAdoptRemote(req: BridgeRequest, deps: DirectDeps): Promise<Record<string, string>> {
  const wanted = strArg(req, "branch");
  if (wanted !== "" && !validBranchName(wanted)) throw fail("BAD_REQUEST", "Invalid branch name.");
  if ((await out(deps, ["remote", "get-url", "origin"])) === "") {
    throw fail("GIT_FAILED", "This repository has no 'origin' remote yet; set one first.");
  }
  if ((await git(deps, ["rev-parse", "--verify", "-q", "HEAD"])).code === 0) {
    throw fail(
      "GIT_FAILED",
      "This repository already has commits of its own, so it cannot simply take the remote's history: the two are unrelated. Either start again in an empty vault and clone, or resolve it deliberately in a terminal (git pull --allow-unrelated-histories, or reset onto the remote branch and lose the local commits)."
    );
  }
  const fetched = await gitNet(deps, ["fetch", "--prune", "origin"], req.timeoutSeconds);
  if (fetched.code !== 0) throw fail("GIT_FAILED", "git fetch failed.", fetched);
  const names = await remoteBranchNames(deps);
  if (names.length === 0) return { ...(await collectStatusFields(deps)), adopted: "false", empty: "true" };
  const picked = await pickRemoteBranch(deps, wanted);
  if (picked === null) throw fail("BAD_REQUEST", `Which branch? The remote has: ${names.join(" ")}`);
  const ref = `refs/remotes/origin/${picked}`;
  const { collisions } = await collisionsWith(deps, ref);
  await git(deps, ["symbolic-ref", "HEAD", `refs/heads/${picked}`]);
  const unwritten = await materializeFromRef(deps, ref);
  await git(deps, ["branch", `--set-upstream-to=origin/${picked}`, picked]);
  const differing = await onlyDiffering(deps, collisions);
  const data = { ...(await collectStatusFields(deps)), adopted: "true", branch: picked, collisions: differing.join("\n") };
  if (unwritten !== "") {
    throw new ActionError({
      code: "GIT_FAILED",
      message:
        "The history is in place, but some files could not be written into the working tree. They are listed as deleted in the panel; 'discard' restores them.",
      stdout: "",
      stderr: unwritten,
    }).with(data);
  }
  return data;
}

const CLONE_TIMEOUT_SECONDS = 3600;

/**
 * Clone separately because the vault is nonempty. Preserve any previous
 * repository and its unpublished commits.
 */
async function actionCloneIntoVault(req: BridgeRequest, deps: DirectDeps, here: DirectDeps): Promise<Record<string, string>> {
  const url = strArg(req, "url");
  const branch = strArg(req, "branch");
  const replace = req.args["replaceExisting"] === true;
  const stageExisting = req.args["stageExisting"] === true;
  const resume = req.args["resume"] === true;
  const fresh = req.args["fresh"] === true;
  const protectedPaths = stageExisting ? protectedPathsOf(req) : [];
  if (!validRemoteUrl(url)) throw fail("BAD_REQUEST", INVALID_URL);
  if (branch !== "" && !validBranchName(branch)) throw fail("BAD_REQUEST", "Invalid branch name.");
  if (deps.repoDir !== "" && deps.repoDir !== deps.vaultDir) {
    throw fail("REPO_EXISTS", "This vault lies inside a git repository; cloning another one into it is not done from here.");
  }
  if (deps.repoDir !== "" && !replace) {
    throw fail("REPO_EXISTS", "This vault is already a git repository; refusing to clone over it.");
  }
  if (deps.runtimeDir === "") throw fail("GIT_FAILED", "Could not create a working directory for the clone.");
  const filter = strArg(req, "filter");
  if (filter !== "" && filter !== "blob:none") throw fail("BAD_REQUEST", "Invalid filter (only blob:none).");
  const rawDepth = req.args["depth"];
  const depth = rawDepth === undefined || rawDepth === null || rawDepth === "" ? "" : String(rawDepth);
  if (depth !== "" && !/^[0-9]+$/.test(depth)) throw fail("BAD_REQUEST", "Invalid depth.");

  const tmp = deps.resolve(deps.runtimeDir, "clone-tmp");
  const tmpRepo = deps.resolve(tmp, "repo");
  const inTmp: DirectDeps = { ...here, repoDir: tmpRepo };
  const downloaded = async (): Promise<boolean> => (await here.kindOf(deps.resolve(tmpRepo, ".git"))) === "dir";

  // A download from before. Finished (HEAD resolves): use it, no second
  // download. Unfinished: say so and let the user choose between continuing
  // and starting over. For any other remote it is stale and goes.
  let have: "none" | "finished" | "resume" = "none";
  if ((await downloaded()) && (await out(inTmp, ["config", "--get", "remote.origin.url"])) === url) {
    if ((await git(inTmp, ["rev-parse", "--verify", "-q", "HEAD"])).code === 0) have = "finished";
    else if (resume && !fresh) have = "resume";
    else if (!fresh) {
      throw new ActionError({
        code: "CLONE_UNFINISHED",
        message:
          "A download for this remote was started and did not finish. It can be continued (what arrived complete is kept) or started over.",
      }).with({ unfinishedKb: "0" });
    }
  }

  if (have === "none") {
    await deps.removeTree(tmp);
    const args = ["clone", "--no-checkout", "--origin", "origin"];
    if (branch !== "") args.push("--branch", branch);
    if (filter !== "") args.push("--filter=blob:none");
    if (depth !== "") args.push("--depth", depth);
    args.push("--", url, tmpRepo);
    const res = await gitNet(here, args, CLONE_TIMEOUT_SECONDS);
    if (res.code !== 0) {
      await deps.removeTree(tmp);
      throw fail("GIT_FAILED", "git clone failed. Nothing was written into the vault.", res);
    }
  } else if (have === "resume") {
    // The same transfer into the repository the clone left behind, then the
    // three things a clone does after it: the remote's HEAD, the local
    // branch, HEAD itself.
    const args = ["fetch", "origin"];
    if (filter !== "") args.push("--filter=blob:none");
    if (depth !== "") args.push("--depth", depth);
    const res = await gitNet(inTmp, args, CLONE_TIMEOUT_SECONDS);
    if (res.code !== 0) throw fail("GIT_FAILED", "git clone failed. Nothing was written into the vault.", res);
    await git(inTmp, ["remote", "set-head", "origin", "--auto"]);
    const want =
      branch !== ""
        ? branch
        : (await out(inTmp, ["symbolic-ref", "-q", "refs/remotes/origin/HEAD"])).replace(/^refs\/remotes\/origin\//, "");
    if (want !== "" && (await git(inTmp, ["show-ref", "--verify", "-q", `refs/remotes/origin/${want}`])).code === 0) {
      await git(inTmp, ["update-ref", `refs/heads/${want}`, `refs/remotes/origin/${want}`]);
      await git(inTmp, ["symbolic-ref", "HEAD", `refs/heads/${want}`]);
      await git(inTmp, ["config", `branch.${want}.remote`, "origin"]);
      await git(inTmp, ["config", `branch.${want}.merge`, `refs/heads/${want}`]);
    }
  }
  if (!(await downloaded())) {
    await deps.removeTree(tmp);
    throw fail("GIT_FAILED", "The clone produced no repository.");
  }

  const gitDir = deps.resolve(here.repoDir, ".git");
  let previousGit = "";
  if ((await here.kindOf(gitDir)) !== "none") {
    if (!replace) {
      await deps.removeTree(tmp);
      throw fail("REPO_EXISTS", "A repository appeared in this vault while the clone was running; nothing was changed.");
    }
    // Facts are gathered while the old repository is still in place.
    const name = `previous-git-${backupStamp(deps.now())}`;
    const aside = deps.resolve(deps.runtimeDir, name);
    const commits = Number(await out(here, ["rev-list", "--count", "--all"])) || 0;
    const oldBranch = (await out(here, ["symbolic-ref", "--short", "-q", "HEAD"])) || "(detached)";
    const lastCommit = await out(here, ["log", "-1", "--format=%h %cs %s"]);
    const sizes = await out(here, ["count-objects", "-v"]);
    const sizeKb = (Number(/^size: (\d+)/m.exec(sizes)?.[1]) || 0) + (Number(/^size-pack: (\d+)/m.exec(sizes)?.[1]) || 0);
    if ((await here.kindOf(aside)) !== "none" || !(await deps.rename(gitDir, aside))) {
      await deps.removeTree(tmp);
      throw fail("GIT_FAILED", "The existing repository could not be moved aside; nothing was changed.");
    }
    await deps.writeText(
      `${aside}.json`,
      JSON.stringify({ dir: name, createdAt: deps.now().toISOString(), sizeKb, commits, branch: oldBranch, lastCommit })
    );
    previousGit = name;
  }
  if (!(await deps.rename(deps.resolve(tmpRepo, ".git"), gitDir))) {
    await deps.removeTree(tmp);
    if (previousGit !== "" && (await deps.rename(deps.resolve(deps.runtimeDir, previousGit), gitDir))) {
      await deps.removeFile(`${deps.resolve(deps.runtimeDir, previousGit)}.json`);
    }
    throw fail("GIT_FAILED", "Could not move the cloned repository into the vault.");
  }
  await deps.removeTree(tmp);
  await git(here, ["config", "core.bare", "false"]);
  await writeFirstExcludes(here);

  let headBranch = await out(here, ["symbolic-ref", "--short", "-q", "HEAD"]);
  let fromRef = "HEAD";
  if ((await git(here, ["rev-parse", "--verify", "-q", "HEAD"])).code !== 0) {
    // HEAD names a branch the remote does not have. Either the remote is
    // empty, or its HEAD is stale (created as master, only ever given main).
    const names = await remoteBranchNames(here);
    if (names.length === 0) {
      return { ...(await collectStatusFields(here)), cloned: "true", branch: headBranch, empty: "true", collisions: "" };
    }
    const picked = await pickRemoteBranch(here, branch);
    if (picked === null) {
      throw fail(
        "GIT_FAILED",
        `The repository is in the vault, but its default branch could not be determined: ${names.join(" ")}. Choose one in a terminal with: git checkout <branch>`
      ).with({ ...(await collectStatusFields(here)), cloned: "true", branch: "", collisions: "" });
    }
    headBranch = picked;
    await git(here, ["symbolic-ref", "HEAD", `refs/heads/${picked}`]);
    fromRef = `refs/remotes/origin/${picked}`;
  }

  const { collisions, all } = await collisionsWith(here, fromRef);
  // Whether the repository tracks Obsidian's own settings folder: writing
  // into it while Obsidian runs means the app holds an older copy in memory.
  const configDir = deps.runtimeInRepo.replace(/\/plugins\/[^/]+\/runtime$/, "");
  const configDirTracked = configDir !== "" && configDir !== deps.runtimeInRepo && all.some((f) => isUnder(f, configDir));
  const unwritten = await materializeFromRef(here, fromRef);
  const differing = await onlyDiffering(here, collisions);
  if ((await git(here, ["rev-parse", "--abbrev-ref", "@{upstream}"])).code !== 0) {
    await git(here, ["branch", `--set-upstream-to=origin/${headBranch}`, headBranch]);
  }
  let stagedExisting = false;
  if (stageExisting) stagedExisting = (await stageAllExceptProtected(here, protectedPaths)).code === 0;
  // A repository with submodules is only whole with them; a failure does not
  // undo the clone (the runner's clone, step for step).
  let submodulesReady = "";
  if (unwritten === "" && (await hasGitmodules(here))) {
    const res = await gitNet(here, ["submodule", "update", "--init", "--recursive"], CLONE_TIMEOUT_SECONDS);
    submodulesReady = String(res.code === 0);
    if (res.code === 0) for (const p of await submodulePaths(here)) await attachSubmoduleBranch(here, p);
  }
  const data = {
    ...(await collectStatusFields(here)),
    cloned: "true",
    branch: headBranch,
    collisions: differing.join("\n"),
    configDirTracked: String(configDirTracked),
    previousGit,
    stagedExisting: String(stagedExisting),
    submodulesReady,
  };
  if (unwritten !== "") {
    throw new ActionError({
      code: "GIT_FAILED",
      message:
        "The repository is in the vault, but some of its files could not be written into the working tree. They are listed as deleted in the panel; 'discard' restores them.",
      stdout: "",
      stderr: unwritten,
    }).with(data);
  }
  return data;
}

// ---- how much the repository holds on this computer --------------------------

/** "git version 2.45.1.windows.1" as 245; 0 when it cannot be read. */
async function gitVersionNumber(deps: DirectDeps): Promise<number> {
  const m = /(\d+)\.(\d+)/.exec(await out(deps, ["--version"]));
  return m ? Number(m[1]) * 100 + Number(m[2]) : 0;
}

async function packDir(deps: DirectDeps): Promise<string> {
  const rel = await out(deps, ["rev-parse", "--git-path", "objects/pack"]);
  return rel === "" ? "" : deps.resolve(deps.repoDir, rel);
}

/** The size of all packs, in KiB, as git counts it. */
async function packedKb(deps: DirectDeps): Promise<number> {
  return Number(/^size-pack: (\d+)/m.exec(await out(deps, ["count-objects", "-v"]))?.[1]) || 0;
}

/** Commits on local branches that no remote branch has: content only this computer holds. */
async function unpushedCommits(deps: DirectDeps): Promise<number> {
  return Number(await out(deps, ["rev-list", "--count", "--branches", "--not", "--remotes"])) || 0;
}

/** Files an interrupted download leaves in the pack folder. Nothing else in there is ever a candidate. */
const isLeftover = (name: string): boolean => name.startsWith("tmp_") || name.startsWith(".tmp-");

const asListing = (files: readonly { name: string; size: number }[]): string =>
  [...files]
    .sort((a, b) => b.size - a.size)
    .map((f) => `${f.size}\t${f.name}`)
    .join("\n");

/**
 * Read-only: what the object store holds. git's own count travels as it
 * is, with the pack files by size so the report can show what the
 * duplicates are, and the space file content takes on disk.
 */
async function actionMaintenanceScan(deps: DirectDeps): Promise<Record<string, string>> {
  const counted = await git(deps, ["count-objects", "-v"]);
  if (counted.code !== 0) throw fail("GIT_FAILED", "git count-objects failed.", counted);
  const dir = await packDir(deps);
  const packs = dir === "" ? [] : await deps.listFiles(dir);
  let blobBytes = 0;
  const sizes = await git(deps, ["cat-file", "--batch-all-objects", "--batch-check=%(objecttype) %(objectsize:disk)"]);
  for (const line of sizes.stdout.split("\n")) if (line.startsWith("blob ")) blobBytes += Number(line.slice(5)) || 0;
  return {
    ...(await collectStatusFields(deps)),
    countObjects: stripTrailingNewlines(counted.stdout),
    packFiles: asListing(packs),
    blobDiskKb: String(Math.floor(blobBytes / 1024)),
  };
}

/**
 * Remove what an interrupted download left behind and the loose objects
 * nothing refers to. `expire` is one of two fixed words, never free text.
 */
async function actionMaintenancePrune(req: BridgeRequest, deps: DirectDeps): Promise<Record<string, string>> {
  const expire = strArg(req, "expire", "2.weeks.ago");
  if (expire !== "2.weeks.ago" && expire !== "now") throw fail("BAD_REQUEST", "Invalid expire: use 2.weeks.ago or now.");
  const dir = await packDir(deps);
  const leftovers = dir === "" ? [] : (await deps.listFiles(dir)).filter((f) => isLeftover(f.name));
  for (const f of leftovers) await deps.removeFile(deps.resolve(dir, f.name));
  const res = await git(deps, ["prune", `--expire=${expire}`]);
  if (res.code !== 0) throw fail("GIT_FAILED", "git prune failed.", res);
  return {
    ...(await collectStatusFields(deps)),
    countObjects: await out(deps, ["count-objects", "-v"]),
    removedTmp: asListing(leftovers),
  };
}

/**
 * Everything into one pack. In a partial clone the content the filter no
 * longer keeps is dropped at the same time, but never while a local commit
 * has not been pushed: that content exists nowhere else.
 */
async function actionMaintenanceRepack(deps: DirectDeps): Promise<Record<string, string>> {
  const args = ["repack", "-a", "-d"];
  let filter = "none";
  if ((await out(deps, ["config", "--get", "remote.origin.partialclonefilter"])) !== "") {
    const unpushed = await unpushedCommits(deps);
    if (unpushed > 0) filter = `kept (unpushed commits: ${unpushed})`;
    else if ((await gitVersionNumber(deps)) >= 242) {
      args.push("--filter=blob:none");
      filter = "blob:none";
    } else filter = "unsupported";
  }
  const res = await git(deps, args);
  if (res.code !== 0) throw fail("GIT_FAILED", "git repack failed.", res);
  return {
    ...(await collectStatusFields(deps)),
    countObjects: await out(deps, ["count-objects", "-v"]),
    repackFilter: filter,
  };
}

/**
 * Keep only the newest commits on this computer. The remote and the other
 * devices keep everything. The reflog is cleared with it: without that the
 * old commits stay pinned and nothing is freed.
 */
async function actionRepoShallow(req: BridgeRequest, deps: DirectDeps): Promise<Record<string, string>> {
  const raw = req.args["depth"];
  const text = typeof raw === "number" ? String(raw) : typeof raw === "string" ? raw : "";
  if (!/^[0-9]+$/.test(text)) throw fail("BAD_REQUEST", "Invalid depth.");
  const depth = Number(text);
  if (depth < 1 || depth > 100000) throw fail("BAD_REQUEST", "Depth out of range (1..100000).");
  const res = await gitNet(deps, ["fetch", `--depth=${depth}`, "origin"], CLONE_TIMEOUT_SECONDS);
  if (res.code !== 0) throw fail("GIT_FAILED", "git fetch --depth failed.", res);
  await git(deps, ["reflog", "expire", "--expire=now", "--all"]);
  return { ...(await collectStatusFields(deps)), shallowDepth: String(depth) };
}

async function actionRepoUnshallow(deps: DirectDeps): Promise<Record<string, string>> {
  const res = await gitNet(deps, ["fetch", "--unshallow", "origin"], CLONE_TIMEOUT_SECONDS);
  if (res.code !== 0) throw fail("GIT_FAILED", "git fetch --unshallow failed.", res);
  return collectStatusFields(deps);
}

/**
 * Fetch file content on demand instead of holding all of it. Content that
 * is already here is dropped only when every local commit has been pushed.
 */
async function actionRepoPartialEnable(deps: DirectDeps): Promise<Record<string, string>> {
  if ((await out(deps, ["remote", "get-url", "origin"])) === "") {
    throw fail("BAD_REQUEST", "Partial clone needs an 'origin' remote to promise the missing content.");
  }
  await git(deps, ["config", "remote.origin.promisor", "true"]);
  await git(deps, ["config", "remote.origin.partialclonefilter", "blob:none"]);
  await git(deps, ["config", "extensions.partialClone", "origin"]);
  await git(deps, ["config", "core.repositoryformatversion", "1"]);
  const version = await gitVersionNumber(deps);
  let shed = false;
  let prefetched = false;
  if ((await unpushedCommits(deps)) === 0 && version >= 242) {
    // Measure actual pack size reduction. A successful repack can leave disk
    // usage unchanged.
    const before = await packedKb(deps);
    const repacked = (await git(deps, ["repack", "-a", "-d", "--filter=blob:none"])).code === 0;
    // Smaller packs alone do not prove it: several packs folded into one are
    // smaller too. Something has to be gone that the remote now promises.
    shed = repacked && (await packedKb(deps)) < before && (await missingObjects(deps)) > 0;
  }
  if (version >= 249) prefetched = (await gitNet(deps, ["backfill", "--sparse"], CLONE_TIMEOUT_SECONDS)).code === 0;
  return { ...(await collectStatusFields(deps)), partialShed: String(shed), partialPrefetched: String(prefetched) };
}

async function missingObjects(deps: DirectDeps): Promise<number> {
  let n = 0;
  for (const line of (await git(deps, ["rev-list", "--objects", "--missing=print", "--all"])).stdout.split("\n")) {
    if (line.startsWith("?")) n++;
  }
  return n;
}

/**
 * Back to holding everything. The promised content is fetched first, and
 * the setting is left on when any of it is still missing afterwards: a
 * repository that says it is complete and is not is the worse outcome.
 */
async function actionRepoPartialDisable(deps: DirectDeps): Promise<Record<string, string>> {
  if ((await missingObjects(deps)) > 0) {
    const res = await gitNet(deps, ["fetch", "--refetch", "origin"], CLONE_TIMEOUT_SECONDS);
    if (res.code !== 0) {
      throw fail(
        "GIT_FAILED",
        "Could not fetch the promised content back (needs git 2.41+ and the network); leaving partial clone enabled.",
        res
      );
    }
    if ((await missingObjects(deps)) > 0) {
      throw fail("GIT_FAILED", "Content is still missing after the refetch; leaving partial clone enabled rather than hiding that.");
    }
  }
  await git(deps, ["config", "--unset", "remote.origin.promisor"]);
  await git(deps, ["config", "--unset", "remote.origin.partialclonefilter"]);
  await git(deps, ["config", "--unset", "extensions.partialClone"]);
  await git(deps, ["config", "core.repositoryformatversion", "0"]);
  const dir = await packDir(deps);
  if (dir !== "") {
    for (const f of await deps.listFiles(dir)) if (f.name.endsWith(".promisor")) await deps.removeFile(deps.resolve(dir, f.name));
  }
  return collectStatusFields(deps);
}

// ---- repair: finding out what is wrong, and the steps that put it right ------

/**
 * Report missing reachable objects. Dangling objects and Git notices alone do
 * not imply damage.
 */
async function fsckFindings(deps: DirectDeps): Promise<string> {
  const res = await git(deps, ["fsck", "--connectivity-only", "--no-reflogs", "--no-progress"]);
  return `${res.stdout}\n${res.stderr}`
    .split(/\r?\n/)
    .filter((l) => /missing|unable to read|broken link|^error/.test(l) && !/^(dangling|notice:)/.test(l))
    .slice(0, 40)
    .join("\n");
}

/** Of the findings, the ones a fetch can answer: an object that is gone, not one that is there and damaged. */
function missingFromFindings(findings: string): string {
  return findings
    .split("\n")
    .filter((l) => /missing|broken link|unable to read|[Cc]ould not read/.test(l))
    .join("\n");
}

async function repairVerify(deps: DirectDeps): Promise<Record<string, string>> {
  const findings = await fsckFindings(deps);
  return { ...(await collectStatusFields(deps)), fsckMissing: missingFromFindings(findings), fsckRemaining: findings };
}

const HEX_FOLDERS = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, "0"));

/**
 * Remove only empty object files and invalid, rebuildable commit graphs.
 * Nonempty objects may be recoverable.
 */
async function actionRepairScan(deps: DirectDeps): Promise<Record<string, string>> {
  const objects = deps.resolve(deps.repoDir, await out(deps, ["rev-parse", "--git-path", "objects"]));
  const emptied: string[] = [];
  for (const folder of [...HEX_FOLDERS, "pack"]) {
    const dir = deps.resolve(objects, folder);
    for (const f of await deps.listFiles(dir)) {
      if (f.size !== 0) continue;
      await deps.removeFile(deps.resolve(dir, f.name));
      emptied.push(`${folder}/${f.name}`);
    }
  }

  let graphDropped = false;
  const graphFile = deps.resolve(deps.repoDir, await out(deps, ["rev-parse", "--git-path", "objects/info/commit-graph"]));
  const graphDir = deps.resolve(deps.repoDir, await out(deps, ["rev-parse", "--git-path", "objects/info/commit-graphs"]));
  if ((await deps.kindOf(graphFile)) !== "none" || (await deps.kindOf(graphDir)) === "dir") {
    const shallow = (await out(deps, ["rev-parse", "--is-shallow-repository"])) === "true";
    if (shallow || (await git(deps, ["commit-graph", "verify"])).code !== 0) {
      await deps.removeFile(graphFile);
      await deps.removeTree(graphDir);
      graphDropped = true;
    }
  }

  // A partial clone can treat missing objects as promised. Account for that when
  // assessing repair results.
  const refetched: string[] = [];
  const pending: string[] = [];
  const promisor =
    (await out(deps, ["config", "--get", "remote.origin.promisor"])) === "true" ||
    (await out(deps, ["config", "--get", "extensions.partialclone"])) !== "";
  if (promisor) {
    for (const rel of emptied) {
      const m = /^([0-9a-f]{2})\/([0-9a-f]+)$/.exec(rel);
      if (m === null) continue;
      const oid = `${m[1] ?? ""}${m[2] ?? ""}`;
      ((await gitNet(deps, ["cat-file", "-e", oid], 120)).code === 0 ? refetched : pending).push(oid);
    }
  }

  const hasUpstream = (await git(deps, ["rev-parse", "--verify", "--quiet", "@{upstream}"])).code === 0;
  const ahead = hasUpstream ? Number(await out(deps, ["rev-list", "--count", "@{upstream}..HEAD"])) || 0 : 0;
  const verified = await repairVerify(deps);
  return {
    ...verified,
    removedObjects: emptied.join("\n"),
    removedCount: String(emptied.length),
    removedRefetched: refetched.join("\n"),
    removedPending: pending.join("\n"),
    commitGraphDropped: String(graphDropped),
    aheadCount: String(ahead),
    hasUpstream: String(hasUpstream),
    countObjects: await out(deps, ["count-objects", "-v"]),
    cacheTreeBroken: String((verified["fsckRemaining"] ?? "").includes("cache-tree")),
  };
}

async function promisorMarkers(deps: DirectDeps): Promise<string[]> {
  const dir = await packDir(deps);
  return dir === "" ? [] : (await deps.listFiles(dir)).filter((f) => f.name.endsWith(".promisor")).map((f) => f.name);
}

/**
 * Fetch only the missing objects. Do not leave ordinary packs marked as promised
 * after the repair.
 */
async function actionRepairFetchMissing(req: BridgeRequest, deps: DirectDeps): Promise<Record<string, string>> {
  const raw = req.args["oids"];
  const oids = Array.isArray(raw) ? raw.filter((o) => o !== "") : [];
  if (oids.length === 0) throw fail("BAD_REQUEST", "No object ids to fetch.");
  if (oids.length > 64) throw fail("BAD_REQUEST", "Too many object ids in one request (max 64).");
  if (!oids.every((o): o is string => typeof o === "string" && /^[0-9a-f]{40}$/.test(o))) {
    throw fail("BAD_REQUEST", "Invalid object id in request.");
  }
  if ((await out(deps, ["remote", "get-url", "origin"])) === "") {
    throw fail("GIT_FAILED", "This repository has no 'origin' remote, so nothing can be fetched back.");
  }
  const already = await out(deps, ["config", "--get", "extensions.partialclone"]);
  const format = (await out(deps, ["config", "--get", "core.repositoryformatversion"])) || "0";
  const markersBefore = await promisorMarkers(deps);
  if (already === "") {
    await git(deps, ["config", "core.repositoryformatversion", "1"]);
    await git(deps, ["config", "extensions.partialclone", "origin"]);
    await git(deps, ["config", "remote.origin.promisor", "true"]);
    await git(deps, ["config", "remote.origin.partialclonefilter", "blob:none"]);
  }
  try {
    for (const oid of new Set(oids)) await gitNet(deps, ["cat-file", "-t", oid], CLONE_TIMEOUT_SECONDS);
  } finally {
    if (already === "") {
      await git(deps, ["config", "--unset", "extensions.partialclone"]);
      await git(deps, ["config", "--unset", "remote.origin.promisor"]);
      await git(deps, ["config", "--unset", "remote.origin.partialclonefilter"]);
      await git(deps, ["config", "core.repositoryformatversion", format]);
      const dir = await packDir(deps);
      for (const m of await promisorMarkers(deps)) if (!markersBefore.includes(m)) await deps.removeFile(deps.resolve(dir, m));
    }
  }
  let recovered = 0;
  for (const oid of new Set(oids)) if ((await git(deps, ["cat-file", "-e", oid])).code === 0) recovered++;
  return {
    ...(await repairVerify(deps)),
    recoveredCount: String(recovered),
    ...(recovered > 0 ? { recoveredBy: "targeted" } : {}),
  };
}

/** Download the whole history again into this repository. Nothing local is removed by it. */
async function actionRepairRefetch(deps: DirectDeps): Promise<Record<string, string>> {
  if ((await out(deps, ["remote", "get-url", "origin"])) === "") {
    throw fail("GIT_FAILED", "This repository has no 'origin' remote, so nothing can be fetched back.");
  }
  const res = await gitNet(deps, ["fetch", "--refetch", "--prune", "origin"], CLONE_TIMEOUT_SECONDS);
  if (res.code !== 0) {
    throw fail("GIT_FAILED", "The history could not be downloaded again: the fetch failed.", res).with(await repairVerify(deps));
  }
  return { ...(await repairVerify(deps)), recoveredBy: "refetch" };
}

async function indexLock(deps: DirectDeps): Promise<{ dir: string; name: string; path: string }> {
  const rel = (await out(deps, ["rev-parse", "--git-path", "index.lock"])) || ".git/index.lock";
  const path = deps.resolve(deps.repoDir, rel);
  const dir = deps.resolve(path, "..");
  return { dir, name: "index.lock", path };
}

/**
 * Desktop lock removal does not stop other Git processes. Confirm the lock is
 * stale first.
 */
async function actionRepairStaleLock(deps: DirectDeps): Promise<Record<string, string>> {
  const lock = await indexLock(deps);
  const existed = (await deps.kindOf(lock.path)) !== "none";
  if (existed) await deps.removeFile(lock.path);
  const removed = existed && (await deps.kindOf(lock.path)) === "none";
  return {
    ...(await collectStatusFields(deps)),
    lockExisted: String(existed),
    lockRemoved: String(removed),
    killedProcesses: "",
  };
}

/** A program name that is git itself, in either platform's spelling. */
export function isGitProcessName(name: string): boolean {
  return /^git(\.exe)?$/i.test(name);
}

/** The git commands that write the index, and so take `index.lock` while they work. */
const INDEX_WRITERS: ReadonlySet<string> = new Set([
  "add", "am", "apply", "checkout", "cherry-pick", "commit", "merge", "mv", "pull", "read-tree", "rebase",
  "reset", "restore", "revert", "rm", "sparse-checkout", "stash", "status", "switch", "update-index",
]);

/** Options of git itself that are followed by a value of their own. */
const GIT_OPTIONS_WITH_VALUE: ReadonlySet<string> = new Set(["-c", "-C", "--git-dir", "--work-tree", "--namespace", "--exec-path"]);

/**
 * Check command arguments for index writers. A running read-only Git process
 * need not hold the lock.
 */
export function lockingGitCommand(commandLine: string): string | null {
  const words = commandLine.match(/"[^"]*"|\S+/g) ?? [];
  const at = words.findIndex((w) => isGitProcessName(w.replace(/^"|"$/g, "").split(/[\\/]/).pop() ?? ""));
  if (at < 0) return null;
  for (let i = at + 1; i < words.length; i++) {
    const w = (words[i] ?? "").replace(/^"|"$/g, "");
    if (GIT_OPTIONS_WITH_VALUE.has(w)) {
      i++;
      continue;
    }
    if (w.startsWith("-")) continue;
    return INDEX_WRITERS.has(w) ? w : null;
  }
  return null;
}

/** Read-only: the facts a repair is planned from. */
async function actionRepairTriage(deps: DirectDeps): Promise<Record<string, string>> {
  const lock = await indexLock(deps);
  const found = (await deps.listFiles(lock.dir)).find((f) => f.name === lock.name);
  const running = found === undefined || deps.gitProcesses === undefined ? [] : await deps.gitProcesses();
  const age = found?.mtimeMs === undefined ? "" : String(Math.max(0, Math.floor((deps.now().getTime() - found.mtimeMs) / 1000)));
  // A repository a re-clone put aside leaves a note beside it; the notes are listed, not the folders.
  const previous =
    deps.runtimeDir === ""
      ? []
      : (await deps.listFiles(deps.runtimeDir))
          .map((f) => /^(previous-git-\d{8}T\d{6}Z)\.json$/.exec(f.name)?.[1] ?? "")
          .filter((n) => n !== "")
          .sort();
  return {
    ...(await collectStatusFields(deps)),
    lockExists: String(found !== undefined),
    lockAgeSeconds: found === undefined ? "" : age,
    // Only git commands that write the index are listed on a desktop:
    // nothing else could hold the lock, and this plugin stops nothing.
    liveProcesses: running.join("\n"),
    liveGit: String(running.length > 0),
    previousGitDirs: previous.join("\n"),
    historyCut: await historyCut(deps),
  };
}

/**
 * Only merge-base exit 1 establishes a missing common ancestor. Other failures
 * leave the result unknown.
 */
async function historyCut(deps: DirectDeps): Promise<string> {
  if ((await out(deps, ["rev-parse", "--is-shallow-repository"])) !== "true") return "false";
  if ((await git(deps, ["rev-parse", "--verify", "--quiet", "HEAD"])).code !== 0) return "false";
  if (!(await hasUpstream(deps))) return "false";
  const res = await git(deps, ["merge-base", "HEAD", "@{upstream}"]);
  return res.code === 0 ? "false" : res.code === 1 ? "true" : "";
}

/**
 * Deepen the shortened history in doubling steps until the branch and its
 * upstream meet again; seven rounds at most, 12,700 commits. Nothing local is
 * touched and the reflog stays: this keeps more history, never less.
 */
async function actionRepairDeepen(deps: DirectDeps): Promise<Record<string, string>> {
  let cut = await historyCut(deps);
  let step = 100;
  let total = 0;
  for (let round = 0; cut === "true" && round < 7; round++) {
    const res = await gitNet(deps, ["fetch", `--deepen=${step}`, "origin"], CLONE_TIMEOUT_SECONDS);
    if (res.code !== 0) throw fail("GIT_FAILED", "git fetch --deepen failed.", res);
    total += step;
    cut = await historyCut(deps);
    step *= 2;
  }
  return { ...(await collectStatusFields(deps)), historyCut: cut, deepenedBy: String(total) };
}

/**
 * The way out of a sparse definition in git's own default state (`/*` and
 * `!/*/`, which hides everything below the top level) or one that lost its
 * include-everything base. Every exclusion is kept, `!/*/` is dropped, `/*`
 * is put first, and the result goes through the verified write.
 *
 * A definition that holds anything this plugin does not write, an include
 * line other than `/*` or the exclude-everything `!/*`, is somebody's own
 * setup: refused, quoted, nothing changed. And before any rewrite the
 * previous file is copied beside itself, because it is in no commit.
 */
async function actionRepairSparseDefinition(deps: DirectDeps): Promise<Record<string, string>> {
  await refuseConeSparse(deps);
  if ((await out(deps, ["config", "--get", "core.sparseCheckout"])) !== "true") {
    return { sparseRepaired: "false", sparseNote: "Sparse checkout is disabled; there is no definition to repair." };
  }
  const current = (await out(deps, ["sparse-checkout", "list"])).split(/\r?\n/).filter((l) => l !== "");
  const foreign = current.filter((l) => !l.startsWith("!") && l !== "/*");
  if (foreign.length > 0 || current.includes("!/*")) {
    throw new ActionError({
      code: "GIT_FAILED",
      message:
        "The sparse definition contains patterns this plugin did not write (a hand-made include list, for example). Rebuilding it would destroy them, so nothing was changed. The current definition is listed below; edit .git/info/sparse-checkout in a terminal if it is wrong.",
      stdout: current.join("\n"),
      stderr: "",
    });
  }
  const file = deps.resolve(deps.repoDir, await out(deps, ["rev-parse", "--git-path", "info/sparse-checkout"]));
  const saved = await deps.readText(file);
  if (saved !== null) await deps.writeText(`${file}.ngb-prev`, saved);
  await sparseWriteVerified(deps, ["/*", ...current.filter((l) => l.startsWith("!") && l !== "!/*/")]);
  return { ...(await collectStatusFields(deps)), sparseRepaired: "true", sparseBackup: `${file}.ngb-prev` };
}

// ---- what the mutating actions share ---------------------------------------

/**
 * Match valid_rel_path in the runner. Reject escapes, .git in any case, control
 * characters and leading colons that enable pathspec magic.
 */
export function validRelPath(p: string): boolean {
  if (p === "") return false;
  if (/^[/~:]/.test(p) || p.includes("\\")) return false;
  const segments = p.split("/");
  if (segments.includes("..")) return false;
  if (segments.some((s) => s.toLowerCase() === ".git")) return false;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(p)) return false;
  return true;
}

function protectedPathsOf(req: BridgeRequest): string[] {
  const raw = req.args["protectedPaths"];
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw fail("BAD_REQUEST", "Invalid protected path in request.");
  const out: string[] = [];
  for (const p of raw) {
    if (p === "") continue;
    if (typeof p !== "string" || !validRelPath(p)) throw fail("BAD_REQUEST", "Invalid protected path in request.");
    out.push(p);
  }
  return out;
}

async function mergeInProgress(deps: DirectDeps): Promise<boolean> {
  const p = await out(deps, ["rev-parse", "--git-path", "MERGE_HEAD"]);
  return p !== "" && (await deps.kindOf(deps.resolve(deps.repoDir, p))) !== "none";
}

function conflictedFiles(deps: DirectDeps): Promise<string> {
  return out(deps, ["diff", "--name-only", "--diff-filter=U"]);
}

/**
 * Block commits and pushes if a protected path changed. A staged deletion could
 * otherwise propagate to other devices.
 */
async function safetyGate(deps: DirectDeps, protectedPaths: readonly string[]): Promise<void> {
  if (protectedPaths.length === 0) return;
  const status = stripTrailingNewlines(
    (await git(deps, ["status", "--porcelain=v1", "-uall", "--", ...protectedPaths])).stdout
  );
  const staged = stripTrailingNewlines(
    (await git(deps, ["diff", "--cached", "--name-status", "--", ...protectedPaths])).stdout
  );
  if (status === "" && staged === "") return;
  throw new ActionError({
    code: "SAFETY_BLOCKED",
    message:
      "Sparse checkout safety check failed. The excluded directories appear as Git changes. No commit or push was performed.",
    stdout: status,
    stderr: staged,
  }).with({ statusProtected: status, stagedProtected: staged });
}

/**
 * Skip protected paths and the queue. Remove previously tracked queue files from
 * the index only.
 */
/**
 * If ignored exclusions break git add, retry with literal file names. Propagate
 * errors from the retry.
 */
async function addExcluding(deps: DirectDeps, flags: readonly string[], spec: readonly string[]): Promise<ExecResult> {
  const first = await git(deps, ["add", ...flags, "--", ...spec]);
  if (first.code === 0) return first;
  const listed = await git(deps, [
    "ls-files", "--others", "--exclude-standard", "--modified", "--deleted", "-z", "--", ...spec,
  ]);
  if (listed.code !== 0) return first;
  if (listed.stdout === "") return listed;
  return deps.exec(
    deps.gitPath,
    [
      "-c", "core.quotePath=false", "-c", "core.pager=cat", "--literal-pathspecs",
      "add", "-A", "--pathspec-from-file=-", "--pathspec-file-nul",
    ],
    { cwd: deps.repoDir, env: silentEnv(false), stdin: listed.stdout }
  );
}

async function stageAllExceptProtected(deps: DirectDeps, protectedPaths: readonly string[]): Promise<ExecResult> {
  const added = await addExcluding(deps, ["-A"], [".", ...protectedPaths.map((p) => `:(exclude)${p}`)]);
  if (added.code === 0) await keepNestedReposOut(deps);
  const runtime = deps.runtimeInRepo;
  if (added.code !== 0 || !validRelPath(runtime)) return added;
  if (protectedPaths.some((p) => isUnder(runtime, p) || isUnder(p, runtime))) return added;
  if ((await git(deps, ["ls-files", "-z", "--", runtime])).stdout === "") return added;
  const dropped = await git(deps, ["rm", "-r", "-q", "--cached", "--ignore-unmatch", "--", runtime]);
  return dropped.code === 0 ? added : dropped;
}

/**
 * Exclude newly discovered nested repositories and unstage accidental gitlinks.
 * Preserve registered submodules and committed links.
 */
async function keepNestedReposOut(deps: DirectDeps): Promise<string[]> {
  const raw = splitNul((await git(deps, ["diff", "--cached", "--raw", "-z", "--no-renames", "--diff-filter=A"])).stdout);
  const links: string[] = [];
  // Each entry is a header (":000000 160000 <hash> <hash> A") followed by its path.
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const path = raw[i + 1] ?? "";
    if (/^:\d+ 160000 /.test(raw[i] ?? "") && validRelPath(path)) links.push(path);
  }
  if (links.length === 0) return [];
  const declared = new Set(
    (await out(deps, ["config", "-f", ".gitmodules", "--get-regexp", "^submodule\\..*\\.path$"]))
      .split(/\r?\n/)
      .map((l) => l.slice(l.indexOf(" ") + 1))
  );
  const nested = links.filter((p) => !declared.has(p));
  if (nested.length === 0) return [];
  // The plumbing, not `git rm --cached`: that one refuses an entry that
  // differs from both the folder and the last commit, which a link always does.
  const res = await git(deps, ["update-index", "--force-remove", "--", ...nested]);
  if (res.code !== 0) throw fail("GIT_FAILED", "Could not take a nested repository back out of the index.", res);
  const file = await excludeFile(deps);
  for (const p of nested) await addRuleLine(deps, file, `/${p}/`, "the exclude file");
  nestedLeftOut.set(deps, [...(nestedLeftOut.get(deps) ?? []), ...nested]);
  return nested;
}

// ---- submodules (v18): the runner's section, step for step ------------------

async function hasGitmodules(deps: DirectDeps): Promise<boolean> {
  return (await deps.kindOf(deps.resolve(deps.repoDir, ".gitmodules"))) === "file";
}

/** The paths `.gitmodules` names, in its order. */
async function submodulePaths(deps: DirectDeps): Promise<string[]> {
  if (!(await hasGitmodules(deps))) return [];
  return (await out(deps, ["config", "-f", ".gitmodules", "--get-regexp", "^submodule\\..*\\.path$"]))
    .split(/\r?\n/)
    .filter((l) => l !== "")
    .map((l) => l.slice(l.indexOf(" ") + 1));
}

function inSub(deps: DirectDeps, path: string): DirectDeps {
  return { ...deps, repoDir: deps.resolve(deps.repoDir, path) };
}

/** The branch a submodule's commits go to: its own, the one `.gitmodules` names, or its remote's default. */
async function submoduleBranch(deps: DirectDeps, path: string): Promise<string> {
  const sub = inSub(deps, path);
  const own = await out(sub, ["symbolic-ref", "--short", "-q", "HEAD"]);
  if (own !== "") return own;
  const names = (await out(deps, ["config", "-f", ".gitmodules", "--get-regexp", "^submodule\\..*\\.path$"]))
    .split(/\r?\n/)
    .filter((l) => l.slice(l.indexOf(" ") + 1) === path)
    .map((l) => l.slice(0, l.indexOf(" ")).replace(/^submodule\./, "").replace(/\.path$/, ""));
  if (names[0] !== undefined) {
    const named = await out(deps, ["config", "-f", ".gitmodules", "--get", `submodule.${names[0]}.branch`]);
    if (named !== "") return named;
  }
  return (await out(sub, ["symbolic-ref", "--short", "-q", "refs/remotes/origin/HEAD"])).replace(/^origin\//, "");
}

/** After `submodule update`: back on the branch when the recorded commit is its remote tip. */
async function attachSubmoduleBranch(deps: DirectDeps, path: string): Promise<void> {
  const sub = inSub(deps, path);
  if ((await git(sub, ["symbolic-ref", "-q", "HEAD"])).code === 0) return;
  const b = await submoduleBranch(deps, path);
  if (b === "" || !validBranchName(b)) return;
  const head = await out(sub, ["rev-parse", "-q", "--verify", "HEAD"]);
  const tip = await out(sub, ["rev-parse", "-q", "--verify", `refs/remotes/origin/${b}`]);
  if (head === "" || head !== tip) return;
  const local = await out(sub, ["rev-parse", "-q", "--verify", `refs/heads/${b}`]);
  if (local === "") await git(sub, ["switch", "-q", "-c", b, "--track", `origin/${b}`]);
  else if (local === head) await git(sub, ["switch", "-q", b]);
}

async function requireSubmodule(deps: DirectDeps, path: string): Promise<void> {
  if (path === "" || !(await submodulePaths(deps)).includes(path)) {
    throw fail("BAD_REQUEST", `${path} is not a submodule of this repository.`);
  }
}

async function actionSubmoduleAdd(req: BridgeRequest, deps: DirectDeps): Promise<Record<string, string>> {
  const url = strArg(req, "url");
  const path = strArg(req, "path");
  const branch = strArg(req, "branch");
  if (!validRemoteUrl(url)) throw fail("BAD_REQUEST", INVALID_URL);
  if (!validRelPath(path)) throw fail("BAD_REQUEST", "Invalid folder for the submodule.");
  if (branch !== "" && !validBranchName(branch)) throw fail("BAD_REQUEST", "Invalid branch name.");
  const target = deps.resolve(deps.repoDir, path);
  if ((await deps.kindOf(target)) !== null && (await deps.listFiles(target)).length > 0) {
    throw fail("BAD_REQUEST", `The folder ${path} already exists and is not empty; a submodule needs an empty or new folder.`);
  }
  // A local repository typed by the user is allowed; an update never
  // overrides git's refusal for an address someone else wrote.
  const pre = url.startsWith("file:///") ? ["-c", "protocol.file.allow=always"] : [];
  const res = await gitNet(
    deps,
    [...pre, "submodule", "add", ...(branch !== "" ? ["-b", branch] : []), "--", url, path],
    CLONE_TIMEOUT_SECONDS
  );
  if (res.code !== 0) throw fail("GIT_FAILED", "git submodule add failed.", res);
  return { ...(await collectStatusFields(deps)), submoduleAdded: path };
}

async function actionSubmoduleUpdate(req: BridgeRequest, deps: DirectDeps): Promise<Record<string, string>> {
  const path = strArg(req, "path");
  if (!(await hasGitmodules(deps))) throw fail("BAD_REQUEST", "This repository has no submodules.");
  if (path !== "") await requireSubmodule(deps, path);
  const res = await gitNet(
    deps,
    ["submodule", "update", "--init", "--recursive", ...(path !== "" ? ["--", path] : [])],
    CLONE_TIMEOUT_SECONDS
  );
  if (res.code !== 0) throw fail("GIT_FAILED", "git submodule update failed.", res);
  for (const p of await submodulePaths(deps)) if (path === "" || p === path) await attachSubmoduleBranch(deps, p);
  return collectStatusFields(deps);
}

/**
 * Commit what changed inside one submodule, then stage its new link here.
 * The identity is this repository's, passed to that one commit only.
 */
async function actionSubmoduleCommit(req: BridgeRequest, deps: DirectDeps): Promise<Record<string, string>> {
  const path = strArg(req, "path");
  const message = strArg(req, "message");
  await requireSubmodule(deps, path);
  if (message.trim() === "") throw fail("BAD_REQUEST", "Commit message is empty.");
  if (message.length > 1000) throw fail("BAD_REQUEST", "Commit message is longer than 1000 characters.");
  if ((await deps.kindOf(deps.resolve(deps.resolve(deps.repoDir, path), ".git"))) === null) {
    throw fail("BAD_REQUEST", `The submodule ${path} is not checked out here yet; update it first.`);
  }
  const head = await commitInSubmodule(deps, path, message);
  const staged = await git(deps, ["add", "--", path]);
  if (staged.code !== 0) throw fail("GIT_FAILED", "Staging the submodule's new link failed.", staged);
  return { ...(await collectStatusFields(deps)), submoduleCommitted: String(head !== ""), submoduleHead: head };
}

/**
 * `add -A` and a commit inside one submodule; its new HEAD, or "" when there
 * was nothing to commit. The identity is this repository's, passed to that
 * one commit only.
 */
async function commitInSubmodule(deps: DirectDeps, path: string, message: string): Promise<string> {
  const sub = inSub(deps, path);
  const added = await git(sub, ["add", "-A"]);
  if (added.code !== 0) throw fail("GIT_FAILED", `git add inside the submodule ${path} failed.`, added);
  if ((await git(sub, ["diff", "--cached", "--quiet"])).code === 0) return "";
  const name = await out(deps, ["config", "--get", "user.name"]);
  const email = await out(deps, ["config", "--get", "user.email"]);
  const ident = name !== "" && email !== "" ? ["-c", `user.name=${name}`, "-c", `user.email=${email}`] : [];
  const res = await git(sub, [...ident, "commit", "-q", "-m", message]);
  if (res.code !== 0) {
    throw fail("GIT_FAILED", `git commit inside the submodule ${path} failed (is a git identity set for this repository?).`, res);
  }
  return out(sub, ["rev-parse", "HEAD"]);
}

/**
 * Commit and sync take notes edited inside a submodule with them: committed
 * into the submodule first, with the same message, so the vault's own
 * `add -A` stages the new link. The paths committed in.
 */
async function commitInsideSubmodules(deps: DirectDeps, message: string): Promise<string[]> {
  const done: string[] = [];
  for (const p of await submodulePaths(deps)) {
    const sub = inSub(deps, p);
    if ((await deps.kindOf(deps.resolve(sub.repoDir, ".git"))) === null) continue;
    if ((await out(sub, ["status", "--porcelain"])) === "") continue;
    if ((await commitInSubmodule(deps, p, message)) !== "") done.push(p);
  }
  return done;
}

/**
 * Before this repository is pushed, every checked-out submodule whose
 * commits are on no remote branch pushes them first; a failure stops the
 * push here, so a pushed link never names a commit nobody else can fetch.
 */
async function pushSubmoduleCommits(deps: DirectDeps, timeoutSeconds: number): Promise<string[]> {
  const pushed: string[] = [];
  for (const p of await submodulePaths(deps)) {
    const sub = inSub(deps, p);
    if ((await deps.kindOf(deps.resolve(sub.repoDir, ".git"))) === null) continue;
    if ((await out(sub, ["rev-list", "-n1", "HEAD", "--not", "--remotes"])) === "") continue;
    const b = await submoduleBranch(deps, p);
    if (b === "" || !validBranchName(b)) {
      throw fail("GIT_FAILED", `The submodule ${p} has commits its remote does not have, and no branch to push them to; this repository was not pushed.`);
    }
    const res = await gitNet(sub, ["push", "origin", `HEAD:refs/heads/${b}`], timeoutSeconds);
    if (res.code !== 0) {
      throw fail("GIT_FAILED", `Pushing the submodule ${p} failed, so this repository was not pushed: its link would name a commit nobody else can fetch.`, res);
    }
    pushed.push(p);
  }
  return pushed;
}

/**
 * Ask the outer repository to ignore this nested work tree. A failed exclusion
 * must not block status.
 */
export async function excludeFromOuterRepo(deps: DirectDeps, outerDir: string, rel: string, configRel: string): Promise<void> {
  if (!validRelPath(rel)) return;
  try {
    const inOuter = (args: readonly string[]): Promise<ExecResult> =>
      deps.exec(deps.gitPath, ["-c", "core.quotePath=false", ...args], { cwd: outerDir, env: silentEnv(false) });
    const where = await inOuter(["rev-parse", "--git-path", "info/exclude"]);
    if (where.code !== 0) return;
    const file = deps.resolve(outerDir, stripTrailingNewlines(where.stdout));
    const tracked = (await inOuter(["ls-files", "-z", "--", `:(literal)${rel}/`])).stdout !== "";
    const lines = !tracked
      ? [`/${rel}/`]
      : validRelPath(configRel) && isUnder(configRel, rel)
        ? [`/${rel}/.git/`, `/${configRel}/`]
        : [`/${rel}/.git/`];
    for (const line of lines) await addRuleLine(deps, file, line, "the exclude file");
  } catch {
    /* the outer repository shows this folder as untracked, which is the worst of it */
  }
}

/**
 * Exclude the queue locally. Status must still work if the exclude file cannot
 * be updated.
 */
export async function excludeRuntimeDir(deps: DirectDeps): Promise<void> {
  if (deps.repoDir === "" || !validRelPath(deps.runtimeInRepo)) return;
  try {
    await addRuleLine(deps, await excludeFile(deps), `/${deps.runtimeInRepo}/`, "the exclude file");
  } catch {
    /* the status shows the folder as untracked, which is the worst of it */
  }
}

/** True when git has both a name and an email to commit with. Names of keys only, never values. */
async function requireIdentity(deps: DirectDeps): Promise<void> {
  const keys = new Set(
    (await out(deps, ["config", "--name-only", "--get-regexp", "^user\\.(name|email)$"]))
      .split(/\r?\n/)
      .map((k) => k.trim().toLowerCase())
      .filter((k) => k !== "")
  );
  if (keys.size !== 2) {
    throw fail(
      "GIT_FAILED",
      "No git identity is set for this repository. Nothing was committed. Set both in a terminal: git config user.name and git config user.email."
    );
  }
}

async function stagedChangesExist(deps: DirectDeps): Promise<boolean> {
  return (await git(deps, ["diff", "--cached", "--quiet"])).code !== 0;
}

async function reapplySparseIfEnabled(deps: DirectDeps, when: string): Promise<boolean> {
  if ((await out(deps, ["config", "--get", "core.sparseCheckout"])) !== "true") return false;
  const res = await git(deps, ["sparse-checkout", "reapply"]);
  if (res.code !== 0) throw fail("GIT_FAILED", `sparse-checkout reapply failed ${when}.`, res);
  return true;
}

/**
 * The first path a pull would refuse over: one the incoming merge changes
 * and this working tree has changed too, or holds untracked. Null when the
 * pull is clear. NUL-separated lists, because a name may hold anything else.
 */
async function pullWouldBeBlockedBy(deps: DirectDeps): Promise<string | null> {
  const incoming = new Set(splitNul((await git(deps, ["diff", "--name-only", "-z", "HEAD...@{upstream}"])).stdout));
  if (incoming.size === 0) return null;
  const ours = [
    ...splitNul((await git(deps, ["diff", "--name-only", "-z", "HEAD"])).stdout),
    ...splitNul((await git(deps, ["ls-files", "-z", "--others", "--exclude-standard"])).stdout),
  ];
  return ours.find((p) => incoming.has(p)) ?? null;
}

async function aheadBehind(deps: DirectDeps): Promise<{ ahead: number; behind: number }> {
  const res = await git(deps, ["rev-list", "--left-right", "--count", "@{upstream}...HEAD"]);
  const m = /^(\d+)\s+(\d+)/.exec(res.code === 0 ? res.stdout.trim() : "");
  return m ? { behind: Number(m[1]), ahead: Number(m[2]) } : { behind: 0, ahead: 0 };
}

/** The checked-out branch, or "" on a detached HEAD. Unlike `currentBranch`, never throws. */
function branchOrEmpty(deps: DirectDeps): Promise<string> {
  return out(deps, ["symbolic-ref", "--short", "-q", "HEAD"]);
}

async function hasUpstream(deps: DirectDeps): Promise<boolean> {
  return (await git(deps, ["rev-parse", "--verify", "--quiet", "@{upstream}"])).code === 0;
}

/**
 * Check again for tracking after the first push. A new local branch can
 * legitimately have no upstream.
 */
async function adoptUpstreamIfPublished(deps: DirectDeps): Promise<boolean> {
  if (await hasUpstream(deps)) return true;
  const branch = await branchOrEmpty(deps);
  if (branch === "") return false;
  if ((await git(deps, ["show-ref", "--verify", "-q", `refs/remotes/origin/${branch}`])).code !== 0) return false;
  return (await git(deps, ["branch", `--set-upstream-to=origin/${branch}`, branch])).code === 0;
}

/**
 * An automatic sync asks for this: a branch made on this device and never
 * pushed stays on the device until a person presses Sync or Push. The first
 * branch of an empty remote is not held back: nothing would ever publish it.
 */
async function keepsBranchLocal(req: BridgeRequest, deps: DirectDeps): Promise<boolean> {
  if (req.args["keepUnpublished"] !== true) return false;
  if (await hasUpstream(deps)) return false;
  return (await out(deps, ["for-each-ref", "--count=1", "refs/remotes/origin"])) !== "";
}

function messageOf(req: BridgeRequest): string {
  const m = req.args["message"];
  return typeof m === "string" ? m : "";
}

// ---- pull, commit, push, sync ----------------------------------------------

async function actionPull(req: BridgeRequest, deps: DirectDeps): Promise<Record<string, string>> {
  const protectedPaths = protectedPathsOf(req);
  if (await mergeInProgress(deps)) {
    throw fail("CONFLICT", "A merge is already in progress. Resolve or abort it first.").with({
      conflicts: await conflictedFiles(deps),
    });
  }
  if (!(await hasUpstream(deps)) && (await branchOrEmpty(deps)) !== "") {
    const fetched = await gitNet(deps, ["fetch", "--prune"], req.timeoutSeconds);
    if (fetched.code !== 0) throw fail("GIT_FAILED", "git fetch failed.", fetched);
    if (!(await adoptUpstreamIfPublished(deps))) {
      return {
        ...(await collectStatusFields(deps)),
        pullOutput: "This branch is not on the remote yet, so there is nothing to pull. A push publishes it.",
        unpublished: "true",
      };
    }
  }
  const res = await gitNet(deps, ["pull", "--no-rebase", "--no-edit"], req.timeoutSeconds);
  const pullOutput = redact(stripTrailingNewlines(res.stdout));
  if (res.code !== 0) {
    const conflicts = await conflictedFiles(deps);
    if (conflicts !== "") {
      throw fail("CONFLICT", "Pull produced merge conflicts. Sync stopped; nothing was pushed.", res).with({
        conflicts,
        pullOutput,
      });
    }
    throw fail("GIT_FAILED", "git pull failed.", res);
  }
  // The merge ignored the sparse rules, as it must. Put them back before
  // judging the result, or the gate blocks over files the pull itself made.
  await reapplySparseIfEnabled(deps, "after the pull");
  await safetyGate(deps, protectedPaths);
  return { ...(await collectStatusFields(deps)), pullOutput };
}

/**
 * Which of the given paths an ignore rule keeps out of a commit. A tracked
 * path is never named: an ignore rule does not apply to it.
 */
async function actionCheckIgnore(req: BridgeRequest, deps: DirectDeps): Promise<Record<string, string>> {
  const raw = req.args["paths"];
  const paths = (Array.isArray(raw) ? raw : []).filter(
    (p): p is string =>
      typeof p === "string" && p !== "" && !p.includes("\0") && !p.startsWith("/") && !/(^|\/)\.\.(\/|$)/.test(p)
  );
  if (paths.length === 0) return { ignoredPaths: "" };
  const res = await deps.exec(
    deps.gitPath,
    ["-c", "core.quotePath=false", "-c", "core.pager=cat", "check-ignore", "-z", "--stdin"],
    { cwd: deps.repoDir, env: silentEnv(false), stdin: paths.join("\0") + "\0" }
  );
  // 0 = some are ignored, 1 = none is; anything else is a failure.
  if (res.code !== 0 && res.code !== 1) throw fail("GIT_FAILED", "git check-ignore failed.", res);
  return { ignoredPaths: res.stdout.split("\0").filter((p) => p !== "").join("\n") };
}

// ---- branches: list, create, switch, delete --------------------------------
// Local work only. Nothing here talks to the remote, nothing deletes a branch
// on it, and nothing forces a push.

const BRANCH_FORMAT =
  "--format=%(refname)%09%(objectname:short)%09%(upstream:short)%09%(HEAD)%09%(committerdate:iso-strict)";
const SWITCH_REFUSED =
  "Git keeps a file you changed here when the other branch has a different version of it: commit or discard that change first.";

async function branchList(deps: DirectDeps): Promise<Record<string, string>> {
  const res = await git(deps, ["for-each-ref", BRANCH_FORMAT, "refs/heads", "refs/remotes"]);
  if (res.code !== 0) throw fail("GIT_FAILED", "Could not list the branches.", res);
  return {
    branchList: stripTrailingNewlines(res.stdout),
    currentBranch: await out(deps, ["symbolic-ref", "-q", "--short", "HEAD"]),
  };
}

/** After a change: the new list and a fresh status in one answer. */
async function branchesWithStatus(deps: DirectDeps): Promise<Record<string, string>> {
  return { ...(await collectStatusFields(deps)), ...(await branchList(deps)) };
}

async function branchExists(deps: DirectDeps, ref: string): Promise<boolean> {
  return (await git(deps, ["show-ref", "--verify", "-q", ref])).code === 0;
}

async function refuseBranchChangeMidOperation(deps: DirectDeps): Promise<void> {
  if ((await rebaseInProgress(deps)) || (await mergeInProgress(deps))) {
    // With the files, so the window this opens lists what is left to resolve.
    throw fail("CONFLICT", "A merge or rebase is in progress. Finish or abort it before changing branches.").with({
      conflicts: await conflictedFiles(deps),
    });
  }
}

function branchNameArg(req: BridgeRequest): string {
  const name = strArg(req, "name");
  if (!validBranchName(name)) throw fail("BAD_REQUEST", "Invalid branch name.");
  return name;
}

async function actionBranchCreate(req: BridgeRequest, deps: DirectDeps): Promise<Record<string, string>> {
  const name = branchNameArg(req);
  const from = strArg(req, "from", "HEAD");
  if (!validCommitish(from)) throw fail("BAD_REQUEST", "Invalid commit reference.");
  if ((await git(deps, ["rev-parse", "--verify", "-q", "HEAD"])).code !== 0) {
    throw fail("BAD_REQUEST", "This repository has no commit yet, so there is nothing to branch from.");
  }
  if (await branchExists(deps, `refs/heads/${name}`)) {
    throw fail("BAD_REQUEST", `A branch named '${name}' already exists.`);
  }
  let res;
  if (req.args["switch"] === true) {
    await refuseBranchChangeMidOperation(deps);
    res = await git(deps, ["switch", "-c", name, from]);
  } else {
    res = await git(deps, ["branch", "--", name, from]);
  }
  if (res.code !== 0) throw fail("GIT_FAILED", `Could not create the branch '${name}'.`, res);
  return branchesWithStatus(deps);
}

/**
 * `name` is a local branch. When it does not exist yet and `track` names a
 * branch of the remote ("origin/x"), the local one is created to follow it.
 */
async function actionBranchSwitch(req: BridgeRequest, deps: DirectDeps): Promise<Record<string, string>> {
  const name = branchNameArg(req);
  const track = strArg(req, "track");
  await refuseBranchChangeMidOperation(deps);
  let res;
  if (await branchExists(deps, `refs/heads/${name}`)) {
    res = await git(deps, ["switch", name]);
  } else {
    if (!validBranchName(track) || !(await branchExists(deps, `refs/remotes/${track}`))) {
      throw fail("BAD_REQUEST", `There is no branch named '${name}'.`);
    }
    res = await git(deps, ["switch", "-c", name, "--track", track]);
  }
  if (res.code !== 0) throw fail("GIT_FAILED", `Could not switch to '${name}'. ${SWITCH_REFUSED}`, res);
  return branchesWithStatus(deps);
}

/**
 * Deletes a LOCAL branch. Without `force` git refuses a branch whose commits
 * are on no other branch, and that refusal comes back as BRANCH_NOT_MERGED so
 * the plugin can ask once more before anything is lost.
 */
async function actionBranchDelete(req: BridgeRequest, deps: DirectDeps): Promise<Record<string, string>> {
  const name = branchNameArg(req);
  if (!(await branchExists(deps, `refs/heads/${name}`))) {
    throw fail("BAD_REQUEST", `There is no branch named '${name}'.`);
  }
  if ((await out(deps, ["symbolic-ref", "-q", "--short", "HEAD"])) === name) {
    throw fail("BAD_REQUEST", `'${name}' is the branch you are on. Switch to another branch first.`);
  }
  const res = await git(deps, ["branch", req.args["force"] === true ? "-D" : "-d", "--", name]);
  if (res.code !== 0) {
    if (res.stderr.includes("not fully merged")) {
      throw fail("BRANCH_NOT_MERGED", `'${name}' has commits that are on no other branch.`, res);
    }
    throw fail("GIT_FAILED", `Could not delete the branch '${name}'.`, res);
  }
  return branchesWithStatus(deps);
}

/**
 * Merge a local branch without fetching or pushing. Leave the merge open on
 * conflicts.
 */
async function actionBranchMerge(req: BridgeRequest, deps: DirectDeps): Promise<Record<string, string>> {
  const protectedPaths = protectedPathsOf(req);
  await requireIdentity(deps);
  const name = branchNameArg(req);
  const track = strArg(req, "track");
  await refuseBranchChangeMidOperation(deps);
  const current = await branchOrEmpty(deps);
  if (current === "") throw fail("GIT_FAILED", "Detached HEAD; switch to a branch before merging into it.");
  if (current === name) throw fail("BAD_REQUEST", `'${name}' is the branch you are on.`);
  let target: string;
  if (await branchExists(deps, `refs/heads/${name}`)) target = `refs/heads/${name}`;
  else if (validBranchName(track) && (await branchExists(deps, `refs/remotes/${track}`))) target = `refs/remotes/${track}`;
  else throw fail("BAD_REQUEST", `There is no branch named '${name}'.`);
  await safetyGate(deps, protectedPaths);
  const res = await git(deps, ["merge", "--no-edit", target]);
  const mergeOutput = redact(stripTrailingNewlines(res.stdout));
  if (res.code !== 0) {
    const conflicts = await conflictedFiles(deps);
    if (conflicts !== "") {
      throw fail(
        "CONFLICT",
        `Merging '${name}' produced conflicts. Resolve them and commit, or abort the merge.`,
        res
      ).with({ conflicts, pullOutput: mergeOutput });
    }
    throw fail(
      "GIT_FAILED",
      `Could not merge '${name}'. Git keeps a file you changed here when the merge would change it too: commit or discard that change first.`,
      res
    );
  }
  await reapplySparseIfEnabled(deps, "after the merge");
  await safetyGate(deps, protectedPaths);
  return { ...(await branchesWithStatus(deps)), mergeOutput };
}

function byteLimit(req: BridgeRequest, key: string): number {
  const v = req.args[key];
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
}

/** Check staged size only when the request supplies a limit. */
async function largeGate(req: BridgeRequest, deps: DirectDeps): Promise<void> {
  if (req.args["allowLarge"] === true) return;
  const fileLimit = byteLimit(req, "largeFileBytes");
  const totalLimit = byteLimit(req, "largeTotalBytes");
  if (fileLimit === 0 && totalLimit === 0) return;
  // A merge being concluded stages the other side's files: the remote has
  // them already, so their size says nothing about the push.
  if (await mergeInProgress(deps)) return;
  const raw = await git(deps, ["diff", "--cached", "--raw", "-z", "--no-renames", "--no-abbrev", "--diff-filter=AM"]);
  if (raw.code !== 0) return;
  const parts = raw.stdout.split("\0");
  const ids: string[] = [];
  const paths: string[] = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    // ":<old mode> <new mode> <old id> <new id> <letter>"
    const meta = (parts[i] ?? "").split(" ");
    if (meta[1] === "160000") continue; // a submodule pointer, not content
    ids.push(meta[3] ?? "");
    paths.push(parts[i + 1] ?? "");
  }
  if (ids.length === 0) return;
  const sizes = await deps.exec(
    deps.gitPath,
    ["-c", "core.quotePath=false", "-c", "core.pager=cat", "cat-file", "--batch-check=%(objectsize)"],
    { cwd: deps.repoDir, env: silentEnv(false), stdin: ids.join("\n") + "\n" }
  );
  if (sizes.code !== 0) return;
  let total = 0;
  let largest = 0;
  let largestPath = "";
  sizes.stdout.split(/\r?\n/).forEach((line, i) => {
    const size = /^\d+$/.test(line) ? Number(line) : 0;
    total += size;
    if (size > largest && i < paths.length) {
      largest = size;
      largestPath = paths[i] ?? "";
    }
  });
  const over = (fileLimit > 0 && largest > fileLimit) || (totalLimit > 0 && total > totalLimit);
  if (!over) return;
  throw new ActionError({
    code: "LARGE_COMMIT",
    message:
      "What is staged is larger than this device commits without asking. Nothing was committed; the files stay staged.",
    stdout: "",
    stderr: "",
  }).with({
    largestPath,
    largestBytes: String(largest),
    stagedBytes: String(total),
    stagedFiles: String(ids.length),
  });
}

async function actionCommit(req: BridgeRequest, deps: DirectDeps): Promise<Record<string, string>> {
  const protectedPaths = protectedPathsOf(req);
  await requireIdentity(deps);
  const message = messageOf(req);
  if (message === "" || message.length > 1000) {
    throw fail("BAD_REQUEST", "Commit message missing or longer than 1000 characters.");
  }
  await safetyGate(deps, protectedPaths);
  const submodulesCommitted = await commitInsideSubmodules(deps, message);
  const staged = await stageAllExceptProtected(deps, protectedPaths);
  if (staged.code !== 0) throw fail("GIT_FAILED", "git add failed.", staged);
  // Again, after staging: what counts is what is in the index now.
  await safetyGate(deps, protectedPaths);
  let committed = false;
  let newHead = "";
  let commitOutput = "";
  if (await stagedChangesExist(deps)) {
    await largeGate(req, deps);
    const res = await git(deps, ["commit", "-m", message]);
    if (res.code !== 0) throw fail("GIT_FAILED", "git commit failed.", res);
    committed = true;
    commitOutput = stripTrailingNewlines(res.stdout);
    newHead = await out(deps, ["rev-parse", "HEAD"]);
  }
  return {
    ...(await collectStatusFields(deps)),
    committed: String(committed),
    newHead,
    commitOutput,
    submodulesCommitted: submodulesCommitted.join("\n"),
  };
}

async function currentBranch(deps: DirectDeps): Promise<string> {
  const branch = await out(deps, ["symbolic-ref", "--short", "-q", "HEAD"]);
  if (branch === "") throw fail("GIT_FAILED", "Detached HEAD; refusing to push.");
  return branch;
}

async function actionPush(req: BridgeRequest, deps: DirectDeps): Promise<Record<string, string>> {
  const protectedPaths = protectedPathsOf(req);
  await safetyGate(deps, protectedPaths);
  const branch = await currentBranch(deps);
  if (await keepsBranchLocal(req, deps)) {
    return { ...(await collectStatusFields(deps)), pushOutput: "", unpublished: "true" };
  }
  const submodulesPushed = await pushSubmoduleCommits(deps, req.timeoutSeconds);
  const res = await gitNet(deps, ["push", "-u", "origin", branch], req.timeoutSeconds);
  if (res.code !== 0) throw fail("GIT_FAILED", "git push failed.", res);
  const pushOutput = redact(stripTrailingNewlines(res.stdout) + stripTrailingNewlines(res.stderr));
  return { ...(await collectStatusFields(deps)), pushOutput, submodulesPushed: submodulesPushed.join("\n") };
}

/**
 * Probe push rights without sending changes. Interpret permission errors as for
 * a real push.
 */
async function actionPushCheck(deps: DirectDeps): Promise<Record<string, string>> {
  const branch = await out(deps, ["symbolic-ref", "--short", "-q", "HEAD"]);
  if (branch === "") return { pushCheck: "no-branch", pushCheckError: "" };
  const res = await gitNet(deps, ["push", "--dry-run", "origin", branch], 60);
  if (res.code === 0) return { pushCheck: "ok", pushCheckError: "" };
  return {
    pushCheck: "failed",
    pushCheckError: redact(`${stripTrailingNewlines(res.stderr)}\n${stripTrailingNewlines(res.stdout)}`),
  };
}

async function actionSync(req: BridgeRequest, deps: DirectDeps): Promise<Record<string, string>> {
  const protectedPaths = protectedPathsOf(req);
  await requireIdentity(deps);
  const message = messageOf(req) || "vault sync (native git bridge)";
  if (message.length > 1000) throw fail("BAD_REQUEST", "Commit message too long.");
  const steps = ["repo-verified"];
  const stepsField = (): string => steps.join(",");

  // Reapply the sparse rules first, when there are any. Nothing is lost by it.
  if ((await out(deps, ["config", "--get", "core.sparseCheckout"])) === "true") {
    const res = await git(deps, ["sparse-checkout", "reapply"]);
    if (res.code !== 0) throw fail("GIT_FAILED", "sparse-checkout reapply failed during sync.", res);
    steps.push("sparse-reapplied");
  }

  await safetyGate(deps, protectedPaths);
  steps.push("safety-preflight-ok");

  if (await mergeInProgress(deps)) {
    throw fail("CONFLICT", "A merge is already in progress. Resolve or abort it first.").with({
      conflicts: await conflictedFiles(deps),
      steps: stepsField(),
    });
  }

  const fetched = await gitNet(deps, ["fetch", "--prune"], req.timeoutSeconds);
  if (fetched.code !== 0) throw fail("GIT_FAILED", "git fetch failed during sync.", fetched);
  steps.push("fetched");
  // A branch made here and not pushed yet: follow the remote's branch of the
  // same name if the fetch brought one, otherwise publish it below.
  const unpublished = !(await adoptUpstreamIfPublished(deps)) && (await branchOrEmpty(deps)) !== "";

  if ((await aheadBehind(deps)).behind > 0) {
    // Commit first only if local edits would block the incoming merge. Always
    // committing first can create a merge commit on every sync.
    const blocker = await pullWouldBeBlockedBy(deps);
    if (blocker !== null) {
      const staged = await stageAllExceptProtected(deps, protectedPaths);
      if (staged.code !== 0) throw fail("GIT_FAILED", "git add failed before the merge.", staged);
      await safetyGate(deps, protectedPaths);
      if (await stagedChangesExist(deps)) {
        await largeGate(req, deps);
        const res = await git(deps, ["commit", "-m", message]);
        if (res.code !== 0) throw fail("GIT_FAILED", "git commit failed before the merge.", res);
        steps.push("committed-before-merge");
      } else {
        throw fail(
          "SAFETY_BLOCKED",
          `The merge would overwrite '${blocker}', which this device is not allowed to stage. Resolve it with git in a terminal.`
        );
      }
    }
    // The fetch above already brought the commits; this merges them.
    const pulled = await gitNet(deps, ["pull", "--no-rebase", "--no-edit"], req.timeoutSeconds);
    if (pulled.code !== 0) {
      const conflicts = await conflictedFiles(deps);
      const pullOutput = redact(stripTrailingNewlines(pulled.stdout));
      if (conflicts !== "") {
        throw fail("CONFLICT", "Sync stopped: merge conflicts. Nothing was committed or pushed.", pulled).with({
          conflicts,
          steps: stepsField(),
          pullOutput,
        });
      }
      throw fail("GIT_FAILED", "git pull failed during sync.", pulled);
    }
    steps.push("merged");
    // Put the sparse state back before judging it: the merge has just put
    // every excluded file it looked at on disk.
    await reapplySparseIfEnabled(deps, "after the merge");
    steps.push("sparse-reapplied-after-merge");
    await safetyGate(deps, protectedPaths);
  }

  // Notes edited inside a submodule are committed there first, so the add
  // below stages the submodule's new link.
  if ((await commitInsideSubmodules(deps, message)).length > 0) steps.push("submodules-committed");
  const staged = await stageAllExceptProtected(deps, protectedPaths);
  if (staged.code !== 0) throw fail("GIT_FAILED", "git add failed during sync.", staged);
  await safetyGate(deps, protectedPaths);
  steps.push("staged");

  let committed = false;
  if (await stagedChangesExist(deps)) {
    await largeGate(req, deps);
    const res = await git(deps, ["commit", "-m", message]);
    if (res.code !== 0) throw fail("GIT_FAILED", "git commit failed during sync.", res);
    committed = true;
    steps.push("committed");
  }

  let pushed = false;
  const keptLocal = unpublished && (await keepsBranchLocal(req, deps));
  if (keptLocal) steps.push("kept-local");
  else if (committed || unpublished || (await aheadBehind(deps)).ahead > 0) {
    const branch = await currentBranch(deps);
    await pushSubmoduleCommits(deps, req.timeoutSeconds);
    const res = await gitNet(deps, ["push", "-u", "origin", branch], req.timeoutSeconds);
    if (res.code !== 0) throw fail("GIT_FAILED", "git push failed during sync (local commit kept).", res);
    pushed = true;
    steps.push("pushed");
  }

  return {
    ...(await collectStatusFields(deps)),
    steps: stepsField(),
    committed: String(committed),
    pushed: String(pushed),
    ...(keptLocal ? { unpublished: "true" } : {}),
  };
}

/**
 * One local git command. The two `-c` options are the runner's, for the
 * runner's reasons: paths come back as their real bytes instead of quoted
 * octal, and a configured pager can never be started.
 */
function git(deps: DirectDeps, args: readonly string[]): Promise<ExecResult> {
  return deps.exec(deps.gitPath, ["-c", "core.quotePath=false", "-c", "core.pager=cat", ...args], {
    cwd: deps.repoDir,
    env: silentEnv(false),
  });
}

/** The commands that report a transfer's progress when asked to. */
const PROGRESS_COMMANDS: ReadonlySet<string> = new Set(["fetch", "pull", "push", "clone"]);

/**
 * Share Android's progress format. Redact credentials before writing and keep
 * the latest update each second.
 */
function progressSink(req: BridgeRequest, deps: DirectDeps): ((text: string) => void) | undefined {
  if (deps.runtimeDir === "" || !/^[A-Za-z0-9._-]+$/.test(req.id)) return undefined;
  const file = `${deps.runtimeDir}/${PROGRESS_DIR}/${req.id}.txt`;
  let raw = "";
  let written = 0;
  let writing = false;
  return (chunk) => {
    raw = (raw + chunk).slice(-PROGRESS_KEEP_CHARS);
    const now = deps.now().getTime();
    if (writing || now - written < 1000) return;
    written = now;
    writing = true;
    // A meter step ends with the carriage return that the next step starts
    // from. Left in place, the collapse would take the line for erased.
    const text = redact(collapseProgress(raw.replace(/\r+$/, "")));
    void deps.writeText(file, text).then(
      () => (writing = false),
      () => (writing = false)
    );
  };
}
const PROGRESS_KEEP_CHARS = 16 * 1024;

/**
 * Use the discovered login without prompting. For transfers, measure idle time
 * while progress is available.
 */
async function gitNet(deps: DirectDeps, args: readonly string[], timeoutSeconds: number): Promise<ExecResult> {
  const login = await deps.login();
  const seconds = Math.max(1, timeoutSeconds);
  let at = 0;
  while (args[at] === "-c" || args[at] === "-C") at += 2;
  const reports = PROGRESS_COMMANDS.has(args[at] ?? "");
  const sent = reports ? [...args.slice(0, at + 1), "--progress", ...args.slice(at + 1)] : args;
  // Measure refetch progress by pack growth because Git can unpack small
  // transfers without reporting progress.
  const meter = reports && !args.includes("--refetch") ? ["-c", "fetch.unpackLimit=1"] : [];
  const res = await deps.exec(
    deps.gitPath,
    ["-c", "core.quotePath=false", "-c", "core.pager=cat", ...meter, ...NO_ASKPASS_ARGS, ...helperArgs(login), ...sent],
    reports
      ? {
          cwd: deps.repoDir,
          env: silentEnv(false),
          timeoutMs: Math.max(seconds, CLONE_TIMEOUT_SECONDS) * 1000,
          idleTimeoutMs: seconds * 1000,
          onStderr: deps.progress,
        }
      : { cwd: deps.repoDir, env: silentEnv(false), timeoutMs: seconds * 1000 }
  );
  // The meter arrives as carriage-return steps; only the last of each line
  // belongs in an error message or in what a push reports.
  return reports ? { ...res, stderr: collapseProgress(res.stderr) } : res;
}

/** Standard output of a command whose failure simply means "nothing to report". */
async function out(deps: DirectDeps, args: readonly string[]): Promise<string> {
  const res = await git(deps, args);
  return res.code === 0 ? stripTrailingNewlines(res.stdout) : "";
}

function splitNul(s: string): string[] {
  return s.split("\0").filter((x) => x !== "");
}

async function collectStatusFields(deps: DirectDeps): Promise<Record<string, string>> {
  // Like the runner, the porcelain is taken as it comes even when git exits
  // non-zero: the parser upstream decides what an empty answer means.
  const branchInfo = stripTrailingNewlines((await git(deps, ["status", "--porcelain=v2", "--branch"])).stdout);

  const gitPaths = (
    await out(deps, [
      "rev-parse",
      "--git-path", "MERGE_HEAD",
      "--git-path", "MERGE_MSG",
      "--git-path", "rebase-merge",
      "--git-path", "rebase-apply",
      "--git-path", "shallow",
      "--git-path", "info/exclude",
    ])
  ).split(/\r?\n/);
  const gp = (i: number): string => {
    const p = gitPaths[i] ?? "";
    return p === "" ? "" : deps.resolve(deps.repoDir, p);
  };
  const [mergeHead, mergeMsgPath, rebaseMerge, rebaseApply, shallowPath, excludePath] = [0, 1, 2, 3, 4, 5].map(gp) as [
    string, string, string, string, string, string,
  ];

  let mergeInProgress = false;
  let mergeMsg = "";
  if (mergeHead !== "" && (await deps.kindOf(mergeHead)) !== "none") {
    mergeInProgress = true;
    mergeMsg = stripTrailingNewlines((await deps.readText(mergeMsgPath)) ?? "");
  }
  const rebaseInProgress =
    (rebaseMerge !== "" && (await deps.kindOf(rebaseMerge)) === "dir") ||
    (rebaseApply !== "" && (await deps.kindOf(rebaseApply)) === "dir");

  // Three keys by name, never the whole configuration: a `credential.helper`
  // line can carry a secret, and this process has no business reading one.
  let sparseEnabled = "";
  let sparseCone = "";
  let partialFilter = "";
  const cfg = await out(deps, [
    "config",
    "--get-regexp",
    "^(core\\.sparsecheckout|core\\.sparsecheckoutcone|remote\\.origin\\.partialclonefilter)$",
  ]);
  for (const line of cfg.split(/\r?\n/)) {
    const sp = line.indexOf(" ");
    const key = (sp < 0 ? line : line.slice(0, sp)).toLowerCase();
    const val = sp < 0 ? "" : line.slice(sp + 1);
    if (key === "core.sparsecheckout") sparseEnabled = val;
    else if (key === "core.sparsecheckoutcone") sparseCone = val;
    else if (key === "remote.origin.partialclonefilter") partialFilter = val;
  }

  const sparseList = await out(deps, ["sparse-checkout", "list"]);
  const tagged = await out(deps, ["ls-files", "-v"]);
  let skipWorktreeCount = 0;
  for (const line of tagged.split("\n")) if (line.startsWith("S ")) skipWorktreeCount++;
  const lastCommit = await out(deps, ["log", "-1", "--format=%H%x09%cI%x09%s"]);
  const remoteUrl = redactRemoteUrl(await out(deps, ["remote", "get-url", "origin"]));

  // Which scopes hold an identity and a helper. Names and scopes only.
  const nameScopes: string[] = [];
  const emailScopes: string[] = [];
  const helperScopes: string[] = [];
  let hostHelper = false;
  const scoped = await out(deps, ["config", "--list", "--show-scope", "--name-only"]);
  for (const line of scoped.split(/\r?\n/)) {
    const tab = line.indexOf("\t");
    if (tab < 0) continue;
    const scope = line.slice(0, tab);
    const key = line.slice(tab + 1).toLowerCase();
    if (key === "user.name") nameScopes.push(scope);
    else if (key === "user.email") emailScopes.push(scope);
    else if (key === "credential.helper") helperScopes.push(scope);
    // A helper set for one host only (`credential.https://github.com.helper`,
    // which is how GitHub CLI registers itself) is a login too, but it is not
    // part of the scope field the runner reports.
    else if (/^credential\..+\.helper$/.test(key)) hostHelper = true;
  }

  // A login that was tried and worked is a fact; before anybody asked, a
  // configured helper is the best available sign that one exists.
  const known = deps.loginKnown();
  const credsConfigured = known ?? (helperScopes.length > 0 || hostHelper);

  const dirs = splitNul(
    (await git(deps, ["ls-files", "--others", "--exclude-standard", "--directory", "--no-empty-directory", "-z"])).stdout
  ).filter((d) => d.endsWith("/"));
  let untrackedChildren = "";
  if (dirs.length > 0) {
    untrackedChildren = splitNul(
      (await git(deps, ["ls-files", "--others", "--exclude-standard", "-z", "--", ...dirs])).stdout
    ).join("\n");
  }

  // Without the byte-order mark some editors write first: with it, the
  // first rule would never compare equal to the path it names.
  const gitignoreList = stripTrailingNewlines(
    ((await deps.readText(deps.resolve(deps.repoDir, ".gitignore"))) ?? "").replace(/^\uFEFF/, "")
  );
  const excludeList = excludePath === "" ? "" : stripTrailingNewlines((await deps.readText(excludePath)) ?? "");
  const shallow = shallowPath !== "" && (await deps.kindOf(shallowPath)) === "file";
  const rescueBranches = await out(deps, ["for-each-ref", "--format=%(refname:short)", "refs/heads/ngb-rescue-*"]);
  // Submodules (v18): only when `.gitmodules` exists, as the runner does.
  const submoduleStatus = (await hasGitmodules(deps)) ? await out(deps, ["submodule", "status"]) : "";

  return {
    branchInfo,
    submoduleStatus,
    vaultInRepo: deps.vaultInRepo,
    // A repository kept in a folder below the vault: the `inside` layout the
    // setup wizard offers on every platform (0.7.0).
    repoInVault: deps.repoInVault ?? "",
    gitignoreList,
    excludeList,
    shallow: String(shallow),
    partialFilter,
    credsConfigured: String(credsConfigured),
    sparseEnabled,
    sparseCone,
    sparseList,
    skipWorktreeCount: String(skipWorktreeCount),
    lastCommit,
    remoteUrl,
    rescueBranches,
    untrackedChildren,
    mergeInProgress: String(mergeInProgress),
    mergeMsg,
    rebaseInProgress: String(rebaseInProgress),
    userNameScopes: nameScopes.join("\n"),
    userEmailScopes: emailScopes.join("\n"),
    credHelperScopes: helperScopes.join("\n"),
  };
}
