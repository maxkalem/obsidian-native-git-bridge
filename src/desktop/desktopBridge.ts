import { redact } from "../ops/OperationLog";
import type { BridgeRequest, BridgeResult } from "../types";
import { excludeRuntimeDir, runDirect, type DirectDeps } from "./directBackend";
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
    stat(path: string): Promise<{ isFile(): boolean; isDirectory(): boolean }>;
    rm(path: string, options: { force: boolean }): Promise<void>;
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
    }
    return runDirect(req, deps);
  }
}
