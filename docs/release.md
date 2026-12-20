# Release engineering

## One source of truth, three install paths

Edit `manifest.json` and `styles.css` at the repository root. The build copies both and the new `main.js` into `native-git-bridge/` for manual installation. CI compares these files with the committed copies before the optional GitHub OAuth build. BRAT and the community directory receive the GitHub release assets.

The Termux scripts live in `native-git-bridge/termux/` and are edited there: they are **not** build output and there is no second copy. That is deliberate: it is the folder users copy into their vault, so a device that has the plugin already has everything needed to install or update the runner with no network at all. The release workflow attaches the three files from that folder, so the asset names on a release are unchanged.

`package-lock.json` is committed so `npm ci` pins the toolchain: without it, an esbuild patch release would change `main.js` bytes and turn the CI freshness check into noise.

## Version fields (all must move together)

| File | Field | Consumer |
|------|-------|----------|
| `manifest.json`<br>(root; synced to `native-git-bridge/` by the build) | `version` | Obsidian (must equal the release tag) |
| `package.json` | `version` | npm and the build |
| `package-lock.json` | `version` and `packages[""].version` | reproducible installation and the build |
| `versions.json` | new <br>`"x.y.z": "minAppVersion"`<br> entry | Obsidian update mechanism (the build fails if the manifest version is missing here) |
| `native-git-bridge/termux/native-git-bridge-runner.sh` | `RUNNER_VERSION` | handshake (bump only when the runner changes) |
| `src/constants.ts` | `RUNNER_MIN_VERSION` | handshake (bump **only** when the plugin cannot work with the older runner) |
| `companion/app/build.gradle.kts` | (none) | derived automatically from the root `manifest.json` (`versionName` = release version, `versionCode` = major×10000 + minor×100 + patch); nothing to bump by hand |

The build checks the package and lockfile versions against the manifest and verifies the matching `minAppVersion` in `versions.json`.

The two handshake numbers move for different reasons, and confusing them is how everyone is forced to reinstall for nothing. `RUNNER_VERSION` goes up whenever the runner script changes at all, because a number is never reused and the developer's own device may already carry that one. `RUNNER_MIN_VERSION` goes up only when the plugin genuinely cannot work with the older runner: a new argument an old runner would reject, or a changed result it cannot read. A runner that only changes how it does something it already did leaves the minimum alone.

A brand new action needs neither: name it in `ACTION_MIN_RUNNER` instead, and the plugin refuses that one action on an older runner with a message naming the version, while everything else keeps working.

## Cutting a release

1. Update the version fields and the runner table in [protocol.md](protocol.md). Check the platform descriptions and the test counts in [submission.md](submission.md).
2. Run `npm ci`, `npm test` and `npm run test:e2e` on Linux. Run `npm run build` with a fresh build stamp. Include the root files and the copies in `native-git-bridge/` in the release commit.
3. Push the release commit and tag it with the exact manifest version, such as `0.7.0`. The release workflow builds the companion with Gradle 8.7 and JDK 17 and checks the APK signature and version.
4. Review the draft release. Check the plugin assets, the three Termux scripts and the signed APK. Test the Android upgrade and the runner before publishing.

## Publishing to the community directory (one-time)

The current process goes through the directory itself, not a PR:

1. Publish the draft GitHub release the workflow created (a draft does not count; the tag must equal the root `manifest.json` version, no `v` prefix, with `main.js`, `manifest.json`, `styles.css` as binary assets. The release workflow already attaches them).
2. Sign in at <https://community.obsidian.md> with an Obsidian account, link the GitHub account that owns this repository.
3. Plugins → **New plugin** → enter the repository URL → agree to the developer policies → Submit.
4. The automated review reads `manifest.json` from HEAD of the default branch and lists anything to fix; address feedback by pushing fixes and cutting a new release with an incremented version.

After acceptance, users install from within Obsidian and receive every new GitHub release automatically; no resubmission needed.

Describe Android’s Termux and companion requirements separately from desktop Git in the listing.

## GitHub sign-in through the browser

The release workflow first verifies a build without OAuth credentials. If the repository secret `NGB_GITHUB_OAUTH_SECRET` is set, the workflow rebuilds `main.js` with the same stamp and the client credential for the app in `src/desktop/oauth.ts`. It then attests and publishes that bundle in the draft. Without the secret, GitHub users can use existing Git credentials or an access token.

The client credential is visible to anyone who downloads the release. Treat the desktop app as a public OAuth client. It uses PKCE and a loopback redirect. User tokens are acquired at sign-in and passed to Git’s credential helper. Never put a personal token in the build variable. See [GitHub’s guidance for public clients](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/best-practices-for-creating-an-oauth-app#secure-your-apps-credentials).

## Companion APK signing

With signing enabled, the release contains `git-bridge-companion-<version>.apk`. Without it the workflow produces `git-bridge-companion-<version>-DEBUG-SIGNATURE.apk` with a temporary debug key. Android requires the same signing key to update an existing installation.

1. Create a keystore once, locally: `keytool -genkeypair -v -keystore ngb-release.jks -alias ngb -keyalg RSA -keysize 2048 -validity 10000`
2. Add repository **secrets**: `NGB_KEYSTORE_BASE64` (`base64 -w0 ngb-release.jks`), `NGB_KEYSTORE_PASSWORD`, `NGB_KEY_ALIAS`, `NGB_KEY_PASSWORD`.
3. Add repository **variable** `NGB_HAS_KEYSTORE=true` (gates the signing step, so forks without secrets do not fail).

Rejected alternative, the Termux approach: Termux signs its GitHub builds with a PUBLIC test key committed to the repository (`testkey_untrusted.jks`), which makes all GitHub builds update-compatible without secrets, at the price that anyone can forge an installable "update" (their README warns about this loudly). For the companion this trade-off is unacceptable: it holds the RUN_COMMAND permission, so a forged update would mean command execution inside the user's Termux. A private keystore costs five minutes and closes this.

Keep the keystore private and back it up: Android updates install only when the new APK is signed with the same key as the installed one. Personal devices that already run the debug APK must uninstall it before switching to the signed one (different signature). This is standard Android behaviour, not a bridge limitation.

## Reproducing a committed build

Run this check in a clean checkout. Use the existing stamp only for verification.

```sh
npm ci
NGB_BUILD_STAMP="$(sed -n 's/^Build: //p' main.js | head -n 1)" npm run build
git diff --exit-code -- main.js manifest.json styles.css versions.json native-git-bridge/
```

Keep LF line endings on all three Termux scripts. Check `RUNNER_SHIPPED_VERSION` against `RUNNER_VERSION` and confirm the oldest supported runner before raising `RUNNER_MIN_VERSION`.

## What CI cannot verify

There is no Android device or emulator in CI. The workflows prove that the APKs build and that the plugin passes its suites on Linux; RUN_COMMAND forwarding, storage permissions, and the Termux round trip can only be verified on a device (the companion's setup checklist exists for exactly that).
