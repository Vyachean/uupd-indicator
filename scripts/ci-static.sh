#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/.." && pwd)"
cd "$REPO_ROOT"

echo "==> Verify GNOME Shell 51 build environment"
shell_version="$(gnome-shell --version)"
printf '%s\n' "$shell_version"
[[ "$shell_version" =~ GNOME[[:space:]]Shell[[:space:]]51([.]|$) ]] || { echo "ERROR: CI requires GNOME Shell 51" >&2; exit 1; }

echo "==> Validate source metadata JSON"
python3 -m json.tool uupd-indicator@projectbluefin.io/metadata.json >/dev/null

echo "==> Typecheck and lint"
npm run typecheck
npm run lint

echo "==> Build staged extension"
npm run build

echo "==> Compile GSettings schema"
glib-compile-schemas dist/uupd-indicator@vyachean.github.io/schemas

echo "==> Run GJS unit tests against staged extension"
for test in tests/settings-fallback.js tests/deployment-status.js tests/coordinator.js tests/state.js; do
  [ -f "$test" ] || { echo "ERROR: required test is missing: $test" >&2; exit 1; }
  gjs -m "$test"
done

echo "==> Exercise the systemd adapter against a private D-Bus service"
dbus-run-session -- bash -c 'export DBUS_SYSTEM_BUS_ADDRESS="$DBUS_SESSION_BUS_ADDRESS"; gjs -m tests/systemd-provider-dbus.js'

echo "==> Exercise rpm-ostree deployment reads against a private D-Bus service"
dbus-run-session -- bash -c 'export DBUS_SYSTEM_BUS_ADDRESS="$DBUS_SESSION_BUS_ADDRESS"; gjs -m tests/rpm-ostree-dbus.js'

echo "==> Test install and update transaction"
bash scripts/test-install-extension.sh

echo "==> Check shell scripts syntax"
while IFS= read -r -d '' script; do
  bash -n "$script"
done < <(find scripts -name '*.sh' -print0)

echo "==> Reject debug and legacy symbols in staged output"
if grep -R "console\.log\|_iconToggle\|GETTEXT_DOMAIN\|DBUS_MANAGER_INTERFACE" -n dist/uupd-indicator@vyachean.github.io; then
  echo "ERROR: unexpected debug or legacy symbol found" >&2
  exit 1
fi

echo "==> Build and verify GNOME extension archive"
OUTPUT_DIR="$REPO_ROOT/build-artifacts" SKIP_BUILD=1 bash scripts/package-extension.sh

echo "==> Test standalone release installer and manifest"
bash -n uupd-indicator-update.sh
if [ "$(id -u)" -eq 0 ]; then
  runuser -u nobody -- python3 tests/independent-distribution.py
else
  python3 tests/independent-distribution.py
fi

echo "==> All CI checks passed"
