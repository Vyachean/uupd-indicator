import { assert, requireValue } from "./assert.js";
import { activateMenuAction, settleShell, smokeCheckpoint, waitForIndicatorPresence, markSmokeCompleted, UUID, currentIndicator, currentExtension, enableExtension, disableExtension, getRow } from "./shell-test-boundary.js";
import type { DeploymentUpdate, SystemdState, VisibilityMode } from "../src/lib/state.js";
import Gio from "gi://Gio";
import St from "gi://St";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as Scripting from "resource:///org/gnome/shell/ui/scripting.js";

const VISIBILITY_AUTO = "auto";
const VISIBILITY_ALWAYS = "always";


function assertIndicatorVisibility(expectedVisible: boolean, message: string) {
  const indicator = requireValue(currentIndicator(), "Indicator should still be registered in Main.panel.statusArea");
  assert(indicator.visible === expectedVisible, message);
}

function assertIconName(expectedIconName: string, message: string) {
  const indicator = requireValue(currentIndicator(), "Indicator icon should exist");
  assert(indicator._icon.icon_name === expectedIconName, message);
}

function assertPulsing(expectedPulsing: boolean, message: string) {
  const indicator = currentIndicator();
  const shellSettings = St.Settings.get();
  const motionAllowed = shellSettings.enable_animations
    && shellSettings.reduced_motion !== St.ReducedMotion.REDUCE;
  assert(Boolean(indicator?._iconAnimation) === (expectedPulsing && motionAllowed), message);
}

async function exerciseAnimationPreferences(settings: Gio.Settings) {
  const originalValue = settings.get_boolean("enable-animations");
  const reducedMotionActive = St.Settings.get().reduced_motion === St.ReducedMotion.REDUCE;

  try {
    settings.set_boolean("enable-animations", true);
    await settleShell();
    assert(St.Settings.get().enable_animations, "Shell should report enabled animations after the preference change");
    assertPulsing(!reducedMotionActive, "Updates should pulse unless reduced motion is active");

    settings.set_boolean("enable-animations", false);
    await settleShell();
    assert(!St.Settings.get().enable_animations, "Shell should report disabled animations after the preference change");
    assertPulsing(false, "Disabling Shell animations should stop the update pulse");

    settings.set_boolean("enable-animations", true);
    await settleShell();
    assertPulsing(!reducedMotionActive, "Enabling Shell animations should resume the pulse unless reduced motion is active");
  } finally {
    // The runner uses a private XDG_CONFIG_HOME, but restore the test value as well
    // so later tests in the same session see the original setting.
    settings.set_boolean("enable-animations", originalValue);
    await settleShell();
  }
}

function assertPopupValueRow(rowName: string, expectedLabel: string, expectedValue: string, message: string) {
  const row = getRow(requireValue(currentIndicator(), "Indicator should exist"), rowName);
  assert(row.item.visible, `${message}: row should be visible`);
  assert(row.label.text === expectedLabel, `${message}: expected label '${expectedLabel}', got '${row.label.text}'`);
  assert(row.value.text === expectedValue, `${message}: expected value '${expectedValue}', got '${row.value.text}'`);
}

const messages = () => Main.messageTray.getSources().flatMap(source => source.notifications);

