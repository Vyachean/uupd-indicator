#!/usr/bin/env bash
# Check source-workflow delegation. Actual file transactions are covered by
# tests/independent-distribution.py, against the packaged extension.
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
mkdir -p "$tmp/repo/scripts" "$tmp/repo/build-artifacts"
cp scripts/install-extension.sh scripts/uninstall-extension.sh "$tmp/repo/scripts/"
archive="$tmp/repo/build-artifacts/uupd-indicator@vyachean.github.io.shell-extension.zip"
printf 'fixture\n' > "$archive"
export EXPECTED_ARCHIVE="$archive"
hash=$(sha256sum "$archive")
export EXPECTED_HASH="${hash%% *}"
cat > "$tmp/repo/scripts/package-extension.sh" <<'SH'
#!/usr/bin/env bash
set -eu
[[ "${FAIL_BUILD:-0}" != 1 ]]
touch "$EXPECTED_ARCHIVE.built"
SH
cat > "$tmp/repo/uupd-indicator-update.sh" <<'SH'
#!/usr/bin/env bash
set -eu
case "$1" in
install|update)
  [[ $# == 6 && "$2" == --zip && "$3" == "$EXPECTED_ARCHIVE" && "$4" == --sha256 && "$5" == "$EXPECTED_HASH" && "$6" == --reinstall ]]
  [[ -f "$EXPECTED_ARCHIVE.built" ]]
  printf '%s\n' "$1" >> "$EXPECTED_ARCHIVE.actions"
  ;;
uninstall) printf '%s\n' "$1" >> "$EXPECTED_ARCHIVE.actions";;
*) exit 1;;
esac
SH
(cd "$tmp/repo" && bash scripts/install-extension.sh install)
(cd "$tmp/repo" && bash scripts/install-extension.sh update)
if (cd "$tmp/repo" && FAIL_BUILD=1 bash scripts/install-extension.sh update); then
  echo 'Failed build must not reach installer' >&2
  exit 1
fi
(cd "$tmp/repo" && bash scripts/uninstall-extension.sh)
printf 'install\nupdate\nuninstall\n' > "$tmp/expected"
cmp "$tmp/expected" "$archive.actions"
echo 'Source workflow delegates installation, update and uninstall to the release helper.'
