import { App, Modal, Setting } from "obsidian";
import { validateRemoteUrl } from "../git/remoteUrl";
import {
  DEFAULT_SETUP_CHOICE,
  describeChoice,
  setupRoute,
  validInsideFolder,
  type SetupChoice,
  type SetupLayout,
  type SetupMode,
  type SetupRoute,
} from "../ops/setupPlan";

/**
 * Collect one setup choice per screen, then create, clone or pass the intent to
 * the installer.
 */
export class SetupWizardModal extends Modal {
  private choice: SetupChoice = { ...DEFAULT_SETUP_CHOICE };
  private screen: 1 | 2 | 3 = 1;
  private error = "";
  /** The first screen's title; the later screens retitle the window. */
  readonly title = "Set up git for this vault";

  constructor(
    app: App,
    private ctx: {
      vaultName: string;
      configDir: string;
      paired: boolean;
      /**
       * A computer: git runs here, so every layout is direct (no Termux
       * command to paste) and the texts say so.
       */
      desktop?: boolean;
      /** The runner on this device answers; the direct route can be taken. */
      onDone: (choice: SetupChoice, route: SetupRoute) => void;
      /** The former window with every route on it. */
      onAdvanced: () => void;
    }
  ) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass("ngb-modal", "ngb-setup-wizard");
    this.render();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  /** For tests: the window's state without a DOM. */
  state(): { screen: number; choice: SetupChoice } {
    return { screen: this.screen, choice: { ...this.choice } };
  }

  /** Apply a screen's answer the way its controls do, and move on. Pure of DOM. */
  answer(partial: Partial<SetupChoice>): string | null {
    const next = { ...this.choice, ...partial };
    const problem = this.validate(next, this.screen);
    if (problem !== null) {
      this.error = problem;
      return problem;
    }
    this.choice = next;
    this.error = "";
    if (this.screen < 3) this.screen = (this.screen + 1) as 2 | 3;
    return null;
  }

  back(): void {
    if (this.screen > 1) this.screen = (this.screen - 1) as 1 | 2;
    this.error = "";
  }

  private validate(c: SetupChoice, screen: number): string | null {
    if (screen === 1 && c.mode === "clone") {
      const v = validateRemoteUrl(c.url);
      if (!v.ok) return v.reason ?? "That URL cannot be used.";
      c.url = v.url;
    }
    if (screen === 2 && c.layout === "inside") {
      const f = validInsideFolder(c.inside, this.ctx.configDir);
      if (!f.ok) return f.reason;
      c.inside = f.folder;
    }
    if (screen === 2 && c.layout === "above" && (!Number.isInteger(c.above) || c.above < 1 || c.above > 8)) {
      return "How many folders up: 1 is the folder that contains this vault, at most 8.";
    }
    return null;
  }

  private render(): void {
    const c = this.contentEl;
    c.empty();
    switch (this.screen) {
      case 1:
        this.renderMode(c);
        break;
      case 2:
        this.renderLayout(c);
        break;
      case 3:
        this.renderReady(c);
        break;
    }
    if (this.error !== "") c.createDiv({ cls: "ngb-status-error ngb-setup-error", text: this.error });
  }

  private pick<T extends string>(
    c: HTMLElement,
    current: T,
    options: { value: T; label: string; desc: string }[],
    onPick: (v: T) => void
  ): void {
    const list = c.createDiv({ cls: "ngb-setup-options" });
    for (const o of options) {
      const row = list.createDiv({ cls: `ngb-setup-option${o.value === current ? " is-selected" : ""}` });
      row.setAttribute("role", "button");
      row.createDiv({ cls: "ngb-setup-option-label", text: o.label });
      row.createDiv({ cls: "ngb-setup-option-desc", text: o.desc });
      row.addEventListener("click", () => {
        onPick(o.value);
        this.error = "";
        this.render();
      });
    }
  }

  private renderMode(c: HTMLElement): void {
    this.titleEl.setText(this.title);
    c.createDiv({ cls: "ngb-setup-lead", text: "Where are your notes?" });
    this.pick<SetupMode>(
      c,
      this.choice.mode,
      [
        {
          value: "clone",
          label: "Clone",
          desc: "They are already in a git repository (GitHub, Codeberg, your own server). Download it into this vault.",
        },
        {
          value: "create",
          label: "Create",
          desc: "Nowhere yet. Start a new repository here; a remote can be added later.",
        },
      ],
      (v) => {
        this.choice.mode = v;
      }
    );
    if (this.choice.mode === "clone") {
      new Setting(c)
        .setName("Repository URL")
        .setDesc(
          this.ctx.desktop === true
            ? "https://…, ssh://…, git@host:owner/repo.git. Never a password: the login this computer already has is used."
            : "https://…, ssh://…, git@host:owner/repo.git. Never a password: credentials stay in Termux."
        )
        .addText((t) => {
          t.setPlaceholder("https://github.com/you/vault.git");
          t.setValue(this.choice.url);
          t.onChange((v) => {
            this.choice.url = v.trim();
          });
          t.inputEl.addClass("ngb-setup-url");
        });
      new Setting(c)
        .setName("Lightweight clone")
        .setDesc("File content is downloaded when something needs it. Less storage, needs the network for old versions.")
        .addToggle((t) => {
          t.setValue(this.choice.lightweight);
          t.onChange((v) => {
            this.choice.lightweight = v;
          });
        });
    }
    this.navigation(c, { next: this.choice.mode === "clone" ? "Next: where is the repository?" : "Next: where is the repository?" });
  }

