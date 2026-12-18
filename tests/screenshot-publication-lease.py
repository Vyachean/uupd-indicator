#!/usr/bin/env python3
"""Exercise the explicit lease used by documentation screenshot publication."""

import subprocess
import tempfile
from pathlib import Path


BRANCH = "automation/documentation-screenshots"
REF = f"refs/heads/{BRANCH}"


def git(directory: Path, *args: str, check: bool = True) -> str:
    result = subprocess.run(
        ["git", *args], cwd=directory, check=check, text=True,
        stdout=subprocess.PIPE, stderr=subprocess.PIPE,
    )
    return result.stdout.strip()


def commit(directory: Path, content: str) -> str:
    (directory / "snapshot.txt").write_text(content, encoding="utf-8")
    git(directory, "add", "snapshot.txt")
    git(directory, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
        "commit", "-m", content)
    return git(directory, "rev-parse", "HEAD")


def remote_sha(worktree: Path, remote: Path) -> str:
    result = git(worktree, "ls-remote", "--heads", str(remote), REF)
    return result.split("\t", 1)[0] if result else ""


def push(worktree: Path, remote: Path, expected: str, *, check: bool = True) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["git", "push", f"--force-with-lease={REF}:{expected}", str(remote), f"HEAD:{REF}"],
        cwd=worktree, check=check, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
    )


def main() -> None:
    with tempfile.TemporaryDirectory(prefix="screenshot-lease-") as temporary:
        root = Path(temporary)
        remote = root / "remote.git"
        git(root, "init", "--bare", str(remote))
        publisher = root / "publisher"
        git(root, "init", str(publisher))
        git(publisher, "remote", "add", "origin", str(remote))

        # An empty expected SHA permits creation only while the branch is absent.
        commit(publisher, "first")
        assert remote_sha(publisher, remote) == ""
        push(publisher, remote, "")
        first_sha = git(publisher, "rev-parse", "HEAD")
        assert remote_sha(publisher, remote) == first_sha

        # A previously observed SHA permits an update to that exact branch head.
        expected = remote_sha(publisher, remote)
        commit(publisher, "second")
        push(publisher, remote, expected)
        second_sha = git(publisher, "rev-parse", "HEAD")
        assert second_sha != expected and remote_sha(publisher, remote) == second_sha

        # A concurrent writer advances the branch after our snapshot. The stale
        # lease must reject publication and preserve the concurrent writer's head.
        expected = remote_sha(publisher, remote)
        concurrent = root / "concurrent"
        git(root, "clone", str(remote), str(concurrent))
        git(concurrent, "checkout", "-b", BRANCH)
        concurrent_sha = commit(concurrent, "concurrent")
        push(concurrent, remote, expected)
        commit(publisher, "stale candidate")
        rejected = push(publisher, remote, expected, check=False)
        assert rejected.returncode != 0, "stale lease unexpectedly succeeded"
        assert remote_sha(publisher, remote) == concurrent_sha

    print("screenshot publication lease fixture passed")


if __name__ == "__main__":
    main()
