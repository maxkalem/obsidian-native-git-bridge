import { describe, expect, it } from "vitest";
import { hostFromCredentialError, loginPlacesTried, loginRoute, type LoginSource } from "../src/desktop/loginProbe";

const gh: LoginSource = { id: "gh", label: "GitHub CLI", helper: "!/opt/homebrew/bin/gh auth git-credential", program: "/opt/homebrew/bin/gh" };
const gcm: LoginSource = {
  id: "manager",
  label: "Git Credential Manager",
  helper: "/usr/local/share/gcm-core/git-credential-manager",
  program: "/usr/local/share/gcm-core/git-credential-manager",
};

describe("loginRoute", () => {
  it("prefers GitHub CLI's browser sign-in for github.com", () => {
    const r = loginRoute("darwin", "/Users/me/v", "github.com", [gcm, gh]);
    expect(r.kind).toBe("gh");
    expect(r.command).toBe("'/opt/homebrew/bin/gh' auth login --hostname github.com --git-protocol https --web");
    expect(r.how).toContain("OAuth");
  });

  it("uses Git Credential Manager for another host, its path unquoted inside the helper value", () => {
    const r = loginRoute("darwin", "/Users/me/v", "gitlab.com", [gh, gcm]);
    expect(r.kind).toBe("gcm");
    expect(r.command).toBe("git -C '/Users/me/v' -c credential.helper=/usr/local/share/gcm-core/git-credential-manager fetch");
  });

  it("uses Git Credential Manager on Windows, quoted for PowerShell", () => {
    const r = loginRoute("win32", "C:\\git\\example-repo", "github.com", []);
    expect(r).toMatchObject({ kind: "gcm", command: 'git -C "C:\\git\\example-repo" -c credential.helper=manager fetch' });
  });

  it("falls back to a token in the keychain on a Mac with neither, and says how to get the browser sign-in", () => {
    const r = loginRoute("darwin", "/Users/me/Vault's copy", "github.com", []);
    expect(r.kind).toBe("token");
    expect(r.command).toBe("git -C '/Users/me/Vault'\\''s copy' -c credential.helper=osxkeychain fetch");
    expect(r.how).toContain("brew install gh");
  });

  it("uses the desktop keyring on Linux without either program", () => {
    expect(loginRoute("linux", "/home/me/v", "github.com", []).command).toBe(
      "git -C '/home/me/v' -c credential.helper=libsecret fetch"
    );
  });
});

describe("loginRoute with the plugin's git", () => {
  it("names the git the plugin runs, not whatever `git` is in Terminal", () => {
    expect(loginRoute("darwin", "/Users/me/v", "github.com", [], "/Library/Developer/CommandLineTools/usr/bin/git").command).toBe(
      "'/Library/Developer/CommandLineTools/usr/bin/git' -C '/Users/me/v' -c credential.helper=osxkeychain fetch"
    );
    expect(loginRoute("win32", "C:\\v", "github.com", [], "C:\\Program Files\\Git\\cmd\\git.exe").command).toBe(
      '& "C:\\Program Files\\Git\\cmd\\git.exe" -C "C:\\v" -c credential.helper=manager fetch'
    );
  });
});

describe("hostFromCredentialError", () => {
  it("reads the host from git's prompt line, user name or not", () => {
    expect(hostFromCredentialError("fatal: could not read Password for 'https://maxk@github.com': terminal prompts disabled")).toBe(
      "github.com"
    );
    expect(hostFromCredentialError("fatal: could not read Username for 'https://GitHub.com': x")).toBe("github.com");
    expect(hostFromCredentialError("fatal: Authentication failed")).toBe("");
  });
});

describe("loginPlacesTried", () => {
  it("names the places in plain language", () => {
    expect(loginPlacesTried(["configured", "osxkeychain", "gh"])).toBe("git's own configuration, the macOS keychain, GitHub CLI");
    expect(loginPlacesTried([])).toBe("");
  });
});
