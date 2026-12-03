import GObject from "gi://GObject";
import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { createInitialState, isTimerEnabled, type ExtensionState } from "./state.js";

const DBUS_NAME = "org.freedesktop.systemd1";
const DBUS_SERVICE_PATH = "/org/freedesktop/systemd1/unit/uupd_2eservice";
const DBUS_TIMER_PATH = "/org/freedesktop/systemd1/unit/uupd_2etimer";
const DEBUG = false;

export interface DeploymentUpdate {
  status: ExtensionState["deploymentStatus"];
  source: ExtensionState["deploymentStatusSource"];
  checkedAt: number | null;
}

export interface StateProviderLike {
  start(): void;
  destroy(): void;
  getState(): ExtensionState;
  updateDeploymentStatus(update: DeploymentUpdate): void;
  connect(signal: "state-changed", callback: () => void): number;
  disconnect(id: number): void;
}

interface StateProviderSignals extends GObject.Object.SignalSignatures {
  "state-changed": () => void;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function debug(message: string): void {
  if (DEBUG)
    console.debug(`[uupd-indicator] ${message}`);
}

function unpackMaybeVariant(value: unknown): unknown {
  if (typeof value === "object" && value !== null && "deep_unpack" in value) {
    const variant = value as { deep_unpack: () => unknown };
    return variant.deep_unpack();
  }
  return value;
}

function normalizeOptionalString(value: unknown): string | null {
  const unpacked = unpackMaybeVariant(value);
  return typeof unpacked === "string" && unpacked.length > 0 ? unpacked : null;
}

function normalizeOptionalNumber(value: unknown): number | null {
  const unpacked = unpackMaybeVariant(value);
  if (typeof unpacked === "number")
    return unpacked;
  if (typeof unpacked === "bigint")
    return Number(unpacked);
  return null;
}

const StateProvider = GObject.registerClass(
  {
    Signals: {
      "state-changed": {},
    },
  },
  class StateProvider extends GObject.Object {
    declare $signals: StateProviderSignals;
    declare connect: GObject.SignalMethods<this, StateProviderSignals>["connect"];
    declare connect_after: GObject.SignalMethods<this, StateProviderSignals>["connect_after"];
    declare emit: GObject.SignalMethods<this, StateProviderSignals>["emit"];
    declare protected _state: ExtensionState;

    override _init(): void {
      super._init();
      this._state = createInitialState();
    }

    start(): void {}

    destroy(): void {}

    getState(): ExtensionState {
      return { ...this._state };
    }

    protected _setState(nextState: Partial<ExtensionState>): void {
      const normalizedState: ExtensionState = {
        ...createInitialState(),
        ...nextState,
      };
      normalizedState.timerEnabled = isTimerEnabled(normalizedState);
      normalizedState.serviceState = normalizedState.serviceActiveState ?? normalizedState.serviceState ?? null;

      if (JSON.stringify(this._state) === JSON.stringify(normalizedState))
        return;
      this._state = normalizedState;
      this.emit("state-changed");
    }

    updateDeploymentStatus({ status, source, checkedAt }: DeploymentUpdate): void {
      this._setState({
        ...this._state,
        deploymentStatus: status ?? "unknown",
        deploymentStatusSource: source ?? null,
        deploymentStatusCheckedAt: checkedAt ?? null,
      });
    }
  }
);

export const SystemdUupdStateProvider = GObject.registerClass(
  class SystemdUupdStateProvider extends StateProvider {
    declare private _destroyed: boolean;
    declare private _initCancellable: Gio.Cancellable | null;
    declare private _timerUnitProxy: Gio.DBusProxy | null;
    declare private _timerTypeProxy: Gio.DBusProxy | null;
    declare private _serviceUnitProxy: Gio.DBusProxy | null;
    declare private _serviceTypeProxy: Gio.DBusProxy | null;
    declare private _proxySignalIds: Array<{ proxy: Gio.DBusProxy; id: number }>;

    override _init(): void {
      super._init();
      this._destroyed = false;
      this._initCancellable = new Gio.Cancellable();
      this._timerUnitProxy = null;
      this._timerTypeProxy = null;
      this._serviceUnitProxy = null;
      this._serviceTypeProxy = null;
      this._proxySignalIds = [];
    }

    override start(): void {
      if (this._destroyed)
        return;
      this._initProxy("timerUnit", DBUS_TIMER_PATH, "org.freedesktop.systemd1.Unit");
      this._initProxy("timerType", DBUS_TIMER_PATH, "org.freedesktop.systemd1.Timer");
      this._initProxy("serviceUnit", DBUS_SERVICE_PATH, "org.freedesktop.systemd1.Unit");
      this._initProxy("serviceType", DBUS_SERVICE_PATH, "org.freedesktop.systemd1.Service");
    }

    override destroy(): void {
      if (this._destroyed)
        return;
      this._destroyed = true;
      this._initCancellable?.cancel();
      for (const { proxy, id } of this._proxySignalIds) {
        if (id)
          proxy.disconnect(id);
      }
      this._proxySignalIds = [];
      this._initCancellable = null;
      this._timerUnitProxy = null;
      this._timerTypeProxy = null;
      this._serviceUnitProxy = null;
      this._serviceTypeProxy = null;
    }

    private _initProxy(
      kind: "timerUnit" | "timerType" | "serviceUnit" | "serviceType",
      objectPath: string,
      interfaceName: string,
    ): void {
      const proxy = new Gio.DBusProxy({
        // Delay obtaining the system bus until enable/start so imports remain safe in
        // Shell test tools that initialize modules before creating a session bus.
        g_connection: Gio.DBus.system,
        g_name: DBUS_NAME,
        g_object_path: objectPath,
        g_interface_name: interfaceName,
      });
      this[`_${kind}Proxy`] = proxy;
      proxy.init_async(GLib.PRIORITY_DEFAULT, this._initCancellable, (initializedProxy, result) => {
        if (this._destroyed)
          return;
        if (!initializedProxy)
          return;
        try {
          initializedProxy.init_finish(result);
          const id = initializedProxy.connect("g-properties-changed", () => this._refreshState());
          this._proxySignalIds.push({ proxy: initializedProxy, id });
          this._refreshState();
        } catch (error) {
          if (this._isCancelledError(error))
            return;
          console.warn(`[uupd-indicator] Failed to initialize ${kind} proxy: ${errorMessage(error)}`);
          this[`_${kind}Proxy`] = null;
          this._refreshState();
        }
      });
    }

    private _isCancelledError(error: unknown): boolean {
      if (typeof error !== "object" || error === null || !("matches" in error))
        return false;
      const gerror = error as { matches?: (domain: number, code: number) => boolean };
      return typeof gerror.matches === "function"
        && gerror.matches(Gio.io_error_quark(), Gio.IOErrorEnum.CANCELLED);
    }

    private _getStringProperty(proxy: Gio.DBusProxy | null, propertyName: string): string | null {
      return proxy ? normalizeOptionalString(proxy.get_cached_property(propertyName)) : null;
    }

    private _getNumberProperty(proxy: Gio.DBusProxy | null, propertyName: string): number | null {
      return proxy ? normalizeOptionalNumber(proxy.get_cached_property(propertyName)) : null;
    }

    private _refreshState(): void {
      if (this._destroyed)
        return;
      const nextState: Partial<ExtensionState> = {
        timerLoadState: this._getStringProperty(this._timerUnitProxy, "LoadState"),
        timerUnitFileState: this._getStringProperty(this._timerUnitProxy, "UnitFileState"),
        timerActiveState: this._getStringProperty(this._timerUnitProxy, "ActiveState"),
        timerSubState: this._getStringProperty(this._timerUnitProxy, "SubState"),
        timerNextElapseUSecRealtime: this._getNumberProperty(this._timerTypeProxy, "NextElapseUSecRealtime"),
        timerLastTriggerUSec: this._getNumberProperty(this._timerTypeProxy, "LastTriggerUSec"),
        serviceLoadState: this._getStringProperty(this._serviceUnitProxy, "LoadState"),
        serviceActiveState: this._getStringProperty(this._serviceUnitProxy, "ActiveState"),
        serviceSubState: this._getStringProperty(this._serviceUnitProxy, "SubState"),
        serviceResult: this._getStringProperty(this._serviceTypeProxy, "Result"),
        serviceExecMainStatus: this._getNumberProperty(this._serviceTypeProxy, "ExecMainStatus"),
        serviceActiveEnterTimestamp: this._getNumberProperty(this._serviceUnitProxy, "ActiveEnterTimestamp"),
        serviceInactiveEnterTimestamp: this._getNumberProperty(this._serviceUnitProxy, "InactiveEnterTimestamp"),
      };
      nextState.timerEnabled = isTimerEnabled({ ...this.getState(), ...nextState });
      nextState.serviceState = nextState.serviceActiveState ?? null;
      debug(`Provider refresh: ${JSON.stringify(nextState)}`);
      this._setState({ ...this.getState(), ...nextState });
    }
  }
);

export const FakeUupdStateProvider = GObject.registerClass(
  class FakeUupdStateProvider extends StateProvider {
    setState(nextState: Partial<ExtensionState>): void {
      this._setState({ ...this.getState(), ...nextState });
    }
  }
);
