# Uupd Activity Indicator

`uupd-indicator` is a passive GNOME Shell extension for systems using Universal Blue Update. **Bluefin with GNOME Shell 51** is the primary development and acceptance target. Other GNOME 51 systems with equivalent uupd integration are candidates; real-host verification is still pending. It reflects the existing `uupd.service` and `uupd.timer` state in the top bar; it does not manage updates, start updates, or block them.

Bluefin performs routine updates quietly in the background. The indicator gives users a small amount of context when that work may explain temporary system load, while keeping the automatic update workflow intact.

[Screencast](https://github.com/user-attachments/assets/bfa39984-85b9-4b1c-b3bd-faae13dd6f76)

![total bar](/screenshots/screenshot1.png)
![detail](/screenshots/screenshot2.png)
![on click](/screenshots/screenshot3.png)
![restart required](/screenshots/screenshot-reboot-required-indicator.png)

## What it shows

The default `Auto` mode hides the indicator while idle, shows a pulsing icon while automatic updates run, shows a warning when the last run failed, and can show a restart-required icon when a staged deployment requires reboot. `Always` mode keeps a neutral idle icon visible when no higher-priority state applies. Preferences are available from the GNOME Extensions app or with:

```bash
gnome-extensions prefs uupd-indicator@vyachean.github.io
```

The extension reports only states it can observe. It does not read the journal or claim exact phases, percentages, or package-level progress. Restart-required is derived from a separate, timeout-bounded `bootc status --json` probe, with the read-only rpm-ostree system D-Bus `Deployments` property as a fallback; unknown probe results do not produce a restart prompt.

## Install

For the source workflow, requirements are a GNOME Shell 51 system with compatible uupd integration (Bluefin is the primary target); Node.js 22.13 or newer with npm; `just`; `gnome-extensions`; `glib-compile-schemas`; GJS (for the existing unit tests); and Python 3 (used by install and archive validation). The host must have a logged-in GNOME session for enabling the extension.

```bash
git clone https://github.com/Vyachean/uupd-indicator.git
cd uupd-indicator
npm ci
just install
```

`just install` builds the strict TypeScript sources and installs the generated extension from `dist/uupd-indicator@vyachean.github.io`, then compiles its GSettings schema and enables it. If GNOME Shell does not load it immediately, log out and back in.

## Migration from the original UUID

The independent fork now uses `uupd-indicator@vyachean.github.io`. The previous UUID `uupd-indicator@projectbluefin.io` belongs to the original project namespace and cannot be upgraded in place. In an existing GNOME session, disable the old extension first:

```bash
gnome-extensions disable uupd-indicator@projectbluefin.io
```

Log out and back in before installing or enabling the new UUID (GNOME may keep the old JavaScript/GObject types loaded until logout). Install using the source or verified ZIP workflow below. The GSettings schema ID and path remain unchanged, so existing saved preferences are retained. Verify that the new extension works before optionally uninstalling the old user extension with `gnome-extensions uninstall uupd-indicator@projectbluefin.io`. Do not enable both copies. To roll back, disable the new extension, log out and back in, then re-enable the old copy if still installed. This is a one-time manual migration; subsequent updates use the new UUID.

## Update

```bash
cd uupd-indicator
git pull
npm ci
just update
```

`just update` rebuilds and refreshes the installed extension files. It does not update the operating system. To remove the installed copy while keeping the checkout, run `just uninstall`.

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

The extension is written in strict TypeScript and built for GNOME's GJS runtime. The build emits JavaScript into `dist/uupd-indicator@vyachean.github.io`; that generated tree is what packaging and installation use. The extension coordinates systemd state, deployment status, settings, and indicator presentation through separate providers and state/formatting helpers.

```bash
npm ci
npm run build
npm run typecheck
npm run lint
just package
```

`npm run lint` runs Oxlint with type-aware TypeScript rules enabled through `oxlint-tsgolint`; `npm run typecheck` separately runs the TypeScript compiler.

The packaged-extension smoke tests run under `gnome-shell-test-tool` with isolated XDG directories and private D-Bus buses. The main smoke supplies controlled provider snapshots and checks startup/registration, `Auto`/`Always` state priority, popup rows, dismissal, animation behavior against Shell animation and reduced-motion settings, and cleanup after disable/re-enable. A separate preferences smoke asks GNOME Shell to open the GTK/Adwaita preferences window, checks that it appears with the expected title, and closes it. These tests do not query real systemd units or verify real host settings persistence or preferences interaction. Check CI for results for the current revision; the container tests are diagnostic coverage only. **Real Bluefin GNOME Shell 51 verification remains pending and unverified** until evidence from a real host session is recorded. See [GNOME 51 verification](docs/gnome51-verification.md) for the acceptance procedure and limits of each check.

For porting and review guidance, see the [GNOME Shell 51 extension upgrade guide](https://gjs.guide/extensions/upgrading/gnome-shell-51.html), [EGO review guidelines](https://gjs.guide/extensions/review-guidelines/review-guidelines.html), and [GNOME extension best practices](https://gjs.guide/extensions/review-guidelines/best-practices.html). These are review references; this extension has not received an EGO review or approval.

Useful helpers:

```bash
just status
just logs
just uninstall
```

## License and credits

GPLv3; see [LICENSE](LICENSE) and [NOTICE](NOTICE) for attribution and source references. See [EGO submission checklist](docs/ego-submission.md) for release and maintainer requirements.

Contributions are welcome through issues and pull requests.
