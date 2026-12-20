import { execFile, execFileSync } from "node:child_process";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  DesktopBridge,
  parseDesktopLayout,
  parseGitProcesses,
  vaultOffset,
  type DesktopLayout,
  type NodeParts,
} from "../src/desktop/desktopBridge";
import type { Exec } from "../src/desktop/gitExec";
import type { DesktopOs } from "../src/desktop/gitLocator";
import { loginCandidates } from "../src/desktop/loginProbe";
import type { BridgeAction, BridgeRequest } from "../src/types";

const realExec: Exec = (file, args, opts = {}) =>
  new Promise((done) => {
    execFile(
      file,
      [...args],
      { cwd: opts.cwd, env: { ...process.env, ...(opts.env ?? {}) }, encoding: "utf8", windowsHide: true },
      (error, stdout, stderr) => {
        const code = error === null ? 0 : typeof error.code === "number" ? error.code : -1;
        done({ code, stdout: stdout ?? "", stderr: stderr !== "" ? stderr : (error?.message ?? "") });
      }
    );
  });

const node: NodeParts = { exec: realExec, fs, path, env: process.env };

function req(action: string, args: Record<string, unknown> = {}): BridgeRequest {
  return {
    protocolVersion: 1,
    id: "r-20261210T101500Z-desk01",
    token: "",
    action: action as BridgeAction,
    createdAt: "2026-12-10T10:15:00.000Z",
    timeoutSeconds: 60,
    args,
  };
}

describe("vaultOffset", () => {
  it("is empty when the vault is the repository", () => {
    expect(vaultOffset(path.posix, "/home/u/repo", "/home/u/repo")).toBe("");
    expect(vaultOffset(path.win32, "C:\\Users\\u\\repo", "c:\\users\\u\\repo\\")).toBe("");
  });

  it("is the path below the repository, with forward slashes on every platform", () => {
    expect(vaultOffset(path.posix, "/home/u/repo", "/home/u/repo/docs/vault")).toBe("docs/vault");
    expect(vaultOffset(path.win32, "C:\\Users\\u\\repo", "C:\\Users\\u\\repo\\docs\\vault")).toBe("docs/vault");
    // git prints the top folder with forward slashes on Windows too.
    expect(vaultOffset(path.win32, "C:/Users/u/repo", "C:\\Users\\u\\repo\\Мої нотатки")).toBe("Мої нотатки");
  });

  it("never points upward or across drives", () => {
    expect(vaultOffset(path.posix, "/home/u/repo", "/home/u/elsewhere")).toBe("");
    expect(vaultOffset(path.posix, "/home/u/repo/sub", "/home/u/repo")).toBe("");
    expect(vaultOffset(path.win32, "C:\\repo", "D:\\vault")).toBe("");
  });
});

describe("login candidates on Windows", () => {
  it("are git's own configuration, then Git Credential Manager by the name Git for Windows gives it", async () => {
    const list = await loginCandidates("win32", async () => false);
    expect(list.map((s) => [s.id, s.helper])).toEqual([
      ["configured", null],
      ["manager", "manager"],
    ]);
  });
});

