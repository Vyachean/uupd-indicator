#!/usr/bin/env python3
"""User-level installation of the independent uupd-indicator releases (GPLv3)."""
import argparse
import contextlib
import fcntl
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request
import zipfile

REPO = "Vyachean/uupd-indicator"
UUID = "uupd-indicator@vyachean.github.io"
LEGACY = "uupd-indicator@projectbluefin.io"
ASSET = UUID + ".shell-extension.zip"
MANIFEST = "release.json"
SCHEMA = "schemas/org.gnome.shell.extensions.uupd-indicator.gschema.xml"
REQUIRED = {"metadata.json", "extension.js", "prefs.js", "stylesheet.css", "LICENSE", "NOTICE", SCHEMA}
LIMIT = 16 * 1024 * 1024
HOSTS = {"api.github.com", "github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com"}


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


class SafeRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        check_url(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def check_url(url):
    p = urllib.parse.urlsplit(url)
    require(p.scheme == "https" and p.netloc in HOSTS, "Unexpected download origin")


def download(url, limit=LIMIT):
    check_url(url)
    request = urllib.request.Request(url, headers={"User-Agent": "uupd-indicator-updater/1",
                                                   "Accept": "application/json" if "api.github.com" in url else "*/*"})
    with urllib.request.build_opener(SafeRedirect()).open(request, timeout=15) as response:
        check_url(response.geturl())
        data = response.read(limit + 1)
    require(len(data) <= limit, "Download exceeds size limit")
    return data


def release_info(fetch=download):
    release = json.loads(fetch(f"https://api.github.com/repos/{REPO}/releases/latest", 1024 * 1024))
    require(isinstance(release, dict) and release.get("draft") is False
            and release.get("prerelease") is False, "No stable release")
    tag = release.get("tag_name")
    require(isinstance(tag, str) and re.fullmatch(r"v[1-9][0-9]*", tag), "Invalid release tag")
    urls = {}
    for name in (ASSET, MANIFEST):
        matches = [a for a in release.get("assets", []) if a.get("name") == name]
        url = f"https://github.com/{REPO}/releases/download/{tag}/{name}"
        require(len(matches) == 1 and matches[0].get("browser_download_url") in (url, url.replace("@", "%40")),
                f"Missing or unexpected release asset: {name}")
        urls[name] = url
    manifest = json.loads(fetch(urls[MANIFEST], 64 * 1024))
    require(isinstance(manifest, dict) and manifest.get("repository") == REPO
            and manifest.get("tag") == tag and manifest.get("asset") == ASSET
            and isinstance(manifest.get("commit"), str)
            and re.fullmatch(r"[a-f0-9]{40}", manifest["commit"]), "Invalid release manifest")
    validate_meta(manifest)
    require(manifest["version"] == int(tag[1:]), "Tag and manifest version mismatch")
    require(isinstance(manifest.get("sha256"), str) and re.fullmatch(r"[a-f0-9]{64}", manifest["sha256"]),
            "Release digest missing or invalid")
    return manifest, urls[ASSET]


def run(*args):
    return subprocess.run(args, check=True, text=True, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, timeout=30).stdout.strip()


def shell_version():
    version = run("gnome-shell", "--version")
    match = re.search(r"GNOME Shell ([0-9]+)(?:[.\s]|$)", version)
    require(match, "Cannot determine GNOME Shell version")
    return match[1]


def enabled():
    return set(run("gnome-extensions", "list", "--enabled").splitlines())


def data_home():
    value = os.environ.get("XDG_DATA_HOME")
    return Path(value) if value and Path(value).is_absolute() else Path.home() / ".local/share"


def installed_meta(target):
    require(not target.is_symlink(), "Refusing to replace a symlinked extension; remove source checkout manually")
    if not target.exists():
        return None
    require(target.is_dir(), "Installed extension is not a directory")
    return validate_meta(json.loads((target / "metadata.json").read_text()))


@contextlib.contextmanager
def locked(root):
    root.mkdir(parents=True, exist_ok=True, mode=0o700)
    with (root / "lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield


def apply(data, meta, target, root, get_enabled=enabled, command=run):
    previous = installed_meta(target)
    if previous:
        require(meta["version"] >= previous["version"], "Downgrade refused; use explicit rollback")
        if meta["version"] == previous["version"]:
            return False
    active = get_enabled()
    require(LEGACY not in active, "Disable the legacy UUID and log out/in before installing")
    was_enabled = UUID in active
    require(not was_enabled or previous is not None, "An enabled system copy exists; resolve duplicate installation first")
    target.parent.mkdir(parents=True, exist_ok=True)
    backup = root / "previous"
    require(not backup.is_symlink(), "Unsafe rollback path")
    with tempfile.TemporaryDirectory(prefix="transaction-", dir=root) as tmp:
        temp = Path(tmp)
        staged = temp / "new"
        old = temp / "old"
        prior_backup = temp / "prior-backup"
        staged.mkdir()
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            archive.extractall(staged)
        # Never trust a precompiled schema; compile from the verified XML.
        (staged / "schemas/gschemas.compiled").unlink(missing_ok=True)
        command("glib-compile-schemas", "--strict", str(staged / "schemas"))
        disabled = False
        installed = False
        moved = False
        rotated = False
        try:
            if was_enabled:
                command("gnome-extensions", "disable", UUID)
                disabled = True
            if previous:
                target.rename(old)
                moved = True
            staged.rename(target)
            installed = True
            if was_enabled:
                command("gnome-extensions", "enable", UUID)
            if moved:
                if backup.exists():
                    backup.rename(prior_backup)
                    rotated = True
                old.rename(backup)
        except Exception:
            if installed:
                if was_enabled:
                    with contextlib.suppress(Exception):
                        command("gnome-extensions", "disable", UUID)
                shutil.rmtree(target)
            if moved and old.exists():
                old.rename(target)
            if rotated and prior_backup.exists():
                prior_backup.rename(backup)
            if disabled:
                command("gnome-extensions", "enable", UUID)
            raise
    return True


def rollback(target, root, get_enabled=enabled, command=run):
    backup = root / "previous"
    require(installed_meta(target) is not None and installed_meta(backup) is not None,
            "No installed previous version available")
    validate_meta(installed_meta(backup), shell_version())
    active = get_enabled()
    require(LEGACY not in active, "Disable the legacy UUID and log out/in first")
    was_enabled = UUID in active
    with tempfile.TemporaryDirectory(prefix="rollback-", dir=root) as tmp:
        if was_enabled:
            command("gnome-extensions", "disable", UUID)
        current = Path(tmp) / "current"
        moved = restored = False
        try:
            target.rename(current)
            moved = True
            backup.rename(target)
            restored = True
            if was_enabled:
                command("gnome-extensions", "enable", UUID)
            current.rename(backup)
        except Exception:
            if restored:
                target.rename(backup)
            if moved:
                current.rename(target)
            if was_enabled:
                command("gnome-extensions", "enable", UUID)
            raise


def uninstall(target, get_enabled=enabled, command=run):
    if installed_meta(target) is not None:
        if UUID in get_enabled():
            command("gnome-extensions", "disable", UUID)
        shutil.rmtree(target)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("check", "install", "update", "rollback", "uninstall"))
    parser.add_argument("--zip", type=Path, help="Local GNOME archive (install/update only)")
    parser.add_argument("--sha256", help="Expected SHA-256 for local archive")
    args = parser.parse_args()
    require((args.zip is None) == (args.sha256 is None), "--zip and --sha256 must be used together")
    require(args.zip is None or args.action in ("install", "update"), "Local ZIP is only for install/update")
    root = data_home() / "uupd-indicator"
    target = data_home() / "gnome-shell/extensions" / UUID
    with locked(root):
        if args.action == "uninstall":
            uninstall(target)
            print("Uninstalled this UUID. Settings and rollback files retained.")
            return
        if args.action == "rollback":
            rollback(target, root)
            print("Previous version restored. Log out and back in.")
            return
        shell = shell_version()
        previous = installed_meta(target)
        if args.action == "update":
            require(previous is not None, "Not installed; use install")
        if args.zip:
            require(args.zip.stat().st_size <= LIMIT, "Archive too large")
            data = args.zip.read_bytes()
            verify_digest(data, args.sha256)
            meta = inspect_archive(data, shell)
        else:
            manifest, url = release_info()
            validate_meta(manifest, shell)
            version = manifest["version"]
            if args.action == "check":
                current = previous["version"] if previous else None
                status = "available" if current is None or version > current else "up to date or ahead of release"
                print(f"Installed: {current}; latest: {version} ({status})")
                return
            if previous:
                require(version >= previous["version"], "Downgrade refused")
                if version == previous["version"]:
                    print("Already installed.")
                    return
            data = download(url)
            verify_digest(data, manifest["sha256"])
            meta = inspect_archive(data, shell)
            require(all(meta[k] == manifest[k] for k in ("uuid", "version", "version-name", "shell-version")),
                    "Manifest and ZIP metadata disagree")
        if apply(data, meta, target, root):
            print("Installed. Log out and back in to load the new code.")
            if previous is None:
                print(f"Then enable: gnome-extensions enable {UUID}")
        else:
            print("Already installed.")


if __name__ == "__main__":
    try:
        main()
    except (Problem, OSError, ValueError, KeyError, TypeError, zipfile.BadZipFile,
            subprocess.SubprocessError, urllib.error.URLError) as error:
        print(f"uupd-indicator: {error}", file=sys.stderr)
        sys.exit(1)
