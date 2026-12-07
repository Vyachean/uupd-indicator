#!/usr/bin/env bash
set -u
set -o pipefail
umask 077

UUID="${UUID:-uupd-indicator@vyachean.github.io}"
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/.." && pwd)"
EXT_SRC="$REPO_ROOT/dist/$UUID"
EXT_DST="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$UUID"
REPORT="${REPORT:-$REPO_ROOT/host-diagnostics-$(date +%Y%m%d-%H%M%S).md}"
SINCE="${SINCE:-10 minutes ago}"
SMOKE_TOGGLE="${SMOKE_TOGGLE:-0}"

write() {
  printf '%s\n' "$*" >> "$REPORT"
}

section() {
  write ""
  write "## $*"
  write ""
}

run() {
  write ""
  write '```console'
  { printf '  "$@" >> "$REPORT" 2>&1
  local status=$?
  write "exit=$status"
  write '```'
  return 0
}

journal_matches() {
  local -a statuses
  journalctl --no-pager --since "$SINCE" -o short-precise /usr/bin/gnome-shell | grep "$@"
  statuses=("${PIPESTATUS[@]}")
  if (( statuses[0] != 0 )); then return "${statuses[0]}"; fi
  return "${statuses[1]}"
}

if [[ "${INSTALL_SYMLINK:-0}" != 0 ]]; then
  echo "INSTALL_SYMLINK is no longer supported; use just install or just update." >&2
  exit 1
fi
: > "$REPORT" || exit 1

INSTALLED_RESOLVED="$(readlink -f "$EXT_DST" 2>/dev/null || true)"
SOURCE_MATCH="no"
if [ "$INSTALLED_RESOLVED" = "$EXT_SRC" ]; then
  SOURCE_MATCH="yes"
fi

write "# uupd-indicator host diagnostics"
write ""
write "- Date: $(date --iso-8601=seconds)"
write "- UUID: \`$UUID\`"
write "- Repository: \`$REPO_ROOT\`"
write "- Extension source: \`$EXT_SRC\`"
write "- Installed extension path: \`$EXT_DST\`"
write "- Installed resolved path: \`${INSTALLED_RESOLVED:-}\`"
write "- Journal window: \`$SINCE\`"

section "Environment"
run uname -a
run cat /etc/os-release
write "XDG_SESSION_TYPE=${XDG_SESSION_TYPE:-}"
write "XDG_CURRENT_DESKTOP=${XDG_CURRENT_DESKTOP:-}"
write "DESKTOP_SESSION=${DESKTOP_SESSION:-}"
run gnome-shell --version
run gjs --version
run gnome-extensions version

section "Repository files"
run find "$EXT_SRC" -maxdepth 1 -type f -printf '%f\n'
run cat "$EXT_SRC/metadata.json"
run grep -REn 'Gio\.DBus\.system|Gio\.DBus\.session|console\.log|GETTEXT_DOMAIN|DBUS_MANAGER_INTERFACE|_iconToggle' -- "$EXT_SRC"

section "Installation state"
run ls -la -- "$EXT_DST"
run readlink -f -- "$EXT_DST"
run gnome-extensions list --enabled
run gnome-extensions info "$UUID"
run cat "$EXT_DST/metadata.json"

section "Installed path verification"
write "Expected source: $EXT_SRC"
write "Installed path: $EXT_DST"
write "Installed resolved path: ${INSTALLED_RESOLVED:-}"
write "Matches repository source: $SOURCE_MATCH"
if [ "$SOURCE_MATCH" != "yes" ]; then
  write ""
  write "Installed copy is not a checkout symlink (normal for the verified installer). Compare installed metadata and release identity."
fi
section "Enable/disable smoke test"
if [ "$SMOKE_TOGGLE" = "1" ] && enabled=$(gnome-extensions list --enabled) && grep -Fxq -- "$UUID" <<<"$enabled"; then
  write "Explicit load check of the already-enabled extension; does not start uupd.service."
  run gnome-extensions disable "$UUID"
  sleep 1
  run gnome-extensions enable "$UUID"
  sleep 2
  run gnome-extensions info "$UUID"
else
  write "Skipped: read-only by default; SMOKE_TOGGLE=1 only toggles an initially enabled extension."
fi

section "uupd systemd state: user units"
run systemctl --user status uupd.timer uupd.service --no-pager
run systemctl --user show uupd.timer -p LoadState -p UnitFileState -p ActiveState -p SubState -p FragmentPath
run systemctl --user show uupd.service -p LoadState -p UnitFileState -p ActiveState -p SubState -p FragmentPath

section "uupd systemd state: system units"
run systemctl status uupd.timer uupd.service --no-pager
run systemctl show uupd.timer -p LoadState -p UnitFileState -p ActiveState -p SubState -p FragmentPath
run systemctl show uupd.service -p LoadState -p UnitFileState -p ActiveState -p SubState -p FragmentPath

section "D-Bus properties: user bus"
run busctl --user get-property org.freedesktop.systemd1 /org/freedesktop/systemd1/unit/uupd_2etimer org.freedesktop.systemd1.Unit UnitFileState
run busctl --user get-property org.freedesktop.systemd1 /org/freedesktop/systemd1/unit/uupd_2eservice org.freedesktop.systemd1.Unit ActiveState

section "D-Bus properties: system bus"
run busctl --system get-property org.freedesktop.systemd1 /org/freedesktop/systemd1/unit/uupd_2etimer org.freedesktop.systemd1.Unit UnitFileState
run busctl --system get-property org.freedesktop.systemd1 /org/freedesktop/systemd1/unit/uupd_2eservice org.freedesktop.systemd1.Unit ActiveState

section "GNOME Shell journal"
write "Extension-specific journal lines:"
run journal_matches -F -e "$UUID" -e '[uupd-indicator]'
write "JavaScript error lines:"
run journal_matches -E 'JS ERROR|TypeError|ReferenceError|SyntaxError'
write "Journal filter exit=1 can mean no matching lines; failed journal queries retain their exit status."

section "Summary hints"
write "- The extension observes system units; user-unit results are diagnostic only."
write "- If \`gnome-extensions info\` reports OUT_OF_DATE, metadata shell-version is still wrong."
write "- If both D-Bus checks fail, the unit path/name is probably wrong or uupd is not installed."
write "- This script does not start \`uupd.service\` and does not prove the visual indicator is visible during a real update."

printf 'Report written to: %s\n' "$REPORT"
; printf ' %q' "$@"; printf '\n'; } >> "$REPORT"
  "$@" >> "$REPORT" 2>&1
  local status=$?
  write "exit=$status"
  write '```'
  return 0
}

