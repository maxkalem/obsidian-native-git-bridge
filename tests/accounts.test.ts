import { describe, expect, it } from "vitest";
import {
  looksLikeToken,
  mergeAccounts,
  parseGcmGithubList,
  parseGhAuthStatus,
  parseHttpsRemote,
  parseKeychainAccount,
  usernameKey,
  validAccountName,
} from "../src/desktop/accounts";

describe("parseGhAuthStatus", () => {
  it("reads several accounts and which one is active (gh 2.40+)", () => {
    const text = [
      "github.com",
      "  ✓ Logged in to github.com account maxkalem (keyring)",
      "  - Active account: true",
      "  - Git operations protocol: https",
      "  - Token: gho_************************************",
      "",
      "  ✓ Logged in to github.com account work-max (keyring)",
      "  - Active account: false",
      "  - Token: gho_************************************",
    ].join("\n");
    expect(parseGhAuthStatus(text, "github.com")).toEqual([
      { user: "maxkalem", source: "gh", active: true },
      { user: "work-max", source: "gh", active: false },
    ]);
  });

  it("reads the older one-account shape, active by definition, and skips other hosts", () => {
    const text = "github.com\n  ✓ Logged in to github.com as maxkalem (oauth_token)\nghe.corp\n  ✓ Logged in to ghe.corp as other (x)";
    expect(parseGhAuthStatus(text, "github.com")).toEqual([{ user: "maxkalem", source: "gh", active: true }]);
  });

  it("finds nothing when not signed in", () => {
    expect(parseGhAuthStatus("You are not logged into any GitHub hosts. To log in, run: gh auth login", "github.com")).toEqual([]);
  });
});

describe("other listings", () => {
  it("reads Git Credential Manager's account list", () => {
    expect(parseGcmGithubList("maxkalem\nwork-max\n")).toEqual([
      { user: "maxkalem", source: "gcm" },
      { user: "work-max", source: "gcm" },
    ]);
  });

  it("reads only the account attribute of a keychain entry", () => {
    const text = 'keychain: "/Users/me/Library/Keychains/login.keychain-db"\nattributes:\n    "acct"<blob>="maxkalem"\n    "srvr"<blob>="github.com"';
    expect(parseKeychainAccount(text)).toEqual([{ user: "maxkalem", source: "keychain" }]);
    expect(parseKeychainAccount('"acct"<blob>="ghp_abcdefghijklmnopqrstuvwxyz0123456789"')).toEqual([]);
  });

  it("merges by name, keeping the first source and GitHub CLI's active mark", () => {
    expect(
      mergeAccounts([
        [{ user: "maxkalem", source: "keychain" }],
        [{ user: "MaxKalem", source: "gh", active: true }, { user: "work", source: "gh", active: false }],
      ])
    ).toEqual([
      { user: "maxkalem", source: "keychain", active: true },
      { user: "work", source: "gh", active: false },
    ]);
  });
});

describe("names and addresses", () => {
  it("accepts a user name and refuses a token or anything a shell acts on", () => {
    expect(validAccountName("max-kalem")).toBe(true);
    expect(validAccountName("ghp_abc")).toBe(false);
    expect(validAccountName("a b")).toBe(false);
    expect(validAccountName("-x")).toBe(false);
    expect(looksLikeToken("abcdefghijklmnopqrstuvwxyz0123456789")).toBe(true);
  });

  it("splits an https remote and never keeps a token", () => {
    expect(parseHttpsRemote("https://maxkalem@github.com/o/r.git")).toEqual({
      host: "github.com",
      user: "maxkalem",
      userIsSecret: false,
      clean: "https://github.com/o/r.git",
    });
    expect(parseHttpsRemote("https://ghp_abcdefghijklmnopqrstuvwxyz0123@github.com/o/r.git")).toMatchObject({
      user: "",
      userIsSecret: true,
      clean: "https://github.com/o/r.git",
    });
    expect(parseHttpsRemote("https://u:pw@GitHub.com:8443/o/r")).toMatchObject({ host: "github.com", user: "", userIsSecret: true, clean: "https://GitHub.com:8443/o/r" });
    expect(parseHttpsRemote("git@github.com:o/r.git")).toBeNull();
  });

  it("names the repository-local key git reads the user name from", () => {
    expect(usernameKey("github.com")).toBe("credential.https://github.com.username");
  });
});
