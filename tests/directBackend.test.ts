import { execFile, execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { RUNNER_SHIPPED_VERSION } from "../src/constants";
import { parseRepoLog } from "../src/git/historyParsers";
import { parseBranchList } from "../src/git/branches";
import {
  DIRECT_ACTIONS,
  excludeFromOuterRepo,
  excludeRuntimeDir,
  explainPromisorFailure,
  lockingGitCommand,
  patchPaths,
  runDirect,
  secretInAddress,
  STATUS_FIELDS,
  trimDiffToHunks,
  validBranchName,
  validCommitish,
  validIgnorePattern,
  validRemoteUrl,
  validRelPath,
  type DirectDeps,
} from "../src/desktop/directBackend";
import type { Exec } from "../src/desktop/gitExec";
import { buildHunkPatch } from "../src/git/hunkPatch";
import { parseStatusPorcelainV2 } from "../src/git/parsers";
import { parseUnifiedDiff } from "../src/git/unifiedDiff";
import type { BridgeAction, BridgeRequest } from "../src/types";

function req(action: string, args: Record<string, unknown> = {}): BridgeRequest {
  return {
    protocolVersion: 1,
    id: "r-20261208T101500Z-test01",
    token: "",
    action: action as BridgeAction,
    createdAt: "2026-12-08T10:15:00.000Z",
    timeoutSeconds: 60,
    args,
  };
}

const realExec: Exec = (file, args, opts = {}) =>
  new Promise((done) => {
    const child = execFile(
      file,
      [...args],
      {
        cwd: opts.cwd,
        env: { ...process.env, ...(opts.env ?? {}) },
        encoding: opts.stdoutBase64 ? "buffer" : "utf8",
        maxBuffer: 64 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        const code = error === null ? 0 : typeof error.code === "number" ? error.code : -1;
        done({
          code,
          stdout: typeof stdout === "string" ? stdout : stdout.toString(opts.stdoutBase64 ? "base64" : "utf8"),
          stderr: typeof stderr === "string" ? stderr : stderr.toString("utf8"),
        });
      }
    );
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(opts.stdin ?? "");
  });

function deps(over: Partial<DirectDeps> = {}): DirectDeps {
  return {
    exec: async () => ({ code: 1, stdout: "", stderr: "" }),
    gitPath: "git",
    repoDir: "",
    vaultInRepo: "",
    runtimeInRepo: "",
    vaultDir: "",
    runtimeDir: "",
    rename: async (from, to) => {
      try {
        renameSync(from, to);
        return true;
      } catch {
        return false;
      }
    },
    removeTree: async (p) => rmSync(p, { recursive: true, force: true }),
    pruneEmptyFolders: async (top) => {
      const prune = (dir: string): void => {
        for (const name of readdirSync(dir)) if (statSync(join(dir, name)).isDirectory()) prune(join(dir, name));
        try {
          rmdirSync(dir);
        } catch {
          /* not empty */
        }
      };
      if (existsSync(top)) prune(top);
    },
    listFiles: async (dir) => {
      try {
        return readdirSync(dir)
          .map((name) => ({ name, st: statSync(join(dir, name)) }))
          .filter((f) => f.st.isFile())
          .map((f) => ({ name: f.name, size: f.st.size, mtimeMs: f.st.mtimeMs }));
      } catch {
        return [];
      }
    },
    login: async () => null,
    loginKnown: () => null,
    readText: async (p) => {
      try {
        return readFileSync(p, "utf8");
      } catch {
        return null;
      }
    },
    kindOf: async (p) => {
      try {
        const st = statSync(p);
        return st.isDirectory() ? "dir" : st.isFile() ? "file" : "none";
      } catch {
        return "none";
      }
    },
    removeFile: async (p) => rmSync(p, { force: true }),
    writeText: async (p, content) => {
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, content);
      return true;
    },
    resolve: (base, p) => resolve(base, p),
    now: () => new Date("2026-12-08T10:15:01.000Z"),
    ...over,
  };
}

