import { assert, requireValue } from "./assert.js";
import { activateMenuAction, smokeCheckpoint, waitForIndicatorPresence, markSmokeCompleted, UUID, currentIndicator, currentExtension, enableExtension, disableExtension, settleShell } from "./shell-test-boundary.js";
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as Scripting from "resource:///org/gnome/shell/ui/scripting.js";

const EXPECTED_TITLE = "Uupd Activity Indicator";


function findPreferencesWindow() {
  return global.get_window_actors()
    .map(actor => actor.meta_window)
    .find(window => window?.get_title() === EXPECTED_TITLE) ?? null;
}

export async function run() {
  smokeCheckpoint("Started prefs-smoke.ts");
  await waitForIndicatorPresence(true);

  const extension = Main.extensionManager.lookup(UUID);
  assert(extension, `Extension ${UUID} should be enabled before opening preferences`);

  const indicator = requireValue(currentIndicator(), "Preferences action is available");
  smokeCheckpoint("Opening preferences");
  activateMenuAction(indicator._preferencesItem);

  let preferencesWindow = null;
  for (let attempt = 0; attempt < 50; attempt++) {
    await Scripting.sleep(100);
    preferencesWindow = findPreferencesWindow();
    if (preferencesWindow)
      break;
  }

  const window = requireValue(preferencesWindow, "Preferences window should appear");
  assert(
    window.get_title() === EXPECTED_TITLE,
    `Expected preferences window title '${EXPECTED_TITLE}', got '${window.get_title()}'`
  );

  // Change real GSettings while the preferences window is open. The
  // disposable XDG configuration prevents mutation of host preferences.
  const runtime = requireValue(GLib.getenv("UUPD_SMOKE_RUNTIME"), "Smoke runtime missing");
  // gnome-shell-test-tool creates its own temporary XDG directories and
  // forces the keyfile backend rather than using the runner config path.
  const config = requireValue(GLib.getenv("XDG_CONFIG_HOME"), "Smoke config missing");
  assert(GLib.getenv("XDG_RUNTIME_DIR") === runtime && GLib.getenv("GSETTINGS_BACKEND") === "keyfile"
    && config === GLib.get_user_config_dir() && config !== GLib.build_filenamev([GLib.get_home_dir(), ".config"]),
  "Preferences smoke requires the GNOME test tool isolated keyfile backend");
  const settings = requireValue(currentExtension()?._settings, "Extension settings unavailable");
  const originalVisibility = settings.get_string("visibility-mode");
  const originalNotifications = settings.get_boolean("notify-events");
  assert(settings.set_string("visibility-mode", "always"), "Visibility preference must be writable");
  assert(settings.set_boolean("notify-events", !originalNotifications), "Notification preference must be writable");
  Gio.Settings.sync();
  await settleShell();
  assert(indicator.visible, "Always preference should immediately display the indicator");

  smokeCheckpoint("Closing preferences");
  window.delete(global.get_current_time());
  for (let attempt = 0; attempt < 50; attempt++) {
    await Scripting.sleep(100);
    if (!findPreferencesWindow()) {
      smokeCheckpoint("Checking preference persistence after extension reload");
      disableExtension();
      await waitForIndicatorPresence(false);
      enableExtension();
      await waitForIndicatorPresence(true);
      const restored = requireValue(currentExtension()?._settings, "Reloaded settings unavailable");
      try {
        assert(restored.get_string("visibility-mode") === "always", "Visibility must survive extension reload");
        assert(restored.get_boolean("notify-events") !== originalNotifications, "Notification setting must survive extension reload");
        assert(requireValue(currentIndicator(), "Reloaded indicator unavailable").visible,
          "Reloaded indicator must honor persisted visibility");
      } finally {
        restored.set_string("visibility-mode", originalVisibility);
        restored.set_boolean("notify-events", originalNotifications);
        Gio.Settings.sync();
      }
      markSmokeCompleted();
      return;
    }
  }

  throw new Error("Preferences window should close after the smoke test requests dismissal");
}

export function finish() {
  console.info(`${UUID} preferences smoke test finished`);
}
