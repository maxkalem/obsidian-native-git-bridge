import { beforeEach, describe, expect, it } from "vitest";
import { __findAllByClass, __findByClass, __fire, __resetObsidianMock, __textOf } from "./mocks/obsidian";
import { StatusView, type StatusViewActions, type StatusViewData } from "../src/ui/StatusView";

/** Without a repository, show setup instead of actions that cannot run. */

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

const leaf = {} as Any;

function panel(over: Partial<StatusViewData>, calls: string[] = []): Any {
  const noop = () => undefined;
  const actions = {
    refresh: noop, sync: () => calls.push("sync"), pull: () => calls.push("pull"), push: () => calls.push("push"),
    fetch: () => calls.push("fetch"), commit: noop,
    stageAll: noop, unstageAll: noop, openLog: noop, toggleTree: noop, openHistory: noop,
    finishInProgressOp: noop, abortInProgressOp: noop, cancel: noop, openFile: noop,
    openDiff: noop, openConflict: noop, stage: noop, unstage: noop, discard: noop,
    folderAction: noop, groupAction: noop, groupMenu: noop, fileMenu: noop,
    syncState: noop, panelShown: noop, openOutput: noop,
    createRepository: () => calls.push("create"),
    cloneRepository: () => calls.push("clone"),
    addRemote: () => calls.push("remote"),
    showChangeWords: () => false,
  } as unknown as StatusViewActions;
  const v = new StatusView(leaf, actions) as Any;
  v.setData({
    state: "clean", branch: "main", ahead: 0, behind: 0,
    staged: [], unstaged: [], untracked: [], conflicted: [],
    bridge: "git on this computer", statusLoaded: true,
    ...over,
  } as StatusViewData);
  return v.contentEl;
}

const label = (el: Any): string => el.getAttribute("aria-label") ?? "";

describe("the status panel without a repository", () => {
  beforeEach(() => __resetObsidianMock());

  it("offers Create and Clone and draws no toolbar", () => {
    const calls: string[] = [];
    const c = panel({ repoMissing: true, statusLoaded: false, state: "unknown" }, calls);
    expect(__findByClass(c, "ngb-sv-toolbar")).toBeNull();
    expect(__findByClass(c, "ngb-sv-header")).toBeNull();
    const text = __textOf(c);
    expect(text).toContain("No repository here yet.");
    expect(text).not.toContain("not checked yet");
    const buttons = __findByClass(c, "ngb-sv-empty-actions").children;
    expect(buttons.map((b: Any) => b.textContent)).toEqual(["Create repository", "Clone a repository"]);
    __fire(buttons[0], "click");
    __fire(buttons[1], "click");
    expect(calls).toEqual(["create", "clone"]);
  });

  it("hides the idle strip and shows it while create or clone runs", () => {
    const idle = panel({ repoMissing: true, statusLoaded: false });
    expect(__findByClass(idle, "ngb-sv-strip").hasClass("ngb-sv-hidden")).toBe(true);
    const busy = panel({ repoMissing: true, statusLoaded: false, activeOperation: "clone", progress: "clone… 3s" });
    expect(__findByClass(busy, "ngb-sv-strip").hasClass("ngb-sv-hidden")).toBe(false);
    for (const b of __findByClass(busy, "ngb-sv-empty-actions").children) expect(b.disabled).toBe(true);
  });
});

describe("the status panel of a repository without a remote", () => {
  beforeEach(() => __resetObsidianMock());

  it("dims the four buttons that talk to a remote and keeps them pressable", () => {
    const calls: string[] = [];
    const c = panel({ noRemote: true }, calls);
    const bar = __findByClass(c, "ngb-sv-toolbar").children;
    const off = bar.filter((b: Any) => b.hasClass("ngb-sv-icon-off")).map(label);
    expect(off).toEqual([
      "Sync: add a remote first",
      "Fetch: add a remote first",
      "Pull: add a remote first",
      "Push: add a remote first",
    ]);
    const on = bar.filter((b: Any) => !b.hasClass("ngb-sv-icon-off")).map(label);
    expect(on).toEqual(["Commit", "Stage all", "Unstage all", "Refresh status"]);
    // Dimmed, not dead: a press still reaches the plugin, which says what is
    // missing and opens the window that takes the remote.
    for (const b of bar) {
      expect(b.disabled).not.toBe(true);
      expect(b.getAttribute("aria-disabled")).toBeFalsy();
    }
    for (const b of bar.filter((x: Any) => x.hasClass("ngb-sv-icon-off"))) __fire(b, "click");
    expect(calls).toEqual(["sync", "fetch", "pull", "push"]);
  });

  it("offers to add the remote", () => {
    const calls: string[] = [];
    const c = panel({ noRemote: true }, calls);
    const note = __findByClass(c, "ngb-sv-no-remote");
    const add = note.children.find((e: Any) => e.textContent === "Add a remote");
    __fire(add, "click");
    expect(calls).toEqual(["remote"]);
  });

  it("leaves a repository with a remote exactly as it was", () => {
    const c = panel({});
    expect(__findAllByClass(c, "ngb-sv-icon-off")).toHaveLength(0);
    expect(__findByClass(c, "ngb-sv-no-remote")).toBeNull();
  });
});
