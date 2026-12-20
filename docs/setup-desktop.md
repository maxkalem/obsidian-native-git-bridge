# Setup guide (macOS, Windows, Linux)

On a computer the plugin runs the git that is already installed. There is nothing to pair and no Termux. The one thing a computer may lack is a login for the remote, and that is done from the plugin with one button.

## Signing in to the remote

1. Do anything that talks to the remote (Pull, Push, Sync, Fetch). When the computer has no login for it, the window says "No login for this remote was found on this computer" and has a **Sign in…** button. The same window opens from the command palette: **Native Git Bridge: Sign in to the remote**.
2. **Account**: the list starts with the account the repository asks for (the name in the remote's address or in the repository's settings), then the owner in the repository's path (`github.com/<owner>/…`), then the accounts this computer is already signed in with. Pick one, or **Another account…** and type the user name.
3. Then one of the two:
   - **Sign in with GitHub** (or GitLab): the host's page opens in the browser. Sign in there as the chosen account and allow access. The browser comes back to the plugin by itself.
   - **With an access token**: **Create a token…** opens the host's page that makes one (on GitHub a classic token with the `repo` scope), paste it into **Token** and press **Save the token**.
4. The plugin hands the login to git, which keeps it in the system's login store: the macOS keychain, Windows Credential Manager or the desktop keyring. The plugin checks it with the remote at once. If the remote refuses it, nothing is kept and the previous account is back; if it accepts, the fetch runs and every later command finds the login by itself, also after a restart.

## What a Mac may need first

- **The Xcode license.** When Xcode is installed but its license was never accepted, `git` in Terminal (`/usr/bin/git`) stops with "You have not agreed to the Xcode and Apple SDKs license". The plugin does not use that git: it takes the Command Line Tools' git (`/Library/Developer/CommandLineTools/usr/bin/git`) or another one it finds, so nothing needs accepting for the plugin.
- **A git that reaches the keychain.** The Command Line Tools' git has the keychain helper (`git-credential-osxkeychain`); Sourcetree's own git does not. When the plugin's git has none, it uses the Command Line Tools' helper by its full path. When no git on the Mac has one, **Sign in…** says so and offers **Install…**, which opens Apple's own installer for the command line developer tools; when it finishes, press **Sign in…** again.
- **Nothing else.** No Homebrew, GitHub CLI or Git Credential Manager is needed. A sign-in kept by Sourcetree, Fork or GitHub Desktop stays inside that program and cannot be used by others, so the plugin asks once for its own.

## When the browser sign-in is not offered

Browser sign-in is available for GitLab and for GitHub when the build includes the GitHub OAuth client credential. A manual installation from the repository uses an existing Git login or an access token for GitHub. For other hosts, use an access token or configure Git directly.
