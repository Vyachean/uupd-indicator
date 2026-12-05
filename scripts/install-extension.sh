#!/usr/bin/env bash
# Build from source, then use the same verified local-ZIP installer as releases.
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
uuid=uupd-indicator@vyachean.github.io
action="${1:-install}"
case "$action" in
  install|update)
    bash scripts/package-extension.sh
    archive="$PWD/build-artifacts/$uuid.shell-extension.zip"
    hash=$(sha256sum "$archive")
    exec bash uupd-indicator-update.sh "$action" --zip "$archive" --sha256 "${hash%% *}" --reinstall
    ;;
  enable)
    exec gnome-extensions enable "$uuid"
    ;;
  *) printf 'Unknown action: %s\n' "$action" >&2; exit 1;;
esac
