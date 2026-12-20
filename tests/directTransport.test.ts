import { describe, expect, it } from "vitest";
import { RuntimePaths } from "../src/bridge/runtimePaths";
import { bridgeKindFor, DirectGitTransport, type QueuedRequest } from "../src/bridge/transport";

const paths = new RuntimePaths(".obsidian");

interface Res {
  id: string;
  ok: boolean;
  code?: string;
}

function memoryFiles(initial: Record<string, string>) {
  const files = new Map(Object.entries(initial));
  return {
    files,
    fs: {
      exists: async (p: string) => files.has(p),
      read: async (p: string) => {
        const v = files.get(p);
        if (v === undefined) throw new Error("ENOENT");
        return v;
      },
      write: async (p: string, data: string) => void files.set(p, data),
      remove: async (p: string) => void files.delete(p),
    },
  };
}

const refuse = (req: QueuedRequest, code: string): Res => ({ id: req.id, ok: false, code });
const request = (id: string): string => JSON.stringify({ protocolVersion: 1, id, action: "status" });

describe("bridgeKindFor", () => {
  it("keeps Android on the companion transport whatever else is true", () => {
    expect(bridgeKindFor({ isAndroidApp: true, isDesktopApp: false, isMacOS: false, isWin: false, isLinux: false })).toBe("companion");
  });

  it("starts git directly on a Mac", () => {
    expect(bridgeKindFor({ isAndroidApp: false, isDesktopApp: true, isMacOS: true, isWin: false, isLinux: false })).toBe("direct");
  });

  it("starts git directly on Windows", () => {
    expect(bridgeKindFor({ isAndroidApp: false, isDesktopApp: true, isMacOS: false, isWin: true, isLinux: false })).toBe("direct");
  });

  it("starts git directly on Linux", () => {
    expect(bridgeKindFor({ isAndroidApp: false, isDesktopApp: true, isMacOS: false, isWin: false, isLinux: true })).toBe("direct");
  });

  it("offers nothing where it is neither Android nor one of the three desktops", () => {
    expect(bridgeKindFor({ isAndroidApp: false, isDesktopApp: true, isMacOS: false, isWin: false, isLinux: false })).toBe("none");
    expect(bridgeKindFor({ isAndroidApp: false, isDesktopApp: false, isMacOS: false, isWin: false, isLinux: true })).toBe("none");
  });
});

describe("DirectGitTransport", () => {
  it("answers a queued request with a result file and takes the request away", async () => {
    const id = "r-20261208T101500Z-ab12cd";
    const { files, fs } = memoryFiles({ [paths.requestFile(id)]: request(id) });
    const t = new DirectGitTransport<QueuedRequest, Res>(fs, paths, async (req) => ({ id: req.id, ok: true }), refuse);
    expect(t.trigger(id)).toEqual({ kind: "direct" });
    await t.process(id);
    expect(JSON.parse(files.get(paths.resultFile(id))!)).toEqual({ id, ok: true });
    expect(files.has(paths.requestFile(id))).toBe(false);
  });

  it("does not run a request that was cancelled while it waited", async () => {
    const id = "r-20261208T101500Z-cancel";
    const { files, fs } = memoryFiles({ [paths.requestFile(id)]: request(id), [paths.cancelFile(id)]: "" });
    let ran = false;
    const t = new DirectGitTransport<QueuedRequest, Res>(
      fs,
      paths,
      async (req) => {
        ran = true;
        return { id: req.id, ok: true };
      },
      refuse
    );
    await t.process(id);
    expect(ran).toBe(false);
    expect(JSON.parse(files.get(paths.resultFile(id))!)).toMatchObject({ ok: false, code: "CANCELLED" });
  });

  it("turns a crash into a result instead of leaving the plugin waiting", async () => {
    const id = "r-20261208T101500Z-crash1";
    const { files, fs } = memoryFiles({ [paths.requestFile(id)]: request(id) });
    const t = new DirectGitTransport<QueuedRequest, Res>(
      fs,
      paths,
      async () => {
        throw new Error("boom");
      },
      refuse
    );
    await t.process(id);
    expect(JSON.parse(files.get(paths.resultFile(id))!)).toMatchObject({ ok: false, code: "RUNNER_INTERNAL" });
  });

  it("writes nothing for a request it cannot read or that names another id", async () => {
    const id = "r-20261208T101500Z-other1";
    const { files, fs } = memoryFiles({ [paths.requestFile(id)]: request("r-20261208T101500Z-zzzzzz") });
    const t = new DirectGitTransport<QueuedRequest, Res>(fs, paths, async (req) => ({ id: req.id, ok: true }), refuse);
    await t.process(id);
    await t.process("r-20261208T101500Z-absent");
    expect([...files.keys()]).toEqual([paths.requestFile(id)]);
  });
});
