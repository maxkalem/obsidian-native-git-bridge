import { describe, expect, it } from "vitest";
import type { Exec } from "../src/desktop/gitExec";
import { APPLE_GIT_STUB, gitCandidates, locateGit } from "../src/desktop/gitLocator";

/** An exec that knows a fixed set of programs and records what it was asked. */
function fakeExec(answers: Record<string, { code: number; stdout?: string }>): { exec: Exec; calls: string[] } {
  const calls: string[] = [];
  const exec: Exec = async (file, args) => {
    calls.push([file, ...args].join(" "));
    const a = answers[file];
    return a ? { code: a.code, stdout: a.stdout ?? "", stderr: "" } : { code: -1, stdout: "", stderr: "ENOENT" };
  };
  return { exec, calls };
}

describe("gitCandidates", () => {
  it("puts the user's own path first and never lists a place twice", () => {
    const list = gitCandidates("darwin", { path: "/opt/homebrew/bin:/usr/bin" }, " /custom/git ");
    expect(list[0]).toBe("/custom/git");
    expect(list[1]).toBe("/opt/homebrew/bin/git");
    expect(list.filter((p) => p === "/opt/homebrew/bin/git")).toHaveLength(1);
    expect(list.filter((p) => p === APPLE_GIT_STUB)).toHaveLength(1);
  });

  it("looks beyond PATH on a Mac, where a GUI app does not inherit the shell's", () => {
    const list = gitCandidates("darwin", { path: "", home: "/Users/u" });
    expect(list).toContain("/opt/homebrew/bin/git");
    expect(list).toContain("/usr/local/bin/git");
    expect(list).toContain("/Applications/Fork.app/Contents/Resources/git-instance/bin/git");
    expect(list).toContain("/Users/u/Applications/Fork.app/Contents/Resources/git-instance/bin/git");
  });

  it("uses the platform's separator and executable name on Windows", () => {
    const list = gitCandidates("win32", {
      path: "C:\\Tools;C:\\Other\\",
      programFiles: "C:\\Program Files",
      localAppData: "C:\\Users\\u\\AppData\\Local",
    });
    expect(list.slice(0, 2)).toEqual(["C:\\Tools\\git.exe", "C:\\Other\\git.exe"]);
    expect(list).toContain("C:\\Program Files\\Git\\cmd\\git.exe");
    expect(list).toContain("C:\\Users\\u\\AppData\\Local\\Programs\\Git\\cmd\\git.exe");
  });
});

describe("locateGit", () => {
  it("returns the first candidate that answers as git", async () => {
    const { exec } = fakeExec({
      "/a/git": { code: 1 },
      "/b/git": { code: 0, stdout: "git version 2.45.1\n" },
      "/c/git": { code: 0, stdout: "git version 2.50.0\n" },
    });
    expect(await locateGit(exec, "linux", ["/missing/git", "/a/git", "/b/git", "/c/git"])).toEqual({
      path: "/b/git",
      version: "2.45.1",
    });
  });

  it("does not accept a program that exits 0 and is not git", async () => {
    const { exec } = fakeExec({ "/a/git": { code: 0, stdout: "hello\n" } });
    expect(await locateGit(exec, "linux", ["/a/git"])).toBeNull();
  });

  it("never starts Apple's stub when the developer tools are absent", async () => {
    const { exec, calls } = fakeExec({
      "/usr/bin/xcode-select": { code: 2 },
      [APPLE_GIT_STUB]: { code: 0, stdout: "git version 2.39.5 (Apple Git-154)\n" },
    });
    expect(await locateGit(exec, "darwin", [APPLE_GIT_STUB])).toBeNull();
    expect(calls).toEqual(["/usr/bin/xcode-select -p"]);
  });

  it("uses Apple's git when the developer tools are there", async () => {
    const { exec } = fakeExec({
      "/usr/bin/xcode-select": { code: 0, stdout: "/Library/Developer/CommandLineTools\n" },
      [APPLE_GIT_STUB]: { code: 0, stdout: "git version 2.39.5 (Apple Git-154)\n" },
    });
    expect(await locateGit(exec, "darwin", [APPLE_GIT_STUB])).toEqual({ path: APPLE_GIT_STUB, version: "2.39.5" });
  });

  it("asks about the stub only on a Mac", async () => {
    const { exec, calls } = fakeExec({ [APPLE_GIT_STUB]: { code: 0, stdout: "git version 2.43.0\n" } });
    expect(await locateGit(exec, "linux", [APPLE_GIT_STUB])).not.toBeNull();
    expect(calls).toEqual([`${APPLE_GIT_STUB} --version`]);
  });
});
