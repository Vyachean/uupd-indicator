#!/usr/bin/env bash
set -euo pipefail

UUID="uupd-indicator@projectbluefin.io"
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/.." && pwd)"
TEST_SCRIPT="$REPO_ROOT/tests/smoke-extension.js"
BUILD_DIR="${BUILD_DIR:-$REPO_ROOT/.tmp/smoke-test}"
ZIP_PATH="${SMOKE_ARCHIVE:-$REPO_ROOT/build-artifacts/$UUID.shell-extension.zip}"
runtime_dir=""

fail() {
  printf 'ERROR: %s\n' "$*" >&2
  exit 1
}

cleanup() {
  if [ -n "$runtime_dir" ] && [ -d "$runtime_dir" ]; then
    rm -rf "$runtime_dir"
  fi
}

print_runtime_diagnostics() {
  printf 'gnome-shell version: '
  gnome-shell --version

  if [ -n "${DBUS_SESSION_BUS_ADDRESS:-}" ]; then
    printf 'DBUS_SESSION_BUS_ADDRESS: set\n'
  else
    printf 'DBUS_SESSION_BUS_ADDRESS: unset\n'
  fi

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

if ! gnome-shell-test-tool --help 2>&1 | grep -F -- "--extension" >/dev/null; then
  fail "gnome-shell-test-tool is installed, but this build does not support --extension. GNOME Shell 50 or newer tooling is required for the packaged-extension smoke test."
fi

[ -f "$TEST_SCRIPT" ] || fail "smoke test script not found: $TEST_SCRIPT"

rm -rf "$BUILD_DIR"
mkdir -p "$BUILD_DIR"

if [ -z "${SMOKE_ARCHIVE:-}" ]; then
  bash "$SCRIPT_DIR/package-extension.sh"
fi

[ -f "$ZIP_PATH" ] || fail "expected extension zip was not created: $ZIP_PATH"
python3 "$SCRIPT_DIR/verify-extension-archive.py" "$ZIP_PATH"

if [ -z "${XDG_RUNTIME_DIR:-}" ]; then
  runtime_parent="${RUNNER_TEMP:-/tmp}"
  runtime_dir="$(mktemp -d "$runtime_parent/uupd-indicator-runtime.XXXXXX")"
  chmod 700 "$runtime_dir"
  export XDG_RUNTIME_DIR="$runtime_dir"
  trap cleanup EXIT
fi

print_runtime_diagnostics

command=(
  gnome-shell-test-tool
  --headless
  --extension "$ZIP_PATH"
  "$TEST_SCRIPT"
)

if [ -z "${DBUS_SESSION_BUS_ADDRESS:-}" ]; then
  command -v dbus-run-session >/dev/null 2>&1 || fail "dbus-run-session is required when no DBUS_SESSION_BUS_ADDRESS is set"
  dbus-run-session -- "${command[@]}"
else
  "${command[@]}"
fi
