import { describe, expect, it, vi } from "vitest";
import {
  authorizeUrl,
  exchangeCode,
  fetchLogin,
  loopbackPortFor,
  oauthProviderFor,
  oauthReady,
  parseCallback,
  pkcePair,
  tokenPageFor,
  type HttpRequest,
} from "../src/desktop/oauth";
import { accountChoices, repoOwner } from "../src/desktop/accounts";

const apps = { github: { clientId: "Ov23liX", clientSecret: "s3" }, gitlab: { clientId: "gl1", clientSecret: "" } };

describe("OAuth providers", () => {
  it("knows GitHub and GitLab, and offers the browser only with a registered app", () => {
    expect(oauthReady(oauthProviderFor("github.com", apps))).toBe(true);
    expect(oauthReady(oauthProviderFor("GitLab.com", apps))).toBe(true);
    expect(oauthReady(oauthProviderFor("github.com", { github: { clientId: "", clientSecret: "" }, gitlab: apps.gitlab }))).toBe(false);
    expect(oauthProviderFor("git.example.org", apps)).toBeNull();
    // GitHub needs the secret too; GitLab is a public client.
    expect(oauthReady(oauthProviderFor("github.com", { github: { clientId: "x", clientSecret: "" }, gitlab: apps.gitlab }))).toBe(false);
    expect(loopbackPortFor(oauthProviderFor("gitlab.com", apps)!)).toBe(47813);
    expect(loopbackPortFor(oauthProviderFor("github.com", apps)!)).toBe(0);
  });

  it("builds the authorize address with PKCE, state and the chosen account", async () => {
    vi.stubGlobal("window", { crypto });
    const { verifier, challenge } = await pkcePair();
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const u = new URL(authorizeUrl(oauthProviderFor("github.com", apps)!, "http://127.0.0.1:5555/callback", "st", challenge, "maxkalem"));
    expect(u.origin + u.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(Object.fromEntries(u.searchParams)).toEqual({
      client_id: "Ov23liX",
      redirect_uri: "http://127.0.0.1:5555/callback",
      response_type: "code",
      scope: "repo",
      state: "st",
      code_challenge: challenge,
      code_challenge_method: "S256",
      login: "maxkalem",
    });
  });

  it("reads the browser's return and refuses a forged one", () => {
    expect(parseCallback("/callback?code=abc&state=st", "st")).toEqual({ code: "abc" });
    expect(parseCallback("/callback?error=access_denied&state=st", "st")).toEqual({ error: "access_denied" });
    expect(parseCallback("/callback?code=abc&state=other", "st")).toEqual({ error: "state_mismatch" });
  });

  it("trades the code for a token and asks who it belongs to", async () => {
    const seen: HttpRequest[] = [];
    const http = async (req: HttpRequest) => {
      seen.push(req);
      return req.url.endsWith("/access_token")
        ? { status: 200, text: JSON.stringify({ access_token: "gho_x", token_type: "bearer" }) }
        : { status: 200, text: JSON.stringify({ login: "maxkalem" }) };
    };
    const p = oauthProviderFor("github.com", apps)!;
    const token = await exchangeCode(p, http, "abc", "http://127.0.0.1:5555/callback", "ver");
    expect(token).toBe("gho_x");
    expect(Object.fromEntries(new URLSearchParams(seen[0]!.body))).toMatchObject({
      client_id: "Ov23liX",
      client_secret: "s3",
      code: "abc",
      code_verifier: "ver",
      grant_type: "authorization_code",
    });
    expect(await fetchLogin(p, http, token)).toBe("maxkalem");
    expect(seen[1]!.headers["Authorization"]).toBe("Bearer gho_x");
  });

  it("passes the host's refusal on", async () => {
    const http = async () => ({ status: 200, text: JSON.stringify({ error: "bad_verification_code", error_description: "The code passed is incorrect or expired." }) });
    await expect(exchangeCode(oauthProviderFor("github.com", apps)!, http, "x", "r", "v")).rejects.toThrow("incorrect or expired");
  });

  it("knows where tokens are made", () => {
    expect(tokenPageFor("github.com")).toContain("github.com/settings/tokens/new?scopes=repo");
    expect(tokenPageFor("git.example.org")).toBe("");
  });
});

describe("account choices", () => {
  it("puts the repository's account first, then the owner in its path, then known accounts, once each", () => {
    expect(repoOwner("https://github.com/armida/example-repo.git")).toBe("armida");
    expect(accountChoices("maxkalem", "armida", [{ user: "Armida", source: "gh" }, { user: "work", source: "keychain" }])).toEqual([
      "maxkalem",
      "armida",
      "work",
    ]);
    expect(accountChoices("", "", [])).toEqual([]);
  });
});

describe("the GitHub client secret", () => {
  it("is not in the source: a build without NGB_GITHUB_OAUTH_SECRET has none, and then GitHub is by token only", async () => {
    const { OAUTH_APPS: apps, oauthProviderFor: forHost, oauthReady: ready } = await import("../src/desktop/oauth");
    expect(apps.github.clientSecret).toBe("");
    expect(ready(forHost("github.com", apps)!)).toBe(false);
    expect(ready(forHost("gitlab.com", apps)!)).toBe(true);
  });
});
