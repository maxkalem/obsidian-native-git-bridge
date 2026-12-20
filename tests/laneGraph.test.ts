import { describe, expect, it } from "vitest";
import {
  assignLanes,
  laneColumnWidth,
  laneX,
  parseRefLabels,
  PENDING_MERGE,
  pendingLanes,
  rowStrokes,
} from "../src/ui/laneGraph";

const c = (hash: string, ...parents: string[]) => ({ hash, parents });

describe("assignLanes", () => {
  it("keeps a straight line in one lane", () => {
    const { rows, laneCount } = assignLanes([c("c", "b"), c("b", "a"), c("a")]);
    expect(laneCount).toBe(1);
    expect(rows.map((r) => r.lane)).toEqual([0, 0, 0]);
    expect(rows[0]).toEqual({ lane: 0, through: [], incoming: [], outgoing: [0] });
    expect(rows[1]).toEqual({ lane: 0, through: [], incoming: [0], outgoing: [0] });
  });

  it("ends the first commit of a repository with no line below it", () => {
    const { rows } = assignLanes([c("b", "a"), c("a")]);
    expect(rows[1]).toEqual({ lane: 0, through: [], incoming: [0], outgoing: [] });
  });

  it("draws two branch tips that share a parent as a fork", () => {
    // x and y both sit on top of a.
    const { rows, laneCount } = assignLanes([c("x", "a"), c("y", "a"), c("a")]);
    expect(laneCount).toBe(2);
    expect(rows[0]).toEqual({ lane: 0, through: [], incoming: [], outgoing: [0] });
    // y has no lane waiting for it and takes the next one; both meet at a.
    expect(rows[1]).toEqual({ lane: 1, through: [0], incoming: [], outgoing: [1] });
    expect(rows[2]).toEqual({ lane: 0, through: [], incoming: [0, 1], outgoing: [] });
  });

  it("opens a lane for the second parent of a merge and closes it where the branch began", () => {
    const { rows, laneCount } = assignLanes([c("m", "a2", "f1"), c("a2", "a1"), c("f1", "a1"), c("a1")]);
    expect(laneCount).toBe(2);
    expect(rows[0]).toEqual({ lane: 0, through: [], incoming: [], outgoing: [0, 1] });
    expect(rows[1]).toEqual({ lane: 0, through: [1], incoming: [0], outgoing: [0] });
    expect(rows[2]).toEqual({ lane: 1, through: [0], incoming: [1], outgoing: [1] });
    expect(rows[3]).toEqual({ lane: 0, through: [], incoming: [0, 1], outgoing: [] });
  });

  it("keeps the trunk in its lane when a branch that started later ends on it", () => {
    // The side commit is listed before the trunk commit it shares a parent with.
    const { rows } = assignLanes([c("m", "t2", "s1"), c("s1", "t1"), c("t2", "t1"), c("t1", "t0")]);
    expect(rows.map((r) => r.lane)).toEqual([0, 1, 0, 0]);
    expect(rows[3]!.incoming).toEqual([0, 1]);
  });

  it("gives every parent of an octopus merge its own lane", () => {
    const { rows, laneCount } = assignLanes([c("o", "p1", "p2", "p3"), c("p1"), c("p2"), c("p3")]);
    expect(laneCount).toBe(3);
    expect(rows[0]!.outgoing).toEqual([0, 1, 2]);
    expect(rows.slice(1).map((r) => r.lane)).toEqual([0, 1, 2]);
    expect(rows[1]!.through).toEqual([1, 2]);
  });

  it("hands a freed lane to a later branch", () => {
    const { rows, laneCount } = assignLanes([
      c("m1", "a3", "f"),
      c("f", "a3"),
      c("a3", "a2"),
      c("m2", "a2", "g"),
    ]);
    // m2 is a tip nobody expected: lane 1 is free again once f ended at a3.
    expect(rows[2]).toEqual({ lane: 0, through: [], incoming: [0, 1], outgoing: [0] });
    expect(rows[3]).toEqual({ lane: 1, through: [0], incoming: [], outgoing: [1, 2] });
    expect(laneCount).toBe(3);
  });

  it("leaves a lane open when the parent is outside the loaded window", () => {
    const { rows } = assignLanes([c("b", "a"), c("z", "y")]);
    expect(rows[1]).toEqual({ lane: 1, through: [0], incoming: [], outgoing: [1] });
  });

  it("does not renumber rows on screen when a page is appended", () => {
    const first = [c("m", "a2", "f1"), c("a2", "a1")];
    const more = [...first, c("f1", "a1"), c("a1")];
    expect(assignLanes(more).rows.slice(0, 2)).toEqual(assignLanes(first).rows);
  });
});

describe("rowStrokes", () => {
  const box = { top: 0, dot: 10, bottom: 40 };

  it("draws a passing lane from the top of the row to its bottom", () => {
    expect(rowStrokes({ lane: 0, through: [1], incoming: [], outgoing: [] }, box)).toEqual([
      { lane: 1, kind: "through", d: `M${laneX(1)} 0V40` },
    ]);
  });

  it("reaches the bottom of an expanded row on the parent's lane", () => {
    const strokes = rowStrokes({ lane: 0, through: [], incoming: [0], outgoing: [0, 1] }, box);
    expect(strokes).toHaveLength(3);
    expect(strokes[0]!.d).toBe(`M${laneX(0)} 0V10`);
    expect(strokes[1]!.d).toBe(`M${laneX(0)} 10V40`);
    expect(strokes[2]!.d.endsWith("V40")).toBe(true);
    expect(strokes[2]!.lane).toBe(1);
  });

  it("has no width without lanes", () => {
    expect(laneColumnWidth(0)).toBe(0);
    expect(laneColumnWidth(3)).toBeGreaterThan(laneX(2));
  });
});

describe("pendingLanes", () => {
  it("keeps both lines of a merge in progress pending as far as the commits they point at", () => {
    // Mine is two commits ahead of the common ancestor, theirs one.
    const commits = [c(PENDING_MERGE, "m2", "t1"), c("m2", "m1"), c("t1", "a"), c("m1", "a"), c("a")];
    const { rows } = assignLanes(commits);
    expect(rows[0]).toEqual({ lane: 0, through: [], incoming: [], outgoing: [0, 1] });
    const pending = pendingLanes(commits, rows, "m2", "t1").map((m) => [...m]);
    expect(pending[0]).toEqual([]);
    // At my commit both lines still arrive dashed; theirs passes by.
    expect(pending[1]).toEqual([[0, "mine"], [1, "theirs"]]);
    // Below my commit the line is history; theirs is pending until its own row.
    expect(pending[2]).toEqual([[1, "theirs"]]);
    expect(pending[3]).toEqual([]);
    expect(pending[4]).toEqual([]);
  });

  it("has nothing pending without a merge row", () => {
    const commits = [c("b", "a"), c("a")];
    expect(pendingLanes(commits, assignLanes(commits).rows, "b", "x").every((m) => m.size === 0)).toBe(true);
  });
});

describe("parseRefLabels", () => {
  it("reads git's decoration into labels", () => {
    expect(parseRefLabels("HEAD -> main, origin/main, origin/HEAD, tag: v1.0, feature/x")).toEqual([
      { name: "main", kind: "head" },
      { name: "origin/main", kind: "remote" },
      { name: "v1.0", kind: "tag" },
      { name: "feature/x", kind: "branch" },
    ]);
    expect(parseRefLabels("")).toEqual([]);
    expect(parseRefLabels("HEAD")).toEqual([{ name: "HEAD", kind: "head" }]);
  });
});
