import {
  createInitialState,
  deriveIndicatorState,
  isServiceFailed,
  isServiceUpdating,
  isTimerEnabled,
} from "../dist/uupd-indicator@projectbluefin.io/lib/state.js";

function assert(condition, message) {
  if (!condition)
    throw new Error(message);
}

assert(isServiceUpdating("active"), "active service should count as updating");
assert(isServiceUpdating("activating"), "activating service should count as updating");
assert(!isServiceUpdating("inactive"), "inactive service should not count as updating");
assert(isServiceFailed("failed"), "failed service should be recognized");
assert(!isServiceFailed("active"), "active service should not be failed");

const initial = createInitialState();
assert(isTimerEnabled(initial) === false, "initial timer should be disabled");
assert(deriveIndicatorState(initial).mode === "hidden", "default auto mode should hide an idle indicator");
assert(deriveIndicatorState(initial, { visibilityMode: "always" }).mode === "idle", "always mode should show idle indicator");

const enabledTimer = { ...initial, timerUnitFileState: "enabled", serviceActiveState: "active" };
const updating = deriveIndicatorState(enabledTimer);
assert(updating.mode === "updating", "enabled timer and active service should show updating");
assert(updating.visible && updating.pulsing, "updating indicator should be visible and pulse");

const failed = { ...initial, serviceActiveState: "failed" };
assert(deriveIndicatorState(failed).mode === "failed", "failure should take priority over deployment status");
assert(deriveIndicatorState(failed, { failureDismissed: true }).mode === "hidden", "dismissed failure should be hidden in auto mode");

const rebootRequired = { ...initial, deploymentStatus: "reboot-required" };
assert(deriveIndicatorState(rebootRequired).mode === "reboot-required", "reboot status should be shown by default");
assert(deriveIndicatorState(rebootRequired, { showRebootRequired: false }).mode === "hidden", "disabled reboot notices should be hidden");

const legacyActiveField = { ...initial, serviceState: "active" };
assert(deriveIndicatorState({ ...legacyActiveField, timerEnabled: true }).mode === "updating", "legacy serviceState should still be recognized");
