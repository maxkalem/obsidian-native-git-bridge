/**
 * Route subprocesses through Exec for testing. Pass paths as individual
 * arguments so shell syntax stays literal.
 */
export interface ExecResult {
  /** The exit code; -1 when the program could not be started or was killed. */
  code: number;
  stdout: string;
  stderr: string;
}

export interface ExecOptions {
  cwd?: string;
  /** Added on top of the inherited environment. */
  env?: Record<string, string>;
  timeoutMs?: number;
  /**
   * Stop the program when it has written nothing, to either stream, for this
   * long. For a transfer: `timeoutMs` counts time and would end a large
   * download that is plainly still arriving; this counts silence.
   */
  idleTimeoutMs?: number;
  /** Called with each piece of standard error as it arrives, for a progress display. */
  onStderr?: (text: string) => void;
  /**
   * Return standard output as base64 of its exact bytes. For file content,
   * which may be anything: decoding it as text first would damage every file
   * that is not valid UTF-8.
   */
  stdoutBase64?: boolean;
  /**
   * Text to hand the program on its standard input. For a patch: it holds
   * newlines and whatever else the vault holds, so it is never an argument.
   */
  stdin?: string;
}

export type Exec = (file: string, args: readonly string[], opts?: ExecOptions) => Promise<ExecResult>;

/** A status of a large vault lists every hidden file; the default 1 MB is not enough. */
const MAX_OUTPUT_BYTES = 256 * 1024 * 1024;

type NodeRequire = (name: string) => unknown;

/** A Node Buffer, as much of it as is used here. */
interface Bytes {
  toString(encoding: "utf8" | "base64"): string;
}

interface ChildProcessModule {
  execFile(
    file: string,
    args: readonly string[],
    options: Record<string, unknown>,
    callback: (error: (Error & { code?: unknown }) | null, stdout: Bytes | string, stderr: Bytes | string) => void
  ): {
    stdin?: { end(text?: string): void; on(event: "error", listener: () => void): unknown } | null;
    stdout?: ReadableLike | null;
    stderr?: ReadableLike | null;
    pid?: number;
    kill(): unknown;
  };
}

interface ReadableLike {
  on(event: "data", listener: (chunk: Bytes | string) => void): unknown;
}

/** How long a stopped program is given to answer by itself. */
const STOP_ANSWER_MS = 3000;
const STDERR_KEEP_CHARS = 64 * 1024;

/** What is appended to the error text of a program stopped for silence. */
export function idleStopNote(idleTimeoutMs: number): string {
  return `(stopped: nothing arrived from the remote for ${Math.round(idleTimeoutMs / 1000)}s)`;
}

/** Look up require at call time so the plugin loads in environments without Node. */
export function nodeRequire(): NodeRequire | null {
  if (typeof window === "undefined") return null;
  const { require } = window as Window & { require?: NodeRequire };
  return typeof require === "function" ? require : null;
}

