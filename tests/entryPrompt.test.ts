import { beforeEach, describe, expect, it } from "vitest";
import { __findByClass, __fire, __resetObsidianMock, __textOf } from "./mocks/obsidian";
import { CommitMessageModal, entryPromptModal } from "../src/ui/gitModals";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

/** A reused input dialog must name the field it validates. This checks the message independently of keyboard layout. */
describe("the one-line prompt of the settings pages' add rows", () => {
  beforeEach(() => {
    __resetObsidianMock();
    // onOpen defers focusing the textarea through window.setTimeout, and this
    // suite runs without the orchestration harness's window stub.
    (globalThis as Any).window = {
      setTimeout: (fn: Any, ms: Any) => setTimeout(fn, ms) as unknown as number,
      clearTimeout: (id: Any) => clearTimeout(id),
    };
  });

  const submit = (m: Any, value: string) => {
    m.onOpen();
    __findByClass(m.contentEl, "ngb-textarea-full").value = value;
    __fire(__findByClass(m.contentEl, "ngb-modal-action"), "click");
    return __textOf(__findByClass(m.contentEl, "ngb-invalid"));
  };

  const pathPrompt = (onDone: (v: string) => void) =>
    entryPromptModal(
      {} as Any,
      { title: "Add a protected path", placeholder: "Folder/Subfolder", submitLabel: "Protect", subject: "Path" },
      onDone
    );

  it("refuses an empty field in its own words, NOT the commit window's", () => {
    const got: string[] = [];
    const note = submit(pathPrompt((v) => void got.push(v)), "   ");
    expect(note).toBe("Path must not be empty.");
    expect(got).toEqual([]);
  });

  it("refuses an oversized value in the same vocabulary", () => {
    const note = submit(pathPrompt(() => undefined), "x".repeat(1001));
    expect(note).toBe("Path is longer than 1000 characters.");
  });

  it("hands over the trimmed value and shows no refusal", async () => {
    const got: string[] = [];
    const note = submit(pathPrompt((v) => void got.push(v)), "  Projects/Backups  ");
    await new Promise((r) => setTimeout(r, 0));
    expect(note).toBe("");
    expect(got).toEqual(["Projects/Backups"]);
  });

  it("the commit window itself still says Commit message", () => {
    const m = new CommitMessageModal(
      {} as Any,
      { title: "Commit", placeholder: "message", submitLabel: "Commit" },
      () => undefined
    );
    expect(submit(m, "")).toBe("Commit message must not be empty.");
  });
});
