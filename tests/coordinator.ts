import { assert, requireValue } from "./assert.js";
import { IndicatorStateStore, type DeploymentUpdate } from "../src/lib/state.js";
import type { Cancellable, DeploymentCheckResult } from "../src/lib/deploymentStatusProvider.js";
import GLib from "gi://GLib";
import {
  hasDeploymentChange,
  createDeploymentStatusCoordinator,
} from "../src/lib/deploymentStatusCoordinator.js";
import type { SystemBusAcquirer, SystemBusConnection } from "../src/lib/deploymentStatusCoordinator.js";
import { RepeatedDiagnosticLogger } from "../src/lib/diagnostics.js";


function flushMicrotasks() {
  return new Promise<void>(resolve => { setTimeout(resolve, 0); });
}

class TestProvider extends IndicatorStateStore {
  private readonly deploymentUpdates: DeploymentUpdate[] = [];

  constructor(initialActiveState = "inactive") {
    super();
    this.setServiceActiveState(initialActiveState);
  }

  setServiceActiveState(next: string, nextSubState: string | null = null): void {
    this.patchSystemdState({ serviceActiveState: next, serviceSubState: nextSubState });
  }

  override updateDeploymentStatus(update: DeploymentUpdate): void {
    this.deploymentUpdates.push(update);
  }

  getDeploymentUpdates(): DeploymentUpdate[] {
    return this.deploymentUpdates;
  }
}

function createProvider(): TestProvider {
  return new TestProvider();
}

const unavailableSystemBus: SystemBusAcquirer = (_cancellable, callback) => callback(null, new Error("bus offline"));

// Diagnostics have a bounded cause set, while recovery opens a fresh set.
{
  const messages: string[] = [];
  const diagnostics = new RepeatedDiagnosticLogger(message => messages.push(message));
  diagnostics.warn("operation", "org.example.AccessDenied: changing detail one");
  diagnostics.warn("operation", "org.example.AccessDenied: changing detail two");
  diagnostics.warn("operation", "org.example.LimitsExceeded: changed cause");
  diagnostics.warn("operation", "org.example.AccessDenied: alternating cause");
  diagnostics.warn("operation", "org.example.NoReply: third cause");
  diagnostics.warn("operation", "org.example.Disconnected: bounded cause budget");
  assert(messages.length === 4, "Diagnostic cause tracking must suppress repeats and cap distinct causes");
  diagnostics.recovered("operation");
  diagnostics.warn("operation", "org.example.AccessDenied: recovered then failed again");
  assert(messages.length === 5, "A real recovery must allow the next failure to be logged");
}

