#!/usr/bin/env bash
# Assemble the same assets for CI preflight and the maintainer release workflow.
set -euo pipefail
export LC_ALL=C
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
[[ $# == 3 ]] || { echo 'Usage: assemble-release.sh TAG COMMIT OUTPUT_DIR' >&2; exit 1; }
tag=$1
commit=$2
out=$3
[[ "$tag" =~ ^v[1-9][0-9]*$ && "$commit" =~ ^[a-f0-9]{40}$ ]]
[[ "$(git rev-parse HEAD)" == "$commit" ]]
[[ ! -e "$out" ]] || { echo "Output already exists: $out" >&2; exit 1; }
python3 scripts/prepare-release.py "$tag" "$commit" \
  build-artifacts/uupd-indicator@vyachean.github.io.shell-extension.zip "$out"
git archive --format=tar.gz --prefix="uupd-indicator-$tag/" \
  --output="$out/uupd-indicator-$tag-source.tar.gz" "$commit"
cp CHANGELOG.md LICENSE NOTICE "$out/"
{
  printf '## Install or update the latest stable release (recommended)\n\n'
  printf 'Install [Extstream 1.1.3 or newer](https://github.com/Vyachean/extstream#install), then run in a supported GNOME 51 Wayland session:\n\n```bash\nextstream install https://github.com/Vyachean/uupd-indicator\n```\n\n'
  printf 'Review the source, adoption or installation prompts and optional scheduling. Extstream selects the latest compatible stable release, not this exact tag if it is a prerelease or an older release. After a fresh install, log out and back in, then enable the extension. For future updates use `extstream update uupd-indicator@vyachean.github.io`. GNOME applies queued updates at a later Shell startup. See the [README](https://github.com/Vyachean/uupd-indicator#install-with-extstream).\n\n'
  printf '## Install this exact release (%s) without Extstream\n\n' "$tag"
  printf 'This procedure selects this exact version, whether it is a prerelease or stable. Test releases have not yet passed real-host acceptance. Do not use this standalone installer on an Extstream-managed copy. Review the installer before executing it. If migrating from the original UUID, follow the [migration instructions](https://github.com/Vyachean/uupd-indicator#migration-from-the-original-uuid) first.\n\n'
  printf '**Download:**\n\n```bash\n'
  printf 'curl -q -fLsS --proto "=https" --proto-redir "=https" --max-time 60 -o "$HOME/uupd-indicator-update.sh.download" https://github.com/Vyachean/uupd-indicator/releases/download/%s/uupd-indicator-update.sh && mv -- "$HOME/uupd-indicator-update.sh.download" "$HOME/uupd-indicator-update.sh"\n' "$tag"
  printf '```\n\n**Install:**\n\n```bash\nbash "$HOME/uupd-indicator-update.sh" install --tag %s\n```\n' "$tag"
  printf '\nLog out and back in, then enable the extension:\n\n```bash\ngnome-extensions enable uupd-indicator@vyachean.github.io\n```\n'
  printf '\n**Update an existing installation to this release:**\n\n```bash\nbash "$HOME/uupd-indicator-update.sh" update --tag %s\n```\n' "$tag"
  printf '\nLog out and back in after an update. For future stable releases, use Extstream as described above. [Standalone requirements, recovery and rollback](https://github.com/Vyachean/uupd-indicator/blob/main/docs/standalone-installation.md).\n'
} > "$out/RELEASE-NOTES.md"
test -s "$out/RELEASE-NOTES.md"
printf '\n' >> "$out/RELEASE-NOTES.md"
cat CHANGELOG.md >> "$out/RELEASE-NOTES.md"
(
  cd "$out"
  assets=(./*)
  sha256sum -- "${assets[@]}" > SHA256SUMS
  sha256sum -c SHA256SUMS
)
