import { assert, requireValue } from "./assert.js";
import { settleShell, smokeCheckpoint, waitForIndicatorPresence, markSmokeCompleted, UUID, currentIndicator, currentExtension, enableExtension, disableExtension, type TestExtension, type TestProvider, type TestIndicator, type Coordinator } from "./shell-test-boundary.js";
import System from "system";
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as Scripting from "resource:///org/gnome/shell/ui/scripting.js";

const EXPECTED_PREFS_TITLE = "Uupd Activity Indicator";
const ITERATIONS = 5;


function findPrefsWindow() {
  return global.get_window_actors()
    .map(actor => actor.meta_window)
    .find(window => window?.get_title() === EXPECTED_PREFS_TITLE) ?? null;
}

async function openAndClosePrefs() {
  assert(Main.extensionManager.openExtensionPrefs(UUID, "", {}), "GNOME should accept the preferences request");
  let window = null;
  // Reopening the GTK preferences process late in the lifecycle probe can take
  // longer than its initial startup. Keep waiting for the real window rather
  // than treating a slow activation as a missing preferences implementation.
  for (let attempt = 0; attempt < 150; attempt++) {
    await Scripting.sleep(100);
    window = findPrefsWindow();
    if (window)
      break;
  }
  const titles = global.get_window_actors().map(actor => actor.meta_window?.get_title()).filter(Boolean);
  requireValue(window, `Preferences window should appear on every lifecycle iteration; visible windows: ${titles.join(", ") || "none"}`).delete(global.get_current_time());
  for (let attempt = 0; attempt < 50; attempt++) {
    await Scripting.sleep(100);
    if (!findPrefsWindow())
      return;
  }
  throw new Error("Preferences window should close after dismissal");
}

function prepareActivePulse(extension: TestExtension) {
  const provider = requireValue(extension._provider, "Provider unavailable");
  const store = requireValue(extension._state, "State store unavailable");
  const coordinator = requireValue(extension._deploymentCoordinator, "Deployment coordinator unavailable");
  const indicator = requireValue(extension._indicator, "Indicator unavailable");
  assert(indicator === currentIndicator(), "Extension indicator should match panel status area");

  // Prevent asynchronous status polling from replacing this deterministic active state.
  coordinator.destroy();
  extension._deploymentCoordinator = null;
  provider.destroy();
  store.setSystemdState({
    serviceActiveState: "active",
    timerUnitFileState: "enabled",
  });
  return { provider, indicator };
}

function checkTeardown(extension: TestExtension, provider: TestProvider, indicator: TestIndicator) {
  assert(!currentIndicator(), "Disable should remove the indicator from the panel status area");
  assert(indicator._destroyed, "Disabled indicator should be marked destroyed");
  assert(indicator._iconAnimation === null, "Disabled indicator should remove its pulse timeout");
  assert(indicator._elapsedTimer === 0 && indicator._menuSignalId === 0, "Menu elapsed timer and signal must be released");
  assert(indicator._shellSettingsSignalIds.length === 0, "Disabled indicator should disconnect shell settings signals");
  assert(indicator._preferencesSignalId === 0, "Preferences action must be disconnected");
  assert(indicator._unsubscribeState === null, "Disabled indicator should disconnect provider signals");
  assert(indicator._settingsChangedId === 0 && indicator._settingsShowRebootRequiredChangedId === 0,
    "Disabled indicator should disconnect extension settings signals");
  assert(provider._destroyed, "Disabled provider should be marked destroyed");
  assert(provider._initCancellable === null, "Disabled provider should cancel and release pending proxy initialization");
  assert(provider._signalIds.length === 0 && provider._watchId === 0 && provider._retryId === 0 && provider._bus === null, "Disabled provider should disconnect private bus, signals and retry");
  assert(extension._disconnectHistory === null && extension._disconnectNotifications === null && extension._provider === null && extension._state === null && extension._indicator === null
    && extension._deploymentCoordinator === null && extension._settings === null,
  "Extension disable should release its owned provider, coordinator, indicator, and settings");
}

