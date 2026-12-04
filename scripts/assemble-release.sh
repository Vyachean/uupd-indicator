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
awk '/^## Quick start$/{show=1; print; next} show && /^## /{exit} show{print}' README.md > "$out/RELEASE-NOTES.md"
test -s "$out/RELEASE-NOTES.md"
printf '\n' >> "$out/RELEASE-NOTES.md"
cat CHANGELOG.md >> "$out/RELEASE-NOTES.md"
(
  cd "$out"
  assets=(./*)
  sha256sum -- "${assets[@]}" > SHA256SUMS
  sha256sum -c SHA256SUMS
)
