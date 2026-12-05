import GLib from "gi://GLib";
import Gio from "gi://Gio";
import {
  hasDeploymentChange,
  createDeploymentStatusCoordinator,
} from "../dist/uupd-indicator@vyachean.github.io/lib/deploymentStatusCoordinator.js";
import {
  SETTINGS_SCHEMA_ID, SHOW_REBOOT_REQUIRED_KEY,
} from "../dist/uupd-indicator@vyachean.github.io/lib/settings.js";

function assert(condition, message) {
  if (!condition)
    throw new Error(message);
}

function flushMicrotasks() {
  return new Promise(resolve => setTimeout(resolve, 0));
}

function createTestSettings() {
  const source = Gio.SettingsSchemaSource.new_from_directory(
    "dist/uupd-indicator@vyachean.github.io/schemas", null, false);
  const settings = new Gio.Settings({ settings_schema: source.lookup(SETTINGS_SCHEMA_ID, false) });
  settings.reset(SHOW_REBOOT_REQUIRED_KEY);
  return settings;
}

function createProvider(initialActiveState = "inactive") {
  let serviceActiveState = initialActiveState;
  let serviceSubState = null;
  const listeners = new Set();
  const deploymentUpdates = [];

  return {
    getState() { return { serviceActiveState, serviceSubState }; },
    setServiceActiveState(next, nextSubState = null) {
      serviceActiveState = next;
      serviceSubState = nextSubState;
      for (const cb of listeners) cb();
    },
    updateDeploymentStatus(s) { deploymentUpdates.push(s); },
    getDeploymentUpdates() { return deploymentUpdates; },
    subscribe(cb) {
      listeners.add(cb);
      return () => { listeners.delete(cb); };
    },
  };
}

// --- Test 0: systemd restart delay is not completion or update work ---
{
  let checkCount = 0;
  const provider = createProvider();
  const settings = createTestSettings();
  const coordinator = createDeploymentStatusCoordinator(provider, settings, {
    minCheckIntervalMs: 0,
    checkDeploymentStatus: () => {
      checkCount++;
      return Promise.resolve({ status: "clean", source: "bootc", checkedAt: checkCount });
    },
  });

  await flushMicrotasks();
  assert(checkCount === 1, "Coordinator should start with one deployment check");
  provider.setServiceActiveState("active", "running");
  provider.setServiceActiveState("activating", "auto-restart");
  provider.setServiceActiveState("activating", "auto-restart-queued");
  await flushMicrotasks();
  assert(checkCount === 1, "Systemd retry delay should not look like service completion");

  provider.setServiceActiveState("activating", "start");
  provider.setServiceActiveState("inactive", "dead");
  await flushMicrotasks();
  assert(checkCount === 2, "Final service completion should trigger a deployment status refresh");
  coordinator.destroy();
}

// --- Test 1: Initial check runs on creation ---
{
  let checkCount = 0;
  const mockCheck = () => {
    checkCount++;
    return Promise.resolve({ status: "clean", source: "bootc", checkedAt: 1 });
  };

  const provider = createProvider();
  const settings = createTestSettings();
  const coordinator = createDeploymentStatusCoordinator(provider, settings, {
    minCheckIntervalMs: 0,
    checkDeploymentStatus: mockCheck,
  });

  assert(checkCount === 1, "Initial check should start immediately on creation");
  await flushMicrotasks();

  const updates = provider.getDeploymentUpdates();
  assert(updates.length === 1, "Initial check result should be applied");
  assert(updates[0].status === "clean", "Initial check result should be clean");

  coordinator.destroy();
}

// --- Test 2: Pending check deferred while another check is running ---
{
  const resolvers = [];
  let checkCount = 0;

  const mockCheck = () => {
    checkCount++;
    return new Promise(resolve => resolvers.push(resolve));
  };

  const provider = createProvider();
  const settings = createTestSettings();
  const coordinator = createDeploymentStatusCoordinator(provider, settings, {
    minCheckIntervalMs: 0,
    checkDeploymentStatus: mockCheck,
  });

  assert(checkCount === 1, "Initial check should start immediately");

  // Simulate: service goes active then back to inactive while initial check is still running
  provider.setServiceActiveState("active");
  provider.setServiceActiveState("inactive");

  assert(checkCount === 1, "Second check should not start while first is still running");

  // Resolve the first check
  resolvers[0]({ status: "reboot-required", source: "bootc", checkedAt: 1 });
  await flushMicrotasks();

  assert(checkCount === 2, "Pending check should run after first check completes");

  const updates = provider.getDeploymentUpdates();
  assert(updates.length >= 1, "First result should have been applied");
  assert(updates[0].status === "reboot-required", "First check result should be reboot-required");

  resolvers[1]({ status: "clean", source: "bootc", checkedAt: 2 });
  await flushMicrotasks();
  assert(updates.length === 2, "Second result should also be applied");

  coordinator.destroy();
}

