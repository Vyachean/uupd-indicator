import { isServiceActiveOrStarting, isServiceUpdating, isServiceFailed } from "./predicates.js";
import {
  VISIBILITY_MODE_ALWAYS,
  VISIBILITY_MODE_AUTO,
  type DeploymentDetails,
  type DeploymentSource,
  type DeploymentStatus,
  type VisibilityMode,
} from "./contracts.js";

export { VISIBILITY_MODE_ALWAYS, VISIBILITY_MODE_AUTO };
export type { DeploymentSource, DeploymentStatus, VisibilityMode };
export type IndicatorMode = "hidden" | "updating" | "failed" | "timer-failed" | "reboot-required" | "idle" | "unavailable" | "unknown" | "disabled";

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
  serviceExecMainExitTimestamp: number | null;
  serviceInactiveEnterTimestamp: number | null;
  serviceInactiveExitTimestampMonotonic: number | null;
}

export interface DeploymentUpdate {
  status: DeploymentStatus;
  source: DeploymentSource;
  checkedAt: number | null;
  details?: DeploymentDetails;
}

export interface ExtensionState extends SystemdState {
  lastSuccessfulRunAt: number | null;
  deploymentStatus: DeploymentStatus;
  deploymentStatusSource: DeploymentSource;
  deploymentStatusCheckedAt: number | null;
  deploymentDetails: DeploymentDetails;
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
  serviceFailed: boolean;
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
    serviceExecMainExitTimestamp: null,
    serviceInactiveEnterTimestamp: null,
    serviceInactiveExitTimestampMonotonic: null,
  };
}

export function createInitialState(): ExtensionState {
  return {
    ...createSystemdState(),
    lastSuccessfulRunAt: null,
    deploymentStatus: "unknown",
    deploymentStatusSource: null,
    deploymentStatusCheckedAt: null,
    deploymentDetails: { currentVersion: null, pendingVersion: null, pendingId: null },
  };
}

export function isTimerEnabled(state: Pick<SystemdState, "timerUnitFileState">): boolean {
  return state.timerUnitFileState === "enabled" || state.timerUnitFileState === "enabled-runtime";
}

/** Owned by the extension, not by either system backend. */
export class IndicatorStateStore {
  private state: ExtensionState;

  constructor(lastSuccessfulRunAt: number | null = null) {
    this.state = { ...createInitialState(), lastSuccessfulRunAt };
  }
  private readonly listeners = new Set<() => void>();

  getState(): ExtensionState {
    return { ...this.state, deploymentDetails: { ...this.state.deploymentDetails } };
  }

  subscribe(callback: () => void): () => void {
    this.listeners.add(callback);
    return () => { this.listeners.delete(callback); };
  }

  setSystemdState(snapshot: Partial<SystemdState>): void {
    this.patchSystemdState({ ...createSystemdState(), ...snapshot });
  }

  patchSystemdState(snapshot: Partial<SystemdState>): void {
    const current: Record<string, unknown> = { ...this.state };
    if (Object.entries(snapshot).every(([key, value]: [string, unknown]) => current[key] === value))
      return;
    const next = { ...this.state, ...snapshot };
    const success = lastSuccessfulRun(next);
    if (success !== null)
      next.lastSuccessfulRunAt = success;
    this.state = next;
    this.notify();
  }

  updateDeploymentStatus({ status, source, checkedAt, details }: DeploymentUpdate): void {
    const deploymentDetails = details ?? { currentVersion: null, pendingVersion: null, pendingId: null };
    const changed = status !== this.state.deploymentStatus
      || source !== this.state.deploymentStatusSource
      || deploymentDetails.currentVersion !== this.state.deploymentDetails.currentVersion
      || deploymentDetails.pendingVersion !== this.state.deploymentDetails.pendingVersion
      || deploymentDetails.pendingId !== this.state.deploymentDetails.pendingId
      || (deploymentDetails.bootedId ?? null) !== (this.state.deploymentDetails.bootedId ?? null)
      || (status === "reboot-required" && checkedAt !== this.state.deploymentStatusCheckedAt);
    this.state = { ...this.state, deploymentStatus: status, deploymentStatusSource: source, deploymentStatusCheckedAt: checkedAt, deploymentDetails };
    if (changed)
      this.notify();
  }

  private notify(): void {
    for (const listener of this.listeners)
      try { listener(); } catch (error: unknown) {
        console.warn(`[uupd-indicator] state subscriber failed: ${String(error)}`);
      }
  }
}

export { isServiceActiveOrStarting, isServiceUpdating, isServiceFailed };

/** A successful process exit is not evidence that a new OS deployment was installed. */
export function lastSuccessfulRun(state: SystemdState): number | null {
  const exitedAt = state.serviceExecMainExitTimestamp;
  return state.serviceActiveState === "inactive" && state.serviceResult === "success"
    && state.serviceExecMainStatus === 0 && exitedAt !== null && Number.isSafeInteger(exitedAt) && exitedAt > 0
    ? exitedAt : null;
}

function getServiceStateIconName(mode: IndicatorMode): string {
  switch (mode) {
  case "failed":
  case "timer-failed":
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

  if (serviceUpdating) {
    mode = "updating";
  } else if (serviceFailed && !failureDismissed) {
    mode = "failed";
  } else if (state.timerActiveState === "failed") {
    mode = "timer-failed";
  } else if (rebootRequired && showRebootRequired) {
    mode = "reboot-required";
  } else if (visibilityMode === VISIBILITY_MODE_ALWAYS) {
    if (state.timerLoadState === "not-found" || state.serviceLoadState === "not-found")
      mode = "unavailable";
    else if (!state.timerUnitFileState || !serviceActiveState || (timerEnabled && !state.timerActiveState))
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
    serviceFailed,
    iconName: getServiceStateIconName(mode),
  };
}
