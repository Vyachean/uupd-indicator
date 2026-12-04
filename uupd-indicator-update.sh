#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-only
# Inspect this script before running it. No sudo, interpreters other than Bash,
# binary updater, remote code execution or modifications to the operating system.
set -euo pipefail
umask 077
export LC_ALL=C

repo=Vyachean/uupd-indicator
uuid=uupd-indicator@vyachean.github.io
legacy=uupd-indicator@projectbluefin.io
asset="uupd-indicator.shell-extension.zip"
schema=org.gnome.shell.extensions.uupd-indicator
schema_file="schemas/$schema.gschema.xml"
limit=16777216
die() { printf 'uupd-indicator: %s\n' "$*" >&2; exit 1; }
usage() { echo "Usage: bash $0 {install|check|update|rollback|uninstall} [--zip FILE --sha256 HASH] [--reinstall]"; }
[[ $# -gt 0 ]] || { usage; exit 1; }
action=$1; shift
case "$action" in -h|--help) usage; exit 0;; install|check|update|rollback|uninstall) ;; *) die "Unknown action";; esac
local_zip= expected= reinstall=0
while (($#)); do
  if [[ "$1" == --reinstall ]]; then reinstall=1; shift; continue; fi
  [[ $# -ge 2 ]] || die "Missing option value"
  case "$1" in --zip) local_zip=$2;; --sha256) expected=$2;; *) die "Unknown option: $1";; esac
  shift 2
done
if [[ -n "$local_zip" || -n "$expected" ]]; then
  [[ -n "$local_zip" && "$expected" =~ ^[[:xdigit:]]{64}$ && "$action" =~ ^(install|update)$ ]] || die "Use --zip and --sha256 together for install/update"
fi
if ((reinstall)); then [[ "$action" =~ ^(install|update)$ ]] || die "--reinstall is only for install/update"; fi
for tool in jq flock gnome-extensions gnome-shell; do
  command -v "$tool" >/dev/null || die "Required command missing: $tool"
done
[[ $EUID != 0 ]] || die "Run as your desktop user, not root"
data_home="${XDG_DATA_HOME:-$HOME/.local/share}"
[[ "$data_home" == /* ]] || data_home="$HOME/.local/share"
root="$data_home/uupd-indicator"
target="$data_home/gnome-shell/extensions/$uuid"
backup="$root/previous"
mkdir -p -- "$root"
exec 9>"$root/lock"
flock -n 9 || die "Another installer is running"
tmp=$(mktemp -d "$root/transaction.XXXXXXXX")
cleanup() { rm -rf -- "$tmp"; }
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

meta_ok() {
  jq -e --arg uuid "$uuid" --arg schema "$schema" '
    .uuid == $uuid and .["settings-schema"] == $schema
    and (.version | type == "number" and . == floor and . > 0 and . <= 2147483647)
    and .["version-name"] == (.version | tostring)
    and (.["shell-version"] | type == "array" and length > 0
         and all(.[]; type == "string" and test("^[0-9]+$"))
         and length == (unique | length))
  ' "$1" >/dev/null
}
installed_version() {
  [[ ! -L "$1" ]] || die "Refusing to replace symlink: $1"
  if [[ -e "$1" ]]; then
    [[ -d "$1" ]] && meta_ok "$1/metadata.json" || die "Invalid installed metadata: $1"
    jq -r .version "$1/metadata.json"
  else
    echo 0
  fi
}
shell_version=$(gnome-shell --version)
[[ "$shell_version" =~ ^GNOME[[:space:]]Shell[[:space:]]([0-9]+)([.]|[[:space:]]|$) ]] || die "Unknown GNOME Shell version"
shell_version="${BASH_REMATCH[1]}"
compatible() { jq -e --arg shell "$shell_version" '.["shell-version"] | index($shell) != null' "$1" >/dev/null || die "GNOME Shell $shell_version is unsupported"; }
current=$(installed_version "$target") || exit 1

active_state() {
  active=$(gnome-extensions list --enabled) || die "Cannot read GNOME session"
  was_enabled=0
  if grep -Fxq "$uuid" <<<"$active"; then was_enabled=1; fi
}
if [[ "$action" == uninstall ]]; then
  if ((current)); then
    active_state
    if ((was_enabled)); then gnome-extensions disable "$uuid"; fi
    rm -rf -- "$target"
  fi
  echo "Uninstalled. Settings and backup retained."
  exit 0
fi
if [[ "$action" != check ]]; then
  active_state
  ! grep -Fxq "$legacy" <<<"$active" || die "Disable $legacy and log out/in first"
  (( current || ! was_enabled )) || die "An enabled system copy exists"
fi

# Only allow HTTPS on GitHub and its release-asset hosts. Follow redirects
# explicitly, without executing anything returned by the server.
fetch() {
  local url=$1 dest=$2 max=$3 response code redirect n
  for n in {1..5}; do
    [[ "$url" =~ ^https://(api\.github\.com|github\.com|release-assets\.githubusercontent\.com|objects\.githubusercontent\.com)/ ]] || die "Unexpected download origin"
    response=$(curl -q --silent --show-error --proto '=https' --connect-timeout 10 --max-time 30 --max-filesize "$max" -o "$dest" -w '%{http_code}\n%{redirect_url}' -- "$url") || die "Download failed"
    [[ $(wc -c <"$dest") -le $max ]] || die "Download too large"
    code="${response%%$'\n'*}"
    redirect="${response#*$'\n'}"
    case "$code" in 200) return;; 301|302|303|307|308) url=$redirect;; *) die "HTTP $code";; esac
  done
  die "Too many redirects"
}

if [[ "$action" != rollback ]]; then
  if [[ "$action" == update ]]; then ((current)) || die "Not installed; use install"; fi
  if [[ -z "$local_zip" ]]; then
    command -v curl >/dev/null || die "curl is required for online operations"
    fetch "https://api.github.com/repos/$repo/releases/latest" "$tmp/latest.json" 1048576
    tag=$(jq -er 'select(.draft == false and .prerelease == false) | .tag_name | select(test("^v[1-9][0-9]*$"))' "$tmp/latest.json") || die "No stable release"
    base="https://github.com/$repo/releases/download/$tag"
    for name in release.json "$asset"; do
      jq -e --arg name "$name" --arg url "$base/$name" '
        [.assets[] | select(.name == $name)] | length == 1 and
        (.[0].browser_download_url == $url or .[0].browser_download_url == ($url | gsub("@"; "%40")))
      ' "$tmp/latest.json" >/dev/null || die "Missing or unexpected release asset: $name"
    done
    fetch "$base/release.json" "$tmp/manifest.json" 65536
    meta_ok "$tmp/manifest.json" || die "Invalid release metadata"
    jq -e --arg repo "$repo" --arg tag "$tag" --arg asset "$asset" '
      .repository == $repo and .tag == $tag and .asset == $asset
      and ("v" + (.version | tostring)) == $tag
      and (.commit | test("^[a-f0-9]{40}$")) and (.sha256 | test("^[a-f0-9]{64}$"))
    ' "$tmp/manifest.json" >/dev/null || die "Invalid release manifest"
    compatible "$tmp/manifest.json"
    version=$(jq -r .version "$tmp/manifest.json")
    if [[ "$action" == check ]]; then
      echo "Installed: $current; latest: $version"
      if ((version > current)); then echo "Update available"; else echo "No newer release"; fi
      exit 0
    fi
    ((version >= current)) || die "Downgrade refused"
    if ((version == current && !reinstall)); then echo "Already installed"; exit 0; fi
    expected=$(jq -r .sha256 "$tmp/manifest.json")
    fetch "$base/$asset" "$tmp/archive.zip" "$limit"
  else
    [[ -f "$local_zip" && $(wc -c <"$local_zip") -le $limit ]] || die "Missing or oversized local archive"
    cp -- "$local_zip" "$tmp/archive.zip"
  fi
  for tool in sha256sum unzip glib-compile-schemas; do
    command -v "$tool" >/dev/null || die "Required command missing: $tool"
  done
  archive="$tmp/archive.zip"
  hash=$(sha256sum "$archive")
  [[ "${hash%% *}" == "${expected,,}" ]] || die "SHA-256 mismatch"
  staged="$tmp/new"
  mkdir -p "$staged/lib" "$staged/schemas"
  unzip -Z1 "$archive" >"$tmp/names" || die "Invalid ZIP"
  [[ $(wc -l <"$tmp/names") -le 128 ]] || die "Too many ZIP entries"
  [[ -z $(sort "$tmp/names" | uniq -d) ]] || die "Duplicate ZIP entries"
  # Extract only explicitly whitelisted files, by streaming their contents
  # into regular files we create ourselves; never extract paths or symlinks.
  total=0
  while IFS= read -r name; do
    case "$name" in
      lib/|schemas/|schemas/gschemas.compiled) continue;;
      metadata.json|extension.js|prefs.js|stylesheet.css|LICENSE|NOTICE|"$schema_file") ;;
      *) [[ "$name" =~ ^lib/[A-Za-z0-9_-]+\.js$ ]] || die "Unexpected archive member: $name";;
    esac
    (ulimit -f 16384; unzip -p "$archive" "$name" >"$staged/$name") || die "Cannot extract $name"
    total=$((total + $(wc -c <"$staged/$name")))
    ((total <= limit)) || die "Uncompressed ZIP too large"
  done <"$tmp/names"
  for name in metadata.json extension.js prefs.js stylesheet.css LICENSE NOTICE "$schema_file" lib/contracts.js lib/state.js lib/predicates.js lib/formatting.js lib/indicator.js lib/settings.js lib/systemdProvider.js lib/deploymentStatusProvider.js lib/deploymentStatusCoordinator.js; do
    [[ -f "$staged/$name" ]] || die "Missing archive member: $name"
  done
  meta_ok "$staged/metadata.json" || die "Invalid archive metadata"
  compatible "$staged/metadata.json"
  grep -Fq 'GNU GENERAL PUBLIC LICENSE' "$staged/LICENSE" || die "Missing GPL license"
  version=$(jq -r .version "$staged/metadata.json")
  if [[ -f "$tmp/manifest.json" ]]; then
    fields='{uuid,version,"version-name","shell-version","settings-schema"}'
    [[ $(jq -cS "$fields" "$staged/metadata.json") == "$(jq -cS "$fields" "$tmp/manifest.json")" ]] || die "Manifest and archive disagree"
  fi
  ((version >= current)) || die "Downgrade refused; use rollback"
  if ((version == current && !reinstall)); then echo "Already installed"; exit 0; fi
  glib-compile-schemas --strict "$staged/schemas"
else
  ((current)) || die "Not installed"
  previous=$(installed_version "$backup") || exit 1
  ((previous)) || die "No previous version"
  compatible "$backup/metadata.json"
  staged="$backup"
fi

# Move the old tree aside, install the prepared tree, and restore on failure.
# Keep recoverable files if the recovery itself fails.
[[ ! -L "$backup" ]] || die "Unsafe backup path"
mkdir -p "$(dirname "$target")"
old="$tmp/old"
prior="$tmp/prior"
moved=0 installed=0 disabled=0 rotated=0
recover() {
  local result=$?
  trap - EXIT
  if ((result)); then
    set +e
    failed=0
    if ((installed)); then
      if ((was_enabled)); then gnome-extensions disable "$uuid" >/dev/null 2>&1; fi
      if [[ "$action" == rollback ]]; then mv -T -- "$target" "$backup" || failed=1
      else rm -rf -- "$target" || failed=1; fi
    fi
    if ((moved)); then
      if [[ -d "$old" ]]; then mv -T -- "$old" "$target" || failed=1
      else echo "Previous installation not found at $old" >&2; failed=1; fi
    fi
    if ((rotated)); then mv -T -- "$prior" "$backup" || failed=1; fi
    if ((disabled)); then gnome-extensions enable "$uuid" || failed=1; fi
    if ((failed)); then echo "Recovery incomplete; preserved $tmp" >&2; exit "$result"; fi
  fi
  cleanup
  exit "$result"
}
trap recover EXIT
if ((was_enabled)); then gnome-extensions disable "$uuid"; disabled=1; fi
if ((current)); then mv -T -- "$target" "$old"; moved=1; fi
mv -T -- "$staged" "$target"; installed=1
if ((was_enabled)); then gnome-extensions enable "$uuid"; fi
if ((moved)); then
  if [[ -e "$backup" ]]; then mv -T -- "$backup" "$prior"; rotated=1; fi
  mv -T -- "$old" "$backup"
fi
# Commit the transaction before reporting success. No recovery handler runs
# after the previous tree has been rotated into its permanent backup location.
trap cleanup EXIT
echo "Done. Log out and back in to load the new code."
if ((!current)); then echo "Then enable: gnome-extensions enable $uuid"; fi
