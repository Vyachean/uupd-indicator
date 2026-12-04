import Gio from "gi://Gio";
import St from "gi://St";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as Scripting from "resource:///org/gnome/shell/ui/scripting.js";

const UUID = "uupd-indicator@vyachean.github.io";
const VISIBILITY_AUTO = "auto";
const VISIBILITY_ALWAYS = "always";

function assert(condition, message) {
  if (!condition)
    throw new Error(message);
}

function getIndicator() {
  return Main.panel.statusArea[UUID] ?? null;
}

function getExtension() {
  const extension = Main.extensionManager?.lookup?.(UUID)
    ?? Main.extensionManager?._extensions?.get?.(UUID)
    ?? null;
  return extension?.stateObj ?? extension ?? null;
}

function disableExtension() {
  if (typeof Main.extensionManager?.disableExtension === "function") {
    const result = Main.extensionManager.disableExtension(UUID);

    if (result && typeof result.then === "function")
      throw new Error("disableExtension() returned a Promise; update the smoke script for this GNOME Shell build");

    return;
  }

  const extension = Main.extensionManager?.lookup?.(UUID)
    ?? Main.extensionManager?._extensions?.get?.(UUID)
    ?? null;

  if (extension?.stateObj && typeof extension.stateObj.disable === "function") {
    extension.stateObj.disable();
    return;
  }

  throw new Error("Could not disable extension through GNOME Shell extension manager");
}

function enableExtension() {
  if (typeof Main.extensionManager?.enableExtension === "function") {
    const result = Main.extensionManager.enableExtension(UUID);
    if (result && typeof result.then === "function")
      throw new Error("enableExtension() returned a Promise; update the smoke script for this GNOME Shell build");
    return;
  }
  throw new Error("Could not enable extension through GNOME Shell extension manager");
}

function assertIndicatorVisibility(expectedVisible, message) {
  const indicator = getIndicator();
  assert(indicator, "Indicator should still be registered in Main.panel.statusArea");
  assert(indicator.visible === expectedVisible, message);
}

function assertIconName(expectedIconName, message) {
  const indicator = getIndicator();
  assert(indicator?._icon, "Indicator icon should exist");
  assert(indicator._icon.icon_name === expectedIconName, message);
}

function assertPulsing(expectedPulsing, message) {
  const indicator = getIndicator();
  const shellSettings = St.Settings.get();
  const motionAllowed = shellSettings.enable_animations
    && shellSettings.reduced_motion !== St.ReducedMotion.REDUCE;
  assert(Boolean(indicator?._iconAnimation) === (expectedPulsing && motionAllowed), message);
}

function* exerciseAnimationPreferences(settings) {
  const originalValue = settings.get_boolean("enable-animations");
  const reducedMotionActive = St.Settings.get().reduced_motion === St.ReducedMotion.REDUCE;

  try {
    settings.set_boolean("enable-animations", true);
    yield Scripting.waitLeisure();
    assert(St.Settings.get().enable_animations, "Shell should report enabled animations after the preference change");
    assertPulsing(!reducedMotionActive, "Updates should pulse unless reduced motion is active");

    settings.set_boolean("enable-animations", false);
    yield Scripting.waitLeisure();
    assert(!St.Settings.get().enable_animations, "Shell should report disabled animations after the preference change");
    assertPulsing(false, "Disabling Shell animations should stop the update pulse");

    settings.set_boolean("enable-animations", true);
    yield Scripting.waitLeisure();
    assertPulsing(!reducedMotionActive, "Enabling Shell animations should resume the pulse unless reduced motion is active");
  } finally {
    // The runner uses a private XDG_CONFIG_HOME, but restore the test value as well
    // so later tests in the same session see the original setting.
    settings.set_boolean("enable-animations", originalValue);
    yield Scripting.waitLeisure();
  }
}