describe("the contract with the runner", () => {
  it("reports exactly the status fields the runner reports, in the same order", () => {
    const runner = readFileSync("native-git-bridge/termux/native-git-bridge-runner.sh", "utf8");
    const start = runner.indexOf("collect_status_fields() {");
    const block = runner.slice(start, runner.indexOf("\naction_status()", start));
    const call = block.slice(block.lastIndexOf("DATA=$(obj_from_fields"));
    const names = [...call.matchAll(/^\s+([A-Za-z]+) "/gm)].map((m) => m[1]);
    expect(names.length).toBeGreaterThan(10);
    expect([...STATUS_FIELDS]).toEqual(names);
  });

  it("answers ping the way the runner does", async () => {
    const res = await runDirect(req("ping"), deps());
    expect(res).toMatchObject({ ok: true, exitCode: 0, action: "ping", runnerVersion: RUNNER_SHIPPED_VERSION });
    expect(res.data).toEqual({ pong: "pong", runnerVersion: String(RUNNER_SHIPPED_VERSION), profileId: "" });
  });
});

describe("the desktop answers what the runner answers", () => {
  it("has every action of the runner except the one that manages Termux's own credential file", () => {
    const runner = readFileSync("native-git-bridge/termux/native-git-bridge-runner.sh", "utf8");
    const answered = [...runner.matchAll(/^\s+([a-z][a-z-]+)\)\s+action_/gm)].map((m) => m[1]!);
    expect(answered.length).toBeGreaterThan(50);
    expect(answered.filter((a) => !DIRECT_ACTIONS.has(a))).toEqual(["cred-helper-local-reset"]);
    expect([...DIRECT_ACTIONS].filter((a) => !answered.includes(a))).toEqual([]);
  });
});

describe("what the desktop does not do yet", () => {
  it("refuses every action outside its list without running anything", async () => {
    let ran = 0;
    const d = deps({
      repoDir: "/repo",
      exec: async () => {
        ran++;
        return { code: 0, stdout: "", stderr: "" };
      },
    });
    for (const action of ["cred-helper-local-reset", "pair-claim", "no-such-action"]) {
      expect(DIRECT_ACTIONS.has(action)).toBe(false);
      const res = await runDirect(req(action), d);
      expect(res.ok).toBe(false);
      expect(res.error?.code).toBe("UNSUPPORTED");
    }
    expect(ran).toBe(0);
  });

  it("says so when the vault is not inside a repository", async () => {
    const res = await runDirect(req("status"), deps({ repoDir: "" }));
    expect(res.error?.code).toBe("REPO_MISSING");
    expect(res.error?.message).toContain("not inside a Git repository");
  });

  it("repeats git's own fix when it refuses the folder over its owner", async () => {
    const said =
      "fatal: detected dubious ownership in repository at 'C:/vault'\n\tgit config --global --add safe.directory C:/vault";
    const res = await runDirect(req("status"), deps({ repoDir: "", repoProblem: said }));
    expect(res.error?.code).toBe("REPO_MISSING");
    expect(res.error?.message).toContain("belongs to another account");
    expect(res.error?.stderr).toContain("safe.directory C:/vault");
  });
});

describe("fetch", () => {
  it("runs git with the found login and keeps a token out of the error it reports", async () => {
    const calls: string[][] = [];
    const d = deps({
      repoDir: "/repo",
      login: async () => ({ id: "osxkeychain", label: "", helper: "osxkeychain" }),
      exec: async (_f, args) => {
        calls.push([...args]);
        return {
          code: 128,
          stdout: "",
          stderr: "fatal: unable to access 'https://ghp_abcdefgh12345678@github.com/u/r.git/'\n",
        };
      },
    });
    const res = await runDirect(req("fetch"), d);
    expect(calls[0]).toEqual([
      "-c", "core.quotePath=false", "-c", "core.pager=cat",
      "-c", "fetch.unpackLimit=1",
      "-c", "core.askPass=",
      "-c", "credential.helper=", "-c", "credential.helper=osxkeychain",
      "fetch", "--progress", "--prune",
    ]);
    expect(res.error?.code).toBe("GIT_FAILED");
    expect(res.error?.stderr).not.toContain("ghp_abcdefgh12345678");
  });

  it("limits a transfer by silence, writes its progress where the panel reads it, and leaves other commands alone", async () => {
    const seen: { args: string[]; idle?: number; total?: number }[] = [];
    const written = new Map<string, string>();
    let clock = Date.parse("2026-12-16T10:00:00Z");
    const d = deps({
      repoDir: "/repo",
      runtimeDir: "/vault/.obsidian/plugins/native-git-bridge/runtime",
      now: () => new Date(clock),
      writeText: async (p, content) => {
        written.set(p, content);
        return true;
      },
      exec: async (_f, args, opts = {}) => {
        seen.push({ args: [...args], idle: opts.idleTimeoutMs, total: opts.timeoutMs });
        if (args.includes("fetch")) {
          opts.onStderr?.("From https://ghp_abcdefgh12345678@github.com/u/r\nReceiving objects:  10%\rReceiving objects:  55%");
          // The first write finishes before the next piece arrives, as on a real transfer.
          await new Promise((r) => setTimeout(r, 0));
          clock += 2000;
          // As git sends it: each step ends with the carriage return.
          opts.onStderr?.("\rReceiving objects:  90%\r");
          return { code: 0, stdout: "", stderr: "Receiving objects:  10%\rReceiving objects: 100%\n" };
        }
        return { code: 0, stdout: "", stderr: "" };
      },
    });
    await runDirect(req("fetch"), d);
    const fetch = seen.find((c) => c.args.includes("fetch"))!;
    expect(fetch.idle).toBe(60_000);
    expect(fetch.total).toBe(3_600_000);
    const file = "/vault/.obsidian/plugins/native-git-bridge/runtime/progress/r-20261208T101500Z-test01.txt";
    expect(written.get(file)).toContain("Receiving objects:  90%");
    expect(written.get(file)).not.toContain("10%");
    expect(written.get(file)).not.toContain("ghp_abcdefgh12345678");
    // Every other command of the same request keeps a plain limit or none.
    for (const c of seen) if (!c.args.includes("fetch")) expect(c.idle).toBeUndefined();
  });
});

// A real repository and the real git, because the fields are only worth
// something if the plugin's own parsers accept what git actually prints.
const haveGit = (() => {
  try {
    execFileSync("git", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

describe.skipIf(!haveGit)("status against a real repository", { timeout: 60_000 }, () => {
  const root = mkdtempSync(join(tmpdir(), "ngb-direct-"));
  const repo = join(root, "repo");
  const g = (...args: string[]): string =>
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", ...args], {
      cwd: repo,
      encoding: "utf8",
    });
  mkdirSync(repo);
  g("init", "-q", "-b", "main");
  writeFileSync(join(repo, "kept.md"), "one\n");
  writeFileSync(join(repo, ".gitignore"), "ignored.txt\n");
  g("add", ".");
  g("commit", "-q", "-m", "first note");
  g("remote", "add", "origin", "https://user:secret@example.com/u/r.git");
  writeFileSync(join(repo, "kept.md"), "one\ntwo\n");
  mkdirSync(join(repo, "new folder"));
  writeFileSync(join(repo, "new folder", "Нотатка.md"), "x\n");
  writeFileSync(join(repo, "new folder", "b.md"), "y\n");

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("fills every field and the porcelain parses as the panel expects", async () => {
    const res = await runDirect(req("status"), deps({ exec: realExec, repoDir: repo, vaultInRepo: "notes" }));
    expect(res.ok).toBe(true);
    const data = res.data!;
    expect(Object.keys(data)).toEqual([...STATUS_FIELDS]);
    for (const v of Object.values(data)) expect(typeof v).toBe("string");

    const status = parseStatusPorcelainV2(data["branchInfo"]!);
    expect(status.branch).toBe("main");
    expect(status.unstaged.map((e) => e.path)).toEqual(["kept.md"]);
    expect(status.untracked).toEqual(["new folder/"]);

    expect(data["untrackedChildren"]!.split("\n").sort()).toEqual(["new folder/b.md", "new folder/Нотатка.md"].sort());
    expect(data["vaultInRepo"]).toBe("notes");
    expect(data["repoInVault"]).toBe("");
    expect(data["gitignoreList"]).toBe("ignored.txt");
    expect(data["shallow"]).toBe("false");
    expect(data["mergeInProgress"]).toBe("false");
    expect(data["rebaseInProgress"]).toBe("false");
    expect(data["skipWorktreeCount"]).toBe("0");
    expect(data["lastCommit"]).toMatch(/^[0-9a-f]{40}\t\S+\tfirst note$/);
    expect(data["remoteUrl"]).not.toContain("secret");
    expect(data["remoteUrl"]).toContain("example.com/u/r.git");
  });

  it("reports an unfinished merge with git's own message", async () => {
    g("checkout", "-q", "--", "kept.md");
    g("checkout", "-q", "-b", "side");
    writeFileSync(join(repo, "kept.md"), "side\n");
    g("commit", "-q", "-am", "side change");
    g("checkout", "-q", "main");
    writeFileSync(join(repo, "kept.md"), "main\n");
    g("commit", "-q", "-am", "main change");
    try {
      g("merge", "side");
    } catch {
      /* the conflict is the point */
    }
    const res = await runDirect(req("status"), deps({ exec: realExec, repoDir: repo }));
    expect(res.data!["mergeInProgress"]).toBe("true");
    expect(res.data!["mergeMsg"]).toContain("Merge branch 'side'");
    expect(parseStatusPorcelainV2(res.data!["branchInfo"]!).conflicted.map((e) => e.path)).toEqual(["kept.md"]);
  });
});

describe("validRelPath", () => {
  it("accepts ordinary paths inside the repository", () => {
    for (const p of ["a.md", "Notes/b.md", "Private/Hidden", "з пробілом/Нотатка.md", ".obsidian/app.json"]) {
      expect(validRelPath(p)).toBe(true);
    }
  });

  it("refuses everything that could mean something else to git or leave the repository", () => {
    for (const p of ["", "/abs", "../up", "a/../b", "a\\b", "~home", ":/", ":(exclude)x", ".git", "a/.GIT/config", "a\nb"]) {
      expect(validRelPath(p)).toBe(false);
    }
  });
});

// Two clones and a bare remote on disk: the mutating actions are worth
// testing only against what git really does with them.
describe.skipIf(!haveGit)("pull, commit, push and sync against a real remote", { timeout: 60_000 }, () => {
  const root = mkdtempSync(join(tmpdir(), "ngb-direct-remote-"));
  const remote = join(root, "remote.git");
  const here = join(root, "here");
  const other = join(root, "other");
  const run = (cwd: string, ...args: string[]): string =>
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", ...args], { cwd, encoding: "utf8" });
  const d = (over: Partial<DirectDeps> = {}): DirectDeps => deps({ exec: realExec, repoDir: here, ...over });
  const protectedPaths = ["Private"];

  mkdirSync(remote);
  run(remote, "init", "-q", "--bare", "-b", "main");
  run(root, "clone", "-q", remote, "here");
  for (const dir of [here, other]) {
    if (dir === other) run(root, "clone", "-q", remote, "other");
    run(dir, "config", "user.name", "T");
    run(dir, "config", "user.email", "t@example.com");
    if (dir === here) {
      mkdirSync(join(here, "Private"));
      writeFileSync(join(here, "Private", "secret.md"), "s\n");
      writeFileSync(join(here, "note.md"), "one\n");
      run(here, "add", ".");
      run(here, "commit", "-q", "-m", "initial");
      run(here, "push", "-q", "-u", "origin", "main");
    }
  }
  const remoteHead = (): string => run(remote, "rev-parse", "main").trim();
  const localHead = (): string => run(here, "rev-parse", "HEAD").trim();

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("commit records the work and says so; a second one has nothing to do", async () => {
    writeFileSync(join(here, "note.md"), "one\ntwo\n");
    const res = await runDirect(req("commit", { protectedPaths, message: "edit note" }), d());
    expect(res.ok).toBe(true);
    expect(res.data).toMatchObject({ committed: "true", newHead: localHead() });
    expect(run(here, "log", "-1", "--format=%s").trim()).toBe("edit note");
    const again = await runDirect(req("commit", { protectedPaths, message: "nothing" }), d());
    expect(again.data).toMatchObject({ committed: "false", newHead: "" });
  });

  it("push-check asks the remote and sends nothing", async () => {
    const before = remoteHead();
    const res = await runDirect(req("push-check"), d());
    expect(res.data).toEqual({ pushCheck: "ok", pushCheckError: "" });
    expect(remoteHead()).toBe(before);
    expect(localHead()).not.toBe(before);
  });

  it("push sends the commit", async () => {
    const res = await runDirect(req("push", { protectedPaths }), d());
    expect(res.ok).toBe(true);
    expect(remoteHead()).toBe(localHead());
  });

  it("commit refuses a message it was not given and a protected path that is not one", async () => {
    expect((await runDirect(req("commit", { protectedPaths, message: "" }), d())).error?.code).toBe("BAD_REQUEST");
    expect((await runDirect(req("commit", { protectedPaths: ["../x"], message: "m" }), d())).error?.code).toBe("BAD_REQUEST");
  });

  it("the gate blocks a commit over a change under a protected path, and commits nothing", async () => {
    const before = localHead();
    writeFileSync(join(here, "Private", "secret.md"), "changed\n");
    writeFileSync(join(here, "note.md"), "one\ntwo\nthree\n");
    for (const action of ["commit", "sync", "push"]) {
      const res = await runDirect(req(action, { protectedPaths, message: "m" }), d());
      expect(res.error?.code).toBe("SAFETY_BLOCKED");
      expect(res.error?.message).toContain("No commit or push was performed");
      expect(res.data?.["statusProtected"]).toContain("Private/secret.md");
      // A failure carries the state as it is now, so the panel is never stale.
      expect(parseStatusPorcelainV2(res.data!["branchInfo"]!).unstaged.map((e) => e.path).sort()).toEqual([
        "Private/secret.md",
        "note.md",
      ]);
    }
    expect(localHead()).toBe(before);
    run(here, "checkout", "-q", "--", "Private/secret.md");
  });

  it("sync merges what the remote has, commits what is here and pushes both", async () => {
    run(other, "pull", "-q");
    writeFileSync(join(other, "from-other.md"), "o\n");
    run(other, "add", ".");
    run(other, "commit", "-q", "-m", "other: add file");
    run(other, "push", "-q");
    const res = await runDirect(req("sync", { protectedPaths, message: "sync here" }), d());
    expect(res.ok).toBe(true);
    expect(res.data).toMatchObject({ committed: "true", pushed: "true" });
    expect(res.data!["steps"]!.split(",")).toEqual(
      expect.arrayContaining(["repo-verified", "safety-preflight-ok", "fetched", "merged", "staged", "committed", "pushed"])
    );
    expect(remoteHead()).toBe(localHead());
    expect(run(here, "ls-files").split("\n")).toContain("from-other.md");
    expect(parseStatusPorcelainV2(res.data!["branchInfo"]!)).toMatchObject({ ahead: 0, behind: 0 });
  });

  it("sync with nothing to do commits and pushes nothing", async () => {
    const res = await runDirect(req("sync", { protectedPaths, message: "m" }), d());
    expect(res.data).toMatchObject({ committed: "false", pushed: "false" });
  });

  it("a commit over the size limits is held back, with the files left staged", async () => {
    const before = localHead();
    writeFileSync(join(here, "bulk.bin"), Buffer.alloc(3000, 7));
    writeFileSync(join(here, "small.md"), "tiny\n");
    // One byte over the limit for a single file.
    const held = await runDirect(req("commit", { protectedPaths, message: "bulk", largeFileBytes: 2999 }), d());
    expect(held.ok).toBe(false);
    expect(held.error?.code).toBe("LARGE_COMMIT");
    expect(held.data).toMatchObject({
      largestPath: "bulk.bin",
      largestBytes: "3000",
      stagedBytes: "3005",
      stagedFiles: "2",
    });
    expect(localHead()).toBe(before);
    expect(run(here, "diff", "--cached", "--name-only").trim().split("\n").sort()).toEqual(["bulk.bin", "small.md"]);
    // The limit on the total alone stops a sync the same way, before anything is sent.
    const sync = await runDirect(req("sync", { protectedPaths, message: "bulk", largeTotalBytes: 3004 }), d());
    expect(sync.error?.code).toBe("LARGE_COMMIT");
    expect(localHead()).toBe(before);
    expect(remoteHead()).toBe(before);
  });

  it("a commit exactly at the limits goes through, and so does a larger one the user agreed to", async () => {
    const atLimit = await runDirect(
      req("commit", { protectedPaths, message: "bulk", largeFileBytes: 3000, largeTotalBytes: 3005 }),
      d()
    );
    expect(atLimit.data).toMatchObject({ committed: "true" });
    writeFileSync(join(here, "bulk.bin"), Buffer.alloc(5000, 9));
    const agreed = await runDirect(
      req("sync", { protectedPaths, message: "bulk again", largeFileBytes: 10, allowLarge: true }),
      d()
    );
    expect(agreed.ok).toBe(true);
    expect(agreed.data).toMatchObject({ committed: "true", pushed: "true" });
    expect(remoteHead()).toBe(localHead());
  });

  it("sync commits first when the merge would otherwise be refused over a local edit", async () => {
    run(other, "pull", "-q");
    writeFileSync(join(other, "note.md"), "one\ntwo\nthree\nother\n");
    run(other, "commit", "-q", "-am", "other: bottom");
    run(other, "push", "-q");
    writeFileSync(join(here, "note.md"), "here\none\ntwo\nthree\n");
    const res = await runDirect(req("sync", { protectedPaths, message: "sync here" }), d());
    expect(res.ok).toBe(true);
    expect(res.data!["steps"]).toContain("committed-before-merge");
    expect(readFileSync(join(here, "note.md"), "utf8").replace(/\r\n/g, "\n")).toBe("here\none\ntwo\nthree\nother\n");
    expect(remoteHead()).toBe(localHead());
  });

  it("stops at a conflict, names the file and pushes nothing", async () => {
    run(other, "pull", "-q");
    writeFileSync(join(other, "note.md"), "OTHER\n");
    run(other, "commit", "-q", "-am", "other: rewrite");
    run(other, "push", "-q");
    const remoteBefore = remoteHead();
    writeFileSync(join(here, "note.md"), "HERE\n");
    const res = await runDirect(req("sync", { protectedPaths, message: "sync here" }), d());
    expect(res.error?.code).toBe("CONFLICT");
    expect(res.data?.["conflicts"]).toBe("note.md");
    expect(res.data?.["mergeInProgress"]).toBe("true");
    expect(parseStatusPorcelainV2(res.data!["branchInfo"]!).conflicted.map((e) => e.path)).toEqual(["note.md"]);
    expect(remoteHead()).toBe(remoteBefore);
    // While the merge is unfinished, a pull refuses to start another.
    const pull = await runDirect(req("pull", { protectedPaths }), d());
    expect(pull.error?.code).toBe("CONFLICT");
    run(here, "merge", "--abort");
    run(here, "reset", "-q", "--hard", "origin/main");
  });

  it("pull brings the remote's work in", async () => {
    writeFileSync(join(other, "second.md"), "2\n");
    run(other, "add", ".");
    run(other, "commit", "-q", "-m", "other: second");
    run(other, "push", "-q");
    const res = await runDirect(req("pull", { protectedPaths }), d());
    expect(res.ok).toBe(true);
    expect(localHead()).toBe(remoteHead());
  });

  it("refuses to commit without an identity, and to push from a detached HEAD", async () => {
    run(here, "config", "--unset", "user.email");
    // The machine running the tests may have a global identity; the check is
    // about keys in any scope, so only assert when there is none.
    const scoped = run(here, "config", "--name-only", "--get-regexp", "^user\\.(name|email)$").trim().split("\n");
    if (new Set(scoped).size < 2) {
      const res = await runDirect(req("commit", { protectedPaths, message: "m" }), d());
      expect(res.error?.message).toContain("No git identity");
    }
    run(here, "config", "user.email", "t@example.com");
    run(here, "checkout", "-q", "--detach");
    expect((await runDirect(req("push", { protectedPaths }), d())).error?.message).toContain("Detached HEAD");
    expect((await runDirect(req("push-check"), d())).data).toEqual({ pushCheck: "no-branch", pushCheckError: "" });
    run(here, "checkout", "-q", "main");
  });

  it("push-check reports a remote that cannot be reached as data, with git's words", async () => {
    const url = run(here, "remote", "get-url", "origin").trim();
    run(here, "remote", "set-url", "origin", join(root, "no-such-remote.git"));
    const res = await runDirect(req("push-check"), d());
    expect(res.ok).toBe(true);
    expect(res.data!["pushCheck"]).toBe("failed");
    expect(res.data!["pushCheckError"]).not.toBe("");
    run(here, "remote", "set-url", "origin", url);
  });
});
describe("validCommitish", () => {
  it("takes HEAD or a hash, with one trailing caret at most", () => {
    for (const c of ["HEAD", "HEAD^", "abcd", "0123456789abcdef0123456789abcdef01234567", "a1b2c3d^"]) {
      expect(validCommitish(c)).toBe(true);
    }
    for (const c of ["", "main", "HEAD~2", "HEAD^^", "abc", "a..b", "--all", "HEAD:file", "abcd -x"]) {
      expect(validCommitish(c)).toBe(false);
    }
  });
});

describe("trimDiffToHunks", () => {
  const diff = ["diff --git a/f b/f", "--- a/f", "+++ b/f", "@@ -1 +1 @@", "-a", "+b", "@@ -9 +9 @@", "-x", "+їжак"].join("\n");

  it("keeps everything that fits and counts bytes, not characters", () => {
    const all = trimDiffToHunks(diff, 100000);
    expect(all).toMatchObject({ kept: diff, shown: 2, total: 2 });
    expect(all.totalBytes).toBe(new TextEncoder().encode(diff).length + 1);
  });

  it("cuts between hunks, never inside one", () => {
    const first = trimDiffToHunks(diff, new TextEncoder().encode(diff).length - 2);
    expect(first.shown).toBe(1);
    expect(first.total).toBe(2);
    expect(first.kept.endsWith("+b")).toBe(true);
    const none = trimDiffToHunks(diff, 10);
    expect(none.shown).toBe(0);
    expect(none.kept).toBe("diff --git a/f b/f\n--- a/f\n+++ b/f");
  });

  it("keeps the carriage return that ends the last line of a CRLF file", () => {
    const crlfDiff = "--- a/f\n+++ b/f\n@@ -1 +1 @@\n-a\r\n+b\r\n";
    expect(trimDiffToHunks(crlfDiff.replace(/\n+$/, ""), 1000).kept.endsWith("+b\r")).toBe(true);
  });

  it("has nothing to say about an empty diff", () => {
    expect(trimDiffToHunks("", 100)).toEqual({ kept: "", shown: 0, total: 0, totalBytes: 0 });
  });
});

describe.skipIf(!haveGit)("staging, history, diffs and conflicts against a real repository", { timeout: 60_000 }, () => {
  const root = mkdtempSync(join(tmpdir(), "ngb-direct-panel-"));
  const repo = join(root, "repo");
  const g = (...args: string[]): string =>
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "core.autocrlf=false", ...args], {
      cwd: repo,
      encoding: "utf8",
    });
  const d = (): DirectDeps => deps({ exec: realExec, repoDir: repo });
  const protectedPaths = ["Notes/Private"];
  const statusOf = (data: Record<string, string> | undefined) => parseStatusPorcelainV2(data!["branchInfo"]!);
  const run = (action: string, args: Record<string, unknown> = {}) => runDirect(req(action, { protectedPaths, ...args }), d());

  mkdirSync(join(repo, "Notes", "Private"), { recursive: true });
  g("init", "-q", "-b", "main");
  g("config", "core.autocrlf", "false");
  writeFileSync(join(repo, "Notes", "a.md"), "one\ntwo\nthree\n");
  writeFileSync(join(repo, "Notes", "Private", "p.md"), "p\n");
  writeFileSync(join(repo, "bin.dat"), Buffer.from([0xff, 0xfe, 0x00, 0x80, 0x0a]));
  g("add", ".");
  g("commit", "-q", "-m", "first");
  const first = g("rev-parse", "HEAD").trim();
  writeFileSync(join(repo, "Notes", "a.md"), "one\nTWO\nthree\n");
  g("commit", "-q", "-am", "second: shout");
  const second = g("rev-parse", "HEAD").trim();

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("stages and unstages one file, and a folder without its protected part", async () => {
    writeFileSync(join(repo, "Notes", "a.md"), "one\nTWO\nthree\nfour\n");
    writeFileSync(join(repo, "Notes", "new.md"), "n\n");
    writeFileSync(join(repo, "Notes", "Private", "p.md"), "changed\n");

    let res = await run("stage-file", { path: "Notes/a.md" });
    expect(statusOf(res.data).staged.map((e) => e.path)).toEqual(["Notes/a.md"]);
    res = await run("unstage-file", { path: "Notes/a.md" });
    expect(statusOf(res.data).staged).toEqual([]);

    // "update" on the folder takes tracked changes only; "all" takes the new file too.
    res = await run("stage-file", { path: "Notes", mode: "update" });
    expect(statusOf(res.data).staged.map((e) => e.path)).toEqual(["Notes/a.md"]);
    res = await run("stage-file", { path: "Notes" });
    expect(statusOf(res.data).staged.map((e) => e.path).sort()).toEqual(["Notes/a.md", "Notes/new.md"]);
    // The protected file below the folder was never swept in.
    expect(statusOf(res.data).unstaged.map((e) => e.path)).toEqual(["Notes/Private/p.md"]);

    expect((await run("stage-file", { path: "Notes/Private/p.md" })).error?.code).toBe("SAFETY_BLOCKED");
    expect((await run("stage-file", { path: "../x" })).error?.code).toBe("BAD_REQUEST");
    expect((await run("stage-file", { path: "Notes", mode: "everything" })).error?.code).toBe("BAD_REQUEST");

    res = await run("unstage-all");
    expect(statusOf(res.data).staged).toEqual([]);
    g("checkout", "-q", "--", "Notes/Private/p.md");
    res = await run("stage-all");
    expect(statusOf(res.data).staged.map((e) => e.path).sort()).toEqual(["Notes/a.md", "Notes/new.md"]);
    await run("unstage-all");
  });

  it("stages past a protected path that an ignore rule also covers", async () => {
    const dir = join(root, "ignored-protected");
    mkdirSync(join(dir, "Notes", "Private"), { recursive: true });
    mkdirSync(join(dir, "Secret"), { recursive: true });
    const gi = (...args: string[]): string =>
      execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", ...args], { cwd: dir, encoding: "utf8" });
    gi("init", "-q", "-b", "main");
    gi("config", "core.autocrlf", "false");
    writeFileSync(join(dir, "Notes", "a.md"), "one\n");
    writeFileSync(join(dir, "Notes", "Private", "tracked.md"), "kept\n");
    gi("add", ".");
    gi("commit", "-q", "-m", "first");
    // Both protected paths are ignored as well: one holds a tracked file, the
    // other only untracked ones.
    writeFileSync(join(dir, ".gitignore"), "Notes/Private/\n");
    writeFileSync(join(dir, ".git", "info", "exclude"), "Secret/\n");
    writeFileSync(join(dir, "Notes", "Private", "tracked.md"), "changed\n");
    writeFileSync(join(dir, "Notes", "Private", "new.md"), "new\n");
    writeFileSync(join(dir, "Secret", "s.md"), "s\n");
    writeFileSync(join(dir, "Notes", "a.md"), "one\ntwo\n");
    // A name git would read as a pattern if the list were not taken literally.
    writeFileSync(join(dir, "Notes", "[x]odd.md"), "odd\n");
    const prot = ["Notes/Private", "Secret"];
    const at = (action: string, args: Record<string, unknown> = {}) =>
      runDirect(req(action, { protectedPaths: prot, ...args }), deps({ exec: realExec, repoDir: dir }));
    const staged = (): string[] => gi("diff", "--cached", "--name-only", "-z").split("\0").filter(Boolean).sort();

    // git itself refuses this add, which is what stopped the sync.
    expect(() => gi("add", "-A", "--", ".", ":(exclude)Notes/Private", ":(exclude)Secret")).toThrow();
    gi("reset", "-q");

    expect((await at("stage-file", { path: "Notes" })).error).toBeNull();
    expect(staged()).toEqual(["Notes/[x]odd.md", "Notes/a.md"]);
    gi("reset", "-q");

    // A changed tracked file under a protected path is the safety gate's to
    // refuse, so the whole-repository add is tried with that file as committed.
    expect((await at("stage-all")).error?.code).toBe("SAFETY_BLOCKED");
    writeFileSync(join(dir, "Notes", "Private", "tracked.md"), "kept\n");
    expect((await at("stage-all")).error).toBeNull();
    expect(staged()).toEqual([".gitignore", "Notes/[x]odd.md", "Notes/a.md"]);
  });

  it("diffs a staged file in a repository that has no commit yet", async () => {
    const fresh = join(root, "fresh");
    mkdirSync(fresh, { recursive: true });
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: fresh });
    execFileSync("git", ["config", "core.autocrlf", "false"], { cwd: fresh });
    writeFileSync(join(fresh, "new.md"), "first line\n");
    execFileSync("git", ["add", "new.md"], { cwd: fresh });
    const at = (args: Record<string, unknown>) =>
      runDirect(req("diff-file", { protectedPaths: [], ...args }), deps({ exec: realExec, repoDir: fresh }));

    let res = await at({ path: "new.md", from: "HEAD", to: "INDEX" });
    expect(res.error).toBeNull();
    expect(res.data).toMatchObject({ from: "HEAD", to: "INDEX" });
    expect(res.data!["diff"]).toContain("+first line");

    writeFileSync(join(fresh, "new.md"), "first line\nsecond line\n");
    res = await at({ path: "new.md", from: "HEAD", to: "WORKTREE" });
    expect(res.data!["diff"]).toContain("+second line");
  });

  it("stage-all stops at the gate when a protected path has a change", async () => {
    writeFileSync(join(repo, "Notes", "Private", "p.md"), "changed\n");
    const res = await run("stage-all");
    expect(res.error?.code).toBe("SAFETY_BLOCKED");
    g("checkout", "-q", "--", "Notes/Private/p.md");
  });

  it("diffs the index against the work tree, HEAD against the index, and two commits", async () => {
    let res = await run("diff-file", { path: "Notes/a.md", from: "INDEX" });
    expect(res.data).toMatchObject({ truncated: "false", hunksShown: "1", hunksTotal: "1", from: "INDEX", to: "WORKTREE" });
    expect(res.data!["diff"]).toContain("+four");

    await run("stage-file", { path: "Notes/a.md" });
    expect((await run("diff-file", { path: "Notes/a.md", from: "INDEX" })).data!["diff"]).toBe("");
    res = await run("diff-file", { path: "Notes/a.md", from: "HEAD", to: "INDEX" });
    expect(res.data!["diff"]).toContain("+four");
    await run("unstage-file", { path: "Notes/a.md" });

    res = await run("diff-file", { path: "Notes/a.md", from: `${second}^`, to: second });
    expect(res.data!["diff"]).toContain("-two");
    expect(res.data!["diff"]).toContain("+TWO");

    res = await run("diff-file", { path: "Notes/a.md", from: "INDEX", maxBytes: 10 });
    expect(res.data).toMatchObject({ truncated: "true", hunksShown: "0", hunksTotal: "1", diffBytesLimit: "10" });

    expect((await run("diff-file", { path: "Notes/a.md", from: "main" })).error?.code).toBe("BAD_REQUEST");
    expect((await run("diff-file", { path: "Notes/a.md", from: "INDEX", to: "HEAD" })).error?.code).toBe("BAD_REQUEST");
  });

  it("reads the history of a file and of the repository in the panels' record format", async () => {
    const file = await run("file-log", { path: "Notes/a.md" });
    const records = file.data!["log"]!.split("\x1e").filter((r) => r.trim() !== "");
    expect(records).toHaveLength(2);
    expect(records[0]!.split("\x1f").slice(0, 1)).toEqual([second]);
    expect(records[0]).toContain("second: shout");
    expect(records[0]).toMatch(/\n1\t1\tNotes\/a\.md/);
    expect(file.data).toMatchObject({ path: "Notes/a.md", limit: "30", skip: "0" });

    const repoLog = await run("repo-log", { limit: 1, skip: 1 });
    expect(repoLog.data).toMatchObject({ limit: "1", skip: "1" });
    expect(repoLog.data!["log"]).toContain(first);
    expect(repoLog.data!["log"]).toMatch(/\nA\tNotes\/a\.md/);
    expect((await run("repo-log", { limit: "9999" })).data!["limit"]).toBe("30");
  });

  it("shows a file at a commit byte for byte, text or not", async () => {
    const text = await run("show-file-at-commit", { path: "Notes/a.md", commit: first });
    expect(Buffer.from(text.data!["contentBase64"]!, "base64").toString("utf8")).toBe("one\ntwo\nthree\n");
    expect(text.data).toMatchObject({ size: "14", commit: first, path: "Notes/a.md" });

    const bin = await run("show-file-at-commit", { path: "bin.dat", commit: "HEAD" });
    expect([...Buffer.from(bin.data!["contentBase64"]!, "base64")]).toEqual([0xff, 0xfe, 0x00, 0x80, 0x0a]);

    expect((await run("show-file-at-commit", { path: "Notes/new.md", commit: "HEAD" })).error?.code).toBe("FILE_ABSENT");
    expect((await run("show-file-at-commit", { path: "Notes/a.md", commit: "HEAD~1" })).error?.code).toBe("BAD_REQUEST");
  });

  it("restores a file from a commit, and never into a protected path", async () => {
    const res = await run("restore-file", { path: "Notes/a.md", commit: first });
    expect(res.data).toMatchObject({ restored: "true", restoredPath: "Notes/a.md", restoredFrom: first });
    expect(readFileSync(join(repo, "Notes", "a.md"), "utf8")).toBe("one\ntwo\nthree\n");
    expect((await run("restore-file", { path: "Notes/Private/p.md", commit: first })).error?.code).toBe("SAFETY_BLOCKED");
    g("checkout", "-q", "--", "Notes/a.md");
    rmSync(join(repo, "Notes", "new.md"));
  });

  it("resolves a conflict to the side the user chose, and marks it resolved", async () => {
    const conflict = (): void => {
      g("checkout", "-q", "-B", "side", second);
      writeFileSync(join(repo, "Notes", "a.md"), "SIDE\n");
      g("commit", "-q", "-am", "side");
      g("checkout", "-q", "main");
      g("reset", "-q", "--hard", second);
      writeFileSync(join(repo, "Notes", "a.md"), "MAIN\n");
      g("commit", "-q", "-am", "main");
      try {
        g("merge", "side");
      } catch {
        /* the conflict is the point */
      }
    };
    conflict();
    expect((await run("resolve-conflict", { path: "Notes/a.md", side: "both" })).error?.code).toBe("BAD_REQUEST");
    expect((await run("resolve-conflict", { path: "bin.dat", side: "ours" })).error?.code).toBe("BAD_REQUEST");
    let res = await run("resolve-conflict", { path: "Notes/a.md", side: "theirs" });
    expect(res.data!["resolvedBy"]).toBe("kept");
    expect(readFileSync(join(repo, "Notes", "a.md"), "utf8")).toBe("SIDE\n");
    expect(statusOf(res.data).conflicted).toEqual([]);
    expect(res.data!["mergeInProgress"]).toBe("true");
    g("merge", "--abort");

    conflict();
    res = await run("resolve-conflict", { path: "Notes/a.md", side: "ours" });
    expect(readFileSync(join(repo, "Notes", "a.md"), "utf8")).toBe("MAIN\n");
    g("merge", "--abort");
  });

  it("accepts a deletion when the chosen side deleted the file", async () => {
    g("reset", "-q", "--hard", second);
    g("checkout", "-q", "-B", "side", second);
    g("rm", "-q", "Notes/a.md");
    g("commit", "-q", "-m", "side deletes");
    g("checkout", "-q", "main");
    writeFileSync(join(repo, "Notes", "a.md"), "MAIN EDIT\n");
    g("commit", "-q", "-am", "main edits");
    try {
      g("merge", "side");
    } catch {
      /* modify/delete conflict */
    }
    const res = await run("resolve-conflict", { path: "Notes/a.md", side: "theirs" });
    expect(res.data!["resolvedBy"]).toBe("deleted");
    expect(statusOf(res.data).conflicted).toEqual([]);
    expect(() => readFileSync(join(repo, "Notes", "a.md"))).toThrow();
    g("merge", "--abort");
  });
});
describe("patchPaths", () => {
  const patch = (...lines: string[]): string => lines.join("\n") + "\n";

  it("names the one file a patch built by the plugin touches", () => {
    expect(patchPaths(patch("--- a/Notes/a.md", "+++ b/Notes/a.md", "@@ -1,2 +1,2 @@", " one", "-two", "+TWO"))).toEqual([
      "Notes/a.md",
    ]);
    expect(patchPaths(patch("--- /dev/null", "+++ b/new.md", "@@ -0,0 +1 @@", "+x"))).toEqual(["new.md"]);
  });

  it("does not take a removed or added line for a file header", () => {
    // The removed line is "-- other.md": in a patch it reads "--- other.md".
    expect(patchPaths(patch("--- a/a.md", "+++ b/a.md", "@@ -1,2 +1,2 @@", "--- other.md", "+++ other.md", " kept"))).toEqual([
      "a.md",
    ]);
  });

  it("finds a second file behind the first hunk", () => {
    expect(
      patchPaths(patch("--- a/a.md", "+++ b/a.md", "@@ -1 +1 @@", "-x", "+y", "--- a/b.md", "+++ b/b.md", "@@ -1 +1 @@", "-x", "+y"))
    ).toEqual(["a.md", "b.md"]);
  });

  it("refuses anything that is not the plain form", () => {
    expect(patchPaths(patch("diff --git a/a.md b/a.md", "--- a/a.md", "+++ b/a.md", "@@ -1 +1 @@", "-x", "+y"))).toBeNull();
    expect(patchPaths(patch("--- a/a.md", "+++ b/a.md", "rename to b.md", "@@ -1 +1 @@", "-x", "+y"))).toBeNull();
    expect(patchPaths(patch("--- a/a.md", "+++ b/a.md"))).toBeNull();
    expect(patchPaths(patch("--- a/a.md", "+++ b/a.md", "@@ -1,3 +1,3 @@", "-x", "+y"))).toBeNull();
    expect(patchPaths("")).toBeNull();
  });
});

