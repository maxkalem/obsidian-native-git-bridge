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
import { loginCandidates, probeLogin, silentEnv, type LoginSource } from "./loginProbe";
import {
  mergeAccounts,
  parseGcmGithubList,
  parseGhAuthStatus,
  parseHttpsRemote,
  parseKeychainAccount,
  repoOwner,
  usernameKey,
  validAccountName,
  type FoundAccount,
} from "./accounts";

/**
 * Cache Git and repository discovery for the session. Probe credentials only for remote
 * commands so local status stays offline. Call forget() to refresh the cache.
 */
export interface DesktopFacts {
  git: FoundGit | null;
  repoDir: string;
  vaultInRepo: string;
  /** The repository's folder inside the vault (the `inside` layout), forward slashes; "" otherwise. */
  repoInVault?: string;
  /**
   * Where a repository that does not exist yet is created or cloned, when
   * the layout this device chose puts it somewhere other than the vault.
   */
  targetDir?: string;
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
 * Read PID, UTC start time and command line as tab-separated fields. Collapse
 * command-line whitespace so each process occupies one row.
 */
export const WINDOWS_GIT_PROCESS_QUERY =
  "Get-CimInstance Win32_Process -Filter \"Name like 'git%'\" | ForEach-Object { " +
  "\"$($_.ProcessId)`t$($_.CreationDate.ToUniversalTime().ToString('o'))`t$(([string]$_.CommandLine) -replace '\\s+',' ')\" }";

/**
 * The index-writing git commands in a process listing, as "pid git
 * <command> <how long>". Windows: the lines of `WINDOWS_GIT_PROCESS_QUERY`.
 * macOS and Linux: `ps -axo pid=,etime=,command=`.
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

/**
 * Where this device's repository is, as the setup wizard asked (0.7.0, the
 * Android choice on a desktop too). `auto` is what every desktop did before:
 * the nearest repository above the vault, the vault's own included.
 */
export type DesktopLayout =
  | { kind: "auto" }
  | { kind: "vault" }
  | { kind: "above"; levels: number }
  | { kind: "inside"; folder: string };

/** Read a stored layout; anything unreadable is `auto`, what the device did before it had a choice. */
export function parseDesktopLayout(raw: string | null | undefined): DesktopLayout {
  if (!raw) return { kind: "auto" };
  try {
    const v = JSON.parse(raw) as { kind?: unknown; levels?: unknown; folder?: unknown };
    if (v.kind === "vault") return { kind: "vault" };
    if (v.kind === "above" && Number.isInteger(v.levels) && (v.levels as number) >= 1 && (v.levels as number) <= 8) {
      return { kind: "above", levels: v.levels as number };
    }
    if (v.kind === "inside" && typeof v.folder === "string" && /^[^/\\.][^\\]*$/.test(v.folder) && !v.folder.split("/").includes("..")) {
      return { kind: "inside", folder: v.folder.replace(/\/+$/, "") };
    }
  } catch {
    /* unreadable: auto */
  }
  return { kind: "auto" };
}

/** The folder the layout names: the vault, N folders above it, or a folder inside it. */
export function layoutBase(path: NodePath, vaultDir: string, layout: DesktopLayout): string {
  if (layout.kind === "above") {
    let d = path.resolve(vaultDir);
    for (let i = 0; i < layout.levels; i++) d = path.dirname(d);
    return d;
  }
  if (layout.kind === "inside") return path.resolve(vaultDir, ...layout.folder.split("/"));
  return path.resolve(vaultDir);
}

/** What the window says when no git on the computer can reach the system's login store. */
export function missingStoreAdvice(os: DesktopOs): string {
  if (os === "darwin") return "This Mac's git cannot reach the keychain: install Apple's command line developer tools first.";
  if (os === "win32")
    return "This computer's git cannot reach Windows Credential Manager: install Git for Windows (git-scm.com), which brings it, then sign in again.";
  return "This computer's git cannot reach the desktop keyring: install the libsecret credential helper (on Fedora: sudo dnf install git-credential-libsecret; on Debian and Ubuntu: sudo apt install git libsecret-1-0 and build it as git's documentation says), then sign in again.";
}

/** Try helpers bundled with Git by name, then check known installation paths. */
export function helperPlan(os: DesktopOs, execDir: string, localAppData: string): { file: string; bare?: string }[] {
  const own = (name: string, bare: string, exe = ""): { file: string; bare: string }[] =>
    execDir === "" ? [] : [{ file: `${execDir}/git-credential-${name}${exe}`, bare }];
  if (os === "darwin") return [...own("osxkeychain", "osxkeychain"), ...MAC_KEYCHAIN_HELPERS.map((file) => ({ file }))];
  if (os === "win32") {
    // Git for Windows: libexec/git-core is the exec path, GCM sits in mingw64/bin
    // (or bin), both on git's own PATH, so the bare name works there.
    const bin = execDir.replace(/\/libexec\/git-core$/i, "/bin");
    return [
      ...own("manager", "manager", ".exe"),
      ...(execDir === "" ? [] : [{ file: `${bin}/git-credential-manager.exe`, bare: "manager" }]),
      { file: "C:/Program Files/Git/mingw64/bin/git-credential-manager.exe" },
      ...(localAppData === "" ? [] : [{ file: `${localAppData.replace(/\\/g, "/")}/Programs/Git Credential Manager/git-credential-manager.exe` }]),
      { file: "C:/Program Files (x86)/Git Credential Manager/git-credential-manager.exe" },
      ...own("wincred", "wincred", ".exe"),
    ];
  }
  return [
    ...own("libsecret", "libsecret"),
    { file: "/usr/libexec/git-core/git-credential-libsecret" },
    { file: "/usr/share/doc/git/contrib/credential/libsecret/git-credential-libsecret" },
  ];
}

/** Where a keychain helper lives when the plugin's git has none of its own. */
export const MAC_KEYCHAIN_HELPERS: readonly string[] = [
  "/Library/Developer/CommandLineTools/usr/libexec/git-core/git-credential-osxkeychain",
  "/Applications/Xcode.app/Contents/Developer/usr/libexec/git-core/git-credential-osxkeychain",
  "/opt/homebrew/opt/git/libexec/git-core/git-credential-osxkeychain",
  "/usr/local/opt/git/libexec/git-core/git-credential-osxkeychain",
];

export class DesktopBridge {
  private facts: DesktopFacts | null = null;
  private finding: Promise<DesktopFacts> | null = null;
  private probing: Promise<LoginSource | null> | null = null;
  /** The login sources found on this computer by the last probe, kept for the failure window. */
  lastCandidates: LoginSource[] = [];
  private runtimeExcluded = false;

