import { PROTOCOL_VERSION, RUNNER_SHIPPED_VERSION } from "../constants";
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
  "gitignore-add",
  "gitignore-remove",
  "untrack-file",
  "verify-sparse-safety",
  "sparse-reapply",
]);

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
  try {
    const data = await dispatch(req, deps);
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
      error: err.info,
    };
  }
}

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
  "verify-sparse-safety",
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
      `'${req.action}' is not available on this computer yet. It works on Android; on a desktop this plugin serves the repository's state, fetch, pull, commit, push, sync, staging, discarding, history, diffs, conflict resolution, the ignore rules and stop-tracking.`
    );
  }
  if (req.action === "ping") {
    return { pong: "pong", runnerVersion: String(RUNNER_SHIPPED_VERSION), profileId: "" };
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
  if (req.action === "gitignore-add") return actionGitignoreChange(req, deps, true);
  if (req.action === "gitignore-remove") return actionGitignoreChange(req, deps, false);
  if (req.action === "untrack-file") return actionUntrackFile(req, deps);
  if (req.action === "verify-sparse-safety") return actionVerifySparseSafety(req, deps);
  if (req.action === "sparse-reapply") return actionSparseReapply(deps);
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
    const res = await git(deps, ["add", "--", path, ...excludes]);
    if (res.code !== 0) throw fail("GIT_FAILED", "git add failed.", res);
  } else if (mode === "update") {
    // Tracked changes only: a folder row of the Changes group must not pick
    // up the untracked files below it.
    const res = await git(deps, ["add", "-u", "--", path, ...excludes]);
    if (res.code !== 0) throw fail("GIT_FAILED", "git add -u failed.", res);
  } else {
    throw fail("BAD_REQUEST", "Invalid stage mode (must be 'all' or 'update').");
  }
  return collectStatusFields(deps);
}

async function actionUnstageFile(req: BridgeRequest, deps: DirectDeps): Promise<Record<string, string>> {
  const path = pathArg(req);
  const protectedPaths = protectedPathsOf(req);
  refuseIfProtected(path, protectedPaths);
  const spec = [path, ...protectedExcludesUnder(path, protectedPaths)];
  let res = await git(deps, ["restore", "--staged", "--", ...spec]);
  if (res.code !== 0) {
    // A repository without a commit has nothing to restore from.
    res = await git(deps, ["rm", "--cached", "-q", "--", ...spec]);
    if (res.code !== 0) throw fail("GIT_FAILED", "git restore --staged failed.", res);
  }
  return collectStatusFields(deps);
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
  const spec = [".", ...protectedPathsOf(req).map((p) => `:(exclude)${p}`)];
  let res = await git(deps, ["restore", "--staged", "--", ...spec]);
  if (res.code !== 0) {
    res = await git(deps, ["reset", "-q", "--", ...spec]);
    if (res.code !== 0) throw fail("GIT_FAILED", "Unstaging failed.", res);
  }
  return collectStatusFields(deps);
}

function boundedInt(v: unknown, fallback: number, min: number, max: number, maxDigits: number): number {
  const s = typeof v === "number" ? String(v) : typeof v === "string" ? v : "";
  if (!new RegExp(`^[0-9]{1,${maxDigits}}$`).test(s)) return fallback;
  return Math.min(max, Math.max(min, Number(s)));
}

const LOG_FORMAT = "--format=%x1e%H%x1f%cI%x1f%an%x1f%s";

/** `file-log` (one path, renames followed) and `repo-log`, in the record format the history panels parse. */
async function actionLog(req: BridgeRequest, deps: DirectDeps, forFile: boolean): Promise<Record<string, string>> {
  const path = forFile ? pathArg(req) : "";
  const limit = boundedInt(req.args["limit"], 30, 1, 100, 3);
  const skip = boundedInt(req.args["skip"], 0, 0, 999999, 6);
  const args = forFile
    ? ["log", "--follow", "--raw", "--numstat", `--max-count=${limit}`, `--skip=${skip}`, LOG_FORMAT, "--", path]
    : ["log", "--name-status", "--find-renames", `--max-count=${limit}`, `--skip=${skip}`, LOG_FORMAT];
  const res = await git(deps, args);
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
  return { kept: stripTrailingNewlines(kept), shown, total: hunks.length, totalBytes };
}

