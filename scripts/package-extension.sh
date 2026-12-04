#!/usr/bin/env bash
set -euo pipefail

UUID="uupd-indicator@vyachean.github.io"
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/.." && pwd)"
STAGED_DIR="$REPO_ROOT/dist/$UUID"
OUTPUT_DIR="${OUTPUT_DIR:-$REPO_ROOT/build-artifacts}"
ARCHIVE="$OUTPUT_DIR/$UUID.shell-extension.zip"

cd "$REPO_ROOT"
if [ "${SKIP_BUILD:-0}" != 1 ]; then
  npm run build
fi
[ -d "$STAGED_DIR" ] || { echo "ERROR: staged extension missing: $STAGED_DIR" >&2; exit 1; }
mkdir -p "$OUTPUT_DIR"
rm -f -- "$ARCHIVE"
gnome-extensions pack --force --quiet --extra-source=lib --extra-source=LICENSE --extra-source=NOTICE --out-dir "$OUTPUT_DIR" "$STAGED_DIR"
[ -f "$ARCHIVE" ] || { echo "ERROR: expected archive not created: $ARCHIVE" >&2; exit 1; }
python3 "$SCRIPT_DIR/verify-extension-archive.py" "$ARCHIVE"
printf 'Packaged extension: %s\n' "$ARCHIVE"