// --- Test 0: systemd restart delay is not completion or update work ---
{
  let checkCount = 0;
  const provider = createProvider();
  const coordinator = createDeploymentStatusCoordinator(provider, {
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
  const mockCheck = (): Promise<DeploymentCheckResult> => {
    checkCount++;
    return Promise.resolve({ status: "clean", source: "bootc", checkedAt: 1 });
  };

  const provider = createProvider();
  const coordinator = createDeploymentStatusCoordinator(provider, {
    minCheckIntervalMs: 0,
    checkDeploymentStatus: mockCheck,
  });

  assert(checkCount === 1, "Initial check should start immediately on creation");
  await flushMicrotasks();

  const updates = provider.getDeploymentUpdates();
  assert(updates.length === 1, "Initial check result should be applied");
  assert(requireValue(updates[0], "Expected deployment update").status === "clean", "Initial check result should be clean");

  coordinator.destroy();
}

// --- Test 2: Pending check deferred while another check is running ---
{
  const resolvers: ((value: DeploymentCheckResult) => void)[] = [];
  let checkCount = 0;

  const mockCheck = (): Promise<DeploymentCheckResult> => {
    checkCount++;
    return new Promise<DeploymentCheckResult>(resolve => { resolvers.push(resolve); });
  };

  const provider = createProvider();
  const coordinator = createDeploymentStatusCoordinator(provider, {
    minCheckIntervalMs: 0,
    checkDeploymentStatus: mockCheck,
  });

  assert(checkCount === 1, "Initial check should start immediately");

  // Simulate: service goes active then back to inactive while initial check is still running
  provider.setServiceActiveState("active");
  provider.setServiceActiveState("inactive");

  assert(checkCount === 1, "Second check should not start while first is still running");

  // Resolve the first check
  requireValue(resolvers[0], "Expected pending resolver")({ status: "reboot-required", source: "bootc", checkedAt: 1 });
  await flushMicrotasks();

  assert(checkCount === 2, "Pending check should run after first check completes");

  const updates = provider.getDeploymentUpdates();
  assert(updates.length >= 1, "First result should have been applied");
  assert(requireValue(updates[0], "Expected deployment update").status === "reboot-required", "First check result should be reboot-required");

  requireValue(resolvers[1], "Expected pending resolver")({ status: "clean", source: "bootc", checkedAt: 2 });
  await flushMicrotasks();
  assert(updates.length === 2, "Second result should also be applied");

  coordinator.destroy();
}

// --- Test 3: Multiple pending requests collapse into one deferred check ---
{
  const resolvers: ((value: DeploymentCheckResult) => void)[] = [];
  let checkCount = 0;

  const mockCheck = (): Promise<DeploymentCheckResult> => {
    checkCount++;
    return new Promise<DeploymentCheckResult>(resolve => { resolvers.push(resolve); });
  };

  const provider = createProvider();
  const coordinator = createDeploymentStatusCoordinator(provider, {
    minCheckIntervalMs: 0,
    checkDeploymentStatus: mockCheck,
  });

  // Trigger several check requests while initial is still running
  provider.setServiceActiveState("active");
  provider.setServiceActiveState("inactive");
  provider.setServiceActiveState("active");
  provider.setServiceActiveState("inactive");

  assert(checkCount === 1, "Only one check should be running, others should be collapsed into one pending");

  requireValue(resolvers[0], "Expected pending resolver")({ status: "clean", source: "bootc", checkedAt: 1 });
  await flushMicrotasks();

  assert(checkCount === 2, "Exactly one pending check should run after first completes, not one per request");

  requireValue(resolvers[1], "Expected pending resolver")({ status: "clean", source: "bootc", checkedAt: 2 });
  await flushMicrotasks();
  assert(checkCount === 2, "No further checks after the deferred one resolves");

  coordinator.destroy();
}

// --- Test 6: Destroyed coordinator does not apply results ---
{
  const resolvers: ((value: DeploymentCheckResult) => void)[] = [];
  const cancellables: Cancellable[] = [];
  const mockCheck = (cancellable: Cancellable): Promise<DeploymentCheckResult> => {
    cancellables.push(cancellable);
    return new Promise<DeploymentCheckResult>(resolve => { resolvers.push(resolve); });
  };

  const provider = createProvider();
  const coordinator = createDeploymentStatusCoordinator(provider, {
    minCheckIntervalMs: 0,
    checkDeploymentStatus: mockCheck,
  });

  coordinator.destroy();
  assert(cancellables.length === 1, "Destroy test should start exactly one check");
  assert(requireValue(cancellables[0], "Expected cancellable").is_cancelled(), "Destroy should cancel the active deployment check");

  requireValue(resolvers[0], "Expected pending resolver")({ status: "reboot-required", source: "bootc", checkedAt: 1 });
  await flushMicrotasks();

  const nonUnknown = provider.getDeploymentUpdates().filter(u => u.status !== "unknown");
  assert(nonUnknown.length === 0, "Destroyed coordinator should not apply check result");
}

// --- Test 7: Destroy cancels a pending deployment check ---
{
  const capture: { cancellable: Cancellable | null } = { cancellable: null };
  let cancelSignalCount = 0;
  const mockCheck = (cancellable: Cancellable): Promise<DeploymentCheckResult> => {
    capture.cancellable = cancellable;
    cancellable.connect(() => {
      cancelSignalCount++;
    });

    return new Promise<DeploymentCheckResult>(() => {
    });
  };

  const provider = createProvider();
  const coordinator = createDeploymentStatusCoordinator(provider, {
    minCheckIntervalMs: 0,
    checkDeploymentStatus: mockCheck,
  });

  assert(capture.cancellable !== null, "Coordinator should pass a cancellable to deployment checks");

  coordinator.destroy();

  assert(requireValue(capture.cancellable, "Expected captured cancellable").is_cancelled(), "Destroy should cancel the in-flight deployment check");
  assert(cancelSignalCount === 1, "Destroy should emit exactly one cancellation for the in-flight check");
}

const mockCancelledCheck = (cancellable: Cancellable): Promise<DeploymentCheckResult> => new Promise<DeploymentCheckResult>((_resolve, reject) => {
  cancellable.connect(() => reject(new Error("cancelled")));
});

// --- Test 8: Destroyed coordinator ignores cancelled check rejection ---
{
  const provider = createProvider();

  const coordinator = createDeploymentStatusCoordinator(provider, {
    minCheckIntervalMs: 0,
    checkDeploymentStatus: mockCancelledCheck,
  });

  coordinator.destroy();
  await flushMicrotasks();

  const nonUnknown = provider.getDeploymentUpdates().filter(u => u.status !== "unknown");
  assert(nonUnknown.length === 0, "Destroyed coordinator should not apply cancelled check results");
}

const signal = (changed: Record<string, GLib.Variant>, invalidated: string[] = []) =>
  new GLib.Variant("(sa{sv}as)", ["org.projectatomic.rpmostree1.Sysroot", changed, invalidated]);

// Verify only relevant property changes are considered.
{
  assert(!hasDeploymentChange(signal({ ActiveTransaction: new GLib.Variant("s", "") })), "Unrelated property must not trigger");
  assert(hasDeploymentChange(signal({ Deployments: new GLib.Variant("aa{sv}", []) })), "Changed deployments must trigger");
  assert(hasDeploymentChange(signal({}, ["Deployments"])), "Invalidated deployments must trigger");
  assert(!hasDeploymentChange(signal({}, ["ActiveTransaction"])), "Unrelated invalidation must not trigger");
}
{
  let count = 0;
  const provider = createProvider();
  const coordinator = createDeploymentStatusCoordinator(provider, {
    minCheckIntervalMs: 100,
    checkDeploymentStatus: async () => ({ status: "clean", source: "rpm-ostree", checkedAt: ++count }),
  });
  await flushMicrotasks();
  for (let i = 0; i < 20; i++) coordinator.refresh();
  assert(count === 1, "Rapid refresh requests must not start immediate probes");
  await new Promise<void>(resolve => { setTimeout(resolve, 180); });
  assert(count === 2, "Burst should collapse into exactly one trailing probe");
  coordinator.refresh();
  coordinator.destroy();
  await new Promise<void>(resolve => { setTimeout(resolve, 180); });
  assert(count === 2, "Destroy must cancel scheduled refresh");
}

// Repeated deployment probe failures are deduplicated per coordinator, with
// changed causes logged and a successful probe opening the recovery boundary.
{
  const provider = createProvider();
  let outcome: "fixed" | "different" | "success" = "fixed";
  const warnings: string[] = [];
  const probeWarnings = () => warnings.filter(message => message.includes("Deployment status check error"));
  const coordinator = createDeploymentStatusCoordinator(provider, {
    minCheckIntervalMs: 0,
    warn: message => warnings.push(message),
    checkDeploymentStatus: async () => {
      if (outcome !== "success")
        throw new Error(outcome === "fixed" ? "same failure" : "new failure");
      return { status: "clean", source: "bootc", checkedAt: 1 };
    },
  });
  try {
    await flushMicrotasks();
    coordinator.refresh();
    await flushMicrotasks();
    assert(probeWarnings().length === 1, "Identical persistent probe failures should log once");
    outcome = "different";
    coordinator.refresh();
    await flushMicrotasks();
    assert(probeWarnings().length === 2, "A different probe failure should be logged");
    outcome = "success";
    coordinator.refresh();
    await flushMicrotasks();
    outcome = "fixed";
    coordinator.refresh();
    await flushMicrotasks();
    assert(probeWarnings().length === 3, "A failure after successful recovery should be logged again");
  } finally {
    coordinator.destroy();
  }
}

// Async system-bus completion installs both independent notifications. A late
// completion after destroy must not register either subscription.
{
  const acquireCapture: { callback: ((bus: SystemBusConnection | null, error?: unknown) => void) | null } = { callback: null };
  const acquire: SystemBusAcquirer = (_cancellable, callback) => { acquireCapture.callback = callback; };
  const provider = createProvider();
  const coordinator = createDeploymentStatusCoordinator(provider, {
    minCheckIntervalMs: 0,
    acquireSystemBus: acquire,
    checkDeploymentStatus: async () => ({ status: "clean", source: "bootc", checkedAt: 1 }),
  });
  let subscribed = 0;
  let unsubscribed = 0;
  let closed = 0;
  const connection: SystemBusConnection & { close: () => void } = {
    signal_subscribe: () => ++subscribed,
    signal_unsubscribe: () => { unsubscribed++; },
    close: () => { closed++; },
  };
  const finishAcquire = requireValue(acquireCapture.callback, "Expected pending bus acquisition callback");
  finishAcquire(connection);
  assert(subscribed === 2, "Logind and rpm-ostree subscriptions should register independently");
  coordinator.destroy();
  assert(unsubscribed === 2, "Destroy should remove both shared-bus subscriptions");
  assert(closed === 0, "Destroy must not close the shared system bus");

  const lateCapture: { callback: ((bus: SystemBusConnection | null, error?: unknown) => void) | null } = { callback: null };
  const lateCancellable: { value: Cancellable | null } = { value: null };
  const lateCoordinator = createDeploymentStatusCoordinator(createProvider(), {
    minCheckIntervalMs: 0,
    acquireSystemBus: (cancellable, callback) => {
      lateCancellable.value = cancellable;
      lateCapture.callback = callback;
    },
    checkDeploymentStatus: async () => ({ status: "clean", source: "bootc", checkedAt: 1 }),
  });
  lateCoordinator.destroy();
  assert(requireValue(lateCancellable.value, "Expected bus acquisition cancellable").is_cancelled(),
    "Destroy should cancel pending system bus acquisition");
  const finishLateAcquire = requireValue(lateCapture.callback, "Expected cancellable pending bus acquisition callback");
  finishLateAcquire(connection);
  assert(subscribed === 2, "Late bus completion after destroy must not register subscriptions");
}

// One optional subscription failure must not prevent its independent peer.
{
  let attempts = 0;
  let removals = 0;
  const warnings: string[] = [];
  const connection: SystemBusConnection = {
    signal_subscribe: () => {
      attempts++;
      if (attempts === 1)
        throw new Error("logind subscription unavailable");
      return 9;
    },
    signal_unsubscribe: () => { removals++; },
  };
  const coordinator = createDeploymentStatusCoordinator(createProvider(), {
    minCheckIntervalMs: 0,
    acquireSystemBus: (_cancellable, callback) => callback(connection),
    checkDeploymentStatus: async () => ({ status: "clean", source: "bootc", checkedAt: 1 }),
    warn: message => warnings.push(message),
  });
  assert(attempts === 2, "A logind subscription error must not block rpm-ostree subscription setup");
  assert(warnings.length === 1, "Independent subscription failure should produce one bounded diagnostic");
  coordinator.destroy();
  assert(removals === 1, "Destroy should remove the successful independent subscription");
}

// A bus acquisition failure is optional and does not block the initial probe.
{
  let checkCount = 0;
  const coordinator = createDeploymentStatusCoordinator(createProvider(), {
    minCheckIntervalMs: 0,
    acquireSystemBus: unavailableSystemBus,
    checkDeploymentStatus: async () => {
      checkCount++;
      return { status: "clean", source: "bootc", checkedAt: checkCount };
    },
  });
  await flushMicrotasks();
  assert(checkCount === 1, "Unavailable optional bus must not block the initial deployment probe");
  coordinator.destroy();
}
