# Changelog

## v9 — Test release

- Complete the EGO lifecycle audit: share asynchronous system bus acquisition safely and clean up observers with the extension lifetime.
- Improve systemd failure diagnostics with bounded distinct errors and recovery reporting.
- No new user-facing features. Exact #75 required CI and GNOME 51 hosted smoke checks passed; real Bluefin host acceptance remains unverified.

## v8 — Test release

- Use the settings schema declared in extension metadata.
- Report system bus and deployment signal subscription failures separately, preserving independent subscriptions.
- Document justified lifecycle and synchronous-read choices for GNOME 51.
- Improve development preflight and reuse matching build artifacts for smoke tests and screenshots.
- GNOME 51 container checks passed; real Bluefin host acceptance remains unverified.

## v7 — Test release

- Retain restart-required reminders in GNOME's normal notification center instead of using transient banners.
- Allow one notification for a confirmed pending deployment without a stable identity; use observed boot and booted-deployment context to bound ambiguous deduplication. Preserve existing settings and failed-dispatch retry behavior.
- Extend automated checks for notification dispatch, deduplication, in-flight provider teardown, settings persistence across extension reload and safe host diagnostics.
- Recommend Extstream 1.1.3 or newer for stable installation and updates; retain the standalone exact-release workflow for prereleases and recovery.
- Real Bluefin acceptance and the cause of the earlier missed notification remain unverified. No change to OS-update management or GNOME notification policy.

## v6 — Test release

- Fix retention of disabled indicators by disconnecting the GNOME 51 panel menu signal tracking and stopping icon transitions during teardown.
- Migrate the build driver and all twelve GJS test sources to strict TypeScript; reject tracked handwritten JavaScript in CI.
- Run GNOME 51 smoke scenarios as async functions, require explicit assertion completion, bound execution time, and verify menu actions and collection of retired objects through five enable/disable cycles.
- All three container smoke scenarios now execute their assertions. Real Bluefin host acceptance remains separate.

## v5 — Test release

- Preserve the previous rollback copy during same-version repair, including recovery after an interrupted repair.
- Use the same automatic-update timer status wording while idle and updating.
- Include extension warnings in host diagnostics; do not toggle the extension unless explicitly requested and already enabled.
- Test stable promotion against ancestor, same and unrelated revisions, and mismatched ZIP digests.

## v4 — Test release

- Show uupd activity independently of timer enablement; preserve unknown timer status.
- Allow promotion of an unchanged tested release from an ancestor of main without moving its tag or rebuilding assets.
- Show observed current and next-boot deployment versions when the source provides them; never use a build timestamp as the last update time.
- Retain the last observed successful uupd process exit across later attempts, unit unloads and sessions.
- Open extension preferences directly from the indicator menu.
- Distinguish unknown and failed timer status from healthy idle; failed timers remain visible in Auto. Keep current OS version independent of restart visibility.
- Optional GNOME notifications for observed failure and restart events, deduplicated across extension reloads and logins when event identity is available. Do not repeat notifications solely on changes of identity namespace; isolate notification failures.
- Explicit stable-release lookup in preferences using the system Soup 3 HTTP library without spawning an external process, with a GitHub releases link and no automatic update installation.

## v3 — Deployment probe fix

- Prefer the unprivileged rpm-ostree D-Bus deployment API; do not invoke bootc when it returns a conclusive result.
- Treat root-only bootc as unavailable for the current extension lifetime and retry transient failures no more often than every five minutes, on demand.
- Coalesce deployment refreshes to at most one start every five seconds and ignore unrelated Sysroot property changes.
- Add regression tests for backend priority, privilege errors, fallback, cancellation and refresh bursts.
- Own systemd and deployment observations in a shared plain state store, remove duplicate observed/derived values and use native GSettings.
- Refresh only the affected systemd unit; avoid idle deployment timestamp redraws and update only elapsed time during menu ticks.
- Reuse the same verified installation transaction for source builds and release ZIPs; validate relative imports rather than fixed internal module names.
- Move sources to `src/` without changing the installed UUID, schema or v2-compatible packaged module names.

## v2 — GNOME Shell 51

- Independent fork identity: Uupd Activity Indicator.
- TypeScript build, state correctness, lifecycle cleanup and GNOME 51 checks.
- Passive uupd observation with a private systemd subscription, reconnect handling and explicit unknown/unavailable status; bootc and rpm-ostree D-Bus deployment status.
- Lower-frequency compositor animation, monotonic elapsed time and deployment refresh on menu open/resume.
- Standalone verified ZIP, release manifest and inspectable Bash install/update/rollback/recovery helper (no compiled updater or Python runtime).
- Preserve GSettings preferences; one-time migration from the original UUID is required.

Primary target: Bluefin with GNOME Shell 51. Other systems are candidates pending verification.
