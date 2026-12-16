# Standalone installation and recovery (without Extstream)

[Extstream](https://github.com/Vyachean/extstream) is the recommended installer and update manager for stable releases. Use this standalone workflow only for an explicitly selected release, offline installation, development or recovery, or when you intentionally choose not to use Extstream. If the same UUID is tracked in Extstream, resolve any pending deliveries and stop tracking it first using the [Extstream user guide](https://github.com/Vyachean/extstream/blob/v1.1.3/docs/user-guide.md). GitHub Releases is the distribution channel, independently of EGO. **Choose a [published release](https://github.com/Vyachean/uupd-indicator/releases) first.** If there are only test releases, use the version-specific instructions on the release page; the stable commands below intentionally fail until a stable release exists. A prerelease is not automatically selected or installed. Open Terminal in your GNOME session and copy each command block separately.

**1. Download the installer (nothing is executed):**

```bash
curl -q -fLsS --proto '=https' --proto-redir '=https' --max-time 60 -o "$HOME/uupd-indicator-update.sh.download" https://github.com/Vyachean/uupd-indicator/releases/latest/download/uupd-indicator-update.sh && mv -- "$HOME/uupd-indicator-update.sh.download" "$HOME/uupd-indicator-update.sh"
```

Only continue if the download succeeded. [View the installer source](https://github.com/Vyachean/uupd-indicator/blob/main/uupd-indicator-update.sh) or open the downloaded file in a text editor to review it before running it.

**2. Install:**

```bash
bash "$HOME/uupd-indicator-update.sh" install
```

**3. Enable:** Log out and back in, then run:

```bash
gnome-extensions enable uupd-indicator@vyachean.github.io
```

## Manual updates

Copy this command to install the newest compatible stable release:

```bash
bash "$HOME/uupd-indicator-update.sh" update
```

Log out and back in after a successful update. Your existing enabled/disabled state and preferences are retained. The same saved script can check, roll back or uninstall the extension. If the installed files need repair, use `bash "$HOME/uupd-indicator-update.sh" update --reinstall`. Download a fresh copy using step 1 to update the installer itself. For v5 and later, use the current helper before running a repair; older helpers overwrite the rollback copy during same-version reinstall.

If you are migrating from the old UUID, follow the [migration instructions](https://github.com/Vyachean/uupd-indicator#migration-from-the-original-uuid) first. These commands require a published stable release. For an explicitly selected test release, open its [GitHub release page](https://github.com/Vyachean/uupd-indicator/releases) and copy its version-specific download and install commands. A downloaded helper also supports `install --tag v3`, `update --tag v3` and `check --tag v3` (replace v3 with the selected published tag). Prereleases are never selected by the default update command.

Both Extstream and the standalone helper use [GitHub Releases](https://github.com/Vyachean/uupd-indicator/releases). GNOME's EGO updater does not manage this extension. Prereleases require successful CI. Stable promotion requires maintainer review, successful CI and packaged runtime checks of the exact candidate, and explicit approval of its published ZIP digest. Record available Bluefin host evidence and unobserved scenarios in #15; natural update events and resource measurements are not mandatory release gates.

**Standalone helper requirements:** compatible GNOME Shell, `gnome-extensions`, Bash, `jq`, `flock`, `unzip`, `sha256sum`, `glib-compile-schemas`, standard GNU coreutils and `curl` (online operations only). For this standalone helper, no root access, Python, Node.js, compiled updater, or source checkout is needed. The helper is an inspectable text script; download it before executing, never pipe remote content to a shell.

Other operations (assuming the helper was saved in your home directory as above):

```bash
bash "$HOME/uupd-indicator-update.sh" check
```

```bash
bash "$HOME/uupd-indicator-update.sh" rollback
```

```bash
bash "$HOME/uupd-indicator-update.sh" uninstall
```

These are explicit user commands, not background jobs. Update and rollback require logout/login to load the new JavaScript. A network, integrity, or compatibility failure must not replace the installed version. The helper retains one previous working copy; same-version repair with the v5 or newer helper preserves that copy. Uninstall retains settings and rollback data. If the installer reports an interrupted transaction, restore the previous files and enabled state before retrying:

```bash
bash "$HOME/uupd-indicator-update.sh" recover
```

Do not delete the saved transaction directory until recovery succeeds.

For offline installation, download the extension ZIP and `release.json` or `SHA256SUMS` from the same release, then provide the published SHA-256 to the helper:

```bash
bash "$HOME/uupd-indicator-update.sh" install --zip ./uupd-indicator.shell-extension.zip --sha256 YOUR_PUBLISHED_SHA256
```

Replace the placeholder with the actual 64-character checksum. Alternatively, verify the ZIP against the release checksum and use the standard GNOME installer:

```bash
gnome-extensions install ./uupd-indicator.shell-extension.zip
```

For an existing installation, use the helper for rollback and enabled-state preservation, or disable the extension and use `gnome-extensions install --force` followed by logout/login and restore the previous enabled state manually. Do not disable GNOME compatibility checks.

See [independent release process](independent-release.md) for the trust model and publication requirements.

