import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { RUNNER_SHIPPED_VERSION } from "../src/constants";
import { DIRECT_ACTIONS, runDirect, STATUS_FIELDS, type DirectDeps } from "../src/desktop/directBackend";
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
    execFile(
      file,
      [...args],
      { cwd: opts.cwd, env: { ...process.env, ...(opts.env ?? {}) }, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
      (error, stdout, stderr) => {
        const code = error === null ? 0 : typeof error.code === "number" ? error.code : -1;
        done({ code, stdout: stdout ?? "", stderr: stderr ?? "" });
      }
    );
  });

function deps(over: Partial<DirectDeps> = {}): DirectDeps {
  return {
    exec: async () => ({ code: 1, stdout: "", stderr: "" }),
    gitPath: "git",
    repoDir: "",
    vaultInRepo: "",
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
    for (const action of ["commit", "sync", "push", "discard-all", "repair-refetch"]) {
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

describe.skipIf(!haveGit)("status against a real repository", () => {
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
