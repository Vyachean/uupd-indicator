#!/usr/bin/env python3
"""Validate the archive layout emitted for GNOME Extensions."""
import json
import re
import sys
import zipfile

EXPECTED_UUID = "uupd-indicator@vyachean.github.io"
REQUIRED_FILES = {
    "metadata.json",
    "extension.js",
    "prefs.js",
    "stylesheet.css",
    "LICENSE",
    "NOTICE",
    "schemas/org.gnome.shell.extensions.uupd-indicator.gschema.xml",
}


def main(path: str) -> None:
    with zipfile.ZipFile(path) as archive:
        names = {name for name in archive.namelist() if not name.endswith("/")}
        if any(name.startswith("/") or ".." in name.split("/") for name in names):
            raise SystemExit("archive contains an unsafe path")
        missing = REQUIRED_FILES - names
        if missing:
            raise SystemExit(f"archive is missing required files: {', '.join(sorted(missing))}")
        metadata = json.loads(archive.read("metadata.json"))
        if metadata.get("uuid") != EXPECTED_UUID:
            raise SystemExit("archive metadata UUID does not match expected extension")
        if metadata.get("shell-version") != ["51"]:
            raise SystemExit("archive metadata shell-version must be exactly ['51']")
        if "version" in metadata:
            raise SystemExit("EGO assigns the numeric version field; omit it from uploads")
        version_name = metadata.get("version-name")
        if not isinstance(version_name, str) or not re.fullmatch(r"[a-zA-Z0-9 .]{1,16}", version_name) or not re.search(r"[a-zA-Z0-9]", version_name):
            raise SystemExit("invalid version-name")
        if "GNU GENERAL PUBLIC LICENSE" not in archive.read("LICENSE").decode("utf-8"):
            raise SystemExit("archive license is missing the GPL text")
        for name in names:
            if not name.endswith(".js"):
                continue
            source = archive.read(name).decode("utf-8")
            for imported in re.findall(r"(?:from\s*|import\s*(?:\(\s*)?)['\"]([^'\"]+)['\"]", source):
                if imported.startswith(("gi://", "resource://", "/")):
                    continue
                resolved = "/".join(name.split("/")[:-1] + imported.split("/"))
                parts = []
                for component in resolved.split("/"):
                    if component == "..":
                        if parts:
                            parts.pop()
                    elif component != ".":
                        parts.append(component)
                if "/".join(parts) not in names:
                    raise SystemExit(f"archive is missing local import {imported!r} referenced by {name}")
        print(f"Verified {path}: {len(names)} files, UUID {EXPECTED_UUID}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit(f"usage: {sys.argv[0]} ARCHIVE.zip")
    main(sys.argv[1])
