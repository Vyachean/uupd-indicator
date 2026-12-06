# Host resource measurements

Use a real logged-in GNOME 51 session. This is a comparative process-level measurement, not per-extension accounting. The Shell hosts multiple extensions, compositor and UI in one process; no individual allocation or CPU attribution is implied.

1. Keep the same session, display configuration, other extensions, power mode and workload. Close menus and preferences, leave the desktop idle; avoid active OS updates, application launches and interaction. Record Bluefin stream, Shell version, extension version, power mode and whether any update is running.
2. Disable only this extension (if enabled) with `gnome-extensions disable uupd-indicator@vyachean.github.io`. Allow at least 30 seconds to settle. Run `python3 scripts/profile-shell.py disabled --seconds 60`.
3. Enable the same extension, allow at least 30 seconds to settle; run `python3 scripts/profile-shell.py enabled --seconds 60`. Repeat alternating disabled/enabled at least three times; restore the original enabled state. No OS updates or unit mutations are needed.
4. Compare CPU percent (100% = one logical CPU) and start/end RSS/PSS for each sample; report individual runs and medians, not a single difference. PSS may be unavailable without permission; do not use sudo. The script refuses ambiguous Shell processes; optionally supply the correct desktop Shell PID via `--pid`.
5. If natural update activity occurs, optionally sample separately with label `updating`; note menu open/closed. Do not compare this directly with idle baselines. Never force an OS update or failure to collect data.

The script reads Linux procfs only, checks process identity/start time and measures CPU over monotonic elapsed time. CPU readings include all Shell threads; memory is sampled at endpoints and may reflect allocator retention and shared mappings. It does not force GC, clear caches, start/stop updates or change extension state. Treat small differences within run-to-run variability as inconclusive. A long-running leak requires a separate repeated/time-series study. Attach the nonpersonal JSON output and context to #15; no universal performance threshold is claimed.
