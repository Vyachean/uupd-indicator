# Independent release process

GitHub Releases is the primary distribution channel. EGO publication and approval are not requirements. The extension does not fetch or install its own code inside GNOME Shell.

## Release prerequisites

- Maintainer review of exact source revision and passing required CI for a prerelease. Real Bluefin GNOME 51 acceptance (#15) is required only to promote a prerelease to stable. The optional additional distributions are tracked in #16; do not advertise them as verified without evidence.
- Preserve GPLv3, attribution and dated change notices. Source archive contains TypeScript, build scripts and dependency lockfile. The release manifest records the exact commit.
- Review the standalone helper, compatibility metadata, changelog and build artifacts. Use upstream GNOME technical guidelines as engineering references, not a store gate.
- Keep the independent UUID and GSettings schema/path. Document migration from the old UUID.

## Release instructions

1. Set metadata `version` to a strictly increasing positive integer N and `version-name` to the string N. Update CHANGELOG.md. Versions use integer tags `vN` (not SemVer). Merge reviewed code into main. For manual dispatch, create and push the corresponding tag.
2. Run **Independent release** on main with mode `prerelease`, the tag, and `publish=true`. Leave host acceptance false. The workflow checks the commit, runs required tests and all three container smoke checks, then publishes a prerelease with version-specific installation instructions. Existing release assets are not overwritten. A failed upload may leave a draft for manual investigation.
   Alternatively, merge a dedicated reviewed PR adding or changing `.github/release-request.json` to contain `{"mode":"prerelease","publish":true,"tag":"vN"}` (replace vN with the metadata version). The main-only path-triggered workflow reruns all checks, creates a new tag at that exact main revision and publishes only a prerelease. Existing tags are never moved. A failed attempt after tag creation requires manual investigation and may be retried via manual dispatch only if no release exists. Ordinary main commits and changes to other files do not request publication. Promotion remains manual and requires host acceptance and the tested digest.
3. Install the published ZIP on Bluefin using the release-page instructions. Record the tag, source commit, SHA-256 of the installed ZIP and results in #15. Do not manually trigger OS updates. If changes are needed, increment the version and publish a new prerelease, not a replacement asset.
4. When the exact candidate passes host acceptance, run the workflow on main at the same commit with mode `promote`, the same tag, `host_acceptance=true`, `publish=true`, and the accepted ZIP SHA-256. The workflow downloads and verifies the existing release files before changing only release metadata. No rebuild or replacement of assets occurs.
5. Enable immutable releases and protect main/tags if supported. This workflow does not change repository settings.

## Trust model and operational limitations

The standalone Bash helper fetches stable releases by default, or a published prerelease explicitly selected with `--tag vN`, from the fixed repository's GitHub API; it verifies the release tag/metadata/UUID, Shell version, SHA-256 and ZIP layout before changing files. HTTPS and GitHub's release infrastructure are trusted. A SHA-256 from the same release guards against corruption or mismatch, not compromise of the GitHub publisher. Independent signatures/attestations and automatic background notifications are not implemented. Review/download the text helper itself from a trusted release; it is not self-updating. End-user dependencies are Bash, jq, unzip, curl (online only), sha256sum, flock, GNU coreutils and GNOME/GLib tools; Python is build/test only. No updater binary is shipped. No network requests are added to the extension runtime.

The helper works in the user's XDG data directory and uses a lock, staged files, schema compilation and previous-copy rollback. It preserves the enabled state of an existing copy; a new installation is enabled explicitly after logging out/in. GNOME can retain JavaScript modules until logout. Do not enable both UUIDs, and do not mix a symlinked source checkout with a release install. Rollback is explicit, not an automatic downgrade. Before replacing files, the helper preserves independent copies of the installed extension and previous backup and records their content fingerprints in a pending transaction. Missing or damaged snapshots block recovery before either installed tree is modified. It attempts restoration after ordinary failures and handled signals; after a killed process, use `bash uupd-indicator-update.sh recover` in a logged-in session. An unfinished transaction blocks other installer actions. The helper does not guarantee filesystem durability after abrupt power loss or recovery from concurrent changes made by external tools. Backup is local, one prior copy; inspect it before rollback if local files may have been modified. Uninstall retains settings and rollback data. No OS update commands are executed.

The manual GNOME installer remains available for users who do not need automated backup/rollback. The separate source-development workflow uses Node/npm and is not a release prerequisite for end users.

## Verification

CI also assembles the full release asset set with the same script as the publishing workflow, checks every checksum, and verifies source archive and quick-start content without publication. CI exercises the actual packaged archive with temporary user directories, fake GNOME commands, deterministic mocked GitHub responses through the actual Bash helper and local ZIP validation. Container smoke tests do not replace real-host testing. The v2 prerelease was published through the release-request workflow. Stable promotion remains a maintainer decision after real-host acceptance. The v3 helper checks static relative module references rather than a fixed list of internal JS modules. The v3 ZIP retains the module filenames expected by the already-distributed v2 helper.
