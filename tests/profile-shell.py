"""Offline tests for the host sampler's procfs field mapping."""
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("profile_shell", Path(__file__).resolve().parent.parent / "scripts/profile-shell.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

class ProfileTest(unittest.TestCase):
    def test_stat_fields(self):
        fields = ["S"] + ["0"] * 21
        fields[11] = "120"
        fields[12] = "30"
        fields[19] = "123456"
        fields[21] = "256"
        self.assertEqual(module.parse_stat("123 (shell ) name) " + " ".join(fields), 4096),
                         (150, 123456, 1024))

    def test_truncated_stat(self):
        with self.assertRaises(IndexError):
            module.parse_stat("123 (gnome-shell) S 0", 4096)

if __name__ == "__main__":
    unittest.main()
