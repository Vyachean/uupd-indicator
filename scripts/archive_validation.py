#!/usr/bin/env python3
"""Build-time ZIP validation; not distributed as an end-user updater (GPLv3)."""
import hashlib
import io
import json
import re
import stat
import zipfile

REPO = "Vyachean/uupd-indicator"
UUID = "uupd-indicator@vyachean.github.io"
LEGACY = "uupd-indicator@projectbluefin.io"
ASSET = "uupd-indicator.shell-extension.zip"
MANIFEST = "release.json"
SCHEMA = "schemas/org.gnome.shell.extensions.uupd-indicator.gschema.xml"
REQUIRED = {"metadata.json", "extension.js", "prefs.js", "stylesheet.css", "LICENSE", "NOTICE", SCHEMA}
LIMIT = 16 * 1024 * 1024


class Problem(Exception):
    pass


def require(condition, message):
    if not condition:
        raise Problem(message)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def verify_digest(data, expected):
    require(isinstance(expected, str) and re.fullmatch(r"[a-fA-F0-9]{64}", expected),
            "A valid SHA-256 is required")
    require(digest(data) == expected.lower(), "SHA-256 mismatch")


def validate_meta(meta, shell=None):
    require(isinstance(meta, dict) and meta.get("uuid") == UUID, "Wrong extension UUID")
    version = meta.get("version")
    require(type(version) is int and version > 0 and meta.get("version-name") == str(version),
            "Invalid numeric release version")
    versions = meta.get("shell-version")
    require(isinstance(versions, list) and bool(versions)
            and all(isinstance(v, str) and re.fullmatch(r"[0-9]+", v) for v in versions)
            and len(versions) == len(set(versions)), "Invalid Shell version list")
    if shell is not None:
        require(shell in versions, f"GNOME Shell {shell} is unsupported")
    require(meta.get("settings-schema") == "org.gnome.shell.extensions.uupd-indicator",
            "Unexpected settings schema")
    return meta


def inspect_archive(data, shell=None):
    require(len(data) <= LIMIT, "Archive too large")
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        members = archive.infolist()
        require(len(members) <= 128, "Too many archive entries")
        require(sum(m.file_size for m in members) <= LIMIT, "Uncompressed archive too large")
        names = set()
        seen = set()
        for m in members:
            name = m.filename.rstrip("/")
            parts = name.split("/")
            mode = stat.S_IFMT(m.external_attr >> 16)
            require(name and all(p not in ("", ".", "..") for p in parts)
                    and "\\" not in name and ":" not in name
                    and not any(ord(c) < 32 for c in name)
                    and name not in seen, "Unsafe or duplicate archive path")
            seen.add(name)
            require(mode in (0, stat.S_IFDIR if m.is_dir() else stat.S_IFREG),
                    "Special files are not allowed")
            if m.is_dir():
                require(name in ("schemas", "lib"), "Unexpected archive directory")
                continue
            require(name in REQUIRED or name == "schemas/gschemas.compiled"
                    or re.fullmatch(r"lib/[A-Za-z0-9_-]+\.js", name),
                    f"Unexpected archive member: {name}")
            names.add(name)
        require(REQUIRED <= names, "Archive missing required files")
        require(archive.testzip() is None, "Corrupt ZIP member")
        meta = validate_meta(json.loads(archive.read("metadata.json")), shell)
        require(b"GNU GENERAL PUBLIC LICENSE" in archive.read("LICENSE"), "Missing GPL license")
        for name in names:
            if not name.endswith(".js"):
                continue
            source = archive.read(name).decode("utf-8")
            for imported in re.findall(r"""(?:from\s*|import\s*(?:\(\s*)?)['"]([^'"]+)['"]""", source):
                if imported.startswith(("gi://", "resource://")):
                    continue
                import posixpath
                require(imported.startswith("./") or imported.startswith("../"),
                        "Unexpected JavaScript import")
                require(posixpath.normpath(posixpath.join(posixpath.dirname(name), imported)) in names,
                        f"Missing local import: {imported}")
        return meta

