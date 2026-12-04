# Independent release process

GitHub Releases is the primary distribution channel. EGO publication and approval are not requirements. The extension does not fetch or install its own code inside GNOME Shell.

## Release prerequisites

- Maintainer review of exact source revision, passing required CI, and real Bluefin GNOME 51 acceptance (#15). The optional additional distributions are tracked in #16; do not advertise them as verified without evidence.
- Preserve GPLv3, attribution and dated change notices. Source archive contains TypeScript, build scripts and dependency lockfile. The release manifest records the exact commit.
- Review the standalone helper, compatibility metadata, changelog and build artifacts. Use upstream GNOME technical guidelines as engineering references, not a store gate.
- Keep the independent UUID and GSettings schema/path. Document migration from the old UUID.

## Release instructions

1. Set metadata `version` to a strictly increasing positive integer N and `version-name` to the string N. Update CHANGELOG.md. Versions use integer tags `vN` (not SemVer). Merge reviewed code into main and complete host acceptance of the exact release revision.
2. Create and push tag `vN` pointing to that main commit. From GitHub Actions, run **Independent release** on main, entering the tag and explicitly confirming host acceptance and publication. The workflow checks the tag matches main's selected revision, reruns required tests and all three container smoke checks, and uploads a ZIP, corresponding source archive, helper, manifest, changelog, LICENSE, NOTICE and SHA256SUMS to a draft release before publication. Existing tags with releases cannot be overwritten. A failed upload may leave a draft for manual investigation.
3. Confirm the public release contains all assets. If supported for the repository, enable immutable releases and protect main and tags against unreviewed changes. This workflow does not change repository settings.

## Trust model and operational limitations

The standalone Bash helper fetches only stable releases from the fixed repository's GitHub API, verifies the release tag/metadata/UUID, Shell version, SHA-256 and ZIP layout before changing files. HTTPS and GitHub's release infrastructure are trusted. A SHA-256 from the same release guards against corruption or mismatch, not compromise of the GitHub publisher. Independent signatures/attestations and automatic background notifications are not implemented. Review/download the text helper itself from a trusted release; it is not self-updating. End-user dependencies are Bash, jq, unzip, curl (online only), sha256sum, flock, GNU coreutils and GNOME/GLib tools; Python is build/test only. No updater binary is shipped. No network requests are added to the extension runtime.

The helper works in the user's XDG data directory and uses a lock, staged files, schema compilation and previous-copy rollback. It preserves the enabled state of an existing copy; a new installation is enabled explicitly after logging out/in. GNOME can retain JavaScript modules until logout. Do not enable both UUIDs, and do not mix a symlinked source checkout with a release install. Rollback is explicit, not an automatic downgrade. Before replacing files, the helper preserves independent copies of the installed extension and previous backup and records a pending transaction. It attempts restoration after ordinary failures and handled signals; after a killed process, use `bash uupd-indicator-update.sh recover` in a logged-in session. An unfinished transaction blocks other installer actions. The helper does not guarantee filesystem durability after abrupt power loss or recovery from concurrent changes made by external tools. Backup is local, one prior copy; inspect it before rollback if local files may have been modified. Uninstall retains settings and rollback data. No OS update commands are executed.

The manual GNOME installer remains available for users who do not need automated backup/rollback. The separate source-development workflow uses Node/npm and is not a release prerequisite for end users.

## Verification

CI also assembles the full release asset set with the same script as the publishing workflow, checks every checksum, and verifies source archive and quick-start content without publication. CI exercises the actual packaged archive with temporary user directories, fake GNOME commands, deterministic mocked GitHub responses through the actual Bash helper and local ZIP validation. Container smoke tests do not replace real-host testing. The release workflow itself has not yet published a release; the first stable publication remains a maintainer decision.
