# Changelog

## v3 — Deployment probe fix

- Prefer the unprivileged rpm-ostree D-Bus deployment API; do not invoke bootc when it returns a conclusive result.
- Treat root-only bootc as unavailable for the current extension lifetime and retry transient failures no more often than every five minutes, on demand.
- Coalesce deployment refreshes to at most one start every five seconds and ignore unrelated Sysroot property changes.
- Add regression tests for backend priority, privilege errors, fallback, cancellation and refresh bursts.

## v2 — GNOME Shell 51

- Independent fork identity: Uupd Activity Indicator.
- TypeScript build, state correctness, lifecycle cleanup and GNOME 51 checks.
- Passive uupd observation with a private systemd subscription, reconnect handling and explicit unknown/unavailable status; bootc and rpm-ostree D-Bus deployment status.
- Lower-frequency compositor animation, monotonic elapsed time and deployment refresh on menu open/resume.
- Standalone verified ZIP, release manifest and inspectable Bash install/update/rollback/recovery helper (no compiled updater or Python runtime).
- Preserve GSettings preferences; one-time migration from the original UUID is required.

Primary target: Bluefin with GNOME Shell 51. Other systems are candidates pending verification.
