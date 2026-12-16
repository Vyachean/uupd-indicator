#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/.." && pwd)"
cd "$REPO_ROOT"

echo "==> Verify GNOME Shell 51 build environment"
shell_version="$(gnome-shell --version)"
printf '%s\n' "$shell_version"
[[ "$shell_version" =~ GNOME[[:space:]]Shell[[:space:]]51([.]|$) ]] || { echo "ERROR: CI requires GNOME Shell 51" >&2; exit 1; }

echo "==> Reject tracked handwritten JavaScript"
if git ls-files -- '*.js' '*.mjs' '*.cjs' '*.jsx' | grep -q .; then
  echo "ERROR: tracked JavaScript source found" >&2
  exit 1
fi

echo "==> Validate source metadata JSON"
python3 -m json.tool src/metadata.json >/dev/null

echo "==> Typecheck and lint"
npm run typecheck
npm run lint

echo "==> Build staged extension"
npm run build

echo "==> Compile GSettings schema"
glib-compile-schemas dist/uupd-indicator@vyachean.github.io/schemas

echo "==> Compile TypeScript tests and link staged extension"
npm run build:tests

echo "==> Run GJS unit tests against staged extension"
for test in test-artifacts/tests/settings.js test-artifacts/tests/deployment-status.js test-artifacts/tests/coordinator.js test-artifacts/tests/state.js test-artifacts/tests/formatting.js test-artifacts/tests/notifications.js test-artifacts/tests/release-check.js; do
  [ -f "$test" ] || { echo "ERROR: required test is missing: $test" >&2; exit 1; }
  GSETTINGS_BACKEND=memory gjs -m "$test"
done

echo "==> Exercise the systemd adapter against a private D-Bus service"
dbus-run-session -- bash -c 'export DBUS_SYSTEM_BUS_ADDRESS="$DBUS_SESSION_BUS_ADDRESS"; gjs -m test-artifacts/tests/systemd-provider-dbus.js'

echo "==> Exercise rpm-ostree deployment reads against a private D-Bus service"
dbus-run-session -- bash -c 'export DBUS_SYSTEM_BUS_ADDRESS="$DBUS_SESSION_BUS_ADDRESS"; gjs -m test-artifacts/tests/rpm-ostree-dbus.js'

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
shellcheck --severity=warning uupd-indicator-update.sh
if [ "$(id -u)" -eq 0 ]; then
  runuser -u nobody -- python3 tests/independent-distribution.py
else
  python3 tests/independent-distribution.py
fi

echo "==> Test host profiler procfs parsing"
python3 tests/profile-shell.py

echo "==> Test read-only host diagnostics"
python3 tests/host-diagnostics.py

echo "==> Test stable promotion policy without publication"
python3 tests/release-promotion.py

echo "==> Assemble and verify complete release assets without publication"
release_dir="$(mktemp -d)"
trap 'rm -rf -- "$release_dir"' EXIT
release_tag="v$(jq -r .version src/metadata.json)"
bash scripts/assemble-release.sh "$release_tag" "$(git rev-parse HEAD)" "$release_dir/assets"
tar -tzf "$release_dir/assets/uupd-indicator-$release_tag-source.tar.gz" > "$release_dir/source-files"
grep -Fxq "uupd-indicator-$release_tag/uupd-indicator-update.sh" "$release_dir/source-files"
grep -Fxq "uupd-indicator-$release_tag/src/extension.ts" "$release_dir/source-files"
grep -Fxq "uupd-indicator-$release_tag/LICENSE" "$release_dir/source-files"
grep -Fq 'extstream install https://github.com/Vyachean/uupd-indicator' "$release_dir/assets/RELEASE-NOTES.md"
grep -Fq 'extstream update uupd-indicator@vyachean.github.io' "$release_dir/assets/RELEASE-NOTES.md"
grep -Fq 'bash "$HOME/uupd-indicator-update.sh" install --tag '"$release_tag" "$release_dir/assets/RELEASE-NOTES.md"
grep -Fq "releases/download/$release_tag/uupd-indicator-update.sh" "$release_dir/assets/RELEASE-NOTES.md"
echo "==> All CI checks passed"
