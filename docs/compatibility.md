# Compatibility matrix

The extension is passive and capability-based: no distribution-name allowlist, no OS updates started, no additional package-manager backends. The release metadata accepts GNOME Shell 51 only. Do not bypass Shell version validation.

| Environment | Evidence/status |
|---|---|
| Fedora 45 container, GNOME Shell 51.1 | v5 CI and packaged extension, preferences and lifecycle smoke passed; private D-Bus fixtures, not a real desktop integration test. |
| Bluefin 45, GNOME Shell 51.1 | Partial real-host evidence for v3 on 2026-12-05/06: installation, independent UUID, active extension, Auto/Always, preferences and idle menu. Exact v5 host acceptance remains open in #15. Natural update/failure/restart transitions not confirmed. Image stream not independently established. |
| Bluefin DX, Bazzite GNOME, other Universal Blue GNOME images | Candidates only with Shell 51 and equivalent systemd uupd/deployment capabilities; no verified host claim. |
| Other GNOME 51 systems | Candidates only where equivalent capabilities are present. |
| GNOME versions other than 51, KDE, non-GNOME desktops | Unsupported by current package metadata/runtime. |
| APT/DNF/PackageKit or other unrelated update jobs | Not monitored; no compatibility claim. |

Evidence: [v5 CI](https://github.com/Vyachean/uupd-indicator/actions/runs/47689118532), [v5 GNOME smoke](https://github.com/Vyachean/uupd-indicator/actions/runs/47689118490), [v5 release](https://github.com/Vyachean/uupd-indicator/actions/runs/47689118367), [host issue #15](https://github.com/Vyachean/uupd-indicator/issues/15).

## Required capabilities and degradation

| Capability | Behavior |
|---|---|
| System D-Bus; observable systemd uupd.service/uupd.timer | Activity, failure, automatic-update configuration and scheduling when reported. Missing/unloaded/inaccessible state is not asserted as healthy. |
| Timer disabled/stopped/failed | Service activity is still observed; Always mode reports unavailable/disabled/unknown states and timer failure is visible in Auto. |
| rpm-ostree D-Bus Deployments | Preferred read-only source for confirmed pending deployment and version details. |
| Unprivileged bootc status --json | Timeout-bounded fallback where applicable. Root-only bootc is not retried for that extension lifetime; other errors retry on demand. |
| Neither deployment backend available | Unknown deployment state; no false restart prompt. Valid service observation remains available. |
| uupd unavailable, deployment independently confirmed | Confirmed restart requirement can still be shown. |

Automated coverage: `tests/systemd-provider-dbus.js`, `tests/rpm-ostree-dbus.js`, `tests/deployment-status.js`, `tests/coordinator.js`, `tests/state.js`, and packaged smoke. The fixtures cover missing/partial provider data, transitions and cleanup; they do not establish distribution compatibility on their own.

To add verified support, record exact image/stream, Shell version, extension tag/commit and ZIP digest, loaded unit semantics, backend availability, host UI/log results and unobserved states using [the verification guide](gnome51-verification.md). Do not trigger OS updates solely for testing. Keep metadata and CI aligned with evidence. Additional combinations are optional; no new support claims or runtime changes are needed for v5.