function assertPopupValueRow(rowName, expectedLabel, expectedValue, message) {
  const indicator = getIndicator();
  const row = indicator?._rows?.[rowName];

  assert(row, `Popup row '${rowName}' should exist`);
  assert(row.item.visible === true, `${message}: row should be visible`);
  assert(row.label.text === expectedLabel, `${message}: expected label '${expectedLabel}', got '${row.label.text}'`);
  assert(row.value.text === expectedValue, `${message}: expected value '${expectedValue}', got '${row.value.text}'`);
}

export function* run() {
  yield Scripting.waitLeisure();

  const indicator = getIndicator();
  assert(indicator, "Indicator was not added to Main.panel.statusArea");
  const extension = getExtension();
  assert(extension, "Could not locate the enabled extension instance");
  const provider = extension._provider;
  const settings = extension._settings;
  const coordinator = extension._deploymentCoordinator;
  assert(provider && typeof provider._setState === "function", "Extension provider does not expose its state update seam");
  assert(settings && typeof settings.setVisibilityMode === "function", "Extension settings facade is unavailable");
  assert(coordinator && typeof coordinator.destroy === "function", "Deployment coordinator was not initialized");

  // Stop background D-Bus and deployment-status updates so assertions only observe
  // the explicit state snapshots supplied by this external test script.
  coordinator.destroy();
  extension._deploymentCoordinator = null;
  provider.destroy();

  const setState = nextState => provider._setState(nextState);
  const setVisibilityMode = mode => settings.setVisibilityMode(mode);
  const setShowRebootRequired = enabled => settings.setShowRebootRequired(enabled);

  setVisibilityMode(VISIBILITY_AUTO);
  setShowRebootRequired(true);
  setState({
    timerEnabled: false,
    serviceState: "active",
    serviceActiveState: "active",
  });
  yield Scripting.waitLeisure();
  assertIndicatorVisibility(false, "Indicator should be hidden when timer is disabled and service is active");

  setState({
    timerEnabled: true,
    serviceState: "active",
    serviceActiveState: "active",
    timerUnitFileState: "enabled",
  });
  yield Scripting.waitLeisure();
  assertIndicatorVisibility(true, "Indicator should be visible when timer is enabled and service is active");
  assertPulsing(true, "Indicator should pulse when service is active");
  assertIconName("folder-download-symbolic", "Indicator should use the download icon while updating");
  assertPopupValueRow("status", "Status", "Updating", "Updating popup should use a neutral status row");
  yield* exerciseAnimationPreferences(new Gio.Settings({ schema_id: "org.gnome.desktop.interface" }));

  setState({
    timerEnabled: false,
    serviceState: "active",
    serviceActiveState: "active",
    timerUnitFileState: "static",
  });
  yield Scripting.waitLeisure();
  assertIndicatorVisibility(false, "Indicator should not treat a static timer unit as updating without an explicit enabled fallback");

  setState({
    timerEnabled: true,
    serviceState: "activating",
    serviceActiveState: "activating",
    timerUnitFileState: "enabled",
  });
  yield Scripting.waitLeisure();
  assertIndicatorVisibility(true, "Indicator should be visible when timer is enabled and service is activating");
  assertPulsing(true, "Indicator should pulse when service is activating");

  setState({
    timerEnabled: true,
    deploymentStatus: "reboot-required",
    serviceState: "active",
    serviceActiveState: "active",
    timerUnitFileState: "enabled",
  });
  yield Scripting.waitLeisure();
  assertIndicatorVisibility(true, "Updating should have priority over reboot-required");
  assertPulsing(true, "Updating should keep pulsing when reboot-required is also present");
  assertIconName("folder-download-symbolic", "Updating should keep the download icon when reboot-required is also present");

  setState({
    timerEnabled: true,
    serviceState: "inactive",
    serviceActiveState: "inactive",
    timerUnitFileState: "enabled",
    deploymentStatus: "reboot-required",
  });
  yield Scripting.waitLeisure();
  assertIndicatorVisibility(true, "Indicator should be visible in auto mode when reboot-required is enabled");
  assertPulsing(false, "Indicator should not pulse for reboot-required");
  assertIconName("system-reboot-symbolic", "Indicator should use the reboot icon when restart is required");

  setShowRebootRequired(false);
  yield Scripting.waitLeisure();
  assertIndicatorVisibility(false, "Indicator should hide reboot-required state in auto mode when the setting is disabled");

  setShowRebootRequired(true);
  setState({
    timerEnabled: true,
    serviceState: "failed",
    serviceActiveState: "failed",
    serviceResult: "exit-code",
    serviceExecMainStatus: 7,
    timerUnitFileState: "enabled",
    deploymentStatus: "reboot-required",
  });
  yield Scripting.waitLeisure();
  assertIndicatorVisibility(true, "Failed state should still be visible when reboot-required is also present");
  assertPulsing(false, "Failed state should not pulse when reboot-required is also present");
  assertIconName("dialog-warning-symbolic", "Failed state should have priority over reboot-required");

  setState({
    timerEnabled: true,
    serviceState: "inactive",
    serviceActiveState: "inactive",
    timerUnitFileState: "enabled",
  });
  yield Scripting.waitLeisure();
  assertIndicatorVisibility(false, "Indicator should be hidden when timer is enabled and service is inactive");
  assertPulsing(false, "Indicator should stop pulsing when service is inactive");

  setState({
    timerEnabled: true,
    serviceState: "failed",
    serviceActiveState: "failed",
    serviceResult: "exit-code",
    serviceExecMainStatus: 1,
    timerUnitFileState: "enabled",
  });
  yield Scripting.waitLeisure();
  assertIndicatorVisibility(true, "Indicator should be visible when timer is enabled and service is failed");
  assertPulsing(false, "Indicator should not pulse when service is failed");
  assertIconName("dialog-warning-symbolic", "Indicator should use the warning icon when service is failed");
  assertPopupValueRow("state", "State", "Failed", "Failed popup should keep the diagnostic service state row");

  indicator._dismissItem.activate(0);
  yield Scripting.waitLeisure();
  assertIndicatorVisibility(false, "Indicator should hide failed state after dismiss for the current session");

  setState({
    timerEnabled: true,
    serviceState: "inactive",
    serviceActiveState: "inactive",
    timerUnitFileState: "enabled",
  });
  yield Scripting.waitLeisure();
  assertIndicatorVisibility(false, "Indicator should remain hidden after a non-failed state change");

  setState({
    timerEnabled: true,
    serviceState: "failed",
    serviceActiveState: "failed",
    serviceResult: "exit-code",
    serviceExecMainStatus: 2,
    timerUnitFileState: "enabled",
  });
  yield Scripting.waitLeisure();
  assertIndicatorVisibility(true, "Indicator should surface failure again after service state changes and fails again");

  setState({
    timerEnabled: true,
    serviceState: null,
    serviceActiveState: null,
    timerUnitFileState: "enabled",
  });
  yield Scripting.waitLeisure();
  assertIndicatorVisibility(false, "Indicator should be hidden when timer is enabled and service state is missing");

  setVisibilityMode(VISIBILITY_ALWAYS);
  setShowRebootRequired(false);
  setState({
    timerEnabled: true,
    deploymentStatus: "reboot-required",
    serviceState: "inactive",
    serviceActiveState: "inactive",
    timerUnitFileState: "enabled",
  });
  yield Scripting.waitLeisure();
  assertIndicatorVisibility(true, "Always mode should still show idle when reboot-required visibility is disabled");
  assertPulsing(false, "Always mode idle should not pulse when reboot-required visibility is disabled");
  assertIconName("view-refresh-symbolic", "Always mode should fall back to the idle icon when reboot-required visibility is disabled");

  setShowRebootRequired(true);
  setState({
    timerEnabled: true,
    deploymentStatus: "reboot-required",
    serviceState: "inactive",
    serviceActiveState: "inactive",
    timerUnitFileState: "enabled",
  });
  yield Scripting.waitLeisure();
  assertIndicatorVisibility(true, "Always mode should show reboot-required when that visibility is enabled");
  assertPulsing(false, "Reboot-required should not pulse in always mode");
  assertIconName("system-reboot-symbolic", "Always mode should use the reboot icon when restart is required");

  setState({
    timerEnabled: true,
    serviceState: "inactive",
    serviceActiveState: "inactive",
    timerUnitFileState: "enabled",
  });
  yield Scripting.waitLeisure();
  assertIndicatorVisibility(true, "Indicator should stay visible in always mode when service is inactive");
  assertPulsing(false, "Indicator should not pulse in always-mode idle state");
  assertIconName("view-refresh-symbolic", "Indicator should use the neutral idle icon in always mode");

  setState({
    timerEnabled: false,
    serviceState: "inactive",
    serviceActiveState: "inactive",
    timerUnitFileState: "disabled",
  });
  yield Scripting.waitLeisure();
  assertIndicatorVisibility(true, "Indicator should stay visible in always mode when automatic updates are disabled");
  assertPulsing(false, "Indicator should not pulse when automatic updates are disabled");

  setState({
    timerEnabled: true,
    serviceState: "active",
    serviceActiveState: "active",
    timerUnitFileState: "enabled",
  });
  yield Scripting.waitLeisure();
  assertIndicatorVisibility(true, "Indicator should remain visible while updating in always mode");
  assertPulsing(true, "Indicator should pulse while updating in always mode");

  setState({
    timerEnabled: true,
    serviceState: "activating",
    serviceActiveState: "activating",
    timerUnitFileState: "enabled",
  });
  yield Scripting.waitLeisure();
  assertIndicatorVisibility(true, "Indicator should remain visible while activating in always mode");
  assertPulsing(true, "Indicator should pulse while activating in always mode");

  setState({
    timerEnabled: true,
    serviceState: "failed",
    serviceActiveState: "failed",
    serviceResult: "exit-code",
    serviceExecMainStatus: 3,
    timerUnitFileState: "enabled",
  });
  yield Scripting.waitLeisure();
  assertIndicatorVisibility(true, "Indicator should show failed state in always mode");
  assertPulsing(false, "Indicator should not pulse when failed in always mode");
  assertIconName("dialog-warning-symbolic", "Indicator should use the warning icon in always mode");

  indicator._dismissItem.activate(0);
  yield Scripting.waitLeisure();
  assertIndicatorVisibility(true, "Dismiss in always mode should keep the indicator visible");
  assertPulsing(false, "Dismiss in always mode should return to non-pulsing idle state");
  assertIconName("view-refresh-symbolic", "Dismiss in always mode should clear the warning icon back to idle");

  setState({
    timerEnabled: true,
    serviceState: null,
    serviceActiveState: null,
    timerUnitFileState: null,
  });
  yield Scripting.waitLeisure();
  assertIndicatorVisibility(true, "Indicator should stay visible in always mode when service state is missing");
  assertPulsing(false, "Indicator should stay idle in always mode when service state is missing");
  assertIconName("dialog-question-symbolic", "Missing service state should use an unknown icon in always mode");
  assertPopupValueRow("status", "Status", "Status unknown", "Missing service status must not be idle");

  yield Scripting.sleep(50);
  disableExtension();
  yield Scripting.waitLeisure();

  const removedIndicator = getIndicator();
  assert(!removedIndicator, "Indicator should be removed from status area after disable");
  assert(indicator._destroyed === true, "Indicator should be destroyed after disable");
  assert(indicator._iconAnimation === null, "Indicator animation should be cleaned up after disable");

  enableExtension();
  yield Scripting.waitLeisure();
  const reenabledIndicator = getIndicator();
  assert(reenabledIndicator, "Indicator should be registered after re-enable");
  assert(reenabledIndicator !== indicator, "Re-enable should create a fresh indicator instance");

  disableExtension();
  yield Scripting.waitLeisure();
  assert(!getIndicator(), "Indicator should be removed after the second disable");
  assert(reenabledIndicator._destroyed === true, "Re-enabled indicator should be destroyed on disable");
  assert(reenabledIndicator._iconAnimation === null, "Re-enabled indicator animation should be cleaned up on disable");
}

export function finish() {
  console.info(`${UUID} smoke test finished`);
}