export async function run() {
  smokeCheckpoint("Started smoke-extension.ts");
  await waitForIndicatorPresence(true);

  const indicator = requireValue(currentIndicator(), "Indicator was not added to Main.panel.statusArea");
  const extension = requireValue(currentExtension(), "Could not locate the enabled extension instance");
  const provider = requireValue(extension._provider, "Provider unavailable");
  const store = requireValue(extension._state, "State store unavailable");
  const settings = requireValue(extension._settings, "Settings unavailable");
  const coordinator = requireValue(extension._deploymentCoordinator, "Coordinator unavailable");

  // Stop background D-Bus and deployment-status updates so assertions only observe
  // the explicit state snapshots supplied by this external test script.
  coordinator.destroy();
  extension._deploymentCoordinator = null;
  provider.destroy();

  const setState = ({ deploymentStatus = "unknown", details, ...systemd }: Partial<SystemdState> & { deploymentStatus?: DeploymentUpdate["status"]; details?: DeploymentUpdate["details"] }) => {
    smokeCheckpoint("State snapshot: " + JSON.stringify({ deploymentStatus, ...systemd }));
    store.setSystemdState({ timerActiveState: "active", ...systemd });
    store.updateDeploymentStatus({ status: deploymentStatus, source: null, checkedAt: null, ...(details === undefined ? {} : { details }) });
  };
  const setVisibilityMode = (mode: VisibilityMode) => settings.set_string("visibility-mode", mode);
  const setShowRebootRequired = (enabled: boolean) => settings.set_boolean("show-reboot-required", enabled);

  settings.set_boolean("notify-events", false);
  setVisibilityMode(VISIBILITY_AUTO);
  setShowRebootRequired(true);
  setState({


    serviceActiveState: "active",
  });
  await settleShell();
  assertIndicatorVisibility(true, "Active service must be visible even when timer configuration is unknown");
  assertPulsing(true, "Active service with unknown timer should pulse");
  assertPopupValueRow("automaticUpdates", "Automatic updates", "Unknown", "Do not report unknown timer as disabled");

  setState({ serviceActiveState: "active", timerUnitFileState: "disabled", timerActiveState: "inactive" });
  await settleShell();
  assertIndicatorVisibility(true, "Active service must be visible even when timer is disabled");
  assertPopupValueRow("automaticUpdates", "Automatic updates", "Disabled", "Preserve disabled timer status");

  setState({


    serviceActiveState: "active",
    timerUnitFileState: "enabled",
  });
  await settleShell();
  assertIndicatorVisibility(true, "Indicator should be visible when timer is enabled and service is active");
  assertPulsing(true, "Indicator should pulse when service is active");
  assertIconName("folder-download-symbolic", "Indicator should use the download icon while updating");
  assertPopupValueRow("status", "Status", "Updating", "Updating popup should use a neutral status row");
  for (const timerActiveState of ["inactive", "failed", null]) {
    setState({ serviceActiveState: "active", timerUnitFileState: "enabled", timerActiveState });
    await settleShell();
    assertPopupValueRow("automaticUpdates", "Automatic updates", timerActiveState === null ? "Enabled, runtime status unknown" : "Enabled, not running", "Updating must preserve timer runtime status");
  }
  setState({ serviceActiveState: "active", timerUnitFileState: "disabled", timerActiveState: "active" });
  await settleShell();
  assertPopupValueRow("automaticUpdates", "Automatic updates", "Disabled, currently running", "Disabled timer may still be running");
  setState({ serviceActiveState: "active", timerUnitFileState: "enabled" });
  await settleShell();
  await exerciseAnimationPreferences(new Gio.Settings({ schema_id: "org.gnome.desktop.interface" }));

  setState({


    serviceActiveState: "active",
    timerUnitFileState: "static",
  });
  await settleShell();
  assertIndicatorVisibility(true, "Observed service activity is independent of a static timer unit");

  setState({


    serviceActiveState: "activating",
    timerUnitFileState: "enabled",
  });
  await settleShell();
  assertIndicatorVisibility(true, "Indicator should be visible when timer is enabled and service is activating");
  assertPulsing(true, "Indicator should pulse when service is activating");

  setState({

    deploymentStatus: "reboot-required",

    serviceActiveState: "active",
    timerUnitFileState: "enabled",
  });
  await settleShell();
  assertIndicatorVisibility(true, "Updating should have priority over reboot-required");
  assertPulsing(true, "Updating should keep pulsing when reboot-required is also present");
  assertIconName("folder-download-symbolic", "Updating should keep the download icon when reboot-required is also present");

  setState({


    serviceActiveState: "inactive",
    timerUnitFileState: "enabled",
    deploymentStatus: "reboot-required",
  });
  await settleShell();
  assertIndicatorVisibility(true, "Indicator should be visible in auto mode when reboot-required is enabled");
  assertPulsing(false, "Indicator should not pulse for reboot-required");
  assertIconName("system-reboot-symbolic", "Indicator should use the reboot icon when restart is required");
  store.updateDeploymentStatus({ status: "reboot-required", source: "rpm-ostree", checkedAt: 1,
    details: {currentVersion: "45.1", pendingVersion: "45.2", pendingId: "new"} });
  await settleShell();
  assertPopupValueRow("currentVersion", "Current version", "45.1", "Display the booted version");
  assertPopupValueRow("pendingVersion", "Next boot version", "45.2", "Display the pending version");
  assert(indicator._preferencesItem.visible, "Preferences action must remain available");

  setShowRebootRequired(false);
  await settleShell();
  assertIndicatorVisibility(false, "Indicator should hide reboot-required state in auto mode when the setting is disabled");

  setShowRebootRequired(true);
  setState({


    serviceActiveState: "failed",
    serviceResult: "exit-code",
    serviceExecMainStatus: 7,
    timerUnitFileState: "enabled",
    deploymentStatus: "reboot-required",
  });
  await settleShell();
  assertIndicatorVisibility(true, "Failed state should still be visible when reboot-required is also present");
  assertPulsing(false, "Failed state should not pulse when reboot-required is also present");
  assertIconName("dialog-warning-symbolic", "Failed state should have priority over reboot-required");

  setState({


    serviceActiveState: "inactive",
    timerUnitFileState: "enabled",
  });
  await settleShell();
  assertIndicatorVisibility(false, "Indicator should be hidden when timer is enabled and service is inactive");
  assertPulsing(false, "Indicator should stop pulsing when service is inactive");

  setState({


    serviceActiveState: "failed",
    serviceResult: "exit-code",
    serviceExecMainStatus: 1,
    timerUnitFileState: "enabled",
  });
  await settleShell();
  assertIndicatorVisibility(true, "Indicator should be visible when timer is enabled and service is failed");
  assertPulsing(false, "Indicator should not pulse when service is failed");
  assertIconName("dialog-warning-symbolic", "Indicator should use the warning icon when service is failed");
  assertPopupValueRow("state", "State", "Failed", "Failed popup should keep the diagnostic service state row");

  activateMenuAction(indicator._dismissItem);
  await settleShell();
  assertIndicatorVisibility(false, "Indicator should hide failed state after dismiss for the current session");

  setState({


    serviceActiveState: "inactive",
    timerUnitFileState: "enabled",
  });
  await settleShell();
  assertIndicatorVisibility(false, "Indicator should remain hidden after a non-failed state change");

  setState({


    serviceActiveState: "failed",
    serviceResult: "exit-code",
    serviceExecMainStatus: 2,
    timerUnitFileState: "enabled",
  });
  await settleShell();
  assertIndicatorVisibility(true, "Indicator should surface failure again after service state changes and fails again");

  setState({


    serviceActiveState: null,
    timerUnitFileState: "enabled",
  });
  await settleShell();
  assertIndicatorVisibility(false, "Indicator should be hidden when timer is enabled and service state is missing");

  setVisibilityMode(VISIBILITY_ALWAYS);
  setShowRebootRequired(false);
  setState({

    deploymentStatus: "reboot-required",

    serviceActiveState: "inactive",
    timerUnitFileState: "enabled",
  });
  await settleShell();
  assertIndicatorVisibility(true, "Always mode should still show idle when reboot-required visibility is disabled");
  assertPulsing(false, "Always mode idle should not pulse when reboot-required visibility is disabled");
  assertIconName("view-refresh-symbolic", "Always mode should fall back to the idle icon when reboot-required visibility is disabled");

  setShowRebootRequired(true);
  setState({

    deploymentStatus: "reboot-required",

    serviceActiveState: "inactive",
    timerUnitFileState: "enabled",
  });
  await settleShell();
  assertIndicatorVisibility(true, "Always mode should show reboot-required when that visibility is enabled");
  assertPulsing(false, "Reboot-required should not pulse in always mode");
  assertIconName("system-reboot-symbolic", "Always mode should use the reboot icon when restart is required");

  setState({


    serviceActiveState: "inactive",
    timerUnitFileState: "enabled",
  });
  await settleShell();
  assertIndicatorVisibility(true, "Indicator should stay visible in always mode when service is inactive");
  assertPulsing(false, "Indicator should not pulse in always-mode idle state");
  assertIconName("view-refresh-symbolic", "Indicator should use the neutral idle icon in always mode");

  setState({


    serviceActiveState: "inactive",
    timerUnitFileState: "disabled",
  });
  await settleShell();
  assertIndicatorVisibility(true, "Indicator should stay visible in always mode when automatic updates are disabled");
  assertPulsing(false, "Indicator should not pulse when automatic updates are disabled");

  setState({


    serviceActiveState: "active",
    timerUnitFileState: "enabled",
  });
  await settleShell();
  assertIndicatorVisibility(true, "Indicator should remain visible while updating in always mode");
  assertPulsing(true, "Indicator should pulse while updating in always mode");

  setState({


    serviceActiveState: "activating",
    timerUnitFileState: "enabled",
  });
  await settleShell();
  assertIndicatorVisibility(true, "Indicator should remain visible while activating in always mode");
  assertPulsing(true, "Indicator should pulse while activating in always mode");

  setState({


    serviceActiveState: "failed",
    serviceResult: "exit-code",
    serviceExecMainStatus: 3,
    timerUnitFileState: "enabled",
  });
  await settleShell();
  assertIndicatorVisibility(true, "Indicator should show failed state in always mode");
  assertPulsing(false, "Indicator should not pulse when failed in always mode");
  assertIconName("dialog-warning-symbolic", "Indicator should use the warning icon in always mode");

  activateMenuAction(indicator._dismissItem);
  await settleShell();
  assertIndicatorVisibility(true, "Dismiss in always mode should keep the indicator visible");
  assertPulsing(false, "Dismiss in always mode should return to non-pulsing idle state");
  assertIconName("view-refresh-symbolic", "Dismiss in always mode should clear the warning icon back to idle");

  setState({


    serviceActiveState: null,
    timerUnitFileState: null,
  });
  await settleShell();
  assertIndicatorVisibility(true, "Indicator should stay visible in always mode when service state is missing");
  assertPulsing(false, "Indicator should stay idle in always mode when service state is missing");
  assertIconName("dialog-question-symbolic", "Missing service state should use an unknown icon in always mode");
  assertPopupValueRow("status", "Status", "Status unknown", "Missing service status must not be idle");

  // Independent deployment information is available even with reboot visibility off.
  setShowRebootRequired(false);
  setState({ timerUnitFileState:"enabled", serviceActiveState:"inactive", deploymentStatus:"reboot-required",
    details: {currentVersion:"45.1", pendingVersion:"45.2", pendingId:"ostree:ui-test"} });
  assertPopupValueRow("currentVersion", "Current version", "45.1", "Retain current version when restart is hidden");
  assert(!getRow(indicator, "pendingVersion").item.visible, "Hidden restart state should not expose the pending version");
  store.updateDeploymentStatus({status:"clean",source:"rpm-ostree",checkedAt:1,
    details:{currentVersion:"x".repeat(160),pendingVersion:null,pendingId:null}});
  assert(getRow(indicator, "currentVersion").value.text.length === 48, "Bound unusually long version labels");

  setVisibilityMode(VISIBILITY_AUTO);
  setState({timerUnitFileState:"enabled", timerActiveState:"failed", serviceActiveState:"inactive"});
  assertIndicatorVisibility(true, "Failed timer is visible even in Auto");
  assertIconName("dialog-warning-symbolic", "Failed timer must use warning icon");
  assertPopupValueRow("status", "Status", "Update timer failed", "Report timer failure rather than idle");

  // Exercise the actual GNOME notification API, not only the callback mock.
  settings.reset("last-notified-failure");
  settings.reset("last-notified-deployment");
  settings.reset("last-notified-deployment-context");
  setShowRebootRequired(true);
  settings.set_boolean("notify-events", true);
  setState({timerUnitFileState:"enabled",serviceActiveState:"failed",serviceExecMainExitTimestamp:123456789,
    deploymentStatus:"reboot-required",details:{currentVersion:"45.1",pendingVersion:"45.2",pendingId:"ostree:smoke"}});
  const failure = messages().filter(n => n.title === "Automatic update failed");
  const restart = messages().filter(n => n.title === "Restart required");
  assert(failure.length === 1 && restart.length === 1, "GNOME must receive both identified notifications");
  assert(restart.every(notification => !notification.isTransient), "Restart notification must remain available after its banner expires");
  store.updateDeploymentStatus({status:"reboot-required",source:"bootc",checkedAt:2,
    details:{currentVersion:"45.1",pendingVersion:"45.2",pendingId:"ostree:smoke"}});
  assert(messages().filter(n => n.title === "Restart required").length === 1, "No duplicate notification on backend switch");
  store.updateDeploymentStatus({status:"clean",source:"rpm-ostree",checkedAt:3});
  store.updateDeploymentStatus({status:"reboot-required",source:"rpm-ostree",checkedAt:4,
    details:{currentVersion:"45.2",pendingVersion:"45.3",pendingId:null}});
  assert(messages().filter(n => n.title === "Restart required").length === 2, "GNOME must receive a confirmed unidentified restart episode");
  store.updateDeploymentStatus({status:"unknown",source:null,checkedAt:null});
  store.updateDeploymentStatus({status:"reboot-required",source:"bootc",checkedAt:5,
    details:{currentVersion:"45.2",pendingVersion:"45.3",pendingId:"ostree:enriched"}});
  assert(messages().filter(n => n.title === "Restart required").length === 2, "Identity enrichment must not duplicate the notification");
  assert(messages().filter(n => n.title === "Restart required").every(n => !n.isTransient), "Both restart episodes use the non-transient system notification path");
  settings.set_boolean("notify-events", false);

  await Scripting.sleep(50);
  disableExtension();
  await waitForIndicatorPresence(false);

  const removedIndicator = currentIndicator();
  assert(!removedIndicator, "Indicator should be removed from status area after disable");
  assert(messages().filter(n => n.title === "Restart required").length === 2, "Restart notifications remain in the system source after extension disable");
  assert(indicator._destroyed, "Indicator should be destroyed after disable");
  assert(indicator._iconAnimation === null, "Indicator animation should be cleaned up after disable");

  enableExtension();
  await waitForIndicatorPresence(true);
  const reenabledIndicator = requireValue(currentIndicator(), "Indicator should be registered after re-enable");
  assert(reenabledIndicator !== indicator, "Re-enable should create a fresh indicator instance");

  disableExtension();
  await waitForIndicatorPresence(false);
  assert(!currentIndicator(), "Indicator should be removed after the second disable");
  assert(reenabledIndicator._destroyed, "Re-enabled indicator should be destroyed on disable");
  assert(reenabledIndicator._iconAnimation === null, "Re-enabled indicator animation should be cleaned up on disable");
  markSmokeCompleted();
}

export function finish() {
  console.info(`${UUID} smoke test finished`);
}
