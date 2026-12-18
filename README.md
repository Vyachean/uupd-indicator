# Uupd Activity Indicator

`uupd-indicator` is a passive GNOME Shell extension for systems using Universal Blue Update. **Bluefin with GNOME Shell 51** is the primary development and acceptance target. Stable v7 has been used successfully on Bluefin with GNOME 51 via Extstream. Other GNOME 51 systems with equivalent uupd integration are candidates. See the [compatibility matrix](docs/compatibility.md) for verified evidence, prerequisites and limits. It reflects the existing `uupd.service` and `uupd.timer` state in the top bar; it does not manage updates, start updates, or block them.

Bluefin performs routine updates quietly in the background. The indicator gives users a small amount of context when that work may explain temporary system load, while keeping the automatic update workflow intact.

## Install with Extstream

[Extstream](https://github.com/Vyachean/extstream) is the recommended way to install and update this extension from GitHub Releases. Use Extstream 1.1.3 or newer in a supported GNOME 51 Wayland session. No root access is required. If you have the original extension UUID installed, follow the [migration instructions](#migration-from-the-original-uuid) first.

Install Extstream (skip if already installed):

```bash
brew tap vyachean/extstream https://github.com/Vyachean/extstream
brew install vyachean/extstream/extstream
extstream --version
```

Without Homebrew, follow [Extstream's verified archive installation instructions](https://github.com/Vyachean/extstream/blob/v1.1.3/README.md#without-homebrew).

Install the latest compatible stable release, or adopt an existing independent-UUID installation:

```bash
extstream install https://github.com/Vyachean/uupd-indicator
```

Review the source and verified release. For a new installation, choose notifications (`y`, recommended) or explicitly authorize automatic delivery (`a`), then approve periodic checks if desired. For an existing installation, review the adoption prompt: keep the current files (`y`) or queue the verified release (`r`) when eligible. Keeping files does not verify their provenance or authorize automatic delivery. After a fresh install, log out and back in, then enable the extension:

```bash
gnome-extensions enable uupd-indicator@vyachean.github.io
```

### Updates

Extstream manages extension updates independently of uupd and OS updates. The indicator itself does not install updates.

```bash
extstream update uupd-indicator@vyachean.github.io
```

GNOME applies queued updates at a later supported Shell startup, usually after logout/login. Queuing is not installation and does not create a new rollback backup. Manual updates work without periodic checks. To inspect scheduling or enable it after resolving a setup problem, use `extstream status` or `extstream resume`. Change update authorization with `extstream mode uupd-indicator@vyachean.github.io notify` or `extstream mode uupd-indicator@vyachean.github.io auto`; automatic delivery requires a verified baseline and explicit authorization.

For adoption, troubleshooting, rollback and stopping tracking, see the [Extstream user guide](https://github.com/Vyachean/extstream/blob/v1.1.3/docs/user-guide.md). Do not mix Extstream with manual installers for the same UUID. For a specific prerelease or offline recovery, see [standalone installation](#manual-installation-without-extstream).

## What it shows

<details>
<summary>Top panel indicator</summary>

![Indicator in the top panel](/screenshots/screenshot1.png)

</details>

<details>
<summary>Indicator details popup</summary>

![Indicator details popup](/screenshots/screenshot2.png)

</details>

<details>
<summary>Restart required</summary>

![Restart required indicator](/screenshots/screenshot-reboot-required-indicator.png)

![Restart required popup](/screenshots/screenshot3.png)

</details>

<details>
<summary>Preferences</summary>

![Preferences window](/screenshots/screenshot-preferences.png)

</details>

The default `Auto` mode hides the indicator while idle, shows a pulsing icon while uupd is running (regardless of timer configuration), shows a warning when the last run failed, and can show a restart-required icon when a staged deployment requires reboot. `Always` mode keeps a neutral idle icon visible when no higher-priority state applies. Preferences are available from the GNOME Extensions app or with:

```bash
gnome-extensions prefs uupd-indicator@vyachean.github.io
```

The extension reports only observable states. It shows current and next-boot deployment versions when available, and the last successful uupd run (not necessarily an installed OS update). Optional system notifications are off by default; enable them in preferences to receive restart and failure notifications. GNOME notification policy applies. Unknown deployment status never triggers a restart prompt.

The extension does not report exact update percentages or install updates. Preferences also offer a manual stable-release check; use Extstream for delivery. See [state and notification semantics](docs/development.md#state-and-notification-semantics) for technical details.

## Installation details

### Manual installation (without Extstream)

For offline installation, a specific prerelease, or standalone recovery, see [standalone installation and recovery](docs/standalone-installation.md). Do not use another installer on an Extstream-managed copy. Source and CI builds are development/testing workflows, not the normal update path.

See [independent release process](docs/independent-release.md) for release verification and publication requirements.

## Migration from the original UUID

The independent fork now uses `uupd-indicator@vyachean.github.io`. The previous UUID `uupd-indicator@projectbluefin.io` belongs to the original project namespace and cannot be upgraded in place. In an existing GNOME session, disable the old extension first:

```bash
gnome-extensions disable uupd-indicator@projectbluefin.io
```

Log out and back in before installing or enabling the new UUID (GNOME may keep the old JavaScript/GObject types loaded until logout). Install using the [Extstream workflow](#install-with-extstream), or the [development workflow](docs/development.md) when testing. The GSettings schema ID and path remain unchanged, so existing saved preferences are retained. Verify that the new extension works before optionally uninstalling the old user extension with `gnome-extensions uninstall uupd-indicator@projectbluefin.io`. Do not enable both copies. To roll back, disable the new extension, log out and back in, then re-enable the old copy if still installed. This is a one-time manual migration; subsequent updates use the new UUID.

## Development

See [development and testing](docs/development.md) for source installation, CI builds, architecture, tests and screenshot generation.

## License and credits

GPLv3; see [LICENSE](LICENSE) and [NOTICE](NOTICE) for attribution and source references. See [independent release process](docs/independent-release.md) for release and maintainer requirements.

Contributions are welcome through issues and pull requests.
