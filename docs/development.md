# Development and testing

## Source installation and development updates

For development, use GNOME 51, Node.js 22.13+, npm, just, GJS, Python 3 and the [standalone helper requirements](standalone-installation.md). Do not run source installation against an Extstream-managed copy. CI and release builds use the maintained Fedora 45 Node.js/npm packages, record their actual versions, and install locked JavaScript dependencies with `npm ci`. Exact Node.js/npm patch versions are deliberately not pinned so supported security updates can flow through. This provides locked dependencies and repeatable checks, not byte-identical builds. The source workflow packages the extension, then delegates local installation, update and uninstall to the same release helper. Run as your desktop user.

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

If GNOME Shell does not load the installed files immediately, log out and back in. CI archive verification covers the package structure; real-host results are documented in the [compatibility matrix](compatibility.md).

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

The packaged-extension smoke tests run under `gnome-shell-test-tool` with isolated XDG directories and private D-Bus buses. The main smoke supplies controlled provider snapshots and checks startup/registration, `Auto`/`Always` state priority, popup rows, dismissal, animation behavior against Shell animation and reduced-motion settings, and cleanup after disable/re-enable. A separate preferences smoke opens and closes the GTK/Adwaita window and checks actual isolated GSettings changes across extension reload. Lifecycle smoke tests cancellation of an in-flight mock systemd subscription, collection of owned objects and five synthetic pulse cycles. These tests do not query real systemd units, exercise GTK controls directly or verify settings persistence on a real host. Unit tests exercise native GSettings on an isolated memory backend. Check CI for results for the current revision; the container tests are diagnostic coverage only. Real-host evidence and its limits are documented in the [compatibility matrix](compatibility.md).

Run `just screenshots` to capture rendered UI from the isolated GNOME Shell fixture. It preserves seven tightly bounded technical captures and also produces wider documentation candidates: the full top panel with a small desktop strip, contextual popup views, and the complete preferences window with a modest desktop margin. The fixture pins Adwaita dark styling, a solid background, UTC, 1× GTK scale, and disabled animation; it checks expected popup rows and symbolic icons, then validates geometry, visible image content, and repeatability across two independent runs. Local output is written to `screenshot-artifacts/`, including reviewable images in `screenshot-artifacts/documentation/`; CI uploads PNGs and its capture log. Successful captures on trusted `main` runs stage validated candidates on `automation/documentation-screenshots-candidates`; a manager reviews and publishes them using the existing GitHub integration. The preferences image remains a review candidate and is not part of the README publication mapping. Captures are synthetic UI demonstrations driven by fixture state, not Bluefin host results. See [screenshot candidate publication](documentation-screenshots.md) for exact steps and [GNOME 51 verification](gnome51-verification.md) for real-host acceptance requirements.

For porting and review guidance, see the [GNOME Shell 51 extension upgrade guide](https://gjs.guide/extensions/upgrading/gnome-shell-51.html), [EGO review guidelines](https://gjs.guide/extensions/review-guidelines/review-guidelines.html), and [GNOME extension best practices](https://gjs.guide/extensions/review-guidelines/best-practices.html). These are engineering references; EGO publication or approval is not a release requirement.

Useful helpers:

```bash
just status
just logs
just uninstall
```

## State and notification semantics

The extension reports only states it can observe. Current and next-boot deployment versions are shown only when reported by the existing deployment probe. Disabling restart-required status hides the restart indicator and pending version, not the current OS version or its event-driven probe. The last successful run is the uupd main process's successful exit time, not the time an OS update was applied; the last observed successful exit is retained in GSettings across unit unloads and sessions. It remains unknown until a successful exit is observed. Optional system notifications are off by default and are deduplicated using observed event identities stored in GSettings. A confirmed restart requirement without a deployment identity can notify once per observed episode; unknown status never notifies. An exact pending identity stays deduplicated across reloads and boots. A confirmed clean state ends the episode, and a different comparable identity can notify. Incomparable or missing identities are conservatively deduplicated within one boot; a new boot or a confirmed change of comparable booted deployment identity allows a new ambiguous episode. Legacy deduplication records without boot context are conservatively associated with the first observed boot. If neither boot nor comparable booted deployment identity is available, ambiguous episodes require a confirmed clean state or a different comparable pending identity. Restart reminders use GNOME's normal non-transient system notifications, so they can remain in the notification center after the banner closes. GNOME notification policy, dismissal and retention limits still apply; dispatch does not guarantee a visible banner. The preferences window still offers an optional manual stable-release check and a GitHub releases link; neither installs updates. Use Extstream for update delivery. The extension itself makes no automatic release-related network requests. Always mode distinguishes unknown or unavailable uupd data from idle and explicitly disabled automatic updates. An independently confirmed restart requirement can still be displayed. It does not read the journal or claim exact phases, percentages, or package-level progress. Restart-required is derived from the read-only rpm-ostree system D-Bus `Deployments` property, with a timeout-bounded unprivileged `bootc status --json` fallback; unknown probe results do not produce a restart prompt. A root-only bootc command is unavailable for the current extension lifetime; other failures are retried on demand after five minutes. Deployment state is refreshed on enable, update completion, menu open, resume and relevant rpm-ostree `Deployments` changes, coalesced with at least five seconds between probe starts. External bootc-only changes may not be reflected until a refresh.
