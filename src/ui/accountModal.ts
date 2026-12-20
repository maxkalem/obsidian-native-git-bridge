import { App, Modal, Setting } from "obsidian";
import { accountSourceLabel, validAccountName, type FoundAccount } from "../desktop/accounts";

/**
 * Pick the account a repository's remote uses: one the computer is already
 * signed in with, or another name to sign in as. Only names pass through
 * here; nothing in this window asks for a password or a token.
 */
export class AccountModal extends Modal {
  constructor(
    app: App,
    private readonly opts: {
      host: string;
      current: string;
      accounts: FoundAccount[];
      onPick: (user: string, known: FoundAccount | undefined) => void;
    }
  ) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass("ngb-modal");
    this.titleEl.setText(`Account for ${this.opts.host}`);
    const c = this.contentEl;
    c.createEl("p", {
      text:
        this.opts.current !== ""
          ? `This repository uses ${this.opts.current}.`
          : "This repository names no account: git takes whatever login the computer finds first.",
    });
    if (this.opts.accounts.length === 0) {
      c.createEl("p", {
        text: "No account for this host was found on this computer. Type the name to sign in as below.",
      });
    }
    for (const a of this.opts.accounts) {
      const where = accountSourceLabel(a.source) + (a.active === true ? ", active" : "");
      new Setting(c)
        .setName(a.user)
        .setDesc(`Signed in through ${where}`)
        .addButton((b) => {
          b.setButtonText(a.user.toLowerCase() === this.opts.current.toLowerCase() ? "In use" : "Use")
            .setDisabled(a.user.toLowerCase() === this.opts.current.toLowerCase())
            .onClick(() => {
              this.close();
              this.opts.onPick(a.user, a);
            });
          if (a.user.toLowerCase() !== this.opts.current.toLowerCase()) b.setCta();
        });
    }
    let typed = "";
    const other = new Setting(c)
      .setName("Another account")
      .setDesc("Its user name on the host. If the computer has no login for it, the next window gives the sign-in command.");
    other.addText((t) => t.setPlaceholder("user name").onChange((v) => (typed = v.trim())));
    other.addButton((b) =>
      b.setButtonText("Use").onClick(() => {
        if (!validAccountName(typed)) {
          other.setDesc("That is not a user name: letters, digits, '.', '_' and '-' only, and never a token.");
          return;
        }
        this.close();
        this.opts.onPick(
          typed,
          this.opts.accounts.find((a) => a.user.toLowerCase() === typed.toLowerCase())
        );
      })
    );
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
