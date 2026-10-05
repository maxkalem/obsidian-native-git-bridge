import { describe, expect, it } from "vitest";
import {
  DEFAULT_SETUP_CHOICE,
  branchQuestion,
  describeChoice,
  intentFor,
  setupRoute,
  validInsideFolder,
  type SetupChoice,
} from "../src/ops/setupPlan";

/**
 * The wizard's decisions, without its DOM: which route a choice takes, what
 * the installer is told, and when the branch has to be asked.
 */

const choice = (p: Partial<SetupChoice>): SetupChoice => ({ ...DEFAULT_SETUP_CHOICE, ...p });

describe("setupRoute", () => {
  it("a repository above the vault is always the paste: the plugin may not pair upward (T13)", () => {
    expect(setupRoute(choice({ layout: "above" }), true)).toBe("paste");
    expect(setupRoute(choice({ layout: "above" }), false)).toBe("paste");
  });

  it("the other layouts go direct once paired, and through the paste before", () => {
    expect(setupRoute(choice({ layout: "vault" }), true)).toBe("direct");
    expect(setupRoute(choice({ layout: "inside", inside: "project" }), true)).toBe("direct");
    expect(setupRoute(choice({ layout: "vault" }), false)).toBe("paste");
  });
});

describe("intentFor", () => {
  const now = new Date("2026-10-20T21:00:00Z");

  it("a clone of the whole vault: repoAbove 0, the URL, the branch when chosen", () => {
    const i = intentFor(choice({ url: "https://h/o/r.git", branch: "dev" }), "docs", now);
    expect(i).toEqual({ createdAt: now.toISOString(), vault: "docs", repoAbove: 0, cloneUrl: "https://h/o/r.git", branch: "dev" });
  });

  it("a repository above the vault hides the rest without asking", () => {
    const i = intentFor(choice({ layout: "above", above: 1, url: "git@h:o/r.git" }), "docs", now);
    expect(i.repoAbove).toBe(1);
    expect(i.hideOutside).toBe(true);
    expect(i.cloneUrl).toBe("git@h:o/r.git");
    expect(i.create).toBeUndefined();
  });

  it("create inside a folder of the vault", () => {
    const i = intentFor(choice({ mode: "create", layout: "inside", inside: "Work/project" }), "Main", now);
    expect(i).toEqual({ createdAt: now.toISOString(), vault: "Main", repoAbove: 0, repoInVault: "Work/project", create: true });
  });
});

describe("branchQuestion", () => {
  it("asks only when the remote has several, and marks the remote's default", () => {
    expect(branchQuestion(["main"], "main")).toEqual({ ask: false, branch: "main" });
    expect(branchQuestion([], "")).toEqual({ ask: false, branch: "" });
    expect(branchQuestion(["dev", "main"], "main")).toEqual({ ask: true, branch: "main" });
    // A default the listing does not carry falls back to the first branch.
    expect(branchQuestion(["dev", "main"], "trunk")).toEqual({ ask: true, branch: "dev" });
  });
});

describe("validInsideFolder", () => {
  it("accepts a relative folder and refuses what leaves the vault or is Obsidian's own", () => {
    expect(validInsideFolder(" /Work/project/ ", ".obsidian")).toEqual({ ok: true, folder: "Work/project" });
    expect(validInsideFolder("", ".obsidian").ok).toBe(false);
    expect(validInsideFolder("../up", ".obsidian").ok).toBe(false);
    expect(validInsideFolder(".obsidian/plugins", ".obsidian").ok).toBe(false);
  });
});

describe("describeChoice", () => {
  it("says the git word, the place, and that nothing is committed", () => {
    const lines = describeChoice(choice({ url: "https://h/o/r.git", lightweight: true }), "Kalem");
    expect(lines[0]).toBe("Clone https://h/o/r.git, lightweight.");
    expect(lines[1]).toBe("The repository is this vault, Kalem.");
    expect(lines[2]).toContain("staged, not committed");
    expect(describeChoice(choice({ mode: "create", layout: "above" }), "docs")[0]).toBe("Create a new, empty repository (branch main).");
  });
});
