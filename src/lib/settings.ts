import type Gio from "gi://Gio";
import { VISIBILITY_MODE_ALWAYS, VISIBILITY_MODE_AUTO, type VisibilityMode } from "./contracts.js";

export const SETTINGS_SCHEMA_ID = "org.gnome.shell.extensions.uupd-indicator";
export const VISIBILITY_MODE_KEY = "visibility-mode";
export const SHOW_REBOOT_REQUIRED_KEY = "show-reboot-required";
export const NOTIFY_EVENTS_KEY = "notify-events";
export const LAST_NOTIFIED_FAILURE_KEY = "last-notified-failure";
export const LAST_NOTIFIED_DEPLOYMENT_KEY = "last-notified-deployment";
export { VISIBILITY_MODE_ALWAYS, VISIBILITY_MODE_AUTO };

export function getVisibilityMode(settings: Gio.Settings | null): VisibilityMode {
  return settings?.get_string(VISIBILITY_MODE_KEY) === VISIBILITY_MODE_ALWAYS
    ? VISIBILITY_MODE_ALWAYS : VISIBILITY_MODE_AUTO;
}

export function getShowRebootRequired(settings: Gio.Settings | null): boolean {
  return settings?.get_boolean(SHOW_REBOOT_REQUIRED_KEY) ?? true;
}
