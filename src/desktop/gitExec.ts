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
  ): { stdin?: { end(text?: string): void; on(event: "error", listener: () => void): unknown } | null };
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
      const child = cp.execFile(
        file,
        args,
        {
          cwd: opts.cwd,
          env: { ...inherited, ...(opts.env ?? {}) },
          timeout: opts.timeoutMs ?? 0,
          maxBuffer: MAX_OUTPUT_BYTES,
          windowsHide: true,
          encoding: opts.stdoutBase64 ? "buffer" : "utf8",
        },
        (error, rawOut, rawErr) => {
          const stdout =
            typeof rawOut === "string" ? rawOut : (rawOut?.toString(opts.stdoutBase64 ? "base64" : "utf8") ?? "");
          const stderr = typeof rawErr === "string" ? rawErr : (rawErr?.toString("utf8") ?? "");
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
      child.stdin?.on("error", () => undefined);
      child.stdin?.end(opts.stdin ?? "");
    });
}

/** What bash's `$(...)` does to a command's output, which the runner's fields rely on. */
export function stripTrailingNewlines(s: string): string {
  return s.replace(/[\r\n]+$/, "");
}
