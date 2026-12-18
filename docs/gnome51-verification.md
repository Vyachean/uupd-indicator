# GNOME Shell 51 verification

The primary runtime target is Bluefin with GNOME Shell 51. Other systems with equivalent uupd integration are compatibility candidates; additional real-host verification is tracked separately in #16. Stable v7 practical host acceptance was recorded on 2026-12-19: Bluefin GNOME 51, Extstream installation, normal operation and restart-required notifications. Detailed diagnostics and unobserved scenarios remain unverified. Passing source checks or a container smoke test does not establish GNOME Shell 51 host compatibility. See the [compatibility matrix](compatibility.md) and [host performance procedure](host-performance.md). Stable promotion may be approved after exact-candidate review and passing automated checks without waiting for naturally occurring update events; record unverified host scenarios in the acceptance report (#15).

## Check layers

| Check | Commands | Establishes | Does not establish |
| --- | --- | --- | --- |
| Static checks | `npm ci`, `npm run build`, `npm run typecheck`, `npm run lint`, `just package` | Dependencies install; strict TypeScript compiles and checks; Oxlint runs type-aware TypeScript rules; extension packaging succeeds | GNOME Shell startup, host D-Bus/systemd behavior, or visible UI on Bluefin |
| Systemd adapter simulation | `tests/systemd-provider-dbus.ts` (run by `scripts/ci-static.sh`) | D-Bus property mapping and state changes against a fake private systemd service | The host's actual systemd manager or unit state |
| Indicator smoke | `./scripts/run-smoke-test.sh` | Packaged extension startup and behavior in GNOME Shell 51 test tooling with controlled state-store snapshots | A real desktop session, actual systemd units, or real update behavior |
| Preferences smoke | Set `SMOKE_ARCHIVE` to the packaged ZIP and `SMOKE_TEST_SCRIPT=test-artifacts/tests/prefs-smoke.js` when running `./scripts/run-smoke-test.sh` | Shell accepts the preferences request; GTK/Adwaita window opens/closes; real settings changes while open persist across an extension reload | Direct GTK widget interaction, persistence across logout/login, a real desktop session, or Bluefin GNOME 51 integration |
| Lifecycle smoke | Set `SMOKE_ARCHIVE` to the packaged ZIP and `SMOKE_TEST_SCRIPT=test-artifacts/tests/lifecycle-smoke.js` when running `./scripts/run-smoke-test.sh` | Five synthetic pulse enable/disable cycles plus a separate production-owned backend teardown with a delayed mock systemd Subscribe reply on the private bus, teardown assertions, and bounded `WeakRef` collection after `System.gc()` | Long-running behavior on a user's desktop or proof against all resource retention |
| Host acceptance | Steps below on Bluefin GNOME Shell 51 | Behavior in the target logged-in desktop and its real D-Bus/systemd environment | Update states that were not naturally observed during the run |

Run the static workflow locally with:

```bash
npm ci
npm run build
npm run typecheck
npm run lint
just package
```

`just package` writes and verifies `build-artifacts/uupd-indicator@vyachean.github.io.shell-extension.zip`. Required static CI runs from `.github/workflows/ci.yml`; its installable archive is uploaded as `uupd-indicator-gnome51-shell-extension`. The hosted smoke workflow uses a Fedora container and is explicitly diagnostic, not Bluefin host acceptance. Static CI retains GJS unit tests for native GSettings, deployment-status parsing, coordinator/state behavior, plus a separate mocked D-Bus adapter simulation described below.

`npm run lint` runs Oxlint with type-aware TypeScript rules enabled through `oxlint-tsgolint` (`typeAware` and `typeCheck` in `.oxlintrc.json`). `npm run typecheck` separately runs the TypeScript compiler.

The required static workflow also runs the systemd adapter simulation against a fake `org.freedesktop.systemd1` service on a private D-Bus. It verifies private `Manager.Subscribe`, baseline inactive/successful properties, an `activating` transition, then an inactive/successful transition, authoritative file-state refresh after `UnitFilesChanged`, and recovery on unit removal/reappearance and manager owner loss/reacquisition. It does not query host units or start an update.

The hosted Fedora 45 smoke workflow runs the indicator, preferences, and lifecycle checks after creating and verifying the ZIP. The commands below describe their intended coverage; check the current workflow run for results for the current revision. Each run uses temporary XDG runtime/data/config/cache directories, a private system D-Bus, and a private session bus. They do not use the host's systemd units or host settings.

To run the preferences smoke locally after building the archive with `just package`:

```bash
SMOKE_ARCHIVE="$PWD/build-artifacts/uupd-indicator@vyachean.github.io.shell-extension.zip" \
  SMOKE_TEST_SCRIPT=test-artifacts/tests/prefs-smoke.js \
  ./scripts/run-smoke-test.sh
```

The repeated lifecycle smoke uses the same archive:

