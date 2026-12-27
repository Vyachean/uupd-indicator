import { assert, requireValue } from "./assert.js";
import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { SystemdUupdStateProvider } from "../src/lib/systemdProvider.js";
import { IndicatorStateStore, deriveIndicatorState, isTimerEnabled } from "../src/lib/state.js";

// All requests go to a private dbus-run-session bus owned by this test. The
// initial properties mirror a read-only Bluefin host snapshot; no host systemd
// service or update process is contacted.

const DBUS_NAME = "org.freedesktop.systemd1";
const SERVICE_PATH = "/org/freedesktop/systemd1/unit/uupd_2eservice";
const TIMER_PATH = "/org/freedesktop/systemd1/unit/uupd_2etimer";
const UNIT_INTERFACE = "org.freedesktop.systemd1.Unit";
const SERVICE_INTERFACE = "org.freedesktop.systemd1.Service";
const TIMER_INTERFACE = "org.freedesktop.systemd1.Timer";

const INTERFACE_XML = `
<node>
  <interface name="org.freedesktop.systemd1.Manager">
    <method name="Subscribe"/>
    <method name="GetUnitFileState"><arg type="s" direction="in"/><arg type="s" direction="out"/></method>
    <signal name="UnitFilesChanged"/>
    <signal name="UnitNew"><arg type="s"/><arg type="o"/></signal>
    <signal name="UnitRemoved"><arg type="s"/><arg type="o"/></signal>
  </interface>
  <interface name="${UNIT_INTERFACE}">
    <property name="LoadState" type="s" access="read"/>
    <property name="UnitFileState" type="s" access="read"/>
    <property name="ActiveState" type="s" access="read"/>
    <property name="SubState" type="s" access="read"/>
    <property name="ActiveEnterTimestamp" type="t" access="read"/>
    <property name="InactiveEnterTimestamp" type="t" access="read"/>
    <property name="InactiveExitTimestampMonotonic" type="t" access="read"/>
  </interface>
  <interface name="${SERVICE_INTERFACE}">
    <property name="Result" type="s" access="read"/>
    <property name="ExecMainStatus" type="i" access="read"/>
    <property name="ExecMainExitTimestamp" type="t" access="read"/>
  </interface>
  <interface name="${TIMER_INTERFACE}">
    <property name="NextElapseUSecRealtime" type="t" access="read"/>
    <property name="LastTriggerUSec" type="t" access="read"/>
  </interface>
</node>`;

type PropertyValue = string | number | bigint;
const PROPERTY_TYPES: Record<string, string> = {
  LoadState: "s",
  UnitFileState: "s",
  ActiveState: "s",
  SubState: "s",
  ActiveEnterTimestamp: "t",
  InactiveEnterTimestamp: "t",
  InactiveExitTimestampMonotonic: "t",
  Result: "s",
  ExecMainStatus: "i",
  ExecMainExitTimestamp: "t",
  NextElapseUSecRealtime: "t",
  LastTriggerUSec: "t",
};


function waitFor(predicate: () => boolean, description: string, timeoutMs = 5000) {
  return new Promise<void>((resolve, reject) => {
    const startedAt = GLib.get_monotonic_time();
    const timeoutUs = timeoutMs * 1000;
    const sourceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 10, () => {
      if (predicate()) {
        resolve();
        return GLib.SOURCE_REMOVE;
      }

      if (GLib.get_monotonic_time() - startedAt >= timeoutUs) {
        reject(new Error(`Timed out waiting for ${description}`));
        return GLib.SOURCE_REMOVE;
      }

      return GLib.SOURCE_CONTINUE;
    });
    if (!sourceId)
      reject(new Error(`Could not schedule wait for ${description}`));
  });
}

const reads = { timer: 0, service: 0 };
function makePropertyGetter(properties: Map<string, PropertyValue>) {
  return (_connection: Gio.DBusConnection, _sender: string, objectPath: string, _interfaceName: string, propertyName: string): GLib.Variant => {
    if (objectPath === TIMER_PATH) reads.timer++;
    else if (objectPath === SERVICE_PATH) reads.service++;
    const value = properties.get(propertyName);
    if (value === undefined)
      throw new Error(`No mock systemd property named ${propertyName}`);
    return new GLib.Variant(requireValue(PROPERTY_TYPES[propertyName], "Mock property type must exist"), value);
  };
}

