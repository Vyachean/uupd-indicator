import { isServiceActiveOrStarting, isServiceUpdating, isServiceFailed } from "./predicates.js";
import {
  VISIBILITY_MODE_ALWAYS,
  VISIBILITY_MODE_AUTO,
  type DeploymentSource,
  type DeploymentStatus,
  type VisibilityMode,
} from "./contracts.js";

export { VISIBILITY_MODE_ALWAYS, VISIBILITY_MODE_AUTO };
export type { DeploymentSource, DeploymentStatus, VisibilityMode };
export type IndicatorMode = "hidden" | "updating" | "failed" | "reboot-required" | "idle" | "unavailable" | "unknown" | "disabled";

/** Snapshot of the systemd units and deployment probe used by the indicator. */
export interface ExtensionState {
  deploymentStatus: DeploymentStatus;
  deploymentStatusSource: DeploymentSource;
  deploymentStatusCheckedAt: number | null;
  timerEnabled: boolean;
  timerLoadState: string | null;
  timerUnitFileState: string | null;
  timerActiveState: string | null;
  timerSubState: string | null;
  timerNextElapseUSecRealtime: number | null;
  timerLastTriggerUSec: number | null;
  serviceState: string | null;
  serviceLoadState: string | null;
  serviceActiveState: string | null;
  serviceSubState: string | null;
  serviceResult: string | null;
  serviceExecMainStatus: number | null;
  serviceActiveEnterTimestamp: number | null;
  serviceInactiveEnterTimestamp: number | null;
  serviceInactiveExitTimestampMonotonic: number | null;
}

export interface IndicatorStateOptions {
  failureDismissed?: boolean;
  showRebootRequired?: boolean;
  visibilityMode?: VisibilityMode;
}

export interface DerivedIndicatorState {
  mode: IndicatorMode;
  visible: boolean;
  pulsing: boolean;
  timerEnabled: boolean;
  serviceActiveState: string | null;
  deploymentStatus: DeploymentStatus;
  serviceFailed: boolean;
  serviceUpdating: boolean;
  rebootRequired: boolean;
  showRebootRequired: boolean;
  visibilityMode: VisibilityMode;
  iconName: string;
}

export function createInitialState(): ExtensionState {
  return {
    deploymentStatus: "unknown",
    deploymentStatusSource: null,
    deploymentStatusCheckedAt: null,
    timerEnabled: false,
    timerLoadState: null,
    timerUnitFileState: null,
    timerActiveState: null,
    timerSubState: null,
    timerNextElapseUSecRealtime: null,
    timerLastTriggerUSec: null,
    serviceState: null,
    serviceLoadState: null,
    serviceActiveState: null,
    serviceSubState: null,
    serviceResult: null,
    serviceExecMainStatus: null,
    serviceActiveEnterTimestamp: null,
    serviceInactiveEnterTimestamp: null,
    serviceInactiveExitTimestampMonotonic: null,
  };
}

export function isTimerEnabled(
  state: Pick<ExtensionState, "timerEnabled"> & Partial<Pick<ExtensionState, "timerUnitFileState">>,
): boolean {
  const unitFileState = state.timerUnitFileState;
  if (unitFileState !== null && unitFileState !== undefined)
    return unitFileState === "enabled" || unitFileState === "enabled-runtime";

  return state.timerEnabled;
}

export { isServiceActiveOrStarting, isServiceUpdating, isServiceFailed };

function getServiceStateIconName(mode: IndicatorMode): string {
  switch (mode) {
  case "failed":
    return "dialog-warning-symbolic";
  case "reboot-required":
    return "system-reboot-symbolic";
  case "updating":
    return "folder-download-symbolic";
  case "unavailable":
  case "unknown":
    return "dialog-question-symbolic";
  case "disabled":
  case "idle":
  case "hidden":
    return "view-refresh-symbolic";
  default:
    return "view-refresh-symbolic";
  }
}

export function deriveIndicatorState(
  state: ExtensionState,
  options: IndicatorStateOptions = {},
): DerivedIndicatorState {
  const timerEnabled = isTimerEnabled(state);
  const serviceActiveState = state.serviceActiveState ?? state.serviceState;
  const deploymentStatus = state.deploymentStatus;
  const serviceFailed = isServiceFailed(serviceActiveState);
  const serviceUpdating = isServiceUpdating(serviceActiveState, state.serviceSubState);
  const rebootRequired = deploymentStatus === "reboot-required";
  const failureDismissed = Boolean(options.failureDismissed);
  const showRebootRequired = options.showRebootRequired !== false;
  const visibilityMode = options.visibilityMode === VISIBILITY_MODE_ALWAYS
    ? VISIBILITY_MODE_ALWAYS
    : VISIBILITY_MODE_AUTO;

  let mode: IndicatorMode = "hidden";

  if (serviceUpdating && timerEnabled) {
    mode = "updating";
  } else if (serviceFailed && !failureDismissed) {
    mode = "failed";
  } else if (rebootRequired && showRebootRequired) {
    mode = "reboot-required";
  } else if (visibilityMode === VISIBILITY_MODE_ALWAYS) {
    if (state.timerLoadState === "not-found" || state.serviceLoadState === "not-found")
      mode = "unavailable";
    else if (!state.timerUnitFileState || !serviceActiveState)
      mode = "unknown";
    else if (!timerEnabled)
      mode = "disabled";
    else
      mode = "idle";
  }

  return {
    mode,
    visible: mode !== "hidden",
    pulsing: mode === "updating",
    timerEnabled,
    serviceActiveState,
    deploymentStatus,
    serviceFailed,
    serviceUpdating,
    rebootRequired,
    showRebootRequired,
    visibilityMode,
    iconName: getServiceStateIconName(mode),
  };
}