interface RetiredObjects {
  iteration: number;
  indicator: WeakRef<TestIndicator>;
  provider: WeakRef<TestProvider>;
  coordinator?: WeakRef<Coordinator>;
}

function retainedObjects(retired: RetiredObjects[]): string[] {
  const retained: string[] = [];
  for (const entry of retired) {
    if (entry.indicator.deref() !== undefined)
      retained.push(`indicator #${entry.iteration}`);
    if (entry.provider.deref() !== undefined)
      retained.push(`provider #${entry.iteration}`);
    if (entry.coordinator?.deref() !== undefined)
      retained.push(`coordinator #${entry.iteration}`);
  }
  return retained;
}

async function collectRetiredObjects(retired: RetiredObjects[]) {
  // WeakRef.deref() keeps its target alive until the end of the current job.
  // Yield before every forced GC so the preceding deref cannot pin the target.
  // Native animation and D-Bus cancellation also need time to finish.
  for (let attempt = 0; attempt < 50; attempt++) {
    await Scripting.sleep(100);
    System.gc();
    await Scripting.sleep(100);
    if (retainedObjects(retired).length === 0)
      return;
  }
  throw new Error(`Retired objects remained reachable after forced GC: ${retainedObjects(retired).join(", ")}`);
}

// Complete teardown in a separate async frame. Only weak references escape it.
async function retireIteration(iteration: number): Promise<RetiredObjects> {
  const extension = requireValue(currentExtension(), "Extension should exist");
  assert(currentIndicator(), `Extension should start enabled at iteration ${iteration}`);
  const { provider, indicator } = prepareActivePulse(extension);
  await settleShell();
  assert(indicator.visible, "Active update should display the indicator before teardown");
  assert(indicator._iconAnimation, "Active update should hold a pulse source before teardown");

  indicator.menu.open();
  await settleShell();
  assert(indicator.menu.isOpen, "Indicator menu should open while enabled");
  indicator.menu.close();
  await settleShell();
  assert(!indicator.menu.isOpen, "Indicator menu should close cleanly");

  if (iteration === 1 || iteration === ITERATIONS)
    await openAndClosePrefs();

  const retired = { iteration, indicator: new WeakRef(indicator), provider: new WeakRef(provider) };
  disableExtension();
  await waitForIndicatorPresence(false);
  checkTeardown(extension, provider, indicator);
  return retired;
}

