import { beforeEach, describe, expect, it } from "vitest";
import { __findAllByClass, __findByClass, __resetObsidianMock } from "./mocks/obsidian";
import { HistoryView, type HistoryViewActions } from "../src/ui/HistoryView";
import type { RepoLogEntry } from "../src/git/historyParsers";

/**
 * A refresh during pagination must discard the stale page and reload after the
 * pending request finishes.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

const leaf = {} as Any;

(globalThis as Any).window = {
  setInterval: (fn: Any, ms: number) => setInterval(fn, ms) as unknown as number,
  clearInterval: (id: number) => clearInterval(id),
};

function entry(hash: string, subject: string): RepoLogEntry {
  return {
    hash,
    date: "2026-08-05T01:02:03+03:00",
    author: "maxkalem",
    subject,
    files: [],
  } as unknown as RepoLogEntry;
}

const STALE = [entry("aaaaaaa1", "before the refresh")];
const FRESH = [entry("bbbbbbb2", "after the refresh")];

/** A loadPage the test releases by hand, one page at a time. */
function gatedPages() {
  const releases: Array<(p: RepoLogEntry[] | null) => void> = [];
  const calls: number[] = [];
  const loadPage = (skip: number): Promise<RepoLogEntry[] | null> => {
    calls.push(skip);
    return new Promise<RepoLogEntry[] | null>((res) => releases.push(res));
  };
  return { loadPage, releases, calls };
}

function actions(over: Partial<HistoryViewActions> = {}): HistoryViewActions {
  return {
    loadPage: async () => [],
    openDiffAtCommit: () => undefined,
    fileMenu: () => undefined,
    openFile: () => undefined,
    progressText: () => "",
    progressDetail: () => "",
    treeView: () => false,
    toggleTree: () => undefined,
    graph: {
      on: () => false,
      allBranches: () => false,
      remotes: () => false,
      toggle: () => undefined,
      toggleAllBranches: () => undefined,
      toggleRemotes: () => undefined,
      merge: () => null,
      openBranches: () => undefined,
    },
    openStatusPanel: () => undefined,
    openOutput: () => undefined,
    rowsPerGroup: () => 30,
    ...over,
  };
}

/** Lets the awaited continuations after a resolve() actually run. */
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

describe("history panel, the plugin's progress tick", () => {
  beforeEach(() => __resetObsidianMock());

  it("shows the same state line as the git panel and the runner's words under it", () => {
    // The state text is one and the same everywhere; the panel reads it back
    // each tick, because without the tick its copy froze at whatever second
    // the panel last drew itself.
    let state = "";
    let detail = "";
    const view = new HistoryView(
      leaf,
      actions({ progressText: () => state, progressDetail: () => detail })
    ) as Any;
    view.renderShell();
    const detailEl = __findByClass(view.contentEl, "ngb-sv-progress-detail");
    expect(detailEl).not.toBeNull();
    expect(detailEl.textContent).toBe("");
    state = "sync… 7s";
    detail = "sync: fetching from origin";
    view.updatePluginProgress();
    expect(__findByClass(view.contentEl, "ngb-sv-progress-text").textContent).toBe("sync… 7s");
    expect(__findByClass(view.contentEl, "ngb-sv-progress-detail").textContent).toBe(
      "sync: fetching from origin"
    );
    // Idle: the state line says so and the detail empties, but the line stays.
    state = "";
    detail = "";
    view.updatePluginProgress();
    expect(__findByClass(view.contentEl, "ngb-sv-progress-text").textContent).toBe("Idle");
    expect(__findByClass(view.contentEl, "ngb-sv-progress-detail").textContent).toBe("");
  });
});

describe("history panel, refresh while a page is in flight", () => {
  beforeEach(() => __resetObsidianMock());

  it("does not start a second request", async () => {
    const g = gatedPages();
    const view = new HistoryView(leaf, actions({ loadPage: g.loadPage })) as Any;
    view.renderShell();
    void view.refresh();
    expect(g.calls).toHaveLength(1);

    void view.refresh();
    await settle();
    // The runner has not answered yet, so nothing new may be asked of it.
    expect(g.calls).toHaveLength(1);

    g.releases[0]?.(STALE);
    await settle();
    // Now the queued refresh runs, and it asks for the FIRST page.
    expect(g.calls).toEqual([0, 0]);
  });

  it("discards the page that belongs to the list the refresh threw away", async () => {
    const g = gatedPages();
    const view = new HistoryView(leaf, actions({ loadPage: g.loadPage })) as Any;
    view.renderShell();
    void view.refresh();
    void view.refresh();
    await settle();

    g.releases[0]?.(STALE);
    await settle();
    expect(view.entries).toEqual([]);
    expect(view.skip).toBe(0);

    g.releases[1]?.(FRESH);
    await settle();
    expect(view.entries.map((e: RepoLogEntry) => e.hash)).toEqual(["bbbbbbb2"]);
    expect(view.skip).toBe(1);
  });

  it("draws only the refreshed commits, and leaves no spinner behind", async () => {
    const g = gatedPages();
    const view = new HistoryView(leaf, actions({ loadPage: g.loadPage })) as Any;
    view.renderShell();
    void view.refresh();
    void view.refresh();
    await settle();
    g.releases[0]?.(STALE);
    await settle();
    g.releases[1]?.(FRESH);
    await settle();

    // The identity, not just the count: before the fix exactly one row was
    // drawn here too, the stale one, so a length assertion passed while the
    // panel showed the wrong commit.
    expect(__findAllByClass(view.contentEl, "ngb-hist-commit")).toHaveLength(1);
    expect(
      __findAllByClass(view.contentEl, "ngb-hist-subject").map((e: Any) => e.textContent)
    ).toEqual(["after the refresh"]);
    expect(view.loading).toBe(false);
    expect(view.waitTicker).toBeNull();
    expect(__findAllByClass(view.contentEl, "ngb-filehist-waiting")).toHaveLength(0);
  });

  it("keeps the wait indicator up while the queued refresh waits its turn", async () => {
    // Repeated refreshes must keep exactly one loading indicator visible.
    const g = gatedPages();
    const view = new HistoryView(leaf, actions({ loadPage: g.loadPage })) as Any;
    view.renderShell();
    void view.refresh();
    expect(__findAllByClass(view.contentEl, "ngb-filehist-waiting")).toHaveLength(1);

    void view.refresh();
    await settle();
    expect(__findAllByClass(view.contentEl, "ngb-filehist-waiting")).toHaveLength(1);

    g.releases[0]?.(STALE);
    await settle();
    expect(__findAllByClass(view.contentEl, "ngb-filehist-waiting")).toHaveLength(1);

    g.releases[1]?.(FRESH);
    await settle();
    expect(__findAllByClass(view.contentEl, "ngb-filehist-waiting")).toHaveLength(0);
  });

  it("a later page still lands normally when no refresh interrupts it", async () => {
    // The guard must not cost the ordinary case: Load more after a first page.
    const g = gatedPages();
    const view = new HistoryView(leaf, actions({ loadPage: g.loadPage })) as Any;
    view.renderShell();
    void view.refresh();
    g.releases[0]?.(STALE);
    await settle();
    expect(view.entries.map((e: RepoLogEntry) => e.hash)).toEqual(["aaaaaaa1"]);

    void view.loadMore();
    g.releases[1]?.(FRESH);
    await settle();
    expect(view.entries.map((e: RepoLogEntry) => e.hash)).toEqual(["aaaaaaa1", "bbbbbbb2"]);
  });
});