// --- Test 3: Multiple pending requests collapse into one deferred check ---
{
  const resolvers = [];
  let checkCount = 0;

  const mockCheck = () => {
    checkCount++;
    return new Promise(resolve => resolvers.push(resolve));
  };

  const provider = createProvider();
  const settings = createTestSettings();
  const coordinator = createDeploymentStatusCoordinator(provider, settings, {
    minCheckIntervalMs: 0,
    checkDeploymentStatus: mockCheck,
  });

  // Trigger several check requests while initial is still running
  provider.setServiceActiveState("active");
  provider.setServiceActiveState("inactive");
  provider.setServiceActiveState("active");
  provider.setServiceActiveState("inactive");

  assert(checkCount === 1, "Only one check should be running, others should be collapsed into one pending");

  resolvers[0]({ status: "clean", source: "bootc", checkedAt: 1 });
  await flushMicrotasks();

  assert(checkCount === 2, "Exactly one pending check should run after first completes, not one per request");

  resolvers[1]({ status: "clean", source: "bootc", checkedAt: 2 });
  await flushMicrotasks();
  assert(checkCount === 2, "No further checks after the deferred one resolves");

  coordinator.destroy();
}

// --- Test 4: Result discarded if setting disabled while check runs ---
{
  const resolvers = [];
  const cancellables = [];

  const mockCheck = cancellable => {
    cancellables.push(cancellable);
    return new Promise(resolve => resolvers.push(resolve));
  };

  const provider = createProvider();
  const settings = createTestSettings();
  const coordinator = createDeploymentStatusCoordinator(provider, settings, {
    minCheckIntervalMs: 0,
    checkDeploymentStatus: mockCheck,
  });

  // Disable the setting while initial check is still pending
  settings.set_boolean(SHOW_REBOOT_REQUIRED_KEY, false);
  assert(cancellables[0].is_cancelled(), "Disabling reboot notices should cancel the active probe");

  // The settings signal clears deployment status (unknown), then skips check()
  // because setting is now false.

  // Resolve the initial check — result should be ignored
  resolvers[0]({ status: "reboot-required", source: "bootc", checkedAt: 1 });
  await flushMicrotasks();

  const updates = provider.getDeploymentUpdates();
  const nonUnknown = updates.filter(u => u.status !== "unknown");
  assert(nonUnknown.length === 0, "Result should be discarded when setting is disabled during check");

  coordinator.destroy();
}

// --- Test 9: Re-enabling while cancellation drains queues a fresh probe ---
{
  const resolvers = [];
  const cancellables = [];
  let checkCount = 0;
  const mockCheck = cancellable => {
    checkCount++;
    cancellables.push(cancellable);
    return new Promise(resolve => resolvers.push(resolve));
  };

  const provider = createProvider();
  const settings = createTestSettings();
  const coordinator = createDeploymentStatusCoordinator(provider, settings, {
    minCheckIntervalMs: 0,
    checkDeploymentStatus: mockCheck,
  });

  settings.set_boolean(SHOW_REBOOT_REQUIRED_KEY, false);
  assert(cancellables[0].is_cancelled(), "Disabling should cancel the first probe");
  settings.set_boolean(SHOW_REBOOT_REQUIRED_KEY, true);

  resolvers[0]({ status: "reboot-required", source: "bootc", checkedAt: 1 });
  await flushMicrotasks();

  assert(checkCount === 2, "Re-enabling during cancellation should queue one fresh probe");
  assert(
    provider.getDeploymentUpdates().every(update => update.status === "unknown"),
    "Cancelled probe result must not be applied after re-enabling",
  );

  resolvers[1]({ status: "clean", source: "bootc", checkedAt: 2 });
  await flushMicrotasks();
  assert(provider.getDeploymentUpdates().at(-1).status === "clean", "Fresh probe result should be applied");

  coordinator.destroy();
}

