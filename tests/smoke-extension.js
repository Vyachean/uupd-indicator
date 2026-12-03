import GLib from "gi://GLib";

import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as Scripting from "resource:///org/gnome/shell/ui/scripting.js";

const UUID = "uupd-indicator@projectbluefin.io";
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
  assert(Boolean(indicator?._iconAnimation) === expectedPulsing, message);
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
  assert(typeof extension.setStateForTesting === "function", "Extension does not expose the expected smoke-test seam");
  assert(typeof extension.setVisibilityModeForTesting === "function", "Extension does not expose the expected settings seam");
  assert(typeof extension.setShowRebootRequiredForTesting === "function", "Extension does not expose the expected reboot-required settings seam");

  extension.setVisibilityModeForTesting(VISIBILITY_AUTO);
  extension.setShowRebootRequiredForTesting(true);
  extension.setStateForTesting({
    timerEnabled: false,
    serviceState: "active",
    serviceActiveState: "active",
  });
  yield Scripting.waitLeisure();
  assertIndicatorVisibility(false, "Indicator should be hidden when timer is disabled and service is active");

  extension.setStateForTesting({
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

  extension.setStateForTesting({
    timerEnabled: false,
    serviceState: "active",
    serviceActiveState: "active",
    timerUnitFileState: "static",
  });
  yield Scripting.waitLeisure();
  assertIndicatorVisibility(false, "Indicator should not treat a static timer unit as updating without an explicit enabled fallback");

  extension.setStateForTesting({
    timerEnabled: true,
    serviceState: "activating",
    serviceActiveState: "activating",
    timerUnitFileState: "enabled",
  });
  yield Scripting.waitLeisure();
  assertIndicatorVisibility(true, "Indicator should be visible when timer is enabled and service is activating");
  assertPulsing(true, "Indicator should pulse when service is activating");

  extension.setStateForTesting({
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

  extension.setStateForTesting({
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

  extension.setShowRebootRequiredForTesting(false);
  yield Scripting.waitLeisure();
  assertIndicatorVisibility(false, "Indicator should hide reboot-required state in auto mode when the setting is disabled");

  extension.setShowRebootRequiredForTesting(true);
  extension.setStateForTesting({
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

  extension.setStateForTesting({
    timerEnabled: true,
    serviceState: "inactive",
    serviceActiveState: "inactive",
    timerUnitFileState: "enabled",
  });
  yield Scripting.waitLeisure();
  assertIndicatorVisibility(false, "Indicator should be hidden when timer is enabled and service is inactive");
  assertPulsing(false, "Indicator should stop pulsing when service is inactive");

  extension.setStateForTesting({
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

  extension.setStateForTesting({
    timerEnabled: true,
    serviceState: "inactive",
    serviceActiveState: "inactive",
    timerUnitFileState: "enabled",
  });
  yield Scripting.waitLeisure();
  assertIndicatorVisibility(false, "Indicator should remain hidden after a non-failed state change");

  extension.setStateForTesting({
    timerEnabled: true,
    serviceState: "failed",
    serviceActiveState: "failed",
    serviceResult: "exit-code",
    serviceExecMainStatus: 2,
    timerUnitFileState: "enabled",
  });
  yield Scripting.waitLeisure();
  assertIndicatorVisibility(true, "Indicator should surface failure again after service state changes and fails again");

  extension.setStateForTesting({
    timerEnabled: true,
    serviceState: null,
    serviceActiveState: null,
    timerUnitFileState: "enabled",
  });
  yield Scripting.waitLeisure();
  assertIndicatorVisibility(false, "Indicator should be hidden when timer is enabled and service state is missing");

  extension.setVisibilityModeForTesting(VISIBILITY_ALWAYS);
  extension.setShowRebootRequiredForTesting(false);
  extension.setStateForTesting({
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

  extension.setShowRebootRequiredForTesting(true);
  extension.setStateForTesting({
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

  extension.setStateForTesting({
    timerEnabled: true,
    serviceState: "inactive",
    serviceActiveState: "inactive",
    timerUnitFileState: "enabled",
  });
  yield Scripting.waitLeisure();
  assertIndicatorVisibility(true, "Indicator should stay visible in always mode when service is inactive");
  assertPulsing(false, "Indicator should not pulse in always-mode idle state");
  assertIconName("view-refresh-symbolic", "Indicator should use the neutral idle icon in always mode");

  extension.setStateForTesting({
    timerEnabled: false,
    serviceState: "inactive",
    serviceActiveState: "inactive",
    timerUnitFileState: "disabled",
  });
  yield Scripting.waitLeisure();
  assertIndicatorVisibility(true, "Indicator should stay visible in always mode when automatic updates are disabled");
  assertPulsing(false, "Indicator should not pulse when automatic updates are disabled");

  extension.setStateForTesting({
    timerEnabled: true,
    serviceState: "active",
    serviceActiveState: "active",
    timerUnitFileState: "enabled",
  });
  yield Scripting.waitLeisure();
  assertIndicatorVisibility(true, "Indicator should remain visible while updating in always mode");
  assertPulsing(true, "Indicator should pulse while updating in always mode");

  extension.setStateForTesting({
    timerEnabled: true,
    serviceState: "activating",
    serviceActiveState: "activating",
    timerUnitFileState: "enabled",
  });
  yield Scripting.waitLeisure();
  assertIndicatorVisibility(true, "Indicator should remain visible while activating in always mode");
  assertPulsing(true, "Indicator should pulse while activating in always mode");

  extension.setStateForTesting({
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

  extension.setStateForTesting({
    timerEnabled: true,
    serviceState: null,
    serviceActiveState: null,
    timerUnitFileState: null,
  });
  yield Scripting.waitLeisure();
  assertIndicatorVisibility(true, "Indicator should stay visible in always mode when service state is missing");
  assertPulsing(false, "Indicator should stay idle in always mode when service state is missing");
  assertIconName("view-refresh-symbolic", "Missing service state should use the idle icon in always mode");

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
  GLib.test_message(`${UUID} smoke test finished`);
}
