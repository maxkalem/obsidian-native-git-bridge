import { describe, expect, it } from "vitest";
import {
  computeExplorerSigns,
  folderTitle,
  predictFromEvent,
  prunePredictions,
  signLetter,
  signTitle,
  type Predictions,
} from "../src/ui/explorerSigns";
import { ROOTS_COINCIDE, type RootOffset } from "../src/git/repoRoot";
import type { GitStatusSummary } from "../src/types";

/**
 * The lookup table behind the file explorer's signs. Pure, so this is where
 * the precedence and the folder aggregation are proven; the controller that
 * paints it is tested against the fake DOM in mainOrchestration.
 */

function status(partial: Partial<GitStatusSummary>): GitStatusSummary {
  return {
    ahead: 0,
    behind: 0,
    detached: false,
    staged: [],
    unstaged: [],
    untracked: [],
    conflicted: [],
    ...partial,
  };
}

describe("computeExplorerSigns", () => {
  it("is empty without a status, and asks nothing of the caller", () => {
    const t = computeExplorerSigns(undefined, ROOTS_COINCIDE);
    expect(t.files.size).toBe(0);
    expect(t.folders.size).toBe(0);
  });

  it("marks each group with its own letter", () => {
    const t = computeExplorerSigns(
      status({
        staged: [
          { path: "a/new.md", index: "A", worktree: "." },
          { path: "a/gone.md", index: "D", worktree: "." },
          { path: "a/edited.md", index: "M", worktree: "." },
        ],
        unstaged: [
          { path: "b/dirty.md", index: ".", worktree: "M" },
          { path: "b/removed.md", index: ".", worktree: "D" },
        ],
        untracked: ["loose.md"],
        conflicted: [{ path: "c/fight.md", index: "U", worktree: "U" }],
      }),
      ROOTS_COINCIDE
    );
    expect(t.files.get("a/new.md")).toBe("added");
    expect(t.files.get("a/gone.md")).toBe("deleted");
    expect(t.files.get("a/edited.md")).toBe("modified");
    expect(t.files.get("b/dirty.md")).toBe("modified");
    expect(t.files.get("b/removed.md")).toBe("deleted");
    expect(t.files.get("loose.md")).toBe("untracked");
    expect(t.files.get("c/fight.md")).toBe("conflict");
    expect(signLetter("conflict")).toBe("!");
    expect(signLetter("modified")).toBe("M");
    // A deleted file has no explorer row, so no letter; the folder dot is
    // where a deletion shows.
    expect(signLetter("deleted")).toBe("");
    expect(signLetter("modified", true)).toBe("m");
    expect(signTitle("modified", true)).toBe("Modified (not confirmed by git yet)");
    expect(folderTitle("mixed")).toBe("Several kinds of changes inside");
    expect(folderTitle("deleted")).toBe("Deleted inside");
  });

  it("lets the sign the user must act on win when a file is in several groups", () => {
    // git lists a conflicted file under the changes too; a file both staged
    // and dirty is listed twice; a deletion that is also "modified" is gone.
    const t = computeExplorerSigns(
      status({
        staged: [
          { path: "x.md", index: "M", worktree: "M" },
          { path: "y.md", index: "A", worktree: "D" },
        ],
        unstaged: [
          { path: "x.md", index: "M", worktree: "M" },
          { path: "y.md", index: "A", worktree: "D" },
          { path: "z.md", index: ".", worktree: "M" },
        ],
        conflicted: [{ path: "z.md", index: "U", worktree: "U" }],
      }),
      ROOTS_COINCIDE
    );
    expect(t.files.get("x.md")).toBe("modified");
    expect(t.files.get("y.md")).toBe("deleted");
    expect(t.files.get("z.md")).toBe("conflict");
  });

  it("turns a collapsed untracked folder back into its files when the runner listed them", () => {
    const t = computeExplorerSigns(
      status({
        untracked: ["New Folder/"],
        untrackedChildren: { "New Folder/": ["New Folder/idea.md", "New Folder/deep/two.md"] },
      }),
      ROOTS_COINCIDE
    );
    expect(t.files.get("New Folder/idea.md")).toBe("untracked");
    expect(t.files.get("New Folder/deep/two.md")).toBe("untracked");
    expect(t.files.has("New Folder")).toBe(false);
    expect(t.folders.get("New Folder")).toBe("untracked");
    expect(t.folders.get("New Folder/deep")).toBe("untracked");
  });

  it("marks the folder row itself when an older runner listed no children", () => {
    const t = computeExplorerSigns(status({ untracked: ["Fresh/"] }), ROOTS_COINCIDE);
    expect(t.files.get("Fresh")).toBe("untracked");
  });

  it("a staged rename marks the new name and the old one as gone", () => {
    const t = computeExplorerSigns(
      status({ staged: [{ path: "b.md", origPath: "a.md", index: "R", worktree: "." }] }),
      ROOTS_COINCIDE
    );
    expect(t.files.get("b.md")).toBe("modified");
    expect(t.files.get("a.md")).toBe("deleted");
  });

  it("every ancestor folder carries the kind below it, mixed for several, and a conflict outranks everything", () => {
    const t = computeExplorerSigns(
      status({
        unstaged: [{ path: "Notes/2026/sep/a.md", index: ".", worktree: "M" }],
        conflicted: [{ path: "Notes/2026/oct/b.md", index: "U", worktree: "U" }],
        untracked: ["Inbox/x.md"],
      }),
      ROOTS_COINCIDE
    );
    expect(t.folders.get("Notes")).toBe("conflict");
    expect(t.folders.get("Notes/2026")).toBe("conflict");
    expect(t.folders.get("Notes/2026/sep")).toBe("modified");
    expect(t.folders.get("Notes/2026/oct")).toBe("conflict");
    expect(t.folders.get("Inbox")).toBe("untracked");
    // One kind below gives that kind; two kinds give "mixed"; a deletion
    // alone gives "deleted", the only sign the folder has of it.
    const m = computeExplorerSigns(
      status({
        unstaged: [
          { path: "A/x.md", index: ".", worktree: "M" },
          { path: "A/y.md", index: ".", worktree: "M" },
          { path: "B/gone.md", index: ".", worktree: "D" },
        ],
        untracked: ["A/new.md"],
        staged: [{ path: "C/s.md", index: "A", worktree: "." }],
      }),
      ROOTS_COINCIDE
    );
    expect(m.folders.get("A")).toBe("mixed");
    expect(m.folders.get("B")).toBe("deleted");
    expect(m.folders.get("C")).toBe("added");
    // The vault root is not a folder row.
    expect(t.folders.has("")).toBe(false);
  });

  it("keys the table by VAULT path, and drops repository files the vault cannot name", () => {
    const vaultInRepo: RootOffset = { kind: "vault-in-repo", offset: "docs" };
    const t = computeExplorerSigns(
      status({
        unstaged: [
          { path: "docs/Notes/a.md", index: ".", worktree: "M" },
          { path: "src/main.ts", index: ".", worktree: "M" },
        ],
      }),
      vaultInRepo
    );
    expect(t.files.get("Notes/a.md")).toBe("modified");
    expect(t.files.has("src/main.ts")).toBe(false);
    expect(t.folders.get("Notes")).toBe("modified");
    expect(t.folders.has("src")).toBe(false);
    const repoInVault: RootOffset = { kind: "repo-in-vault", offset: "project" };
    const u = computeExplorerSigns(status({ untracked: ["a.md"] }), repoInVault);
    expect(u.files.get("project/a.md")).toBe("untracked");
    expect(u.folders.get("project")).toBe("untracked");
  });
});

