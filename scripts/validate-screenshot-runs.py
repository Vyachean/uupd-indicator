#!/usr/bin/env python3
"""Validate captured PNGs with Pillow and compare two isolated capture runs."""
from pathlib import Path
import sys

from PIL import Image, ImageChops, ImageDraw, ImageStat

names = (
    "running-indicator.png", "running-popup.png", "restart-required-indicator.png",
    "restart-required-popup.png", "failed-popup.png", "always-idle-indicator.png", "preferences.png",
)
documentation_names = (
    "doc-indicator.png", "doc-popup.png", "doc-restart-popup.png", "doc-restart-indicator.png", "doc-preferences.png",
)
expected_names = tuple(sorted((*names, *documentation_names)))
minimum = {
    "running-indicator.png": (20, 20),
    "restart-required-indicator.png": (20, 20),
    "always-idle-indicator.png": (20, 20),
    "running-popup.png": (200, 120),
    "restart-required-popup.png": (200, 120),
    "failed-popup.png": (200, 120),
    "preferences.png": (400, 300),
}


def validate(folder: Path) -> dict[str, Image.Image]:
    if not folder.is_dir():
        raise SystemExit(f"ERROR: capture run directory missing: {folder}")
    files = sorted(path.name for path in folder.glob("*.png"))
    if files != list(expected_names):
        raise SystemExit(f"ERROR: expected exact union of technical and documentation captures in {folder}: {files}")
    result = {}
    for name in names:
        path = folder / name
        try:
            image = Image.open(path).convert("RGB")
            image.load()
        except Exception as error:
            raise SystemExit(f"ERROR: cannot decode {name}: {error}") from error
        width, height = image.size
        dimensions = path.with_suffix(".json")
        try:
            import json
            bounds = json.loads(dimensions.read_text())
        except Exception as error:
            raise SystemExit(f"ERROR: missing or invalid actor/window bounds for {name}: {error}") from error
        if bounds != {"width": width, "height": height}:
            raise SystemExit(f"ERROR: {name} pixel dimensions {width}x{height} do not match captured bounds {bounds}")
        min_width, min_height = minimum[name]
        if width < min_width or height < min_height:
            raise SystemExit(f"ERROR: {name} has implausible scenario dimensions {width}x{height}")
        stats = ImageStat.Stat(image)
        colors = image.getcolors(maxcolors=1_000_000)
        distinct = len(colors) if colors is not None else 1_000_001
        if distinct < 8 or max(stats.stddev) < 3.0:
            raise SystemExit(f"ERROR: {name} lacks actual RGB variation (colors={distinct}, stddev={stats.stddev})")
        result[name] = image
        print(f"Validated {name}: {width}x{height}, {distinct} RGB colors")
    return result


def validate_documentation(folder: Path) -> dict[str, Image.Image]:
    result = {}
    for name in documentation_names:
        path = folder / name
        try:
            image = Image.open(path).convert("RGB")
            image.load()
            import json
            bounds = json.loads(path.with_suffix(".json").read_text())
        except Exception as error:
            raise SystemExit(f"ERROR: invalid documentation capture {name}: {error}") from error
        width, height = image.size
        if bounds != {"width": width, "height": height}:
            raise SystemExit(f"ERROR: documentation dimensions do not match bounds for {name}: {bounds}")
        minimum_width, minimum_height = (400, 100) if "indicator" in name else ((400, 300) if "preferences" in name else (400, 300))
        if width < minimum_width or height < minimum_height:
            raise SystemExit(f"ERROR: documentation framing too small for {name}: {width}x{height}")
        stats = ImageStat.Stat(image)
        colors = image.getcolors(maxcolors=1_000_000)
        if (len(colors) if colors is not None else 1_000_001) < 8 or max(stats.stddev) < 3:
            raise SystemExit(f"ERROR: documentation capture is blank or lacks variation: {name}")
        result[name] = image
        print(f"Validated documentation {name}: {width}x{height}")
    return result


if len(sys.argv) not in (3, 4):
    raise SystemExit("Usage: validate-screenshot-runs.py RUN_A RUN_B [OUTPUT_DIR]")

first, second = map(Path, sys.argv[1:3])
images_a = validate(first)
images_b = validate(second)
docs_a = validate_documentation(first)
docs_b = validate_documentation(second)
for name in names:
    a, b = images_a[name], images_b[name]
    if a.size != b.size:
        raise SystemExit(f"ERROR: repeat capture dimensions differ for {name}: {a.size} vs {b.size}")
    difference = ImageChops.difference(a, b)
    mean = sum(ImageStat.Stat(difference).mean) / 3
    if mean > 8.0:
        raise SystemExit(f"ERROR: repeat capture differs too much for {name}: mean RGB delta {mean:.2f}")
    print(f"Repeat-run comparison {name}: mean RGB delta {mean:.2f}")

for name in documentation_names:
    a, b = docs_a[name], docs_b[name]
    if a.size != b.size:
        raise SystemExit(f"ERROR: documentation repeat capture dimensions differ for {name}: {a.size} vs {b.size}")
    difference = ImageChops.difference(a, b)
    if name in ("doc-indicator.png", "doc-restart-indicator.png"):
        # GNOME's live clock is centered in the top panel. Ignore only this
        # small region when checking repeatability; keep the captured image intact.
        width, height = difference.size
        clock_width, clock_height = min(240, width), min(48, height)
        left = (width - clock_width) // 2
        ImageDraw.Draw(difference).rectangle(
            (left, 0, left + clock_width - 1, clock_height - 1), fill=(0, 0, 0),
        )
    mean = sum(ImageStat.Stat(difference).mean) / 3
    if mean > 8.0:
        raise SystemExit(f"ERROR: documentation repeat capture differs too much for {name}: mean RGB delta {mean:.2f}")
    print(f"Documentation repeat-run comparison {name}: mean RGB delta {mean:.2f}")

if len(sys.argv) == 4:
    output = Path(sys.argv[3])
    output.mkdir(parents=True, exist_ok=True)
    for name, image in images_b.items():
        image.save(output / name, format="PNG", optimize=True)
    documentation = output / "documentation"
    documentation.mkdir(parents=True, exist_ok=True)
    mapping = {
        "doc-indicator.png": "screenshot1.png",
        "doc-popup.png": "screenshot2.png",
        "doc-restart-popup.png": "screenshot3.png",
        "doc-restart-indicator.png": "screenshot-reboot-required-indicator.png",
        "doc-preferences.png": "screenshot-preferences.png",
    }
    for source, target in mapping.items():
        docs_b[source].save(documentation / target, format="PNG", optimize=True)
