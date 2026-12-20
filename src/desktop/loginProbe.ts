import type { Exec } from "./gitExec";
import type { DesktopOs } from "./gitLocator";

/**
 * Probe each credential helper with a noninteractive git ls-remote. Only the exit status
 * matters. Avoid git credential fill because it prints credentials.
 */
export interface LoginSource {
  id: string;
  /** For the user: what this is, in a few words. */
  label: string;
  /**
   * The `credential.helper` value to run git with, or null for "whatever git
   * is already configured to do".
   */
  helper: string | null;
  /** The program behind the helper, where it was found by path (gh, Git Credential Manager). */
  program?: string;
}

export const CONFIGURED_LOGIN: LoginSource = {
  id: "configured",
  label: "git's own configuration",
  helper: null,
};

/**
 * Git resolves bare helper names. Check absolute paths and reject shell metacharacters
 * because Git passes helper paths to sh.
 */
export async function loginCandidates(
  os: DesktopOs,
  exists: (absolutePath: string) => Promise<boolean>,
  home = ""
): Promise<LoginSource[]> {
  const out: LoginSource[] = [CONFIGURED_LOGIN];
  const plain = (p: string): boolean => /^[A-Za-z0-9_./:\\-]+$/.test(p);
  const firstExisting = async (paths: string[]): Promise<string | null> => {
    for (const p of paths) {
      if (p !== "" && plain(p) && (await exists(p))) return p;
    }
    return null;
  };

  if (os === "darwin") {
    out.push({ id: "osxkeychain", label: "the macOS keychain", helper: "osxkeychain" });
  }
  if (os === "win32") {
    out.push({ id: "manager", label: "Git Credential Manager", helper: "manager" });
  } else {
    const gcm = await firstExisting([
      "/usr/local/share/gcm-core/git-credential-manager",
      "/opt/homebrew/bin/git-credential-manager",
      "/usr/local/bin/git-credential-manager",
      "/usr/bin/git-credential-manager",
    ]);
    if (gcm !== null) out.push({ id: "manager", label: "Git Credential Manager", helper: gcm, program: gcm });
  }
  if (os === "linux") {
    out.push({ id: "libsecret", label: "the desktop keyring", helper: "libsecret" });
  }
  const gh = await firstExisting(
    os === "win32"
      ? []
      : ["/opt/homebrew/bin/gh", "/usr/local/bin/gh", "/usr/bin/gh", home !== "" ? `${home}/.local/bin/gh` : ""]
  );
  if (gh !== null) out.push({ id: "gh", label: "GitHub CLI", helper: `!${gh} auth git-credential`, program: gh });
  return out;
}

/**
 * The `-c` arguments that make git use exactly this source for one command.
 * The empty value first clears the configured list, so the candidate is
 * tried alone. Nothing is written to any configuration file.
 */
export function helperArgs(source: LoginSource | null): string[] {
  if (source === null || source.helper === null) return [];
  return ["-c", "credential.helper=", "-c", `credential.helper=${source.helper}`];
}

/**
 * Disable core.askPass explicitly on Windows, where an empty GIT_ASKPASS may be treated
 * as unset.
 */
export const NO_ASKPASS_ARGS: readonly string[] = ["-c", "core.askPass="];

/**
 * Suppress terminal and askpass prompts. Disable interactive Git Credential Manager
 * sign-in only during probes.
 */
export function silentEnv(forProbe: boolean): Record<string, string> {
  const env: Record<string, string> = {
    GIT_TERMINAL_PROMPT: "0",
    GIT_ASKPASS: "",
    SSH_ASKPASS: "",
  };
  if (forProbe) env["GCM_INTERACTIVE"] = "never";
  return env;
}

const PROBE_TIMEOUT_MS = 20000;

export interface ProbeOutcome {
  /** The first source the remote accepted, or null when none did. */
  source: LoginSource | null;
  /** What was tried, in order, for the diagnostics. Ids only. */
  tried: string[];
}

