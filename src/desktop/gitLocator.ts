import type { Exec } from "./gitExec";

/**
 * GUI launches may have a limited PATH. Probe candidates in order with git
 * --version.
 */
export type DesktopOs = "darwin" | "linux" | "win32";

export interface LocatorEnv {
  /** The inherited PATH, if any. */
  path?: string;
  home?: string;
  localAppData?: string;
  programFiles?: string;
  programFilesX86?: string;
}

export interface FoundGit {
  path: string;
  /** As printed by `git --version`, without the "git version " prefix. */
  version: string;
}

/** Apple's placeholder. It exists on every Mac and is a real git only with the developer tools. */
export const APPLE_GIT_STUB = "/usr/bin/git";

function joinPath(os: DesktopOs, dir: string, name: string): string {
  const sep = os === "win32" ? "\\" : "/";
  return dir.endsWith(sep) || dir.endsWith("/") ? dir + name : dir + sep + name;
}

/** Probe the configured executable before PATH and platform defaults. */
export function gitCandidates(os: DesktopOs, env: LocatorEnv = {}, override = ""): string[] {
  const out: string[] = [];
  const add = (p: string | undefined): void => {
    if (p !== undefined && p !== "" && !out.includes(p)) out.push(p);
  };
  add(override.trim());
  const exe = os === "win32" ? "git.exe" : "git";
  for (const dir of (env.path ?? "").split(os === "win32" ? ";" : ":")) {
    if (dir.trim() !== "") add(joinPath(os, dir.trim(), exe));
  }
  if (os === "darwin") {
    add("/opt/homebrew/bin/git");
    add("/usr/local/bin/git");
    add("/opt/local/bin/git");
    add(APPLE_GIT_STUB);
    add("/Library/Developer/CommandLineTools/usr/bin/git");
    add("/Applications/Xcode.app/Contents/Developer/usr/bin/git");
    for (const apps of ["/Applications", env.home ? `${env.home}/Applications` : ""]) {
      if (apps === "") continue;
      add(`${apps}/Fork.app/Contents/Resources/git-instance/bin/git`);
      add(`${apps}/GitHub Desktop.app/Contents/Resources/app/git/bin/git`);
      add(`${apps}/Sourcetree.app/Contents/Resources/git_local/bin/git`);
    }
  } else if (os === "linux") {
    add("/usr/bin/git");
    add("/usr/local/bin/git");
    add("/bin/git");
    if (env.home) add(`${env.home}/.local/bin/git`);
  } else {
    for (const pf of [env.programFiles, env.programFilesX86]) {
      if (pf) add(`${pf}\\Git\\cmd\\git.exe`);
    }
    if (env.localAppData) add(`${env.localAppData}\\Programs\\Git\\cmd\\git.exe`);
    // Scoop keeps one stable path whatever version is installed. Git clients
    // on Windows keep their own git under a folder named after its version,
    // which cannot be listed here; the settings field is for those.
    if (env.home) add(`${env.home}\\scoop\\shims\\git.exe`);
  }
  return out;
}

const VERSION_TIMEOUT_MS = 8000;

/**
 * Check xcode-select -p first. Running the macOS Git stub without developer
 * tools opens an installation dialog.
 */
export async function locateGit(exec: Exec, os: DesktopOs, candidates: readonly string[]): Promise<FoundGit | null> {
  let appleToolsKnown: boolean | null = null;
  for (const candidate of candidates) {
    if (os === "darwin" && candidate === APPLE_GIT_STUB) {
      if (appleToolsKnown === null) {
        const tools = await exec("/usr/bin/xcode-select", ["-p"], { timeoutMs: VERSION_TIMEOUT_MS });
        appleToolsKnown = tools.code === 0;
      }
      if (!appleToolsKnown) continue;
    }
    const res = await exec(candidate, ["--version"], { timeoutMs: VERSION_TIMEOUT_MS });
    if (res.code !== 0) continue;
    const m = /^git version (\S+)/.exec(res.stdout.trim());
    if (m) return { path: candidate, version: m[1]! };
  }
  return null;
}
