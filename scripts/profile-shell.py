#!/usr/bin/env python3
"""Read-only GNOME Shell process sampling; no OS or extension mutations."""
import argparse
import json
import os
from pathlib import Path
import time

def shell_pid():
    candidates = []
    for path in Path("/proc").iterdir():
        if not path.name.isdigit():
            continue
        try:
            if path.stat().st_uid == os.getuid() and (path / "comm").read_text().strip() == "gnome-shell":
                candidates.append(int(path.name))
        except (OSError, UnicodeError):
            continue
    if len(candidates) != 1:
        raise ValueError("Expected one GNOME Shell process for this user; specify --pid")
    return candidates[0]

def parse_stat(stat, page_size):
    # Fields after the closing parenthesis begin with field 3 (state).
    fields = stat.rsplit(")", 1)[1].split()
    return int(fields[11]) + int(fields[12]), int(fields[19]), int(fields[21]) * page_size // 1024

def snapshot(pid):
    root = Path("/proc") / str(pid)
    if root.stat().st_uid != os.getuid() or (root / "comm").read_text().strip() != "gnome-shell":
        raise ValueError("PID must be a GNOME Shell process owned by the current user")
    ticks, start, rss = parse_stat((root / "stat").read_text(), os.sysconf("SC_PAGE_SIZE"))
    pss = None
    try:
        for line in (root / "smaps_rollup").read_text().splitlines():
            if line.startswith("Pss:"):
                pss = int(line.split()[1])
                break
    except OSError:
        pass
    return {"ticks": ticks, "start": start, "rss_kib": rss, "pss_kib": pss}

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("phase", choices=["disabled", "enabled", "updating"])
    parser.add_argument("--seconds", type=int, default=60)
    parser.add_argument("--pid", type=int)
    args = parser.parse_args()
    if not 1 <= args.seconds <= 3600 or (args.pid is not None and args.pid <= 0):
        parser.error("Use --seconds 1..3600 and a positive PID")
    try:
        pid = args.pid if args.pid is not None else shell_pid()
        before = snapshot(pid)
        t0 = time.monotonic()
        time.sleep(args.seconds)
        after = snapshot(pid)
        elapsed = time.monotonic() - t0
        if before["start"] != after["start"] or after["ticks"] < before["ticks"]:
            raise ValueError("Process changed during measurement; repeat the sample")
        percent = 100 * (after["ticks"] - before["ticks"]) / os.sysconf("SC_CLK_TCK") / elapsed
        print(json.dumps({"phase": args.phase, "seconds": round(elapsed, 3),
                          "cpu_percent_one_core": round(percent, 4),
                          "rss_kib": [before["rss_kib"], after["rss_kib"]],
                          "pss_kib": [before["pss_kib"], after["pss_kib"]]}, indent=2))
    except (OSError, ValueError, IndexError) as error:
        parser.exit(1, f"Measurement failed: {error}\n")

if __name__ == "__main__":
    main()