/** The real thing. Null where there is no Node to run a process with. */
export function nodeExec(): Exec | null {
  const req = nodeRequire();
  if (req === null) return null;
  let cp: ChildProcessModule;
  let inherited: Record<string, string | undefined>;
  let windows: boolean;
  try {
    cp = req("child_process") as ChildProcessModule;
    const proc = req("process") as { env: Record<string, string | undefined>; platform: string };
    inherited = proc.env;
    windows = proc.platform === "win32";
  } catch {
    return null;
  }
  // On Windows, Git's launcher can exit before its children. Use taskkill /T to
  // stop the tree.
  const stop = (child: { pid?: number; kill(): unknown }): void => {
    if (windows && typeof child.pid === "number") {
      try {
        cp.execFile("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true }, () => undefined);
        return;
      } catch {
        /* no taskkill: the plain way below */
      }
    }
    child.kill();
  };
  return (file, args, opts = {}) =>
    new Promise<ExecResult>((answer) => {
      let answered = false;
      const resolve = (result: ExecResult): void => {
        if (answered) return;
        answered = true;
        answer(result);
      };
      // What arrived on standard error, kept for the case below where the
      // program's own answer never comes.
      let errSoFar = "";
      // A child can keep output pipes open after its parent exits. Bound the
      // wait and return the output collected so far.
      const giveUpWaiting = (note: string): void => {
        window.setTimeout(() => {
          if (idleTimer !== null) window.clearTimeout(idleTimer);
          if (totalTimer !== null) window.clearTimeout(totalTimer);
          resolve({ code: -1, stdout: "", stderr: errSoFar === "" ? note : `${errSoFar}\n${note}` });
        }, STOP_ANSWER_MS);
      };
      let idleTimer: number | null = null;
      let idleStopped = false;
      let totalTimer: number | null = null;
      let timedOut = false;
      const child = cp.execFile(
        file,
        args,
        {
          cwd: opts.cwd,
          env: { ...inherited, ...(opts.env ?? {}) },
          maxBuffer: MAX_OUTPUT_BYTES,
          windowsHide: true,
          encoding: opts.stdoutBase64 ? "buffer" : "utf8",
        },
        (error, rawOut, rawErr) => {
          const stdout =
            typeof rawOut === "string" ? rawOut : (rawOut?.toString(opts.stdoutBase64 ? "base64" : "utf8") ?? "");
          const stderr = typeof rawErr === "string" ? rawErr : (rawErr?.toString("utf8") ?? "");
          if (idleTimer !== null) window.clearTimeout(idleTimer);
          if (totalTimer !== null) window.clearTimeout(totalTimer);
          if (timedOut && !idleStopped) {
            const note = `(timed out after ${Math.round((opts.timeoutMs ?? 0) / 1000)}s)`;
            resolve({ code: -1, stdout, stderr: stderr === "" ? note : `${stderr}\n${note}` });
            return;
          }
          if (idleStopped) {
            const note = idleStopNote(opts.idleTimeoutMs ?? 0);
            resolve({ code: -1, stdout, stderr: stderr === "" ? note : `${stderr}\n${note}` });
            return;
          }
          if (error === null) {
            resolve({ code: 0, stdout, stderr });
            return;
          }
          // A program that ran and failed carries its exit code as a number.
          // Anything else (not found, killed by the timeout) has no code of
          // its own, and the message is all there is to show.
          const code = typeof error.code === "number" ? error.code : -1;
          resolve({ code, stdout, stderr: stderr !== "" ? stderr : error.message });
        }
      );
      // Always closed, with or without text: a program that reads its input
      // must never be left waiting for one. A program that exits before it
      // has read everything breaks the pipe, and its exit code already says so.
      const idleMs = opts.idleTimeoutMs ?? 0;
      const alive = (): void => {
        if (idleMs <= 0) return;
        if (idleTimer !== null) window.clearTimeout(idleTimer);
        idleTimer = window.setTimeout(() => {
          idleStopped = true;
          stop(child);
          giveUpWaiting(idleStopNote(idleMs));
        }, idleMs);
      };
      alive();
      if ((opts.timeoutMs ?? 0) > 0) {
        totalTimer = window.setTimeout(() => {
          timedOut = true;
          stop(child);
          giveUpWaiting(`(timed out after ${Math.round((opts.timeoutMs ?? 0) / 1000)}s)`);
        }, opts.timeoutMs);
      }
      if (idleMs > 0) child.stdout?.on("data", alive);
      if (idleMs > 0 || opts.onStderr !== undefined || (opts.timeoutMs ?? 0) > 0) {
        child.stderr?.on("data", (chunk) => {
          alive();
          const piece = typeof chunk === "string" ? chunk : chunk.toString("utf8");
          errSoFar = (errSoFar + piece).slice(-STDERR_KEEP_CHARS);
          try {
            opts.onStderr?.(piece);
          } catch {
            /* a progress display that fails must not fail the command */
          }
        });
      }
      child.stdin?.on("error", () => undefined);
      child.stdin?.end(opts.stdin ?? "");
    });
}

/** What bash's `$(...)` does to a command's output, which the runner's fields rely on. */
export function stripTrailingNewlines(s: string): string {
  return s.replace(/[\r\n]+$/, "");
}
