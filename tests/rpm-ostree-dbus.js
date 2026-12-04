import Gio from "gi://Gio";
import GLib from "gi://GLib";
import { checkDeploymentStatus } from "../dist/uupd-indicator@vyachean.github.io/lib/deploymentStatusProvider.js";

const name = "org.projectatomic.rpmostree1";
const iface = name + ".Sysroot";
const path = "/org/projectatomic/rpmostree1/Sysroot";
const bus = Gio.bus_get_sync(Gio.BusType.SESSION, null);
const node = Gio.DBusNodeInfo.new_for_xml(`<node><interface name="${iface}"><property name="Deployments" type="aa{sv}" access="read"/></interface></node>`);
let deployments = [{booted: new GLib.Variant("b", true)}];
function assert(condition, message) {
  if (!condition)
    throw new Error(message);
}

const registration = bus.register_object(path, node.lookup_interface(iface), null,
  (_connection, _sender, _path, _iface, property) => {
    assert(property === "Deployments", "only the read-only deployment property should be queried");
    return new GLib.Variant("aa{sv}", deployments);
  }, null);
try {
  const reply = bus.call_sync("org.freedesktop.DBus", "/org/freedesktop/DBus",
    "org.freedesktop.DBus", "RequestName", new GLib.Variant("(su)", [name, 0]),
    new GLib.VariantType("(u)"), Gio.DBusCallFlags.NONE, 5000, null);
  assert(reply.get_child_value(0).get_uint32() === 1, "mock must own rpm-ostree name");
  const probe = () => checkDeploymentStatus(null, {findProgramInPath: () => null});
  assert((await probe()).status === "clean", "booted default should be clean");
  deployments = [{booted: new GLib.Variant("b", false)}, {booted: new GLib.Variant("b", true)}];
  const pending = await probe();
  assert(pending.status === "reboot-required" && pending.source === "rpm-ostree", "ordered deployments must retain reboot semantics");
  deployments = [{booted: new GLib.Variant("s", "invalid")}];
  assert((await probe()).status === "unknown", "malformed property must stay unknown");
  deployments = [];
  assert((await probe()).status === "unknown", "empty property must stay unknown");
} finally {
  bus.unregister_object(registration);
}
const result = await checkDeploymentStatus(null, {findProgramInPath: () => null});
assert(result.status === "unknown", "missing object must not create a false restart warning");
