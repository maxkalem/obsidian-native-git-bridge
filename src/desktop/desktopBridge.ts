import { redact } from "../ops/OperationLog";
import type { BridgeRequest, BridgeResult } from "../types";
import {
  excludeFromOuterRepo,
  excludeRuntimeDir,
  lockingGitCommand,
  runDirect,
  type DirectDeps,
} from "./directBackend";
import { nodeExec, nodeRequire, stripTrailingNewlines, type Exec } from "./gitExec";
import { gitCandidates, locateGit, type DesktopOs, type FoundGit, type LocatorEnv } from "./gitLocator";
import { loginCandidates, probeLogin, type LoginSource } from "./loginProbe";

/**
 * Cache Git, repository and login discovery for the session. Probe again on
 * request after installation or sign-in.
 */
export interface DesktopFacts {
  git: FoundGit | null;
  repoDir: string;
  vaultInRepo: string;
  /** git's own words when it refused the folder (dubious ownership); empty otherwise. */
  repoProblem: string;
  /** Null until a network command has asked. */
  loginTried: string[] | null;
  login: LoginSource | null;
}

export interface NodeFs {
  promises: {
    readFile(path: string, encoding: "utf8"): Promise<string>;
    stat(path: string): Promise<{ isFile(): boolean; isDirectory(): boolean; size: number; mtimeMs: number }>;
    rm(path: string, options: { force: boolean; recursive?: boolean }): Promise<void>;
    rename(from: string, to: string): Promise<void>;
    readdir(path: string): Promise<string[]>;
    rmdir(path: string): Promise<void>;
    writeFile(path: string, content: string, encoding: "utf8"): Promise<void>;
    mkdir(path: string, options: { recursive: boolean }): Promise<unknown>;
  };
}

export interface NodePath {
  resolve(...parts: string[]): string;
  relative(from: string, to: string): string;
  dirname(p: string): string;
  isAbsolute(p: string): boolean;
  sep: string;
}

/** The pieces of Node this class uses. Passed in by the tests; found at run time otherwise. */
export interface NodeParts {
  exec: Exec;
  fs: NodeFs;
  path: NodePath;
  env: Record<string, string | undefined>;
}

/** Node as this process has it, or null where there is none (the mobile app). */
export function nodeParts(): NodeParts | null {
  const req = nodeRequire();
  const exec = nodeExec();
  if (req === null || exec === null) return null;
  try {
    return {
      exec,
      fs: req("fs") as NodeFs,
      path: req("path") as NodePath,
      env: (req("process") as { env: Record<string, string | undefined> }).env,
    };
  } catch {
    return null;
  }
}

/** "00:07", "12:40", "05:12:40", "2-03:00:00": how long something has run, the way `ps` writes it. */
function elapsed(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const two = (n: number): string => String(n).padStart(2, "0");
  const days = Math.floor(s / 86400);
  const hours = Math.floor((s % 86400) / 3600);
  const rest = `${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}`;
  return days > 0 ? `${days}-${two(hours)}:${rest}` : hours > 0 ? `${two(hours)}:${rest}` : rest;
}

/**
 * Use PowerShell to read command lines and UTC start times. A process name alone
 * cannot identify an index writer.
 */
export const WINDOWS_GIT_PROCESS_QUERY =
  "Get-CimInstance Win32_Process -Filter \"Name like 'git%'\" | ForEach-Object { " +
  "\"$($_.ProcessId)`t$($_.CreationDate.ToUniversalTime().ToString('o'))`t$(([string]$_.CommandLine) -replace '\\s+',' ')\" }";

/**
 * The index-writing git commands in a process listing, as "pid git
 * <command> <how long>". Windows: the lines of `WINDOWS_GIT_PROCESS_QUERY`.
 * macOS: `ps -axo pid=,etime=,command=`.
 */
export function parseGitProcesses(os: DesktopOs, listing: string, now: Date): string[] {
  const found: string[] = [];
  for (const line of listing.split(/\r?\n/)) {
    if (os === "win32") {
      const [pid = "", started = "", command = ""] = line.split("\t");
      const writing = /^\d+$/.test(pid) ? lockingGitCommand(command) : null;
      if (writing === null) continue;
      const since = Date.parse(started);
      found.push(`${pid} git ${writing}${Number.isNaN(since) ? "" : ` ${elapsed((now.getTime() - since) / 1000)}`}`);
      continue;
    }
    const m = /^\s*(\d+)\s+(\S+)\s+(.+)$/.exec(line);
    const writing = m ? lockingGitCommand(m[3] ?? "") : null;
    if (m && writing !== null) found.push(`${m[1]} git ${writing} ${m[2]}`);
  }
  return found;
}

/**
 * Use slash-separated paths below the repository root. An empty offset
 * represents coincident roots.
 */