function setProperties(connection: Gio.DBusConnection, path: string, interfaceName: string, properties: Map<string, PropertyValue>, nextValues: Record<string, PropertyValue>) {
  const changed: Record<string, GLib.Variant> = {};
  for (const [name, value] of Object.entries(nextValues)) {
    properties.set(name, value);
    changed[name] = new GLib.Variant(requireValue(PROPERTY_TYPES[name], "Mock property type must exist"), value);
  }

  connection.emit_signal(
    null,
    path,
    "org.freedesktop.DBus.Properties",
    "PropertiesChanged",
    new GLib.Variant("(sa{sv}as)", [interfaceName, changed, []]),
  );
}

const connection = Gio.bus_get_sync(Gio.BusType.SESSION, null);
const nodeInfo = Gio.DBusNodeInfo.new_for_xml(INTERFACE_XML);
const timerUnitProperties = new Map<string, PropertyValue>([
  ["LoadState", "loaded"],
  ["UnitFileState", "enabled"],
  ["ActiveState", "active"],
  ["SubState", "waiting"],
  ["ActiveEnterTimestamp", 1_000_000n],
  ["InactiveEnterTimestamp", 0n],
  ["InactiveExitTimestampMonotonic", 0n],
]);
const timerProperties = new Map<string, PropertyValue>([
  ["NextElapseUSecRealtime", 2_000_000n],
  ["LastTriggerUSec", 1_000_000n],
]);
const serviceUnitProperties = new Map<string, PropertyValue>([
  ["LoadState", "loaded"],
  ["UnitFileState", "static"],
  ["ActiveState", "inactive"],
  ["SubState", "dead"],
  ["ActiveEnterTimestamp", 1_500_000n],
  ["InactiveEnterTimestamp", 500_000n],
  ["InactiveExitTimestampMonotonic", 0n],
]);
const serviceProperties = new Map<string, PropertyValue>([
  ["Result", "success"],
  ["ExecMainStatus", 0],
  ["ExecMainExitTimestamp", 2_500_000n],
]);

const registeredObjects: [string, string, Map<string, PropertyValue>][] = [
  [TIMER_PATH, UNIT_INTERFACE, timerUnitProperties],
  [TIMER_PATH, TIMER_INTERFACE, timerProperties],
  [SERVICE_PATH, UNIT_INTERFACE, serviceUnitProperties],
  [SERVICE_PATH, SERVICE_INTERFACE, serviceProperties],
];
const registrationIds = registeredObjects.map(([path, interfaceName, properties]) =>
  connection.register_object(
    path,
    requireValue(nodeInfo.lookup_interface(interfaceName), "Mock interface must exist"),
    null,
    makePropertyGetter(properties),
    null,
  ),
);

const subscription: { sender: string | null } = { sender: null };
let subscribeAttempts = 0;
let subscribeFailuresRemaining = 2;
let missingService = false;
let failTimerFileRead = false;
const managerPath = "/org/freedesktop/systemd1";
const managerIface = "org.freedesktop.systemd1.Manager";
registrationIds.push(connection.register_object(managerPath,
  requireValue(nodeInfo.lookup_interface(managerIface), "Mock interface must exist"),
  (_conn: Gio.DBusConnection, sender: string, _path: string, _iface: string, method: string, args: GLib.Variant, invocation: Gio.DBusMethodInvocation) => {
    if (method === "Subscribe") {
      subscribeAttempts++;
      if (subscribeFailuresRemaining > 0) {
        const errorName = subscribeFailuresRemaining === 2
          ? "org.freedesktop.DBus.Error.LimitsExceeded"
          : "org.freedesktop.DBus.Error.AccessDenied";
        subscribeFailuresRemaining--;
        invocation.return_dbus_error(errorName, `retry test failure ${subscribeFailuresRemaining}`);
        return;
      }
      subscription.sender = sender;
      invocation.return_value(new GLib.Variant("()", []));
    } else if (method === "GetUnitFileState") {
      const unit = args.get_child_value(0).get_string()[0];
      if (unit === "uupd.timer" && failTimerFileRead) {
        failTimerFileRead = false;
        invocation.return_dbus_error("org.freedesktop.DBus.Error.AccessDenied", "transient test error");
      } else if (unit === "uupd.service" && missingService)
        invocation.return_dbus_error("org.freedesktop.DBus.Error.FileNotFound", "missing unit");
      else
        invocation.return_value(new GLib.Variant("(s)", [unit === "uupd.timer" ? String(requireValue(timerUnitProperties.get("UnitFileState"), "Mock timer file state must exist")) : "static"]));
    } else {
      invocation.return_dbus_error("org.freedesktop.DBus.Error.UnknownMethod", method);
    }
  }, null, null));
