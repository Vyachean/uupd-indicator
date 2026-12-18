#!/usr/bin/env bash
set -euo pipefail

UUID="uupd-indicator@vyachean.github.io"
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/.." && pwd)"
TEST_SCRIPT="${SMOKE_TEST_SCRIPT:-$REPO_ROOT/test-artifacts/tests/smoke-extension.js}"
ZIP_PATH="${SMOKE_ARCHIVE:-$REPO_ROOT/build-artifacts/$UUID.shell-extension.zip}"
runtime_dir=""
system_bus_pid=""

if [[ "$TEST_SCRIPT" != /* ]]; then
  TEST_SCRIPT="$REPO_ROOT/$TEST_SCRIPT"
fi

fail() {
  printf 'ERROR: %s\n' "$*" >&2
  exit 1
}

cleanup() {
  if [ -n "$system_bus_pid" ]; then
    kill "$system_bus_pid" >/dev/null 2>&1 || true
    wait "$system_bus_pid" 2>/dev/null || true
  fi
  if [ -n "$runtime_dir" ] && [ -d "$runtime_dir" ]; then
    # Session services may still be exiting after dbus-run-session returns.
    # Retry removal of the disposable directory, without masking the test status.
    for _attempt in {1..5}; do
      if rm -rf -- "$runtime_dir" 2>/dev/null; then
        return 0
      fi
      sleep 0.2
    done
    rm -rf -- "$runtime_dir"
  fi
}

print_runtime_diagnostics() {
  printf 'gnome-shell version: '
  gnome-shell --version

  if [ -n "${DBUS_SESSION_BUS_ADDRESS:-}" ]; then
    printf 'DBUS_SESSION_BUS_ADDRESS: supplied (test runs on a private session bus)\n'
  else
    printf 'DBUS_SESSION_BUS_ADDRESS: unset (test runs on a private session bus)\n'
  fi
  printf 'DBUS_SYSTEM_BUS_ADDRESS: private disposable bus\n'

  printf 'XDG_RUNTIME_DIR: %s\n' "$XDG_RUNTIME_DIR"
  if command -v stat >/dev/null 2>&1; then
    printf 'XDG_RUNTIME_DIR permissions: '
    stat -c '%a %U:%G' "$XDG_RUNTIME_DIR"
  else
    printf 'XDG_RUNTIME_DIR permissions: unavailable (stat not found)\n'
  fi
}

command -v gnome-extensions >/dev/null 2>&1 || fail "gnome-extensions is required"
command -v gnome-shell-test-tool >/dev/null 2>&1 || fail "gnome-shell-test-tool is not installed"
command -v npm >/dev/null 2>&1 || fail "npm is required to build the staged extension"
command -v dbus-run-session >/dev/null 2>&1 || fail "dbus-run-session is required"
command -v dbus-daemon >/dev/null 2>&1 || fail "dbus-daemon is required"
command -v timeout >/dev/null 2>&1 || fail "timeout is required"

if ! gnome-shell-test-tool --help 2>&1 | grep -F -- "--extension" >/dev/null; then
  fail "gnome-shell-test-tool is installed, but this build does not support --extension. GNOME Shell 50 or newer tooling is required for the packaged-extension smoke test."
fi

if [ -z "${SMOKE_ARCHIVE:-}" ]; then
  bash "$SCRIPT_DIR/package-extension.sh"
fi

npm run --prefix "$REPO_ROOT" build:tests
[ -f "$TEST_SCRIPT" ] || fail "smoke test script not found: $TEST_SCRIPT"

[ -f "$ZIP_PATH" ] || fail "expected extension zip was not created: $ZIP_PATH"
python3 "$SCRIPT_DIR/verify-extension-archive.py" "$ZIP_PATH"

runtime_parent="${RUNNER_TEMP:-${TMPDIR:-/tmp}}"
runtime_dir="$(mktemp -d "$runtime_parent/uupd-indicator-smoke.XXXXXX")"
chmod 700 "$runtime_dir"
mkdir -p "$runtime_dir/data" "$runtime_dir/config" "$runtime_dir/cache"
export XDG_RUNTIME_DIR="$runtime_dir"
export XDG_DATA_HOME="$runtime_dir/data"
export XDG_CONFIG_HOME="$runtime_dir/config"
export XDG_CACHE_HOME="$runtime_dir/cache"
export UUPD_SMOKE_RUNTIME="$runtime_dir"
export UUPD_SMOKE_COMPLETION="$runtime_dir/smoke-completed"
export UUPD_SMOKE_PROGRESS="$runtime_dir/smoke-progress"
export PYTHONUNBUFFERED=1
trap cleanup EXIT

system_bus_address_file="$runtime_dir/system-bus.address"
system_bus_log="$runtime_dir/system-bus.log"
dbus-daemon --session --nofork --address="unix:path=$runtime_dir/system-bus.sock" \
  --print-address=1 >"$system_bus_address_file" 2>"$system_bus_log" &
system_bus_pid=$!
for _attempt in {1..50}; do
  [ -s "$system_bus_address_file" ] && break
  kill -0 "$system_bus_pid" 2>/dev/null || fail "private D-Bus system bus failed to start: $(cat "$system_bus_log")"
  sleep 0.1
done
[ -s "$system_bus_address_file" ] || fail "timed out waiting for private D-Bus system bus"
export DBUS_SYSTEM_BUS_ADDRESS="$(head -n 1 "$system_bus_address_file")"

print_runtime_diagnostics

if [[ "$TEST_SCRIPT" == *capture-screenshots.js ]]; then
  # Pin appearance in an isolated session bus so dconf can persist settings
  # into this run's isolated XDG_CONFIG_HOME, then verify the effective values.
  export TZ=UTC
  export GDK_SCALE=1 GDK_DPI_SCALE=1
  dbus-run-session -- bash -euc '
    gsettings set org.gnome.desktop.interface gtk-theme "Adwaita"
    gsettings set org.gnome.desktop.interface color-scheme "prefer-dark"
    gsettings set org.gnome.desktop.interface enable-animations false
    gsettings set org.gnome.desktop.interface text-scaling-factor 1.0
    gsettings set org.gnome.desktop.background color-shading-type "solid"
    gsettings set org.gnome.desktop.background primary-color "#202124"

    test "$(gsettings get org.gnome.desktop.interface gtk-theme)" = "'Adwaita'"
    test "$(gsettings get org.gnome.desktop.interface color-scheme)" = "'prefer-dark'"
    test "$(gsettings get org.gnome.desktop.interface enable-animations)" = "false"
    test "$(gsettings get org.gnome.desktop.interface text-scaling-factor)" = "1.0"
    test "$(gsettings get org.gnome.desktop.background color-shading-type)" = "'solid'"
    test "$(gsettings get org.gnome.desktop.background primary-color)" = "'#202124'"
  '
fi

command=(
  gnome-shell-test-tool
  --headless
  --extension "$ZIP_PATH"
  "$TEST_SCRIPT"
)

if timeout --kill-after=10s 120s dbus-run-session -- "${command[@]}"; then
  :
else
  status=$?
  if [ -f "$UUPD_SMOKE_PROGRESS" ]; then
    printf 'Last smoke checkpoint: %s\n' "$(cat "$UUPD_SMOKE_PROGRESS")" >&2
  fi
  fail "smoke runner failed (exit $status): $TEST_SCRIPT"
fi
[ -f "$UUPD_SMOKE_COMPLETION" ] || fail "smoke script exited without completing its assertions: $TEST_SCRIPT"
printf 'Completed all smoke assertions: %s\n' "$TEST_SCRIPT"
