import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { createSystemdState, type IndicatorStateStore } from "./state.js";
import { RepeatedDiagnosticLogger } from "./diagnostics.js";

const DBUS_NAME = "org.freedesktop.systemd1";
const DBUS_SERVICE_PATH = "/org/freedesktop/systemd1/unit/uupd_2eservice";
const DBUS_TIMER_PATH = "/org/freedesktop/systemd1/unit/uupd_2etimer";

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

const MANAGER_PATH = "/org/freedesktop/systemd1";
const MANAGER = "org.freedesktop.systemd1.Manager";
const PROPERTIES = "org.freedesktop.DBus.Properties";
const CALL_TIMEOUT = 5000;
const TIMER = 1;
const SERVICE = 2;
const BOTH = TIMER | SERVICE;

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

export class SystemdUupdStateProvider {
  private _destroyed: boolean;
  private _initCancellable: Gio.Cancellable | null;
  private _bus: Gio.DBusConnection | null;
  private _watchId: number;
  private _signalIds: number[];
  private _closedId: number;
  private _generation: number;
  private _owner: string | null;
  private _subscribed: boolean;
  private _refreshing: boolean;
  private _pending: number;
  private _retryId: number;
  private _retryDelay: number;
  private readonly _diagnostics = new RepeatedDiagnosticLogger();

  constructor(private readonly store: IndicatorStateStore) {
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
    this._pending = 0;
    this._retryId = 0;
    this._retryDelay = 1000;
  }