function changeFileState(value: string) {
  timerUnitProperties.set("UnitFileState", value);
  assert(subscription.sender, "Manager.Subscribe must precede file signals");
  connection.emit_signal(null, managerPath, managerIface, "UnitFilesChanged", new GLib.Variant("()", []));
}

try {
  const nameReply = connection.call_sync(
    "org.freedesktop.DBus",
    "/org/freedesktop/DBus",
    "org.freedesktop.DBus",
    "RequestName",
    new GLib.Variant("(su)", [DBUS_NAME, 0]),
    new GLib.VariantType("(u)"),
    Gio.DBusCallFlags.NONE,
    -1,
    null,
  );
  assert(requireValue(nameReply, "D-Bus name reply must exist").get_child_value(0).get_uint32() === 1, "Mock bus should own org.freedesktop.systemd1");

  const store = new IndicatorStateStore();
  const provider = new SystemdUupdStateProvider(store);
  let stateChangeCount = 0;
  store.subscribe(() => {
    stateChangeCount++;
  });

  try {
    provider.start();
    await waitFor(() => {
      const state = store.getState();
      return isTimerEnabled(state)
        && state.timerUnitFileState === "enabled"
        && state.timerActiveState === "active"

        && state.timerNextElapseUSecRealtime === 2_000_000

        && state.serviceActiveState === "inactive"
        && state.serviceSubState === "dead"
        && state.serviceResult === "success"
        && state.serviceExecMainStatus === 0
        && state.serviceExecMainExitTimestamp === 2_500_000

        && state.serviceInactiveEnterTimestamp === 500_000;
    }, "the Bluefin baseline Unit, Timer, and Service properties to reach the extension state provider");

    assert(subscribeAttempts === 3, "Provider should retry two changed Subscribe errors and recover on the third attempt");
    assert(!connection.is_closed(), "Provider retries and cleanup must not close the shared fixture bus");

    assert(
      deriveIndicatorState(store.getState()).mode === "hidden",
      "Enabled waiting timer plus successful inactive oneshot service should remain idle/hidden",
    );

    assert(subscription.sender && subscription.sender !== connection.get_unique_name(), "Use a private subscribed connection");
    failTimerFileRead = true;
    changeFileState("disabled");
    await waitFor(() => store.getState().timerUnitFileState === null, "failed file-state read clears stale value");
    await waitFor(() => {
      const state = store.getState();
      return state.timerUnitFileState === "disabled" && !isTimerEnabled(state);
    }, "an enabled timer changing to disabled to clear the cached enabled flag without restarting the provider");
    assert(
      !deriveIndicatorState(store.getState()).timerEnabled,
      "Disabled UnitFileState should immediately clear the derived enabled flag",
    );

    changeFileState("enabled");
    await waitFor(() => isTimerEnabled(store.getState()), "the timer to be re-enabled before the service starts");

    const timerReadsBefore = reads.timer;
    const serviceReadsBefore = reads.service;
    setProperties(connection, SERVICE_PATH, UNIT_INTERFACE, serviceUnitProperties, {
      ActiveState: "activating",
      SubState: "auto-restart",
    });
    await waitFor(() => {
      const state = store.getState();
      return state.serviceActiveState === "activating" && state.serviceSubState === "auto-restart";
    }, "systemd auto-restart delay state to reach the D-Bus adapter");
    assert(reads.timer === timerReadsBefore && reads.service > serviceReadsBefore, "A service-only event must not query timer properties");
    assert(
      deriveIndicatorState(store.getState()).mode === "hidden",
      "activating/auto-restart should not be presented as active update work",
    );

    setProperties(connection, SERVICE_PATH, UNIT_INTERFACE, serviceUnitProperties, {
      ActiveState: "activating",
      SubState: "start",
      ActiveEnterTimestamp: 3_000_000n,
      InactiveExitTimestampMonotonic: 2_900_000n,
    });
    await waitFor(() => {
      const state = store.getState();
      return state.serviceActiveState === "activating"
        && state.serviceSubState === "start"
        && state.serviceResult === "success"
        && state.serviceInactiveExitTimestampMonotonic === 2_900_000

        && deriveIndicatorState(state).mode === "updating";
    }, "activating/start to pass through the D-Bus adapter as update-in-progress");

    const beforeChangeCount = stateChangeCount;
    setProperties(connection, SERVICE_PATH, UNIT_INTERFACE, serviceUnitProperties, {
      ActiveState: "inactive",
      SubState: "dead",
      InactiveEnterTimestamp: 2_500_000n,
    });

    await waitFor(() => {
      const state = store.getState();
      return state.serviceActiveState === "inactive"
        && state.serviceSubState === "dead"
        && state.serviceResult === "success"
        && state.serviceExecMainStatus === 0
        && state.serviceInactiveEnterTimestamp === 2_500_000;
    }, "inactive/dead with Result=success to pass through without becoming a failure");

    assert(
      deriveIndicatorState(store.getState()).mode === "hidden",
      "Successful inactive oneshot service should return to idle/hidden after the D-Bus transition",
    );

    setProperties(connection, SERVICE_PATH, UNIT_INTERFACE, serviceUnitProperties, {
      ActiveState: "failed",
      SubState: "failed",
      InactiveEnterTimestamp: 4_000_000n,
    });
    setProperties(connection, SERVICE_PATH, SERVICE_INTERFACE, serviceProperties, {
      Result: "exit-code",
      ExecMainStatus: 7,
    });
    await waitFor(() => {
      const state = store.getState();
      return state.serviceActiveState === "failed"
        && state.serviceSubState === "failed"
        && state.serviceResult === "exit-code"
        && state.serviceExecMainStatus === 7
        && deriveIndicatorState(state).mode === "failed";
    }, "systemd failure properties to reach the extension state provider and failure logic");

    assert(stateChangeCount > beforeChangeCount, "Provider should emit state-changed after D-Bus properties change");
    // Unit removal without a PropertiesChanged notification must clear stale service status.
    missingService = true;
    connection.unregister_object(requireValue(registrationIds[2], "Registration must exist"));
    connection.unregister_object(requireValue(registrationIds[3], "Registration must exist"));
    registrationIds[2] = 0;
    registrationIds[3] = 0;
    connection.emit_signal(null, managerPath, managerIface, "UnitRemoved",
      new GLib.Variant("(so)", ["uupd.service", SERVICE_PATH]));
    await waitFor(() => store.getState().serviceActiveState === null
      && store.getState().serviceLoadState === "not-found", "removed service clearing its state");
    assert(deriveIndicatorState(store.getState(), {visibilityMode: "always"}).mode === "unavailable",
      "missing service must not be idle");
    missingService = false;
    for (const i of [2, 3]) {
      const [path, iface, props] = requireValue(registeredObjects[i], "Registered object must exist");
      registrationIds[i] = connection.register_object(path, requireValue(nodeInfo.lookup_interface(iface), "Mock interface must exist"),
        null, makePropertyGetter(props), null);
    }
    connection.emit_signal(null, managerPath, managerIface, "UnitNew",
      new GLib.Variant("(so)", ["uupd.service", SERVICE_PATH]));
    await waitFor(() => store.getState().serviceActiveState === "failed", "unit reappearance");

    // Lose the service name, then reacquire it; the adapter must clear stale
    // state and establish a new subscription without re-enabling the extension.
    connection.call_sync("org.freedesktop.DBus", "/org/freedesktop/DBus",
      "org.freedesktop.DBus", "ReleaseName", new GLib.Variant("(s)", [DBUS_NAME]),
      new GLib.VariantType("(u)"), Gio.DBusCallFlags.NONE, 5000, null);
    await waitFor(() => store.getState().serviceActiveState === null
      && !isTimerEnabled(store.getState()), "owner loss clearing snapshot");
    subscription.sender = null;
    connection.call_sync("org.freedesktop.DBus", "/org/freedesktop/DBus",
      "org.freedesktop.DBus", "RequestName", new GLib.Variant("(su)", [DBUS_NAME, 0]),
      new GLib.VariantType("(u)"), Gio.DBusCallFlags.NONE, 5000, null);
    await waitFor(() => subscription.sender !== null && store.getState().serviceActiveState === "failed",
      "owner reacquisition restoring subscribed snapshot");
    console.info("Systemd adapter D-Bus integration checks passed");
  } finally {
    provider.destroy();
    assert(!connection.is_closed(), "Destroying the provider must leave the shared fixture bus open");
  }
} finally {
  for (const registrationId of registrationIds)
    if (registrationId)
      connection.unregister_object(registrationId);
}