describe.skipIf(!haveGit)("discarding and single blocks of a diff against a real repository", { timeout: 60_000 }, () => {
  const root = mkdtempSync(join(tmpdir(), "ngb-direct-discard-"));
  const repo = join(root, "repo");
  const g = (...args: string[]): string =>
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", ...args], { cwd: repo, encoding: "utf8" });
  const d = (): DirectDeps => deps({ exec: realExec, repoDir: repo });
  const protectedPaths = ["Notes/Private"];
  const statusOf = (data: Record<string, string> | undefined) => parseStatusPorcelainV2(data!["branchInfo"]!);
  const run = (action: string, args: Record<string, unknown> = {}) => runDirect(req(action, { protectedPaths, ...args }), d());
  const file = (...parts: string[]): string => join(repo, ...parts);
  const text = (...parts: string[]): string => readFileSync(file(...parts), "utf8");
  const BASE = "one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nnine\nten\neleven\ntwelve\n";
  const EDITED = BASE.replace("two", "TWO").replace("eleven", "ELEVEN");

  mkdirSync(join(repo, "Notes", "Private"), { recursive: true });
  g("init", "-q", "-b", "main");
  g("config", "core.autocrlf", "false");
  writeFileSync(file("Notes", "a.md"), BASE);
  writeFileSync(file("Notes", "b.md"), "b\n");
  writeFileSync(file("Notes", "Private", "p.md"), "p\n");
  writeFileSync(file(".gitignore"), "*.log\n");
  g("add", ".");
  g("commit", "-q", "-m", "first");

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  /** The patch for one hunk of the diff git prints, the way the diff pane builds it. */
  const hunkPatch = async (from: string, to: string, which: number): Promise<string> => {
    const res = await run("diff-file", { path: "Notes/a.md", from, to });
    const hunks = res.data!["diff"]!.split(/\n(?=@@ )/).slice(1);
    return `--- a/Notes/a.md\n+++ b/Notes/a.md\n${hunks[which]!}\n`;
  };

  it("stages one block, unstages it, and discards the other from the file", async () => {
    writeFileSync(file("Notes", "a.md"), EDITED);
    const firstBlock = await hunkPatch("INDEX", "WORKTREE", 0);
    let res = await run("apply-patch", { patch: firstBlock, target: "index", reverse: false });
    expect(res.data).toMatchObject({ appliedPath: "Notes/a.md", appliedTarget: "index", appliedReverse: "false" });
    expect(g("show", ":Notes/a.md")).toBe(BASE.replace("two", "TWO"));
    expect(text("Notes", "a.md")).toBe(EDITED);
    expect(statusOf(res.data).staged.map((e) => e.path)).toEqual(["Notes/a.md"]);
    expect(statusOf(res.data).unstaged.map((e) => e.path)).toEqual(["Notes/a.md"]);

    res = await run("apply-patch", { patch: await hunkPatch("HEAD", "INDEX", 0), target: "index", reverse: true });
    expect(res.ok).toBe(true);
    expect(g("show", ":Notes/a.md")).toBe(BASE);
    expect(text("Notes", "a.md")).toBe(EDITED);

    res = await run("apply-patch", { patch: await hunkPatch("INDEX", "WORKTREE", 1), target: "worktree", reverse: true });
    expect(res.ok).toBe(true);
    expect(text("Notes", "a.md")).toBe(BASE.replace("two", "TWO"));
    g("checkout", "-q", "--", "Notes/a.md");
  });

  it("says the diff is out of date when the patch no longer fits, and changes nothing", async () => {
    writeFileSync(file("Notes", "a.md"), EDITED);
    const stale = await hunkPatch("INDEX", "WORKTREE", 0);
    // Somebody staged the file in the meantime: the block is already in the index.
    g("add", "Notes/a.md");
    const res = await run("apply-patch", { patch: stale, target: "index", reverse: false });
    expect(res.error?.code).toBe("GIT_FAILED");
    expect(res.error?.message).toContain("out of date");
    expect(g("show", ":Notes/a.md")).toBe(EDITED);
    expect(statusOf(res.data).staged.map((e) => e.path)).toEqual(["Notes/a.md"]);
    g("reset", "-q", "--hard");
  });

  it("refuses a patch it cannot vouch for before git sees it", async () => {
    const p = (path: string): string => `--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-p\n+changed\n`;
    const two = p("Notes/a.md") + p("Notes/b.md");
    const cases: [Record<string, unknown>, string][] = [
      [{ patch: "", target: "index" }, "BAD_REQUEST"],
      [{ patch: p("Notes/b.md"), target: "head" }, "BAD_REQUEST"],
      [{ patch: p("Notes/b.md"), target: "index", reverse: "maybe" }, "BAD_REQUEST"],
      [{ patch: two, target: "index" }, "BAD_REQUEST"],
      [{ patch: p("../outside.md"), target: "worktree" }, "BAD_REQUEST"],
      [{ patch: p(".git/config"), target: "worktree" }, "BAD_REQUEST"],
      [{ patch: p("Notes/Private/p.md"), target: "index" }, "SAFETY_BLOCKED"],
      [{ patch: "diff --git a/x b/x\n" + p("x"), target: "index" }, "BAD_REQUEST"],
    ];
    for (const [args, code] of cases) expect((await run("apply-patch", args)).error?.code).toBe(code);
    expect(g("status", "--porcelain")).toBe("");
  });

  it("keeps Windows line endings when a block is discarded from a checked-out file", async () => {
    g("config", "core.autocrlf", "true");
    const crlf = (s: string): string => s.replace(/\n/g, "\r\n");
    writeFileSync(file("Notes", "a.md"), crlf(EDITED));
    let res = await run("apply-patch", { patch: await hunkPatch("INDEX", "WORKTREE", 0), target: "index", reverse: false });
    expect(res.ok).toBe(true);
    expect(g("cat-file", "blob", ":Notes/a.md")).toBe(BASE.replace("two", "TWO"));
    res = await run("apply-patch", { patch: await hunkPatch("INDEX", "WORKTREE", 0), target: "worktree", reverse: true });
    expect(res.ok).toBe(true);
    expect(text("Notes", "a.md")).toBe(crlf(BASE.replace("two", "TWO")));
    g("config", "core.autocrlf", "false");
    writeFileSync(file("Notes", "a.md"), BASE);
    g("reset", "-q", "--hard");
    expect(g("status", "--porcelain")).toBe("");
  });

  it("stages and discards a block in a file stored with Windows line endings", async () => {
    // Stored with CRLF in the repository itself: nothing converts it on the way in or out.
    const crlf = (t: string): string => t.replace(/\n/g, "\r\n");
    writeFileSync(file("Notes", "win.md"), crlf(BASE));
    g("add", "Notes/win.md");
    g("commit", "-q", "-m", "a file with CRLF");
    writeFileSync(file("Notes", "win.md"), crlf(EDITED));
    const patchFor = async (from: string, to: string, which: number): Promise<string> => {
      const res = await run("diff-file", { path: "Notes/win.md", from, to });
      const parsed = parseUnifiedDiff(res.data!["diff"]!);
      return buildHunkPatch({ path: "Notes/win.md", hunk: parsed[0]!.hunks[which]! })!;
    };
    let res = await run("apply-patch", { patch: await patchFor("INDEX", "WORKTREE", 0), target: "index", reverse: false });
    expect(res.ok).toBe(true);
    expect(g("cat-file", "blob", ":Notes/win.md")).toBe(crlf(BASE.replace("two", "TWO")));
    res = await run("apply-patch", { patch: await patchFor("INDEX", "WORKTREE", 0), target: "worktree", reverse: true });
    expect(res.ok).toBe(true);
    expect(text("Notes", "win.md")).toBe(crlf(BASE.replace("two", "TWO")));
    g("reset", "-q", "--hard");
  });

  it("discards a tracked file, staged part included, and leaves the rest alone", async () => {
    writeFileSync(file("Notes", "a.md"), EDITED);
    g("add", "Notes/a.md");
    writeFileSync(file("Notes", "a.md"), EDITED + "more\n");
    writeFileSync(file("Notes", "b.md"), "b changed\n");
    const res = await run("discard-file", { path: "Notes/a.md" });
    expect(res.data).toMatchObject({ discarded: "Notes/a.md", wasTracked: "true" });
    expect(text("Notes", "a.md")).toBe(BASE);
    expect(statusOf(res.data).staged).toEqual([]);
    expect(statusOf(res.data).unstaged.map((e) => e.path)).toEqual(["Notes/b.md"]);
    g("checkout", "-q", "--", "Notes/b.md");
  });

  it("deletes an untracked file, and from an untracked folder only what git calls untracked", async () => {
    writeFileSync(file("Notes", "new.md"), "n\n");
    let res = await run("discard-file", { path: "Notes/new.md" });
    expect(res.data).toMatchObject({ discarded: "Notes/new.md", wasTracked: "false" });
    expect(existsSync(file("Notes", "new.md"))).toBe(false);

    mkdirSync(file("Drafts", "deep"), { recursive: true });
    writeFileSync(file("Drafts", "x.md"), "x\n");
    writeFileSync(file("Drafts", "deep", "y.md"), "y\n");
    writeFileSync(file("Drafts", "keep.log"), "ignored\n");
    res = await run("discard-file", { path: "Drafts" });
    expect(res.data).toMatchObject({ wasTracked: "false" });
    expect(existsSync(file("Drafts", "x.md"))).toBe(false);
    expect(existsSync(file("Drafts", "deep", "y.md"))).toBe(false);
    expect(text("Drafts", "keep.log")).toBe("ignored\n");
    expect(statusOf(res.data).untracked).toEqual([]);
    // The emptied subfolder goes; the folder that still holds a file stays.
    expect(existsSync(file("Drafts", "deep"))).toBe(false);
    expect(existsSync(file("Drafts"))).toBe(true);

    mkdirSync(file("Gone", "a", "b"), { recursive: true });
    writeFileSync(file("Gone", "a", "b", "z.md"), "z\n");
    await run("discard-file", { path: "Gone" });
    expect(existsSync(file("Gone"))).toBe(false);
  });

  it("discards a folder without its protected part, and never a protected path itself", async () => {
    writeFileSync(file("Notes", "a.md"), EDITED);
    writeFileSync(file("Notes", "Private", "p.md"), "changed\n");
    const res = await run("discard-file", { path: "Notes" });
    expect(res.ok).toBe(true);
    expect(text("Notes", "a.md")).toBe(BASE);
    expect(text("Notes", "Private", "p.md")).toBe("changed\n");
    expect((await run("discard-file", { path: "Notes/Private/p.md" })).error?.code).toBe("SAFETY_BLOCKED");
    expect((await run("discard-file", { path: "../x" })).error?.code).toBe("BAD_REQUEST");
    expect(text("Notes", "Private", "p.md")).toBe("changed\n");
  });

  it("discard-all keeps what is staged and what is new; reset-all keeps only what is new", async () => {
    // Notes/Private/p.md is still changed from the test above, and stays so.
    writeFileSync(file("Notes", "a.md"), EDITED);
    g("add", "Notes/a.md");
    writeFileSync(file("Notes", "a.md"), EDITED + "more\n");
    writeFileSync(file("Notes", "b.md"), "b changed\n");
    writeFileSync(file("Notes", "new.md"), "n\n");
    let res = await run("discard-all");
    expect(text("Notes", "a.md")).toBe(EDITED);
    expect(text("Notes", "b.md")).toBe("b\n");
    expect(text("Notes", "new.md")).toBe("n\n");
    expect(statusOf(res.data).staged.map((e) => e.path)).toEqual(["Notes/a.md"]);
    expect(text("Notes", "Private", "p.md")).toBe("changed\n");

    res = await run("reset-all");
    expect(text("Notes", "a.md")).toBe(BASE);
    expect(statusOf(res.data).staged).toEqual([]);
    expect(statusOf(res.data).untracked).toEqual(["Notes/new.md"]);
    expect(text("Notes", "Private", "p.md")).toBe("changed\n");
    rmSync(file("Notes", "new.md"));
    g("checkout", "-q", "--", "Notes/Private/p.md");
  });

  it("adds a line to the exclude file once, on a line of its own", async () => {
    const exclude = file(".git", "info", "exclude");
    writeFileSync(exclude, "# local rules\n/old");
    let res = await run("exclude-add", { path: ".trash" });
    expect(readFileSync(exclude, "utf8")).toBe("# local rules\n/old\n/.trash\n");
    expect(res.data!["excludeList"]).toBe("# local rules\n/old\n/.trash");
    res = await run("exclude-add", { path: ".trash" });
    expect(readFileSync(exclude, "utf8")).toBe("# local rules\n/old\n/.trash\n");
    expect((await run("exclude-add", { path: "../x" })).error?.code).toBe("BAD_REQUEST");
  });
});

describe("validIgnorePattern", () => {
  it("takes what git takes as a rule and refuses what would damage the file", () => {
    for (const p of ["*.tmp", "!keep.md", "build/", "/Notes/Private", "з пробілом/*.md"]) expect(validIgnorePattern(p)).toBe(true);
    for (const p of ["", "a\nb", "a\rb", "a\u0000b", "x".repeat(513)]) expect(validIgnorePattern(p)).toBe(false);
  });
});

