import { describe, expect, it } from "vitest";
import path from "node:path";
import { DesktopBridge, type NodeParts } from "../src/desktop/desktopBridge";
import type { ExecOptions } from "../src/desktop/gitExec";

const CLT_HELPER = "/Library/Developer/CommandLineTools/usr/libexec/git-core/git-credential-osxkeychain";

function fakeMac(remoteAccepts: boolean, files: string[] = [CLT_HELPER], execPath = "/Library/Developer/CommandLineTools/usr/libexec/git-core") {
  const calls: { args: readonly string[]; opts?: ExecOptions }[] = [];
  const git = "/Library/Developer/CommandLineTools/usr/bin/git";
  const config = new Map<string, string>();
  let url = "https://github.com/armida/example-repo.git";
  const node: NodeParts = {
    env: { HOME: "/Users/me", PATH: "/usr/bin" },
    path: path.posix,
    fs: {
      promises: {
        readFile: async () => "",
        stat: async (p: string) => ({ isFile: () => p === git || files.includes(p), isDirectory: () => true, size: 0, mtimeMs: 0 }),
        rm: async () => {},
        rename: async () => {},
        readdir: async () => [],
        rmdir: async () => {},
        writeFile: async () => {},
        mkdir: async () => undefined,
      },
    },
    exec: async (_file, args, opts) => {
      calls.push({ args, opts });
      const ok = { code: 0, stdout: "", stderr: "" };
      if (args[0] === "--version") return { ...ok, stdout: "git version 2.39.5\n" };
      if (args[0] === "--exec-path") return { ...ok, stdout: execPath + "\n" };
      if (args.includes("--show-toplevel")) return { ...ok, stdout: "/Users/me/v\n" };
      if (args[0] === "remote" && args[1] === "get-url") return { ...ok, stdout: url + "\n" };
      if (args[0] === "remote" && args[1] === "set-url") {
        url = args[3]!;
        return ok;
      }
      if (args[0] === "config" && args[2] === "--get") {
        const v = config.get(args[3]!);
        return v === undefined ? { code: 1, stdout: "", stderr: "" } : { ...ok, stdout: v + "\n" };
      }
      if (args[0] === "config" && args[2] === "--unset") {
        config.delete(args[3]!);
        return ok;
      }
      if (args[0] === "config" && args[1] === "--local") {
        config.set(args[2]!, args[3]!);
        return ok;
      }
      if (args.includes("ls-remote")) {
        const keychain = args.some((a) => a === "credential.helper=osxkeychain" || a === `credential.helper=${CLT_HELPER}`);
        return keychain && remoteAccepts ? ok : { code: 128, stdout: "", stderr: "fatal: could not read Password" };
      }
      return ok;
    },
  };
  return { node, calls, git, config };
}

describe("saving a login in the system's store", () => {
  it("gives the token to git on standard input, keychain only, and makes the account the repository's", async () => {
    const mac = fakeMac(true);
    const b = new DesktopBridge("darwin", "/Users/me/v", () => mac.git, mac.node);
    expect(b.loginStore.helper).toBe("osxkeychain");
    const r = await b.saveLogin("github.com", "armida", "ghp_secret");
    expect(r).toEqual({ ok: true, error: "", store: "the macOS keychain" });
    const approve = mac.calls.find((c) => c.args.includes("approve"))!;
    expect(approve.args).toEqual(["-c", "credential.helper=", "-c", "credential.helper=osxkeychain", "credential", "approve"]);
    expect(approve.opts?.stdin).toBe("protocol=https\nhost=github.com\nusername=armida\npassword=ghp_secret\n\n");
    expect(mac.calls.some((c) => c.args.some((a) => a.includes("ghp_secret")))).toBe(false);
    expect(mac.config.get("credential.https://github.com.username")).toBe("armida");
  });

  it("takes a refused login out again and puts the previous account back", async () => {
    const mac = fakeMac(false);
    const b = new DesktopBridge("darwin", "/Users/me/v", () => mac.git, mac.node);
    const r = await b.saveLogin("github.com", "armida", "ghp_bad");
    expect(r.ok).toBe(false);
    expect(r.error).toContain("did not accept");
    expect(mac.calls.some((c) => c.args.includes("reject"))).toBe(true);
    expect(mac.config.has("credential.https://github.com.username")).toBe(false);
  });

  it("refuses a token with a line break, which would add fields to git's input", async () => {
    const mac = fakeMac(true);
    const r = await new DesktopBridge("darwin", "/Users/me/v", () => mac.git, mac.node).saveLogin("github.com", "armida", "a\nhost=evil");
    expect(r.ok).toBe(false);
    expect(mac.calls.some((c) => c.args.includes("approve"))).toBe(false);
  });

  it("uses the Command Line Tools' keychain helper by path when the plugin's git has none (Sourcetree's git)", async () => {
    const mac = fakeMac(true, [CLT_HELPER], "/Applications/Sourcetree.app/Contents/Resources/git_local/libexec/git-core");
    const b = new DesktopBridge("darwin", "/Users/me/v", () => mac.git, mac.node);
    expect(await b.keychainHelper()).toBe(CLT_HELPER);
    expect((await b.saveLogin("github.com", "armida", "t")).ok).toBe(true);
    expect(mac.calls.find((c) => c.args.includes("approve"))!.args).toContain(`credential.helper=${CLT_HELPER}`);
  });

  it("says what to install when no git on the Mac can reach the keychain", async () => {
    const mac = fakeMac(true, [], "/Applications/Sourcetree.app/Contents/Resources/git_local/libexec/git-core");
    const b = new DesktopBridge("darwin", "/Users/me/v", () => mac.git, mac.node);
    expect(await b.keychainHelper()).toBeNull();
    const r = await b.saveLogin("github.com", "armida", "t");
    expect(r.ok).toBe(false);
    expect(r.error).toContain("command line developer tools");
  });
});