export function vaultOffset(path: NodePath, repoDir: string, vaultDir: string): string {
  const rel = path.relative(path.resolve(repoDir), path.resolve(vaultDir));
  if (rel === "" || rel === ".." || rel.startsWith(".." + path.sep) || path.isAbsolute(rel)) return "";
  return rel.split(path.sep).join("/");
}

export class DesktopBridge {
  private facts: DesktopFacts | null = null;
  private finding: Promise<DesktopFacts> | null = null;
  private probing: Promise<LoginSource | null> | null = null;
  private runtimeExcluded = false;

  constructor(
    private readonly os: DesktopOs,
    private readonly vaultDir: string,
    /** The user's own git path from the device settings, or "". */
    private readonly gitOverride: () => string,
    private readonly node: NodeParts | null = nodeParts(),
    /** The plugin's queue folder, relative to the vault, forward slashes; "" when not known. */
    private readonly runtimeInVault = ""
  ) {}

  /** False where no process can be started at all (no Node in this app). */
  get available(): boolean {
    return this.node !== null;
  }

  forget(): void {
    this.facts = null;
    this.finding = null;
    this.probing = null;
    this.runtimeExcluded = false;
  }

  /** What has been found so far, without looking for anything. */
  known(): DesktopFacts | null {
    return this.facts;
  }

  async discover(): Promise<DesktopFacts> {
    if (this.facts !== null) return this.facts;
    this.finding ??= this.find();
    try {
      this.facts = await this.finding;
    } finally {
      this.finding = null;
    }
    return this.facts;
  }

  private env(): LocatorEnv {
    const env = this.node?.env ?? {};
    return {
      // Windows spells it `Path`, and Node keeps the spelling it was given.
      path: env["PATH"] ?? env["Path"],
      home: env["HOME"] ?? env["USERPROFILE"],
      localAppData: env["LOCALAPPDATA"],
      programFiles: env["ProgramFiles"] ?? env["PROGRAMFILES"],
      programFilesX86: env["ProgramFiles(x86)"],
    };
  }

  private async find(): Promise<DesktopFacts> {
    const none: DesktopFacts = {
      git: null,
      repoDir: "",
      vaultInRepo: "",
      repoProblem: "",
      loginTried: null,
      login: null,
    };
    const node = this.node;
    if (node === null) return none;
    const git = await locateGit(node.exec, this.os, gitCandidates(this.os, this.env(), this.gitOverride()));
    if (git === null) return none;
    const top = await node.exec(git.path, ["rev-parse", "--show-toplevel"], { cwd: this.vaultDir });
    if (top.code !== 0) {
      // "Not a repository" is the ordinary answer and needs no quoting.
      // Dubious ownership is the one refusal the user can act on, and git's
      // message carries the exact command for it.
      const said = redact(stripTrailingNewlines(top.stderr));
      return { ...none, git, repoProblem: /dubious ownership/i.test(said) ? said : "" };
    }
    // git prints the top folder with forward slashes on every platform;
    // `resolve` turns it into this platform's form.
    const repoDir = node.path.resolve(stripTrailingNewlines(top.stdout));
    return {
      git,
      repoDir,
      vaultInRepo: vaultOffset(node.path, repoDir, this.vaultDir),
      repoProblem: "",
      loginTried: null,
      login: null,
    };
  }

  /** The login for a network command: asked once, then remembered, including "none". */
  private async login(): Promise<LoginSource | null> {
    const facts = await this.discover();
    const node = this.node;
    if (facts.loginTried !== null) return facts.login;
    if (node === null || facts.git === null || facts.repoDir === "") return null;
    const gitPath = facts.git.path;
    this.probing ??= (async () => {
      const exists = async (p: string): Promise<boolean> => {
        try {
          return (await node.fs.promises.stat(p)).isFile();
        } catch {
          return false;
        }
      };
      const candidates = await loginCandidates(this.os, exists, this.env().home ?? "");
      const outcome = await probeLogin(node.exec, gitPath, facts.repoDir, candidates);
      facts.loginTried = outcome.tried;
      facts.login = outcome.source;
      return outcome.source;
    })();
    try {
      return await this.probing;
    } finally {
      this.probing = null;
    }
  }

  /**
   * When this repository sits inside another one, tell the outer one to
   * leave it alone. The outer is looked for from the folder above this
   * repository; most vaults have none, and then this costs one failed git.
   */
  private async excludeFromOuter(deps: DirectDeps, facts: DesktopFacts): Promise<void> {
    const node = this.node;
    if (node === null || facts.git === null) return;
    const parent = node.path.dirname(facts.repoDir);
    if (parent === facts.repoDir) return;
    const top = await node.exec(facts.git.path, ["rev-parse", "--show-toplevel"], { cwd: parent });
    if (top.code !== 0) return;
    const outer = node.path.resolve(stripTrailingNewlines(top.stdout));
    const rel = vaultOffset(node.path, outer, facts.repoDir);
    if (rel === "") return;
    const configDir = this.runtimeInVault.split("/")[0] ?? "";
    const configRel = configDir === "" ? "" : vaultOffset(node.path, outer, node.path.resolve(this.vaultDir, configDir));
    await excludeFromOuterRepo(deps, outer, rel, configRel);
  }

