#!/usr/bin/env python3
"""Validate the exact standalone package with the same rules as the installer."""
import importlib.util
from pathlib import Path
import sys

root = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("updater", root / "scripts/archive_validation.py")
updater = importlib.util.module_from_spec(spec)
spec.loader.exec_module(updater)

if len(sys.argv) != 2:
    raise SystemExit(f"usage: {sys.argv[0]} ARCHIVE.zip")
path = Path(sys.argv[1])
if path.stat().st_size > updater.LIMIT:
    raise SystemExit("archive too large")
meta = updater.inspect_archive(path.read_bytes())
if meta["shell-version"] != ["51"]:
    raise SystemExit("archive metadata shell-version must be exactly ['51']")
print(f"Verified {path}: UUID {meta['uuid']}, version {meta['version']}")
