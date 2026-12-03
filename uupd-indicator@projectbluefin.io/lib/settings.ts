import Gio from "gi://Gio";
import GLib from "gi://GLib";
import {
  VISIBILITY_MODE_ALWAYS,
  VISIBILITY_MODE_AUTO,
  type VisibilityMode,
} from "./contracts.js";

export const SETTINGS_SCHEMA_ID = "org.gnome.shell.extensions.uupd-indicator";
export const SETTINGS_SCHEMA_PATH = "/org/gnome/shell/extensions/uupd-indicator/";
export const VISIBILITY_MODE_KEY = "visibility-mode";
export const SHOW_REBOOT_REQUIRED_KEY = "show-reboot-required";
export { VISIBILITY_MODE_ALWAYS, VISIBILITY_MODE_AUTO };
export type { VisibilityMode };
export type SettingsSignalCallback = () => void;

export interface SettingsFacade {
  getVisibilityMode(): VisibilityMode;
  setVisibilityMode(nextMode: string): void;
  getShowRebootRequired(): boolean;
  setShowRebootRequired(nextValue: boolean): void;
  connect(signal: string, callback: SettingsSignalCallback): number;
  disconnect(id: number): void;
  destroy(): void;
  raw?: Gio.Settings;
}

interface GioSettingsLike {
  get_string(key: string): string;
  set_string(key: string, value: string): void;
  get_boolean(key: string): boolean;
  set_boolean(key: string, value: boolean): void;
  connect(signal: string, callback: SettingsSignalCallback): number;
  disconnect(id: number): void;
}

interface ExtensionSettingsOwner {
  path: string;
  getSettings(schemaId: string): Gio.Settings;
}

let schemaWarningLogged = false;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function logSchemaWarning(message: string): void {
  if (schemaWarningLogged)
    return;

  schemaWarningLogged = true;
  console.warn(`[uupd-indicator] ${message}`);
}

function coerceVisibilityMode(value: string): VisibilityMode {
  return value === VISIBILITY_MODE_ALWAYS ? VISIBILITY_MODE_ALWAYS : VISIBILITY_MODE_AUTO;
}

export function createFallbackSettings(): SettingsFacade {
  const listenersByKey = new Map<string, Map<number, SettingsSignalCallback>>([
    [`changed::${VISIBILITY_MODE_KEY}`, new Map<number, SettingsSignalCallback>()],
    [`changed::${SHOW_REBOOT_REQUIRED_KEY}`, new Map<number, SettingsSignalCallback>()],
  ]);
  let nextListenerId = 1;
  let visibilityMode: VisibilityMode = VISIBILITY_MODE_AUTO;
  let showRebootRequired = true;

  function emit(key: string): void {
    for (const callback of (listenersByKey.get(key)?.values() ?? []))
      callback();
  }

  return {
    getVisibilityMode: () => visibilityMode,
    setVisibilityMode(nextMode) {
      visibilityMode = coerceVisibilityMode(nextMode);
      emit(`changed::${VISIBILITY_MODE_KEY}`);
    },
    getShowRebootRequired: () => showRebootRequired,
    setShowRebootRequired(nextValue) {
      showRebootRequired = nextValue !== false;
      emit(`changed::${SHOW_REBOOT_REQUIRED_KEY}`);
    },
    connect(signal, callback) {
      const listeners = listenersByKey.get(signal);
      if (!listeners)
        return 0;
      const id = nextListenerId++;
      listeners.set(id, callback);
      return id;
    },
    disconnect(id) {
      for (const listeners of listenersByKey.values())
        listeners.delete(id);
    },
    destroy() {
      for (const listeners of listenersByKey.values())
        listeners.clear();
    },
  };
}

export function createSettingsFacade(settings: GioSettingsLike): SettingsFacade {
  return {
    getVisibilityMode() {
      try {
        return coerceVisibilityMode(settings.get_string(VISIBILITY_MODE_KEY));
      } catch (error: unknown) {
        logSchemaWarning(`Failed to read ${VISIBILITY_MODE_KEY}: ${errorMessage(error)}`);
        return VISIBILITY_MODE_AUTO;
      }
    },
    setVisibilityMode(nextMode) {
      try {
        settings.set_string(VISIBILITY_MODE_KEY, coerceVisibilityMode(nextMode));
      } catch (error: unknown) {
        logSchemaWarning(`Failed to write ${VISIBILITY_MODE_KEY}: ${errorMessage(error)}`);
      }
    },
    getShowRebootRequired() {
      try {
        return settings.get_boolean(SHOW_REBOOT_REQUIRED_KEY);
      } catch (error: unknown) {
        logSchemaWarning(`Failed to read ${SHOW_REBOOT_REQUIRED_KEY}: ${errorMessage(error)}`);
        return true;
      }
    },
    setShowRebootRequired(nextValue) {
      try {
        settings.set_boolean(SHOW_REBOOT_REQUIRED_KEY, nextValue !== false);
      } catch (error: unknown) {
        logSchemaWarning(`Failed to write ${SHOW_REBOOT_REQUIRED_KEY}: ${errorMessage(error)}`);
      }
    },
    connect: (signal, callback) => settings.connect(signal, callback),
    disconnect(id) {
      if (id)
        settings.disconnect(id);
    },
    destroy() {},
    raw: settings as Gio.Settings,
  };
}

function createSettingsFromLocalSchemaDir(extensionDir: string): Gio.Settings {
  const schemaDir = GLib.build_filenamev([extensionDir, "schemas"]);
  const parent = Gio.SettingsSchemaSource.get_default();
  const source = Gio.SettingsSchemaSource.new_from_directory(schemaDir, parent, false);
  const schema = source?.lookup(SETTINGS_SCHEMA_ID, true);

  if (!schema)
    throw new Error(`schema ${SETTINGS_SCHEMA_ID} was not found in ${schemaDir}`);

  return new Gio.Settings({ settings_schema: schema, path: SETTINGS_SCHEMA_PATH });
}

export function createExtensionSettings(extension: ExtensionSettingsOwner): SettingsFacade {
  try {
    return createSettingsFacade(extension.getSettings(SETTINGS_SCHEMA_ID));
  } catch (defaultError: unknown) {
    try {
      return createSettingsFacade(createSettingsFromLocalSchemaDir(extension.path));
    } catch (localError: unknown) {
      logSchemaWarning(
        `Settings schema is unavailable; falling back to ${VISIBILITY_MODE_AUTO}. `
        + `Default lookup failed: ${errorMessage(defaultError)}. Local lookup failed: ${errorMessage(localError)}`,
      );
      return createFallbackSettings();
    }
  }
}

export function getVisibilityMode(
  settings: { getVisibilityMode?: () => VisibilityMode } | null | undefined,
): VisibilityMode {
  return settings?.getVisibilityMode?.() ?? VISIBILITY_MODE_AUTO;
}

export function getShowRebootRequired(
  settings: { getShowRebootRequired?: () => boolean } | null | undefined,
): boolean {
  return settings?.getShowRebootRequired?.() ?? true;
}
