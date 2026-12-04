import Gio from "gi://Gio";

import { isServiceActiveOrStarting } from "./predicates.js";
import { getShowRebootRequired, SHOW_REBOOT_REQUIRED_KEY, type SettingsFacade } from "./settings.js";
import {
  checkDeploymentStatus as defaultCheckDeploymentStatus,
  type Cancellable,
  type DeploymentCheckResult,
} from "./deploymentStatusProvider.js";
import type { DeploymentUpdate, StateProviderLike } from "./systemdProvider.js";

export interface DeploymentStatusCoordinatorOptions {
  checkDeploymentStatus?: (cancellable: Cancellable) => Promise<DeploymentCheckResult>;
}

function clearDeploymentStatus(provider: StateProviderLike): void {
  const result: DeploymentUpdate = { status: "unknown", source: null, checkedAt: null };
  provider.updateDeploymentStatus(result);
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function createDeploymentStatusCoordinator(
  provider: StateProviderLike,
  settings: SettingsFacade,
  { checkDeploymentStatus = defaultCheckDeploymentStatus }: DeploymentStatusCoordinatorOptions = {},
): { destroy(): void; refresh(): void } {
  let destroyed = false;
  let checking = false;
  let pendingCheck = false;
  let prevServiceBusy = false;
  let activeCancellable: Cancellable | null = null;
  let sleepSignalId = 0;
  let deploymentSignalId = 0;
  let sleepBus: Gio.DBusConnection | null = null;

  function isCurrentCheck(cancellable: Cancellable): boolean {
    return !destroyed && activeCancellable === cancellable;
  }

  async function check(): Promise<void> {
    if (destroyed)
      return;
    if (checking) {
      pendingCheck = true;
      return;
    }
    if (!getShowRebootRequired(settings))
      return;

    checking = true;
    const cancellable = new Gio.Cancellable();
    activeCancellable?.cancel();
    activeCancellable = cancellable;

    try {
      const result = await checkDeploymentStatus(cancellable);
      if (isCurrentCheck(cancellable)
          && !cancellable.is_cancelled()
          && getShowRebootRequired(settings))
        provider.updateDeploymentStatus(result);
    } catch (error: unknown) {
      if (!cancellable.is_cancelled() && isCurrentCheck(cancellable)) {
        clearDeploymentStatus(provider);
        console.warn(`[uupd-indicator] Deployment status check error: ${getErrorMessage(error)}`);
      }
    } finally {
      if (activeCancellable === cancellable)
        activeCancellable = null;
      checking = false;
      if (pendingCheck) {
        pendingCheck = false;
        void check();
      }
    }
  }

  const stateSignalId = provider.connect("state-changed", () => {
    const state = provider.getState();
    const serviceBusy = isServiceActiveOrStarting(state.serviceActiveState ?? state.serviceState ?? null);
    if (prevServiceBusy && !serviceBusy)
      void check();
    prevServiceBusy = serviceBusy;
  });

  const settingsSignalId = settings.connect(`changed::${SHOW_REBOOT_REQUIRED_KEY}`, () => {
    clearDeploymentStatus(provider);
    if (getShowRebootRequired(settings)) {
      void check();
    } else {
      pendingCheck = false;
      activeCancellable?.cancel();
    }
  });

  // logind emits PrepareForSleep(false) after resume; do not poll in idle.
  try {
    sleepBus = Gio.DBus.system;
    sleepSignalId = sleepBus.signal_subscribe("org.freedesktop.login1",
      "org.freedesktop.login1.Manager", "PrepareForSleep", "/org/freedesktop/login1",
      null, Gio.DBusSignalFlags.NONE, (_bus, _sender, _path, _iface, _signal, parameters) => {
        if (!parameters.get_child_value(0).get_boolean())
          void check();
      });
  } catch { /* logind is optional; menu and service events still refresh */ }

  // External rpm-ostree operations can change deployment state without uupd.
  // Subscribe without activating the daemon or polling. bootc-only external
  // changes still rely on menu, resume and uupd completion refreshes.
  try {
    sleepBus ??= Gio.DBus.system;
    deploymentSignalId = sleepBus.signal_subscribe("org.projectatomic.rpmostree1",
      "org.freedesktop.DBus.Properties", "PropertiesChanged", "/org/projectatomic/rpmostree1/Sysroot",
      "org.projectatomic.rpmostree1.Sysroot", Gio.DBusSignalFlags.NONE, () => { void check(); });
  } catch { /* rpm-ostree is optional */ }

  void check();

  return {
    refresh() { void check(); },
    destroy() {
      destroyed = true;
      activeCancellable?.cancel();
      activeCancellable = null;
      if (sleepSignalId && sleepBus)
        sleepBus.signal_unsubscribe(sleepSignalId);
      if (deploymentSignalId && sleepBus)
        sleepBus.signal_unsubscribe(deploymentSignalId);
      deploymentSignalId = 0;
      sleepSignalId = 0;
      sleepBus = null;
      provider.disconnect(stateSignalId);
      if (settingsSignalId)
        settings.disconnect(settingsSignalId);
    },
  };
}