const haveGit = (() => {
  try {
    execFileSync("git", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();
const hostOs = (process.platform === "win32" || process.platform === "darwin" ? process.platform : "linux") as DesktopOs;

// Whatever machine runs the suite is the platform under test here: on a
// Windows machine this is the Windows path through the real git.exe.
describe.skipIf(!haveGit)(`DesktopBridge on this machine (${hostOs})`, { timeout: 60_000 }, () => {
  // The long form of the temp folder: Windows hands out an 8.3 short name,
  // and git answers with the long one.
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(tmpdir(), "ngb-bridge-")));
  const repo = path.join(root, "repo with space");
  const vault = path.join(repo, "docs", "Мій vault");
  const outside = path.join(root, "not a repo");
  fs.mkdirSync(vault, { recursive: true });
  fs.mkdirSync(outside);
  const g = (...args: string[]): string =>
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", ...args], { cwd: repo, encoding: "utf8" });
  g("init", "-q", "-b", "main");
  fs.writeFileSync(path.join(vault, "note.md"), "one\n");
  g("add", ".");
  g("commit", "-q", "-m", "first");
  fs.writeFileSync(path.join(vault, "note.md"), "one\ntwo\n");

  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  it("finds git, the repository above the vault and the vault's place in it", async () => {
    const bridge = new DesktopBridge(hostOs, vault, () => "", node);
    expect(bridge.available).toBe(true);
    const facts = await bridge.discover();
    expect(facts.git?.version).toMatch(/^\d+\.\d+/);
    expect(path.relative(facts.repoDir, repo)).toBe("");
    expect(facts.vaultInRepo).toBe("docs/Мій vault");
    expect(facts.repoProblem).toBe("");
    expect(facts.loginTried).toBeNull();
  });

  it("answers a status request with paths relative to the repository", async () => {
    const bridge = new DesktopBridge(hostOs, vault, () => "", node);
    const res = await bridge.run(req("status"));
    expect(res.ok).toBe(true);
    expect(res.data!["vaultInRepo"]).toBe("docs/Мій vault");
    expect(res.data!["branchInfo"]).toContain("docs/Мій vault/note.md");
    expect(res.data!["branchInfo"]).not.toContain("\\");
  });

  it("says the vault is not in a repository when it is not", async () => {
    const bridge = new DesktopBridge(hostOs, outside, () => "", node);
    const res = await bridge.run(req("status"));
    expect(res.error?.code).toBe("REPO_MISSING");
    expect((await bridge.discover()).repoProblem).toBe("");
  });

  it("uses the path the user gave before looking anywhere else, and says when nothing is git", async () => {
    const calls: string[] = [];
    const exec: Exec = async (file, args, opts) => {
      calls.push(file);
      return file === "X:\\nowhere\\git.exe" || file === "/nowhere/git"
        ? { code: -1, stdout: "", stderr: "ENOENT" }
        : realExec(file, args, opts);
    };
    const override = hostOs === "win32" ? "X:\\nowhere\\git.exe" : "/nowhere/git";
    const bridge = new DesktopBridge(hostOs, vault, () => override, { ...node, exec });
    expect((await bridge.discover()).git).not.toBeNull();
    expect(calls[0]).toBe(override);

    const none = new DesktopBridge(hostOs, vault, () => "", {
      ...node,
      exec: async () => ({ code: -1, stdout: "", stderr: "ENOENT" }),
    });
    const res = await none.run(req("status"));
    expect(res.error?.code).toBe("GIT_MISSING");
  });

  it("keeps git's words when it refuses the folder over its owner", async () => {
    const refusal =
      "fatal: detected dubious ownership in repository at 'C:/vault'\nTo add an exception for this directory, call:\n\n\tgit config --global --add safe.directory C:/vault\n";
    const exec: Exec = async (file, args, opts) =>
      args[0] === "rev-parse" ? { code: 128, stdout: "", stderr: refusal } : realExec(file, args, opts);
    const bridge = new DesktopBridge(hostOs, vault, () => "", { ...node, exec });
    const res = await bridge.run(req("status"));
    expect(res.error?.code).toBe("REPO_MISSING");
    expect(res.error?.stderr).toContain("safe.directory C:/vault");
  });
});
describe("parseGitProcesses", () => {
  const now = new Date("2026-12-11T15:00:00.000Z");

  it("on Windows counts the git commands that write the index, and no shell that happens to be called git", () => {
    const listing = [
      // A Git Bash shell another program keeps open for hours.
      '24424\t2026-12-11T10:09:29.0000000Z\t"C:\\Program Files\\Git\\bin\\git.exe" --exec-path -c "Keep stdout exclusively for the tool"',
      // A reader a tool talks to; it never touches the index.
      '300\t2026-12-11T09:00:00.0000000Z\t"C:\\Program Files\\Git\\cmd\\git.exe" cat-file --batch',
      '4120\t2026-12-11T14:58:00.0000000Z\t"C:\\Program Files\\Git\\cmd\\git.exe" -c core.quotePath=false -C "C:\\my vault" commit -m "status update"',
      '5300\t2026-12-11T14:59:50.0000000Z\tgit.exe pull --no-rebase',
      '6000\t2026-12-11T14:59:50.0000000Z\tgit-remote-https.exe origin https://example.com/r.git',
      '7000\t\t',
    ].join("\r\n");
    expect(parseGitProcesses("win32", listing, now)).toEqual(["4120 git commit 02:00", "5300 git pull 00:10"]);
  });

  it("on macOS does the same, with how long each has run", () => {
    const listing = [
      "  321    02:10:44 /Applications/Fork.app/Contents/MacOS/Fork",
      " 4120       00:07 /opt/homebrew/bin/git -C /Users/me/vault rebase --continue",
      " 4121       00:07 /opt/homebrew/Cellar/git/2.45.1/libexec/git-core/git-remote-https origin https://example.com",
      " 4200 1-03:00:00 /usr/bin/git fsmonitor--daemon run",
    ].join("\n");
    expect(parseGitProcesses("darwin", listing, now)).toEqual(["4120 git rebase 00:07"]);
  });

  it("has nothing to say about an empty or unreadable list", () => {
    expect(parseGitProcesses("win32", "", now)).toEqual([]);
    expect(parseGitProcesses("darwin", "ps: illegal option", now)).toEqual([]);
  });
});

describe("the stored layout", () => {
  it("reads the three choices and takes anything else for the old behaviour", () => {
    expect(parseDesktopLayout(null)).toEqual({ kind: "auto" });
    expect(parseDesktopLayout('{"kind":"vault"}')).toEqual({ kind: "vault" });
    expect(parseDesktopLayout('{"kind":"above","levels":2}')).toEqual({ kind: "above", levels: 2 });
    expect(parseDesktopLayout('{"kind":"inside","folder":"Work/project/"}')).toEqual({ kind: "inside", folder: "Work/project" });
    expect(parseDesktopLayout('{"kind":"above","levels":9}')).toEqual({ kind: "auto" });
    expect(parseDesktopLayout('{"kind":"inside","folder":"../out"}')).toEqual({ kind: "auto" });
    expect(parseDesktopLayout('{"kind":"inside","folder":"/abs"}')).toEqual({ kind: "auto" });
    expect(parseDesktopLayout("not json")).toEqual({ kind: "auto" });
  });
});

// The wizard's three places on a computer (0.7.0), with the real git: the
// repository is looked for where the layout says and nowhere else.
describe.skipIf(!haveGit)(`DesktopBridge layouts on this machine (${hostOs})`, { timeout: 60_000 }, () => {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(tmpdir(), "ngb-layout-")));
  const outer = path.join(root, "Outer");
  const vault = path.join(outer, "Vault");
  fs.mkdirSync(path.join(vault, "Inner"), { recursive: true });
  const git = (cwd: string, ...args: string[]): string =>
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", ...args], { cwd, encoding: "utf8" });
  git(outer, "init", "-q", "-b", "main");
  fs.writeFileSync(path.join(vault, "note.md"), "n\n");
  const at = (layout: DesktopLayout) => new DesktopBridge(hostOs, vault, () => "", node, ".obsidian/plugins/x/runtime", () => layout);

  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  it("auto finds the outer repository, as before", async () => {
    const f = await at({ kind: "auto" }).discover();
    expect(path.relative(f.repoDir, outer)).toBe("");
    expect(f.vaultInRepo).toBe("Vault");
  });

  it("vault does not take the outer repository for the vault's own", async () => {
    const f = await at({ kind: "vault" }).discover();
    expect(f.repoDir).toBe("");
    expect(path.relative(f.targetDir!, vault)).toBe("");
  });

  it("above 1 is the outer repository, with the vault's place in it", async () => {
    const f = await at({ kind: "above", levels: 1 }).discover();
    expect(path.relative(f.repoDir, outer)).toBe("");
    expect(f.vaultInRepo).toBe("Vault");
  });

  it("inside creates the repository in its folder, and status speaks of that folder", async () => {
    const bridge = at({ kind: "inside", folder: "Inner/Repo" });
    expect((await bridge.discover()).repoDir).toBe("");
    const made = await bridge.run(req("init-repo", { branch: "main" }));
    expect(made.ok, JSON.stringify(made.error)).toBe(true);
    expect(fs.existsSync(path.join(vault, "Inner", "Repo", ".git"))).toBe(true);
    fs.writeFileSync(path.join(vault, "Inner", "Repo", "in.md"), "x\n");
    const st = await bridge.run(req("status"));
    expect(st.ok).toBe(true);
    expect(st.data!["repoInVault"]).toBe("Inner/Repo");
    expect(st.data!["vaultInRepo"]).toBe("");
    expect(st.data!["branchInfo"]).toContain("? in.md");
  });
});
