import { createRequire } from "node:module";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { nodeExec, type Exec } from "../src/desktop/gitExec";

// The real `nodeExec` against real processes: the limit by silence is timers
// and streams, and a stand-in for either would prove nothing.
describe("nodeExec", { timeout: 30_000 }, () => {
  let exec: Exec;
  beforeAll(() => {
    vi.stubGlobal("window", { require: createRequire(import.meta.url), setTimeout, clearTimeout });
    exec = nodeExec()!;
  });
  const node = (script: string, opts: Parameters<Exec>[2]) => exec(process.execPath, ["-e", script], opts);

  it("lets a program that keeps writing run past the silence limit", async () => {
    const pieces: string[] = [];
    const res = await node(
      'let n = 0; const t = setInterval(() => { process.stderr.write("step " + ++n + "\\r"); if (n === 8) { clearInterval(t); console.log("done"); } }, 600);',
      // Wide enough that a slow start of the program on a busy machine is not
      // taken for silence: eight steps of 0.6 s still outlast the 3 s limit.
      { idleTimeoutMs: 3000, onStderr: (text) => pieces.push(text) }
    );
    expect(res.code).toBe(0);
    expect(res.stdout.trim()).toBe("done");
    expect(pieces.join("")).toContain("step 8");
  });

  it("stops a program that went quiet, and says that this is why", async () => {
    const started = Date.now();
    const res = await node('process.stderr.write("connected\\n"); setTimeout(() => {}, 20000);', { idleTimeoutMs: 1000 });
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(res.code).toBe(-1);
    expect(res.stderr).toContain("connected");
    expect(res.stderr).toContain("(stopped: nothing arrived from the remote for 1s)");
  });

  it("passes an exit code through at once when a silence limit is set", async () => {
    const res = await node("process.exit(3)", { idleTimeoutMs: 5000 });
    expect(res.code).toBe(3);
  });
});

describe("nodeExec ends everything it started", { timeout: 30_000 }, () => {
  it("stops a program together with the program that one started", async () => {
    vi.stubGlobal("window", { require: createRequire(import.meta.url), setTimeout, clearTimeout });
    const exec = nodeExec()!;
    // The parent starts a child that holds the output open and would run for
    // a minute. Ending only the parent left this call waiting for the child.
    const parent =
      'const { spawn } = require("node:child_process");' +
      'spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "inherit" });' +
      "setTimeout(() => {}, 60000);";
    const started = Date.now();
    const res = await exec(process.execPath, ["-e", parent], { timeoutMs: 1500 });
    expect(res.code).toBe(-1);
    expect(res.stderr).toContain("(timed out after 2s)");
    // Whatever outlives the stop, the call itself answers.
    expect(Date.now() - started).toBeLessThan(15_000);
  });
});
