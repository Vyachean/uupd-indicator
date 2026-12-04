#!/usr/bin/env python3
"""Build a release manifest from a verified archive and explicit tag/commit."""
import importlib.util
import json
from pathlib import Path
import re
import shutil
import sys

root = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("updater", root / "scripts/archive_validation.py")
updater = importlib.util.module_from_spec(spec)
spec.loader.exec_module(updater)


def prepare(tag, commit, archive, out):
    if not re.fullmatch(r"[a-f0-9]{40}", commit):
        raise ValueError("Invalid source commit")
    data = archive.read_bytes()
    meta = updater.inspect_archive(data)
    if tag != f"v{meta['version']}":
        raise ValueError("Tag and metadata version disagree")
    out.mkdir(parents=True, exist_ok=True)
    (out / updater.ASSET).write_bytes(data)
    shutil.copyfile(root / "uupd-indicator-update.sh", out / "uupd-indicator-update.sh")
    manifest = {k: meta[k] for k in ("uuid", "version", "version-name", "shell-version", "settings-schema")}
    manifest.update(repository=updater.REPO, tag=tag, commit=commit, asset=updater.ASSET,
                    sha256=updater.digest(data))
    (out / updater.MANIFEST).write_text(json.dumps(manifest, indent=2) + "\n")


if __name__ == "__main__":
    if len(sys.argv) != 5:
        raise SystemExit("usage: prepare-release.py TAG COMMIT ARCHIVE OUTPUT_DIRECTORY")
    prepare(sys.argv[1], sys.argv[2], Path(sys.argv[3]), Path(sys.argv[4]))
