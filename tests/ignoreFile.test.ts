import { describe, expect, it } from "vitest";
import { ignoreEntryMatches, ignoreRuleCovers, parseIgnoreEntries, trackedPathsAmong } from "../src/git/ignoreFile";
import type { GitStatusSummary } from "../src/types";

/**
 * `.gitignore` and `.git/info/exclude` are listed in the settings as things a
 * person can remove, one Remove button per line. Splitting on newlines and
 * dropping the blanks offered git's own preamble as two of those entries:
 *
 *     # File patterns to ignore; see `git help ignore` for more information.
 *     # Lines that start with '#' are comments.
 *
 * The panel reported twenty entries for a file with a handful of real rules,
 * and each comment came with an offer to delete it.
 */

const REAL_EXCLUDE = `# File patterns to ignore; see \`git help ignore\` for more information.
# Lines that start with '#' are comments.

.obsidian/plugins/native-git-bridge/runtime/
/.trash
/ngb-log-*.md
`;

describe("parseIgnoreEntries", () => {
  it("keeps the rules and drops git's own preamble", () => {
    expect(parseIgnoreEntries(REAL_EXCLUDE)).toEqual([
      ".obsidian/plugins/native-git-bridge/runtime/",
      "/.trash",
      "/ngb-log-*.md",
    ]);
  });

  it("drops blank lines, which are not rules either", () => {
    expect(parseIgnoreEntries("\n\n  \na.md\n\n")).toEqual(["a.md"]);
  });

  it("keeps a path that merely contains a hash", () => {
    // Only a LEADING # is a comment. `notes/c#1.md` is an ordinary file name.
    expect(parseIgnoreEntries("notes/c#1.md")).toEqual(["notes/c#1.md"]);
  });

  it("handles CRLF, since the file may have been written on another platform", () => {
    expect(parseIgnoreEntries("# c\r\na.md\r\n")).toEqual(["a.md"]);
  });

  it("says nothing about an empty file", () => {
    expect(parseIgnoreEntries("")).toEqual([]);
    expect(parseIgnoreEntries("# only a comment\n")).toEqual([]);
  });
});

describe("ignoreEntryMatches", () => {
  it("recognises the four ways git accepts the same path", () => {
    for (const written of ["Notes/x", "/Notes/x", "Notes/x/", "/Notes/x/"]) {
      expect(ignoreEntryMatches([written], "Notes/x")).toBe(true);
    }
  });

  it("does not match a different path that starts the same way", () => {
    expect(ignoreEntryMatches(["/Notes/xy"], "Notes/x")).toBe(false);
    expect(ignoreEntryMatches([], "Notes/x")).toBe(false);
  });
});

/**
 * Ignore rules affect untracked files only. `trackedPathsAmong` is what lets
 * the plugin say so at the moment a rule is added for a tracked path, instead
 * of leaving the user to conclude that the refresh "did not work" — the real
 * case was `.obsidian/workspace-mobile.json`, modified in every commit.
 */
describe("trackedPathsAmong", () => {
  const entry = (path: string, origPath?: string) => ({ path, origPath, index: "M", worktree: "." });
  const status = (partial: Partial<GitStatusSummary>): GitStatusSummary => ({
    ahead: 0,
    behind: 0,
    detached: false,
    staged: [],
    unstaged: [],
    untracked: [],
    conflicted: [],
    ...partial,
  });

  it("reports a path from any tracked group: staged, unstaged, conflicted", () => {
    const st = status({
      staged: [entry("a.md")],
      unstaged: [entry(".obsidian/workspace-mobile.json")],
      conflicted: [entry("c.md")],
    });
    expect(trackedPathsAmong(st, [".obsidian/workspace-mobile.json"])).toEqual([
      ".obsidian/workspace-mobile.json",
    ]);
    expect(trackedPathsAmong(st, ["a.md", "c.md", "new.md"])).toEqual(["a.md", "c.md"]);
  });

  it("does not report an untracked path: the rule WILL hide that one", () => {
    const st = status({ untracked: ["new.md"] });
    expect(trackedPathsAmong(st, ["new.md"])).toEqual([]);
  });

  it("recognises both sides of a rename", () => {
    const st = status({ staged: [entry("new-name.md", "old-name.md")] });
    expect(trackedPathsAmong(st, ["old-name.md"])).toEqual(["old-name.md"]);
    expect(trackedPathsAmong(st, ["new-name.md"])).toEqual(["new-name.md"]);
  });

  it("answers nothing for a path git has not mentioned at all", () => {
    expect(trackedPathsAmong(status({}), ["quiet.md"])).toEqual([]);
  });
});

describe("ignoreRuleCovers", () => {
  /**
   * The explorer's predicted signs are withheld for paths git would ignore.
   * The common forms are read the way git reads them; a miss only shows a
   * guess for one round trip.
   */
  const rules = parseIgnoreEntries(REAL_EXCLUDE);

  it("an anchored folder rule covers everything below it", () => {
    expect(ignoreRuleCovers(rules, ".obsidian/plugins/native-git-bridge/runtime/queue/r-1.json")).toBe(true);
    expect(ignoreRuleCovers(rules, ".obsidian/plugins/native-git-bridge/main.js")).toBe(false);
    expect(ignoreRuleCovers(rules, ".trash/old.md")).toBe(true);
    expect(ignoreRuleCovers(rules, "Notes/.trash/old.md")).toBe(false);
  });

  it("a glob at the root and a name at any depth", () => {
    expect(ignoreRuleCovers(rules, "ngb-log-2026-10-20T16-01-02.md")).toBe(true);
    expect(ignoreRuleCovers(rules, "Notes/ngb-log-2026-10-20T16-01-02.md")).toBe(false);
    expect(ignoreRuleCovers(["*.tmp", "build/"], "Deep/er/x.tmp")).toBe(true);
    expect(ignoreRuleCovers(["*.tmp", "build/"], "Deep/build/out.md")).toBe(true);
    expect(ignoreRuleCovers(["*.tmp", "build/"], "Deep/builder/out.md")).toBe(false);
    expect(ignoreRuleCovers(["Scratch/**"], "Scratch/a/b.md")).toBe(true);
  });

  it("a negation is not honoured, and a dot in a rule is a dot", () => {
    expect(ignoreRuleCovers(["!keep.md"], "keep.md")).toBe(false);
    expect(ignoreRuleCovers(["a.md"], "axmd")).toBe(false);
  });
});