describe.skipIf(!haveGit)("ignore rules, stop-tracking and the sparse check against a real repository", { timeout: 60_000 }, () => {
  const root = mkdtempSync(join(tmpdir(), "ngb-direct-rules-"));
  const repo = join(root, "repo");
  const g = (...args: string[]): string =>
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", ...args], { cwd: repo, encoding: "utf8" });
  const d = (): DirectDeps => deps({ exec: realExec, repoDir: repo });
  const protectedPaths = ["Notes/Private"];
  const statusOf = (data: Record<string, string> | undefined) => parseStatusPorcelainV2(data!["branchInfo"]!);
  const run = (action: string, args: Record<string, unknown> = {}) => runDirect(req(action, { protectedPaths, ...args }), d());
  const file = (...parts: string[]): string => join(repo, ...parts);
  const text = (...parts: string[]): string => readFileSync(file(...parts), "utf8");

  mkdirSync(join(repo, "Notes", "Private"), { recursive: true });
  g("init", "-q", "-b", "main");
  g("config", "core.autocrlf", "false");
  writeFileSync(file("Notes", "a.md"), "a\n");
  writeFileSync(file("Notes", "[x].md"), "glob\n");
  writeFileSync(file("Notes", "Private", "p.md"), "p\n");
  writeFileSync(file(".gitignore"), "*.log\r\nbuild/");
  g("add", ".");
  g("commit", "-q", "-m", "first");

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("check-ignore names the paths a rule keeps out of a commit and no other", async () => {
    const res = await run("check-ignore", {
      paths: ["x/app.log", "build/out/very long name.bin", "notes/keep.md", "../outside.log", "/abs.log"],
    });
    expect(res.ok).toBe(true);
    expect(res.data).toEqual({ ignoredPaths: "x/app.log\nbuild/out/very long name.bin" });
    expect((await run("check-ignore", { paths: ["notes/keep.md"] })).data).toEqual({ ignoredPaths: "" });
    expect((await run("check-ignore", { paths: [] })).data).toEqual({ ignoredPaths: "" });
    expect((await run("check-ignore")).data).toEqual({ ignoredPaths: "" });
  });

  it("adds a .gitignore rule once, on its own line, in the file's own line endings", async () => {
    writeFileSync(file("scratch.tmp"), "t\n");
    let res = await run("gitignore-add", { pattern: "*.tmp" });
    expect(text(".gitignore")).toBe("*.log\r\nbuild/\r\n*.tmp\r\n");
    expect(res.data!["gitignoreList"]).toBe("*.log\r\nbuild/\r\n*.tmp");
    expect(statusOf(res.data).untracked).toEqual([]);
    res = await run("gitignore-add", { pattern: "*.tmp" });
    expect(text(".gitignore")).toBe("*.log\r\nbuild/\r\n*.tmp\r\n");
    expect((await run("gitignore-list")).data).toEqual({ gitignoreList: "*.log\r\nbuild/\r\n*.tmp" });
    expect((await run("gitignore-add", { pattern: "a\nb" })).error?.code).toBe("BAD_REQUEST");
  });

  it("removes exactly the rule that was named and leaves the others as they were", async () => {
    const res = await run("gitignore-remove", { pattern: "*.tmp" });
    expect(text(".gitignore")).toBe("*.log\r\nbuild/\r\n");
    expect(statusOf(res.data).untracked).toEqual(["scratch.tmp"]);
    await run("gitignore-remove", { pattern: "*.lo" });
    expect(text(".gitignore")).toBe("*.log\r\nbuild/\r\n");
    rmSync(file("scratch.tmp"));
    g("checkout", "-q", "--", ".gitignore");
  });

  it("preserves blank lines and mixed endings when the final rule has no newline", async () => {
    writeFileSync(file(".gitignore"), "\uFEFFkeep\r\n*.log\n\nother\n*.log");
    await run("gitignore-remove", { pattern: "*.log" });
    expect(text(".gitignore")).toBe("\uFEFFkeep\r\n\nother\n");
    g("checkout", "-q", "--", ".gitignore");
  });

  it("reads and changes a .gitignore that starts with a byte-order mark", async () => {
    writeFileSync(file(".gitignore"), "\uFEFF*.log\nbuild/\n");
    let res = await run("gitignore-list");
    expect(res.data).toEqual({ gitignoreList: "*.log\nbuild/" });
    // The first rule is already there: it is not added a second time.
    res = await run("gitignore-add", { pattern: "*.log" });
    expect(text(".gitignore")).toBe("\uFEFF*.log\nbuild/\n");
    expect(res.data!["gitignoreList"]).toBe("*.log\nbuild/");
    // Removing the first rule keeps the mark where the file had it.
    await run("gitignore-remove", { pattern: "*.log" });
    expect(text(".gitignore")).toBe("\uFEFFbuild/\n");
    g("checkout", "-q", "--", ".gitignore");
  });

  it("removes an exclude line in any of the spellings it may have", async () => {
    const exclude = file(".git", "info", "exclude");
    writeFileSync(exclude, "# local\n/Drafts\nDrafts/\n/Other\n");
    const res = await run("exclude-remove", { path: "Drafts" });
    expect(readFileSync(exclude, "utf8")).toBe("# local\n/Other\n");
    expect(res.data!["excludeList"]).toBe("# local\n/Other");
    expect((await run("exclude-list")).data).toEqual({ excludeList: "# local\n/Other" });
  });

  it("stops tracking one file, keeps it on disk, and never takes a pattern for a name", async () => {
    // "[x].md" as a pattern would also match a file called "x.md".
    writeFileSync(file("Notes", "x.md"), "x\n");
    g("add", "Notes/x.md");
    g("commit", "-q", "-m", "x");
    const res = await run("untrack-file", { path: "Notes/[x].md" });
    expect(res.data!["untrackedPath"]).toBe("Notes/[x].md");
    expect(text("Notes", "[x].md")).toBe("glob\n");
    expect(g("ls-files").split("\n")).toContain("Notes/x.md");
    expect(g("ls-files").split("\n")).not.toContain("Notes/[x].md");
    expect(statusOf(res.data).staged.map((e) => e.path)).toEqual(["Notes/[x].md"]);

    expect((await run("untrack-file", { path: "Notes" })).error?.code).toBe("BAD_REQUEST");
    expect((await run("untrack-file", { path: "Notes/none.md" })).error?.code).toBe("BAD_REQUEST");
    expect((await run("untrack-file", { path: "Notes/Private/p.md" })).error?.code).toBe("SAFETY_BLOCKED");
    g("reset", "-q", "--hard");
  });

  it("reports what the gate would look at, and refuses to reapply rules that are not there", async () => {
    let res = await run("verify-sparse-safety");
    expect(res.data).toEqual({ statusProtected: "", stagedProtected: "", protectedPaths: "Notes/Private" });
    writeFileSync(file("Notes", "Private", "new.md"), "n\n");
    res = await run("verify-sparse-safety");
    expect(res.data!["statusProtected"]).toBe("?? Notes/Private/new.md");
    expect((await runDirect(req("verify-sparse-safety"), d())).error?.code).toBe("BAD_REQUEST");
    rmSync(file("Notes", "Private", "new.md"));

    expect((await run("sparse-reapply")).error?.message).toContain("not enabled");
    g("sparse-checkout", "set", "--no-cone", "/*", "!/Notes/Private/");
    res = await run("sparse-reapply");
    expect(res.ok).toBe(true);
    expect(res.data!["sparseList"]).toBe("/*\n!/Notes/Private/");
    expect(existsSync(file("Notes", "Private", "p.md"))).toBe(false);
  });
});

describe.skipIf(!haveGit)("the plugin's own queue folder stays out of the repository", { timeout: 60_000 }, () => {
  const root = mkdtempSync(join(tmpdir(), "ngb-direct-runtime-"));
  const repo = join(root, "repo");
  const runtime = ".obsidian/plugins/native-git-bridge/runtime";
  const g = (...args: string[]): string =>
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", ...args], { cwd: repo, encoding: "utf8" });
  const d = (): DirectDeps => deps({ exec: realExec, repoDir: repo, runtimeInRepo: runtime });
  const queued = (name: string): string => join(repo, ...runtime.split("/"), "requests", name);

  mkdirSync(join(repo, ...runtime.split("/"), "requests"), { recursive: true });
  g("init", "-q", "-b", "main");
  g("config", "user.name", "T");
  g("config", "user.email", "t@example.com");
  writeFileSync(join(repo, "note.md"), "one\n");
  // What an earlier build did: a request file went into a commit.
  writeFileSync(queued("r-old.json"), "{}\n");
  g("add", ".");
  g("commit", "-q", "-m", "first, with a queue file in it");

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("writes the exclude line once, and new queue files stop showing as changes", async () => {
    await excludeRuntimeDir(d());
    await excludeRuntimeDir(d());
    const exclude = readFileSync(join(repo, ".git", "info", "exclude"), "utf8");
    expect(exclude.split("\n").filter((l) => l === `/${runtime}/`)).toHaveLength(1);
    writeFileSync(queued("r-new.json"), "{}\n");
    const res = await runDirect(req("status"), d());
    expect(parseStatusPorcelainV2(res.data!["branchInfo"]!).untracked).toEqual([]);
  });

  it("a commit takes the old queue file out of the repository and leaves it on disk", async () => {
    writeFileSync(join(repo, "note.md"), "one\ntwo\n");
    const res = await runDirect(req("commit", { message: "edit" }), d());
    expect(res.data).toMatchObject({ committed: "true" });
    expect(g("ls-files").trim().split("\n")).toEqual(["note.md"]);
    expect(existsSync(queued("r-old.json"))).toBe(true);
    expect(g("status", "--porcelain")).toBe("");
  });
});

describe.skipIf(!haveGit)("sparse exclusions against a real repository", { timeout: 60_000 }, () => {
  const root = mkdtempSync(join(tmpdir(), "ngb-direct-sparse-"));
  const repo = join(root, "repo");
  const g = (...args: string[]): string =>
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", ...args], { cwd: repo, encoding: "utf8" });
  const d = (): DirectDeps => deps({ exec: realExec, repoDir: repo });
  const statusOf = (data: Record<string, string> | undefined) => parseStatusPorcelainV2(data!["branchInfo"]!);
  const run = (action: string, args: Record<string, unknown> = {}) => runDirect(req(action, args), d());
  const file = (...parts: string[]): string => join(repo, ...parts);
  const sparseFile = (): string => readFileSync(file(".git", "info", "sparse-checkout"), "utf8");

  mkdirSync(file("Notes"), { recursive: true });
  mkdirSync(file("Big", "Deep"), { recursive: true });
  mkdirSync(file("Other"), { recursive: true });
  g("init", "-q", "-b", "main");
  g("config", "core.autocrlf", "false");
  writeFileSync(file("Notes", "a.md"), "a\n");
  writeFileSync(file("Big", "one.bin"), "1\n");
  writeFileSync(file("Big", "Deep", "two.bin"), "2\n");
  writeFileSync(file("Other", "o.md"), "o\n");
  g("add", ".");
  g("commit", "-q", "-m", "first");

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("hides a folder on this computer only, starting from include-everything", async () => {
    const res = await run("sparse-exclude-add", { path: "Big" });
    expect(res.ok).toBe(true);
    expect(res.data).toMatchObject({ sparseExcluded: "Big", sparseEnabled: "true", sparseList: "/*\n!/Big" });
    expect(sparseFile()).toBe("/*\n!/Big\n");
    expect(existsSync(file("Big", "one.bin"))).toBe(false);
    expect(existsSync(file("Notes", "a.md"))).toBe(true);
    expect(g("ls-files").split("\n")).toContain("Big/Deep/two.bin");
    expect(statusOf(res.data).unstaged).toEqual([]);
    expect(Number(res.data!["skipWorktreeCount"])).toBe(2);
    // Asking again writes nothing new.
    await run("sparse-exclude-add", { path: "Big" });
    expect(sparseFile()).toBe("/*\n!/Big\n");
  });

  it("refuses to hide a folder that holds staged work, and changes nothing", async () => {
    writeFileSync(file("Other", "new.md"), "n\n");
    g("add", "Other/new.md");
    const res = await run("sparse-exclude-add", { path: "Other" });
    expect(res.error?.message).toContain("staged changes exist under it");
    expect(res.error?.stdout).toBe("Other/new.md");
    expect(sparseFile()).toBe("/*\n!/Big\n");
    g("reset", "-q", "--hard");
    rmSync(file("Other", "new.md"), { force: true });
  });

  it("shows the folder again, and leaves other exclusions alone", async () => {
    await run("sparse-exclude-add", { path: "Other" });
    const res = await run("sparse-exclude-remove", { path: "Big" });
    expect(res.data).toMatchObject({ sparseUnexcluded: "Big", sparseList: "/*\n!/Other" });
    expect(readFileSync(file("Big", "Deep", "two.bin"), "utf8")).toBe("2\n");
    expect(existsSync(file("Other", "o.md"))).toBe(false);
    await run("sparse-exclude-remove", { path: "Other" });
    expect(existsSync(file("Other", "o.md"))).toBe(true);
    expect((await run("sparse-exclude-add", { path: "../x" })).error?.code).toBe("BAD_REQUEST");
  });

  it("puts the previous rules back when git writes a set that would hide the wrong files", async () => {
    const before = sparseFile();
    // A git that "succeeds" and writes its own default, which hides everything below the top level.
    const lying: Exec = async (f, args, opts) => {
      if (args.includes("set") && args.includes("--stdin")) {
        writeFileSync(file(".git", "info", "sparse-checkout"), "/*\n!/*/\n");
        return { code: 0, stdout: "", stderr: "" };
      }
      return realExec(f, args, opts);
    };
    const res = await runDirect(req("sparse-exclude-add", { path: "Big" }), deps({ exec: lying, repoDir: repo }));
    expect(res.error?.message).toContain("previous state was restored");
    expect(res.error?.stdout).toBe("/*\n!/*/");
    expect(sparseFile()).toBe(before);
    expect(existsSync(file("Big", "one.bin"))).toBe(true);
  });

  it("refuses cone mode, and a removal when sparse checkout is off", async () => {
    // git keeps the sparse settings in the worktree's own configuration.
    g("config", "--worktree", "core.sparseCheckoutCone", "true");
    expect((await run("sparse-exclude-add", { path: "Big" })).error?.message).toContain("cone-mode");
    g("config", "--worktree", "core.sparseCheckoutCone", "false");
    g("sparse-checkout", "disable");
    expect((await run("sparse-exclude-remove", { path: "Big" })).error?.message).toContain("not enabled");
  });

  it("takes a stranded addition out of the index, and nothing that is committed", async () => {
    const protectedPaths = ["Big"];
    writeFileSync(file("Big", "stray.md"), "s\n");
    g("add", "Big/stray.md");
    let res = await run("unstage-protected", { paths: ["Big/stray.md"], protectedPaths });
    expect(res.data).toMatchObject({ unstagedProtected: "Big/stray.md", unstagedProtectedCount: "1", resolvedProtectedCount: "0" });
    expect(g("ls-files").split("\n")).not.toContain("Big/stray.md");
    expect(readFileSync(file("Big", "stray.md"), "utf8")).toBe("s\n");

    // Committed and unchanged in the index: nothing to undo, nothing removed.
    res = await run("unstage-protected", { paths: ["Big/one.bin"], protectedPaths });
    expect(res.data).toMatchObject({ restoredProtectedCount: "0", unstagedProtectedCount: "0" });
    expect(g("ls-files").split("\n")).toContain("Big/one.bin");
    expect((await run("unstage-protected", { paths: ["Notes/a.md"], protectedPaths })).error?.code).toBe("BAD_REQUEST");
    expect((await run("unstage-protected", { paths: ["Big/stray.md"] })).error?.code).toBe("BAD_REQUEST");
    expect((await run("unstage-protected", { paths: [], protectedPaths })).error?.code).toBe("BAD_REQUEST");
    rmSync(file("Big", "stray.md"));
  });

  it("puts back a committed protected file staged as deleted, without touching the disk", async () => {
    const protectedPaths = ["Big"];
    const onDisk = existsSync(file("Big", "one.bin"));
    g("update-index", "--force-remove", "Big/one.bin");
    expect(g("diff", "--cached", "--name-only", "--diff-filter=D", "--", "Big").trim()).toBe("Big/one.bin");
    const res = await run("unstage-all", { protectedPaths });
    expect(res.ok).toBe(true);
    expect(res.data).toMatchObject({ restoredProtected: "Big/one.bin", restoredProtectedCount: "1", protectedUnstagedTotal: "1" });
    expect(g("diff", "--cached", "--name-only", "--", "Big").trim()).toBe("");
    expect(existsSync(file("Big", "one.bin"))).toBe(onDisk);

    g("update-index", "--force-remove", "Big/one.bin");
    const one = await run("unstage-file", { path: "Big/one.bin", protectedPaths });
    expect(one.ok).toBe(true);
    expect(one.data).toMatchObject({ restoredProtectedCount: "1" });
    expect(g("ls-files").split("\n")).toContain("Big/one.bin");
  });
});

describe("explainPromisorFailure", () => {
  it("says the network is needed when git could not fetch from the promisor", () => {
    const info = explainPromisorFailure({
      code: "GIT_FAILED",
      message: "Unstaging failed.",
      stdout: "",
      stderr: "fatal: unable to access 'https://x/': Could not connect to server\nfatal: could not fetch 59793 from promisor remote",
    });
    expect(info.code).toBe("GIT_FAILED");
    expect(info.message).toMatch(/^This needs the network: .* \(Unstaging failed\.\)$/);
  });

  it("leaves every other failure as it was", () => {
    const info = { code: "GIT_FAILED", message: "Reset failed.", stdout: "", stderr: "fatal: bad object" };
    expect(explainPromisorFailure(info)).toBe(info);
  });
});

describe.skipIf(!haveGit)("a repository inside a folder of another one", { timeout: 60_000 }, () => {
  const root = mkdtempSync(join(tmpdir(), "ngb-direct-nested-"));
  const outer = join(root, "outer");
  const run = (cwd: string, ...args: string[]): string =>
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", ...args], { cwd, encoding: "utf8" });
  const d = (repoDir = outer): DirectDeps => deps({ exec: realExec, repoDir });
  const excludeOf = (repo: string): string[] => readFileSync(join(repo, ".git", "info", "exclude"), "utf8").split("\n");
  const makeRepo = (dir: string, fileName: string): void => {
    mkdirSync(dir, { recursive: true });
    run(dir, "init", "-q", "-b", "main");
    run(dir, "config", "user.name", "T");
    run(dir, "config", "user.email", "t@example.com");
    writeFileSync(join(dir, fileName), "x\n");
    run(dir, "add", ".");
    run(dir, "commit", "-q", "-m", "first");
  };

  makeRepo(outer, "note.md");
  makeRepo(join(outer, "Code", "tool"), "main.c");
  makeRepo(join(outer, "Deep", "more", "lib"), "lib.c");

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("a commit never records a nested repository as a link, however deep it sits", async () => {
    writeFileSync(join(outer, "note.md"), "x\ny\n");
    writeFileSync(join(outer, "Deep", "plain.md"), "p\n");
    const res = await runDirect(req("commit", { message: "edit" }), d());
    expect(res.data).toMatchObject({ committed: "true" });
    expect(res.data!["nestedExcluded"]!.split("\n").sort()).toEqual(["Code/tool", "Deep/more/lib"]);
    expect(run(outer, "ls-files").trim().split("\n").sort()).toEqual(["Deep/plain.md", "note.md"]);
    expect(run(outer, "ls-files", "-s")).not.toContain("160000");
    expect(excludeOf(outer)).toEqual(expect.arrayContaining(["/Code/tool/", "/Deep/more/lib/"]));
    expect(parseStatusPorcelainV2(res.data!["branchInfo"]!).untracked).toEqual([]);
    // The nested repositories themselves are untouched.
    expect(run(join(outer, "Code", "tool"), "status", "--porcelain")).toBe("");
    expect(existsSync(join(outer, "Deep", "more", "lib", "lib.c"))).toBe(true);
  });

  it("staging the folder by hand does the same and says which folders it left out", async () => {
    makeRepo(join(outer, "Third"), "t.md");
    const res = await runDirect(req("stage-file", { path: "Third" }), d());
    expect(res.data!["nestedExcluded"]).toBe("Third");
    expect(parseStatusPorcelainV2(res.data!["branchInfo"]!).staged).toEqual([]);
    expect(excludeOf(outer)).toContain("/Third/");
  });

  it("leaves a submodule the user set up themselves alone", async () => {
    makeRepo(join(outer, "Sub"), "s.md");
    writeFileSync(join(outer, ".gitmodules"), '[submodule "Sub"]\n\tpath = Sub\n\turl = ../somewhere\n');
    const res = await runDirect(req("stage-all"), d());
    expect(res.ok).toBe(true);
    expect(run(outer, "ls-files", "-s", "Sub")).toContain("160000");
    expect(excludeOf(outer)).not.toContain("/Sub/");
  });

  it("from the inner side: the outer excludes the whole folder when it tracks nothing there", async () => {
    const inner = join(outer, "Fresh");
    makeRepo(inner, "f.md");
    await excludeFromOuterRepo(d(inner), outer, "Fresh", "Fresh/.obsidian");
    expect(excludeOf(outer)).toContain("/Fresh/");
    expect(excludeOf(outer)).not.toContain("/Fresh/.git/");
  });

  it("from the inner side: only the machinery is excluded when the outer already tracks the notes", async () => {
    const inner = join(outer, "Project");
    mkdirSync(inner);
    writeFileSync(join(inner, "notes.md"), "n\n");
    run(outer, "add", "Project/notes.md");
    run(outer, "commit", "-q", "-m", "project notes");
    run(inner, "init", "-q", "-b", "main");
    await excludeFromOuterRepo(d(inner), outer, "Project", "Project/.obsidian");
    await excludeFromOuterRepo(d(inner), outer, "Project", "Project/.obsidian");
    const lines = excludeOf(outer);
    expect(lines.filter((l) => l === "/Project/.git/")).toHaveLength(1);
    expect(lines).toContain("/Project/.obsidian/");
    expect(lines).not.toContain("/Project/");
    // The outer still takes new notes from that folder.
    writeFileSync(join(inner, "more.md"), "m\n");
    const res = await runDirect(req("stage-all"), d());
    expect(parseStatusPorcelainV2(res.data!["branchInfo"]!).staged.map((e) => e.path)).toContain("Project/more.md");
  });
});

