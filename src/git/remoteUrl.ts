/**
 * Validate before sending and again in the runner. Keep credentials in Termux,
 * out of the URL.
 */

export const MAX_REMOTE_URL_LENGTH = 512;

export type RemoteUrlProblem =
  | "empty"
  | "too-long"
  | "option-like"
  | "not-printable-ascii"
  | "credentials"
  | "unsupported-scheme";

export interface RemoteUrlVerdict {
  ok: boolean;
  /** Trimmed URL; only meaningful when ok. */
  url: string;
  problem?: RemoteUrlProblem;
  /** Ready to show to the user. */
  reason?: string;
}

const REASONS: Record<RemoteUrlProblem, string> = {
  empty: "Enter the repository URL.",
  "too-long": `The URL is longer than ${MAX_REMOTE_URL_LENGTH} characters.`,
  "option-like":
    "A URL may not start with '-': git would read it as an option, not an address.",
  "not-printable-ascii":
    "The URL contains a space or a character that is not plain ASCII. Copy it again from your git host.",
  credentials:
    "This URL carries credentials before the '@'. Use the clean https://host/… form: credentials stay in Termux (asked for once and saved there), and this plugin never handles one. A token pasted as the username is still a token: a real vault lost its working setup to exactly that shape.",
  "unsupported-scheme":
    "Use https://host/owner/repo.git, ssh://host/path, git@host:owner/repo.git, or file:///absolute/path for a local copy. Plain http and git:// are not accepted.",
};

const PRINTABLE_ASCII = /^[!-~]+$/;
// Reject passwords in every scheme. On HTTPS a token may occupy the username
// field alone, so reject all userinfo before writing the remote URL.
const CREDENTIALS = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/[^/@]*:[^/@]*@/;
const HTTPS_USERINFO = /^https:\/\/[^/@]+@/i;
const SCP_LIKE = /^[A-Za-z0-9._-]+@[A-Za-z0-9._-]+:[^ ]+$/;

export function validateRemoteUrl(raw: string): RemoteUrlVerdict {
  const url = raw.trim();
  const fail = (problem: RemoteUrlProblem): RemoteUrlVerdict => ({
    ok: false,
    url,
    problem,
    reason: REASONS[problem],
  });
  if (url === "") return fail("empty");
  if (url.length > MAX_REMOTE_URL_LENGTH) return fail("too-long");
  if (url.startsWith("-")) return fail("option-like");
  if (!PRINTABLE_ASCII.test(url)) return fail("not-printable-ascii");
  if (CREDENTIALS.test(url)) return fail("credentials");
  if (HTTPS_USERINFO.test(url)) return fail("credentials");
  if (url.startsWith("https://") || url.startsWith("ssh://") || url.startsWith("file:///")) {
    return { ok: true, url };
  }
  if (SCP_LIKE.test(url)) return { ok: true, url };
  return fail("unsupported-scheme");
}

/**
 * What to show instead of a URL that may carry a username. The runner redacts
 * `user:pass@` the same way; this covers the display side (settings, logs,
 * result windows) for URLs that were configured outside the plugin.
 */
export function redactRemoteUrl(url: string): string {
  return url.replace(/^([A-Za-z][A-Za-z0-9+.-]*:\/\/)[^/@]+@/, "$1***@");
}

/**
 * Return a web link only for recognized hosts and strip credentials before
 * displaying it.
 */
export function remoteFileUrl(remote: string, path: string, commit: string): string | null {
  if (!/^[0-9a-f]{7,40}$/i.test(commit)) return null;
  let host = "";
  let repo = "";
  const https = /^https:\/\/(?:[^/@]+@)?([A-Za-z0-9._-]+)\/(.+)$/.exec(remote.trim());
  const scp = /^[A-Za-z0-9._-]+@([A-Za-z0-9._-]+):(.+)$/.exec(remote.trim());
  if (https) {
    host = https[1]!.toLowerCase();
    repo = https[2]!;
  } else if (scp) {
    host = scp[1]!.toLowerCase();
    repo = scp[2]!;
  } else {
    return null;
  }
  repo = repo.replace(/\.git$/, "").replace(/\/+$/, "");
  // owner/repo exactly: a deeper path is a shape this mapper does not know.
  if (!/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(repo)) return null;
  const encPath = path.split("/").map(encodeURIComponent).join("/");
  if (host === "github.com") return `https://github.com/${repo}/blob/${commit}/${encPath}`;
  if (host === "gitlab.com") return `https://gitlab.com/${repo}/-/blob/${commit}/${encPath}`;
  return null;
}

/** Branch names accepted by the bootstrap actions (a safe subset of git's rules). */
export function isValidBranchName(name: string): boolean {
  if (name === "" || name.length > 100) return false;
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(name)) return false;
  if (name.includes("..") || name.includes("//")) return false;
  if (name.endsWith(".lock") || name.endsWith("/")) return false;
  return true;
}
