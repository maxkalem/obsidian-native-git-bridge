import { describe, expect, it } from "vitest";
import type { Exec, ExecOptions } from "../src/desktop/gitExec";
import { CONFIGURED_LOGIN, helperArgs, loginCandidates, probeLogin, silentEnv } from "../src/desktop/loginProbe";

const has =
  (...paths: string[]) =>
  async (p: string): Promise<boolean> =>
    paths.includes(p);

describe("loginCandidates", () => {
  it("starts with git's own configuration, then the keychain, on a Mac", async () => {
    const list = await loginCandidates("darwin", has());
    expect(list.map((s) => s.id)).toEqual(["configured", "osxkeychain"]);
    expect(list[0]).toBe(CONFIGURED_LOGIN);
  });

  it("offers Git Credential Manager and GitHub CLI only where they are installed", async () => {
    const list = await loginCandidates(
      "darwin",
      has("/usr/local/share/gcm-core/git-credential-manager", "/opt/homebrew/bin/gh")
    );
    expect(list.map((s) => s.id)).toEqual(["configured", "osxkeychain", "manager", "gh"]);
    expect(list[2]!.helper).toBe("/usr/local/share/gcm-core/git-credential-manager");
    expect(list[3]!.helper).toBe("!/opt/homebrew/bin/gh auth git-credential");
  });

  it("leaves out a helper whose path a shell would act on", async () => {
    const odd = "/Users/a b/.local/bin/gh";
    const list = await loginCandidates("darwin", has(odd), "/Users/a b");
    expect(list.map((s) => s.id)).not.toContain("gh");
  });
});

describe("helperArgs", () => {
  it("adds nothing for git's own configuration", () => {
    expect(helperArgs(null)).toEqual([]);
    expect(helperArgs(CONFIGURED_LOGIN)).toEqual([]);
  });

  it("clears the configured helpers before naming the one to try", () => {
    expect(helperArgs({ id: "osxkeychain", label: "", helper: "osxkeychain" })).toEqual([
      "-c",
      "credential.helper=",
      "-c",
      "credential.helper=osxkeychain",
    ]);
  });
});

describe("probeLogin", () => {
  it("returns the first source the remote accepts and stops there", async () => {
    const seen: { args: string[]; opts?: ExecOptions }[] = [];
    const exec: Exec = async (_file, args, opts) => {
      seen.push({ args: [...args], opts });
      const ok = args.includes("credential.helper=osxkeychain");
      return { code: ok ? 0 : 128, stdout: ok ? "abc\trefs/heads/main\n" : "", stderr: "" };
    };
    const candidates = await loginCandidates("darwin", has("/opt/homebrew/bin/gh"));
    const outcome = await probeLogin(exec, "/usr/bin/git", "/repo", candidates);
    expect(outcome.source?.id).toBe("osxkeychain");
    expect(outcome.tried).toEqual(["configured", "osxkeychain"]);
    expect(seen).toHaveLength(2);
  });

  it("asks with every prompt switched off and never through `credential fill`", async () => {
    const seen: { args: string[]; opts?: ExecOptions }[] = [];
    const exec: Exec = async (_file, args, opts) => {
      seen.push({ args: [...args], opts });
      return { code: 128, stdout: "", stderr: "" };
    };
    const outcome = await probeLogin(exec, "/usr/bin/git", "/repo", await loginCandidates("darwin", has()));
    expect(outcome.source).toBeNull();
    for (const call of seen) {
      expect(call.args.slice(-3)).toEqual(["ls-remote", "--heads", "origin"]);
      expect(call.args).not.toContain("credential");
      expect(call.opts?.cwd).toBe("/repo");
      expect(call.opts?.env).toMatchObject({ GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "", GCM_INTERACTIVE: "never" });
      expect(call.opts?.timeoutMs).toBeGreaterThan(0);
    }
  });
});

describe("silentEnv", () => {
  it("lets Git Credential Manager open its window for a real command, not for a probe", () => {
    expect(silentEnv(true)["GCM_INTERACTIVE"]).toBe("never");
    expect("GCM_INTERACTIVE" in silentEnv(false)).toBe(false);
    expect(silentEnv(false)["GIT_TERMINAL_PROMPT"]).toBe("0");
  });
});
