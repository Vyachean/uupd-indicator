"""Exercise the actual inline promotion script with mocked GitHub, no network."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import textwrap
import unittest

ROOT = Path(__file__).resolve().parent.parent
CANDIDATE = "a" * 40
HEAD = "b" * 40
OTHER = "c" * 40
ZIP = b"test release ZIP"
DIGEST = hashlib.sha256(ZIP).hexdigest()
WORKFLOW = (ROOT / ".github/workflows/release.yml").read_text()
PROMOTE = textwrap.dedent(WORKFLOW.split("\n  promote:\n", 1)[1].split("        run: |\n", 1)[1])
RESOLVE = textwrap.dedent(WORKFLOW.split("\n  resolve:\n", 1)[1].split("        run: |\n", 1)[1].split("\n  build:\n", 1)[0])
GH = r'''#!/usr/bin/env python3
import json, os, pathlib, shutil, sys
args = sys.argv[1:]
base = pathlib.Path(os.environ["FIXTURE"])
if args[0] == "api":
    if args[1] == "--paginate":
        print(json.dumps([[{"tag_name":"v4","draft":False,"prerelease":True}]]))
    elif "/commits/" in args[1]:
        print(os.environ["CANDIDATE"])
    elif "/compare/" in args[1]:
        expected = f"/compare/{os.environ['CANDIDATE']}...{os.environ['GITHUB_SHA']}?per_page=1"
        if not args[1].endswith(expected):
            sys.exit(2)
        print(os.environ["MERGE_BASE"])
    elif "/releases/tags/" in args[1]:
        print(json.dumps({"tag_name":"v5","draft":False,"prerelease":True}))
    else:
        sys.exit(2)
elif args[:2] == ["release", "download"]:
    shutil.copytree(base / "fixture", args[args.index("--dir")+1], dirs_exist_ok=True)
elif args[:2] == ["release", "edit"]:
    if args != ["release","edit","v5","--prerelease=false","--latest","--title","v5"]:
        sys.exit(2)
    (base / "promoted").touch()
else:
    sys.exit(2)
'''

class PromotionTest(unittest.TestCase):
    def run_case(self, head, merge_base, accepted=DIGEST, success=True):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            assets = root / "fixture"
            assets.mkdir()
            (assets / "uupd-indicator.shell-extension.zip").write_bytes(ZIP)
            manifest = {"commit": CANDIDATE, "tag": "v5", "repository": "Vyachean/uupd-indicator",
                        "version": 5, "asset": "uupd-indicator.shell-extension.zip", "sha256": DIGEST}
            (assets / "release.json").write_text(json.dumps(manifest))
            (assets / "SHA256SUMS").write_text("".join(
                f"{hashlib.sha256(p.read_bytes()).hexdigest()}  {p.name}\n" for p in sorted(assets.iterdir())))
            gh = root / "gh"
            gh.write_text(GH)
            gh.chmod(0o755)
            env = {**os.environ, "PATH": str(root) + ":" + os.environ["PATH"],
                   "FIXTURE": str(root), "CANDIDATE": CANDIDATE, "GITHUB_SHA": head,
                   "MERGE_BASE": merge_base, "GH_REPO": "Vyachean/uupd-indicator",
                   "TAG": "v5", "ACCEPTED_SHA256": accepted}
            result = subprocess.run(["bash", "-c", PROMOTE], cwd=root, env=env,
                                    capture_output=True, text=True, timeout=20)
            self.assertEqual(result.returncode == 0, success, result.stdout + result.stderr)
            self.assertEqual((root / "promoted").exists(), success)

    def test_exact_commit(self):
        self.run_case(CANDIDATE, CANDIDATE)

    def test_main_advanced(self):
        self.run_case(HEAD, CANDIDATE)

    def test_unrelated_candidate(self):
        self.run_case(HEAD, OTHER, success=False)

    def test_wrong_digest(self):
        self.run_case(HEAD, CANDIDATE, "0" * 64, success=False)

class RequestTest(unittest.TestCase):
    def run_request(self, request, success=True, event="push", inputs=None):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / ".github").mkdir()
            (root / ".github/release-request.json").write_text(json.dumps(request))
            output = root / "output"
            env = {**os.environ, "GITHUB_EVENT_NAME": event, "GITHUB_OUTPUT": str(output),
                   "MODE": "", "TAG": "", "REVIEW_ACCEPTANCE": "", "ACCEPTED_SHA256": "",
                   **(inputs or {})}
            result = subprocess.run(["bash", "-c", RESOLVE], cwd=root, env=env,
                                    capture_output=True, text=True, timeout=10)
            self.assertEqual(result.returncode == 0, success, result.stdout + result.stderr)
            if success:
                return dict(line.split("=", 1) for line in output.read_text().splitlines())
            self.assertFalse(output.exists())

    def test_prerelease_request(self):
        self.assertEqual(self.run_request({"mode": "prerelease", "publish": True, "tag": "v5"}),
                         {"mode": "prerelease", "tag": "v5", "accepted_sha256": ""})

    def test_approved_promotion(self):
        request = {"mode": "promote", "publish": True, "tag": "v5",
                   "review_acceptance": True, "accepted_sha256": DIGEST}
        self.assertEqual(self.run_request(request),
                         {"mode": "promote", "tag": "v5", "accepted_sha256": DIGEST})
        for changes in ({"publish": False}, {"review_acceptance": False}, {"accepted_sha256": "bad"},
                        {"tag": "v5\\nmode=prerelease"}, {"mode": "unexpected"}):
            self.run_request({**request, **changes}, success=False)

    def test_manual_promotion(self):
        inputs = {"MODE": "promote", "TAG": "v5", "REVIEW_ACCEPTANCE": "true", "ACCEPTED_SHA256": DIGEST}
        self.assertEqual(self.run_request({}, event="workflow_dispatch", inputs=inputs)["mode"], "promote")
        self.run_request({}, event="workflow_dispatch", inputs={**inputs, "REVIEW_ACCEPTANCE": "false"}, success=False)

if __name__ == "__main__":
    unittest.main()