// Unlike the synthetic pulse scenario, leave both native backends owned by
// the extension until the production disable() call. The runner provides
// an isolated system bus; no real OS update service is contacted.
async function retireLiveBackends(): Promise<RetiredObjects> {
  const extension = requireValue(currentExtension(), "Extension should exist");
  const provider = requireValue(extension._provider, "Live provider unavailable");
  const coordinator = requireValue(extension._deploymentCoordinator, "Live coordinator unavailable");
  const indicator = requireValue(extension._indicator, "Live indicator unavailable");
  const store = requireValue(extension._state, "Live store unavailable");
  // Own systemd only on the runner's disposable system bus. Never claim its
  // name or export the mock service on a host's real system bus.
  const runtime = requireValue(GLib.getenv("UUPD_SMOKE_RUNTIME"), "Smoke runtime is missing");
  assert(GLib.getenv("DBUS_SYSTEM_BUS_ADDRESS")?.startsWith("unix:path=" + runtime + "/system-bus.sock"),
    "Lifecycle fixture requires the runner's isolated system bus");
  const bus = Gio.DBus.system;
  const serviceName = "org.freedesktop.systemd1";
  const managerPath = "/org/freedesktop/systemd1";
  const interfaceInfo = requireValue(Gio.DBusNodeInfo.new_for_xml(
    '<node><interface name="org.freedesktop.systemd1.Manager"><method name="Subscribe"/></interface></node>'
  ).lookup_interface("org.freedesktop.systemd1.Manager"), "Mock manager interface unavailable");
  const fixture: { invocation: Gio.DBusMethodInvocation | null; calls: number } = { invocation: null, calls: 0 };
  const registration = bus.register_object(managerPath, interfaceInfo,
    (_conn: Gio.DBusConnection, _sender: string, _path: string, _iface: string, method: string,
      _args: GLib.Variant, invocation: Gio.DBusMethodInvocation) => {
      if (method === "Subscribe" && !fixture.invocation) {
        fixture.calls++;
        fixture.invocation = invocation; // Deliberately hold the reply until disable.
      } else {
        invocation.return_dbus_error("org.freedesktop.DBus.Error.UnknownMethod", method);
      }
    }, null, null);
  let ownsName = false;
  try {
    const reply = bus.call_sync("org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus",
      "RequestName", new GLib.Variant("(su)", [serviceName, 4]), new GLib.VariantType("(u)"),
      Gio.DBusCallFlags.NONE, 5000, null);
    ownsName = reply.get_child_value(0).get_uint32() === 1;
    assert(ownsName, "Mock must own the private systemd name");
    for (let attempt = 0; attempt < 50 && !fixture.invocation; attempt++)
      await Scripting.sleep(100);
    const pending = requireValue(fixture.invocation, "Live provider must issue an in-flight Subscribe call");
    assert(provider._bus && provider._watchId && provider._signalIds.length > 0,
      "Provider must own a native connection and subscriptions before disable");
    const cancellable = requireValue(provider._initCancellable, "Provider cancellable unavailable");
    assert(!cancellable.is_cancelled() && !provider._destroyed, "Provider must still be active");
    coordinator.refresh();
    const retired = { iteration: 0, indicator: new WeakRef(indicator), provider: new WeakRef(provider),
      coordinator: new WeakRef(coordinator) };
    let updates = 0;
    const unsubscribe = store.subscribe(() => { updates++; });
    try {
      disableExtension();
      await waitForIndicatorPresence(false);
      checkTeardown(extension, provider, indicator);
      assert(cancellable.is_cancelled(), "Production disable must cancel the live provider");
      pending.return_value(new GLib.Variant("()", []));
      fixture.invocation = null;
      coordinator.refresh();
      await Scripting.sleep(500);
      assert(updates === 0, "Retired backends must not mutate the old store after disable");
      assert(fixture.calls === 1, "Retired provider must not issue another Subscribe call");
    } finally {
      unsubscribe();
    }
    return retired;
  } finally {
    fixture.invocation?.return_dbus_error("org.freedesktop.DBus.Error.Failed", "Fixture cleanup");
    bus.unregister_object(registration);
    if (ownsName)
      bus.call_sync("org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus",
        "ReleaseName", new GLib.Variant("(s)", [serviceName]), new GLib.VariantType("(u)"),
        Gio.DBusCallFlags.NONE, 5000, null);
  }
}

export async function run() {
  smokeCheckpoint("Started lifecycle-smoke.ts");
  await waitForIndicatorPresence(true);
  const retired: RetiredObjects[] = [];
  smokeCheckpoint("Checking production-owned backend teardown");
  retired.push(await retireLiveBackends());
  await collectRetiredObjects(retired);
  enableExtension();
  await waitForIndicatorPresence(true);

  for (let iteration = 1; iteration <= ITERATIONS; iteration++) {
    smokeCheckpoint(`Lifecycle iteration ${iteration}/${ITERATIONS}`);
    retired.push(await retireIteration(iteration));
    if (iteration < ITERATIONS) {
      enableExtension();
      await waitForIndicatorPresence(true);
    }
    smokeCheckpoint(`Checking retired objects after lifecycle iteration ${iteration}`);
    await collectRetiredObjects(retired);
    console.info(`Lifecycle iteration ${iteration}/${ITERATIONS}: destroyed references collected`);
  }
  markSmokeCompleted();
}

export function finish() {
  console.info(`${UUID} repeated lifecycle/resource-retention smoke test finished`);
}