journal_matches() {
  local -a statuses
  journalctl --no-pager --since "$SINCE" -o short-precise /usr/bin/gnome-shell | grep "$@"
  statuses=("${PIPESTATUS[@]}")
  if (( statuses[0] != 0 )); then return "${statuses[0]}"; fi
  return "${statuses[1]}"
}

if [[ "${INSTALL_SYMLINK:-0}" != 0 ]]; then
  echo "INSTALL_SYMLINK is no longer supported; use just install or just update." >&2
  exit 1
fi
: > "$REPORT" || exit 1

INSTALLED_RESOLVED="$(readlink -f "$EXT_DST" 2>/dev/null || true)"
SOURCE_MATCH="no"
if [ "$INSTALLED_RESOLVED" = "$EXT_SRC" ]; then
  SOURCE_MATCH="yes"
fi

write "# uupd-indicator host diagnostics"
write ""
write "- Date: $(date --iso-8601=seconds)"
write "- UUID: \`$UUID\`"
write "- Repository: \`$REPO_ROOT\`"
write "- Extension source: \`$EXT_SRC\`"
write "- Installed extension path: \`$EXT_DST\`"
write "- Installed resolved path: \`${INSTALLED_RESOLVED:-}\`"
write "- Journal window: \`$SINCE\`"

