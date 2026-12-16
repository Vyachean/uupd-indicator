#!/usr/bin/env python3
"""Exercise diagnostics with mocked host commands and literal unusual paths."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parent.parent
UUID = "uupd-indicator@vyachean.github.io"


class HostDiagnostics(unittest.TestCase):
    def test_literal_paths_and_read_only(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            repo = root / "checkout with ' quote"
            scripts = repo / "scripts"
            scripts.mkdir(parents=True)
            script = scripts / "collect-host-diagnostics.sh"
            shutil.copyfile(ROOT / "scripts" / script.name, script)
            data = root / "data with ' quote"
            target = data / "gnome-shell/extensions" / UUID
            target.mkdir(parents=True)
            (target / "metadata.json").write_text("installed-marker")
            source = repo / "dist" / UUID
            source.mkdir(parents=True)
            (source / "metadata.json").write_text("source-marker")
            bin_dir = root / "bin"
            bin_dir.mkdir()
            log = root / "commands"
            for name in ("gnome-shell", "gjs", "gnome-extensions", "systemctl", "busctl", "journalctl"):
                command = bin_dir / name
                command.write_text('#!/bin/bash\nprintf "%s" "$0" >> "$COMMAND_LOG"\nprintf " <%s>" "$@" >> "$COMMAND_LOG"\nprintf "\\n" >> "$COMMAND_LOG"\ncase "$0" in */systemctl) echo unavailable; exit 7;; */journalctl) echo journal-unavailable >&2; exit 8;; esac\n')
                command.chmod(0o755)
            report = root / "report.md"
            since = "literal'; echo not-a-command; #"
            env = dict(os.environ, PATH=f"{bin_dir}:{os.environ['PATH']}", XDG_DATA_HOME=str(data),
                       UUID=UUID, REPORT=str(report), SINCE=since, SMOKE_TOGGLE="0",
                       INSTALL_SYMLINK="0", COMMAND_LOG=str(log))
            result = subprocess.run(["bash", str(script)], env=env, capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            contents = report.read_text()
            self.assertIn("source-marker", contents)
            self.assertIn("installed-marker", contents)
            self.assertIn("exit=7", contents)
            self.assertIn("exit=8", contents)
            self.assertIn(f"<{since}>", log.read_text())
            self.assertNotIn("<disable>", log.read_text())
            self.assertNotIn("<enable>", log.read_text())
            result = subprocess.run(["bash", str(script)], env=dict(env, INSTALL_SYMLINK="1"),
                                    capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertFalse(target.is_symlink())
            self.assertEqual((target / "metadata.json").read_text(), "installed-marker")


if __name__ == "__main__":
    unittest.main()
