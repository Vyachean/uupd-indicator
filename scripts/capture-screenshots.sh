#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/.." && pwd)"
OUTPUT_DIR="${SCREENSHOT_OUTPUT_DIR:-$REPO_ROOT/screenshot-artifacts}"

for tool in gnome-shell-test-tool gnome-shell gnome-extensions dbus-run-session; do
  command -v "$tool" >/dev/null 2>&1 || { echo "ERROR: $tool is required for packaged UI screenshots" >&2; exit 1; }
done

# Run the same packaged extension and private provider fixture used by the smoke
# suite before publishing any output. Keep the previously generated set intact
# if packaging or runtime assertions fail.
npm --prefix "$REPO_ROOT" run build
bash "$SCRIPT_DIR/package-extension.sh"
SMOKE_ARCHIVE="$REPO_ROOT/build-artifacts/uupd-indicator@vyachean.github.io.shell-extension.zip" \
  SMOKE_TEST_SCRIPT=test-artifacts/tests/smoke-extension.js \
  bash "$SCRIPT_DIR/run-smoke-test.sh"

cat >&2 <<'MSG'
ERROR: this GNOME 51 test-tool build exposes a headless Shell fixture, but no
supported rendered-frame capture backend is configured. The smoke run above
verifies actor state only; it cannot produce genuine PNG screenshots (and the
GTK preferences process is outside the Shell stage). No output was published.
MSG
exit 2
