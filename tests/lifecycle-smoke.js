import Gio from "gi://Gio";
import St from "gi://St";
import System from "system";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as Scripting from "resource:///org/gnome/shell/ui/scripting.js";

const UUID = "uupd-indicator@vyachean.github.io";
const EXPECTED_PREFS_TITLE = "Uupd Activity Indicator";
const ITERATIONS = 5;

function assert(condition, message) {
  if (!condition)
    throw new Error(message);
}

function currentExtension() {
  const extension = Main.extensionManager.lookup(UUID)
    ?? Main.extensionManager._extensions?.get?.(UUID)
    ?? null;
  return extension?.stateObj ?? extension;
}

function currentIndicator() {
  return Main.panel.statusArea[UUID] ?? null;
}

function enableExtension() {
  const result = Main.extensionManager.enableExtension(UUID);
  assert(!result || typeof result.then !== "function", "Expected synchronous GNOME Shell enableExtension()");
}

function disableExtension() {
  const result = Main.extensionManager.disableExtension(UUID);
  assert(!result || typeof result.then !== "function", "Expected synchronous GNOME Shell disableExtension()");
}

function findPrefsWindow() {
  return global.get_window_actors()
    .map(actor => actor.meta_window)
    .find(window => window?.get_title() === EXPECTED_PREFS_TITLE) ?? null;
}

function* openAndClosePrefs() {
  assert(Main.extensionManager.openExtensionPrefs(UUID, "", {}), "GNOME should accept the preferences request");
  let window = null;
  for (let attempt = 0; attempt < 50; attempt++) {
    yield Scripting.sleep(100);
    window = findPrefsWindow();
    if (window)
      break;
  }
  assert(window, "Preferences window should appear on every lifecycle iteration");
  window.delete(global.get_current_time());
  for (let attempt = 0; attempt < 50; attempt++) {
    yield Scripting.sleep(100);
    if (!findPrefsWindow())
      return;
  }
  throw new Error("Preferences window should close after dismissal");
}

function prepareActivePulse(extension) {
  const provider = extension._provider;
  const store = extension._state;
  const coordinator = extension._deploymentCoordinator;
  const indicator = extension._indicator;
  assert(store && typeof store.setSystemdState === "function", "State store is unavailable");
  assert(coordinator && typeof coordinator.destroy === "function", "Deployment coordinator is unavailable");
  assert(indicator === currentIndicator(), "Extension indicator should match panel status area");

  // Prevent asynchronous status polling from replacing this deterministic active state.
  coordinator.destroy();
  extension._deploymentCoordinator = null;
  provider.destroy();
  store.setSystemdState({
    serviceActiveState: "active",
    timerUnitFileState: "enabled",
  });
  return { provider, indicator };
}

function checkTeardown(extension, provider, indicator) {
  assert(!currentIndicator(), "Disable should remove the indicator from the panel status area");
  assert(indicator._destroyed, "Disabled indicator should be marked destroyed");
  assert(indicator._iconAnimation === null, "Disabled indicator should remove its pulse timeout");
  assert(indicator._elapsedTimer === 0 && indicator._menuSignalId === 0, "Menu elapsed timer and signal must be released");
  assert(indicator._shellSettingsSignalIds.length === 0, "Disabled indicator should disconnect shell settings signals");
  assert(indicator._preferencesSignalId === 0, "Preferences action must be disconnected");
  assert(indicator._unsubscribeState === null, "Disabled indicator should disconnect provider signals");
  assert(indicator._settingsChangedId === 0 && indicator._settingsShowRebootRequiredChangedId === 0,
    "Disabled indicator should disconnect extension settings signals");
  assert(provider._destroyed, "Disabled provider should be marked destroyed");
  assert(provider._initCancellable === null, "Disabled provider should cancel and release pending proxy initialization");
  assert(provider._signalIds.length === 0 && provider._watchId === 0 && provider._retryId === 0 && provider._bus === null, "Disabled provider should disconnect private bus, signals and retry");
  assert(extension._disconnectHistory === null && extension._disconnectNotifications === null && extension._provider === null && extension._state === null && extension._indicator === null
    && extension._deploymentCoordinator === null && extension._settings === null,
  "Extension disable should release its owned provider, coordinator, indicator, and settings");
}

function* collectRetiredObjects(retiredReferences) {
  // GJS's System.gc() is exposed by its built-in `system` module. The bounded
  // wait allows cancelled D-Bus proxy callbacks and Shell idle work to settle.
  for (let attempt = 0; attempt < 20; attempt++) {
    System.gc();
    yield Scripting.sleep(100);
    if (retiredReferences.every(reference => reference.deref() === undefined))
      return;
  }
  const retainedCount = retiredReferences.filter(reference => reference.deref() !== undefined).length;
  throw new Error(`${retainedCount} retired indicator/provider objects remained reachable after forced GC`);
}

export function* run() {
  yield Scripting.waitLeisure();
  const retiredReferences = [];

  for (let iteration = 1; iteration <= ITERATIONS; iteration++) {
    let extension = currentExtension();
    assert(extension && currentIndicator(), `Extension should start enabled at iteration ${iteration}`);
    let { provider, indicator } = prepareActivePulse(extension);
    yield Scripting.waitLeisure();
    assert(indicator.visible, "Active update should display the indicator before teardown");
    assert(indicator._iconAnimation, "Active update should hold a pulse source before teardown");

    indicator.menu.open();
    yield Scripting.waitLeisure();
    assert(indicator.menu.isOpen, "Indicator menu should open while enabled");
    indicator.menu.close();
    yield Scripting.waitLeisure();
    assert(!indicator.menu.isOpen, "Indicator menu should close cleanly");

    if (iteration === 1 || iteration === ITERATIONS)
      yield* openAndClosePrefs();

    const retiredIndicator = new WeakRef(indicator);
    const retiredProvider = new WeakRef(provider);
    disableExtension();
    yield Scripting.waitLeisure();
    checkTeardown(extension, provider, indicator);
    retiredReferences.push(retiredIndicator, retiredProvider);

    // Do not keep destroyed actors/providers alive through this generator frame.
    extension = null;
    provider = null;
    indicator = null;
    if (iteration < ITERATIONS)
      enableExtension();
    yield Scripting.waitLeisure();
    yield* collectRetiredObjects(retiredReferences);
    console.info(`Lifecycle iteration ${iteration}/${ITERATIONS}: destroyed references collected`);
  }
}

export function finish() {
  console.info(`${UUID} repeated lifecycle/resource-retention smoke test finished`);
}
