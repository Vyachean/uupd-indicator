import GObject from "gi://GObject";
import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { createInitialState, isTimerEnabled, type ExtensionState } from "./state.js";

const DBUS_NAME = "org.freedesktop.systemd1";
const DBUS_SERVICE_PATH = "/org/freedesktop/systemd1/unit/uupd_2eservice";
const DBUS_TIMER_PATH = "/org/freedesktop/systemd1/unit/uupd_2etimer";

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

function unpackMaybeVariant(value: unknown): unknown {
  if (!(value instanceof GLib.Variant))
    return value;
  return value.deep_unpack();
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
        deploymentStatus: status,
        deploymentStatusSource: source ?? null,
        deploymentStatusCheckedAt: checkedAt ?? null,
      });
    }
  }
);

const MANAGER_PATH = "/org/freedesktop/systemd1";
const MANAGER = "org.freedesktop.systemd1.Manager";
const PROPERTIES = "org.freedesktop.DBus.Properties";
const CALL_TIMEOUT = 5000;
const UNITS = new Set(["uupd.service", "uupd.timer"]);

function call(
  bus: Gio.DBusConnection, path: string, iface: string, method: string,
  args: GLib.Variant | null, signature: string, cancellable: Gio.Cancellable,
): Promise<GLib.Variant> {
  return new Promise((resolve, reject) => {
    bus.call(DBUS_NAME, path, iface, method, args, new GLib.VariantType(signature),
      Gio.DBusCallFlags.NO_AUTO_START, CALL_TIMEOUT, cancellable, (_bus, result) => {
        try { resolve(bus.call_finish(result)); } catch (error: unknown) { reject(error); }
      });
  });
}

function closeBus(bus: Gio.DBusConnection): void {
  // Closing this private connection also removes the manager subscription.
  bus.close(null, (_bus, result) => {
    try { bus.close_finish(result); } catch { /* already closed */ }
  });
}

function remoteError(error: unknown): string | null {
  return error instanceof GLib.Error ? Gio.DBusError.get_remote_error(error) : null;
}

function properties(reply: GLib.Variant | null): Record<string, unknown> {
  if (!reply)
    return {};
  const unpacked: unknown = reply.get_child_value(0).deep_unpack();
  if (typeof unpacked !== "object" || unpacked === null || Array.isArray(unpacked))
    return {};
  return Object.fromEntries(Object.entries(unpacked));
}

