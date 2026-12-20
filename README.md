# Native Git Bridge

Review changes, commit offline, and sync your Obsidian vault with native Git on Android and desktop. Sparse checkout lets you keep just the folders you need on your phone.

- **Android** needs [Termux and Git Bridge Companion](https://github.com/maxkalem/obsidian-native-git-bridge/blob/main/docs/setup.md).
- **Windows, macOS and Linux** use [Git installed on your computer](https://github.com/maxkalem/obsidian-native-git-bridge/blob/main/docs/setup-desktop.md).

## What you can do

- **Review changes.** See which notes changed in the file explorer. Compare revisions side by side and stage individual lines, whole files or folders.
- **Recover an edit.** Browse a note’s history and restore a block of text or the entire file.
- **Sync on your schedule.** Commit while offline and push when you reconnect. Run sync from the command palette or set it to run automatically.
- **Resolve conflicts.** Compare both versions and choose which changes to keep, one block at a time.
- **Manage repositories.** Create, switch and merge branches, work with submodules, or open a vault inside a larger repository.

## Get started

In Obsidian, open **Settings → Community plugins → Browse**. Search for **Native Git Bridge**, then select **Install** and **Enable**. Requires Obsidian 1.13.4 or later. iOS is unsupported.

### Desktop

1. Install [Git](https://git-scm.com/downloads) if you don’t already have it.
2. Open your vault. Use its existing repository, create one or clone a remote into the vault.
3. If Git asks for credentials, run **Native Git Bridge: Sign in to the remote** from the command palette.

[Desktop setup and sign-in](https://github.com/maxkalem/obsidian-native-git-bridge/blob/main/docs/setup-desktop.md)

### Android

1. Keep your vault in shared storage. Install [Termux from F-Droid](https://f-droid.org/packages/com.termux/) and open it once.
2. Install the **Git Bridge Companion** APK from the [release matching your plugin version](https://github.com/maxkalem/obsidian-native-git-bridge/releases). Open it and grant permission to run commands in Termux.
3. In the plugin settings, tap **Copy command & open Termux**. Paste and run the command. It installs the matching Git runner and pairs your vault.
4. Return to Obsidian and run **Native Git Bridge: Status** to check the connection.

[Android setup guide](https://github.com/maxkalem/obsidian-native-git-bridge/blob/main/docs/setup.md) · [Troubleshooting](https://github.com/maxkalem/obsidian-native-git-bridge/blob/main/docs/troubleshooting.md)

## Your first commit

Run **Native Git Bridge: Open status panel** from the command palette. Open a changed note to review its diff, stage the lines you want to keep together, then choose **Commit**. Use **Push** to send your commits to the remote.

### Keeping a large vault on your phone

For example, you can keep `Notes/` on both devices and leave `Archive/` on your computer. Exclude `Archive/` with sparse checkout on Android and check **Protected paths** in the plugin settings. Git skips that folder when staging through the plugin. If a protected path appears as changed, the plugin blocks commits and pushes until you resolve it.

## Updates and manual installation

Obsidian updates the plugin. On Android, update the Termux runner and companion separately when prompted. See the [update guide](https://github.com/maxkalem/obsidian-native-git-bridge/blob/main/docs/update.md).

For a manual install, copy the [`native-git-bridge` folder](https://github.com/maxkalem/obsidian-native-git-bridge/tree/main/native-git-bridge) into `<vault>/.obsidian/plugins/`, restart Obsidian and enable the plugin. The folder includes the Termux scripts. On Android, you can run the bundled installer from Termux after replacing `<vault>` with the full path to your vault.

```sh
bash "<vault>/.obsidian/plugins/native-git-bridge/termux/bootstrap.sh" "<vault>"
```

## What this plugin accesses

- Git connects to the remotes you configure during manual or scheduled operations. The plugin sends no telemetry.
- On Android, the companion starts a short-lived runner in Termux. Requests and results pass through the plugin’s `runtime/` folder. Git credentials stay in Termux.
- On desktop, the plugin runs local Git and can read and write files in the selected repository, including files outside the vault. Browser sign-in contacts GitHub or GitLab and briefly listens on `127.0.0.1` for the callback. The plugin passes the token to Git’s credential helper.
- A repository that tracks `.obsidian/` can replace plugins and settings during a clone, pull or sync. Only use repositories you trust. Restart Obsidian after cloning a vault that includes settings. If the installed build changes, the plugin offers to reload. Automatic reload is optional.

## Help and development

[Known limitations](https://github.com/maxkalem/obsidian-native-git-bridge/blob/main/docs/limitations.md) · [Report an issue](https://github.com/maxkalem/obsidian-native-git-bridge/issues) · [Documentation](https://github.com/maxkalem/obsidian-native-git-bridge/tree/main/docs) · [Release guide](https://github.com/maxkalem/obsidian-native-git-bridge/blob/main/docs/release.md)

```sh
npm ci
npm test
npm run test:e2e  # Linux, Bash, Git and jq
npm run build
```

## License

Copyright © 2026 maxkalem. Licensed under [GPL-3.0-only](https://github.com/maxkalem/obsidian-native-git-bridge/blob/main/LICENSE).

The diff styles are adapted from [diff2html](https://github.com/rtfpessoa/diff2html). Its MIT license notice is included in `styles.css`.
