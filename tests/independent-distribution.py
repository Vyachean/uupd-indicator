"""Exercise the real packaged archive with isolated user directories and mock GNOME commands."""
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import zipfile

ROOT = Path(__file__).resolve().parent.parent

def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module

u = load("updater", ROOT / "uupd-indicator-update.py")
release = load("release", ROOT / "scripts/prepare-release.py")
ARCHIVE = ROOT / "build-artifacts" / u.ASSET
DATA = ARCHIVE.read_bytes()
META = u.inspect_archive(DATA, "51")

def modified(meta_changes=None, extra=None):
    out = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(DATA)) as old, zipfile.ZipFile(out, "w") as new:
        for info in old.infolist():
            data = old.read(info)
            if info.filename == "metadata.json" and meta_changes:
                data = json.dumps({**META, **meta_changes}).encode()
            new.writestr(info, data)
        if extra:
            new.writestr(*extra)
    return out.getvalue()

class Tests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name) / "state"
        self.root.mkdir()
        self.target = Path(self.tmp.name) / "extensions" / u.UUID
        self.active = set()
        self.commands = []
        self.fail_enable = False
        self.fail_compile = False

    def tearDown(self):
        self.tmp.cleanup()

    def command(self, *args):
        self.commands.append(args)
        if args[0] == "glib-compile-schemas" and self.fail_compile:
            raise subprocess.CalledProcessError(1, args)
        if args[:2] == ("gnome-extensions", "enable"):
            if self.fail_enable:
                self.fail_enable = False
                raise subprocess.CalledProcessError(1, args)
            self.active.add(args[2])
        if args[:2] == ("gnome-extensions", "disable"):
            self.active.discard(args[2])

    def apply(self, data=DATA):
        return u.apply(data, u.inspect_archive(data, "51"), self.target, self.root,
                       lambda: set(self.active), self.command)

    def new_data(self):
        return modified({"version": META["version"] + 1, "version-name": str(META["version"] + 1)})

    def test_invalid_archives(self):
        for data in (modified({"uuid": "wrong"}), modified(extra=("../evil", "no")),
                     modified(extra=("evil.sh", "no")), modified({"shell-version": ["50"]})):
            with self.assertRaises(u.Problem):
                u.inspect_archive(data, "51")
        with self.assertRaises(u.Problem):
            u.verify_digest(DATA, "0" * 64)
        with self.assertRaises(u.Problem):
            u.verify_digest(DATA, None)
        u.verify_digest(DATA, u.digest(DATA))

    def test_install_update_disabled_and_downgrade(self):
        self.assertTrue(self.apply())
        self.assertFalse(self.apply())
        self.assertEqual(self.active, set())
        self.assertTrue(self.apply(self.new_data()))
        self.assertEqual(self.active, set())
        self.assertEqual(u.installed_meta(self.root / "previous")["version"], META["version"])
        with self.assertRaises(u.Problem):
            self.apply()
        self.assertEqual(u.installed_meta(self.target)["version"], META["version"] + 1)

    def test_failure_restore_enabled(self):
        self.apply()
        self.active.add(u.UUID)
        (self.target / "marker").write_text("original")
        self.fail_enable = True
        with self.assertRaises(subprocess.CalledProcessError):
            self.apply(self.new_data())
        self.assertEqual(self.active, {u.UUID})
        self.assertEqual((self.target / "marker").read_text(), "original")
        self.fail_compile = True
        with self.assertRaises(subprocess.CalledProcessError):
            self.apply(self.new_data())
        self.assertEqual(u.installed_meta(self.target)["version"], META["version"])

    def test_legacy_and_unrelated_directory(self):
        self.active.add(u.LEGACY)
        with self.assertRaises(u.Problem):
            self.apply()
        self.assertFalse(self.target.exists())
        other = self.target.parent / "other@extension"
        other.mkdir(parents=True)
        self.active.clear()
        self.apply()
        self.assertTrue(other.is_dir())

    def test_rollback_and_uninstall(self):
        self.apply()
        self.apply(self.new_data())
        self.active.add(u.UUID)
        with patch.object(u, "shell_version", return_value="51"):
            u.rollback(self.target, self.root, lambda: set(self.active), self.command)
        self.assertEqual(u.installed_meta(self.target)["version"], META["version"])
        self.assertEqual(self.active, {u.UUID})
        other = self.target.parent / "unrelated@extension"
        other.mkdir()
        u.uninstall(self.target, lambda: set(self.active), self.command)
        self.assertFalse(self.target.exists())
        self.assertTrue(other.is_dir())
        self.assertTrue((self.root / "previous").is_dir())
        self.assertEqual(self.active, set())

    def test_manifest_and_stable_origin(self):
        tag = f"v{META['version']}"
        out = self.root / "release"
        release.prepare(tag, "a" * 40, ARCHIVE, out)
        manifest = json.loads((out / u.MANIFEST).read_text())
        self.assertEqual(manifest["sha256"], u.digest(DATA))
        with self.assertRaises(ValueError):
            release.prepare("v99999", "a" * 40, ARCHIVE, out)
        assets = [{"name": n, "browser_download_url": f"https://github.com/{u.REPO}/releases/download/{tag}/{n}"}
                  for n in (u.ASSET, u.MANIFEST)]
        response = {"draft": False, "prerelease": False, "tag_name": tag, "assets": assets}
        def fetch(url, _limit):
            return json.dumps(response if "api.github.com" in url else manifest).encode()
        self.assertEqual(u.release_info(fetch)[0], manifest)
        response["prerelease"] = True
        with self.assertRaises(u.Problem):
            u.release_info(fetch)
        response["prerelease"] = False
        manifest.pop("sha256")
        with self.assertRaises(u.Problem):
            u.release_info(fetch)
        with self.assertRaises(u.Problem):
            u.check_url("http://github.com/example")
        with self.assertRaises(u.Problem):
            u.check_url("https://github.com.evil.example/foo")

if __name__ == "__main__":
    unittest.main()
