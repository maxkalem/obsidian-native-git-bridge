import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { RUNNER_SHIPPED_VERSION } from "../src/constants";
import {
  DIRECT_ACTIONS,
  excludeRuntimeDir,
  patchPaths,
  runDirect,
  STATUS_FIELDS,
  trimDiffToHunks,
  validCommitish,
  validIgnorePattern,
  validRelPath,
  type DirectDeps,
} from "../src/desktop/directBackend";
import type { Exec } from "../src/desktop/gitExec";
import { parseStatusPorcelainV2 } from "../src/git/parsers";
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
    for (const action of ["sparse-exclude-add", "hide-outside-vault", "unstage-protected", "repair-refetch", "clone-into-vault"]) {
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
      "-c", "core.askPass=",
      "-c", "credential.helper=", "-c", "credential.helper=osxkeychain",
      "fetch", "--prune",
    ]);
    expect(res.error?.code).toBe("GIT_FAILED");
    expect(res.error?.stderr).not.toContain("ghp_abcdefgh12345678");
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
