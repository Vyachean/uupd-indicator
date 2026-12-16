import type Gio from "gi://Gio";
import type { IndicatorStateStore } from "./state.js";
import { VISIBILITY_MODE_ALWAYS, VISIBILITY_MODE_AUTO, type VisibilityMode } from "./contracts.js";

export const SETTINGS_SCHEMA_ID = "org.gnome.shell.extensions.uupd-indicator";
export const VISIBILITY_MODE_KEY = "visibility-mode";
export const SHOW_REBOOT_REQUIRED_KEY = "show-reboot-required";
export const LAST_SUCCESSFUL_RUN_KEY = "last-successful-run";
export const NOTIFY_EVENTS_KEY = "notify-events";
export const LAST_NOTIFIED_FAILURE_KEY = "last-notified-failure";
export const LAST_NOTIFIED_DEPLOYMENT_KEY = "last-notified-deployment";
export const LAST_NOTIFIED_DEPLOYMENT_CONTEXT_KEY = "last-notified-deployment-context";
export { VISIBILITY_MODE_ALWAYS, VISIBILITY_MODE_AUTO };

export function getVisibilityMode(settings: Gio.Settings | null): VisibilityMode {
  return settings?.get_string(VISIBILITY_MODE_KEY) === VISIBILITY_MODE_ALWAYS
    ? VISIBILITY_MODE_ALWAYS : VISIBILITY_MODE_AUTO;
}

export function getShowRebootRequired(settings: Gio.Settings | null): boolean {
  return settings?.get_boolean(SHOW_REBOOT_REQUIRED_KEY) ?? true;
}

export function readLastSuccessfulRun(settings: Gio.Settings): number | null {
  const value = settings.get_uint64(LAST_SUCCESSFUL_RUN_KEY);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

export function connectRunHistory(store: IndicatorStateStore, settings: Gio.Settings): () => void {
  return store.subscribe(() => {
    const value = store.getState().lastSuccessfulRunAt;
    if (value !== null && value !== readLastSuccessfulRun(settings))
      settings.set_uint64(LAST_SUCCESSFUL_RUN_KEY, value);
  });
}
