import { assert, requireValue } from "./assert.js";
import { activateMenuAction, smokeCheckpoint, waitForIndicatorPresence, markSmokeCompleted, UUID, currentIndicator } from "./shell-test-boundary.js";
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

  smokeCheckpoint("Closing preferences");
  window.delete(global.get_current_time());
  for (let attempt = 0; attempt < 50; attempt++) {
    await Scripting.sleep(100);
    if (!findPreferencesWindow()) {
      markSmokeCompleted();
      return;
    }
  }

  throw new Error("Preferences window should close after the smoke test requests dismissal");
}

export function finish() {
  console.info(`${UUID} preferences smoke test finished`);
}
