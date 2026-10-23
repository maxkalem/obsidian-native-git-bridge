import type { Exec } from "./gitExec";
import type { DesktopOs } from "./gitLocator";

/** Probe helpers through Git so credentials never enter the plugin process. */
export interface LoginSource {
  id: string;
  /** For the user: what this is, in a few words. */
  label: string;
  /**
   * The `credential.helper` value to run git with, or null for "whatever git
   * is already configured to do".
   */
  helper: string | null;
}

export const CONFIGURED_LOGIN: LoginSource = {
  id: "configured",
  label: "git's own configuration",
  helper: null,
};

/** Probe absolute paths directly. Git resolves helpers given by name. */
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
    if (gcm !== null) out.push({ id: "manager", label: "Git Credential Manager", helper: gcm });
  }
  if (os === "linux") {
    out.push({ id: "libsecret", label: "the desktop keyring", helper: "libsecret" });
  }
  const gh = await firstExisting(
    os === "win32"
      ? []
      : ["/opt/homebrew/bin/gh", "/usr/local/bin/gh", "/usr/bin/gh", home !== "" ? `${home}/.local/bin/gh` : ""]
  );
  if (gh !== null) out.push({ id: "gh", label: "GitHub CLI", helper: `!${gh} auth git-credential` });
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
 * Disable both environment and configured askpass programs for unattended
 * requests.
 */
export const NO_ASKPASS_ARGS: readonly string[] = ["-c", "core.askPass="];

/**
 * Disable interactive prompts. Apply probe-only restrictions only during
 * discovery.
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