describe.skipIf(!haveGit)("leaving local-only states: commits that cannot be pushed, a rebase", { timeout: 60_000 }, () => {
  const root = mkdtempSync(join(tmpdir(), "ngb-direct-undo-"));
  const remote = join(root, "remote.git");
  const here = join(root, "here");
  const globalConfig = join(root, "global.gitconfig");
  const run = (cwd: string, ...args: string[]): string =>
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", ...args], { cwd, encoding: "utf8" });
  // Every git the backend starts reads this file as the user's own settings,
  // so the test can change "global" settings without touching the machine's.
  const isolated: Exec = (f, args, opts = {}) => realExec(f, args, { ...opts, env: { ...(opts.env ?? {}), GIT_CONFIG_GLOBAL: globalConfig } });
  const d = (over: Partial<DirectDeps> = {}): DirectDeps => deps({ exec: isolated, repoDir: here, ...over });
  const go = (action: string, args: Record<string, unknown> = {}) => runDirect(req(action, args), d());
  const statusOf = (data: Record<string, string> | undefined) => parseStatusPorcelainV2(data!["branchInfo"]!);
  const file = (...parts: string[]): string => join(here, ...parts);
  const head = (): string => run(here, "rev-parse", "HEAD").trim();

  mkdirSync(remote);
  writeFileSync(globalConfig, "[user]\n\tname = Global\n\temail = global@example.com\n");
  run(remote, "init", "-q", "--bare", "-b", "main");
  run(root, "clone", "-q", remote, "here");
  run(here, "config", "core.autocrlf", "false");
  writeFileSync(file("note.md"), "one\ntwo\nthree\n");
  run(here, "add", ".");
  run(here, "commit", "-q", "-m", "first");
  run(here, "push", "-q", "-u", "origin", "main");
  const pushed = head();

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("puts the branch back on the remote's, keeps every file and leaves a backup branch", async () => {
    writeFileSync(file("note.md"), "one\ntwo\nthree\nfour\n");
    run(here, "commit", "-q", "-am", "local one");
    writeFileSync(file("new.md"), "n\n");
    run(here, "add", ".");
    run(here, "commit", "-q", "-m", "local two");
    const abandoned = head();
    const res = await go("repair-reset-upstream");
    expect(res.ok).toBe(true);
    expect(res.data).toMatchObject({ oldHead: abandoned, newHead: pushed });
    expect(head()).toBe(pushed);
    expect(readFileSync(file("note.md"), "utf8")).toBe("one\ntwo\nthree\nfour\n");
    expect(readFileSync(file("new.md"), "utf8")).toBe("n\n");
    const st = statusOf(res.data);
    expect(st).toMatchObject({ ahead: 0, behind: 0 });
    expect(st.unstaged.map((e) => e.path)).toEqual(["note.md"]);
    expect(st.untracked).toEqual(["new.md"]);
    const backup = res.data!["backupRef"]!;
    expect(backup).toMatch(/^ngb-rescue-\d{8}T\d{6}Z$/);
    expect(run(here, "rev-parse", backup).trim()).toBe(abandoned);
    expect(res.data!["rescueBranches"]).toBe(backup);

    // The backup can be deleted through its own action, and nothing else can.
    expect((await go("repair-drop-backup", { ref: "main" })).error?.code).toBe("BAD_REQUEST");
    expect((await go("repair-drop-backup", { ref: "ngb-rescue-19990101T000000Z" })).error?.message).toContain("no backup branch");
    const dropped = await go("repair-drop-backup", { ref: backup });
    expect(dropped.data).toMatchObject({ droppedRef: backup, rescueBranches: "" });
    run(here, "checkout", "-q", "--", "note.md");
    rmSync(file("new.md"));
  });

  it("refuses without an upstream and on a detached HEAD, and moves nothing", async () => {
    run(here, "checkout", "-q", "-b", "loose");
    expect((await go("repair-reset-upstream")).error?.message).toContain("no upstream");
    run(here, "checkout", "-q", "--detach");
    expect((await go("repair-reset-upstream")).error?.message).toContain("Detached HEAD");
    run(here, "checkout", "-q", "main");
    run(here, "branch", "-q", "-D", "loose");
    expect(head()).toBe(pushed);
    expect(run(here, "for-each-ref", "refs/heads/ngb-rescue-*")).toBe("");
  });

  /** A rebase stopped on a conflict, the way a terminal would leave it. */
  const stoppedRebase = (): string => {
    run(here, "checkout", "-q", "-B", "topic", pushed);
    writeFileSync(file("note.md"), "one\nTOPIC\nthree\n");
    run(here, "commit", "-q", "-am", "topic edit");
    const topic = head();
    run(here, "checkout", "-q", "main");
    run(here, "reset", "-q", "--hard", pushed);
    writeFileSync(file("note.md"), "one\nMAIN\nthree\n");
    run(here, "commit", "-q", "-am", "main edit");
    run(here, "checkout", "-q", "topic");
    try {
      run(here, "rebase", "main");
    } catch {
      /* the conflict is the point */
    }
    return topic;
  };

  it("aborts a rebase that was started elsewhere and puts the branch back", async () => {
    const topic = stoppedRebase();
    expect(statusOf((await go("status")).data).conflicted.map((e) => e.path)).toEqual(["note.md"]);
    expect((await go("repair-reset-upstream")).error?.code).toBe("CONFLICT");
    const res = await go("abort-rebase");
    expect(res.data).toMatchObject({ rebaseInProgress: "false" });
    expect(head()).toBe(topic);
    expect(readFileSync(file("note.md"), "utf8")).toBe("one\nTOPIC\nthree\n");
    expect((await go("abort-rebase")).error?.code).toBe("BAD_REQUEST");
    expect((await go("continue-rebase")).error?.code).toBe("BAD_REQUEST");
  });

  it("continues a rebase only once nothing is conflicted", async () => {
    stoppedRebase();
    const early = await go("continue-rebase");
    expect(early.error?.code).toBe("CONFLICT");
    expect(early.error?.message).toContain("1 file(s) are still conflicted");
    expect(early.data?.["rebaseInProgress"]).toBe("true");
    await go("resolve-conflict", { path: "note.md", side: "theirs" });
    const res = await go("continue-rebase");
    expect(res.ok).toBe(true);
    expect(res.data).toMatchObject({ rebaseInProgress: "false" });
    expect(run(here, "log", "--format=%s", "-2").trim().split("\n")).toEqual(["topic edit", "main edit"]);
    run(here, "checkout", "-q", "main");
    run(here, "reset", "-q", "--hard", pushed);
  });

  it("reports what git says about the repository and nothing secret", async () => {
    run(here, "remote", "set-url", "origin", "https://user:ghp_abcdefgh12345678@example.com/u/r.git");
    run(here, "config", "credential.helper", "store --file=/secret/place");
    const res = await go("diagnostics");
    expect(res.ok).toBe(true);
    expect(res.data).toMatchObject({ insideWorkTree: "true", sparsePatternCount: "0", skipWorktreeCount: "0" });
    expect(res.data!["gitVersion"]).toMatch(/^git version /);
    expect(res.data!["authMethod"]).toContain("embedded");
    const all = JSON.stringify(res.data);
    expect(all).not.toContain("ghp_abcdefgh12345678");
    expect(all).not.toContain("/secret/place");
    // An account name alone is not a secret, and is not reported as one.
    run(here, "remote", "set-url", "origin", "https://some-user@example.com/u/r.git");
    const named = await go("diagnostics");
    expect(named.data!["authMethod"]).toContain("names an account");
    expect(named.data!["authMethod"]).not.toContain("embedded");
    run(here, "remote", "set-url", "origin", remote);
    run(here, "config", "--unset", "credential.helper");
  });

  it("tells an account name in an address from a secret in it", () => {
    for (const u of ["https://github.com/u/r.git", "https://some-user@github.com/u/r.git", "git@github.com:u/r.git"]) {
      expect(secretInAddress(u)).toBe(false);
    }
    for (const u of [
      "https://user:password@github.com/u/r.git",
      "https://ghp_abcdefgh12345678@github.com/u/r.git",
      "https://github_pat_11AAAA@github.com/u/r.git",
      `https://${"a".repeat(40)}@github.com/u/r.git`,
    ]) {
      expect(secretInAddress(u)).toBe(true);
    }
  });

  it("removes the global identity only when the repository has its own", async () => {
    const refused = await go("identity-drop-global");
    expect(refused.error?.message).toContain("no local identity");
    expect(readFileSync(globalConfig, "utf8")).toContain("global@example.com");
    run(here, "config", "user.name", "Local");
    run(here, "config", "user.email", "local@example.com");
    const res = await go("identity-drop-global");
    expect(res.data).toMatchObject({ identityDroppedGlobal: "true", userNameScopes: "local", userEmailScopes: "local" });
    expect(readFileSync(globalConfig, "utf8")).not.toContain("global@example.com");
  });
});

describe("validRemoteUrl and validBranchName", () => {
  it("takes the four forms a remote can have and refuses a login inside the address", () => {
    for (const u of ["https://github.com/u/r.git", "ssh://git@host/path/r.git", "git@github.com:u/r.git", "file:///C:/repos/r.git"]) {
      expect(validRemoteUrl(u)).toBe(true);
    }
    for (const u of [
      "",
      "-upload-pack=x",
      "https://user:secret@host/r.git",
      "https://token@host/r.git",
      "ext::sh -c x",
      "http://host/r.git",
      "C:\\repos\\r.git",
      "https://host/a b.git",
    ]) {
      expect(validRemoteUrl(u)).toBe(false);
    }
  });

  it("takes ordinary branch names only", () => {
    for (const b of ["main", "feature/x", "v1.2_rc-3"]) expect(validBranchName(b)).toBe(true);
    for (const b of ["", "-main", "a..b", "x.lock", "a/", "a//b", "has space", "x".repeat(101)]) expect(validBranchName(b)).toBe(false);
  });
});

