import { describe, expect, it } from "vitest";
import {
  countLines,
  hiddenPutBackLine,
  repairRefetchLine,
  decideRepair,
  decideStaleLock,
  missingOids,
  planRepair,
  summarizeFsckMissing,
  type LockFacts,
  type RepairContext,
  type RepairTriageFacts,
} from "../src/ops/repairJob";

/**
 * Keep repair decisions separate from the runner's fsck output. Missing
 * objects can belong to unpushed commits, so a failed refetch alone cannot
 * justify replacing the repository.
 */

const TREE = "5ae15b81841cb822aac335600a8a3ba67f6771f3";
const BUNDLE_MISSING = [
  `error: ${TREE}: invalid sha1 pointer in cache-tree of .git/index`,
  "broken link from    tree be11d9a27078d8e6c143ed68e238f8d1c7a8b5a6",
  `missing tree ${TREE}`,
].join("\n");

const ctx = (over: Partial<RepairContext> = {}): RepairContext => ({
  ahead: 0,
  cacheTreeBroken: false,
  hasUpstream: true,
  shallow: false,
  ...over,
});

describe("missingOids", () => {
  it("extracts unique full ids and nothing shorter", () => {
    const ids = missingOids(BUNDLE_MISSING);
    // The referencing tree is named too: both are ids fsck printed in full.
    expect(ids).toContain(TREE);
    expect(ids).toContain("be11d9a27078d8e6c143ed68e238f8d1c7a8b5a6");
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("reads git's `error: Could not read <oid>` form", () => {
    // Keep the object ID extractor compatible with Git errors handled by
    // missing_from_findings.
    const out = missingOids(
      "error: Could not read 01ea88ce455580c180a090e42582be282aeb45bd\n" +
        "error: Could not read 0261f6ec31c39d760aeff33df3b565a0712e49da"
    );
    expect(out).toEqual([
      "01ea88ce455580c180a090e42582be282aeb45bd",
      "0261f6ec31c39d760aeff33df3b565a0712e49da",
    ]);
  });

  it("caps the list at what one request accepts", () => {
    const many = Array.from({ length: 100 }, (_, i) =>
      `missing blob ${String(i).padStart(4, "0")}${"a".repeat(36)}`
    ).join("\n");
    expect(missingOids(many).length).toBeLessThanOrEqual(64);
  });
});

describe("decideRepair", () => {
  it("is clean only when nothing is missing AND nothing is damaged", () => {
    expect(decideRepair("scan", { fsckMissing: "", fsckRemaining: "" }, ctx()).kind).toBe("clean");
    // Damaged-but-present objects are left alone by design and must be named,
    // not declared repaired: that lie shipped once already.
    expect(
      decideRepair("scan", { fsckMissing: "", fsckRemaining: "error: garbage in blob abc" }, ctx())
        .kind
    ).toBe("damaged");
  });

  it("asks the remote for exactly the missing objects first", () => {
    const d = decideRepair("scan", { fsckMissing: BUNDLE_MISSING, fsckRemaining: BUNDLE_MISSING }, ctx());
    expect(d.kind).toBe("fetch-missing");
    if (d.kind === "fetch-missing") expect(d.oids).toContain(TREE);
  });

  it("gates the full download behind the user's yes", () => {
    const d = decideRepair(
      "fetch-missing",
      { fsckMissing: BUNDLE_MISSING, fsckRemaining: BUNDLE_MISSING },
      ctx()
    );
    expect(d.kind).toBe("ask-refetch");
  });

  it("replays the bundle: ahead of upstream after a refetch means offer the reset, never the clone", () => {
    const d = decideRepair(
      "refetch",
      { fsckMissing: BUNDLE_MISSING, fsckRemaining: BUNDLE_MISSING },
      ctx({ ahead: 7 })
    );
    expect(d.kind).toBe("offer-reset");
  });

  it("a broken cache-tree alone also earns the reset offer", () => {
    const d = decideRepair(
      "refetch",
      { fsckMissing: BUNDLE_MISSING, fsckRemaining: BUNDLE_MISSING },
      ctx({ cacheTreeBroken: true })
    );
    expect(d.kind).toBe("offer-reset");
  });

  it("a SHORTENED history is never evidence about the remote", () => {
    // Refetching at the current depth omits older objects. Deepen shallow history
    // before deciding whether recovery failed.
    const d = decideRepair(
      "refetch",
      { fsckMissing: BUNDLE_MISSING, fsckRemaining: BUNDLE_MISSING },
      ctx({ shallow: true })
    );
    expect(d.kind).toBe("missing-shallow");
    // Local-only evidence still outranks it: unpushed commits are not on the
    // remote at any depth, and the reset is what keeps them.
    expect(
      decideRepair(
        "refetch",
        { fsckMissing: BUNDLE_MISSING, fsckRemaining: BUNDLE_MISSING },
        ctx({ shallow: true, ahead: 7 })
      ).kind
    ).toBe("offer-reset");
  });

  it("without local-only evidence the honest ending is that the remote cannot help", () => {
    const d = decideRepair(
      "refetch",
      { fsckMissing: BUNDLE_MISSING, fsckRemaining: BUNDLE_MISSING },
      ctx()
    );
    expect(d.kind).toBe("missing-remote");
  });

  it("without an upstream there is nothing to rebuild on, whatever the evidence says", () => {
    const d = decideRepair(
      "refetch",
      { fsckMissing: BUNDLE_MISSING, fsckRemaining: BUNDLE_MISSING },
      ctx({ ahead: 7, cacheTreeBroken: true, hasUpstream: false })
    );
    expect(d.kind).toBe("missing-remote");
  });

  it("a refetch that finishes the job ends clean, whatever the branch looked like", () => {
    const d = decideRepair("refetch", { fsckMissing: "", fsckRemaining: "" }, ctx({ ahead: 7 }));
    expect(d.kind).toBe("clean");
  });
});

/** Confirm before stopping live processes during stale lock recovery. */
describe("decideStaleLock", () => {
  const facts = (over: Partial<LockFacts> = {}): LockFacts => ({
    lockExists: true,
    lockAgeSeconds: 3600,
    liveGit: false,
    liveProcesses: [],
    ...over,
  });

  it("no lock, no plan, and above all no kill", () => {
    expect(decideStaleLock(facts({ lockExists: false, liveGit: true })).kind).toBe("no-lock");
  });

  it("a live git with a fresh lock is a running command: wait", () => {
    expect(
      decideStaleLock(facts({ liveGit: true, lockAgeSeconds: 30, liveProcesses: ["123 git"] })).kind
    ).toBe("running");
  });

  it("a live git with an OLD lock is not proof of work: ask before killing", () => {
    expect(
      decideStaleLock(facts({ liveGit: true, lockAgeSeconds: 3600, liveProcesses: ["123 git"] }))
        .kind
    ).toBe("ask-kill");
  });

  it("a lock with nothing alive is a corpse: removed without stopping anything", () => {
    expect(decideStaleLock(facts()).kind).toBe("corpse");
  });

  it("an unknown lock age never counts as fresh", () => {
    expect(
      decideStaleLock(facts({ liveGit: true, lockAgeSeconds: null, liveProcesses: ["123 git"] }))
        .kind
    ).toBe("ask-kill");
  });

  it("non-git processes alive: the kill is needed and needs a yes", () => {
    expect(decideStaleLock(facts({ liveProcesses: ["77 bash"] })).kind).toBe("ask-kill");
  });
});

/**
 * The unified repair's step planner. A re-clone took the local identity with the old
 * .git, the global one remained, a local credential helper exists (global
 * does not), sparse is off with the derived list still remembering two paths
 * (the reconcile window's case, not this planner's).
 */
describe("planRepair", () => {
  const base = (over: Partial<RepairTriageFacts> = {}): RepairTriageFacts => ({
    lock: { lockExists: false, lockAgeSeconds: null, liveGit: false, liveProcesses: [] },
    identity: { local: true, hasGlobalKey: false, any: true },
    globalCredHelper: false,
    localCredHelper: true,
    sparse: { enabled: true, cone: false, hasBase: true, hasEmptyingDefault: false, foreign: false },
    historyCut: false,
    rescueBranches: [],
    previousGitDirs: [],
    ...over,
  });

  // A shallow boundary can hide the common ancestor when the local branch is far behind
  // upstream.
  it("deepens a history the shallow cut separated from its upstream, after the blockers and before the leftovers", () => {
    expect(planRepair(base({ historyCut: true }))).toEqual([{ step: "history", act: "deepen" }]);
    const plan = planRepair(
      base({
        historyCut: true,
        identity: { local: false, hasGlobalKey: false, any: false },
        rescueBranches: ["ngb-rescue-20261219T000000Z"],
      })
    );
    expect(plan).toEqual([
      { step: "identity", act: "offer-set" },
      { step: "history", act: "deepen" },
      { step: "leftovers", act: "rescue-branches" },
    ]);
  });

  it("plans nothing for a healthy repository", () => {
    expect(planRepair(base())).toEqual([]);
  });

  it("replays the phone: no local identity means offer-set, and nothing else", () => {
    const plan = planRepair(
      base({
        identity: { local: false, hasGlobalKey: true, any: true },
        sparse: { enabled: false, cone: false, hasBase: false, hasEmptyingDefault: false, foreign: false },
      })
    );
    expect(plan).toEqual([{ step: "identity", act: "offer-set" }]);
  });

  it("offers the global removal ONLY beside an existing local identity", () => {
    expect(planRepair(base({ identity: { local: true, hasGlobalKey: true, any: true } }))).toEqual([
      { step: "identity", act: "offer-drop-global" },
    ]);
    // No identity anywhere: set first; removal is never on the plan.
    const plan = planRepair(base({ identity: { local: false, hasGlobalKey: false, any: false } }));
    expect(plan).toEqual([{ step: "identity", act: "offer-set" }]);
  });

  it("plans the sparse repair for the emptying default and for a missing base", () => {
    expect(
      planRepair(base({ sparse: { enabled: true, cone: false, hasBase: true, hasEmptyingDefault: true, foreign: false } }))
    ).toEqual([{ step: "sparse", act: "repair-definition" }]);
    expect(
      planRepair(base({ sparse: { enabled: true, cone: false, hasBase: false, hasEmptyingDefault: false, foreign: false } }))
    ).toEqual([{ step: "sparse", act: "repair-definition" }]);
    // Cone mode is a decision, not a repair; disabled sparse plans nothing.
    expect(
      planRepair(base({ sparse: { enabled: true, cone: true, hasBase: false, hasEmptyingDefault: true, foreign: false } }))
    ).toEqual([{ step: "sparse", act: "cone-needs-decision" }]);
    expect(
      planRepair(base({ sparse: { enabled: false, cone: false, hasBase: false, hasEmptyingDefault: false, foreign: false } }))
    ).toEqual([]);
  });

  it("leaves a hand-made definition alone: foreign wins over the missing base", () => {
    // An explicit sparse include list may intentionally lack the include-all base.
    // Rebuilding it would discard the only copy of those paths.
    expect(
      planRepair(
        base({ sparse: { enabled: true, cone: false, hasBase: false, hasEmptyingDefault: true, foreign: true } })
      )
    ).toEqual([{ step: "sparse", act: "foreign-needs-decision" }]);
    // The defect's own residue (`/*` + `!/*`) is foreign too: rebuilding it
    // into a bare `/*` would show everything a whitelist meant to hide.
    expect(
      planRepair(
        base({ sparse: { enabled: true, cone: false, hasBase: true, hasEmptyingDefault: false, foreign: true } })
      )
    ).toEqual([{ step: "sparse", act: "foreign-needs-decision" }]);
    // Cone still outranks foreign: it is the more specific decision.
    expect(
      planRepair(
        base({ sparse: { enabled: true, cone: true, hasBase: false, hasEmptyingDefault: false, foreign: true } })
      )
    ).toEqual([{ step: "sparse", act: "cone-needs-decision" }]);
  });

  it("handles blockers before leftovers", () => {
    const plan = planRepair(
      base({
        lock: { lockExists: true, lockAgeSeconds: 9999, liveGit: false, liveProcesses: [] },
        identity: { local: false, hasGlobalKey: true, any: true },
        globalCredHelper: true,
        sparse: { enabled: true, cone: false, hasBase: true, hasEmptyingDefault: true, foreign: false },
        rescueBranches: ["ngb-rescue-20260810T235946Z"],
        previousGitDirs: ["previous-git-20260807T101500Z"],
      })
    );
    expect(plan.map((p) => `${p.step}:${p.act}`)).toEqual([
      "lock:remove-corpse",
      "identity:offer-set",
      "cred-helper:offer-reset",
      "cred-helper:offer-drop-global",
      "sparse:repair-definition",
      "leftovers:rescue-branches",
      "leftovers:previous-git",
    ]);
  });

  it("offers the global helper's removal ONLY beside a local one", () => {
    // The identity's ordering rule, mirrored. A repository with no helper of
    // its own would lose the only thing authenticating it: helpers are asked
    // global-first and the first that ANSWERS wins, so the global one is
    // serving this repository too until the reset writes a local source.
    expect(
      planRepair(base({ globalCredHelper: true, localCredHelper: false })).map(
        (p) => `${p.step}:${p.act}`
      )
    ).toEqual(["cred-helper:offer-reset"]);
    expect(
      planRepair(base({ globalCredHelper: true, localCredHelper: true })).map(
        (p) => `${p.step}:${p.act}`
      )
    ).toEqual(["cred-helper:offer-reset", "cred-helper:offer-drop-global"]);
    // No global helper: nothing to remove, and the reset has nothing to fix.
    expect(planRepair(base({ globalCredHelper: false, localCredHelper: true }))).toEqual([]);
  });

  it("a running git command stops the plan at the lock step", () => {
    const plan = planRepair(
      base({ lock: { lockExists: true, lockAgeSeconds: 5, liveGit: true, liveProcesses: ["1 git"] } })
    );
    expect(plan[0]).toEqual({ step: "lock", act: "wait-running" });
  });
});

describe("summarizeFsckMissing", () => {
  it("collapses fsck's per-reference repeats into one line with a count", () => {
    // Deduplicate repeated findings for the same missing trees.
    const text = [
      "broken link from    tree aaaa",
      "broken link from    tree aaaa",
      "broken link from    tree aaaa",
      "broken link from    tree bbbb",
    ].join("\n");
    expect(summarizeFsckMissing(text)).toBe(
      "broken link from    tree aaaa (×3)\nbroken link from    tree bbbb"
    );
  });

  it("keeps first-seen order and single lines unmarked", () => {
    expect(summarizeFsckMissing("b\na\nb")).toBe("b (×2)\na");
  });

  it("drops blank lines and survives empty input", () => {
    expect(summarizeFsckMissing("")).toBe("");
    expect(summarizeFsckMissing("\n\n a \n")).toBe("a");
  });
});

describe("hiddenPutBackLine and repairRefetchLine", () => {
  it("names the hidden files put back, or says nothing", () => {
    expect(hiddenPutBackLine(undefined)).toBe("");
    expect(hiddenPutBackLine("0")).toBe("");
    expect(hiddenPutBackLine("1")).toBe(" 1 hidden file was put back as in the last commit (nothing on disk changed).");
    expect(hiddenPutBackLine("3913")).toContain("3913 hidden files were put back");
  });

  it("says which removed objects came back and which wait for the network", () => {
    expect(repairRefetchLine(0, 0)).toBe("");
    expect(repairRefetchLine(2, 0)).toBe(" Downloaded 2 of them again from the remote.");
    expect(repairRefetchLine(0, 1)).toContain("One could not be downloaded again because the remote cannot be reached");
    expect(countLines("a\n\nb\n")).toBe(2);
    expect(countLines(undefined)).toBe(0);
  });
});
