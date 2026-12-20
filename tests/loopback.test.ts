import { describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import { openLoopback } from "../src/desktop/loopback";

vi.stubGlobal("window", { setTimeout, clearTimeout });
const http = createRequire(import.meta.url)("http");

describe("the loopback address the browser returns to", () => {
  it("listens on 127.0.0.1, ignores a forged return and hands over the real one", async () => {
    const loop = await openLoopback("st", 5000, http);
    expect(loop).not.toBeNull();
    expect(loop!.redirectUri).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    const forged = await fetch(`${loop!.redirectUri}?code=evil&state=other`);
    expect(forged.status).toBe(200);
    const real = await fetch(`${loop!.redirectUri}?code=abc&state=st`);
    expect(await real.text()).toContain("Signed in");
    expect(await loop!.result).toEqual({ code: "abc" });
  });

  it("listens on the fixed port when asked", async () => {
    const loop = await openLoopback("st", 5000, http, 47813);
    expect(loop!.redirectUri).toBe("http://127.0.0.1:47813/callback");
    await fetch(`${loop!.redirectUri}?code=c&state=st`);
    expect(await loop!.result).toEqual({ code: "c" });
  });

  it("gives up after the time allowed", async () => {
    const loop = await openLoopback("st", 50, http);
    expect(await loop!.result).toEqual({ error: "timeout" });
  });
});
