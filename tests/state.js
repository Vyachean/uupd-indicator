import {
  createInitialState,
  lastSuccessfulRun,
  IndicatorStateStore,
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
assert(!isTimerEnabled(initial), "unknown timer must not count as enabled");
assert(isTimerEnabled({ ...initial, timerUnitFileState: "enabled" }), "explicit enabled timer");
assert(isTimerEnabled({ ...initial, timerUnitFileState: "enabled-runtime" }), "runtime-enabled timer");
assert(!isTimerEnabled({ ...initial, timerUnitFileState: "disabled" }), "disabled timer");
assert(!isTimerEnabled({ ...initial, timerUnitFileState: "masked" }), "masked timer");
assert(deriveIndicatorState(initial).mode === "hidden", "default auto mode should hide an idle indicator");
assert(deriveIndicatorState(initial, { visibilityMode: "always" }).mode === "unknown", "always mode should distinguish missing information");

const enabledTimer = { ...initial, timerUnitFileState: "enabled", serviceActiveState: "active" };
const updating = deriveIndicatorState(enabledTimer);
assert(updating.mode === "updating", "enabled timer and active service should show updating");
assert(updating.visible && updating.pulsing, "updating indicator should be visible and pulse");
for (const timerUnitFileState of [null, "disabled", "static", "masked"]) {
  const observed = deriveIndicatorState({ ...initial, timerUnitFileState, serviceActiveState: "active" });
  assert(observed.mode === "updating" && observed.visible && observed.pulsing, "Observed service activity must not depend on timer enablement");
  assert(!observed.timerEnabled, "Do not invent enabled timer status");
}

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


assert(deriveIndicatorState({...initial, serviceLoadState: "not-found"}, {visibilityMode: "always"}).mode === "unavailable", "missing unit is unavailable");
assert(deriveIndicatorState({...initial, serviceActiveState: "inactive", timerUnitFileState: "disabled"}, {visibilityMode: "always"}).mode === "disabled", "disabled timer is not healthy idle");

const store = new IndicatorStateStore();
let changes = 0;
const unsubscribe = store.subscribe(() => changes++);
store.setSystemdState({ serviceActiveState: "inactive", timerUnitFileState: "enabled" });
store.updateDeploymentStatus({ status: "clean", source: "rpm-ostree", checkedAt: 1 });
const before = changes;
store.updateDeploymentStatus({ status: "clean", source: "rpm-ostree", checkedAt: 2 });
assert(changes === before && store.getState().deploymentStatusCheckedAt === 2, "clean timestamps should not redraw the UI");
store.patchSystemdState({ serviceActiveState: "active" });
assert(store.getState().timerUnitFileState === "enabled" && store.getState().deploymentStatus === "clean", "targeted systemd update must preserve other observations");
store.setSystemdState({});
assert(store.getState().serviceActiveState === null && store.getState().deploymentStatus === "clean", "systemd loss must preserve independent deployment result");
unsubscribe();
const after = changes;
store.updateDeploymentStatus({ status: "reboot-required", source: "rpm-ostree", checkedAt: 3 });
assert(changes === after, "unsubscribed listener must not receive updates");

assert(lastSuccessfulRun(initial) === null, "Never invent last successful run");
const success = { ...initial, serviceActiveState: "inactive", serviceResult: "success",
  serviceExecMainStatus: 0, serviceExecMainExitTimestamp: 1234 };
assert(lastSuccessfulRun(success) === 1234, "Use the actual successful process exit timestamp");
assert(lastSuccessfulRun({ ...success, serviceResult: "exit-code" }) === null, "Failure must not be reported as successful");
assert(lastSuccessfulRun({ ...success, serviceExecMainExitTimestamp: 0 }) === null, "Never-run service must not have a timestamp");
assert(deriveIndicatorState({ ...initial, timerUnitFileState: "enabled", serviceActiveState: "inactive" }, { visibilityMode: "always" }).mode === "unknown", "Unknown runtime timer state is not idle");

const detailStore = new IndicatorStateStore();
let detailChanges = 0;
const stopDetails = detailStore.subscribe(() => detailChanges++);
detailStore.updateDeploymentStatus({ status: "clean", source: "rpm-ostree", checkedAt: 1,
  details: { currentVersion: "45.1", pendingVersion: null, pendingId: null } });
const firstDetails = detailChanges;
detailStore.updateDeploymentStatus({ status: "clean", source: "rpm-ostree", checkedAt: 2,
  details: { currentVersion: "45.1", pendingVersion: null, pendingId: null } });
assert(detailChanges === firstDetails, "Identical details with an idle timestamp should not redraw");
detailStore.updateDeploymentStatus({ status: "clean", source: "rpm-ostree", checkedAt: 3,
  details: { currentVersion: "45.2", pendingVersion: null, pendingId: null } });
assert(detailChanges === firstDetails + 1 && detailStore.getState().deploymentDetails.currentVersion === "45.2", "Changed version must redraw");
detailStore.updateDeploymentStatus({ status: "unknown", source: null, checkedAt: null });
assert(detailStore.getState().deploymentDetails.currentVersion === null, "Unknown observations must not keep stale versions");
stopDetails();

const history = new IndicatorStateStore();
history.setSystemdState(success);
assert(history.getState().lastSuccessfulRunAt === 1234, "Cache a confirmed successful exit");
history.patchSystemdState({ serviceActiveState: "activating" });
assert(history.getState().lastSuccessfulRunAt === 1234, "Retain history during the next run");
history.setSystemdState({serviceActiveState:"failed",serviceExecMainExitTimestamp:9999,serviceResult:"exit-code",serviceExecMainStatus:1});
assert(history.getState().lastSuccessfulRunAt === 1234, "A failed run must not replace successful history");
history.setSystemdState({});
assert(history.getState().lastSuccessfulRunAt === 1234, "Retain history after a unit unload");
assert(new IndicatorStateStore(1234).getState().lastSuccessfulRunAt === 1234, "Seed history from settings");
const failedTimer = deriveIndicatorState({...initial, timerActiveState:"failed",timerUnitFileState:"enabled",serviceActiveState:"inactive"});
assert(failedTimer.mode === "timer-failed" && failedTimer.visible && failedTimer.iconName === "dialog-warning-symbolic", "Failed timers must be visible in Auto");