  async run(req: BridgeRequest): Promise<BridgeResult> {
    const facts = await this.discover();
    const node = this.node;
    if (node === null || facts.git === null) {
      return {
        protocolVersion: req.protocolVersion,
        id: req.id,
        action: req.action,
        ok: false,
        exitCode: 1,
        data: {},
        error: {
          code: "GIT_MISSING",
          message:
            this.os === "win32"
              ? "No git was found on this computer. Install Git for Windows, or set the path to git.exe in this plugin's settings."
              : "No git was found on this computer. Install git (on a Mac: the Xcode command line tools, or Homebrew), " +
                "or set the path to it in this plugin's settings.",
        },
      };
    }
    const deps: DirectDeps = {
      exec: node.exec,
      gitPath: facts.git.path,
      repoDir: facts.repoDir,
      vaultInRepo: facts.vaultInRepo,
      runtimeInRepo:
        this.runtimeInVault === ""
          ? ""
          : facts.vaultInRepo === ""
            ? this.runtimeInVault
            : `${facts.vaultInRepo}/${this.runtimeInVault}`,
      vaultDir: this.vaultDir,
      runtimeDir: this.runtimeInVault === "" ? "" : node.path.resolve(this.vaultDir, this.runtimeInVault),
      rename: async (from, to) => {
        try {
          await node.fs.promises.rename(from, to);
          return true;
        } catch {
          return false;
        }
      },
      removeTree: async (p) => {
        try {
          await node.fs.promises.rm(p, { force: true, recursive: true });
        } catch {
          /* whoever needed it gone finds out from what they do next */
        }
      },
      pruneEmptyFolders: async (top) => {
        const prune = async (dir: string): Promise<void> => {
          let names: string[];
          try {
            names = await node.fs.promises.readdir(dir);
          } catch {
            return;
          }
          for (const name of names) {
            const child = node.path.resolve(dir, name);
            try {
              if ((await node.fs.promises.stat(child)).isDirectory()) await prune(child);
            } catch {
              /* a file that went away meanwhile is no folder to prune */
            }
          }
          try {
            // Refuses a folder that still holds anything, which is the rule.
            await node.fs.promises.rmdir(dir);
          } catch {
            /* not empty: it stays */
          }
        };
        await prune(top);
      },
      listFiles: async (dir) => {
        const found: { name: string; size: number; mtimeMs: number }[] = [];
        try {
          for (const name of await node.fs.promises.readdir(dir)) {
            const st = await node.fs.promises.stat(node.path.resolve(dir, name));
            if (st.isFile()) found.push({ name, size: st.size, mtimeMs: st.mtimeMs });
          }
        } catch {
          /* an unreadable folder lists as empty */
        }
        return found;
      },
      gitProcesses: async () => {
        const listed =
          this.os === "win32"
            ? await node.exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", WINDOWS_GIT_PROCESS_QUERY], {
                timeoutMs: 20000,
              })
            : await node.exec("ps", ["-axo", "pid=,etime=,command="], { timeoutMs: 15000 });
        return listed.code === 0 ? parseGitProcesses(this.os, listed.stdout, new Date()) : [];
      },
      repoProblem: facts.repoProblem,
      login: () => this.login(),
      loginKnown: () => (facts.loginTried === null ? null : facts.login !== null),
      readText: async (p) => {
        try {
          return await node.fs.promises.readFile(p, "utf8");
        } catch {
          return null;
        }
      },
      kindOf: async (p) => {
        try {
          const st = await node.fs.promises.stat(p);
          return st.isDirectory() ? "dir" : st.isFile() ? "file" : "none";
        } catch {
          return "none";
        }
      },
      removeFile: async (p) => {
        try {
          await node.fs.promises.rm(p, { force: true });
        } catch {
          /* the status that follows shows whether it is still there */
        }
      },
      writeText: async (p, content) => {
        try {
          await node.fs.promises.mkdir(node.path.dirname(p), { recursive: true });
          await node.fs.promises.writeFile(p, content, "utf8");
          return true;
        } catch {
          return false;
        }
      },
      resolve: (base, p) => node.path.resolve(base, p),
      now: () => new Date(),
    };
    if (!this.runtimeExcluded && facts.repoDir !== "") {
      this.runtimeExcluded = true;
      await excludeRuntimeDir(deps);
      await this.excludeFromOuter(deps, facts);
    }
    const result = await runDirect(req, deps);
    // A repository may have come to be, or been replaced: what was found
    // before no longer describes this folder, so it is found again.
    if (req.action === "init-repo" || req.action === "clone-into-vault") this.forget();
    return result;
  }
}
