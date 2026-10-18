import { PROTOCOL_VERSION, RUNNER_SHIPPED_VERSION } from "../constants";
import { redactRemoteUrl } from "../git/remoteUrl";
import { redact } from "../ops/OperationLog";
import type { BridgeErrorInfo, BridgeRequest, BridgeResult } from "../types";
import { stripTrailingNewlines, type Exec, type ExecResult } from "./gitExec";
import { helperArgs, silentEnv, type LoginSource } from "./loginProbe";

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
]);

export interface DirectDeps {
  exec: Exec;
  gitPath: string;
  /** The repository's top folder, absolute. Empty when the vault is not in a repository. */
  repoDir: string;
  /** Where the vault sits below `repoDir`, forward slashes, empty when they are the same folder. */
  vaultInRepo: string;
  /** The login source to run network commands with; null leaves git to its configuration. */
  login: () => Promise<LoginSource | null>;
  /** Whether a login is known to work: true, false, or null for "not asked yet". */
  loginKnown: () => boolean | null;
  readText: (absolutePath: string) => Promise<string | null>;
  kindOf: (absolutePath: string) => Promise<"file" | "dir" | "none">;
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
      data: err.data,
      error: err.info,
    };
  }
}

async function dispatch(req: BridgeRequest, deps: DirectDeps): Promise<Record<string, string>> {
  if (!DIRECT_ACTIONS.has(req.action)) {
    throw fail(
      "UNSUPPORTED",
      `'${req.action}' is not available on this computer yet. It works on Android; on a desktop this plugin can so far show the repository's state and fetch, pull, commit, push and sync.`
    );
  }
  if (req.action === "ping") {
    return { pong: "pong", runnerVersion: String(RUNNER_SHIPPED_VERSION), profileId: "" };
  }
  if (deps.repoDir === "") {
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
  return collectStatusFields(deps);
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

/** Stage everything except the protected paths, which this plugin never stages. */
function stageAllExceptProtected(deps: DirectDeps, protectedPaths: readonly string[]): Promise<ExecResult> {
  return git(deps, ["add", "-A", "--", ".", ...protectedPaths.map((p) => `:(exclude)${p}`)]);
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
    ["-c", "core.quotePath=false", "-c", "core.pager=cat", ...helperArgs(login), ...args],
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
