import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { isServiceActiveOrStarting } from "./predicates.js";
import {
  checkDeploymentStatus as defaultCheckDeploymentStatus,
  type Cancellable,
  type BootcRetryState,
  type DeploymentCheckResult,
} from "./deploymentStatusProvider.js";
import type { DeploymentUpdate, IndicatorStateStore } from "./state.js";
import { RepeatedDiagnosticLogger } from "./diagnostics.js";

export interface SystemBusConnection {
  signal_subscribe(...args: Parameters<Gio.DBusConnection["signal_subscribe"]>): number;
  signal_unsubscribe(id: number): void;
}

export type SystemBusAcquirer = (
  cancellable: Gio.Cancellable,
  callback: (connection: SystemBusConnection | null, error?: unknown) => void,
) => void;

export interface DeploymentStatusCoordinatorOptions {
  checkDeploymentStatus?: (cancellable: Cancellable) => Promise<DeploymentCheckResult>;
  minCheckIntervalMs?: number;
  acquireSystemBus?: SystemBusAcquirer;
  warn?: (message: string) => void;
}

// Ignore unrelated Sysroot properties; only deployment changes can alter reboot status.
export function hasDeploymentChange(parameters: GLib.Variant): boolean {
  return (parameters.get_child_value(1).lookup_value("Deployments", null) as GLib.Variant | null) !== null
    || parameters.get_child_value(2).get_strv().includes("Deployments");
}

