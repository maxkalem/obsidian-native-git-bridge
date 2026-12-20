import { App, Modal } from "obsidian";
import { branchNameProblem, type BranchList } from "../git/branches";

export interface BranchesModalActions {
  /** The current list; null when it could not be read (the error is already shown). */
  load(): Promise<BranchList | null>;
  /** Each returns the list after the change, or null when nothing changed. */
  create(name: string): Promise<BranchList | null>;
  switchTo(name: string, track?: string): Promise<BranchList | null>;
  /** Asks before it deletes; resolves once the question is answered and acted on. */
  remove(name: string): Promise<BranchList | null>;
  /**
   * Merges a branch into the one checked out, after asking. `track` is set
   * for a branch that exists on the remote only. Null when nothing was
   * merged, or when the merge stopped at a conflict.
   */
  merge(name: string, track?: string): Promise<BranchList | null>;
  /** Pushes the checked-out branch, which gives it a branch on the remote to follow. */
  publish(): Promise<BranchList | null>;
}

/**
 * Branches on this device: switch to one, start a new one, merge one into the
 * current branch, delete one. Every change is local. Nothing here deletes a branch on the remote or pushes.
 */
export class BranchesModal extends Modal {
  private list: BranchList | null = null;
  private busy = false;

  constructor(app: App, private actions: BranchesModalActions) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass("ngb-modal", "ngb-branches-modal");
    this.titleEl.setText("Branches");
    this.contentEl.createEl("p", { cls: "ngb-settings-note", text: "Reading the branches…" });
    void this.run(() => this.actions.load());
  }

  onClose(): void {
    this.contentEl.empty();
  }

  /** One change at a time; a null answer keeps the list that is on screen. */
  private async run(change: () => Promise<BranchList | null>): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.render();
    const next = await change();
    this.busy = false;
    if (next !== null) this.list = next;
    this.render();
  }

  private render(): void {
    const c = this.contentEl;
    c.empty();
    const list = this.list;
    if (list === null) {
      c.createEl("p", {
        cls: "ngb-settings-note",
        text: this.busy ? "Reading the branches…" : "The branches could not be read.",
      });
      return;
    }
    const button = (row: HTMLElement, label: string, onClick: () => void, danger = false): void => {
      const btn = row.createEl("button", { text: label, cls: danger ? "mod-warning" : "" });
      btn.disabled = this.busy;
      btn.addEventListener("click", onClick);
    };
    const section = (title: string): HTMLElement => {
      c.createEl("h4", { cls: "ngb-branches-heading", text: title });
      return c.createDiv({ cls: "ngb-branches-list" });
    };

    const local = section("On this device");
    for (const b of list.local) {
      const row = local.createDiv({ cls: "ngb-branch-row" });
      const names = row.createDiv({ cls: "ngb-branch-names" });
      names.createDiv({ cls: "ngb-branch-name", text: b.name });
      names.createDiv({
        cls: "ngb-settings-note",
        text: b.current
          ? b.upstream !== ""
            ? `You are here. Follows ${b.upstream}.`
            : "You are here. Follows no branch of the remote."
          : b.upstream !== ""
            ? `Follows ${b.upstream}.`
            : "Follows no branch of the remote.",
      });
      if (b.current) {
        // A branch made here follows nothing until it is pushed, and an
        // automatic sync does not push it: this is where the user does.
        if (b.upstream === "") {
          button(row.createDiv({ cls: "ngb-branch-actions" }), "Publish", () => void this.run(() => this.actions.publish()));
        }
        continue;
      }
      const acts = row.createDiv({ cls: "ngb-branch-actions" });
      button(acts, "Switch", () => void this.run(() => this.actions.switchTo(b.name)));
      button(acts, "Merge", () => void this.run(() => this.actions.merge(b.name)));
      button(acts, "Delete", () => void this.run(() => this.actions.remove(b.name)), true);
    }
    if (list.local.length === 0) {
      local.createEl("p", { cls: "ngb-settings-note", text: "No branch yet: the repository has no commit." });
    }

    if (list.remoteOnly.length > 0) {
      const remote = section("On the remote only");
      for (const b of list.remoteOnly) {
        const row = remote.createDiv({ cls: "ngb-branch-row" });
        const names = row.createDiv({ cls: "ngb-branch-names" });
        names.createDiv({ cls: "ngb-branch-name", text: b.name });
        names.createDiv({ cls: "ngb-settings-note", text: `As of the last fetch: ${b.ref}.` });
        const acts = row.createDiv({ cls: "ngb-branch-actions" });
        button(acts, "Switch", () => void this.run(() => this.actions.switchTo(b.name, b.ref)));
        button(acts, "Merge", () => void this.run(() => this.actions.merge(b.name, b.ref)));
      }
    }

    c.createEl("h4", { cls: "ngb-branches-heading", text: "New branch" });
    const form = c.createDiv({ cls: "ngb-branch-new" });
    const input = form.createEl("input", { type: "text", cls: "ngb-branch-input" });
    input.placeholder = "feature/new-idea";
    input.setAttribute("aria-label", "Name of the new branch");
    input.disabled = this.busy;
    const note = c.createDiv({ cls: "ngb-invalid" });
    const submit = (): void => {
      const name = input.value.trim();
      const problem = branchNameProblem(
        name,
        list.local.map((b) => b.name)
      );
      if (problem !== "") {
        note.setText(problem);
        return;
      }
      void this.run(() => this.actions.create(name));
    };
    button(form, "Create and switch", submit);
    input.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") submit();
    });
    c.createEl("p", {
      cls: "ngb-settings-note",
      text: "The new branch starts from the commit you are on and exists on this device until you push it.",
    });
  }
}