  constructor(
    private readonly os: DesktopOs,
    private readonly vaultDir: string,
    /** The user's own git path from the device settings, or "". */
    private readonly gitOverride: () => string,
    private readonly node: NodeParts | null = nodeParts(),
    /** The plugin's queue folder, relative to the vault, forward slashes; "" when not known. */
    private readonly runtimeInVault = "",
    /** Where this device's repository is; read at every look, so a new choice needs only `forget`. */
    private readonly layout: () => DesktopLayout = () => ({ kind: "auto" })
  ) {}

  /** False where no process can be started at all (no Node in this app). */
  get available(): boolean {
    return this.node !== null;
  }

  /** The operating system, for the words and commands that differ by it. */
  get platform(): DesktopOs {
    return this.os;
  }

  /**
   * Forget the login found (or not found) for this repository, so the next
   * network command asks the computer again. Used after the remote refused:
   * the user may have saved a login since.
   */
  forgetLogin(): void {
    if (this.facts !== null) {
      this.facts.login = null;
      this.facts.loginTried = null;
    }
    this.probing = null;
  }

  forget(): void {
    this.keychainHelperFound = undefined;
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
    const layout = this.layout();
    if (layout.kind !== "auto") return this.findAt(git, layout);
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

  /**
   * Stop discovery at the chosen root so an enclosing repository cannot take
   * over a new vault.
   */
  private async findAt(git: FoundGit, layout: Exclude<DesktopLayout, { kind: "auto" }>): Promise<DesktopFacts> {
    const node = this.node!;
    const base = layoutBase(node.path, this.vaultDir, layout);
    const repoInVault = layout.kind === "inside" ? layout.folder : "";
    const none: DesktopFacts = {
      git,
      repoDir: "",
      vaultInRepo: "",
      repoInVault,
      targetDir: base,
      repoProblem: "",
      loginTried: null,
      login: null,
    };
    let exists = false;
    try {
      exists = (await node.fs.promises.stat(base)).isDirectory();
    } catch {
      exists = false;
    }
    if (!exists) return none;
    const top = await node.exec(git.path, ["rev-parse", "--show-toplevel"], {
      cwd: base,
      env: { GIT_CEILING_DIRECTORIES: node.path.dirname(base) },
    });
    if (top.code !== 0) {
      const said = redact(stripTrailingNewlines(top.stderr));
      return { ...none, repoProblem: /dubious ownership/i.test(said) ? said : "" };
    }
    const repoDir = node.path.resolve(stripTrailingNewlines(top.stdout));
    if (repoDir !== node.path.resolve(base)) return none;
    return {
      ...none,
      repoDir,
      vaultInRepo: layout.kind === "above" ? vaultOffset(node.path, repoDir, this.vaultDir) : "",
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
      const candidates = await this.withKeychainHelper(await loginCandidates(this.os, exists, this.env().home ?? ""));
      this.lastCandidates = candidates;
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

  /** Use the available system credential helper or omit the store from the candidates. */
  private async withKeychainHelper(list: LoginSource[]): Promise<LoginSource[]> {
    const storeId = this.os === "darwin" ? "osxkeychain" : this.os === "win32" ? "manager" : "libsecret";
    const helper = await this.keychainHelper();
    return list.flatMap((c) => (c.id !== storeId ? [c] : helper === null ? [] : [{ ...c, helper }]));
  }

  /** The login sources on this computer, looked for once (the probe fills the same list). */
  private async loginSources(): Promise<LoginSource[]> {
    const node = this.node;
    if (this.lastCandidates.length > 0 || node === null) return this.lastCandidates;
    const exists = async (p: string): Promise<boolean> => {
      try {
        return (await node.fs.promises.stat(p)).isFile();
      } catch {
        return false;
      }
    };
    this.lastCandidates = await this.withKeychainHelper(await loginCandidates(this.os, exists, this.env().home ?? ""));
    return this.lastCandidates;
  }

  /** git in this repository, with no prompt and no network. */
  private async gitHere(args: readonly string[]): Promise<{ code: number; stdout: string }> {
    const facts = await this.discover();
    if (this.node === null || facts.git === null || facts.repoDir === "") return { code: -1, stdout: "" };
    const r = await this.node.exec(facts.git.path, args, { cwd: facts.repoDir, env: silentEnv(true), timeoutMs: 15000 });
    return { code: r.code, stdout: r.stdout.trim() };
  }

  /**
   * The account this repository's https remote uses: its host, the name
   * git will hand to the login store, and the address without any user part.
   * Null for a remote that is not https (ssh picks the account by key).
   */
  async remoteAccount(): Promise<{
    host: string;
    user: string;
    userInUrl: boolean;
    userIsSecret: boolean;
    /** The first part of the repository's path (github.com/<owner>/…): often the account. */
    owner: string;
  } | null> {
    const url = await this.gitHere(["remote", "get-url", "origin"]);
    const parsed = url.code === 0 ? parseHttpsRemote(url.stdout) : null;
    if (parsed === null) return null;
    const configured = await this.gitHere(["config", "--local", "--get", usernameKey(parsed.host)]);
    const fromConfig = configured.code === 0 && validAccountName(configured.stdout) ? configured.stdout : "";
    return {
      host: parsed.host,
      // git prefers the address's own name to the configured one.
      user: parsed.user !== "" ? parsed.user : fromConfig,
      userInUrl: parsed.user !== "",
      userIsSecret: parsed.userIsSecret,
      owner: repoOwner(parsed.clean),
    };
  }

  /**
   * The accounts this computer is signed in with for a host, by name only.
   * Nothing here asks for or prints a password or a token.
   */
  async accounts(host: string): Promise<FoundAccount[]> {
    const node = this.node;
    const facts = await this.discover();
    if (node === null) return [];
    const sources = await this.loginSources();
    const lists: FoundAccount[][] = [];
    const quiet = { env: { ...silentEnv(true), GH_PROMPT_DISABLED: "1", NO_COLOR: "1" }, timeoutMs: 15000 };
    const gh = sources.find((c) => c.id === "gh")?.program;
    if (gh !== undefined) {
      const r = await node.exec(gh, ["auth", "status", "--hostname", host], quiet);
      lists.push(parseGhAuthStatus(`${r.stdout}\n${r.stderr}`, host));
    }
    if (host === "github.com" && facts.git !== null && sources.some((c) => c.id === "manager")) {
      const gcm = sources.find((c) => c.id === "manager")?.program;
      const r =
        gcm !== undefined
          ? await node.exec(gcm, ["github", "list"], quiet)
          : await node.exec(facts.git.path, ["credential-manager", "github", "list"], quiet);
      if (r.code === 0) lists.push(parseGcmGithubList(r.stdout));
    }
    if (this.os === "darwin") {
      // Without -g: the entry's attributes, never its password.
      const r = await node.exec("/usr/bin/security", ["find-internet-password", "-s", host], quiet);
      if (r.code === 0) lists.push(parseKeychainAccount(r.stdout));
    }
    return mergeAccounts(lists);
  }

  /**
   * Make this repository use the named account: the name goes into the
   * repository's own configuration, and a name in the remote's address,
   * which git would prefer, is taken out. Returns what to put back.
   */
  async setAccount(host: string, user: string): Promise<{ ok: boolean; undo: () => Promise<void> }> {
    if (!validAccountName(user)) return { ok: false, undo: async () => {} };
    const key = usernameKey(host);
    const prevUrl = await this.gitHere(["remote", "get-url", "origin"]);
    const prevName = await this.gitHere(["config", "--local", "--get", key]);
    const parsed = prevUrl.code === 0 ? parseHttpsRemote(prevUrl.stdout) : null;
    if (parsed === null) return { ok: false, undo: async () => {} };
    let ok = (await this.gitHere(["config", "--local", key, user])).code === 0;
    if (ok && parsed.clean !== prevUrl.stdout) {
      ok = (await this.gitHere(["remote", "set-url", "origin", parsed.clean])).code === 0;
    }
    this.forgetLogin();
    const undo = async (): Promise<void> => {
      if (prevName.code === 0 && prevName.stdout !== "") await this.gitHere(["config", "--local", key, prevName.stdout]);
      else await this.gitHere(["config", "--local", "--unset", key]);
      // A token in the old address is not put back: it was a leak, not a choice.
      if (!parsed.userIsSecret && parsed.clean !== prevUrl.stdout) {
        await this.gitHere(["remote", "set-url", "origin", prevUrl.stdout]);
      }
      this.forgetLogin();
    };
    return { ok, undo };
  }

  /** Make GitHub CLI hand out this account's login: it changes gh's active account for the whole computer. */
  async ghSwitch(host: string, user: string): Promise<boolean> {
    const gh = (await this.loginSources()).find((c) => c.id === "gh")?.program;
    if (gh === undefined || this.node === null || !validAccountName(user)) return false;
    const r = await this.node.exec(gh, ["auth", "switch", "--hostname", host, "--user", user], {
      env: { ...silentEnv(true), GH_PROMPT_DISABLED: "1" },
      timeoutMs: 15000,
    });
    return r.code === 0;
  }

  private keychainHelperFound: string | null | undefined = undefined;

  /**
   * Return a helper name Git can resolve, a shell-quoted path if needed, or null if no
   * system credential helper is available.
   */
  async keychainHelper(): Promise<string | null> {
    if (this.keychainHelperFound !== undefined) return this.keychainHelperFound;
    const node = this.node;
    const facts = await this.discover();
    if (node === null || facts.git === null) return null;
    const isFile = async (p: string): Promise<boolean> => {
      try {
        return (await node.fs.promises.stat(p)).isFile();
      } catch {
        return false;
      }
    };
    const exec = await node.exec(facts.git.path, ["--exec-path"], { timeoutMs: 10000 });
    const execDir = exec.code === 0 ? exec.stdout.trim().replace(/\\/g, "/") : "";
    const asPath = (p: string): string => {
      const f = p.replace(/\\/g, "/");
      return /\s/.test(f) ? `"${f}"` : f;
    };
    const plan = helperPlan(this.os, execDir, this.env().localAppData ?? "");
    let found: string | null = null;
    for (const step of plan) {
      if (await isFile(step.file)) {
        found = step.bare ?? asPath(step.file);
        break;
      }
    }
    this.keychainHelperFound = found;
    return found;
  }

  /** Opens Apple's installer for the command line developer tools (its own window; nothing is installed without the user). */
  async installAppleTools(): Promise<boolean> {
    if (this.os !== "darwin" || this.node === null) return false;
    const r = await this.node.exec("/usr/bin/xcode-select", ["--install"], { timeoutMs: 20000 });
    this.keychainHelperFound = undefined;
    // "already installed" answers 1 and is not a failure for the user.
    return r.code === 0 || /already installed/i.test(r.stderr);
  }

  /** The system's login store git writes to and reads from on this operating system. */
  get loginStore(): { helper: string; label: string } {
    if (this.os === "darwin") return { helper: "osxkeychain", label: "the macOS keychain" };
    if (this.os === "win32") return { helper: "manager", label: "Windows Credential Manager" };
    return { helper: "libsecret", label: "the desktop keyring" };
  }

  /**
   * Pass the token to Git on stdin. If the remote rejects it, remove the new entry and
   * restore the previous account.
   */
  async saveLogin(host: string, user: string, token: string): Promise<{ ok: boolean; error: string; store: string }> {
    const node = this.node;
    const facts = await this.discover();
    const store = { ...this.loginStore };
    const helper = await this.keychainHelper();
    if (helper === null) return { ok: false, error: missingStoreAdvice(this.os), store: store.label };
    store.helper = helper;
    if (node === null || facts.git === null || facts.repoDir === "") {
      return { ok: false, error: "No git or repository was found on this computer.", store: store.label };
    }
    if (!validAccountName(user) || token === "" || /[\r\n]/.test(token) || !/^[a-z0-9.-]+$/i.test(host)) {
      return { ok: false, error: "The account name or the token is not valid.", store: store.label };
    }
    const input = `protocol=https\nhost=${host}\nusername=${user}\npassword=${token}\n\n`;
    const credential = (verb: "approve" | "reject") =>
      node.exec(facts.git!.path, ["-c", "credential.helper=", "-c", `credential.helper=${store.helper}`, "credential", verb], {
        cwd: facts.repoDir,
        env: silentEnv(true),
        stdin: input,
        timeoutMs: 30000,
      });
    const saved = await credential("approve");
    if (saved.code !== 0) {
      return { ok: false, error: `${store.label} did not take the login: ${saved.stderr.trim()}`, store: store.label };
    }
    const set = await this.setAccount(host, user);
    if (!set.ok) {
      await set.undo();
      return { ok: false, error: "git could not write the account into this repository's settings.", store: store.label };
    }
    if ((await this.checkLogin()) !== null) return { ok: true, error: "", store: store.label };
    await credential("reject");
    await set.undo();
    return { ok: false, error: `${host} did not accept this login for ${user}.`, store: store.label };
  }

  /** Ask the computer again for a login that works with the remote: the label of the one found, or null. */
  async checkLogin(): Promise<string | null> {
    this.forgetLogin();
    return (await this.login())?.label ?? null;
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
              : this.os === "linux"
              ? "No git was found on this computer. Install git with the system's package manager, or set the path to it in this plugin's settings."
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
      repoInVault: facts.repoInVault ?? "",
      targetDir: facts.targetDir ?? "",
      runtimeInRepo:
        // A repository inside the vault does not hold the plugin's folder.
        this.runtimeInVault === "" || (facts.repoInVault ?? "") !== ""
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
    // A repository the chosen layout puts in a folder that is not there yet:
    // made now, for the two actions that bring one into being.
    if ((req.action === "init-repo" || req.action === "clone-into-vault") && facts.repoDir === "" && (facts.targetDir ?? "") !== "") {
      try {
        await node.fs.promises.mkdir(facts.targetDir!, { recursive: true });
      } catch {
        /* git says what is wrong with the folder */
      }
    }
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
