import {
  createInitialState,
  deriveIndicatorState,
  isServiceFailed,
  isServiceActiveOrStarting,
  isServiceUpdating,
  isTimerEnabled,
} from "../dist/uupd-indicator@vyachean.github.io/lib/state.js";

function assert(condition, message) {
  if (!condition)
    throw new Error(message);
}

assert(isServiceUpdating("active"), "active service should count as updating");
assert(isServiceUpdating("activating"), "activating service should count as updating");
assert(isServiceUpdating("activating", "start"), "a normal activating start should count as updating");
assert(!isServiceUpdating("activating", "auto-restart"), "systemd retry delay should not count as active update work");
assert(!isServiceUpdating("activating", "auto-restart-queued"), "queued systemd retry should not count as active update work");
assert(isServiceActiveOrStarting("activating"), "retry delay should remain busy for completion transition tracking");
assert(!isServiceUpdating("inactive"), "inactive service should not count as updating");
assert(isServiceFailed("failed"), "failed service should be recognized");
assert(!isServiceFailed("active"), "active service should not be failed");

const initial = createInitialState();
assert(isTimerEnabled(initial) === false, "initial timer should be disabled");
assert(
  isTimerEnabled({ ...initial, timerUnitFileState: "enabled", timerEnabled: false }),
  "explicit enabled UnitFileState should be authoritative",
);
assert(
  !isTimerEnabled({ ...initial, timerUnitFileState: "disabled", timerEnabled: true }),
  "explicit disabled UnitFileState should override a stale derived enabled value",
);
assert(
  !isTimerEnabled({ ...initial, timerUnitFileState: "masked", timerEnabled: true }),
  "explicit masked UnitFileState should override a stale derived enabled value",
);
assert(
  isTimerEnabled({ ...initial, timerUnitFileState: null, timerEnabled: true }),
  "derived timerEnabled should remain a fallback when UnitFileState is unavailable",
);
assert(deriveIndicatorState(initial).mode === "hidden", "default auto mode should hide an idle indicator");
assert(deriveIndicatorState(initial, { visibilityMode: "always" }).mode === "unknown", "always mode should distinguish missing information");

const enabledTimer = { ...initial, timerUnitFileState: "enabled", serviceActiveState: "active" };
const updating = deriveIndicatorState(enabledTimer);
assert(updating.mode === "updating", "enabled timer and active service should show updating");
assert(updating.visible && updating.pulsing, "updating indicator should be visible and pulse");

const retrying = deriveIndicatorState({
  ...initial,
  timerUnitFileState: "enabled",
  serviceActiveState: "activating",
  serviceSubState: "auto-restart",
});
assert(retrying.mode === "hidden", "auto-restart delay should not display active update work in auto mode");

const failed = { ...initial, serviceActiveState: "failed" };
assert(deriveIndicatorState(failed).mode === "failed", "failure should take priority over deployment status");
assert(deriveIndicatorState(failed, { failureDismissed: true }).mode === "hidden", "dismissed failure should be hidden in auto mode");

const rebootRequired = { ...initial, deploymentStatus: "reboot-required" };
assert(deriveIndicatorState(rebootRequired).mode === "reboot-required", "reboot status should be shown by default");
assert(deriveIndicatorState(rebootRequired, { showRebootRequired: false }).mode === "hidden", "disabled reboot notices should be hidden");

const legacyActiveField = { ...initial, serviceState: "active" };
assert(deriveIndicatorState({ ...legacyActiveField, timerEnabled: true }).mode === "updating", "legacy serviceState should still be recognized");

assert(deriveIndicatorState({...initial, serviceLoadState: "not-found"}, {visibilityMode: "always"}).mode === "unavailable", "missing unit is unavailable");
assert(deriveIndicatorState({...initial, serviceActiveState: "inactive", timerUnitFileState: "disabled"}, {visibilityMode: "always"}).mode === "disabled", "disabled timer is not healthy idle");
