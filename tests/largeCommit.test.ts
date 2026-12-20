import { describe, expect, it } from "vitest";
import {
  formatBytes,
  largeCommitArgs,
  largeCommitBody,
  largeCommitSummary,
  readLargeCommit,
} from "../src/git/largeCommit";

const MB = 1024 * 1024;
const limits = { largeFileWarnMb: 100, largeCommitWarnMb: 2000 };

describe("the size warning before a commit", () => {
  it("sends the limits in bytes, and none that is switched off", () => {
    expect(largeCommitArgs(limits, false)).toEqual({ largeFileBytes: 100 * MB, largeTotalBytes: 2000 * MB });
    expect(largeCommitArgs({ largeFileWarnMb: 0, largeCommitWarnMb: 50 }, false)).toEqual({ largeTotalBytes: 50 * MB });
    expect(largeCommitArgs({ largeFileWarnMb: 0, largeCommitWarnMb: 0 }, false)).toEqual({});
  });

  it("sends only the consent once the user said to commit anyway", () => {
    expect(largeCommitArgs(limits, true)).toEqual({ allowLarge: true });
  });

  it("writes sizes the way a person reads them", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(20 * 1024)).toBe("20 KB");
    expect(formatBytes(5.5 * MB)).toBe("5.5 MB");
    expect(formatBytes(150 * MB)).toBe("150 MB");
    expect(formatBytes(3.1 * 1024 * MB)).toBe("3.1 GB");
  });

  it("reads the backend's answer and survives one with fields missing", () => {
    expect(readLargeCommit({ largestPath: "a/big.bin", largestBytes: "157286400", stagedBytes: "157286500", stagedFiles: "2" })).toEqual({
      largestPath: "a/big.bin",
      largestBytes: 150 * MB,
      stagedBytes: 150 * MB + 100,
      stagedFiles: 2,
    });
    expect(readLargeCommit(null)).toEqual({ largestPath: "", largestBytes: 0, stagedBytes: 0, stagedFiles: 0 });
  });

  it("names the largest file and the total", () => {
    const r = { largestPath: "a/big.bin", largestBytes: 150 * MB, stagedBytes: 151 * MB, stagedFiles: 3 };
    expect(largeCommitSummary(r)).toBe("3 files, 151 MB in all; the largest is a/big.bin (150 MB)");
    const body = largeCommitBody(r, limits);
    expect(body[0]).toBe("Staged: 3 files, 151 MB in all; the largest is a/big.bin (150 MB).");
    expect(body[1]).toContain("above the 100 MB this device allows for one file");
    // The limit is the user's number; GitHub's is named as GitHub's, whatever the setting.
    const strict = largeCommitBody(r, { largeFileWarnMb: 1, largeCommitWarnMb: 2000 });
    expect(strict[1]).toContain("above the 1 MB this device allows for one file");
    expect(strict[1]).toContain("GitHub refuses any file above 100 MB");
  });

  it("speaks of the whole push when no single file is over", () => {
    const r = { largestPath: "a/part.bin", largestBytes: 90 * MB, stagedBytes: 2500 * MB, stagedFiles: 40 };
    expect(largeCommitBody(r, limits)[1]).toContain("above the 2000 MB this device allows for one commit");
  });
});