// --- Test 5: No check started when setting is disabled at creation ---
{
  let checkCount = 0;
  const mockCheck = () => {
    checkCount++;
    return Promise.resolve({ status: "clean", source: "bootc", checkedAt: 1 });
  };

  const provider = createProvider();
  const settings = createTestSettings();
  settings.set_boolean(SHOW_REBOOT_REQUIRED_KEY, false);

  const coordinator = createDeploymentStatusCoordinator(provider, settings, {
    minCheckIntervalMs: 0,
    checkDeploymentStatus: mockCheck,
  });

  await flushMicrotasks();
  assert(checkCount === 0, "No check should start when show-reboot-required is disabled");

  coordinator.destroy();
}

// --- Test 6: Destroyed coordinator does not apply results ---
{
  const resolvers = [];
  const cancellables = [];
  const mockCheck = cancellable => {
    cancellables.push(cancellable);
    return new Promise(resolve => resolvers.push(resolve));
  };

  const provider = createProvider();
  const settings = createTestSettings();
  const coordinator = createDeploymentStatusCoordinator(provider, settings, {
    minCheckIntervalMs: 0,
    checkDeploymentStatus: mockCheck,
  });

  coordinator.destroy();
  assert(cancellables.length === 1, "Destroy test should start exactly one check");
  assert(cancellables[0].is_cancelled(), "Destroy should cancel the active deployment check");

  resolvers[0]({ status: "reboot-required", source: "bootc", checkedAt: 1 });
  await flushMicrotasks();

  const nonUnknown = provider.getDeploymentUpdates().filter(u => u.status !== "unknown");
  assert(nonUnknown.length === 0, "Destroyed coordinator should not apply check result");
}

// --- Test 7: Destroy cancels a pending deployment check ---
{
  let capturedCancellable = null;
  let cancelSignalCount = 0;
  const mockCheck = cancellable => {
    capturedCancellable = cancellable;
    cancellable.connect(() => {
      cancelSignalCount++;
    });

    return new Promise(() => {
    });
  };

  const provider = createProvider();
  const settings = createTestSettings();
  const coordinator = createDeploymentStatusCoordinator(provider, settings, {
    minCheckIntervalMs: 0,
    checkDeploymentStatus: mockCheck,
  });

  assert(capturedCancellable !== null, "Coordinator should pass a cancellable to deployment checks");

  coordinator.destroy();

  assert(capturedCancellable.is_cancelled(), "Destroy should cancel the in-flight deployment check");
  assert(cancelSignalCount === 1, "Destroy should emit exactly one cancellation for the in-flight check");
}

// --- Test 8: Destroyed coordinator ignores cancelled check rejection ---
{
  const provider = createProvider();
  const settings = createTestSettings();
  const mockCheck = cancellable => new Promise((_resolve, reject) => {
    cancellable.connect(() => reject(new Error("cancelled")));
  });

  const coordinator = createDeploymentStatusCoordinator(provider, settings, {
    minCheckIntervalMs: 0,
    checkDeploymentStatus: mockCheck,
  });

  coordinator.destroy();
  await flushMicrotasks();

  const nonUnknown = provider.getDeploymentUpdates().filter(u => u.status !== "unknown");
  assert(nonUnknown.length === 0, "Destroyed coordinator should not apply cancelled check results");
}

 // Verify only relevant property changes are considered.
{
  const signal = (changed, invalidated = []) =>
    new GLib.Variant("(sa{sv}as)", ["org.projectatomic.rpmostree1.Sysroot", changed, invalidated]);
  assert(!hasDeploymentChange(signal({ ActiveTransaction: new GLib.Variant("s", "") })), "Unrelated property must not trigger");
  assert(hasDeploymentChange(signal({ Deployments: new GLib.Variant("aa{sv}", []) })), "Changed deployments must trigger");
  assert(hasDeploymentChange(signal({}, ["Deployments"])), "Invalidated deployments must trigger");
  assert(!hasDeploymentChange(signal({}, ["ActiveTransaction"])), "Unrelated invalidation must not trigger");
}
{
  let count = 0;
  const provider = createProvider();
  const settings = createTestSettings();
  const coordinator = createDeploymentStatusCoordinator(provider, settings, {
    minCheckIntervalMs: 100,
    checkDeploymentStatus: async () => ({ status: "clean", source: "rpm-ostree", checkedAt: ++count }),
  });
  await flushMicrotasks();
  for (let i = 0; i < 20; i++) coordinator.refresh();
  assert(count === 1, "Rapid refresh requests must not start immediate probes");
  await new Promise(resolve => setTimeout(resolve, 180));
  assert(count === 2, "Burst should collapse into exactly one trailing probe");
  coordinator.refresh();
  coordinator.destroy();
  await new Promise(resolve => setTimeout(resolve, 180));
  assert(count === 2, "Destroy must cancel scheduled refresh");
}
