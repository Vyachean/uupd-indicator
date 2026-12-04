#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/.." && pwd)"
UUID="uupd-indicator@vyachean.github.io"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf -- "$TMP_DIR"' EXIT

TEST_REPO="$TMP_DIR/repo"
BIN_DIR="$TMP_DIR/bin"
XDG_DATA_HOME="$TMP_DIR/xdg data"
TARGET="$XDG_DATA_HOME/gnome-shell/extensions/$UUID"
mkdir -p "$TEST_REPO/scripts" "$TEST_REPO/dist/$UUID/schemas" "$TEST_REPO/uupd-indicator@projectbluefin.io" "$BIN_DIR"
cp "$REPO_ROOT/scripts/install-extension.sh" "$TEST_REPO/scripts/"
cp "$REPO_ROOT/scripts/uninstall-extension.sh" "$TEST_REPO/scripts/"
printf '{"name":"test"}\n' > "$TEST_REPO/package.json"
printf '{"uuid":"%s","shell-version":["51"]}\n' "$UUID" > "$TEST_REPO/dist/$UUID/metadata.json"
printf 'old build\n' > "$TEST_REPO/dist/$UUID/extension.js"
printf '<schemalist/>\n' > "$TEST_REPO/dist/$UUID/schemas/example.gschema.xml"

cat > "$BIN_DIR/npm" <<'SH'
#!/usr/bin/env bash
[[ "${FAIL_BUILD:-0}" == 1 ]] && exit 42
exit 0
SH
cat > "$BIN_DIR/glib-compile-schemas" <<'SH'
#!/usr/bin/env bash
[[ "${FAIL_SCHEMA:-0}" == 1 ]] && exit 43
touch "$2/gschemas.compiled"
SH
cat > "$BIN_DIR/gnome-extensions" <<'SH'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$COMMAND_LOG"
if [[ "$1" == list && "$2" == --enabled ]]; then
  echo "${ENABLED_UUID:-uupd-indicator@vyachean.github.io}"
fi
[[ "${FAIL_ENABLE:-0}" == 1 && "$1" == enable ]] && exit 44
exit 0
SH
chmod +x "$BIN_DIR"/*
export PATH="$BIN_DIR:$PATH" XDG_DATA_HOME COMMAND_LOG="$TMP_DIR/commands.log"

run_install() {
  (cd "$TEST_REPO" && bash scripts/install-extension.sh "$1")
}

# A still-enabled legacy extension must not be replaced or co-enabled.
if ENABLED_UUID=uupd-indicator@projectbluefin.io run_install install; then
  echo 'ERROR: installer accepted an enabled legacy extension' >&2
  exit 1
fi
[[ ! -e "$TARGET" ]]

run_install install
[[ -f "$TARGET/extension.js" ]]
grep -q 'old build' "$TARGET/extension.js"
[[ -f "$TARGET/schemas/gschemas.compiled" ]]

# A failed build must leave the prior installed tree byte-for-byte intact.
printf 'installed sentinel\n' > "$TARGET/preserved.txt"
printf 'new build\n' > "$TEST_REPO/dist/$UUID/extension.js"
if FAIL_BUILD=1 run_install update; then
  echo 'ERROR: installer accepted a failed build' >&2
  exit 1
fi
grep -q 'old build' "$TARGET/extension.js"
grep -q 'installed sentinel' "$TARGET/preserved.txt"

# A successful update replaces the copy and reports the extension disabled/enabled.
run_install update
grep -q 'new build' "$TARGET/extension.js"
grep -q "disable $UUID" "$COMMAND_LOG"
grep -q "enable $UUID" "$COMMAND_LOG"

# A failed schema compile also preserves the currently installed copy.
printf 'current sentinel\n' > "$TARGET/preserved.txt"
printf 'broken candidate\n' > "$TEST_REPO/dist/$UUID/extension.js"
if FAIL_SCHEMA=1 run_install update; then
  echo 'ERROR: installer accepted failed schema compilation' >&2
  exit 1
fi
grep -q 'new build' "$TARGET/extension.js"
grep -q 'current sentinel' "$TARGET/preserved.txt"

# Failed enable rolls back the previous files and attempts to restore its enabled state.
if FAIL_ENABLE=1 run_install update; then
  echo 'ERROR: installer accepted a failed enable' >&2
  exit 1
fi
grep -q 'new build' "$TARGET/extension.js"
grep -q 'current sentinel' "$TARGET/preserved.txt"
[[ "$(grep -c "^enable $UUID$" "$COMMAND_LOG")" -ge 4 ]]

# Uninstall is scoped to this UUID and can be repeated safely.
OTHER="$XDG_DATA_HOME/gnome-shell/extensions/another-extension"
mkdir -p "$OTHER"
printf 'keep me\n' > "$OTHER/marker"
(cd "$TEST_REPO" && bash scripts/uninstall-extension.sh)
(cd "$TEST_REPO" && bash scripts/uninstall-extension.sh)
[[ ! -e "$TARGET" ]]
grep -q 'keep me' "$OTHER/marker"

echo 'Install integration checks passed.'