```bash
SMOKE_ARCHIVE="$PWD/build-artifacts/uupd-indicator@vyachean.github.io.shell-extension.zip" \
  SMOKE_TEST_SCRIPT=test-artifacts/tests/lifecycle-smoke.js \
  ./scripts/run-smoke-test.sh
```

Required CI and optional smoke jobs are described by the workflows under `.github/workflows/`. Hosted container smoke is best-effort diagnostic coverage: containers do not provide the full systemd, logind, and desktop session environment of a host.

## Bluefin GNOME 51 host acceptance

Run these steps in a real logged-in Bluefin GNOME Shell 51 session. They are observational and do not initiate an operating system update.

1. Record the host and Shell version:

   ```bash
   cat /etc/os-release
   gnome-shell --version
   ```

   Confirm this is Bluefin and GNOME Shell 51.

2. If migrating from the original UUID, follow the README migration steps first. For stable-release acceptance, install or adopt with Extstream as described in the [README](../README.md#install-with-extstream) and record the actual installed version after any queued delivery has been applied at Shell startup. For an exact prerelease, use the [standalone guide](standalone-installation.md); for development, use source or a verified CI ZIP as described in [development and testing](development.md). Do not overwrite an Extstream-managed copy with another installer. The Extstream and CI ZIP routes need no Node.js on the Bluefin host. Log out and back in as needed and enable the extension.

3. Confirm the extension identity, enabled state, and installed path:

   ```bash
   gnome-extensions info uupd-indicator@vyachean.github.io
   just status
   ```

   When using a checkout symlink for development, verify it points to this checkout. A stale installed copy is not evidence for the source under review.

4. Inspect the top bar and preferences. In `Auto` mode, idle state is hidden; `Always` mode shows the neutral idle state. The preferences smoke checks window launch and close only; in this real session, inspect the preference controls and verify they update the indicator as expected. Confirm the extension can be disabled and enabled through the GNOME Extensions UI. After changes, inspect Shell logs:

   ```bash
   just logs
   journalctl --since '10 minutes ago' -o short-precise /usr/bin/gnome-shell \
     | grep -E 'uupd-indicator|JS ERROR|TypeError|ReferenceError|SyntaxError'
   ```

5. Confirm the Bluefin update units and deployment state using read-only commands against the system service manager (the extension watches these units over the system D-Bus, not the user manager):

   ```bash
   systemctl show uupd.timer -p LoadState -p UnitFileState -p ActiveState -p SubState -p NextElapseUSecRealtime -p LastTriggerUSec -p FragmentPath
   systemctl show uupd.service -p LoadState -p UnitFileState -p ActiveState -p SubState -p Result -p ExecMainStatus -p FragmentPath
   systemctl cat uupd.timer uupd.service
   bootc status --json
   rpm-ostree status --json
   busctl --system get-property org.projectatomic.rpmostree1 /org/projectatomic/rpmostree1/Sysroot org.projectatomic.rpmostree1.Sysroot Deployments
   ```

   `systemctl show` and `systemctl cat` only inspect units. A timer with `UnitFileState=enabled` (or `enabled-runtime`), `ActiveState=active`, and `SubState=waiting` is scheduled; `NextElapseUSecRealtime` and `LastTriggerUSec` provide timing context. `uupd.service` is normally `inactive` between runs. `active` or `activating` (except systemd auto-restart delays) means the observed `uupd` job is running, independently of timer enablement; `Result=failed` or `ActiveState=failed` signals a failure. `uupd` runs multiple checks/modules, so service activity does not identify one module and can end without a new deployment. A completed service run may be a check/no-op and does not by itself mean a new image was staged.

   In `Auto` mode, the idle state is hidden; in `Always` mode, idle is shown with a neutral icon. An active/activating service is shown as updating regardless of timer enablement (excluding auto-restart delays). A failed timer is shown as a warning. A failed service is shown as a warning, and a separately confirmed staged deployment is shown as restart-required when that preference is enabled.

   `rpm-ostree-countme.timer` / `.service`, when present, is Count Me telemetry, not the Bluefin update job; do not interpret it as update progress. The extension uses the `uupd.service` / `uupd.timer` state for background activity and probes deployment state separately with the read-only rpm-ostree system D-Bus `Deployments` property, falling back to unprivileged `bootc status --json`. A staged deployment can show restart-required; a successful `uupd.service` result alone cannot. `bootc` and `rpm-ostree` are alternative status sources; record which one is available. See the upstream [rpm-ostree Count Me documentation](https://coreos.github.io/rpm-ostree/countme/).

   Timer wiring depends on the Bluefin image stream and release. In the pinned [common timer overlay](https://github.com/projectbluefin/common/blob/53ad3e9974593d32829000f798d4e55a318a6ede/system_files/shared/usr/lib/systemd/system/uupd.timer), the main timer runs four times daily with persistent/randomized delay; suspend/resume and AC-trigger paths converge on `uupd.service` ([AC unit](https://github.com/projectbluefin/common/blob/53ad3e9974593d32829000f798d4e55a318a6ede/system_files/shared/usr/lib/systemd/system/uupd-on-ac.service)). The pinned [Dakota definition](https://github.com/projectbluefin/dakota/blob/f507a0ecd175edb87e0b6c28da6bd894e0ad2c2d/elements/bluefin/uupd.bst) uses a daily 04:00 main timer and includes a separate `uupd-manual.service`; this extension watches `uupd.service`, not that manual unit. Use the loaded unit files from the host to identify its actual wiring; `VERSION_ID` alone does not prove which image stream is installed.

   These commands inspect state only. Do not start, stop, enable, disable, or toggle the `uupd` units, run `ujust toggle-updates`, or launch an update during acceptance.

6. Record nonpersonal environment metadata (for example, `Bluefin 45` / `GNOME Shell 51.1` when confirmed), extension version/commit, install source, static/smoke results, observed behavior, and read-only unit/deployment states. If update-running, failed, or restart-required states were not encountered naturally, record them as not observed. Do not include usernames or raw console transcripts.

For a read-only diagnostic report, `./scripts/collect-host-diagnostics.sh` writes a timestamped Markdown file in the repository root. By default it does not change the installation path, extension enabled state or start `uupd.service`. Set `SMOKE_TOGGLE=1` to explicitly disable and re-enable an already enabled extension as a load check. Review the generated report for sensitive host details before sharing it. The former `INSTALL_SYMLINK` mode is rejected; use the verified installer (`just install` or `just update`).

## Architecture and status signals

The generated bundle lives at `dist/uupd-indicator@vyachean.github.io`; package/install recipes consume this build output. TypeScript modules separate state and formatting logic from the systemd and deployment status providers, while the extension entry point connects those providers to GNOME Shell presentation and preferences.

The extension observes the systemd `uupd.service` / `uupd.timer` state and does not parse `journalctl` or claim exact update phases, percentages, or package-level progress. Failed service runs can show a warning using systemd result and exit-status details when available. Restart-required state is evaluated separately from service completion through a timeout-bounded deployment status probe (rpm-ostree D-Bus `Deployments`, then unprivileged `bootc status --json` fallback). If the probe cannot establish a state, the restart status remains unknown and no reboot icon is shown.

The indicator prioritizes updating, failed (unless dismissed), enabled restart-required, idle in `Always` mode, then hidden. A smoke test can drive these state transitions with fake inputs without touching real unit state.

The indicator smoke loads the packaged extension, confirms it registers in the status area, and supplies controlled `active`, `activating`, `inactive`, failed, restart-required, and missing-service snapshots. It checks `Auto`/`Always` visibility and state priority, icon/pulse and popup rows, failure dismissal, restart-required visibility, and cleanup across disable/re-enable. It also toggles Shell's `enable-animations` setting in the private test configuration, checks that the pulse starts/stops/resumes as expected while respecting `reduced_motion`, then restores the setting. It does not change the reduced-motion setting.

The separate preferences smoke asks GNOME Shell's extension manager to open the GTK/Adwaita preferences process, asserts that the request succeeds, waits up to five seconds for a window with the extension's metadata title, then requests close and confirms the window disappears. It checks launch and close, not preference-control interaction or persisted settings behavior.

The lifecycle smoke performs five enable/disable cycles with an active pulse and panel menu open/close on each cycle. It opens and closes preferences during cycles 1 and 5, then checks indicator/provider teardown, disconnected signals and timeouts, cancelled async proxy initialization, cleared extension references, and bounded collection of `WeakRef` targets after `System.gc()`. This is a finite regression test for the checked lifecycle paths, not proof that a long-running user session cannot retain resources. The hosted workflow includes all three packaged-runtime checks; consult the current run for their result on this revision.

For Shell 51 porting and review, consult the [GNOME Shell 51 extension upgrade guide](https://gjs.guide/extensions/upgrading/gnome-shell-51.html), [EGO review guidelines](https://gjs.guide/extensions/review-guidelines/review-guidelines.html), and [GNOME extension best practices](https://gjs.guide/extensions/review-guidelines/best-practices.html). These are guidance references; the extension has not received an EGO review or approval.

## Smoke test and safety boundary

```bash
./scripts/run-smoke-test.sh
```

The runner requires a completion marker written only after all assertions finish; a zero exit status alone is insufficient. The GNOME Shell 51 scripting API awaits an async run() function, not a generator. The smoke script packages the extension and runs it in a separate `gnome-shell-test-tool` environment with fake state-store snapshots from `tests/smoke-extension.ts`. It does not start `uupd.service` or trigger real updates. A container may fail before extension startup because it lacks host session services; treat that result as diagnostic, not target-host acceptance.

Do not start `uupd.service` manually to test the indicator: it may perform an actual system update. Do not toggle automatic updates to manufacture a test state. Observe update-related states only when they occur naturally, or use the fake-state smoke test.

## Troubleshooting evidence

```bash
just status
just logs
./scripts/collect-host-diagnostics.sh
```

The diagnostic report notes whether the installed extension path resolves to the checkout. `journalctl` output may include unrelated host data; inspect it before sharing.
