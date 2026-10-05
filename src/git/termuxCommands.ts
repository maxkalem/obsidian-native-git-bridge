/**
 * Quote the absolute repository path for the Termux shell. Credentials and
 * identity values are entered in the terminal.
 */

/** The one shared guard: the vault as Termux sees it, absolute, trimmed. */
function termuxRepoPath(repoPathHint: string): string | null {
  const repo = repoPathHint.trim().replace(/\/+$/, "");
  if (repo === "" || !repo.startsWith("/")) return null;
  return repo;
}

/**
 * Shared storage can report another owner. Apply the ownership exception only to
 * this repository and command.
 */
function enterRepo(repo: string): string {
  return (
    `cd "${repo}" && ` +
    `export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=safe.directory GIT_CONFIG_VALUE_0="${repo}"`
  );
}

/**
 * Set a LOCAL git identity, with git's own prompts. `read -p` is what makes
 * the values visible as they are typed, and the closing `--name-only` listing
 * is what makes git answer visibly that both keys now exist — without ever
 * printing a value into a log the plugin could see.
 *
 * The listing carries `--no-pager`: it runs at a real tty, where git pages
 * multi-line output, and a device with a broken `core.pager` (a program that
 * does not exist — a real phone has exactly that) dies with "unable to
 * execute pager" AFTER the identity was already written, which reads as the
 * whole command failing. The runner is immune via `-c core.pager=cat`; a
 * pasted command has to defend itself.
 */
export function identitySetupCommand(repoPathHint: string): string | null {
  const repo = termuxRepoPath(repoPathHint);
  if (repo === null) return null;
  return (
    `(${enterRepo(repo)} && read -p "user.name: " n && git config --local user.name "$n" && ` +
    `read -p "user.email: " e && git config --local user.email "$e" && ` +
    `git --no-pager config --local --name-only --get-regexp '^user\\.')`
  );
}

/**
 * The `safe.directory` fix for a repository git refuses over dubious
 * ownership. This stays a clipboard command because a repository git refuses is a profile the runner rejects
 * before the dispatcher, so a one-tap action would need a new dispatch state
 * in the runner's most load-bearing gating, and the risk was judged not worth
 * one paste. The command re-applies the same trust the pairing established.
 */
export function safeDirectoryCommand(repoPathHint: string): string | null {
  const repo = termuxRepoPath(repoPathHint);
  if (repo === null) return null;
  return `git config --global --add safe.directory "${repo}"`;
}

/**
 * This affects every repository in Termux. Prefer a local helper reset when
 * only one repository needs a different login. Unset by key to avoid printing
 * a helper that may contain a token.
 */
export function dropGlobalCredHelperCommand(): string {
  return "git config --global --unset-all credential.helper";
}

/** Profile ids are generated, and this is their whole alphabet. */
const PROFILE_ID_RE = /^p-[0-9a-f]{8,32}$/;
/**
 * The https remote, in the subset that is safe to put inside double quotes.
 * `lastRemoteUrl` comes from `git config`, not from a field this plugin
 * validated, so a URL carrying `"`, `$`, a backtick or a backslash would be
 * read by the shell rather than by git. Such a URL falls back to the plain
 * fetch below instead of being quoted more cleverly.
 */
const QUOTABLE_HTTPS = /^https:\/\/[A-Za-z0-9._~:/?#[\]@!&'()*+,;=%-]+$/;

/**
 * The runner disables prompts. For HTTPS, reset the helper list before
 * selecting the profile's store, reject the stale entry and fetch
 * interactively. SSH needs only the fetch.
 */
export function credentialsSetupCommand(opts: {
  repoPathHint: string;
  profileId: string;
  /** The remote as the last status reported it; empty when unknown. */
  remoteUrl: string;
}): string | null {
  const repo = termuxRepoPath(opts.repoPathHint);
  if (repo === null) return null;
  const fetch = `(${enterRepo(repo)} && git fetch)`;
  const url = opts.remoteUrl.trim();
  if (!QUOTABLE_HTTPS.test(url) || !PROFILE_ID_RE.test(opts.profileId)) return fetch;
  const credsFile = `$HOME/.config/native-git-bridge/creds/${opts.profileId}`;
  return (
    `(${enterRepo(repo)} && ` +
    // `;` and not `&&`: unsetting a key that is not there exits 5, and a
    // repository whose helper was never configured is exactly the one that
    // needs the two adds below.
    `git config --local --unset-all credential.helper; ` +
    `git config --local --add credential.helper '' && ` +
    `git config --local --add credential.helper "store --file=${credsFile}" && ` +
    `printf 'url=%s\\n\\n' "${url}" | git credential reject && ` +
    `git fetch)`
  );
}