async function actionDiffFile(req: BridgeRequest, deps: DirectDeps): Promise<Record<string, string>> {
  const path = pathArg(req);
  const from = strArg(req, "from");
  const to = strArg(req, "to", "WORKTREE");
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
  const trimmed = trimDiffToHunks(stripTrailingNewlines(res.stdout), limit);
  return {
    diff: trimmed.kept,
    truncated: String(trimmed.shown < trimmed.total),
    hunksShown: String(trimmed.shown),
    hunksTotal: String(trimmed.total),
    diffBytesTotal: String(trimmed.totalBytes),
    diffBytesLimit: String(limit),
    from,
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
  return stripTrailingNewlines((await deps.readText(file)) ?? "");
}

/**
 * Preserve existing line endings and terminate the last line before appending a
 * new rule.
 */
async function addRuleLine(deps: DirectDeps, file: string, line: string, what: string): Promise<void> {
  const current = (await deps.readText(file)) ?? "";
  if (current.split(/\r?\n/).includes(line)) return;
  const eol = current.includes("\r\n") ? "\r\n" : "\n";
  const base = current === "" || current.endsWith("\n") ? current : current + eol;
  if (!(await deps.writeText(file, `${base}${line}${eol}`))) throw fail("GIT_FAILED", `Could not write ${what}.`);
}

/** Drop every line that is exactly one of `lines`; every other line stays as it is, ending included. */
async function removeRuleLines(deps: DirectDeps, file: string, lines: readonly string[], what: string): Promise<void> {
  const current = await deps.readText(file);
  if (current === null) return;
  const kept = current.split(/(?<=\n)/).filter((l) => !lines.includes(l.replace(/\r?\n$/, "")));
  const next = kept.join("");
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
async function stageAllExceptProtected(deps: DirectDeps, protectedPaths: readonly string[]): Promise<ExecResult> {
  const added = await git(deps, ["add", "-A", "--", ".", ...protectedPaths.map((p) => `:(exclude)${p}`)]);
  const runtime = deps.runtimeInRepo;
  if (added.code !== 0 || !validRelPath(runtime)) return added;
  if (protectedPaths.some((p) => isUnder(runtime, p) || isUnder(p, runtime))) return added;
  if ((await git(deps, ["ls-files", "-z", "--", runtime])).stdout === "") return added;
  const dropped = await git(deps, ["rm", "-r", "-q", "--cached", "--ignore-unmatch", "--", runtime]);
  return dropped.code === 0 ? added : dropped;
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

async function actionCommit(req: BridgeRequest, deps: DirectDeps): Promise<Record<string, string>> {
  const protectedPaths = protectedPathsOf(req);
  await requireIdentity(deps);
  const message = messageOf(req);
  if (message === "" || message.length > 1000) {
    throw fail("BAD_REQUEST", "Commit message missing or longer than 1000 characters.");
  }
  await safetyGate(deps, protectedPaths);
  const staged = await stageAllExceptProtected(deps, protectedPaths);
  if (staged.code !== 0) throw fail("GIT_FAILED", "git add failed.", staged);
  // Again, after staging: what counts is what is in the index now.
  await safetyGate(deps, protectedPaths);
  let committed = false;
  let newHead = "";
  let commitOutput = "";
  if (await stagedChangesExist(deps)) {
    const res = await git(deps, ["commit", "-m", message]);
    if (res.code !== 0) throw fail("GIT_FAILED", "git commit failed.", res);
    committed = true;
    commitOutput = stripTrailingNewlines(res.stdout);
    newHead = await out(deps, ["rev-parse", "HEAD"]);
  }
  return { ...(await collectStatusFields(deps)), committed: String(committed), newHead, commitOutput };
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
  const res = await gitNet(deps, ["push", "-u", "origin", branch], req.timeoutSeconds);
  if (res.code !== 0) throw fail("GIT_FAILED", "git push failed.", res);
  const pushOutput = redact(stripTrailingNewlines(res.stdout) + stripTrailingNewlines(res.stderr));
  return { ...(await collectStatusFields(deps)), pushOutput };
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

  if ((await aheadBehind(deps)).behind > 0) {
    // Commit first only if local edits would block the incoming merge. Always
    // committing first can create a merge commit on every sync.
    const blocker = await pullWouldBeBlockedBy(deps);
    if (blocker !== null) {
      const staged = await stageAllExceptProtected(deps, protectedPaths);
      if (staged.code !== 0) throw fail("GIT_FAILED", "git add failed before the merge.", staged);
      await safetyGate(deps, protectedPaths);
      if (await stagedChangesExist(deps)) {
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

  const staged = await stageAllExceptProtected(deps, protectedPaths);
  if (staged.code !== 0) throw fail("GIT_FAILED", "git add failed during sync.", staged);
  await safetyGate(deps, protectedPaths);
  steps.push("staged");

  let committed = false;
  if (await stagedChangesExist(deps)) {
    const res = await git(deps, ["commit", "-m", message]);
    if (res.code !== 0) throw fail("GIT_FAILED", "git commit failed during sync.", res);
    committed = true;
    steps.push("committed");
  }

  let pushed = false;
  if (committed || (await aheadBehind(deps)).ahead > 0) {
    const branch = await currentBranch(deps);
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

/** A command that talks to the remote: the found login, no prompt, a hard time limit. */
async function gitNet(deps: DirectDeps, args: readonly string[], timeoutSeconds: number): Promise<ExecResult> {
  const login = await deps.login();
  return deps.exec(
    deps.gitPath,
    ["-c", "core.quotePath=false", "-c", "core.pager=cat", ...NO_ASKPASS_ARGS, ...helperArgs(login), ...args],
    { cwd: deps.repoDir, env: silentEnv(false), timeoutMs: Math.max(1, timeoutSeconds) * 1000 }
  );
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

  const gitignoreList = stripTrailingNewlines((await deps.readText(deps.resolve(deps.repoDir, ".gitignore"))) ?? "");
  const excludeList = excludePath === "" ? "" : stripTrailingNewlines((await deps.readText(excludePath)) ?? "");
  const shallow = shallowPath !== "" && (await deps.kindOf(shallowPath)) === "file";
  const rescueBranches = await out(deps, ["for-each-ref", "--format=%(refname:short)", "refs/heads/ngb-rescue-*"]);

  return {
    branchInfo,
    vaultInRepo: deps.vaultInRepo,
    // A repository kept in a folder below the vault is an Android pairing
    // arrangement. On a desktop the repository is found by walking up from
    // the vault, so it is never below it.
    repoInVault: "",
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
