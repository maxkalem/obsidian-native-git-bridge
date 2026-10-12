import type { BridgeRequest, BridgeResult } from "../types";
import { runDirect, type DirectDeps } from "./directBackend";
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
  /** Null until a network command has asked. */
  loginTried: string[] | null;
  login: LoginSource | null;
}

interface NodeFs {
  promises: {
    readFile(path: string, encoding: string): Promise<string>;
    stat(path: string): Promise<{ isFile(): boolean; isDirectory(): boolean }>;
  };
}

interface NodePath {
  resolve(...parts: string[]): string;
  relative(from: string, to: string): string;
  sep: string;
}

export class DesktopBridge {
  private facts: DesktopFacts | null = null;
  private finding: Promise<DesktopFacts> | null = null;
  private probing: Promise<LoginSource | null> | null = null;

  constructor(
    private readonly os: DesktopOs,
    private readonly vaultDir: string,
    /** The user's own git path from the device settings, or "". */
    private readonly gitOverride: () => string,
    private readonly exec: Exec | null = nodeExec()
  ) {}

  /** False where no process can be started at all (no Node in this app). */
  get available(): boolean {
    return this.exec !== null && nodeRequire() !== null;
  }

  forget(): void {
    this.facts = null;
    this.finding = null;
    this.probing = null;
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
    const req = nodeRequire();
    let env: Record<string, string | undefined> = {};
    try {
      if (req) env = (req("process") as { env: Record<string, string | undefined> }).env;
    } catch {
      /* no environment to read */
    }
    return {
      path: env["PATH"] ?? env["Path"],
      home: env["HOME"] ?? env["USERPROFILE"],
      localAppData: env["LOCALAPPDATA"],
      programFiles: env["ProgramFiles"],
      programFilesX86: env["ProgramFiles(x86)"],
    };
  }

  private async find(): Promise<DesktopFacts> {
    const none: DesktopFacts = { git: null, repoDir: "", vaultInRepo: "", loginTried: null, login: null };
    if (this.exec === null) return none;
    const git = await locateGit(this.exec, this.os, gitCandidates(this.os, this.env(), this.gitOverride()));
    if (git === null) return none;
    const top = await this.exec(git.path, ["rev-parse", "--show-toplevel"], { cwd: this.vaultDir });
    if (top.code !== 0) return { ...none, git };
    const path = nodeRequire()!("path") as NodePath;
    const repoDir = path.resolve(stripTrailingNewlines(top.stdout));
    const rel = path.relative(repoDir, path.resolve(this.vaultDir));
    // A vault that is not below the repository it reported cannot happen;
    // if it somehow does, treating the two as one folder is the safe reading.
    const vaultInRepo = rel === "" || rel.startsWith("..") ? "" : rel.split(path.sep).join("/");
    return { git, repoDir, vaultInRepo, loginTried: null, login: null };
  }

  /** The login for a network command: asked once, then remembered, including "none". */
  private async login(): Promise<LoginSource | null> {
    const facts = await this.discover();
    if (facts.loginTried !== null) return facts.login;
    if (this.exec === null || facts.git === null || facts.repoDir === "") return null;
    this.probing ??= (async () => {
      const fs = nodeRequire()!("fs") as NodeFs;
      const exists = async (p: string): Promise<boolean> => {
        try {
          return (await fs.promises.stat(p)).isFile();
        } catch {
          return false;
        }
      };
      const candidates = await loginCandidates(this.os, exists, this.env().home ?? "");
      const outcome = await probeLogin(this.exec!, facts.git!.path, facts.repoDir, candidates);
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
    const req_ = nodeRequire();
    if (this.exec === null || req_ === null || facts.git === null) {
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
            "No git was found on this computer. Install git (on a Mac: the Xcode command line tools, or Homebrew), " +
            "or set the path to it in this plugin's settings.",
        },
      };
    }
    const fs = req_("fs") as NodeFs;
    const path = req_("path") as NodePath;
    const deps: DirectDeps = {
      exec: this.exec,
      gitPath: facts.git.path,
      repoDir: facts.repoDir,
      vaultInRepo: facts.vaultInRepo,
      login: () => this.login(),
      loginKnown: () => (facts.loginTried === null ? null : facts.login !== null),
      readText: async (p) => {
        try {
          return await fs.promises.readFile(p, "utf8");
        } catch {
          return null;
        }
      },
      kindOf: async (p) => {
        try {
          const st = await fs.promises.stat(p);
          return st.isDirectory() ? "dir" : st.isFile() ? "file" : "none";
        } catch {
          return "none";
        }
      },
      resolve: (base, p) => path.resolve(base, p),
      now: () => new Date(),
    };
    return runDirect(req, deps);
  }
}
