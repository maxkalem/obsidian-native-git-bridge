import { describe, expect, it } from "vitest";
import { helperPlan, missingStoreAdvice } from "../src/desktop/desktopBridge";

describe("helperPlan: where the login store's helper is looked for", () => {
  it("Git for Windows: GCM beside git.exe in mingw64/bin is used by its bare name, wincred last", () => {
    const plan = helperPlan("win32", "C:/Program Files/Git/mingw64/libexec/git-core", "C:/Users/me/AppData/Local");
    expect(plan[0]).toEqual({ file: "C:/Program Files/Git/mingw64/libexec/git-core/git-credential-manager.exe", bare: "manager" });
    expect(plan[1]).toEqual({ file: "C:/Program Files/Git/mingw64/bin/git-credential-manager.exe", bare: "manager" });
    expect(plan.map((s) => s.file)).toContain("C:/Users/me/AppData/Local/Programs/Git Credential Manager/git-credential-manager.exe");
    expect(plan[plan.length - 1]).toEqual({ file: "C:/Program Files/Git/mingw64/libexec/git-core/git-credential-wincred.exe", bare: "wincred" });
  });

  it("a git bundled elsewhere on Windows falls back to the installed GCM by its full path", () => {
    const plan = helperPlan("win32", "C:/Tools/PortableGit/mingw64/libexec/git-core", "");
    const fallback = plan.find((s) => s.file === "C:/Program Files/Git/mingw64/bin/git-credential-manager.exe");
    expect(fallback).toBeDefined();
    expect(fallback!.bare).toBeUndefined();
  });

  it("Mac: the git's own osxkeychain first, then the Command Line Tools' by path", () => {
    const plan = helperPlan("darwin", "/Applications/Sourcetree.app/Contents/Resources/git_local/libexec/git-core", "");
    expect(plan[0]?.bare).toBe("osxkeychain");
    expect(plan[1]).toEqual({ file: "/Library/Developer/CommandLineTools/usr/libexec/git-core/git-credential-osxkeychain" });
  });

  it("Linux: libsecret in the git's exec path, then Fedora's and Debian's places", () => {
    const plan = helperPlan("linux", "/usr/libexec/git-core", "");
    expect(plan[0]).toEqual({ file: "/usr/libexec/git-core/git-credential-libsecret", bare: "libsecret" });
    expect(plan.map((s) => s.file)).toContain("/usr/share/doc/git/contrib/credential/libsecret/git-credential-libsecret");
  });

  it("no exec path: only the fixed places", () => {
    expect(helperPlan("win32", "", "").every((s) => s.bare === undefined)).toBe(true);
  });

  it("says what to install on each system", () => {
    expect(missingStoreAdvice("darwin")).toContain("command line developer tools");
    expect(missingStoreAdvice("win32")).toContain("Git for Windows");
    expect(missingStoreAdvice("linux")).toContain("git-credential-libsecret");
  });
});
