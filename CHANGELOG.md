# Changelog

## v2 — GNOME Shell 51

- Independent fork identity: Uupd Activity Indicator.
- TypeScript build, state correctness, lifecycle cleanup and GNOME 51 checks.
- Passive uupd observation with a private systemd subscription, reconnect handling and explicit unknown/unavailable status; bootc and rpm-ostree D-Bus deployment status.
- Lower-frequency compositor animation, monotonic elapsed time and deployment refresh on menu open/resume.
- Standalone verified ZIP, release manifest and inspectable Bash install/update/rollback/recovery helper (no compiled updater or Python runtime).
- Preserve GSettings preferences; one-time migration from the original UUID is required.

Primary target: Bluefin with GNOME Shell 51. Other systems are candidates pending verification.
