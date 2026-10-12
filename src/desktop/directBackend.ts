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
export const DIRECT_ACTIONS: ReadonlySet<string> = new Set(["ping", "status", "fetch"]);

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
  constructor(
    readonly info: BridgeErrorInfo,
    readonly exitCode = 1
  ) {
    super(info.message);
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
      data: {},
      error: err.info,
    };
  }
}

async function dispatch(req: BridgeRequest, deps: DirectDeps): Promise<Record<string, string>> {
  if (!DIRECT_ACTIONS.has(req.action)) {
    throw fail(
      "UNSUPPORTED",
      `'${req.action}' is not available on this computer yet. It works on Android; on a desktop this plugin can so far show the repository's state and fetch.`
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
  return collectStatusFields(deps);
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
