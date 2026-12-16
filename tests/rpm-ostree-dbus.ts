import { assert, requireValue } from "./assert.js";
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import { checkDeploymentStatus } from "../src/lib/deploymentStatusProvider.js";

const name = "org.projectatomic.rpmostree1";
const iface = name + ".Sysroot";
const path = "/org/projectatomic/rpmostree1/Sysroot";
const bus = Gio.bus_get_sync(Gio.BusType.SESSION, null);
const node = Gio.DBusNodeInfo.new_for_xml(`<node><interface name="${iface}"><property name="Deployments" type="aa{sv}" access="read"/></interface></node>`);
let deployments: Record<string, GLib.Variant>[] = [{booted: new GLib.Variant("b", true), version: new GLib.Variant("s", "45.1")}];

const probe = () => checkDeploymentStatus(null, {findProgramInPath: () => null});

const registration = bus.register_object(path, requireValue(node.lookup_interface(iface), "Mock interface must exist"), null,
  (_connection: Gio.DBusConnection, _sender: string, _path: string, _iface: string, property: string) => {
    assert(property === "Deployments", "only the read-only deployment property should be queried");
    return new GLib.Variant("aa{sv}", deployments);
  }, null);
try {
  const reply = bus.call_sync("org.freedesktop.DBus", "/org/freedesktop/DBus",
    "org.freedesktop.DBus", "RequestName", new GLib.Variant("(su)", [name, 0]),
    new GLib.VariantType("(u)"), Gio.DBusCallFlags.NONE, 5000, null);
  assert(requireValue(reply, "D-Bus reply must exist").get_child_value(0).get_uint32() === 1, "mock must own rpm-ostree name");
  const clean = await probe();
  assert(clean.status === "clean" && clean.details?.currentVersion === "45.1", "booted default should be clean and carry its version");
  deployments = [{booted: new GLib.Variant("b", false), version: new GLib.Variant("s", "45.2"), checksum: new GLib.Variant("s", "new")}, {booted: new GLib.Variant("b", true), version: new GLib.Variant("s", "45.1"), checksum: new GLib.Variant("s", "old")}];
  const pending = await probe();
  assert(pending.status === "reboot-required" && pending.source === "rpm-ostree", "ordered deployments must retain reboot semantics");
  assert(pending.details?.currentVersion === "45.1" && pending.details.pendingVersion === "45.2" && pending.details.pendingId === "ostree:new" && pending.details.bootedId === "ostree:old", "Read version and identity from the same property");
  deployments = [{booted: new GLib.Variant("s", "invalid")}];
  assert((await probe()).status === "unknown", "malformed property must stay unknown");
  deployments = [];
  assert((await probe()).status === "unknown", "empty property must stay unknown");
} finally {
  bus.unregister_object(registration);
}
const result = await checkDeploymentStatus(null, {findProgramInPath: () => null});
assert(result.status === "unknown", "missing object must not create a false restart warning");
