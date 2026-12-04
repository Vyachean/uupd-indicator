#!/usr/bin/env bash
set -euo pipefail

UUID="uupd-indicator@vyachean.github.io"
LEGACY_UUID="uupd-indicator@projectbluefin.io"
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/.." && pwd)"
SOURCE_DIR="$REPO_ROOT/dist/$UUID"
XDG_DATA_HOME_VALUE="${XDG_DATA_HOME:-$HOME/.local/share}"
EXTENSIONS_DIR="$XDG_DATA_HOME_VALUE/gnome-shell/extensions"
TARGET_DIR="$EXTENSIONS_DIR/$UUID"
ACTION="${1:-install}"
STAGED_DIR=""
BACKUP_DIR=""
WAS_ENABLED=0

fail() {
  printf 'ERROR: %s\n' "$*" >&2
  exit 1
}

cleanup() {
  local status=$?
  if [ -n "$STAGED_DIR" ] && [ -d "$STAGED_DIR" ]; then
    rm -rf -- "$STAGED_DIR"
  fi
  if [ -n "$BACKUP_DIR" ] && [ -d "$BACKUP_DIR" ]; then
    if [ "$status" -ne 0 ]; then
      rm -rf -- "$TARGET_DIR"
      mv -- "$BACKUP_DIR" "$TARGET_DIR"
      if [ "$WAS_ENABLED" = 1 ] && has_gnome_extensions; then
        gnome-extensions enable "$UUID" >/dev/null 2>&1 || true
      fi
    elif [ ! -e "$TARGET_DIR" ]; then
      mv -- "$BACKUP_DIR" "$TARGET_DIR"
    else
      rm -rf -- "$BACKUP_DIR"
    fi
  fi
  exit "$status"
}

require_repo_root() {
  local current_dir
  current_dir="$(pwd -P)"
  [ "$current_dir" = "$REPO_ROOT" ] || fail "run this command from the repository root: $REPO_ROOT"
  [ -f "$REPO_ROOT/package.json" ] || fail "package.json not found; cannot build extension"
}

build_extension() {
  printf '==> Build extension into dist/%s\n' "$UUID"
  npm run build
  [ -d "$SOURCE_DIR" ] || fail "build succeeded but staged extension directory is missing: $SOURCE_DIR"
  [ -f "$SOURCE_DIR/metadata.json" ] || fail "staged metadata.json is missing: $SOURCE_DIR/metadata.json"
  python3 - "$SOURCE_DIR/metadata.json" <<'PY'
import json, sys
with open(sys.argv[1], encoding="utf-8") as f:
    metadata = json.load(f)
if metadata.get("uuid") != "uupd-indicator@vyachean.github.io":
    raise SystemExit("staged metadata UUID does not match expected extension")
PY
}

has_gnome_extensions() { command -v gnome-extensions >/dev/null 2>&1; }

enable_extension() {
  if ! has_gnome_extensions; then
    fail "gnome-extensions command was not found; install GNOME Shell extension tools or run this on a GNOME system"
  fi
  gnome-extensions enable "$UUID" || fail "GNOME Shell could not enable $UUID; try logging out and back in"
  printf 'Extension enabled. If the icon does not appear, log out and log back in.\n'
}

prepare_installed_copy() {
  mkdir -p -- "$EXTENSIONS_DIR"
  STAGED_DIR="$(mktemp -d "$EXTENSIONS_DIR/.${UUID}.new.XXXXXX")"
  cp -a "$SOURCE_DIR/." "$STAGED_DIR/"
  if [ -d "$STAGED_DIR/schemas" ]; then
    command -v glib-compile-schemas >/dev/null 2>&1 || fail "glib-compile-schemas is required to compile extension schemas"
    glib-compile-schemas --strict "$STAGED_DIR/schemas" || fail "failed to compile staged GSettings schemas"
  fi
}

replace_installed_copy() {
  if [ -e "$TARGET_DIR" ]; then
    BACKUP_DIR="$(mktemp -d "$EXTENSIONS_DIR/.${UUID}.old.XXXXXX")"
    rmdir -- "$BACKUP_DIR"
    mv -- "$TARGET_DIR" "$BACKUP_DIR"
  fi
  mv -- "$STAGED_DIR" "$TARGET_DIR"
  STAGED_DIR=""
}

case "$ACTION" in
  install|update)
    require_repo_root
    if has_gnome_extensions && gnome-extensions list --enabled 2>/dev/null | grep -Fxq "$LEGACY_UUID"; then
      fail "disable $LEGACY_UUID and log out/back in before installing the renamed fork (see README)"
    fi
    build_extension
    trap cleanup EXIT
    prepare_installed_copy
    if [ "$ACTION" = update ] && has_gnome_extensions; then
      if gnome-extensions list --enabled 2>/dev/null | grep -Fxq "$UUID"; then
        WAS_ENABLED=1
      fi
      gnome-extensions disable "$UUID" >/dev/null 2>&1 || true
    fi
    replace_installed_copy
    enable_extension
    ;;
  enable)
    require_repo_root
    [ -d "$TARGET_DIR" ] || fail "extension is not installed in $TARGET_DIR"
    enable_extension
    ;;
  *)
    fail "unknown action: $ACTION"
    ;;
esac