/**
 * A successful read establishes access to the remote. Only a push can confirm
 * write permission.
 */
export async function probeLogin(
  exec: Exec,
  gitPath: string,
  repoDir: string,
  candidates: readonly LoginSource[],
  remote = "origin"
): Promise<ProbeOutcome> {
  const tried: string[] = [];
  for (const source of candidates) {
    tried.push(source.id);
    const res = await exec(gitPath, [...NO_ASKPASS_ARGS, ...helperArgs(source), "ls-remote", "--heads", remote], {
      cwd: repoDir,
      env: silentEnv(true),
      timeoutMs: PROBE_TIMEOUT_MS,
    });
    if (res.code === 0) return { source, tried };
  }
  return { source: null, tried };
}

export interface LoginRoute {
  kind: "gh" | "gcm" | "token";
  command: string;
  how: string;
}

/** The host in git's "could not read Password for 'https://user@host'" line, lowercased, or "". */
export function hostFromCredentialError(text: string): string {
  const m = /for '(?:[a-z+]+:\/\/)?(?:[^@'\/]*@)?([^\/':]+)/i.exec(text);
  return m === null ? "" : (m[1] ?? "").toLowerCase();
}

function shQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

/**
 * Prefer GitHub CLI for github.com, then Git Credential Manager. Otherwise use a terminal
 * prompt and the system credential store.
 */
export function loginRoute(
  os: DesktopOs,
  repoDir: string,
  host: string,
  found: readonly LoginSource[],
  /**
   * Use the same Git executable as the plugin. The terminal may resolve git to another
   * installation.
   */
  gitPath = ""
): LoginRoute {
  const gitSh = gitPath === "" ? "git" : shQuote(gitPath);
  const gitPs = gitPath === "" ? "git" : `& "${gitPath.replace(/"/g, '""')}"`;
  const gh = found.find((c) => c.id === "gh")?.program;
  if (gh !== undefined && host === "github.com") {
    return {
      kind: "gh",
      command: `${shQuote(gh)} auth login --hostname github.com --git-protocol https --web`,
      how: "GitHub CLI signs you in through the browser (OAuth) and keeps the login; the plugin then uses it.",
    };
  }
  const gcm = os === "win32" ? "manager" : found.find((c) => c.id === "manager")?.program;
  if (gcm !== undefined) {
    const command =
      os === "win32"
        ? `${gitPs} -C "${repoDir.replace(/"/g, '""')}" -c credential.helper=manager fetch`
        : // Unquoted on purpose: git runs an absolute helper path as it is, and a quote would make it not
          // absolute. The probe only offers a path with no character a shell acts on.
          `${gitSh} -C ${shQuote(repoDir)} -c credential.helper=${gcm} fetch`;
    return {
      kind: "gcm",
      command,
      how: "Git Credential Manager opens the browser to sign in (OAuth) and keeps the login; the plugin then uses it.",
    };
  }
  const helper = os === "darwin" ? "osxkeychain" : "libsecret";
  return {
    kind: "token",
    command: `${gitSh} -C ${shQuote(repoDir)} -c credential.helper=${helper} fetch`,
    how:
      "git asks for a password there (on GitHub a personal access token, made under Settings, Developer settings) and " +
      (os === "darwin" ? "the macOS keychain" : "the desktop keyring") +
      " keeps it. To sign in through the browser (OAuth) instead, install GitHub CLI" +
      (os === "darwin" ? " (brew install gh)" : "") +
      " or Git Credential Manager and press Fetch again: this window then copies their command.",
  };
}

const LOGIN_LABELS: Record<string, string> = {
  configured: CONFIGURED_LOGIN.label,
  osxkeychain: "the macOS keychain",
  manager: "Git Credential Manager",
  libsecret: "the desktop keyring",
  gh: "GitHub CLI",
};

/** "git's own configuration, the macOS keychain": the places the probe asked, for the user. */
export function loginPlacesTried(ids: readonly string[]): string {
  return ids.map((id) => LOGIN_LABELS[id] ?? id).join(", ");
}