  start(): void {
    if (this._destroyed || this._initCancellable || this._bus)
      return;
    const cancellable = new Gio.Cancellable();
    this._initCancellable = cancellable;
    try {
      // GIO exposes system-bus address discovery only as a synchronous helper.
      // It reads local bus configuration; connection setup and all systemd calls
      // remain asynchronous and cancellable on the dedicated connection below.
      const address = Gio.dbus_address_get_for_bus_sync(Gio.BusType.SYSTEM, cancellable);
      this._diagnostics.recovered("systemd bus unavailable");
      Gio.DBusConnection.new_for_address(address,
        Gio.DBusConnectionFlags.AUTHENTICATION_CLIENT | Gio.DBusConnectionFlags.MESSAGE_BUS_CONNECTION,
        null, cancellable, (_source, result) => {
          let connected = false;
          try {
            const bus = Gio.DBusConnection.new_for_address_finish(result);
            connected = true;
            if (this._destroyed || this._initCancellable !== cancellable) {
              closeBus(bus);
              return;
            }
            this._bus = bus;
            this._diagnostics.recovered("systemd connection unavailable");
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
                this._pending = 0;
                this._refresh();
              },
              () => {
                this._generation++;
                this._owner = null;
                this._subscribed = false;
                this._refreshing = false;
                this._pending = 0;
                this._clearSystemdState();
              });
            const onManagerSignal = (
              _connection: Gio.DBusConnection, _sender: string | null, _path: string, _iface: string,
              signal: string, parameters: GLib.Variant,
            ) => {
              if (signal === "UnitFilesChanged"
                  || (signal === "Reloading" && !parameters.get_child_value(0).get_boolean())) {
                this._refresh();
              } else if (signal === "UnitNew" || signal === "UnitRemoved") {
                const unit = parameters.get_child_value(0).get_string()[0];
                if (unit === "uupd.timer")
                  this._refresh(TIMER);
                else if (unit === "uupd.service")
                  this._refresh(SERVICE);
              }
            };
            this._signalIds.push(bus.signal_subscribe(
              DBUS_NAME, MANAGER, null, MANAGER_PATH, null, Gio.DBusSignalFlags.NONE, onManagerSignal,
            ));
            for (const path of [DBUS_SERVICE_PATH, DBUS_TIMER_PATH]) {
              const units = path === DBUS_TIMER_PATH ? TIMER : SERVICE;
              this._signalIds.push(bus.signal_subscribe(
                DBUS_NAME, PROPERTIES, "PropertiesChanged", path, null,
                Gio.DBusSignalFlags.NONE, () => this._refresh(units),
              ));
            }
            this._diagnostics.recovered("systemd subscriptions unavailable");
          } catch (error: unknown) {
            if (!this._destroyed && this._initCancellable === cancellable) {
              this._detach();
              const operation = connected
                ? "systemd subscriptions unavailable"
                : "systemd connection unavailable";
              this._diagnostics.warn(operation, errorMessage(error));
              this._retry();
            }
          }
        });
    } catch (error: unknown) {
      this._detach();
      this._diagnostics.warn("systemd bus unavailable", errorMessage(error));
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
    this._pending = 0;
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

  destroy(): void {
    if (this._destroyed)
      return;
    this._destroyed = true;
    if (this._retryId)
      GLib.source_remove(this._retryId);
    this._retryId = 0;
    this._detach();
  }

  private _clearSystemdState(): void {
    this.store.setSystemdState(createSystemdState());
  }

  private _refresh(units = BOTH): void {
    if (this._destroyed || !this._bus || !this._owner || !this._initCancellable)
      return;
    if (this._refreshing) {
      this._pending |= units;
      return;
    }
    this._refreshing = true;
    void this._readSnapshot(this._bus, this._initCancellable, this._generation, units);
  }

  private async _readSnapshot(bus: Gio.DBusConnection, cancellable: Gio.Cancellable, generation: number, units: number): Promise<void> {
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
        this._diagnostics.recovered("systemd subscription failed");
      }
      // Read only the affected unit. Structural changes and reconnects refresh both.
      const readTimer = async () => {
        const [unit, timer, file] = await Promise.all([
          read(DBUS_TIMER_PATH, "org.freedesktop.systemd1.Unit"),
          read(DBUS_TIMER_PATH, "org.freedesktop.systemd1.Timer"),
          readFileState("uupd.timer"),
        ]);
        return {
          timerLoadState: normalizeOptionalString(unit.LoadState) ?? (file.missing ? "not-found" : null),
          timerUnitFileState: file.value,
          timerActiveState: normalizeOptionalString(unit.ActiveState),
          timerNextElapseUSecRealtime: normalizeOptionalNumber(timer.NextElapseUSecRealtime),
        };
      };
      const readService = async () => {
        const [unit, service, file] = await Promise.all([
          read(DBUS_SERVICE_PATH, "org.freedesktop.systemd1.Unit"),
          read(DBUS_SERVICE_PATH, "org.freedesktop.systemd1.Service"),
          readFileState("uupd.service"),
        ]);
        return {
          serviceLoadState: normalizeOptionalString(unit.LoadState) ?? (file.missing ? "not-found" : null),
          serviceActiveState: normalizeOptionalString(unit.ActiveState),
          serviceSubState: normalizeOptionalString(unit.SubState),
          serviceResult: normalizeOptionalString(service.Result),
          serviceExecMainStatus: normalizeOptionalNumber(service.ExecMainStatus),
          serviceExecMainExitTimestamp: normalizeOptionalNumber(service.ExecMainExitTimestamp),
          serviceInactiveEnterTimestamp: normalizeOptionalNumber(unit.InactiveEnterTimestamp),
          serviceInactiveExitTimestampMonotonic: normalizeOptionalNumber(unit.InactiveExitTimestampMonotonic),
        };
      };
      const [timer, service] = await Promise.all([
        (units & TIMER) !== 0 ? readTimer() : {},
        (units & SERVICE) !== 0 ? readService() : {},
      ]);
      if (!current())
        return;
      this.store.patchSystemdState({ ...timer, ...service });
      if (failures.partial) {
        this._retry();
      } else if (units === BOTH) {
        if (this._retryId) {
          GLib.source_remove(this._retryId);
          this._retryId = 0;
        }
        this._retryDelay = 1000;
      }
    } catch (error: unknown) {
      if (current()) {
        this._clearSystemdState();
        this._diagnostics.warn("systemd subscription failed", errorMessage(error));
        this._retry();
      }
    } finally {
      if (current()) {
        this._refreshing = false;
        if (this._pending) {
          const pending = this._pending;
          this._pending = 0;
          this._refresh(pending);
        }
      }
    }
  }
}
