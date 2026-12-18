# Uupd Activity Indicator

`uupd-indicator` is a passive GNOME Shell extension for systems using Universal Blue Update. **Bluefin with GNOME Shell 51** is the primary development and acceptance target. Other GNOME 51 systems with equivalent uupd integration are candidates; exact v6 real-host verification is still pending. See the [compatibility matrix](docs/compatibility.md) for verified evidence, prerequisites and limits. It reflects the existing `uupd.service` and `uupd.timer` state in the top bar; it does not manage updates, start updates, or block them.

Bluefin performs routine updates quietly in the background. The indicator gives users a small amount of context when that work may explain temporary system load, while keeping the automatic update workflow intact.

## Install with Extstream

[Extstream](https://github.com/Vyachean/extstream) is the recommended way to install and update this extension from GitHub Releases. Use Extstream 1.1.3 or newer in a supported GNOME 51 Wayland session. No root access is required. If you have the original extension UUID installed, follow the [migration instructions](#migration-from-the-original-uuid) first.

Install Extstream (skip if already installed):

```bash
brew tap vyachean/extstream https://github.com/Vyachean/extstream
brew install vyachean/extstream/extstream
extstream --version
```

Without Homebrew, follow [Extstream's verified archive installation instructions](https://github.com/Vyachean/extstream/blob/v1.1.3/README.md#without-homebrew).

Install the latest compatible stable release, or adopt an existing independent-UUID installation:

```bash
extstream install https://github.com/Vyachean/uupd-indicator
```

Review the source and verified release. For a new installation, choose notifications (`y`, recommended) or explicitly authorize automatic delivery (`a`), then approve periodic checks if desired. For an existing installation, review the adoption prompt: keep the current files (`y`) or queue the verified release (`r`) when eligible. Keeping files does not verify their provenance or authorize automatic delivery. After a fresh install, log out and back in, then enable the extension:

```bash
gnome-extensions enable uupd-indicator@vyachean.github.io
```

### Updates

Extstream manages extension updates independently of uupd and OS updates. The indicator itself does not install updates.

```bash
extstream update uupd-indicator@vyachean.github.io
```

GNOME applies queued updates at a later supported Shell startup, usually after logout/login. Queuing is not installation and does not create a new rollback backup. Manual updates work without periodic checks. To inspect scheduling or enable it after resolving a setup problem, use `extstream status` or `extstream resume`. Change update authorization with `extstream mode uupd-indicator@vyachean.github.io notify` or `extstream mode uupd-indicator@vyachean.github.io auto`; automatic delivery requires a verified baseline and explicit authorization.

For adoption, troubleshooting, rollback and stopping tracking, see the [Extstream user guide](https://github.com/Vyachean/extstream/blob/v1.1.3/docs/user-guide.md). Do not mix Extstream with manual installers for the same UUID. The actual Extstream installation of this extension on Bluefin has not yet been verified. For a specific prerelease or offline recovery, see [standalone installation](#manual-installation-without-extstream).

## What it shows

[Screencast](https://github.com/user-attachments/assets/bfa39984-85b9-4b1c-b3bd-faae13dd6f76)

![Indicator in the top panel](/screenshots/screenshot1.png)
![Indicator details popup](/screenshots/screenshot2.png)
![Indicator popup in context](/screenshots/screenshot3.png)
![Restart required indicator](/screenshots/screenshot-reboot-required-indicator.png)

The default `Auto` mode hides the indicator while idle, shows a pulsing icon while uupd is running (regardless of timer configuration), shows a warning when the last run failed, and can show a restart-required icon when a staged deployment requires reboot. `Always` mode keeps a neutral idle icon visible when no higher-priority state applies. Preferences are available from the GNOME Extensions app or with:

```bash
gnome-extensions prefs uupd-indicator@vyachean.github.io
```

The extension reports only states it can observe. In v4, current and next-boot deployment versions are shown only when reported by the existing deployment probe. Disabling restart-required status hides the restart indicator and pending version, not the current OS version or its event-driven probe. The last successful run is the uupd main process's successful exit time, not the time an OS update was applied; the last observed successful exit is retained in GSettings across unit unloads and sessions. It remains unknown until a successful exit is observed. Optional system notifications are off by default and are deduplicated using observed event identities stored in GSettings. A confirmed restart requirement without a deployment identity can notify once per observed episode; unknown status never notifies. An exact pending identity stays deduplicated across reloads and boots. A confirmed clean state ends the episode, and a different comparable identity can notify. Incomparable or missing identities are conservatively deduplicated within one boot; a new boot or a confirmed change of comparable booted deployment identity allows a new ambiguous episode. Legacy deduplication records without boot context are conservatively associated with the first observed boot. If neither boot nor comparable booted deployment identity is available, ambiguous episodes require a confirmed clean state or a different comparable pending identity. Restart reminders use GNOME's normal non-transient system notifications, so they can remain in the notification center after the banner closes. GNOME notification policy, dismissal and retention limits still apply; dispatch does not guarantee a visible banner. The preferences window still offers an optional manual stable-release check and a GitHub releases link; neither installs updates. Use Extstream for update delivery. The extension itself makes no automatic release-related network requests. Always mode distinguishes unknown or unavailable uupd data from idle and explicitly disabled automatic updates. An independently confirmed restart requirement can still be displayed. It does not read the journal or claim exact phases, percentages, or package-level progress. Restart-required is derived from the read-only rpm-ostree system D-Bus `Deployments` property, with a timeout-bounded unprivileged `bootc status --json` fallback; unknown probe results do not produce a restart prompt. A root-only bootc command is unavailable for the current extension lifetime; other failures are retried on demand after five minutes. Deployment state is refreshed on enable, update completion, menu open, resume and relevant rpm-ostree `Deployments` changes, coalesced with at least five seconds between probe starts. External bootc-only changes may not be reflected until a refresh.

## Installation details

### Manual installation (without Extstream)

For offline installation, a specific prerelease, or standalone recovery, see [standalone installation and recovery](docs/standalone-installation.md). Do not use another installer on an Extstream-managed copy. Source and CI builds are development/testing workflows, not the normal update path.

See [independent release process](docs/independent-release.md) for release verification and publication requirements.

## Migration from the original UUID

The independent fork now uses `uupd-indicator@vyachean.github.io`. The previous UUID `uupd-indicator@projectbluefin.io` belongs to the original project namespace and cannot be upgraded in place. In an existing GNOME session, disable the old extension first:

```bash
gnome-extensions disable uupd-indicator@projectbluefin.io
```

Log out and back in before installing or enabling the new UUID (GNOME may keep the old JavaScript/GObject types loaded until logout). Install using the [Extstream workflow](#install-with-extstream), or the development workflow when testing. The GSettings schema ID and path remain unchanged, so existing saved preferences are retained. Verify that the new extension works before optionally uninstalling the old user extension with `gnome-extensions uninstall uupd-indicator@projectbluefin.io`. Do not enable both copies. To roll back, disable the new extension, log out and back in, then re-enable the old copy if still installed. This is a one-time manual migration; subsequent updates use the new UUID.

## Source installation and development updates

For development, use GNOME 51, Node.js 22.13+, npm, just, GJS, Python 3 and the [standalone helper requirements](docs/standalone-installation.md). Do not run source installation against an Extstream-managed copy. CI and release builds use the maintained Fedora 45 Node.js/npm packages, record their actual versions, and install locked JavaScript dependencies with `npm ci`. Exact Node.js/npm patch versions are deliberately not pinned so supported security updates can flow through. This provides locked dependencies and repeatable checks, not byte-identical builds. The source workflow packages the extension, then delegates local installation, update and uninstall to the same release helper. Run as your desktop user.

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

This testing workflow is not the stable release update path. Do not overwrite an Extstream-managed installation with a CI archive.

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

The packaged-extension smoke tests run under `gnome-shell-test-tool` with isolated XDG directories and private D-Bus buses. The main smoke supplies controlled provider snapshots and checks startup/registration, `Auto`/`Always` state priority, popup rows, dismissal, animation behavior against Shell animation and reduced-motion settings, and cleanup after disable/re-enable. A separate preferences smoke opens and closes the GTK/Adwaita window and checks actual isolated GSettings changes across extension reload. Lifecycle smoke tests cancellation of an in-flight mock systemd subscription, collection of owned objects and five synthetic pulse cycles. These tests do not query real systemd units, exercise GTK controls directly or verify settings persistence on a real host. Unit tests exercise native GSettings on an isolated memory backend. Check CI for results for the current revision; the container tests are diagnostic coverage only. **Real Bluefin GNOME Shell 51 verification remains pending and unverified** until evidence from a real host session is recorded.

Run `just screenshots` to capture rendered UI from the isolated GNOME Shell fixture. It preserves seven tightly bounded technical captures and also produces wider documentation candidates: the full top panel with a small desktop strip, contextual popup views, and the complete preferences window with a modest desktop margin. The fixture pins Adwaita dark styling, a solid background, UTC, 1× GTK scale, and disabled animation; it checks expected popup rows and symbolic icons, then validates geometry, visible image content, and repeatability across two independent runs. Local output is written to `screenshot-artifacts/`, including reviewable images in `screenshot-artifacts/documentation/`; CI uploads PNGs and its capture log. Successful captures on trusted `main` runs stage validated candidates on `automation/documentation-screenshots-candidates`; a manager reviews and publishes them using the existing GitHub integration. The preferences image remains a review candidate and is not part of the README publication mapping. Captures are synthetic UI demonstrations driven by fixture state, not Bluefin host results. See [screenshot candidate publication](docs/documentation-screenshots.md) for exact steps and [GNOME 51 verification](docs/gnome51-verification.md) for real-host acceptance requirements.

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