describe.skipIf(!haveGit)("giving a vault a repository: create, remote, clone", { timeout: 120_000 }, () => {
  const root = mkdtempSync(join(tmpdir(), "ngb-direct-setup-"));
  const RUNTIME = ".obsidian/plugins/native-git-bridge/runtime";
  const run = (cwd: string, ...args: string[]): string =>
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "core.autocrlf=false", ...args], {
      cwd,
      encoding: "utf8",
    });
  const fileUrl = (dir: string): string => "file:///" + dir.replace(/\\/g, "/").replace(/^\//, "");
  let n = 0;
  /** A folder with a note and Obsidian's settings in it, the way a vault looks before git. */
  const newVault = (): string => {
    const dir = join(root, `vault${++n}`);
    mkdirSync(join(dir, ...RUNTIME.split("/")), { recursive: true });
    writeFileSync(join(dir, ".obsidian", "app.json"), "{}\n");
    writeFileSync(join(dir, "mine.md"), "written here\n");
    return dir;
  };
  /** The deps the bridge would build for that vault: a repository only if there is one. */
  const d = (vault: string, over: Partial<DirectDeps> = {}): DirectDeps =>
    deps({
      exec: realExec,
      vaultDir: vault,
      repoDir: existsSync(join(vault, ".git")) ? vault : "",
      runtimeInRepo: RUNTIME,
      runtimeDir: join(vault, ...RUNTIME.split("/")),
      ...over,
    });
  const go = (vault: string, action: string, args: Record<string, unknown> = {}, over: Partial<DirectDeps> = {}) =>
    runDirect(req(action, args), d(vault, over));
  const statusOf = (data: Record<string, string> | undefined) => parseStatusPorcelainV2(data!["branchInfo"]!);
  const identify = (vault: string): void => {
    run(vault, "config", "user.name", "T");
    run(vault, "config", "user.email", "t@example.com");
    run(vault, "config", "core.autocrlf", "false");
  };

  // A remote with two branches and a history, and an empty one.
  const remote = join(root, "remote.git");
  const emptyRemote = join(root, "empty.git");
  const seed = join(root, "seed");
  mkdirSync(remote);
  mkdirSync(emptyRemote);
  run(remote, "init", "-q", "--bare", "-b", "main");
  run(emptyRemote, "init", "-q", "--bare", "-b", "main");
  run(root, "clone", "-q", remote, "seed");
  mkdirSync(join(seed, "Notes"));
  writeFileSync(join(seed, "Notes", "theirs.md"), "from the remote\n");
  writeFileSync(join(seed, "mine.md"), "the remote's version\n");
  run(seed, "add", ".");
  run(seed, "commit", "-q", "-m", "remote: first");
  run(seed, "push", "-q", "-u", "origin", "main");
  run(seed, "checkout", "-q", "-b", "draft");
  writeFileSync(join(seed, "draft.md"), "d\n");
  run(seed, "add", ".");
  run(seed, "commit", "-q", "-m", "remote: draft");
  run(seed, "push", "-q", "-u", "origin", "draft");
  const remoteMain = run(remote, "rev-parse", "main").trim();

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("creates an empty repository, with the queue folder and the trash excluded from the start", async () => {
    const vault = newVault();
    const res = await go(vault, "init-repo", { branch: "main" });
    expect(res.ok).toBe(true);
    // No commit yet is an empty history, not a failure.
    expect((await go(vault, "repo-log", {})).data).toMatchObject({ log: "" });
    expect((await go(vault, "file-log", { path: "mine.md" })).data).toMatchObject({ log: "" });
    expect(res.data).toMatchObject({ initialised: "true", branch: "main", committed: "false", stagedExisting: "false" });
    expect(run(vault, "symbolic-ref", "--short", "HEAD").trim()).toBe("main");
    const exclude = readFileSync(join(vault, ".git", "info", "exclude"), "utf8").split("\n");
    expect(exclude).toEqual(expect.arrayContaining([`/${RUNTIME}/`, ".trash/"]));
    expect(statusOf(res.data).untracked.sort()).toEqual([".obsidian/", "mine.md"]);
    // A second time is refused, and so is a bad branch name anywhere.
    expect((await go(vault, "init-repo", { branch: "main" })).error?.code).toBe("REPO_EXISTS");
    expect((await go(newVault(), "init-repo", { branch: "-x" })).error?.code).toBe("BAD_REQUEST");
  });

  it("creates one with what the vault holds staged, or committed when asked", async () => {
    const staged = newVault();
    let res = await go(staged, "init-repo", { branch: "main", stageExisting: true, protectedPaths: [] });
    expect(res.data).toMatchObject({ stagedExisting: "true", committed: "false" });
    expect(statusOf(res.data).staged.map((e) => e.path).sort()).toEqual([".obsidian/app.json", "mine.md"]);

    const committed = newVault();
    writeFileSync(join(root, "identity.gitconfig"), "[user]\n\tname = T\n\temail = t@example.com\n");
    const withIdentity: Exec = (f, a, o = {}) =>
      realExec(f, a, { ...o, env: { ...(o.env ?? {}), GIT_CONFIG_GLOBAL: join(root, "identity.gitconfig") } });
    res = await go(committed, "init-repo", { branch: "trunk", initialCommit: true }, { exec: withIdentity });
    expect(res.data).toMatchObject({ committed: "true", branch: "trunk" });
    expect(run(committed, "log", "-1", "--format=%s").trim()).toBe("Initial commit (native git bridge)");
    expect(run(committed, "ls-files").trim().split("\n").sort()).toEqual([".obsidian/app.json", "mine.md"]);
  });

  it("says the repository exists when the first commit could not be made", async () => {
    const vault = newVault();
    writeFileSync(join(root, "nobody.gitconfig"), "");
    const nobody: Exec = (f, a, o = {}) =>
      realExec(f, a, {
        ...o,
        env: { ...(o.env ?? {}), GIT_CONFIG_GLOBAL: join(root, "nobody.gitconfig"), GIT_CONFIG_NOSYSTEM: "1" },
      });
    const res = await go(vault, "init-repo", { branch: "main", initialCommit: true }, { exec: nobody });
    expect(res.ok).toBe(false);
    expect(res.error?.message).toContain("The repository was created (main)");
    expect(res.data).toMatchObject({ initialised: "true", committed: "false" });
    expect(existsSync(join(vault, ".git"))).toBe(true);
  });

  it("lists a remote's branches and its default before anything exists here", async () => {
    const vault = newVault();
    const res = await go(vault, "remote-branches", { url: fileUrl(remote) });
    expect(res.data!["branches"]!.split("\n").sort()).toEqual(["draft", "main"]);
    expect(res.data!["defaultBranch"]).toBe("main");
    expect(existsSync(join(vault, ".git"))).toBe(false);
    expect((await go(vault, "remote-branches", { url: fileUrl(join(root, "nowhere.git")) })).error?.code).toBe("GIT_FAILED");
    expect((await go(vault, "remote-branches", { url: "https://user:pw@example.com/r.git" })).error?.code).toBe("BAD_REQUEST");
  });

  it("sets and changes the remote, and reports what the remote holds", async () => {
    const vault = newVault();
    await go(vault, "init-repo", { branch: "main" });
    let res = await go(vault, "set-remote", { url: fileUrl(remote) });
    expect(res.data).toMatchObject({ remoteSet: "true", previousRemote: "", remoteReachable: "true", localCommits: "false" });
    expect(res.data!["remoteBranches"]!.split("\n").sort()).toEqual(["draft", "main"]);
    res = await go(vault, "set-remote", { url: fileUrl(join(root, "nowhere.git")) });
    expect(res.ok).toBe(true);
    expect(res.data).toMatchObject({ remoteReachable: "false", remoteBranches: "" });
    expect(res.data!["previousRemote"]).toContain("remote.git");
    expect((await go(vault, "set-remote", { url: "ext::sh -c x" })).error?.code).toBe("BAD_REQUEST");
    expect((await go(newVault(), "set-remote", { url: fileUrl(remote) })).error?.code).toBe("REPO_MISSING");
  });

  it("makes a branch with commits follow the remote's branch of the same name", async () => {
    const vault = newVault();
    await go(vault, "init-repo", { branch: "main" });
    identify(vault);
    expect((await go(vault, "commit", { message: "own history" })).ok).toBe(true);
    expect((await go(vault, "set-remote", { url: fileUrl(remote) })).ok).toBe(true);
    expect(run(vault, "config", "--get", "branch.main.remote").trim()).toBe("origin");
    expect(run(vault, "config", "--get", "branch.main.merge").trim()).toBe("refs/heads/main");
  });

  it("takes a remote's history into a new repository and keeps the vault's own files", async () => {
    const vault = newVault();
    await go(vault, "init-repo", { branch: "main" });
    identify(vault);
    await go(vault, "set-remote", { url: fileUrl(remote) });
    const res = await go(vault, "adopt-remote", {});
    expect(res.ok).toBe(true);
    expect(res.data).toMatchObject({ adopted: "true", branch: "main", collisions: "mine.md" });
    expect(run(vault, "rev-parse", "HEAD").trim()).toBe(remoteMain);
    expect(readFileSync(join(vault, "mine.md"), "utf8")).toBe("written here\n");
    expect(readFileSync(join(vault, "Notes", "theirs.md"), "utf8")).toBe("from the remote\n");
    expect(statusOf(res.data).unstaged.map((e) => e.path)).toEqual(["mine.md"]);
    expect(run(vault, "rev-parse", "--abbrev-ref", "@{upstream}").trim()).toBe("origin/main");
    // Once there are commits here, the two histories are unrelated.
    expect((await go(vault, "adopt-remote", {})).error?.message).toContain("already has commits");
  });

  it("adopting an empty remote, or one without the branch asked for, changes nothing", async () => {
    const vault = newVault();
    await go(vault, "init-repo", { branch: "main" });
    await go(vault, "set-remote", { url: fileUrl(emptyRemote) });
    expect((await go(vault, "adopt-remote", {})).data).toMatchObject({ adopted: "false", empty: "true" });
    await go(vault, "set-remote", { url: fileUrl(remote) });
    expect((await go(vault, "adopt-remote", { branch: "nope" })).error?.code).toBe("BAD_REQUEST");
    expect(run(vault, "status", "--porcelain").trim().split("\n").sort()).toEqual(["?? .obsidian/", "?? mine.md"]);
  });

  it("clones into a vault that holds files, writing over none of them", async () => {
    const vault = newVault();
    const res = await go(vault, "clone-into-vault", { url: fileUrl(remote), stageExisting: true, protectedPaths: [] });
    expect(res.ok).toBe(true);
    expect(res.data).toMatchObject({
      cloned: "true",
      branch: "main",
      collisions: "mine.md",
      configDirTracked: "false",
      previousGit: "",
      stagedExisting: "true",
    });
    expect(run(vault, "rev-parse", "HEAD").trim()).toBe(remoteMain);
    expect(readFileSync(join(vault, "mine.md"), "utf8")).toBe("written here\n");
    // A fresh clone follows the machine's own line-ending setting, which on Windows is usually CRLF.
    expect(readFileSync(join(vault, "Notes", "theirs.md"), "utf8").replace(/\r\n/g, "\n")).toBe("from the remote\n");
    expect(run(vault, "rev-parse", "--abbrev-ref", "@{upstream}").trim()).toBe("origin/main");
    expect(run(vault, "config", "--get", "core.bare").trim()).toBe("false");
    // The vault's own version is staged as a change; its settings are staged as new.
    expect(statusOf(res.data).staged.map((e) => e.path).sort()).toEqual([".obsidian/app.json", "mine.md"]);
    expect(existsSync(join(vault, ...RUNTIME.split("/"), "clone-tmp"))).toBe(false);
    expect(readFileSync(join(vault, ".git", "info", "exclude"), "utf8")).toContain(`/${RUNTIME}/`);
  });

  it("clones the branch that was asked for, and refuses one the remote does not have", async () => {
    const vault = newVault();
    const res = await go(vault, "clone-into-vault", { url: fileUrl(remote), branch: "draft" });
    expect(res.data).toMatchObject({ branch: "draft" });
    expect(existsSync(join(vault, "draft.md"))).toBe(true);
    const other = newVault();
    const refused = await go(other, "clone-into-vault", { url: fileUrl(remote), branch: "nope" });
    expect(refused.error?.message).toContain("Nothing was written into the vault");
    expect(existsSync(join(other, ".git"))).toBe(false);
    expect(readdirSync(other).sort()).toEqual([".obsidian", "mine.md"]);
  });

  it("a clone that fails leaves the vault and its repository exactly as they were", async () => {
    const vault = newVault();
    await go(vault, "init-repo", { branch: "main" });
    identify(vault);
    run(vault, "add", "mine.md");
    run(vault, "commit", "-q", "-m", "only here");
    const before = run(vault, "rev-parse", "HEAD").trim();
    const refused = await go(vault, "clone-into-vault", { url: fileUrl(remote) });
    expect(refused.error?.code).toBe("REPO_EXISTS");
    const failed = await go(vault, "clone-into-vault", { url: fileUrl(join(root, "nowhere.git")), replaceExisting: true });
    expect(failed.error?.code).toBe("GIT_FAILED");
    expect(run(vault, "rev-parse", "HEAD").trim()).toBe(before);
    expect(readdirSync(join(vault, ...RUNTIME.split("/"))).filter((f) => f.startsWith("previous-git"))).toEqual([]);
  });

  it("replacing a repository moves the old one aside, with a note of what it held", async () => {
    const vault = newVault();
    await go(vault, "init-repo", { branch: "main" });
    identify(vault);
    run(vault, "add", "mine.md");
    run(vault, "commit", "-q", "-m", "only here");
    const old = run(vault, "rev-parse", "HEAD").trim();
    // A file identical on both sides is no decision for anybody.
    writeFileSync(join(vault, "Notes-same.md"), "x\n");
    mkdirSync(join(vault, "Notes"), { recursive: true });
    writeFileSync(join(vault, "Notes", "theirs.md"), "from the remote\n");
    const res = await go(vault, "clone-into-vault", { url: fileUrl(remote), replaceExisting: true });
    expect(res.ok).toBe(true);
    expect(res.data!["collisions"]).toBe("mine.md");
    expect(run(vault, "rev-parse", "HEAD").trim()).toBe(remoteMain);
    const name = res.data!["previousGit"]!;
    expect(name).toMatch(/^previous-git-\d{8}T\d{6}Z$/);
    const aside = join(vault, ...RUNTIME.split("/"), name);
    expect(execFileSync("git", ["--git-dir", aside, "rev-parse", "main"], { encoding: "utf8" }).trim()).toBe(old);
    const manifest = JSON.parse(readFileSync(`${aside}.json`, "utf8")) as Record<string, unknown>;
    expect(manifest).toMatchObject({ dir: name, commits: 1, branch: "main" });
    expect(String(manifest["lastCommit"])).toContain("only here");
    expect(readFileSync(join(vault, "mine.md"), "utf8")).toBe("written here\n");
  });

  it("an unfinished download is neither used nor wiped until the user says which", async () => {
    const vault = newVault();
    const tmpRepo = join(vault, ...RUNTIME.split("/"), "clone-tmp", "repo");
    mkdirSync(tmpRepo, { recursive: true });
    run(tmpRepo, "init", "-q", "-b", "main");
    run(tmpRepo, "remote", "add", "origin", fileUrl(remote));
    const asked = await go(vault, "clone-into-vault", { url: fileUrl(remote) });
    expect(asked.error?.code).toBe("CLONE_UNFINISHED");
    expect(existsSync(tmpRepo)).toBe(true);
    expect(existsSync(join(vault, ".git"))).toBe(false);
    const resumed = await go(vault, "clone-into-vault", { url: fileUrl(remote), resume: true });
    expect(resumed.ok).toBe(true);
    expect(run(vault, "rev-parse", "HEAD").trim()).toBe(remoteMain);
    expect(run(vault, "rev-parse", "--abbrev-ref", "@{upstream}").trim()).toBe("origin/main");
  });

  it("an empty remote gives a repository with nothing in it yet", async () => {
    const vault = newVault();
    const res = await go(vault, "clone-into-vault", { url: fileUrl(emptyRemote) });
    expect(res.data).toMatchObject({ cloned: "true", empty: "true" });
    expect(readFileSync(join(vault, "mine.md"), "utf8")).toBe("written here\n");
  });
});

describe.skipIf(!haveGit)("a vault that is one folder of a larger repository", { timeout: 60_000 }, () => {
  const root = mkdtempSync(join(tmpdir(), "ngb-direct-outside-"));
  const repo = join(root, "repo");
  const g = (...args: string[]): string =>
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", ...args], { cwd: repo, encoding: "utf8" });
  const d = (vaultInRepo: string): DirectDeps => deps({ exec: realExec, repoDir: repo, vaultInRepo });
  const file = (...parts: string[]): string => join(repo, ...parts);

  for (const dir of ["docs", "src", "tools"]) mkdirSync(file(dir), { recursive: true });
  g("init", "-q", "-b", "main");
  writeFileSync(file("docs", "note.md"), "n\n");
  writeFileSync(file("src", "main.c"), "c\n");
  writeFileSync(file("tools", "run.sh"), "s\n");
  writeFileSync(file("README.md"), "r\n");
  g("add", ".");
  g("commit", "-q", "-m", "first");
  mkdirSync(file("build"));
  writeFileSync(file("build", "out.bin"), "b\n");
  writeFileSync(file("scratch.txt"), "s\n");

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("refuses when the vault is the repository itself", async () => {
    expect((await runDirect(req("hide-outside-vault"), d(""))).error?.code).toBe("BAD_REQUEST");
  });

  it("refuses while a folder it would hide holds staged work, and hides nothing", async () => {
    writeFileSync(file("src", "new.c"), "n\n");
    g("add", "src/new.c");
    const res = await runDirect(req("hide-outside-vault"), d("docs"));
    expect(res.error?.stdout).toBe("src");
    expect(existsSync(file("tools", "run.sh"))).toBe(true);
    g("reset", "-q");
    rmSync(file("src", "new.c"));
  });

  it("hides the tracked folders, excludes the untracked entries and leaves the vault and top-level files", async () => {
    const res = await runDirect(req("hide-outside-vault"), d("docs"));
    expect(res.ok).toBe(true);
    expect(res.data!["hiddenOutside"]!.split("\n").sort()).toEqual(["src", "tools"]);
    expect(res.data!["excludedOutside"]!.split("\n").sort()).toEqual(["build", "scratch.txt"]);
    expect(res.data).toMatchObject({ vaultTopFolder: "docs", sparseList: "/*\n!/src\n!/tools" });
    expect(existsSync(file("src", "main.c"))).toBe(false);
    expect(existsSync(file("docs", "note.md"))).toBe(true);
    expect(existsSync(file("README.md"))).toBe(true);
    // Untracked entries are left on disk; they only stop showing as changes.
    expect(existsSync(file("build", "out.bin"))).toBe(true);
    expect(parseStatusPorcelainV2(res.data!["branchInfo"]!).untracked).toEqual([]);
    expect(res.data!["excludeList"]!.split("\n")).toEqual(expect.arrayContaining(["/build/", "/scratch.txt"]));
    // A second time finds nothing left to do and says so.
    const again = await runDirect(req("hide-outside-vault"), d("docs"));
    expect(again.data).toMatchObject({ hiddenOutside: "", excludedOutside: "" });
  });
});

describe.skipIf(!haveGit)("how much the repository holds on this computer", { timeout: 120_000 }, () => {
  const root = mkdtempSync(join(tmpdir(), "ngb-direct-footprint-"));
  const remote = join(root, "remote.git");
  const seed = join(root, "seed");
  const here = join(root, "here");
  const run = (cwd: string, ...args: string[]): string =>
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "core.autocrlf=false", ...args], {
      cwd,
      encoding: "utf8",
    });
  const fileUrl = (dir: string): string => "file:///" + dir.replace(/\\/g, "/").replace(/^\//, "");
  const go = (action: string, args: Record<string, unknown> = {}) =>
    runDirect(req(action, args), deps({ exec: realExec, repoDir: here, vaultDir: here }));
  const commitCount = (): number => Number(run(here, "rev-list", "--count", "HEAD").trim());
  const packFolder = join(here, ".git", "objects", "pack");

  // A remote with five commits, reached through file:// so that depth and
  // filters are served the way a real server serves them.
  mkdirSync(remote);
  run(remote, "init", "-q", "--bare", "-b", "main");
  run(remote, "config", "uploadpack.allowFilter", "true");
  run(remote, "config", "uploadpack.allowAnySHA1InWant", "true");
  run(root, "clone", "-q", remote, "seed");
  for (let i = 1; i <= 5; i++) {
    writeFileSync(join(seed, `note${i}.md`), `content of note ${i}\n`.repeat(50));
    // One file rewritten in every commit: its older versions are the content
    // a partial clone can drop. What is checked out is always kept.
    writeFileSync(join(seed, "changing.md"), `version ${i}\n`.repeat(50));
    run(seed, "add", ".");
    run(seed, "commit", "-q", "-m", `commit ${i}`);
  }
  run(seed, "push", "-q", "-u", "origin", "main");
  run(root, "clone", "-q", fileUrl(remote), "here");
  run(here, "config", "user.name", "T");
  run(here, "config", "user.email", "t@example.com");

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("reports what the object store holds, pack files and leftovers included", async () => {
    writeFileSync(join(packFolder, "tmp_pack_ABC123"), "x".repeat(4096));
    const res = await go("maintenance-scan");
    expect(res.ok).toBe(true);
    expect(res.data!["countObjects"]).toMatch(/^count: \d+/m);
    expect(res.data!["countObjects"]).toContain("garbage: 1");
    expect(res.data!["packFiles"]!.split("\n")).toContain("4096\ttmp_pack_ABC123");
    expect(res.data!["packFiles"]).toMatch(/\d+\tpack-[0-9a-f]+\.pack/);
    expect(Number(res.data!["blobDiskKb"])).toBeGreaterThanOrEqual(0);
  });

  it("prune removes the leftover of an interrupted download and no real pack", async () => {
    const packsBefore = readdirSync(packFolder).filter((f) => f.endsWith(".pack"));
    const res = await go("maintenance-prune", { expire: "now" });
    expect(res.data!["removedTmp"]).toBe("4096\ttmp_pack_ABC123");
    expect(existsSync(join(packFolder, "tmp_pack_ABC123"))).toBe(false);
    expect(readdirSync(packFolder).filter((f) => f.endsWith(".pack"))).toEqual(packsBefore);
    expect(res.data!["countObjects"]).toContain("garbage: 0");
    expect((await go("maintenance-prune", { expire: "yesterday" })).error?.code).toBe("BAD_REQUEST");
  });

  it("repack leaves one pack and a repository git still calls sound", async () => {
    writeFileSync(join(here, "local.md"), "l\n");
    run(here, "add", ".");
    run(here, "commit", "-q", "-m", "local");
    run(here, "push", "-q");
    const res = await go("maintenance-repack");
    expect(res.data).toMatchObject({ repackFilter: "none" });
    expect(readdirSync(packFolder).filter((f) => f.endsWith(".pack"))).toHaveLength(1);
    expect(() => run(here, "fsck", "--no-dangling")).not.toThrow();
    expect(commitCount()).toBe(6);
  });

  it("shallow keeps the newest commits here and leaves the remote whole; unshallow brings the rest back", async () => {
    expect((await go("repo-shallow", { depth: "0" })).error?.code).toBe("BAD_REQUEST");
    expect((await go("repo-shallow", { depth: "2; rm" })).error?.code).toBe("BAD_REQUEST");
    const res = await go("repo-shallow", { depth: 2 });
    expect(res.ok).toBe(true);
    expect(res.data).toMatchObject({ shallowDepth: "2", shallow: "true" });
    expect(commitCount()).toBe(2);
    expect(Number(run(remote, "rev-list", "--count", "main").trim())).toBe(6);
    const back = await go("repo-unshallow");
    expect(back.data).toMatchObject({ shallow: "false" });
    expect(commitCount()).toBe(6);
  });

  it("partial clone is switched on and off, and the repository stays whole both ways", async () => {
    const res = await go("repo-partial-enable");
    expect(res.ok).toBe(true);
    expect(res.data).toMatchObject({ partialFilter: "blob:none" });
    // "Shed" is claimed only when the packs really got smaller.
    const packed = (): number => Number(/^size-pack: (\d+)/m.exec(run(here, "count-objects", "-v"))?.[1]);
    const missingNow = run(here, "rev-list", "--objects", "--missing=print", "--all").includes("\n?");
    expect(res.data!["partialShed"]).toBe(String(missingNow));
    expect(packed()).toBeGreaterThan(0);
    expect(run(here, "config", "--get", "extensions.partialClone").trim()).toBe("origin");
    // The files on disk are untouched.
    expect(readFileSync(join(here, "note1.md"), "utf8")).toContain("content of note 1");
    // With git 2.45 the repack moves the filtered content into a pack of its
    // own and deletes none of it, so nothing is missing yet. What this test
    // holds is that every old version can still be read, whichever git ran.
    expect(run(here, "cat-file", "-p", "HEAD~3:changing.md")).toContain("version 3");

    const missing = (): number =>
      run(here, "rev-list", "--objects", "--missing=print", "--all")
        .split("\n")
        .filter((l) => l.startsWith("?")).length;
    const off = await go("repo-partial-disable");
    expect(off.ok).toBe(true);
    expect(off.data).toMatchObject({ partialFilter: "" });
    expect(missing()).toBe(0);
    expect(readdirSync(packFolder).filter((f) => f.endsWith(".promisor"))).toEqual([]);
    expect(() => run(here, "fsck", "--no-dangling")).not.toThrow();
  });

  it("partial clone keeps content that only this computer has", async () => {
    writeFileSync(join(here, "unpushed.md"), "only here\n");
    run(here, "add", ".");
    run(here, "commit", "-q", "-m", "not pushed");
    const res = await go("repo-partial-enable");
    expect(res.data).toMatchObject({ partialShed: "false" });
    expect((await go("maintenance-repack")).data!["repackFilter"]).toBe("kept (unpushed commits: 1)");
    expect(run(here, "cat-file", "-p", "HEAD:unpushed.md")).toBe("only here\n");
    await go("repo-partial-disable");
  });

  it("partial clone is refused where there is no remote to promise the content", async () => {
    const lonely = join(root, "lonely");
    mkdirSync(lonely);
    run(lonely, "init", "-q", "-b", "main");
    const res = await runDirect(req("repo-partial-enable"), deps({ exec: realExec, repoDir: lonely, vaultDir: lonely }));
    expect(res.error?.code).toBe("BAD_REQUEST");
  });
});