export const SystemdUupdStateProvider = GObject.registerClass(
  class SystemdUupdStateProvider extends StateProvider {
    declare private _destroyed: boolean;
    declare private _initCancellable: Gio.Cancellable | null;
    declare private _bus: Gio.DBusConnection | null;
    declare private _watchId: number;
    declare private _signalIds: number[];
    declare private _closedId: number;
    declare private _generation: number;
    declare private _owner: string | null;
    declare private _subscribed: boolean;
    declare private _refreshing: boolean;
    declare private _pending: boolean;
    declare private _retryId: number;
    declare private _retryDelay: number;

    override _init(): void {
      super._init();
      this._destroyed = false;
      this._initCancellable = null;
      this._bus = null;
      this._watchId = 0;
      this._signalIds = [];
      this._closedId = 0;
      this._generation = 0;
      this._owner = null;
      this._subscribed = false;
      this._refreshing = false;
      this._pending = false;
      this._retryId = 0;
      this._retryDelay = 1000;
    }

    override start(): void {
      if (this._destroyed || this._initCancellable || this._bus)
        return;
      const cancellable = new Gio.Cancellable();
      this._initCancellable = cancellable;
      try {
        const address = Gio.dbus_address_get_for_bus_sync(Gio.BusType.SYSTEM, cancellable);
        Gio.DBusConnection.new_for_address(address,
          Gio.DBusConnectionFlags.AUTHENTICATION_CLIENT | Gio.DBusConnectionFlags.MESSAGE_BUS_CONNECTION,
          null, cancellable, (_source, result) => {
            try {
              const bus = Gio.DBusConnection.new_for_address_finish(result);
              if (this._destroyed || this._initCancellable !== cancellable) {
                closeBus(bus);
                return;
              }
              this._bus = bus;
              bus.set_exit_on_close(false);
              this._closedId = bus.connect("closed", () => {
                this._detach();
                this._clearSystemdState();
                this._retry();
              });
              this._watchId = Gio.bus_watch_name_on_connection(bus, DBUS_NAME,
                Gio.BusNameWatcherFlags.NONE,
                (_connection, _name, owner) => {
                  this._generation++;
                  this._owner = typeof owner === "string" ? owner : null;
                  this._subscribed = false;
                  this._refreshing = false;
                  this._pending = false;
                  this._refresh();
                },
                () => {
                  this._generation++;
                  this._owner = null;
                  this._subscribed = false;
                  this._refreshing = false;
                  this._pending = false;
                  this._clearSystemdState();
                });
              this._signalIds.push(bus.signal_subscribe(DBUS_NAME, MANAGER, null, MANAGER_PATH,
                null, Gio.DBusSignalFlags.NONE, (_bus, _sender, _path, _iface, signal, parameters) => {
                  if (signal === "UnitFilesChanged" || (signal === "Reloading" && !parameters.get_child_value(0).get_boolean()))
                    this._refresh();
                  else if (signal === "UnitNew" || signal === "UnitRemoved") {
                    if (UNITS.has(parameters.get_child_value(0).get_string()[0]))
                      this._refresh();
                  }
                }));
              for (const path of [DBUS_SERVICE_PATH, DBUS_TIMER_PATH]) {
                this._signalIds.push(bus.signal_subscribe(DBUS_NAME, PROPERTIES, "PropertiesChanged",
                  path, null, Gio.DBusSignalFlags.NONE, () => this._refresh()));
              }
            } catch (error: unknown) {
              if (!this._destroyed && this._initCancellable === cancellable) {
                this._detach();
                console.warn(`[uupd-indicator] systemd connection unavailable: ${errorMessage(error)}`);
                this._retry();
              }
            }
          });
      } catch (error: unknown) {
        this._detach();
        console.warn(`[uupd-indicator] systemd bus unavailable: ${errorMessage(error)}`);
        this._retry();
      }
    }

    private _retry(): void {
      if (this._destroyed || this._retryId)
        return;
      const delay = this._retryDelay;
      this._retryDelay = Math.min(delay * 2, 60_000);
      this._retryId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
        this._retryId = 0;
        if (this._bus)
          this._refresh();
        else
          this.start();
        return GLib.SOURCE_REMOVE;
      });
    }

    private _detach(): void {
      this._generation++;
      this._initCancellable?.cancel();
      this._initCancellable = null;
      this._owner = null;
      this._subscribed = false;
      this._refreshing = false;
      this._pending = false;
      if (this._watchId)
        Gio.bus_unwatch_name(this._watchId);
      this._watchId = 0;
      const bus = this._bus;
      this._bus = null;
      if (bus) {
        for (const id of this._signalIds)
          bus.signal_unsubscribe(id);
        if (this._closedId)
          bus.disconnect(this._closedId);
        closeBus(bus);
      }
      this._signalIds = [];
      this._closedId = 0;
    }

    override destroy(): void {
      if (this._destroyed)
        return;
      this._destroyed = true;
      if (this._retryId)
        GLib.source_remove(this._retryId);
      this._retryId = 0;
      this._detach();
    }

    private _clearSystemdState(): void {
      const { deploymentStatus, deploymentStatusSource, deploymentStatusCheckedAt } = this.getState();
      this._setState({ deploymentStatus, deploymentStatusSource, deploymentStatusCheckedAt });
    }

    private _refresh(): void {
      if (this._destroyed || !this._bus || !this._owner || !this._initCancellable)
        return;
      if (this._refreshing) {
        this._pending = true;
        return;
      }
      this._refreshing = true;
      void this._readSnapshot(this._bus, this._initCancellable, this._generation);
    }

    private async _readSnapshot(bus: Gio.DBusConnection, cancellable: Gio.Cancellable, generation: number): Promise<void> {
      const current = () => !this._destroyed && this._generation === generation;
      const managerCall = (method: string, args: GLib.Variant | null, signature: string) =>
        call(bus, MANAGER_PATH, MANAGER, method, args, signature, cancellable);
      const failures = { partial: false };
      const read = async (path: string, iface: string) => {
        try {
          return properties(await call(bus, path, PROPERTIES, "GetAll", new GLib.Variant("(s)", [iface]), "(a{sv})", cancellable));
        } catch (error: unknown) {
          const remote = remoteError(error);
          // An unloaded unit is normal. Its next UnitNew event triggers a refresh.
          if (remote !== "org.freedesktop.DBus.Error.UnknownObject"
              && remote !== "org.freedesktop.systemd1.NoSuchUnit")
            failures.partial = true;
          return {};
        }
      };
      const readFileState = async (unit: string): Promise<{ value: string | null; missing: boolean }> => {
        try {
          const result = await managerCall("GetUnitFileState", new GLib.Variant("(s)", [unit]), "(s)");
          return { value: result.get_child_value(0).get_string()[0], missing: false };
        } catch (error: unknown) {
          const remote = remoteError(error);
          const missing = remote === "org.freedesktop.DBus.Error.FileNotFound"
            || remote === "org.freedesktop.systemd1.NoSuchUnit";
          if (!missing)
            failures.partial = true;
          return { value: null, missing };
        }
      };
      try {
        if (!this._subscribed) {
          await managerCall("Subscribe", null, "()");
          if (!current())
            return;
          this._subscribed = true;
        }
        // Observe only loaded units; UnitNew/UnitRemoved trigger new snapshots.
        const [timerUnit, timerType, serviceUnit, serviceType, timerFile, serviceFile] = await Promise.all([
          read(DBUS_TIMER_PATH, "org.freedesktop.systemd1.Unit"),
          read(DBUS_TIMER_PATH, "org.freedesktop.systemd1.Timer"),
          read(DBUS_SERVICE_PATH, "org.freedesktop.systemd1.Unit"),
          read(DBUS_SERVICE_PATH, "org.freedesktop.systemd1.Service"),
          readFileState("uupd.timer"),
          readFileState("uupd.service"),
        ]);
        if (!current())
          return;
        const nextState: Partial<ExtensionState> = {
          timerLoadState: normalizeOptionalString(timerUnit.LoadState) ?? (timerFile.missing ? "not-found" : null),
          timerUnitFileState: timerFile.value,
          timerActiveState: normalizeOptionalString(timerUnit.ActiveState),
          timerSubState: normalizeOptionalString(timerUnit.SubState),
          timerNextElapseUSecRealtime: normalizeOptionalNumber(timerType.NextElapseUSecRealtime),
          timerLastTriggerUSec: normalizeOptionalNumber(timerType.LastTriggerUSec),
          serviceLoadState: normalizeOptionalString(serviceUnit.LoadState) ?? (serviceFile.missing ? "not-found" : null),
          serviceActiveState: normalizeOptionalString(serviceUnit.ActiveState),
          serviceSubState: normalizeOptionalString(serviceUnit.SubState),
          serviceResult: normalizeOptionalString(serviceType.Result),
          serviceExecMainStatus: normalizeOptionalNumber(serviceType.ExecMainStatus),
          serviceActiveEnterTimestamp: normalizeOptionalNumber(serviceUnit.ActiveEnterTimestamp),
          serviceInactiveEnterTimestamp: normalizeOptionalNumber(serviceUnit.InactiveEnterTimestamp),
          serviceInactiveExitTimestampMonotonic: normalizeOptionalNumber(serviceUnit.InactiveExitTimestampMonotonic),
          timerEnabled: timerFile.value === "enabled" || timerFile.value === "enabled-runtime",
        };
        nextState.serviceState = nextState.serviceActiveState ?? null;
        this._setState({ ...this.getState(), ...nextState });
        if (failures.partial) {
          this._retry();
        } else {
          if (this._retryId) {
            GLib.source_remove(this._retryId);
            this._retryId = 0;
          }
          this._retryDelay = 1000;
        }
      } catch (error: unknown) {
        if (current()) {
          this._clearSystemdState();
          console.warn(`[uupd-indicator] systemd subscription failed: ${errorMessage(error)}`);
          this._retry();
        }
      } finally {
        if (current()) {
          this._refreshing = false;
          if (this._pending) {
            this._pending = false;
            this._refresh();
          }
        }
      }
    }
  }
);
