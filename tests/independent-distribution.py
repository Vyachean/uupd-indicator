"""Exercise the shipped Bash script against the actual ZIP, fake GNOME and GitHub."""
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
import zipfile

ROOT = Path(__file__).resolve().parent.parent
UUID = "uupd-indicator@vyachean.github.io"
LEGACY = "uupd-indicator@projectbluefin.io"
ASSET = "uupd-indicator.shell-extension.zip"
BUILD_ARCHIVE = ROOT / "build-artifacts" / (UUID + ".shell-extension.zip")
DATA = BUILD_ARCHIVE.read_bytes()
with zipfile.ZipFile(io.BytesIO(DATA)) as z:
    META = json.loads(z.read("metadata.json"))

def digest(data):
    return hashlib.sha256(data).hexdigest()

def modified(changes=None, extra=None, omit=None):
    out = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(DATA)) as old, zipfile.ZipFile(out, "w") as new:
        for info in old.infolist():
            if info.filename == omit:
                continue
            data = old.read(info)
            if info.filename == "metadata.json" and changes:
                data = json.dumps({**META, **changes}).encode()
            new.writestr(info, data)
        if extra:
            new.writestr(*extra)
    return out.getvalue()

class Tests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.home = Path(self.tmp.name)
        self.target = self.home / "data/gnome-shell/extensions" / UUID
        self.bin = self.home / "bin"
        self.bin.mkdir()
        self.state = self.home / "enabled"
        self.state.write_text("")
        self.env = {**os.environ, "HOME": str(self.home), "XDG_DATA_HOME": str(self.home / "data"),
                    "PATH": str(self.bin) + ":" + os.environ["PATH"], "TEST_HOME": str(self.home)}
        self.stub("gnome-shell", 'echo "GNOME Shell 51.1"\n')
        self.stub("glib-compile-schemas", 'test ! -e "$TEST_HOME/fail-compile"\n')
        self.stub("gnome-extensions", """case "$1" in
list) cat "$TEST_HOME/enabled";;
disable) : >"$TEST_HOME/enabled";;
enable)
  if [ -e "$TEST_HOME/fail-enable" ]; then rm "$TEST_HOME/fail-enable"; exit 1; fi
  printf '%s\\n' "$2" >"$TEST_HOME/enabled";;
*) exit 1;;
esac
""")
        self.stub("curl", """dest=
while [ "$#" -gt 0 ]; do
  case "$1" in -o) dest=$2; shift 2;; --) shift; break;; *) shift;; esac
done
case "$1" in
*/releases/latest|*/releases/tags/*) cp "$TEST_HOME/latest.json" "$dest";;
*/release.json) cp "$TEST_HOME/manifest.json" "$dest";;
*.shell-extension.zip) cp "$TEST_HOME/remote.zip" "$dest";;
*) exit 1;;
esac
printf '200\\n'
""")

    def stub(self, name, content):
        p = self.bin / name
        p.write_text("#!/bin/bash\nset -eu\n" + content)
        p.chmod(0o755)

    def run_helper(self, *args, ok=True):
        p = subprocess.run(["bash", str(ROOT / "uupd-indicator-update.sh"), *args],
                           env=self.env, text=True, capture_output=True, timeout=20)
        self.assertEqual(p.returncode == 0, ok, p.stdout + p.stderr)
        return p

    def local(self, data=DATA, action="install", ok=True, checksum=None):
        p = self.home / "local.zip"
        p.write_bytes(data)
        return self.run_helper(action, "--zip", str(p), "--sha256", checksum or digest(data), ok=ok)

    def version(self):
        return json.loads((self.target / "metadata.json").read_text())["version"]

    def newer(self):
        v = META["version"] + 1
        return modified({"version": v, "version-name": str(v)})

    def test_install_update_rollback_uninstall(self):
        self.local()
        self.assertEqual(self.version(), META["version"])
        self.local()
        self.assertEqual(self.state.read_text(), "")
        self.local(self.newer(), "update")
        self.assertEqual(self.version(), META["version"] + 1)
        self.local(DATA, "update", ok=False)
        self.state.write_text(UUID + "\n")
        self.run_helper("rollback")
        self.assertEqual(self.version(), META["version"])
        self.assertEqual(self.state.read_text(), UUID + "\n")
        other = self.target.parent / "other@extension"
        other.mkdir()
        self.run_helper("uninstall")
        self.assertFalse(self.target.exists())
        self.assertTrue(other.exists())

    def test_bad_archive_and_legacy(self):
        for data in (modified({"uuid": "wrong"}), modified({"shell-version": ["50"]}),
                     modified(extra=("../evil", "bad")), modified(extra=("evil.sh", "bad")),
                     modified(omit="lib/systemdProvider.js")):
            self.local(data, ok=False)
        self.local(checksum="0" * 64, ok=False)
        self.state.write_text(LEGACY + "\n")
        self.local(ok=False)
        self.assertFalse(self.target.exists())

    def test_module_inventory_is_not_hardcoded(self):
        out = io.BytesIO()
        with zipfile.ZipFile(io.BytesIO(DATA)) as old, zipfile.ZipFile(out, "w") as new:
            for info in old.infolist():
                name = info.filename.replace("lib/systemdProvider.js", "lib/systemdReader.js")
                data = old.read(info)
                if info.filename.endswith(".js"):
                    data = data.replace(b"systemdProvider.js", b"systemdReader.js")
                new.writestr(name, data)
        self.local(out.getvalue())
        self.assertTrue((self.target / "lib/systemdReader.js").is_file())
        self.assertFalse((self.target / "lib/systemdProvider.js").exists())

    def test_failure_recovery(self):
        self.local()
        self.state.write_text(UUID + "\n")
        (self.target / "marker").write_text("original")
        (self.home / "fail-enable").touch()
        self.local(self.newer(), "update", ok=False)
        self.assertEqual(self.state.read_text(), UUID + "\n")
        self.assertEqual(self.version(), META["version"])
        self.assertEqual((self.target / "marker").read_text(), "original")
        (self.home / "fail-compile").touch()
        self.local(self.newer(), "update", ok=False)
        self.assertEqual(self.version(), META["version"])

    def test_reinstall(self):
        self.local()
        marker = self.target / "marker"
        marker.write_text("old files")
        self.local()
        self.assertTrue(marker.exists())
        path = self.home / "local.zip"
        path.write_bytes(DATA)
        self.run_helper("install", "--reinstall", "--zip", str(path), "--sha256", digest(DATA))
        self.assertFalse(marker.exists())
        self.assertEqual(self.version(), META["version"])
        self.assertFalse((self.home / "data/uupd-indicator/previous").exists())

    def test_reinstall_preserves_previous_version(self):
        self.local()
        self.local(self.newer(), "update")
        backup = self.home / "data/uupd-indicator/previous"
        before = (backup / "metadata.json").read_bytes()
        path = self.home / "local.zip"
        path.write_bytes(self.newer())
        args = ("update", "--reinstall", "--zip", str(path), "--sha256", digest(path.read_bytes()))
        self.state.write_text(UUID + "\n")
        (self.home / "fail-enable").touch()
        self.run_helper(*args, ok=False)
        self.assertEqual((backup / "metadata.json").read_bytes(), before)
        self.run_helper(*args)
        self.assertEqual((backup / "metadata.json").read_bytes(), before)
        self.run_helper("rollback")
        self.assertEqual(self.version(), META["version"])
        self.run_helper("rollback")
        self.assertEqual(self.version(), META["version"] + 1)

    def test_file_move_failure(self):
        self.local()
        self.state.write_text(UUID + "\n")
        (self.target / "marker").write_text("previous version")
        self.stub("mv", """case "$*" in
*/transaction.*/new* )
  if [ ! -e "$TEST_HOME/move-failed" ]; then
    touch "$TEST_HOME/move-failed"
    exit 1
  fi;;
esac
exec /usr/bin/mv "$@"
""")
        self.local(self.newer(), "update", ok=False)
        self.assertTrue((self.home / "move-failed").exists())
        self.assertEqual(self.version(), META["version"])
        self.assertEqual(self.state.read_text(), UUID + "\n")
        self.assertEqual((self.target / "marker").read_text(), "previous version")

    def test_interrupted_transaction(self):
        self.local()
        self.local(self.newer(), "update")
        self.state.write_text(UUID + "\n")
        (self.target / "marker").write_text("current")
        v = META["version"] + 2
        third = modified({"version": v, "version-name": str(v)})
        backup = self.home / "data/uupd-indicator/previous"
        (backup / "marker").write_text("older backup")
        for sig in ("TERM", "KILL"):
            marker = self.home / "interrupt-triggered"
            marker.unlink(missing_ok=True)
            self.stub("mv", f"""case "$*" in
*/transaction.*/new* )
  if [ ! -e "$TEST_HOME/interrupt-triggered" ]; then
    touch "$TEST_HOME/interrupt-triggered"
    /usr/bin/mv "$@"
    kill -{sig} "$PPID"
    exit 0
  fi;;
esac
exec /usr/bin/mv "$@"
""")
            self.local(third, "update", ok=False)
            self.assertTrue(marker.exists())
            if sig == "KILL":
                self.run_helper("check", ok=False)
                transactions = list((self.home / "data/uupd-indicator").glob("transaction.*/pending"))
                self.assertEqual(len(transactions), 1)
                snapshot_marker = transactions[0].parent / "old/marker"
                snapshot_marker.write_text("damaged")
                self.run_helper("recover", ok=False)
                self.assertEqual(self.version(), v)
                self.assertTrue(transactions[0].exists())
                snapshot_marker.write_text("current")
                self.run_helper("recover")
            self.assertEqual(self.version(), META["version"] + 1)
            self.assertEqual((self.target / "marker").read_text(), "current")
            self.assertEqual((backup / "marker").read_text(), "older backup")
            self.assertEqual(self.state.read_text(), UUID + "\n")
            self.assertIn("No interrupted installation", self.run_helper("recover").stdout)

    def test_release_assets(self):
        out = self.home / "release"
        cmd = ["python3", str(ROOT / "scripts/prepare-release.py")]
        archive = str(BUILD_ARCHIVE)
        tag = f"v{META['version']}"
        subprocess.run(cmd + [tag, "a" * 40, archive, str(out)], check=True)
        self.assertEqual((out / "uupd-indicator-update.sh").read_bytes(),
                         (ROOT / "uupd-indicator-update.sh").read_bytes())
        self.assertEqual(json.loads((out / "release.json").read_text())["sha256"], digest(DATA))
        self.assertEqual((out / ASSET).read_bytes(), DATA)
        self.assertFalse((out / "uupd-indicator-update.py").exists())
        p = subprocess.run(cmd + ["v999999", "a" * 40, archive, str(out)], capture_output=True)
        self.assertNotEqual(p.returncode, 0)

    def test_online(self):
        repo = "Vyachean/uupd-indicator"
        tag = f"v{META['version']}"
        latest = {"draft": False, "prerelease": False, "tag_name": tag,
                  "assets": [{"name": n, "browser_download_url": f"https://github.com/{repo}/releases/download/{tag}/{n}"}
                             for n in ("release.json", ASSET)]}
        manifest = {**META, "repository": repo, "tag": tag, "commit": "a"*40, "asset": ASSET, "sha256": digest(DATA)}
        (self.home / "latest.json").write_text(json.dumps(latest))
        (self.home / "manifest.json").write_text(json.dumps(manifest))
        (self.home / "remote.zip").write_bytes(DATA)
        self.assertIn("Update available", self.run_helper("check").stdout)
        self.run_helper("install")
        self.assertEqual(self.version(), META["version"])
        self.assertIn("No newer release", self.run_helper("check").stdout)
        latest["prerelease"] = True
        (self.home / "latest.json").write_text(json.dumps(latest))
        self.run_helper("check", ok=False)
        self.assertIn("Selected prerelease", self.run_helper("check", "--tag", tag).stdout)
        self.run_helper("update", "--tag", tag, "--reinstall")
        self.run_helper("check", "--tag", "v999999", ok=False)
        latest["draft"] = True
        (self.home / "latest.json").write_text(json.dumps(latest))
        self.run_helper("check", "--tag", tag, ok=False)
        self.run_helper("check", "--tag", "../invalid", ok=False)

if __name__ == "__main__":
    unittest.main()
