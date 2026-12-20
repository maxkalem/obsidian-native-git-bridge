import { describe, expect, it } from "vitest";
import { compareBuilds, mayReloadNow, readBuildStamp } from "../src/ops/selfUpdate";

/**
 * The plugin's own main.js can change under its running code: an update from
 * Community plugins, or a pull that brings the plugin folder from another
 * device. The build stamp in the banner is what tells the two builds apart.
 */
describe("readBuildStamp", () => {
  it("reads the stamp from the banner esbuild writes", () => {
    const head = "/*\nObsidian Native Git Bridge - bundled output.\nBuild: 261219.1550669\n*/\nvar x = 1;";
    expect(readBuildStamp(head)).toBe("261219.1550669");
  });

  it("finds nothing in a file without a banner, or with the stamp far below it", () => {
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
