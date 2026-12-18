#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/.." && pwd)"
OUTPUT_DIR="${SCREENSHOT_OUTPUT_DIR:-$REPO_ROOT/screenshot-artifacts}"
capture_dir="$(mktemp -d "${TMPDIR:-/tmp}/uupd-screenshots.XXXXXX")"
trap 'rm -rf -- "$capture_dir"' EXIT

for tool in gnome-shell-test-tool gnome-shell gnome-extensions dbus-run-session; do
  command -v "$tool" >/dev/null 2>&1 || { echo "ERROR: $tool is required for rendered screenshots" >&2; exit 1; }
done

# CI already built, packaged, and exercised the fixture. Locally, make the
# packaged extension once; the capture harness itself supplies deterministic state.
if [[ "${SCREENSHOT_REUSE_PACKAGE:-0}" != 1 ]]; then
  npm --prefix "$REPO_ROOT" run build
  bash "$SCRIPT_DIR/package-extension.sh"
fi

mkdir -p -- "$capture_dir/png"
SCREENSHOT_CAPTURE_DIR="$capture_dir/png" \
  SMOKE_ARCHIVE="$REPO_ROOT/build-artifacts/uupd-indicator@vyachean.github.io.shell-extension.zip" \
  SMOKE_TEST_SCRIPT=test-artifacts/tests/capture-screenshots.js \
  bash "$SCRIPT_DIR/run-smoke-test.sh"

shopt -s nullglob
images=("$capture_dir/png"/*.png)
(( ${#images[@]} > 0 )) || { echo "ERROR: capture completed without producing PNG files" >&2; exit 1; }
for image in "${images[@]}"; do
  [[ "$(od -An -tx1 -N8 "$image" | tr -d ' \n')" == "89504e470d0a1a0a" ]] || {
    echo "ERROR: invalid PNG output: $image" >&2; exit 1;
  }
done
mkdir -p -- "$OUTPUT_DIR"
cp -- "${images[@]}" "$OUTPUT_DIR/"
# Refresh the four README images only after every scenario and PNG check passed.
for mapping in \
  "running-indicator.png:screenshot1.png" \
  "running-popup.png:screenshot2.png" \
  "restart-required-popup.png:screenshot3.png" \
  "restart-required-indicator.png:screenshot-reboot-required-indicator.png"; do
  source_name="${mapping%%:*}"
  target_name="${mapping#*:}"
  [[ -f "$capture_dir/png/$source_name" ]] || { echo "ERROR: required documentation capture missing: $source_name" >&2; exit 1; }
  cp -- "$capture_dir/png/$source_name" "$REPO_ROOT/screenshots/$target_name"
done
printf 'Captured %d rendered PNG files in %s\n' "${#images[@]}" "$OUTPUT_DIR"
