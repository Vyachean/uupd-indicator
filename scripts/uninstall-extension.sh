#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
case "${1:-uninstall}" in
  uninstall) exec bash uupd-indicator-update.sh uninstall;;
  disable-only) exec gnome-extensions disable uupd-indicator@vyachean.github.io;;
  *) printf 'Unknown action: %s\n' "$1" >&2; exit 1;;
esac
