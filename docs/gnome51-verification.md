# GNOME Shell 51 verification

The supported runtime target is Bluefin with GNOME Shell 51. **Real host verification is pending / unverified** until an acceptance run on that host is recorded. Passing source checks or a container smoke test does not establish GNOME Shell 51 host compatibility.

## Check layers

| Check | Commands | Establishes | Does not establish |
| --- | --- | --- | --- |
| Static checks | `npm ci`, `npm run build`, `npm run typecheck`, `npm run lint`, `just package` | Dependencies install; strict TypeScript compiles and checks; lint passes; extension packaging succeeds | GNOME Shell startup, host D-Bus/systemd behavior, or visible UI on Bluefin |
| Automated smoke | `./scripts/run-smoke-test.sh` | A packaged extension can be exercised by the available GNOME Shell test tool using fake provider state | A real desktop session, actual systemd units, real update behavior, or Bluefin GNOME 51 integration |
| Host acceptance | Steps below on Bluefin GNOME Shell 51 | Behavior in the target logged-in desktop and its real D-Bus/systemd environment | Update states that were not naturally observed during the run |

Run the static workflow locally with:

```bash
npm ci
npm run build
npm run typecheck
npm run lint
just package
```

`just package` writes and verifies `build-artifacts/uupd-indicator@projectbluefin.io.shell-extension.zip`. Required static CI runs from `.github/workflows/ci.yml`; its installable archive is uploaded as `uupd-indicator-gnome51-shell-extension`. The optional hosted smoke workflow uses a Fedora container and is explicitly diagnostic, not Bluefin host acceptance. The static workflow also retains the GJS unit tests under `tests/` for settings fallback, deployment status, and coordinator behavior.

Required CI and optional smoke jobs are described by the workflows under `.github/workflows/`. Hosted container smoke is best-effort diagnostic coverage: containers do not provide the full systemd, logind, and desktop session environment of a host.

## Bluefin GNOME 51 host acceptance

Run these steps in a real logged-in Bluefin GNOME Shell 51 session. They are observational and do not initiate an operating system update.

1. Record the host and Shell version:

   ```bash
   cat /etc/os-release
   gnome-shell --version
   ```

   Confirm this is Bluefin and GNOME Shell 51.

2. Install/update either from source with the README commands or from the verified CI ZIP using the README's `gnome-extensions install` steps. The CI ZIP route needs no Node.js on the Bluefin host. Enable the extension, then log out and back in if the session does not load changed files.

3. Confirm the extension identity, enabled state, and installed path:

   ```bash
   gnome-extensions info uupd-indicator@projectbluefin.io
   just status
   ```

   When using a checkout symlink for development, verify it points to this checkout. A stale installed copy is not evidence for the source under review.

4. Inspect the top bar and preferences. In `Auto` mode, idle state is hidden; `Always` mode shows the neutral idle state. Confirm preferences open and the extension can be disabled and enabled through the GNOME Extensions UI. After changes, inspect Shell logs:

   ```bash
   just logs
   journalctl --since '10 minutes ago' -o short-precise /usr/bin/gnome-shell \
     | grep -E 'uupd-indicator|JS ERROR|TypeError|ReferenceError|SyntaxError'
   ```

5. Record read-only unit/deployment observations where available:

   ```bash
   systemctl show uupd.timer -p LoadState -p UnitFileState -p ActiveState -p SubState -p FragmentPath
   systemctl show uupd.service -p LoadState -p UnitFileState -p ActiveState -p SubState -p FragmentPath
   bootc status --json
   rpm-ostree status --json
   ```

   `bootc` and `rpm-ostree` are alternatives; record which command exists and its result. These commands inspect state; do not start, stop, enable, disable, or toggle the `uupd` units as part of acceptance.

6. Record date, Bluefin release, GNOME Shell version, extension version/commit, install source/path, static and smoke results, visible behavior, log errors, and the unit/deployment observations. If update-running, failed, or restart-required states were not naturally encountered, record them as not observed rather than manufacturing them.

For a read-only diagnostic report, `./scripts/collect-host-diagnostics.sh` writes a timestamped Markdown file in the repository root. By default it does not change the installation path or start `uupd.service`; it does disable and re-enable the GNOME extension as a load check. Review the generated report for sensitive host details before sharing it. `INSTALL_SYMLINK=1` changes the installed extension path and is not needed for ordinary acceptance.

## Architecture and status signals

The generated bundle lives at `dist/uupd-indicator@projectbluefin.io`; package/install recipes consume this build output. TypeScript modules separate state and formatting logic from the systemd and deployment status providers, while the extension entry point connects those providers to GNOME Shell presentation and preferences.

The extension observes the systemd `uupd.service` / `uupd.timer` state and does not parse `journalctl` or claim exact update phases, percentages, or package-level progress. Failed service runs can show a warning using systemd result and exit-status details when available. Restart-required state is evaluated separately from service completion through a timeout-bounded deployment status probe (`bootc status --json`, then `rpm-ostree status --json` fallback). If the probe cannot establish a state, the restart status remains unknown and no reboot icon is shown.

The indicator prioritizes updating, failed (unless dismissed), enabled restart-required, idle in `Always` mode, then hidden. A smoke test can drive these state transitions with fake inputs without touching real unit state.

## Smoke test and safety boundary

```bash
./scripts/run-smoke-test.sh
```

The smoke script packages the extension and runs it in a separate `gnome-shell-test-tool` environment with fake provider state from `tests/smoke-extension.js`. It does not start `uupd.service` or trigger real updates. A container may fail before extension startup because it lacks host session services; treat that result as diagnostic, not target-host acceptance.

Do not start `uupd.service` manually to test the indicator: it may perform an actual system update. Do not toggle automatic updates to manufacture a test state. Observe update-related states only when they occur naturally, or use the fake-state smoke test.

## Troubleshooting evidence

```bash
just status
just logs
./scripts/collect-host-diagnostics.sh
```

The diagnostic report notes whether the installed extension path resolves to the checkout. `journalctl` output may include unrelated host data; inspect it before sharing.