function clearDeploymentStatus(store: IndicatorStateStore): void {
  const result: DeploymentUpdate = { status: "unknown", source: null, checkedAt: null };
  store.updateDeploymentStatus(result);
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function createDeploymentStatusCoordinator(
  store: IndicatorStateStore,
  { checkDeploymentStatus, minCheckIntervalMs = 5_000, acquireSystemBus, warn }: DeploymentStatusCoordinatorOptions = {},
): { destroy(): void; refresh(): void } {
  let destroyed = false;
  let pendingCheck = false;
  let refreshSourceId = 0;
  let nextCheckAt = 0;
  const bootcRetryState: BootcRetryState = { requiresRoot: false, retryAt: 0 };
  const probe = checkDeploymentStatus ?? ((cancellable: Cancellable) =>
    defaultCheckDeploymentStatus(cancellable, { bootcRetryState }));
  let prevServiceBusy = false;
  let activeCancellable: Cancellable | null = null;
  let sleepSignalId = 0;
  let deploymentSignalId = 0;
  let sleepBus: SystemBusConnection | null = null;
  const busCancellable = new Gio.Cancellable();
  const diagnostics = new RepeatedDiagnosticLogger(warn);

  function isCurrentCheck(cancellable: Cancellable): boolean {
    return !destroyed && activeCancellable === cancellable;
  }

  function cancelScheduledRefresh(): void {
    if (refreshSourceId) {
      GLib.source_remove(refreshSourceId);
      refreshSourceId = 0;
    }
  }

  async function check(): Promise<void> {
    if (destroyed)
      return;
    if (activeCancellable) {
      pendingCheck = true;
      return;
    }
    const remainingMs = Math.ceil((nextCheckAt - GLib.get_monotonic_time()) / 1000);
    if (remainingMs > 0) {
      if (!refreshSourceId) {
        refreshSourceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, remainingMs, () => {
          refreshSourceId = 0;
          void check();
          return GLib.SOURCE_REMOVE;
        });
      }
      return;
    }
    cancelScheduledRefresh();
    nextCheckAt = GLib.get_monotonic_time() + minCheckIntervalMs * 1000;
    const cancellable = new Gio.Cancellable();
    activeCancellable = cancellable;

    try {
      const result = await probe(cancellable);
      if (isCurrentCheck(cancellable)
          && !cancellable.is_cancelled())
        store.updateDeploymentStatus(result);
      if (isCurrentCheck(cancellable) && !cancellable.is_cancelled())
        diagnostics.recovered("Deployment status check error");
    } catch (error: unknown) {
      if (!cancellable.is_cancelled() && isCurrentCheck(cancellable)) {
        clearDeploymentStatus(store);
        diagnostics.warn("Deployment status check error", getErrorMessage(error));
      }
    } finally {
      if (activeCancellable === cancellable)
        activeCancellable = null;
      if (pendingCheck) {
        pendingCheck = false;
        void check();
      }
    }
  }

  const unsubscribe = store.subscribe(() => {
    const state = store.getState();
    const serviceBusy = isServiceActiveOrStarting(state.serviceActiveState);
    if (prevServiceBusy && !serviceBusy)
      void check();
    prevServiceBusy = serviceBusy;
  });

  function registerSubscriptions(bus: SystemBusConnection): void {
    if (destroyed || busCancellable.is_cancelled())
      return;
    sleepBus = bus;
    try {
      const onResume = (
        _connection: Gio.DBusConnection, _sender: string | null, _path: string, _iface: string,
        _signal: string, parameters: GLib.Variant,
      ) => {
        if (!parameters.get_child_value(0).get_boolean())
          void check();
      };
      const loginName = "org.freedesktop.login1";
      const loginManager = "org.freedesktop.login1.Manager";
      const sleepPath = "/org/freedesktop/login1";
      sleepSignalId = bus.signal_subscribe(loginName, loginManager, "PrepareForSleep",
        sleepPath, null, Gio.DBusSignalFlags.NONE, onResume);
    } catch (error: unknown) {
      diagnostics.warn("Could not subscribe to logind resume notifications", getErrorMessage(error));
    }
    if (sleepSignalId)
      diagnostics.recovered("Could not subscribe to logind resume notifications");

    // External rpm-ostree operations can change deployment state without uupd.
    // Subscribe without activating the daemon or polling. bootc-only external
    // changes still rely on menu, resume and uupd completion refreshes.
    try {
      const onDeploymentChange = (
        _connection: Gio.DBusConnection, _sender: string | null, _path: string, _iface: string,
        _signal: string, parameters: GLib.Variant,
      ) => {
        if (hasDeploymentChange(parameters))
          void check();
      };
      const rpmOstreeName = "org.projectatomic.rpmostree1";
      const propertiesInterface = "org.freedesktop.DBus.Properties";
      const sysrootPath = "/org/projectatomic/rpmostree1/Sysroot";
      const sysrootInterface = "org.projectatomic.rpmostree1.Sysroot";
      deploymentSignalId = bus.signal_subscribe(rpmOstreeName, propertiesInterface, "PropertiesChanged",
        sysrootPath, sysrootInterface, Gio.DBusSignalFlags.NONE, onDeploymentChange);
    } catch (error: unknown) {
      diagnostics.warn("Could not subscribe to rpm-ostree deployment notifications", getErrorMessage(error));
    }
    if (deploymentSignalId)
      diagnostics.recovered("Could not subscribe to rpm-ostree deployment notifications");
  }

  // logind emits PrepareForSleep(false) after resume; do not poll in idle.
  const getSystemBus = acquireSystemBus ?? ((cancellable, callback) => {
    Gio.bus_get(Gio.BusType.SYSTEM, cancellable, (_source, result) => {
      try {
        callback(Gio.bus_get_finish(result));
      } catch (error: unknown) {
        callback(null, error);
      }
    });
  });
  try {
    getSystemBus(busCancellable, (bus, error) => {
      if (destroyed || busCancellable.is_cancelled())
        return;
      if (!bus) {
        diagnostics.warn("Could not acquire system bus for deployment notifications", getErrorMessage(error));
        return;
      }
      diagnostics.recovered("Could not acquire system bus for deployment notifications");
      registerSubscriptions(bus);
    });
  } catch (error: unknown) {
    diagnostics.warn("Could not acquire system bus for deployment notifications", getErrorMessage(error));
  }

  void check();

  return {
    refresh() { void check(); },
    destroy() {
      destroyed = true;
      pendingCheck = false;
      cancelScheduledRefresh();
      activeCancellable?.cancel();
      activeCancellable = null;
      busCancellable.cancel();
      if (sleepSignalId && sleepBus)
        sleepBus.signal_unsubscribe(sleepSignalId);
      if (deploymentSignalId && sleepBus)
        sleepBus.signal_unsubscribe(deploymentSignalId);
      deploymentSignalId = 0;
      sleepSignalId = 0;
      sleepBus = null;
      unsubscribe();
    },
  };
}
