/**
 * Browser sign-in uses PKCE and a loopback redirect (RFC 8252). Git stores the token
 * through DesktopBridge.saveLogin. Credentials bundled with a desktop app are public (RFC
 * 8252, section 8.5).
 */

export interface OAuthApp {
  clientId: string;
  clientSecret: string;
}

/**
 * Release builds inject the GitHub OAuth credential into the public client.
 * Builds without it offer token sign-in only.
 */
declare const __NGB_GITHUB_OAUTH_SECRET__: string | undefined;
const GITHUB_OAUTH_SECRET = typeof __NGB_GITHUB_OAUTH_SECRET__ === "string" ? __NGB_GITHUB_OAUTH_SECRET__ : "";

/** The registered applications. Fill in after registering on each host. */
export const OAUTH_APPS: Record<"github" | "gitlab", OAuthApp> = {
  // OAuth callback http://127.0.0.1/callback.
  github: { clientId: "Ov23liiTUTbO5p1Mpb1G", clientSecret: GITHUB_OAUTH_SECRET },
  // Public PKCE client with write_repository and read_user scopes. Register
  // http://127.0.0.1:47813/callback as a redirect URI (see loopbackPortFor).
  gitlab: { clientId: "30802373ae91319a2c05a134c8987ef41770c28a6e37eff9cd6688c321b96e8d", clientSecret: "" },
};

export interface OAuthProvider {
  id: "github" | "gitlab";
  host: string;
  label: string;
  authorizeUrl: string;
  tokenUrl: string;
  userUrl: string;
  scope: string;
  app: OAuthApp;
}

export function oauthProviderFor(host: string, apps: Record<"github" | "gitlab", OAuthApp> = OAUTH_APPS): OAuthProvider | null {
  const h = host.toLowerCase();
  if (h === "github.com") {
    return {
      id: "github",
      host: h,
      label: "GitHub",
      authorizeUrl: "https://github.com/login/oauth/authorize",
      tokenUrl: "https://github.com/login/oauth/access_token",
      userUrl: "https://api.github.com/user",
      scope: "repo",
      app: apps.github,
    };
  }
  if (h === "gitlab.com") {
    return {
      id: "gitlab",
      host: h,
      label: "GitLab",
      authorizeUrl: "https://gitlab.com/oauth/authorize",
      tokenUrl: "https://gitlab.com/oauth/token",
      userUrl: "https://gitlab.com/api/v4/user",
      scope: "write_repository read_user",
      app: apps.gitlab,
    };
  }
  return null;
}

/** GitHub requires both app credentials for token exchange, even with PKCE. */
export function oauthReady(p: OAuthProvider | null): p is OAuthProvider {
  return p !== null && p.app.clientId !== "" && (p.id !== "github" || p.app.clientSecret !== "");
}

/**
 * The port the browser returns to. GitHub takes any port on 127.0.0.1 for a
 * callback registered without one; GitLab matches the address exactly, so
 * its application lists this one, and the system picks for GitHub.
 */
export function loopbackPortFor(p: OAuthProvider): number {
  return p.id === "gitlab" ? 47813 : 0;
}

/** The page that makes an access token, for the hosts whose address is known; "" otherwise. */
export function tokenPageFor(host: string): string {
  const h = host.toLowerCase();
  if (h === "github.com") return "https://github.com/settings/tokens/new?scopes=repo&description=Obsidian%20Native%20Git%20Bridge";
  if (h === "gitlab.com")
    return "https://gitlab.com/-/user_settings/personal_access_tokens?name=Obsidian%20Native%20Git%20Bridge&scopes=read_repository,write_repository";
  if (h === "bitbucket.org") return "https://bitbucket.org/account/settings/app-passwords/new";
  return "";
}

/** What an access token is called on the host, for the window's words. */
export function tokenNameFor(host: string): string {
  const h = host.toLowerCase();
  if (h === "github.com") return "personal access token (classic, repo scope)";
  if (h === "gitlab.com") return "personal access token (read_repository and write_repository)";
  if (h === "bitbucket.org") return "app password";
  return "access token or password";
}

function base64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function randomToken(bytes = 32): string {
  const a = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(a);
  return base64url(a);
}

/** A PKCE verifier and its S256 challenge. */
export async function pkcePair(): Promise<{ verifier: string; challenge: string }> {
  const verifier = randomToken(32);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return { verifier, challenge: base64url(new Uint8Array(digest)) };
}

export function authorizeUrl(
  p: OAuthProvider,
  redirectUri: string,
  state: string,
  challenge: string,
  loginHint = ""
): string {
  const q = new URLSearchParams({
    client_id: p.app.clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: p.scope,
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  });
  // GitHub preselects the account on its page; GitLab has no such hint.
  if (loginHint !== "" && p.id === "github") q.set("login", loginHint);
  return `${p.authorizeUrl}?${q.toString()}`;
}

export type CallbackResult = { code: string } | { error: string };

/** Reads the browser's return to the loopback address; a wrong state is refused as forged. */
export function parseCallback(pathAndQuery: string, state: string): CallbackResult {
  const q = new URL(pathAndQuery, "http://127.0.0.1").searchParams;
  if (q.get("state") !== state) return { error: "state_mismatch" };
  const err = q.get("error");
  if (err !== null) return { error: err };
  const code = q.get("code");
  return code !== null && code !== "" ? { code } : { error: "no_code" };
}

export interface HttpRequest {
  url: string;
  method: "GET" | "POST";
  headers: Record<string, string>;
  body?: string;
}
export type Http = (req: HttpRequest) => Promise<{ status: number; text: string }>;

/** The code for a token. Throws with the host's own reason when it refuses. */
export async function exchangeCode(p: OAuthProvider, http: Http, code: string, redirectUri: string, verifier: string): Promise<string> {
  const form = new URLSearchParams({
    client_id: p.app.clientId,
    code,
    redirect_uri: redirectUri,
    code_verifier: verifier,
    grant_type: "authorization_code",
  });
  if (p.app.clientSecret !== "") form.set("client_secret", p.app.clientSecret);
  const r = await http({
    url: p.tokenUrl,
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  });
  let data: { access_token?: string; error?: string; error_description?: string } = {};
  try {
    data = JSON.parse(r.text) as typeof data;
  } catch {
    /* reported below */
  }
  if (typeof data.access_token === "string" && data.access_token !== "") return data.access_token;
  throw new Error(data.error_description ?? data.error ?? `the host answered HTTP ${r.status}`);
}

/** The account name the token belongs to. */
export async function fetchLogin(p: OAuthProvider, http: Http, token: string): Promise<string> {
  const r = await http({
    url: p.userUrl,
    method: "GET",
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json", "User-Agent": "Native-Git-Bridge" },
  });
  try {
    const u = JSON.parse(r.text) as { login?: string; username?: string };
    return (p.id === "github" ? u.login : u.username) ?? "";
  } catch {
    return "";
  }
}

/** The page the browser shows after returning to this computer. */
export function callbackPage(ok: boolean): string {
  const msg = ok ? "Signed in. You can close this tab and return to Obsidian." : "The sign-in did not finish. Return to Obsidian for details.";
  return `<!doctype html><meta charset="utf-8"><title>Native Git Bridge</title><body style="font-family:system-ui;margin:4em;text-align:center"><h2>${msg}</h2></body>`;
}
