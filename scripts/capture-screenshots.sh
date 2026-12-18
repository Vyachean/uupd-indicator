#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/.." && pwd)"
OUTPUT_DIR="${SCREENSHOT_OUTPUT_DIR:-$REPO_ROOT/screenshot-artifacts}"
capture_dir="$(mktemp -d "${TMPDIR:-/tmp}/uupd-screenshots.XXXXXX")"
cleanup() {
  status=$?
  if [[ $status -ne 0 ]]; then
    mkdir -p -- "$OUTPUT_DIR/diagnostics"
    for run in a b; do
      if [[ -d "$capture_dir/run-$run" ]]; then
        mkdir -p -- "$OUTPUT_DIR/diagnostics/run-$run"
        cp -a -- "$capture_dir/run-$run/." "$OUTPUT_DIR/diagnostics/run-$run/"
      fi
    done
    echo "Preserved partial capture evidence in $OUTPUT_DIR/diagnostics" >&2
  fi
  rm -rf -- "$capture_dir"
}
trap cleanup EXIT

for tool in gnome-shell-test-tool gnome-shell gnome-extensions dbus-run-session; do
  command -v "$tool" >/dev/null 2>&1 || { echo "ERROR: $tool is required for rendered screenshots" >&2; exit 1; }
done

# CI already built, packaged, and exercised the fixture. Locally, make the
# packaged extension once; the capture harness itself supplies deterministic state.
if [[ "${SCREENSHOT_REUSE_PACKAGE:-0}" != 1 ]]; then
  npm --prefix "$REPO_ROOT" run build
  bash "$SCRIPT_DIR/package-extension.sh"
fi

mkdir -p -- "$capture_dir/run-a" "$capture_dir/run-b"
for run in a b; do
  SCREENSHOT_CAPTURE_DIR="$capture_dir/run-$run" \
    SMOKE_ARCHIVE="$REPO_ROOT/build-artifacts/uupd-indicator@vyachean.github.io.shell-extension.zip" \
    SMOKE_TEST_SCRIPT=test-artifacts/tests/capture-screenshots.js \
    bash "$SCRIPT_DIR/run-smoke-test.sh"
done
python3 "$SCRIPT_DIR/validate-screenshot-runs.py" "$capture_dir/run-a" "$capture_dir/run-b" "$OUTPUT_DIR"

# Generate a reviewable candidate only after the entire capture set validates.
if [[ "${SCREENSHOT_PUBLISH_DOCS:-0}" == 1 ]]; then
mkdir -p -- "$OUTPUT_DIR/documentation"
for mapping in \
  "running-indicator.png:screenshot1.png" \
  "running-popup.png:screenshot2.png" \
  "restart-required-popup.png:screenshot3.png" \
  "restart-required-indicator.png:screenshot-reboot-required-indicator.png"; do
  source_name="${mapping%%:*}"
  target_name="${mapping#*:}"
  cp -- "$OUTPUT_DIR/$source_name" "$OUTPUT_DIR/documentation/$target_name"
done
fi
printf 'Captured and compared 7 rendered PNG files in %s\n' "$OUTPUT_DIR"