describe.skipIf(!haveGit)("repair: what is wrong, and the steps that put it right", { timeout: 120_000 }, () => {
  const root = mkdtempSync(join(tmpdir(), "ngb-direct-repair-"));
  const remote = join(root, "remote.git");
  const here = join(root, "here");
  const RUNTIME = join(here, ".obsidian", "plugins", "native-git-bridge", "runtime");
  const run = (cwd: string, ...args: string[]): string =>
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "core.autocrlf=false", ...args], {
      cwd,
      encoding: "utf8",
    });
  const fileUrl = (dir: string): string => "file:///" + dir.replace(/\\/g, "/").replace(/^\//, "");
  const d = (over: Partial<DirectDeps> = {}): DirectDeps =>
    deps({ exec: realExec, repoDir: here, vaultDir: here, runtimeDir: RUNTIME, ...over });
  const go = (action: string, args: Record<string, unknown> = {}, over: Partial<DirectDeps> = {}) =>
    runDirect(req(action, args), d(over));
  const objectFile = (oid: string): string => join(here, ".git", "objects", oid.slice(0, 2), oid.slice(2));

  mkdirSync(remote);
  run(remote, "init", "-q", "--bare", "-b", "main");
  run(remote, "config", "uploadpack.allowFilter", "true");
  run(remote, "config", "uploadpack.allowAnySHA1InWant", "true");
  run(root, "clone", "-q", fileUrl(remote), "here");
  run(here, "config", "user.name", "T");
  run(here, "config", "user.email", "t@example.com");
  run(here, "config", "core.autocrlf", "false");
  run(here, "config", "gc.auto", "0");
  writeFileSync(join(here, "a.md"), "first version of a\n");
  writeFileSync(join(here, "b.md"), "b\n");
  run(here, "add", ".");
  run(here, "commit", "-q", "-m", "first");
  writeFileSync(join(here, "a.md"), "second version of a\n");
  run(here, "commit", "-q", "-am", "second");
  run(here, "push", "-q", "-u", "origin", "main");
  // The first version of a.md: in history, not checked out. Kept as a loose object.
  const oldBlob = run(here, "rev-parse", "HEAD~1:a.md").trim();

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("a sound repository has nothing to repair", async () => {
    const scan = await go("repair-scan");
    expect(scan.ok).toBe(true);
    expect(scan.data).toMatchObject({ removedCount: "0", fsckMissing: "", fsckRemaining: "", hasUpstream: "true", aheadCount: "0" });
    const triage = await go("repair-triage");
    expect(triage.data).toMatchObject({ lockExists: "false", lockAgeSeconds: "", previousGitDirs: "" });
  });

  it("an object emptied by an interrupted write is removed, named as missing, and fetched back", async () => {
    expect(existsSync(objectFile(oldBlob))).toBe(true);
    // What a git stopped mid-write leaves: the file, with nothing in it.
    rmSync(objectFile(oldBlob), { force: true });
    writeFileSync(objectFile(oldBlob), "");

    const scan = await go("repair-scan");
    expect(scan.data).toMatchObject({ removedCount: "1", removedObjects: `${oldBlob.slice(0, 2)}/${oldBlob.slice(2)}` });
    expect(existsSync(objectFile(oldBlob))).toBe(false);
    expect(scan.data!["fsckMissing"]).toContain(oldBlob);

    expect((await go("repair-fetch-missing", { oids: [] })).error?.code).toBe("BAD_REQUEST");
    expect((await go("repair-fetch-missing", { oids: ["not-an-id"] })).error?.code).toBe("BAD_REQUEST");
    const fetched = await go("repair-fetch-missing", { oids: [oldBlob] });
    expect(fetched.ok).toBe(true);
    expect(fetched.data).toMatchObject({ recoveredCount: "1", recoveredBy: "targeted", fsckMissing: "" });
    expect(run(here, "cat-file", "-p", oldBlob)).toBe("first version of a\n");
    // The repository is not left a partial clone, and no marker file stays behind.
    expect(run(here, "config", "--get", "core.repositoryformatversion").trim()).toBe("0");
    expect(() => run(here, "config", "--get", "extensions.partialclone")).toThrow();
    expect(readdirSync(join(here, ".git", "objects", "pack")).filter((f) => f.endsWith(".promisor"))).toEqual([]);
  });

  it("an object the remote never had is reported as still missing, not as repaired", async () => {
    const res = await go("repair-fetch-missing", { oids: ["0123456789abcdef0123456789abcdef01234567"] });
    expect(res.ok).toBe(true);
    expect(res.data).toMatchObject({ recoveredCount: "0" });
    expect(res.data!["recoveredBy"]).toBeUndefined();
  });

  it("the whole history can be downloaded again, and nothing local is lost by it", async () => {
    rmSync(objectFile(oldBlob), { force: true });
    writeFileSync(join(here, "only-here.md"), "local\n");
    const res = await go("repair-refetch");
    expect(res.ok).toBe(true);
    expect(res.data).toMatchObject({ recoveredBy: "refetch", fsckMissing: "" });
    expect(run(here, "cat-file", "-p", oldBlob)).toBe("first version of a\n");
    expect(readFileSync(join(here, "only-here.md"), "utf8")).toBe("local\n");
    rmSync(join(here, "only-here.md"));
  });

  it("a lock left by a stopped git is seen with its age, and removed", async () => {
    const lock = join(here, ".git", "index.lock");
    writeFileSync(lock, "");
    const later = (): Date => new Date(Date.now() + 90_000);
    const triage = await go("repair-triage", {}, { now: later });
    expect(triage.data).toMatchObject({ lockExists: "true" });
    expect(Number(triage.data!["lockAgeSeconds"])).toBeGreaterThanOrEqual(89);
    // While it is there, git refuses to stage anything.
    writeFileSync(join(here, "b.md"), "b changed\n");
    expect((await go("stage-file", { path: "b.md" })).ok).toBe(false);
    const res = await go("repair-stale-lock");
    expect(res.data).toMatchObject({ lockExisted: "true", lockRemoved: "true" });
    expect(existsSync(lock)).toBe(false);
    expect((await go("stage-file", { path: "b.md" })).ok).toBe(true);
    expect((await go("repair-stale-lock")).data).toMatchObject({ lockExisted: "false", lockRemoved: "false" });
    run(here, "reset", "-q", "--hard");
  });

  it("reports a running git only when there is a lock to judge", async () => {
    let asked = 0;
    const gitProcesses = async (): Promise<string[]> => {
      asked++;
      return ["4120 git commit 02:00", "5300 git pull 00:10"];
    };
    const quiet = await go("repair-triage", {}, { gitProcesses });
    expect(quiet.data).toMatchObject({ lockExists: "false", liveGit: "false", liveProcesses: "" });
    expect(asked).toBe(0);
    const lock = join(here, ".git", "index.lock");
    writeFileSync(lock, "");
    const locked = await go("repair-triage", {}, { gitProcesses });
    expect(locked.data).toMatchObject({ lockExists: "true", liveGit: "true", liveProcesses: "4120 git commit 02:00\n5300 git pull 00:10" });
    const alone = await go("repair-triage", {}, { gitProcesses: async () => [] });
    expect(alone.data).toMatchObject({ lockExists: "true", liveGit: "false", liveProcesses: "" });
    rmSync(lock);
  });

  it("names the repositories an earlier re-clone put aside", async () => {
    mkdirSync(RUNTIME, { recursive: true });
    writeFileSync(join(RUNTIME, "previous-git-20261211T101500Z.json"), "{}");
    writeFileSync(join(RUNTIME, "something-else.json"), "{}");
    const triage = await go("repair-triage");
    expect(triage.data!["previousGitDirs"]).toBe("previous-git-20261211T101500Z");
  });

  it("rebuilds a sparse definition that hides everything, keeping the exclusions and the old file", async () => {
    mkdirSync(join(here, "Big"));
    writeFileSync(join(here, "Big", "x.md"), "x\n");
    run(here, "add", "Big");
    run(here, "commit", "-q", "-m", "big");
    expect((await go("repair-sparse-definition")).data).toMatchObject({ sparseRepaired: "false" });
    // git's own default set plus one exclusion: nothing below the top level is checked out.
    run(here, "sparse-checkout", "set", "--no-cone", "/*", "!/*/", "!/Big");
    const res = await go("repair-sparse-definition");
    expect(res.ok).toBe(true);
    expect(res.data).toMatchObject({ sparseRepaired: "true", sparseList: "/*\n!/Big" });
    const sparse = join(here, ".git", "info", "sparse-checkout");
    expect(readFileSync(`${sparse}.ngb-prev`, "utf8")).toContain("!/*/");
    expect(existsSync(join(here, "Big", "x.md"))).toBe(false);
    expect(existsSync(join(here, "a.md"))).toBe(true);
  });

  it("refuses to rebuild a definition somebody wrote by hand", async () => {
    run(here, "sparse-checkout", "set", "--no-cone", "!/*", "/Notes/");
    const res = await go("repair-sparse-definition");
    expect(res.error?.message).toContain("patterns this plugin did not write");
    expect(res.error?.stdout).toBe("!/*\n/Notes/");
    expect(readFileSync(join(here, ".git", "info", "sparse-checkout"), "utf8")).toBe("!/*\n/Notes/\n");
    run(here, "sparse-checkout", "disable");
  });
});

describe("lockingGitCommand", () => {
  it("names the index-writing command, past git's own options", () => {
    expect(lockingGitCommand("git commit -m x")).toBe("commit");
    expect(lockingGitCommand('"C:\\Program Files\\Git\\cmd\\git.exe" -c a=b -C "C:\\my vault" --no-optional-locks status')).toBe("status");
    expect(lockingGitCommand("/usr/bin/git --git-dir /x/.git --work-tree /x add -A")).toBe("add");
  });

  it("is null for everything that cannot be holding index.lock", () => {
    for (const c of [
      "git cat-file --batch",
      "git fetch --prune",
      "git fsmonitor--daemon run",
      '"C:\\Program Files\\Git\\bin\\git.exe" --exec-path -c "a long text that mentions commit and add"',
      "Fork.exe commit",
      "git-remote-https origin url",
      "git",
      "",
    ]) {
      expect(lockingGitCommand(c)).toBeNull();
    }
  });
});

describe.skipIf(!haveGit)("the extended log behind the branch graph", { timeout: 60_000 }, () => {
  const root = mkdtempSync(join(tmpdir(), "ngb-direct-graph-"));
  const repo = join(root, "repo");
  const g = (...args: string[]): string =>
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "core.autocrlf=false", ...args], {
      cwd: repo,
      encoding: "utf8",
    });
  const run = (args: Record<string, unknown>) => runDirect(req("repo-log", args), deps({ exec: realExec, repoDir: repo }));
  const subjects = (log: string): string[] => parseRepoLog(log, true).map((e) => e.subject);
  let n = 0;
  const commit = (subject: string): void => {
    writeFileSync(join(repo, `f${(n += 1)}.md`), `${subject}\n`);
    g("add", ".");
    g("commit", "-q", "-m", subject);
  };

  mkdirSync(repo, { recursive: true });
  g("init", "-q", "-b", "main");
  commit("base");
  g("checkout", "-q", "-b", "feature");
  commit("on feature");
  g("checkout", "-q", "main");
  commit("on main");
  g("merge", "-q", "--no-ff", "-m", "merge feature", "feature");
  g("checkout", "-q", "-b", "side", "HEAD~1");
  commit("on side");
  g("update-ref", "refs/remotes/origin/elsewhere", "HEAD");
  g("checkout", "-q", "main");
  g("update-ref", "-d", "refs/heads/side");
  g("branch", "local-only", "HEAD~1");
  g("tag", "v1");

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("answers as before when nothing more is asked for", async () => {
    const res = await run({ limit: 10 });
    expect(res.data!["extended"]).toBeUndefined();
    expect(parseRepoLog(res.data!["log"]!)[0]).toMatchObject({ subject: "merge feature" });
    expect(parseRepoLog(res.data!["log"]!)[0]!.parents).toBeUndefined();
  });

  it("carries parents and ref names for the current branch", async () => {
    const res = await run({ limit: 10, extended: true });
    expect(res.data).toMatchObject({ extended: "1", scope: "current", remotes: "false" });
    const entries = parseRepoLog(res.data!["log"]!, true);
    expect(entries.map((e) => e.subject).sort()).toEqual(["base", "merge feature", "on feature", "on main"]);
    expect(entries[0]).toMatchObject({ subject: "merge feature" });
    expect(entries[0]!.parents).toHaveLength(2);
    expect(entries[0]!.refs).toBe("HEAD -> main, tag: v1");
    expect(entries.find((e) => e.subject === "base")!.parents).toEqual([]);
    // A merge commit has no file list of its own; the others keep theirs.
    expect(entries.find((e) => e.subject === "on feature")!.files).toEqual([{ code: "A", path: "f2.md" }]);
  });

  it("follows the remote's branches only when asked, and every branch only when asked", async () => {
    expect(subjects((await run({ limit: 10, extended: true, scope: "all" })).data!["log"]!)).not.toContain("on side");
    const all = await run({ limit: 10, extended: true, scope: "all", remotes: true });
    expect(all.data).toMatchObject({ scope: "all", remotes: "true" });
    expect(subjects(all.data!["log"]!)).toContain("on side");
    expect(all.data!["log"]).toContain("origin/elsewhere");
    // No upstream is set, so the current branch with remotes is the current branch.
    expect(subjects((await run({ limit: 10, extended: true, remotes: true })).data!["log"]!)).not.toContain("on side");
    // A switch that is not one of the two words is the default, never an argument.
    expect((await run({ limit: 10, extended: true, scope: "--all" })).data!["scope"]).toBe("current");
  });

  it("names both ends of a merge that stopped halfway and lists the commit being merged in", async () => {
    expect((await run({ limit: 10, extended: true })).data).toMatchObject({ mergeHead: "", head: "" });
    g("checkout", "-q", "-b", "theirs", "HEAD~1");
    writeFileSync(join(repo, "f1.md"), "theirs\n");
    g("commit", "-q", "-am", "theirs changes f1");
    const theirs = g("rev-parse", "HEAD").trim();
    g("checkout", "-q", "main");
    writeFileSync(join(repo, "f1.md"), "mine\n");
    g("commit", "-q", "-am", "mine changes f1");
    const mine = g("rev-parse", "HEAD").trim();
    g("update-ref", "-d", "refs/heads/theirs");
    try {
      g("merge", "-q", theirs);
    } catch {
      // The conflict is the point.
    }
    const res = await run({ limit: 10, extended: true });
    expect(res.data).toMatchObject({ mergeHead: theirs, head: mine, mergeConflicts: "1" });
    expect(subjects(res.data!["log"]!)).toContain("theirs changes f1");
    g("merge", "--abort");
    expect((await run({ limit: 10, extended: true })).data).toMatchObject({ mergeHead: "", head: "" });
    g("reset", "-q", "--hard", "HEAD~1");
  });

  it("pages through the same order", async () => {
    const whole = subjects((await run({ limit: 10, extended: true })).data!["log"]!);
    const first = subjects((await run({ limit: 2, extended: true })).data!["log"]!);
    const second = subjects((await run({ limit: 2, skip: 2, extended: true })).data!["log"]!);
    expect([...first, ...second]).toEqual(whole);
  });
});

describe.skipIf(!haveGit)("branches: list, create, switch, delete", { timeout: 60_000 }, () => {
  const root = mkdtempSync(join(tmpdir(), "ngb-direct-branches-"));
  const repo = join(root, "repo");
  const g = (...args: string[]): string =>
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "core.autocrlf=false", ...args], {
      cwd: repo,
      encoding: "utf8",
    });
  const run = (action: string, args: Record<string, unknown> = {}) =>
    runDirect(req(action, args), deps({ exec: realExec, repoDir: repo }));
  const names = (data: Record<string, string> | undefined) => parseBranchList(data!["branchList"]!);

  mkdirSync(repo, { recursive: true });
  g("init", "-q", "-b", "main");
  writeFileSync(join(repo, "a.md"), "one\n");
  g("add", ".");
  g("commit", "-q", "-m", "first");
  g("update-ref", "refs/remotes/origin/main", "HEAD");
  g("update-ref", "refs/remotes/origin/remote-only", "HEAD");
  g("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
  g("config", "remote.origin.url", "file:///nowhere/x.git");
  g("config", "remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*");

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("lists local branches and the remote's branches that have no local one", async () => {
    const res = await run("branch-list");
    expect(res.data!["currentBranch"]).toBe("main");
    const list = names(res.data);
    expect(list.local.map((b) => [b.name, b.current])).toEqual([["main", true]]);
    expect(list.remoteOnly.map((b) => b.ref)).toEqual(["origin/remote-only"]);
  });

  it("creates a branch and switches to it, with a fresh status in the same answer", async () => {
    const res = await run("branch-create", { name: "feature/x", switch: true });
    expect(res.ok).toBe(true);
    expect(res.data!["currentBranch"]).toBe("feature/x");
    expect(parseStatusPorcelainV2(res.data!["branchInfo"]!).branch).toBe("feature/x");
    expect((await run("branch-create", { name: "feature/x" })).error?.code).toBe("BAD_REQUEST");
    expect((await run("branch-create", { name: "-bad" })).error?.code).toBe("BAD_REQUEST");
    expect((await run("branch-create", { name: "ok", from: "main; rm" })).error?.code).toBe("BAD_REQUEST");
  });

  it("switches to a local branch, and to a branch of the remote by creating one that follows it", async () => {
    expect((await run("branch-switch", { name: "main" })).data!["currentBranch"]).toBe("main");
    const res = await run("branch-switch", { name: "remote-only", track: "origin/remote-only" });
    expect(res.data!["currentBranch"]).toBe("remote-only");
    expect(names(res.data).local.find((b) => b.current)!.upstream).toBe("origin/remote-only");
    expect((await run("branch-switch", { name: "nowhere" })).error?.code).toBe("BAD_REQUEST");
    expect((await run("branch-switch", { name: "nowhere", track: "origin/none" })).error?.code).toBe("BAD_REQUEST");
  });

  it("keeps a local change that the other branch would overwrite, and says so", async () => {
    await run("branch-switch", { name: "feature/x" });
    writeFileSync(join(repo, "a.md"), "on feature\n");
    g("commit", "-q", "-am", "feature edit");
    await run("branch-switch", { name: "main" });
    writeFileSync(join(repo, "a.md"), "uncommitted\n");
    const res = await run("branch-switch", { name: "feature/x" });
    expect(res.error?.code).toBe("GIT_FAILED");
    expect(res.error?.message).toContain("commit or discard that change first");
    expect(readFileSync(join(repo, "a.md"), "utf8")).toBe("uncommitted\n");
    g("checkout", "-q", "--", "a.md");
  });

  it("deletes a merged branch, refuses the current one, and asks before losing commits", async () => {
    expect((await run("branch-delete", { name: "main" })).error?.code).toBe("BAD_REQUEST");
    const merged = await run("branch-delete", { name: "remote-only" });
    expect(merged.ok).toBe(true);
    expect(names(merged.data).local.map((b) => b.name)).toEqual(["main", "feature/x"]);
    const refused = await run("branch-delete", { name: "feature/x" });
    expect(refused.error?.code).toBe("BRANCH_NOT_MERGED");
    const forced = await run("branch-delete", { name: "feature/x", force: true });
    expect(names(forced.data).local.map((b) => b.name)).toEqual(["main"]);
    expect((await run("branch-delete", { name: "feature/x" })).error?.code).toBe("BAD_REQUEST");
  });

  it("changes no branch while a merge is in progress", async () => {
    g("checkout", "-q", "-b", "theirs");
    writeFileSync(join(repo, "a.md"), "theirs\n");
    g("commit", "-q", "-am", "theirs");
    g("checkout", "-q", "main");
    writeFileSync(join(repo, "a.md"), "mine\n");
    g("commit", "-q", "-am", "mine");
    try {
      g("merge", "-q", "theirs");
    } catch {
      // The conflict is the point.
    }
    expect((await run("branch-switch", { name: "theirs" })).error?.code).toBe("CONFLICT");
    expect((await run("branch-create", { name: "mid", switch: true })).error?.code).toBe("CONFLICT");
    g("merge", "--abort");
  });
});

