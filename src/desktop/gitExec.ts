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
}

export type Exec = (file: string, args: readonly string[], opts?: ExecOptions) => Promise<ExecResult>;

/** A status of a large vault lists every hidden file; the default 1 MB is not enough. */
const MAX_OUTPUT_BYTES = 256 * 1024 * 1024;

type NodeRequire = (name: string) => unknown;

interface ChildProcessModule {
  execFile(
    file: string,
    args: readonly string[],
    options: Record<string, unknown>,
    callback: (error: (Error & { code?: unknown }) | null, stdout: string, stderr: string) => void
  ): unknown;
}

/** Look up require at call time so the plugin loads in environments without Node. */
export function nodeRequire(): NodeRequire | null {
  const g = globalThis as { require?: unknown };
  return typeof g.require === "function" ? (g.require as NodeRequire) : null;
}

/** The real thing. Null where there is no Node to run a process with. */
export function nodeExec(): Exec | null {
  const req = nodeRequire();
  if (req === null) return null;
  let cp: ChildProcessModule;
  let inherited: Record<string, string | undefined>;
  try {
    cp = req("child_process") as ChildProcessModule;
    inherited = (req("process") as { env: Record<string, string | undefined> }).env;
  } catch {
    return null;
  }
  return (file, args, opts = {}) =>
    new Promise<ExecResult>((resolve) => {
      cp.execFile(
        file,
        args,
        {
          cwd: opts.cwd,
          env: { ...inherited, ...(opts.env ?? {}) },
          timeout: opts.timeoutMs ?? 0,
          maxBuffer: MAX_OUTPUT_BYTES,
          windowsHide: true,
          encoding: "utf8",
        },
        (error, stdout, stderr) => {
          if (error === null) {
            resolve({ code: 0, stdout, stderr });
            return;
          }
          // A program that ran and failed carries its exit code as a number.
          // Anything else (not found, killed by the timeout) has no code of
          // its own, and the message is all there is to show.
          const code = typeof error.code === "number" ? error.code : -1;
          resolve({ code, stdout: stdout ?? "", stderr: stderr !== "" ? stderr : error.message });
        }
      );
    });
}

/** What bash's `$(...)` does to a command's output, which the runner's fields rely on. */
export function stripTrailingNewlines(s: string): string {
  return s.replace(/[\r\n]+$/, "");
}
