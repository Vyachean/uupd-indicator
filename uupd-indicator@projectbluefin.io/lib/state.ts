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

/** Only observed systemd properties; derived values are computed, never stored. */
export interface SystemdState {
  timerLoadState: string | null;
  timerUnitFileState: string | null;
  timerActiveState: string | null;
  timerNextElapseUSecRealtime: number | null;
  serviceLoadState: string | null;
  serviceActiveState: string | null;
  serviceSubState: string | null;
  serviceResult: string | null;
  serviceExecMainStatus: number | null;
  serviceInactiveEnterTimestamp: number | null;
  serviceInactiveExitTimestampMonotonic: number | null;
}

export interface DeploymentUpdate {
  status: DeploymentStatus;
  source: DeploymentSource;
  checkedAt: number | null;
}

export interface ExtensionState extends SystemdState {
  deploymentStatus: DeploymentStatus;
  deploymentStatusSource: DeploymentSource;
  deploymentStatusCheckedAt: number | null;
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

export function createSystemdState(): SystemdState {
  return {
    timerLoadState: null,
    timerUnitFileState: null,
    timerActiveState: null,
    timerNextElapseUSecRealtime: null,
    serviceLoadState: null,
    serviceActiveState: null,
    serviceSubState: null,
    serviceResult: null,
    serviceExecMainStatus: null,
    serviceInactiveEnterTimestamp: null,
    serviceInactiveExitTimestampMonotonic: null,
  };
}

export function createInitialState(): ExtensionState {
  return {
    ...createSystemdState(),
    deploymentStatus: "unknown",
    deploymentStatusSource: null,
    deploymentStatusCheckedAt: null,
  };
}

export function isTimerEnabled(state: Pick<SystemdState, "timerUnitFileState">): boolean {
  return state.timerUnitFileState === "enabled" || state.timerUnitFileState === "enabled-runtime";
}

/** Owned by the extension, not by either system backend. */
export class IndicatorStateStore {
  private state = createInitialState();
  private readonly listeners = new Set<() => void>();

  getState(): ExtensionState {
    return { ...this.state };
  }

  subscribe(callback: () => void): () => void {
    this.listeners.add(callback);
    return () => { this.listeners.delete(callback); };
  }

  setSystemdState(snapshot: Partial<SystemdState>): void {
    this.patchSystemdState({ ...createSystemdState(), ...snapshot });
  }

  patchSystemdState(snapshot: Partial<SystemdState>): void {
    const next = { ...this.state, ...snapshot };
    if (JSON.stringify(next) === JSON.stringify(this.state))
      return;
    this.state = next;
    this.notify();
  }

  updateDeploymentStatus({ status, source, checkedAt }: DeploymentUpdate): void {
    const changed = status !== this.state.deploymentStatus
      || source !== this.state.deploymentStatusSource
      || (status === "reboot-required" && checkedAt !== this.state.deploymentStatusCheckedAt);
    this.state = { ...this.state, deploymentStatus: status, deploymentStatusSource: source, deploymentStatusCheckedAt: checkedAt };
    if (changed)
      this.notify();
  }

  private notify(): void {
    for (const listener of this.listeners)
      listener();
  }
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
  const serviceActiveState = state.serviceActiveState;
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
