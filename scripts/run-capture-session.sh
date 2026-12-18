#!/usr/bin/env bash
set -euo pipefail

set_and_verify() {
  local schema="$1" key="$2" value="$3"
  gsettings set "$schema" "$key" "$value"
  local actual
  actual="$(gsettings get "$schema" "$key")"
  printf 'Appearance setting %s %s: actual=%s expected=%s\n' "$schema" "$key" "$actual" "$value"
  [[ "$actual" == "$value" ]]
}

set_and_verify org.gnome.desktop.interface gtk-theme "'Adwaita'"
set_and_verify org.gnome.desktop.interface color-scheme "'prefer-dark'"
set_and_verify org.gnome.desktop.interface enable-animations false
set_and_verify org.gnome.desktop.interface text-scaling-factor 1.0
set_and_verify org.gnome.desktop.background color-shading-type "'solid'"
set_and_verify org.gnome.desktop.background primary-color "'#202124'"

exec "$@"
