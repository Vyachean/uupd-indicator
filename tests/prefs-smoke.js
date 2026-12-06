import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as Scripting from "resource:///org/gnome/shell/ui/scripting.js";

const UUID = "uupd-indicator@vyachean.github.io";
const EXPECTED_TITLE = "Uupd Activity Indicator";

function assert(condition, message) {
  if (!condition)
    throw new Error(message);
}

function findPreferencesWindow() {
  return global.get_window_actors()
    .map(actor => actor.meta_window)
    .find(window => window?.get_title() === EXPECTED_TITLE) ?? null;
}

export function* run() {
  yield Scripting.waitLeisure();

  const extension = Main.extensionManager.lookup(UUID);
  assert(extension, `Extension ${UUID} should be enabled before opening preferences`);

  const indicator = Main.panel.statusArea[UUID];
  assert(indicator?._preferencesItem, "Preferences action is available");
  indicator._preferencesItem.activate(global.get_current_time());

  let preferencesWindow = null;
  for (let attempt = 0; attempt < 50; attempt++) {
    yield Scripting.sleep(100);
    preferencesWindow = findPreferencesWindow();
    if (preferencesWindow)
      break;
  }

  assert(preferencesWindow, `The separate GTK/Adwaita preferences window '${EXPECTED_TITLE}' should appear`);
  assert(
    preferencesWindow.get_title() === EXPECTED_TITLE,
    `Expected preferences window title '${EXPECTED_TITLE}', got '${preferencesWindow.get_title()}'`
  );

  preferencesWindow.delete(global.get_current_time());
  for (let attempt = 0; attempt < 50; attempt++) {
    yield Scripting.sleep(100);
    if (!findPreferencesWindow())
      return;
  }

  throw new Error("Preferences window should close after the smoke test requests dismissal");
}

export function finish() {
  console.info(`${UUID} preferences smoke test finished`);
}