section "Environment"
run uname -a
run cat /etc/os-release
write "XDG_SESSION_TYPE=${XDG_SESSION_TYPE:-}"
write "XDG_CURRENT_DESKTOP=${XDG_CURRENT_DESKTOP:-}"
write "DESKTOP_SESSION=${DESKTOP_SESSION:-}"
run gnome-shell --version
run gjs --version
run gnome-extensions version

section "Repository files"
run find "$EXT_SRC" -maxdepth 1 -type f -printf '%f\n'
run cat "$EXT_SRC/metadata.json"
run grep -REn 'Gio\.DBus\.system|Gio\.DBus\.session|console\.log|GETTEXT_DOMAIN|DBUS_MANAGER_INTERFACE|_iconToggle' -- "$EXT_SRC"

section "Installation state"
run ls -la -- "$EXT_DST"
run readlink -f -- "$EXT_DST"
run gnome-extensions list --enabled
run gnome-extensions info "$UUID"
run cat "$EXT_DST/metadata.json"

section "Installed path verification"
write "Expected source: $EXT_SRC"
write "Installed path: $EXT_DST"
write "Installed resolved path: ${INSTALLED_RESOLVED:-}"
write "Matches repository source: $SOURCE_MATCH"
if [ "$SOURCE_MATCH" != "yes" ]; then
  write ""
  write "WARNING: Installed extension path does not point to this repository checkout. Runtime smoke test may be testing another copy."
fi
section "Enable/disable smoke test"
if [ "$SMOKE_TOGGLE" = "1" ] && enabled=$(gnome-extensions list --enabled) && grep -Fxq -- "$UUID" <<<"$enabled"; then
  write "Explicit load check of the already-enabled extension; does not start uupd.service."
  run gnome-extensions disable "$UUID"
  sleep 1
  run gnome-extensions enable "$UUID"
  sleep 2
  run gnome-extensions info "$UUID"
else
  write "Skipped: read-only by default; SMOKE_TOGGLE=1 only toggles an initially enabled extension."
fi

section "uupd systemd state: user units"
run systemctl --user status uupd.timer uupd.service --no-pager
run systemctl --user show uupd.timer -p LoadState -p UnitFileState -p ActiveState -p SubState -p FragmentPath
run systemctl --user show uupd.service -p LoadState -p UnitFileState -p ActiveState -p SubState -p FragmentPath

section "uupd systemd state: system units"
run systemctl status uupd.timer uupd.service --no-pager
run systemctl show uupd.timer -p LoadState -p UnitFileState -p ActiveState -p SubState -p FragmentPath
run systemctl show uupd.service -p LoadState -p UnitFileState -p ActiveState -p SubState -p FragmentPath

section "D-Bus properties: user bus"
run busctl --user get-property org.freedesktop.systemd1 /org/freedesktop/systemd1/unit/uupd_2etimer org.freedesktop.systemd1.Unit UnitFileState
run busctl --user get-property org.freedesktop.systemd1 /org/freedesktop/systemd1/unit/uupd_2eservice org.freedesktop.systemd1.Unit ActiveState

section "D-Bus properties: system bus"
run busctl --system get-property org.freedesktop.systemd1 /org/freedesktop/systemd1/unit/uupd_2etimer org.freedesktop.systemd1.Unit UnitFileState
run busctl --system get-property org.freedesktop.systemd1 /org/freedesktop/systemd1/unit/uupd_2eservice org.freedesktop.systemd1.Unit ActiveState

section "GNOME Shell journal"
write "Extension-specific journal lines:"
run journal_matches -F -e "$UUID" -e '[uupd-indicator]'
write "JavaScript error lines:"
run journal_matches -E 'JS ERROR|TypeError|ReferenceError|SyntaxError'
write "Journal filter exit=1 can mean no matching lines; failed journal queries retain their exit status."

section "Summary hints"
write "- If \`gnome-extensions info\` reports OUT_OF_DATE, metadata shell-version is still wrong."
write "- If both D-Bus checks fail, the unit path/name is probably wrong or uupd is not installed."
write "- This script does not start \`uupd.service\` and does not prove the visual indicator is visible during a real update."

printf 'Report written to: %s\n' "$REPORT"
