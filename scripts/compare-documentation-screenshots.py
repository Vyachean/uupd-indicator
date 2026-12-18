#!/usr/bin/env python3
"""Compare candidate documentation screenshots to the published pixels."""
from pathlib import Path
import sys

from PIL import Image, ImageChops, ImageStat


if len(sys.argv) != 3:
    raise SystemExit("Usage: compare-documentation-screenshots.py CANDIDATES PUBLISHED")

candidates, published = map(Path, sys.argv[1:])
names = (
    "screenshot1.png", "screenshot2.png", "screenshot3.png",
    "screenshot-reboot-required-indicator.png", "screenshot-preferences.png",
)
changed = False
for name in names:
    candidate_path = candidates / name
    published_path = published / name
    if not candidate_path.is_file():
        raise SystemExit(f"Candidate image missing: {candidate_path}")
    candidate = Image.open(candidate_path).convert("RGBA")
    candidate.load()
    if not published_path.is_file():
        print(f"Changed: {name} (no published image)")
        changed = True
        continue
    current = Image.open(published_path).convert("RGBA")
    current.load()
    if candidate.size != current.size:
        print(f"Changed: {name} (dimensions {current.size} -> {candidate.size})")
        changed = True
        continue
    difference = ImageChops.difference(candidate, current)
    mean = sum(ImageStat.Stat(difference).mean) / 4
    if mean > 0.5:
        print(f"Changed: {name} (mean decoded-pixel delta {mean:.3f})")
        changed = True
    else:
        print(f"Unchanged: {name} (mean decoded-pixel delta {mean:.3f})")

raise SystemExit(0 if changed else 3)
