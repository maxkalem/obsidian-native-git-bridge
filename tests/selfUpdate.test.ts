import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compareBuilds, mayReloadNow, readBuildStamp } from "../src/ops/selfUpdate";

describe("readBuildStamp", () => {
  it("reads the stamp from the shipped bundle without a header", () => {
    const bundle = readFileSync(new URL("../main.js", import.meta.url), "utf8");
    expect(bundle.startsWith("/*")).toBe(false);
    expect(readBuildStamp(bundle)).toMatch(/^\d{6}\.\d{7}$/);
  });

  it("prefers the compiled stamp over a stale header", () => {
    const code = '/*\nBuild: 261201.0900000\n*/\nvar BUILD_STAMP = true ? "261219.1550669" : "dev";';
    expect(readBuildStamp(code)).toBe("261219.1550669");
  });

  it("recognizes an older release after a rollback", () => {
    expect(readBuildStamp("/*\nBuild: 261219.1550669\n*/")).toBe("261219.1550669");
  });

  it("ignores invalid stamps and unrelated text", () => {
    expect(readBuildStamp("var BUILD_STAMP = 1;")).toBeNull();
    expect(readBuildStamp("x".repeat(1000) + "Build: 261219.1550669")).toBeNull();
    expect(readBuildStamp("Build: dev")).toBeNull();
  });
});

describe("compareBuilds", () => {
  it("the same build is the same", () => {
    expect(compareBuilds("261219.1550669", "261219.1550669")).toEqual({ kind: "same" });
  });

  it("a later stamp on disk is an update, an earlier one an older pull", () => {
    expect(compareBuilds("261219.0320676", "261219.1550669")).toEqual({
      kind: "differs",
      running: "261219.0320676",
      onDisk: "261219.1550669",
      newer: true,
    });
    expect(compareBuilds("261219.1550669", "261201.0900000")).toMatchObject({ kind: "differs", newer: false });
  });

  it("says nothing when either side has no stamp: a development build, or an unreadable file", () => {
    expect(compareBuilds("dev", "261219.1550669")).toEqual({ kind: "unknown" });
    expect(compareBuilds("261219.1550669", null)).toEqual({ kind: "unknown" });
  });
});

describe("mayReloadNow", () => {
  it("only with no request waiting and no operation holding the lock", () => {
    expect(mayReloadNow({ requestsInFlight: 0, operationActive: false })).toBe(true);
    expect(mayReloadNow({ requestsInFlight: 1, operationActive: false })).toBe(false);
    expect(mayReloadNow({ requestsInFlight: 0, operationActive: true })).toBe(false);
  });
});
