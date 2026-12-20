import { describe, expect, it } from "vitest";
import { branchNameProblem, parseBranchList } from "../src/git/branches";

describe("parseBranchList", () => {
  const raw = [
    "refs/heads/zeta\tabc1234\t\t \t2026-12-01T10:00:00+02:00",
    "refs/heads/main\tdef5678\torigin/main\t*\t2026-12-02T10:00:00+02:00",
    "refs/remotes/origin/HEAD\tdef5678\t\t \t2026-12-02T10:00:00+02:00",
    "refs/remotes/origin/main\tdef5678\t\t \t2026-12-02T10:00:00+02:00",
    "refs/remotes/origin/feature/a\t1111111\t\t \t2026-12-03T10:00:00+02:00",
  ].join("\n");

  it("puts the branch you are on first and keeps what each follows", () => {
    const { local } = parseBranchList(raw);
    expect(local.map((b) => b.name)).toEqual(["main", "zeta"]);
    expect(local[0]).toMatchObject({ current: true, upstream: "origin/main", hash: "def5678" });
    expect(local[1]).toMatchObject({ current: false, upstream: "" });
  });

  it("names only the remote's branches that have no local one, and never origin/HEAD", () => {
    expect(parseBranchList(raw).remoteOnly).toEqual([
      { ref: "origin/feature/a", name: "feature/a", hash: "1111111", date: "2026-12-03T10:00:00+02:00" },
    ]);
  });

  it("reads an empty answer as no branches", () => {
    expect(parseBranchList("")).toEqual({ local: [], remoteOnly: [] });
  });
});

describe("branchNameProblem", () => {
  it("accepts what git accepts and says what is wrong with the rest", () => {
    expect(branchNameProblem("feature/new-idea", ["main"])).toBe("");
    expect(branchNameProblem("", [])).not.toBe("");
    expect(branchNameProblem("-x", [])).not.toBe("");
    expect(branchNameProblem("a b", [])).not.toBe("");
    expect(branchNameProblem("a..b", [])).not.toBe("");
    expect(branchNameProblem("x.lock", [])).not.toBe("");
    expect(branchNameProblem("main", ["main"])).toBe("A branch with this name already exists.");
  });
});
