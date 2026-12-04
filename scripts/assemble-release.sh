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
  printf '## Install this release (%s)\n\n' "$tag"
  printf 'This procedure selects this exact version, whether it is a prerelease or stable. Test releases have not yet passed real-host acceptance. Review the installer before executing it. If migrating from the original UUID, follow the [migration instructions](https://github.com/Vyachean/uupd-indicator#migration-from-the-original-uuid) first.\n\n'
  printf '**Download:**\n\n```bash\n'
  printf 'curl -q -fLsS --proto "=https" --proto-redir "=https" --max-time 60 -o "$HOME/uupd-indicator-update.sh.download" https://github.com/Vyachean/uupd-indicator/releases/download/%s/uupd-indicator-update.sh && mv -- "$HOME/uupd-indicator-update.sh.download" "$HOME/uupd-indicator-update.sh"\n' "$tag"
  printf '```\n\n**Install:**\n\n```bash\nbash "$HOME/uupd-indicator-update.sh" install --tag %s\n```\n' "$tag"
  printf '\nLog out and back in, then enable the extension:\n\n```bash\ngnome-extensions enable uupd-indicator@vyachean.github.io\n```\n'
  printf '\n**Update an existing installation to this release:**\n\n```bash\nbash "$HOME/uupd-indicator-update.sh" update --tag %s\n```\n' "$tag"
  printf '\nLog out and back in after an update. To follow future stable releases only, use `bash "$HOME/uupd-indicator-update.sh" update` without a tag. [Requirements, recovery and rollback](https://github.com/Vyachean/uupd-indicator#installation-details).\n'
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
