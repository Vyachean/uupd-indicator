# Uupd Activity Indicator

`uupd-indicator` is a passive GNOME Shell extension for systems using Universal Blue Update. **Bluefin with GNOME Shell 51** is the primary development and acceptance target. Other GNOME 51 systems with equivalent uupd integration are candidates; exact v6 real-host verification is still pending. See the [compatibility matrix](docs/compatibility.md) for verified evidence, prerequisites and limits. It reflects the existing `uupd.service` and `uupd.timer` state in the top bar; it does not manage updates, start updates, or block them.

Bluefin performs routine updates quietly in the background. The indicator gives users a small amount of context when that work may explain temporary system load, while keeping the automatic update workflow intact.

## Install (recommended)

Use [Extstream](https://github.com/Vyachean/extstream) 1.1.0 or newer in a supported GNOME 51 Wayland session. If you have the original extension UUID installed, follow the [migration instructions](#migration-from-the-original-uuid) first.

Install Extstream with Homebrew (skip this if already installed):

```bash
brew tap vyachean/extstream https://github.com/Vyachean/extstream
brew install vyachean/extstream/extstream
```

Alternatively, install the verified binary from [Extstream releases](https://github.com/Vyachean/extstream/releases). Check `extstream --version`; older versions use a different installation workflow.

Install the indicator:

```bash
extstream install https://github.com/Vyachean/uupd-indicator
```

Review the source and choose notification approval (`y`, recommended) or explicitly authorize automatic delivery (`a`). If already installed, review the adoption prompt instead. For a fresh install, log out and back in, then enable the indicator:

```bash
gnome-extensions enable uupd-indicator@vyachean.github.io
```

### Update

```bash
extstream update uupd-indicator@vyachean.github.io
```

GNOME applies verified pending updates at a later Shell startup. Extstream can also notify you of updates or deliver them automatically with explicit per-source authorization. If periodic setup fails, run `extstream setup`. Native delivery does not create a new rollback backup. Do not mix Extstream with manual installers for the same tracked extension. See the [Extstream user guide](https://github.com/Vyachean/extstream/blob/v1.1.0/docs/user-guide.md) for adoption, recovery and update settings. Actual Extstream installation of this extension on Bluefin has not yet been verified.

Without Extstream, use [manual installation](#manual-installation-without-extstream).

## What it shows

[Screencast](https://github.com/user-attachments/assets/bfa39984-85b9-4b1c-b3bd-faae13dd6f76)

![total bar](/screenshots/screenshot1.png)
![detail](/screenshots/screenshot2.png)
![on click](/screenshots/screenshot3.png)
![restart required](/screenshots/screenshot-reboot-required-indicator.png)

The default `Auto` mode hides the indicator while idle, shows a pulsing icon while uupd is running (regardless of timer configuration), shows a warning when the last run failed, and can show a restart-required icon when a staged deployment requires reboot. `Always` mode keeps a neutral idle icon visible when no higher-priority state applies. Preferences are available from the GNOME Extensions app or with:

```bash
gnome-extensions prefs uupd-indicator@vyachean.github.io
```

The extension reports only states it can observe. In v4, current and next-boot deployment versions are shown only when reported by the existing deployment probe. Disabling restart-required status hides the restart indicator and pending version, not the current OS version or its event-driven probe. The last successful run is the uupd main process's successful exit time, not the time an OS update was applied; the last observed successful exit is retained in GSettings across unit unloads and sessions. It remains unknown until a successful exit is observed. Optional system notifications are off by default and are deduplicated using observed event identities stored in GSettings. A confirmed restart requirement without a deployment identity can notify once per observed episode; unknown status never notifies. An exact pending identity stays deduplicated across reloads and boots. A confirmed clean state ends the episode, and a different comparable identity can notify. Incomparable or missing identities are conservatively deduplicated within one boot; a new boot or a confirmed change of comparable booted deployment identity allows a new ambiguous episode. Legacy deduplication records without boot context are conservatively associated with the first observed boot. If neither boot nor comparable booted deployment identity is available, ambiguous episodes require a confirmed clean state or a different comparable pending identity. Restart reminders use GNOME's normal non-transient system notifications, so they can remain in the notification center after the banner closes. GNOME notification policy, dismissal and retention limits still apply; dispatch does not guarantee a visible banner. The preferences window includes an explicit stable-release check (uses the system Soup 3 HTTP library, already provided by Fedora GNOME Shell) and a GitHub releases link; no network access is initiated unless the user presses Check or opens the link. No automatic installation. Always mode distinguishes unknown or unavailable uupd data from idle and explicitly disabled automatic updates. An independently confirmed restart requirement can still be displayed. It does not read the journal or claim exact phases, percentages, or package-level progress. Restart-required is derived from the read-only rpm-ostree system D-Bus `Deployments` property, with a timeout-bounded unprivileged `bootc status --json` fallback; unknown probe results do not produce a restart prompt. A root-only bootc command is unavailable for the current extension lifetime; other failures are retried on demand after five minutes. Deployment state is refreshed on enable, update completion, menu open, resume and relevant rpm-ostree `Deployments` changes, coalesced with at least five seconds between probe starts. External bootc-only changes may not be reflected until a refresh.

## Installation details

### Manual installation (without Extstream)

GitHub Releases is the only distribution channel, independently of EGO. **Choose a [published release](https://github.com/Vyachean/uupd-indicator/releases) first.** If there are only test releases, use the version-specific instructions on the release page; the stable commands below intentionally fail until a stable release exists. A prerelease is not automatically selected or installed. Open Terminal in your GNOME session and copy each command block separately.

**1. Download the installer (nothing is executed):**

```bash
curl -q -fLsS --proto '=https' --proto-redir '=https' --max-time 60 -o "$HOME/uupd-indicator-update.sh.download" https://github.com/Vyachean/uupd-indicator/releases/latest/download/uupd-indicator-update.sh && mv -- "$HOME/uupd-indicator-update.sh.download" "$HOME/uupd-indicator-update.sh"
```

Only continue if the download succeeded. [View the installer source](https://github.com/Vyachean/uupd-indicator/blob/main/uupd-indicator-update.sh) or open the downloaded file in a text editor to review it before running it.

**2. Install:**

```bash
bash "$HOME/uupd-indicator-update.sh" install
```

**3. Enable:** Log out and back in, then run:

```bash
gnome-extensions enable uupd-indicator@vyachean.github.io
```

#### Manual updates

Copy this command to install the newest compatible stable release:

```bash
bash "$HOME/uupd-indicator-update.sh" update
```

Log out and back in after a successful update. Your existing enabled/disabled state and preferences are retained. The same saved script can check, roll back or uninstall the extension. If the installed files need repair, use `bash "$HOME/uupd-indicator-update.sh" update --reinstall`. Download a fresh copy using step 1 to update the installer itself. For v5 and later, use the current helper before running a repair; older helpers overwrite the rollback copy during same-version reinstall.

If you are migrating from the old UUID, follow the [migration instructions](https://github.com/Vyachean/uupd-indicator#migration-from-the-original-uuid) first. These commands require a published stable release. For an explicitly selected test release, open its [GitHub release page](https://github.com/Vyachean/uupd-indicator/releases) and copy its version-specific download and install commands. A downloaded helper also supports `install --tag v3`, `update --tag v3` and `check --tag v3` (replace v3 with the selected published tag). Prereleases are never selected by the default update command.

The [Layout-aware App Search](https://github.com/Vyachean/gnome-extension-transcode-searchapp) independent distribution is designed to use the same explicit installer commands: `install`, `check`, `update`, `rollback`, `uninstall`, and `recover`. Each project publishes its own inspectable helper, archive and manifest; the helpers do not update themselves or the other extension. Uupd Indicator retains its integer version tags (`vN`).

Both Extstream and the standalone helper use [GitHub Releases](https://github.com/Vyachean/uupd-indicator/releases). GNOME's EGO updater does not manage this extension. Prereleases require successful CI. Stable promotion requires maintainer review, successful CI and packaged runtime checks of the exact candidate, and explicit approval of its published ZIP digest. Record available Bluefin host evidence and unobserved scenarios in #15; natural update events and resource measurements are not mandatory release gates.

**Standalone helper requirements:** compatible GNOME Shell, `gnome-extensions`, Bash, `jq`, `flock`, `unzip`, `sha256sum`, `glib-compile-schemas`, standard GNU coreutils and `curl` (online operations only). For this standalone helper, no root access, Python, Node.js, compiled updater, or source checkout is needed. The helper is an inspectable text script; download it before executing, never pipe remote content to a shell.

Other operations (assuming the helper was saved in your home directory as above):

```bash
bash "$HOME/uupd-indicator-update.sh" check
```

```bash
bash "$HOME/uupd-indicator-update.sh" rollback
```

```bash
bash "$HOME/uupd-indicator-update.sh" uninstall
```

These are explicit user commands, not background jobs. Update and rollback require logout/login to load the new JavaScript. A network, integrity, or compatibility failure must not replace the installed version. The helper retains one previous working copy; same-version repair with the v5 or newer helper preserves that copy. Uninstall retains settings and rollback data. If the installer reports an interrupted transaction, restore the previous files and enabled state before retrying:

```bash
bash "$HOME/uupd-indicator-update.sh" recover
```

Do not delete the saved transaction directory until recovery succeeds.

For offline installation, download the extension ZIP and `release.json` or `SHA256SUMS` from the same release, then provide the published SHA-256 to the helper:

```bash
bash "$HOME/uupd-indicator-update.sh" install --zip ./uupd-indicator.shell-extension.zip --sha256 YOUR_PUBLISHED_SHA256
```

Replace the placeholder with the actual 64-character checksum. Alternatively, verify the ZIP against the release checksum and use the standard GNOME installer:

```bash
gnome-extensions install ./uupd-indicator.shell-extension.zip
```

For an existing installation, use the helper for rollback and enabled-state preservation, or disable the extension and use `gnome-extensions install --force` followed by logout/login and restore the previous enabled state manually. Do not disable GNOME compatibility checks.

See [independent release process](docs/independent-release.md) for the trust model and publication requirements.

## Migration from the original UUID

The independent fork now uses `uupd-indicator@vyachean.github.io`. The previous UUID `uupd-indicator@projectbluefin.io` belongs to the original project namespace and cannot be upgraded in place. In an existing GNOME session, disable the old extension first:

```bash
gnome-extensions disable uupd-indicator@projectbluefin.io
```

Log out and back in before installing or enabling the new UUID (GNOME may keep the old JavaScript/GObject types loaded until logout). Install using the release or development workflow documented here. The GSettings schema ID and path remain unchanged, so existing saved preferences are retained. Verify that the new extension works before optionally uninstalling the old user extension with `gnome-extensions uninstall uupd-indicator@projectbluefin.io`. Do not enable both copies. To roll back, disable the new extension, log out and back in, then re-enable the old copy if still installed. This is a one-time manual migration; subsequent updates use the new UUID.

## Source installation and development updates

For development, use GNOME 51, Node.js 22.13+, npm, just, GJS, Python 3 and the installation requirements above. CI and release builds use the maintained Fedora 45 Node.js/npm packages, record their actual versions, and install locked JavaScript dependencies with `npm ci`. Exact Node.js/npm patch versions are deliberately not pinned so supported security updates can flow through. This provides locked dependencies and repeatable checks, not byte-identical builds. The source workflow packages the extension, then delegates local installation, update and uninstall to the same release helper. Run as your desktop user.

```bash
git clone https://github.com/Vyachean/uupd-indicator.git
cd uupd-indicator
npm ci
just install
```

To update a development checkout:

```bash
cd uupd-indicator
git pull
npm ci
just update
```

`just update` rebuilds and refreshes the installed extension files, retaining the enabled state and using the same rollback path as a release install. After a new install, log out and back in, then run `just enable`. It does not update the operating system. To remove the installed copy while keeping the checkout, run `just uninstall`.

## Install a verified CI build

The required CI workflow uploads an artifact named `uupd-indicator-gnome51-shell-extension`. The downloaded GitHub artifact is an **outer ZIP wrapper**; inside it is the actual GNOME extension archive, `uupd-indicator@vyachean.github.io.shell-extension.zip`, uploaded from `build-artifacts/`. GNOME's installer needs the inner `*.shell-extension.zip`, which has `metadata.json` at its root. Extract the outer wrapper, then pass the inner archive to `gnome-extensions`. Do not extract the inner extension archive. This route needs no Node.js, npm, or source checkout on the Bluefin host.

When downloading from the browser, extract the downloaded artifact ZIP into a folder with your file manager's Extract action or with `unzip`:

```bash
unzip ./uupd-indicator-gnome51-shell-extension.zip -d ./uupd-ci
```

With GitHub CLI, `gh run download` extracts the outer wrapper for you. This command prompts for the ID of the successful workflow run you selected:

```bash
read -rp "Successful workflow run ID: " RUN_ID
gh run download "$RUN_ID" \
  --repo Vyachean/uupd-indicator \
  --name uupd-indicator-gnome51-shell-extension \
  --dir ./uupd-ci
```

First install:

```bash
gnome-extensions install ./uupd-ci/uupd-indicator@vyachean.github.io.shell-extension.zip
gnome-extensions enable uupd-indicator@vyachean.github.io
```

Update an existing install from a newer verified archive:

```bash
gnome-extensions install --force ./uupd-ci/uupd-indicator@vyachean.github.io.shell-extension.zip
gnome-extensions enable uupd-indicator@vyachean.github.io
```

If GNOME Shell does not load the installed files immediately, log out and back in. CI archive verification covers the package structure; the Bluefin GNOME Shell 51 host check remains pending until a real host acceptance run is recorded.

If `gnome-extensions install` reports that `metadata.json` is missing, the outer GitHub artifact ZIP was passed to it. Extract that wrapper and install the inner `uupd-indicator@vyachean.github.io.shell-extension.zip` shown above.

## Development and verification

The extension is written in strict TypeScript in `src/` and built for GNOME's GJS runtime. The build emits JavaScript into `dist/uupd-indicator@vyachean.github.io`; that generated tree is what packaging and installation use. The extension owns a plain state store. The systemd and deployment backends publish independent observations, native GSettings supplies preferences, and pure state derivation drives the indicator. The systemd adapter refreshes only the affected unit for unit-specific events; startup, global unit-file changes and recovery refresh both.

```bash
npm ci
npm run build
npm run typecheck
npm run lint
just package
```

The Node.js build driver is also strict TypeScript (`scripts/build-extension.ts`), executed with native type stripping. Its separate TypeScript configuration keeps Node types out of the GJS extension. `npm run lint` runs Oxlint with type-aware TypeScript rules enabled through `oxlint-tsgolint` for the extension, build driver and migrated tests; `npm run typecheck` separately checks their TypeScript projects. `npm run build:tests` emits test modules into the ignored `test-artifacts/` directory and links their source imports to the already staged extension; GJS runs the compiled tests against the same production modules used for packaging. Test artifacts are not included in the extension ZIP.

The packaged-extension smoke tests run under `gnome-shell-test-tool` with isolated XDG directories and private D-Bus buses. The main smoke supplies controlled provider snapshots and checks startup/registration, `Auto`/`Always` state priority, popup rows, dismissal, animation behavior against Shell animation and reduced-motion settings, and cleanup after disable/re-enable. A separate preferences smoke opens and closes the GTK/Adwaita window and checks actual isolated GSettings changes across extension reload. Lifecycle smoke tests cancellation of an in-flight mock systemd subscription, collection of owned objects and five synthetic pulse cycles. These tests do not query real systemd units, exercise GTK controls directly or verify settings persistence on a real host. Unit tests exercise native GSettings on an isolated memory backend. Check CI for results for the current revision; the container tests are diagnostic coverage only. **Real Bluefin GNOME Shell 51 verification remains pending and unverified** until evidence from a real host session is recorded. See [GNOME 51 verification](docs/gnome51-verification.md) for the acceptance procedure and limits of each check.

For porting and review guidance, see the [GNOME Shell 51 extension upgrade guide](https://gjs.guide/extensions/upgrading/gnome-shell-51.html), [EGO review guidelines](https://gjs.guide/extensions/review-guidelines/review-guidelines.html), and [GNOME extension best practices](https://gjs.guide/extensions/review-guidelines/best-practices.html). These are engineering references; EGO publication or approval is not a release requirement.

Useful helpers:

```bash
just status
just logs
just uninstall
```

## License and credits

GPLv3; see [LICENSE](LICENSE) and [NOTICE](NOTICE) for attribution and source references. See [independent release process](docs/independent-release.md) for release and maintainer requirements.

Contributions are welcome through issues and pull requests.