  private renderLayout(c: HTMLElement): void {
    this.titleEl.setText("Where is the repository?");
    this.pick<SetupLayout>(
      c,
      this.choice.layout,
      [
        {
          value: "vault",
          label: "This whole vault",
          desc: `The usual case: ${this.ctx.vaultName} is the repository.`,
        },
        {
          value: "above",
          label: "This vault is one folder of a bigger repository",
          desc:
            this.ctx.desktop === true
              ? "For example a documentation folder in a code repository. The repository root is a folder that contains this vault."
              : "For example a documentation folder in a code repository. The repository root is the folder that contains this vault; the rest of it is hidden on this device.",
        },
        {
          value: "inside",
          label: "Only one folder of this vault",
          desc: "The repository is a folder inside the vault; notes outside it stay out of git.",
        },
      ],
      (v) => {
        this.choice.layout = v;
      }
    );
    if (this.choice.layout === "above") {
      new Setting(c)
        .setName("Folders up")
        .setDesc("1 = the folder that contains this vault, 2 = the one above that.")
        .addText((t) => {
          t.setValue(String(this.choice.above));
          t.inputEl.type = "number";
          t.inputEl.min = "1";
          t.inputEl.max = "8";
          t.onChange((v) => {
            this.choice.above = parseInt(v, 10);
          });
        });
    }
    if (this.choice.layout === "inside") {
      new Setting(c)
        .setName("Folder")
        .setDesc("Relative to the vault root, for example project or Work/project. Created if it does not exist.")
        .addText((t) => {
          t.setPlaceholder("project");
          t.setValue(this.choice.inside);
          t.onChange((v) => {
            this.choice.inside = v;
          });
        });
    }
    this.navigation(c, { next: "Next: ready", back: true });
  }

  private renderReady(c: HTMLElement): void {
    this.titleEl.setText("Ready");
    const sec = c.createDiv({ cls: "ngb-section" });
    for (const line of describeChoice(this.choice, this.ctx.vaultName)) sec.createDiv({ text: line });
    const route: SetupRoute = this.ctx.desktop === true ? "direct" : setupRoute(this.choice, this.ctx.paired);
    const how = c.createDiv({ cls: "ngb-setup-lead" });
    if (route === "paste") {
      how.setText(
        this.choice.layout === "above"
          ? "This layout is set up from Termux: one pasted command installs or updates the runner, shows both folders for you to confirm, pairs, and does the rest. No git knowledge needed."
          : "Termux is not paired with this vault yet. One pasted command installs or updates the runner, pairs this vault, and does the rest. If this phone already has the runner, pairing directly also works."
      );
    } else if (this.ctx.desktop === true) {
      how.setText(
        (this.choice.mode === "clone"
          ? "The clone runs on this computer with its own git; if the repository has several branches, you choose one first."
          : "The repository is created on this computer with its own git.") +
          " If there is a repository in that place already, this vault simply uses it. The place is saved for this computer only."
      );
    } else {
      how.setText(
        this.choice.mode === "clone"
          ? "The clone runs through Termux in the background; if the repository has several branches, you choose one first."
          : "The repository is created through Termux in the background."
      );
    }
    const btns = c.createDiv({ cls: "ngb-buttons ngb-action-buttons" });
    const main = btns.createEl("button", {
      cls: "mod-cta",
      text:
        route === "paste"
          ? "Copy command & open Termux"
          : this.choice.mode === "clone"
            ? "Clone"
            : "Create",
    });
    main.addEventListener("click", () => {
      this.close();
      this.ctx.onDone(this.choice, route);
    });
    if (route === "paste" && this.choice.layout !== "above") {
      const direct = btns.createEl("button", { text: "Termux is set up already: pair and continue" });
      direct.addEventListener("click", () => {
        this.close();
        this.ctx.onDone(this.choice, "direct");
      });
    }
    this.navigation(c, { back: true, advanced: true });
  }

  private navigation(c: HTMLElement, opts: { next?: string; back?: boolean; advanced?: boolean }): void {
    const nav = c.createDiv({ cls: "ngb-buttons ngb-setup-nav" });
    if (opts.back) {
      const b = nav.createEl("button", { text: "Back" });
      b.addEventListener("click", () => {
        this.back();
        this.render();
      });
    }
    if (opts.next !== undefined) {
      const n = nav.createEl("button", { cls: "mod-cta", text: opts.next });
      n.addEventListener("click", () => {
        this.answer({});
        this.render();
      });
    }
    if (opts.advanced) {
      const a = nav.createEl("button", { text: "Advanced…" });
      a.addEventListener("click", () => {
        this.close();
        this.ctx.onAdvanced();
      });
    }
  }
}
