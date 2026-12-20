import { App, Modal, Setting } from "obsidian";
import { validAccountName } from "../desktop/accounts";

export interface SignInModalOpts {
  host: string;
  /** Account names, the one the repository asks for first. */
  choices: string[];
  /** "GitHub" when the browser sign-in works for this host in this build, "" otherwise. */
  oauthLabel: string;
  /** Why the browser sign-in is not offered, when it is not. */
  oauthNote?: string;
  tokenName: string;
  tokenPage: string;
  storeLabel: string;
  /** Browser sign-in for the chosen account; resolves with an error to show, or "" on success. */
  onOAuth: (account: string) => Promise<string>;
  /** Save a token for the account; resolves with an error to show, or "" on success. */
  onToken: (account: string, token: string) => Promise<string>;
  openUrl: (url: string) => void;
}

/**
 * Sign in to the remote's host: choose the account, then either the browser
 * (OAuth: the host's page asks to allow access) or an access token. Either
 * way the login ends up in the system's login store, where git reads it.
 */
export class SignInModal extends Modal {
  private account: string;
  private status: HTMLElement | null = null;
  private busy = false;

  constructor(app: App, private readonly opts: SignInModalOpts) {
    super(app);
    this.account = opts.choices[0] ?? "";
  }

  onOpen(): void {
    this.modalEl.addClass("ngb-modal");
    this.titleEl.setText(`Sign in to ${this.opts.host}`);
    const c = this.contentEl;

    const OTHER = "\u0000other";
    let typed = "";
    const accountSetting = new Setting(c).setName("Account").setDesc("The repository uses this account from now on.");
    const otherSetting = new Setting(c).setName("Account name").setDesc("Its user name on the host.");
    otherSetting.addText((t) =>
      t.setPlaceholder("user name").onChange((v) => {
        typed = v.trim();
        this.account = typed;
      })
    );
    accountSetting.addDropdown((d) => {
      for (const u of this.opts.choices) d.addOption(u, u);
      d.addOption(OTHER, "Another account…");
      d.setValue(this.opts.choices.length > 0 ? this.opts.choices[0]! : OTHER);
      const show = (v: string): void => {
        otherSetting.settingEl.toggle(v === OTHER);
        this.account = v === OTHER ? typed : v;
      };
      show(d.getValue());
      d.onChange(show);
    });

    c.createEl("h4", { text: "Through the browser" });
    const oauth = new Setting(c);
    if (this.opts.oauthLabel !== "") {
      oauth
        .setName(`Sign in with ${this.opts.oauthLabel}`)
        .setDesc(`The ${this.opts.oauthLabel} page opens in the browser: sign in as the chosen account there and allow access.`)
        .addButton((b) =>
          b
            .setButtonText(`Sign in with ${this.opts.oauthLabel}`)
            .setCta()
            .onClick(() => void this.run(() => this.opts.onOAuth(this.account), "Waiting for the browser…"))
        );
    } else {
      oauth.setName("Not available here").setDesc(this.opts.oauthNote ?? "This host has no browser sign-in in the plugin. Use an access token below.");
    }

    c.createEl("h4", { text: "With an access token" });
    let token = "";
    const tokenSetting = new Setting(c).setName("Token").setDesc(`A ${this.opts.tokenName}.`);
    tokenSetting.addText((t) => {
      t.inputEl.type = "password";
      t.inputEl.autocomplete = "off";
      t.setPlaceholder("paste the token").onChange((v) => (token = v.trim()));
    });
    const actions = new Setting(c);
    if (this.opts.tokenPage !== "") {
      actions.addButton((b) => b.setButtonText("Create a token…").onClick(() => this.opts.openUrl(this.opts.tokenPage)));
    }
    actions.addButton((b) =>
      b.setButtonText("Save the token").onClick(() => {
        if (token === "") return this.say("Paste the token first.");
        void this.run(() => this.opts.onToken(this.account, token), "Checking the token…");
      })
    );

    c.createEl("p", {
      cls: "setting-item-description",
      text: `The login is kept in ${this.opts.storeLabel}, and git takes it from there.`,
    });
    this.status = c.createEl("p");
  }

  private say(text: string): void {
    this.status?.setText(text);
  }

  private async run(action: () => Promise<string>, waiting: string): Promise<void> {
    if (this.busy) return;
    if (!validAccountName(this.account)) return this.say("Choose the account, or type its user name.");
    this.busy = true;
    this.say(waiting);
    try {
      const error = await action();
      if (error === "") this.close();
      else this.say(error);
    } finally {
      this.busy = false;
    }
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
