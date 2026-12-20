import { beforeEach, describe, expect, it } from "vitest";
import { __fakeEl, __findAllByClass, __findByClass, __resetObsidianMock, __textOf } from "./mocks/obsidian";
import { renderUnifiedDiff } from "../src/ui/diffDom";
import { pairHunkRows, SIDE_BY_SIDE_MIN_PX, sideBySideFits } from "../src/git/sideBySide";
import type { DiffLine } from "../src/git/unifiedDiff";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

const line = (kind: DiffLine["kind"]): DiffLine => ({ kind, text: kind, oldNumber: null, newNumber: null });

describe("pairHunkRows", () => {
  it("puts a context line on both sides", () => {
    expect(pairHunkRows([line("context")])).toEqual([{ left: 0, right: 0 }]);
  });

  it("sets removed lines beside the added lines that follow them", () => {
    const rows = pairHunkRows([line("context"), line("delete"), line("delete"), line("insert"), line("context")]);
    expect(rows).toEqual([
      { left: 0, right: 0 },
      { left: 1, right: 3 },
      { left: 2, right: null },
      { left: 4, right: 4 },
    ]);
  });

  it("leaves the old side empty beside a pure addition, and the new side beside a pure removal", () => {
    expect(pairHunkRows([line("insert"), line("insert")])).toEqual([
      { left: null, right: 0 },
      { left: null, right: 1 },
    ]);
    expect(pairHunkRows([line("delete")])).toEqual([{ left: 0, right: null }]);
  });

  it("starts a new change after an addition, not beside it", () => {
    // insert, then delete: two changes, never one row.
    expect(pairHunkRows([line("insert"), line("delete")])).toEqual([
      { left: null, right: 0 },
      { left: 1, right: null },
    ]);
  });
});

describe("sideBySideFits", () => {
  it("is used only when asked for and only in a pane wide enough", () => {
    expect(sideBySideFits(true, SIDE_BY_SIDE_MIN_PX)).toBe(true);
    expect(sideBySideFits(true, SIDE_BY_SIDE_MIN_PX - 1)).toBe(false);
    expect(sideBySideFits(true, 360)).toBe(false);
    expect(sideBySideFits(false, 2000)).toBe(false);
  });
});

const SAMPLE = `--- a/Notes/note.md
+++ b/Notes/note.md
@@ -1,4 +1,5 @@
 context line
-the quick brown fox
+the quick red fox
+a second new line
 tail
`;

describe("the side-by-side table", () => {
  beforeEach(() => __resetObsidianMock());

  const render = (opts: Any = {}): Any => {
    const parent = __fakeEl("div", "ngb-diff-view");
    renderUnifiedDiff(parent, SAMPLE, { sideBySide: true, ...opts });
    return parent;
  };
  const rows = (root: Any): Any[] =>
    __findByClass(root, "d2h-diff-tbody").children.filter((tr: Any) => !__findByClass(tr, "d2h-info"));

  it("declares four columns and one header cell across all of them", () => {
    const root = render();
    const table = __findByClass(root, "d2h-diff-table");
    expect(table.className).toContain("ngb-sbs");
    expect(__findByClass(table, "colgroup") ?? table.children[0]).toBeTruthy();
    expect(table.children[0].children).toHaveLength(4);
    expect(__findByClass(root, "d2h-info").getAttribute("colspan")).toBe("4");
  });

  it("draws every row as four cells: number and code for each side", () => {
    const r = rows(render());
    expect(r).toHaveLength(4);
    for (const tr of r) expect(tr.children).toHaveLength(4);
  });

  it("shows the removed line left and the added line right, each with its own marks", () => {
    const change = rows(render())[1];
    expect(change.children[0].className).toContain("d2h-del");
    // The changed word is its own element, so compare without the spacing.
    const words = (cell: Any): string => __textOf(cell).replace(/\s+/g, " ").trim();
    expect(words(change.children[1])).toBe("the quick brown fox");
    expect(__findAllByClass(change.children[1], "ins")).toHaveLength(0);
    expect(change.children[2].className).toContain("d2h-ins");
    expect(words(change.children[3])).toBe("the quick red fox");
    expect(__findAllByClass(change.children[1], "d2h-code-line-ctn")).toHaveLength(1);
  });

  it("leaves the old side blank beside a line that was only added", () => {
    const added = rows(render())[2];
    expect(added.children[0].className).toContain("d2h-emptyplaceholder");
    expect(added.children[1].className).toContain("d2h-emptyplaceholder");
    expect(__textOf(added.children[3])).toBe("a second new line");
  });

  it("numbers a context line on both sides with its own number", () => {
    const tail = rows(render())[3];
    expect(__textOf(__findByClass(tail.children[0], "line-num1"))).toBe("3");
    expect(__textOf(__findByClass(tail.children[2], "line-num2"))).toBe("4");
  });

  it("gives every changed line its checkbox with the line's index in the hunk", () => {
    const seen: number[] = [];
    render({ lineCheckbox: (_b: Any, _h: number, i: number) => seen.push(i) });
    expect(seen.sort()).toEqual([1, 2, 3]);
  });
});