describe("predictions from vault events", () => {
  /**
   * What Obsidian reports between two statuses, folded against what git last
   * confirmed. The rules are git's own: the next status will say the same,
   * and that status retires every guess made before its run began.
   */
  const confirmed = (partial: Partial<GitStatusSummary>) =>
    computeExplorerSigns(status(partial), ROOTS_COINCIDE).files;

  it("an edit to a clean file is a predicted modification; a new file is predicted untracked", () => {
    const p: Predictions = new Map();
    const c = confirmed({});
    predictFromEvent(p, c, { kind: "modify", path: "Notes/a.md" }, 10);
    predictFromEvent(p, c, { kind: "create", path: "Inbox/new.md" }, 11);
    const t = computeExplorerSigns(status({}), ROOTS_COINCIDE, p);
    expect(t.predicted.get("Notes/a.md")).toBe("modified");
    expect(t.predicted.get("Inbox/new.md")).toBe("untracked");
    expect(t.files.size).toBe(0);
    expect(t.folders.get("Notes")).toBe("modified");
    expect(t.folders.get("Inbox")).toBe("untracked");
    expect([...t.predictedFolders]).toEqual(["Notes", "Inbox"]);
    // A confirmed change below keeps the folder's dot a fact.
    const u = computeExplorerSigns(status({ untracked: ["Notes/x.md"] }), ROOTS_COINCIDE, p);
    expect(u.folders.get("Notes")).toBe("mixed");
    expect(u.predictedFolders.has("Notes")).toBe(false);
    expect(u.predictedFolders.has("Inbox")).toBe(true);
  });

  it("never second-guesses a confirmed sign for a file git still sees", () => {
    const p: Predictions = new Map();
    const c = confirmed({
      staged: [{ path: "a.md", index: "A", worktree: "." }],
      untracked: ["u.md"],
    });
    predictFromEvent(p, c, { kind: "modify", path: "a.md" }, 1);
    predictFromEvent(p, c, { kind: "modify", path: "u.md" }, 1);
    expect(p.size).toBe(0);
    const t = computeExplorerSigns(
      status({ staged: [{ path: "a.md", index: "A", worktree: "." }], untracked: ["u.md"] }),
      ROOTS_COINCIDE,
      p
    );
    expect(t.files.get("a.md")).toBe("added");
    expect(t.predicted.size).toBe(0);
  });

  it("a deletion: gone for an untracked file, deleted for a tracked one, nothing for one git never saw", () => {
    const p: Predictions = new Map();
    const c = confirmed({ untracked: ["Inbox/u.md"] });
    predictFromEvent(p, c, { kind: "delete", path: "Inbox/u.md" }, 1);
    predictFromEvent(p, c, { kind: "delete", path: "Notes/tracked.md" }, 1);
    predictFromEvent(p, c, { kind: "create", path: "Scratch/tmp.md" }, 2);
    predictFromEvent(p, c, { kind: "delete", path: "Scratch/tmp.md" }, 3);
    const t = computeExplorerSigns(status({ untracked: ["Inbox/u.md"] }), ROOTS_COINCIDE, p);
    expect(t.files.has("Inbox/u.md")).toBe(false);
    expect(t.folders.has("Inbox")).toBe(false);
    expect(t.files.get("Notes/tracked.md")).toBe("deleted");
    expect(t.folders.get("Notes")).toBe("deleted");
    expect(t.predicted.has("Scratch/tmp.md")).toBe(false);
    expect(t.folders.has("Scratch")).toBe(false);
  });

  it("a folder's dot rests on a guess only when nothing confirmed lies below it", () => {
    // A deletion Obsidian reported draws the same grey dot as a confirmed
    // one: decided by the user, so it is not counted among the guesses.
    const p: Predictions = new Map();
    predictFromEvent(p, confirmed({}), { kind: "delete", path: "Notes/tracked.md" }, 1);
    const t = computeExplorerSigns(status({}), ROOTS_COINCIDE, p);
    expect(t.folders.get("Notes")).toBe("deleted");
    expect(t.predictedFolders.has("Notes")).toBe(false);
    // A confirmed edit beside a guessed one: the folder keeps the fact.
    const one = { unstaged: [{ path: "Fact/One.md", index: ".", worktree: "M" }] };
    const r: Predictions = new Map();
    predictFromEvent(r, confirmed(one), { kind: "modify", path: "Fact/Two.md" }, 1);
    const u = computeExplorerSigns(status(one), ROOTS_COINCIDE, r);
    expect(u.files.get("Fact/One.md")).toBe("modified");
    expect(u.predicted.get("Fact/Two.md")).toBe("modified");
    expect(u.folders.get("Fact")).toBe("modified");
    expect(u.predictedFolders.has("Fact")).toBe(false);
    // A confirmed edit beside a guessed deletion: mixed, and still a fact.
    const s: Predictions = new Map();
    predictFromEvent(s, confirmed(one), { kind: "delete", path: "Fact/Two.md" }, 1);
    const v = computeExplorerSigns(status(one), ROOTS_COINCIDE, s);
    expect(v.folders.get("Fact")).toBe("mixed");
    expect(v.predictedFolders.has("Fact")).toBe(false);
  });

  it("a rename is a deletion of the old name and a new file under the new one", () => {
    const p: Predictions = new Map();
    predictFromEvent(p, confirmed({}), { kind: "rename", path: "B/new.md", oldPath: "A/old.md" }, 1);
    const t = computeExplorerSigns(status({}), ROOTS_COINCIDE, p);
    expect(t.files.get("A/old.md")).toBe("deleted");
    expect(t.predicted.get("B/new.md")).toBe("untracked");
    // A deleted file written again is the tracked file modified.
    const q: Predictions = new Map();
    predictFromEvent(q, confirmed({ unstaged: [{ path: "x.md", index: ".", worktree: "D" }] }), { kind: "create", path: "x.md" }, 1);
    const u = computeExplorerSigns(status({ unstaged: [{ path: "x.md", index: ".", worktree: "D" }] }), ROOTS_COINCIDE, q);
    expect(u.predicted.get("x.md")).toBe("modified");
    expect(u.files.has("x.md")).toBe(false);
  });

  it("a status retires every guess made before its run began, and keeps the later ones", () => {
    const p: Predictions = new Map();
    const c = confirmed({});
    predictFromEvent(p, c, { kind: "modify", path: "early.md" }, 100);
    predictFromEvent(p, c, { kind: "modify", path: "late.md" }, 300);
    prunePredictions(p, 200);
    expect([...p.keys()]).toEqual(["late.md"]);
    // A repeated edit moves the guess forward, so a status that began
    // between the two edits cannot retire it.
    predictFromEvent(p, c, { kind: "modify", path: "late.md" }, 500);
    prunePredictions(p, 400);
    expect(p.has("late.md")).toBe(true);
  });
});
