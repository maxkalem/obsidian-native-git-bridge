/**
 * Select the account by login name. Read only account listings and let Git's
 * credential helpers supply secrets.
 */

/** Where an account name was found, for the user. */
export type AccountSource = "gh" | "gcm" | "keychain";

export interface FoundAccount {
  user: string;
  source: AccountSource;
  /** GitHub CLI's active account for the host. */
  active?: boolean;
}

const SOURCE_LABEL: Record<AccountSource, string> = {
  gh: "GitHub CLI",
  gcm: "Git Credential Manager",
  keychain: "the macOS keychain",
};

export function accountSourceLabel(s: AccountSource): string {
  return SOURCE_LABEL[s];
}

/**
 * A user name git may be given. GitHub's own rule is narrower (letters,
 * digits, hyphens, 39 characters); other hosts allow dots and underscores.
 * Nothing that a shell or git's configuration parser would act on.
 */
export function validAccountName(u: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(u) && !looksLikeToken(u);
}

/**
 * A token pasted where a user name belongs. Recognised so that it is never
 * shown, listed or kept: GitHub's prefixes, GitLab's, and any long run of
 * letters and digits no person would pick as a name.
 */
export function looksLikeToken(u: string): boolean {
  return /^(gh[pousr]_|github_pat_|glpat-)/.test(u) || /^[A-Za-z0-9_-]{30,}$/.test(u);
}

export interface HttpsRemote {
  host: string;
  /** The user part of the address: a name, "" for none, or "secret" when it looks like a token (never the value). */
  user: string;
  userIsSecret: boolean;
  /** The same address without any user part. */
  clean: string;
}

/** Splits an https remote address; null for any other kind (ssh needs no account choice here). */
export function parseHttpsRemote(url: string): HttpsRemote | null {
  const m = /^https:\/\/(?:([^/@]*)@)?([^/:@]+)(:\d+)?(\/.*)?$/i.exec(url.trim());
  if (m === null) return null;
  const userinfo = m[1] ?? "";
  const user = userinfo.includes(":") ? userinfo.slice(0, userinfo.indexOf(":")) : userinfo;
  const secret = userinfo.includes(":") || (user !== "" && looksLikeToken(user));
  const host = (m[2] ?? "").toLowerCase();
  return {
    host,
    user: secret ? "" : decodeURIComponent(user),
    userIsSecret: secret,
    clean: `https://${m[2] ?? ""}${m[3] ?? ""}${m[4] ?? ""}`,
  };
}

/**
 * Parse both gh auth status formats. Older versions report one active account on stderr.
 * Newer versions list accounts and active flags on stdout. Ignore token lines.
 */
export function parseGhAuthStatus(text: string, host: string): FoundAccount[] {
  const out: FoundAccount[] = [];
  const lines = text.split(/\r?\n/);
  const h = host.toLowerCase();
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const m = /Logged in to (\S+) (?:account|as) ([A-Za-z0-9._-]+)/.exec(line);
    if (m === null || (m[1] ?? "").toLowerCase() !== h) continue;
    const user = m[2] ?? "";
    if (!validAccountName(user)) continue;
    let active = /Logged in to \S+ as /.test(line);
    for (let j = i + 1; j < lines.length && j <= i + 4; j++) {
      const next = lines[j] ?? "";
      if (/Logged in to /.test(next)) break;
      const a = /Active account:\s*(true|false)/.exec(next);
      if (a !== null) active = a[1] === "true";
    }
    out.push({ user, source: "gh", active });
  }
  return out;
}

/** `git credential-manager github list`: one account name per line. */
export function parseGcmGithubList(text: string): FoundAccount[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => validAccountName(l))
    .map((user) => ({ user, source: "gcm" as const }));
}

/** `security find-internet-password -s <host>` without -g: the "acct" attribute only. */
export function parseKeychainAccount(text: string): FoundAccount[] {
  const m = /"acct"<blob>="([^"]*)"/.exec(text);
  const user = m?.[1] ?? "";
  return validAccountName(user) ? [{ user, source: "keychain" }] : [];
}

/** One entry per name, the first source kept; GitHub CLI's active mark survives a merge. */
export function mergeAccounts(lists: readonly FoundAccount[][]): FoundAccount[] {
  const byUser = new Map<string, FoundAccount>();
  for (const a of lists.flat()) {
    const seen = byUser.get(a.user.toLowerCase());
    if (seen === undefined) byUser.set(a.user.toLowerCase(), { ...a });
    else if (a.active === true) seen.active = true;
  }
  return [...byUser.values()];
}

/** The repository-local configuration key git reads the user name from for this host. */
export function usernameKey(host: string): string {
  return `credential.https://${host}.username`;
}

/** "owner" from https://host/owner/repo.git, when it reads as an account name; "" otherwise. */
export function repoOwner(cleanUrl: string): string {
  const m = /^https:\/\/[^/]+\/([^/]+)\/[^/]+/i.exec(cleanUrl);
  const o = m?.[1] ?? "";
  return validAccountName(o) ? o : "";
}

/** Offer the repository's preferred login first and show each known account once. */
export function accountChoices(current: string, owner: string, found: readonly FoundAccount[]): string[] {
  const out: string[] = [];
  const add = (u: string): void => {
    if (u !== "" && validAccountName(u) && !out.some((x) => x.toLowerCase() === u.toLowerCase())) out.push(u);
  };
  add(current);
  add(owner);
  for (const a of found) add(a.user);
  return out;
}