describe.skipIf(!haveGit)("pull and sync on a branch that follows nothing yet", { timeout: 60_000 }, () => {
  const root = mkdtempSync(join(tmpdir(), "ngb-direct-unpublished-"));
  const remote = join(root, "remote.git");
  const repo = join(root, "repo");
  const other = join(root, "other");
  const gitIn = (cwd: string, ...args: string[]): string =>
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "core.autocrlf=false", ...args], {
      cwd,
      encoding: "utf8",
    });
  const g = (...args: string[]): string => gitIn(repo, ...args);
  const run = (action: BridgeRequest["action"], args: Record<string, unknown> = {}) =>
    runDirect(req(action, { protectedPaths: [], ...args }), deps({ exec: realExec, repoDir: repo }));
  const upstream = (): string => {
    try {
      return g("rev-parse", "--abbrev-ref", "@{upstream}").trim();
    } catch {
      return "";
    }
  };

  mkdirSync(remote, { recursive: true });
  gitIn(remote, "init", "-q", "--bare", "-b", "main");
  mkdirSync(repo, { recursive: true });
  g("init", "-q", "-b", "main");
  g("config", "user.name", "T");
  g("config", "user.email", "t@example.com");
  // The backend runs git without this test's -c options.
  g("config", "core.autocrlf", "false");
  g("remote", "add", "origin", remote);
  writeFileSync(join(repo, "a.md"), "one\n");
  g("add", ".");
  g("commit", "-q", "-m", "base");
  g("push", "-q", "-u", "origin", "main");
  gitIn(root, "clone", "-q", remote, other);

  it("a pull on an unpublished branch succeeds and says there is nothing to pull", async () => {
    g("checkout", "-q", "-b", "draft");
    const res = await run("pull");
    expect(res.ok).toBe(true);
    expect(res.data!["unpublished"]).toBe("true");
    expect(res.data!["pullOutput"]).toContain("not on the remote yet");
    expect(upstream()).toBe("");
  });

  it("an automatic sync commits on the branch and leaves it on this device", async () => {
    writeFileSync(join(repo, "draft.md"), "draft\n");
    const res = await run("sync", { message: "auto", keepUnpublished: true });
    expect(res.ok).toBe(true);
    expect(res.data!["committed"]).toBe("true");
    expect(res.data!["pushed"]).toBe("false");
    expect(res.data!["unpublished"]).toBe("true");
    expect(res.data!["steps"]).toContain("kept-local");
    expect(upstream()).toBe("");
    expect(gitIn(remote, "branch", "--list", "draft")).toBe("");
    const push = await run("push", { keepUnpublished: true });
    expect(push.ok).toBe(true);
    expect(push.data!["unpublished"]).toBe("true");
    expect(gitIn(remote, "branch", "--list", "draft")).toBe("");
  });

  it("a sync publishes the branch even with nothing new to commit", async () => {
    const res = await run("sync", { message: "m" });
    expect(res.ok).toBe(true);
    expect(res.data!["pushed"]).toBe("true");
    expect(upstream()).toBe("origin/draft");
    expect(gitIn(remote, "branch", "--list", "draft")).toContain("draft");
  });

  it("a pull starts following a branch of the same name that someone else published", async () => {
    gitIn(other, "checkout", "-q", "-b", "shared");
    writeFileSync(join(other, "b.md"), "theirs\n");
    gitIn(other, "add", ".");
    gitIn(other, "commit", "-q", "-m", "theirs");
    gitIn(other, "push", "-q", "-u", "origin", "shared");
    g("checkout", "-q", "main");
    g("checkout", "-q", "--no-track", "-b", "shared", "main");
    expect(upstream()).toBe("");
    const res = await run("pull");
    expect(res.ok).toBe(true);
    expect(res.data!["unpublished"]).toBeUndefined();
    expect(upstream()).toBe("origin/shared");
    expect(readFileSync(join(repo, "b.md"), "utf8")).toBe("theirs\n");
  });

  it("an automatic sync still publishes the first branch of an empty remote", async () => {
    const emptyRemote = join(root, "empty.git");
    const fresh = join(root, "fresh");
    mkdirSync(emptyRemote, { recursive: true });
    gitIn(emptyRemote, "init", "-q", "--bare", "-b", "main");
    mkdirSync(fresh, { recursive: true });
    gitIn(fresh, "init", "-q", "-b", "main");
    gitIn(fresh, "config", "user.name", "T");
    gitIn(fresh, "config", "user.email", "t@example.com");
    gitIn(fresh, "remote", "add", "origin", emptyRemote);
    writeFileSync(join(fresh, "a.md"), "one\n");
    const res = await runDirect(
      req("sync", { protectedPaths: [], message: "first", keepUnpublished: true }),
      deps({ exec: realExec, repoDir: fresh })
    );
    expect(res.ok).toBe(true);
    expect(res.data!["pushed"]).toBe("true");
    expect(gitIn(emptyRemote, "branch", "--list", "main")).toContain("main");
  });

  it("a pull on a detached HEAD is left to git, as before", async () => {
    g("checkout", "-q", "--detach");
    const res = await run("pull");
    expect(res.ok).toBe(false);
    expect(res.error?.code).toBe("GIT_FAILED");
    g("checkout", "-q", "main");
  });
});

describe.skipIf(!haveGit)("merging a branch into the current one", { timeout: 60_000 }, () => {
  const root = mkdtempSync(join(tmpdir(), "ngb-direct-merge-"));
  const repo = join(root, "repo");
  const g = (...args: string[]): string =>
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "core.autocrlf=false", ...args], {
      cwd: repo,
      encoding: "utf8",
    });
  const run = (args: Record<string, unknown>) =>
    runDirect(req("branch-merge", { protectedPaths: [], ...args }), deps({ exec: realExec, repoDir: repo }));

  mkdirSync(repo, { recursive: true });
  g("init", "-q", "-b", "main");
  g("config", "user.name", "T");
  g("config", "user.email", "t@example.com");
  g("config", "core.autocrlf", "false");
  writeFileSync(join(repo, "a.md"), "one\n");
  g("add", ".");
  g("commit", "-q", "-m", "base");
  g("checkout", "-q", "-b", "side");
  writeFileSync(join(repo, "b.md"), "side\n");
  g("add", ".");
  g("commit", "-q", "-m", "on side");
  g("checkout", "-q", "-b", "clash", "main");
  writeFileSync(join(repo, "a.md"), "clash\n");
  g("commit", "-q", "-am", "clash");
  g("checkout", "-q", "main");

  it("refuses the current branch, an unknown one and a name that is an option", async () => {
    expect((await run({ name: "main" })).error?.code).toBe("BAD_REQUEST");
    expect((await run({ name: "nowhere" })).error?.code).toBe("BAD_REQUEST");
    expect((await run({ name: "--abort" })).error?.code).toBe("BAD_REQUEST");
  });

  it("merges a branch and answers with the status and the branch list", async () => {
    const res = await run({ name: "side" });
    expect(res.ok).toBe(true);
    expect(readFileSync(join(repo, "b.md"), "utf8")).toBe("side\n");
    expect(res.data!["currentBranch"]).toBe("main");
    expect(parseBranchList(res.data!["branchList"]!).local.map((b) => b.name)).toContain("side");
  });

  it("keeps a local change the merge would overwrite, and says so", async () => {
    writeFileSync(join(repo, "a.md"), "uncommitted\n");
    const res = await run({ name: "clash" });
    expect(res.error?.code).toBe("GIT_FAILED");
    expect(res.error?.message).toContain("commit or discard that change first");
    expect(readFileSync(join(repo, "a.md"), "utf8")).toBe("uncommitted\n");
    g("checkout", "-q", "--", "a.md");
  });

  it("stops at a conflict, names the files and leaves the merge open", async () => {
    writeFileSync(join(repo, "a.md"), "mine\n");
    g("commit", "-q", "-am", "mine");
    const res = await run({ name: "clash" });
    expect(res.error?.code).toBe("CONFLICT");
    expect(res.data!["conflicts"]).toContain("a.md");
    expect(existsSync(join(repo, ".git", "MERGE_HEAD"))).toBe(true);
    // Asked again mid-merge: refused, and the refusal still names the files.
    const again = await run({ name: "side" });
    expect(again.error?.code).toBe("CONFLICT");
    expect(again.data!["conflicts"]).toContain("a.md");
    g("merge", "--abort");
  });
});

// A shallow boundary can hide the common ancestor when the local branch is far behind
// upstream.
describe.skipIf(!haveGit)("a shortened history that cut the branch off from its upstream", { timeout: 120_000 }, () => {
  const root = mkdtempSync(join(tmpdir(), "ngb-direct-cut-"));
  const remote = join(root, "remote.git");
  const seed = join(root, "seed");
  const here = join(root, "here");
  const run = (cwd: string, ...args: string[]): string =>
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "core.autocrlf=false", ...args], {
      cwd,
      encoding: "utf8",
    });
  const fileUrl = (dir: string): string => "file:///" + dir.replace(/\\/g, "/").replace(/^\//, "");
  const go = (action: string, args: Record<string, unknown> = {}) =>
    runDirect(req(action, args), deps({ exec: realExec, repoDir: here, vaultDir: here }));

  mkdirSync(remote);
  run(remote, "init", "-q", "--bare", "-b", "main");
  run(root, "clone", "-q", remote, "seed");
  for (let i = 1; i <= 5; i++) {
    writeFileSync(join(seed, `n${i}.md`), `${i}\n`);
    run(seed, "add", ".");
    run(seed, "commit", "-q", "-m", `c${i}`);
  }
  run(seed, "push", "-q", "-u", "origin", "main");
  run(root, "clone", "-q", fileUrl(remote), "here");
  run(here, "config", "user.name", "T");
  run(here, "config", "user.email", "t@example.com");
  for (let i = 6; i <= 160; i++) {
    writeFileSync(join(seed, `n${i}.md`), `${i}\n`);
    run(seed, "add", ".");
    run(seed, "commit", "-q", "-m", `c${i}`);
  }
  run(seed, "push", "-q", "origin", "main");
  run(here, "fetch", "-q", "--depth=3", "origin");

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("the triage names the cut, and a full history or an intact one is not called cut", async () => {
    expect(() => run(here, "merge-base", "HEAD", "origin/main")).toThrow();
    const res = await go("repair-triage");
    expect(res.ok).toBe(true);
    expect(res.data!["historyCut"]).toBe("true");
    expect(res.data!["shallow"]).toBe("true");
  });

  it("the deepen fetches older commits until the two meet, touches nothing local, and the pull then works", async () => {
    const before = readFileSync(join(here, "n5.md"), "utf8");
    const res = await go("repair-deepen");
    expect(res.ok).toBe(true);
    expect(res.data!["historyCut"]).toBe("false");
    // 155 behind with a cut at 3: one round of 100 is not enough, two are.
    expect(res.data!["deepenedBy"]).toBe("300");
    expect(readFileSync(join(here, "n5.md"), "utf8")).toBe(before);
    expect(run(here, "rev-list", "--count", "origin/main..HEAD").trim()).toBe("0");
    expect((await go("repair-triage")).data!["historyCut"]).toBe("false");
    const pull = await go("pull");
    expect(pull.ok).toBe(true);
    expect(run(here, "log", "-1", "--format=%s").trim()).toBe("c160");
    // Nothing left to deepen: the action answers without fetching.
    expect((await go("repair-deepen")).data).toMatchObject({ historyCut: "false", deepenedBy: "0" });
  });
});

// Exercise the same submodule behavior as the Termux runner with real Git.
describe.skipIf(!haveGit)("submodules", { timeout: 120_000 }, () => {
  const root = mkdtempSync(join(tmpdir(), "ngb-direct-sub-"));
  const remote = join(root, "remote.git");
  const subRemote = join(root, "sub.git");
  const here = join(root, "here");
  const run = (cwd: string, ...args: string[]): string =>
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "core.autocrlf=false", ...args], {
      cwd,
      encoding: "utf8",
    });
  const fileUrl = (dir: string): string => "file:///" + dir.replace(/\\/g, "/").replace(/^\//, "");
  const go = (action: string, args: Record<string, unknown> = {}) =>
    runDirect(req(action, args), deps({ exec: realExec, repoDir: here, vaultDir: here }));
  const saved = { ...process.env };

  // An update of a submodule at a file:// address reads it only where the
  // configuration allows; the user's own git config is not this test's.
  process.env.GIT_CONFIG_COUNT = "1";
  process.env.GIT_CONFIG_KEY_0 = "protocol.file.allow";
  process.env.GIT_CONFIG_VALUE_0 = "always";
  mkdirSync(remote);
  run(remote, "init", "-q", "--bare", "-b", "main");
  mkdirSync(subRemote);
  run(subRemote, "init", "-q", "--bare", "-b", "main");
  run(root, "clone", "-q", fileUrl(subRemote), "subseed");
  writeFileSync(join(root, "subseed", "Sub note.md"), "inside\n");
  run(join(root, "subseed"), "add", ".");
  run(join(root, "subseed"), "commit", "-q", "-m", "sub 1");
  run(join(root, "subseed"), "push", "-q", "origin", "main");
  run(root, "clone", "-q", fileUrl(remote), "here");
  run(here, "config", "user.name", "T");
  run(here, "config", "user.email", "t@example.com");
  writeFileSync(join(here, "a.md"), "a\n");
  run(here, "add", ".");
  run(here, "commit", "-q", "-m", "first");
  run(here, "push", "-q", "-u", "origin", "HEAD:main");

  afterAll(() => {
    process.env = saved;
    rmSync(root, { recursive: true, force: true });
  });

  it("adds one, reports it, and keeps it apart from a nested repository", async () => {
    const res = await go("submodule-add", { url: fileUrl(subRemote), path: "Libs/Sub" });
    expect(res.ok, JSON.stringify(res.error)).toBe(true);
    expect(res.data!["submoduleAdded"]).toBe("Libs/Sub");
    expect(res.data!["submoduleStatus"]).toMatch(/^ [0-9a-f]+ Libs\/Sub/);
    expect(run(here, "ls-files", "-s", "--", "Libs/Sub")).toMatch(/^160000 /);
    const staged = await go("stage-all", { protectedPaths: [] });
    expect(staged.data!["nestedExcluded"] ?? "").toBe("");
    expect((await go("commit", { protectedPaths: [], message: "add submodule" })).ok).toBe(true);
    expect(run(here, "ls-tree", "HEAD", "Libs/Sub")).toMatch(/^160000 commit /);
  });

  it("commit takes a note edited inside with it, and push sends the submodule first", async () => {
    writeFileSync(join(here, "Libs", "Sub", "two.md"), "two\n");
    const res = await go("commit", { protectedPaths: [], message: "edit inside" });
    expect(res.ok, JSON.stringify(res.error)).toBe(true);
    expect(res.data!["submodulesCommitted"]).toBe("Libs/Sub");
    const subHead = run(join(here, "Libs", "Sub"), "rev-parse", "HEAD").trim();
    expect(run(join(here, "Libs", "Sub"), "log", "-1", "--format=%s").trim()).toBe("edit inside");
    expect(run(here, "ls-tree", "HEAD", "Libs/Sub")).toContain(subHead);
    const push = await go("push", { protectedPaths: [] });
    expect(push.ok, JSON.stringify(push.error)).toBe(true);
    expect(push.data!["submodulesPushed"]).toBe("Libs/Sub");
    expect(run(subRemote, "rev-parse", "main").trim()).toBe(subHead);
  });

  it("submodule-commit commits inside one and stages its link", async () => {
    writeFileSync(join(here, "Libs", "Sub", "three.md"), "three\n");
    const res = await go("submodule-commit", { path: "Libs/Sub", message: "inside only" });
    expect(res.ok, JSON.stringify(res.error)).toBe(true);
    expect(res.data!["submoduleCommitted"]).toBe("true");
    const head = run(join(here, "Libs", "Sub"), "rev-parse", "HEAD").trim();
    expect(run(here, "ls-files", "-s", "--", "Libs/Sub")).toContain(head);
    expect((await go("submodule-commit", { path: "a.md", message: "x" })).error?.code).toBe("BAD_REQUEST");
  });

  it("update brings a moved submodule back to the recorded commit, on its branch", async () => {
    expect((await go("commit", { protectedPaths: [], message: "record" })).ok).toBe(true);
    expect((await go("push", { protectedPaths: [] })).ok).toBe(true);
    const sub = join(here, "Libs", "Sub");
    run(sub, "checkout", "-q", "--detach", "HEAD~1");
    expect((await go("status")).data!["submoduleStatus"]).toMatch(/^\+[0-9a-f]+ Libs\/Sub/);
    const res = await go("submodule-update", { path: "Libs/Sub" });
    expect(res.ok, JSON.stringify(res.error)).toBe(true);
    expect(res.data!["submoduleStatus"]).toMatch(/^ [0-9a-f]+ Libs\/Sub/);
    expect(run(sub, "symbolic-ref", "--short", "HEAD").trim()).toBe("main");
  });

  it("a clone downloads the submodules with the vault", async () => {
    const other = join(root, "other");
    mkdirSync(other);
    const res = await runDirect(
      req("clone-into-vault", { url: fileUrl(remote), branch: "main" }),
      deps({
        exec: realExec,
        repoDir: "",
        vaultDir: other,
        runtimeInRepo: ".obsidian/plugins/native-git-bridge/runtime",
        runtimeDir: join(other, ".obsidian", "plugins", "native-git-bridge", "runtime"),
      })
    );
    expect(res.ok, JSON.stringify(res.error)).toBe(true);
    expect(res.data!["submodulesReady"]).toBe("true");
    expect(readFileSync(join(other, "Libs", "Sub", "Sub note.md"), "utf8")).toMatch(/^inside\r?\n$/);
  });

  it("refuses an address that is not https, ssh or file, and a folder outside", async () => {
    expect((await go("submodule-add", { url: "ext::sh -c id", path: "Libs/Bad" })).error?.code).toBe("BAD_REQUEST");
    expect((await go("submodule-add", { url: fileUrl(subRemote), path: "../out" })).error?.code).toBe("BAD_REQUEST");
  });
});
