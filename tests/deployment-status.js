import GLib from "gi://GLib";

import {
  checkDeploymentStatus,
  parseBootcJson,
  parseRpmOstreeJson,
  runCommandOutput,
} from "../dist/uupd-indicator@vyachean.github.io/lib/deploymentStatusProvider.js";

function assert(condition, message) {
  if (!condition)
    throw new Error(message);
}

// --- parseBootcJson ---

assert(
  parseBootcJson({ status: { staged: null, booted: {} } }) === "clean",
  "bootc: null staged means clean"
);

assert(
  parseBootcJson({ status: { staged: { image: {} }, booted: {} } }) === "reboot-required",
  "bootc: non-null staged means reboot-required"
);

assert(
  parseBootcJson({
    apiVersion: "org.containers.bootc/v1",
    kind: "BootcHost",
    status: { staged: { image: {}, downloadOnly: false }, booted: {}, rollback: null },
  }) === "reboot-required",
  "bootc: a committed staged BootEntry requires a reboot",
);

assert(
  parseBootcJson({ status: { booted: {}, staged: { image: {}, downloadOnly: true } } }) === "clean",
  "bootc: download-only staged image is not queued for the next boot",
);

assert(
  parseBootcJson({ status: { booted: {}, staged: { image: {}, downloadOnly: "true" } } }) === "unknown",
  "bootc: invalid downloadOnly field should be unknown",
);

assert(
  parseBootcJson({ status: { booted: {} } }) === "unknown",
  "bootc: missing staged key means unknown"
);

assert(
  parseBootcJson({ status: null }) === "unknown",
  "bootc: null status means unknown"
);

assert(
  parseBootcJson({ status: { booted: null, staged: null } }) === "unknown",
  "bootc: null booted entry means this output cannot confirm a bootc deployment",
);

assert(
  parseBootcJson({ status: { staged: null } }) === "unknown",
  "bootc: missing booted entry means this output cannot confirm a bootc deployment",
);

assert(
  parseBootcJson({ status: { booted: {}, staged: null } }) === "clean",
  "bootc: valid booted entry and no staged entry means clean",
);

assert(
  parseBootcJson({}) === "unknown",
  "bootc: missing status means unknown"
);

assert(
  parseBootcJson(null) === "unknown",
  "bootc: null input means unknown"
);

assert(
  parseBootcJson("not an object") === "unknown",
  "bootc: string input means unknown"
);

// --- parseRpmOstreeJson ---

assert(
  parseRpmOstreeJson({ deployments: [{ booted: true }] }) === "clean",
  "rpm-ostree: first deployment booted=true means clean"
);

assert(
  parseRpmOstreeJson({ deployments: [{ booted: false }, { booted: true }] }) === "reboot-required",
  "rpm-ostree: first deployment booted=false + another booted deployment means reboot-required"
);

assert(
  parseRpmOstreeJson({
    deployments: [
      { booted: false, staged: true, checksum: "next" },
      { booted: true, staged: false, checksum: "current" },
    ],
  }) === "reboot-required",
  "rpm-ostree: default deployment ahead of the booted deployment requires reboot",
);

assert(
  parseRpmOstreeJson({ deployments: [{ booted: false }] }) === "unknown",
  "rpm-ostree: first deployment booted=false with no other booted deployment means unknown"
);

assert(
  parseRpmOstreeJson({ deployments: [{ booted: false }, { booted: false }] }) === "unknown",
  "rpm-ostree: no booted deployment among multiple means unknown"
);

assert(
  parseRpmOstreeJson({ deployments: [] }) === "unknown",
  "rpm-ostree: empty deployments array means unknown"
);

assert(
  parseRpmOstreeJson({ deployments: [{ checksum: "abc" }] }) === "unknown",
  "rpm-ostree: missing booted field means unknown"
);

assert(
  parseRpmOstreeJson({ deployments: [{ booted: "yes" }] }) === "unknown",
  "rpm-ostree: non-boolean booted means unknown"
);

assert(
  parseRpmOstreeJson({}) === "unknown",
  "rpm-ostree: missing deployments key means unknown"
);

assert(
  parseRpmOstreeJson(null) === "unknown",
  "rpm-ostree: null input means unknown"
);

assert(
  parseRpmOstreeJson({ deployments: null }) === "unknown",
  "rpm-ostree: null deployments means unknown"
);

class FakeCancellable {
  constructor() {
    this._cancelled = false;
    this._listeners = new Map();
    this._nextId = 1;
  }

  cancel() {
    if (this._cancelled)
      return;

    this._cancelled = true;

    for (const callback of this._listeners.values())
      callback();
  }

  connect(callback) {
    const id = this._nextId++;
    this._listeners.set(id, callback);

    if (this._cancelled)
      callback();

    return id;
  }

  disconnect(id) {
    this._listeners.delete(id);
  }

  is_cancelled() {
    return this._cancelled;
  }
}

// --- checkDeploymentStatus: unavailable capabilities and D-Bus fallback ---
{
  const result = await checkDeploymentStatus(null, {
    findProgramInPath: () => null,
    readRpmOstreeDeploymentsFn: async () => { throw new Error("daemon unavailable"); },
    runCommandOutputFn: async () => { throw new Error("unexpected command"); },
  });
  assert(result.status === "unknown" && result.source === null,
    "missing providers must not show a restart prompt");
}

{
  const calls = [];
  const result = await checkDeploymentStatus(null, {
    findProgramInPath: () => "/usr/bin/bootc",
    async runCommandOutputFn(argv) {
      calls.push(argv[0]);
      return JSON.stringify({ status: { booted: null, staged: null } });
    },
    async readRpmOstreeDeploymentsFn() {
      calls.push("dbus");
      return { deployments: [{ booted: true }] };
    },
  });
  assert(calls.join(",") === "bootc,dbus", "inapplicable bootc should fall back to D-Bus");
  assert(result.status === "clean" && result.source === "rpm-ostree", "D-Bus fallback should supply the result");
}

{
  const calls = [];
  const parentCancellable = new FakeCancellable();
  const result = await checkDeploymentStatus(parentCancellable, {
    findProgramInPath: () => "/usr/bin/bootc",
    async runCommandOutputFn(argv, commandCancellable) {
      calls.push(argv[0]);
      commandCancellable.cancel();
      throw new Error("cancelled");
    },
    async readRpmOstreeDeploymentsFn() {
      calls.push("dbus");
      return { deployments: [{ booted: false }, { booted: true }] };
    },
  });
  assert(!parentCancellable.is_cancelled(), "command timeout must not cancel parent");
  assert(calls.join(",") === "bootc,dbus", "timed-out bootc should fall back to D-Bus");
  assert(result.status === "reboot-required" && result.source === "rpm-ostree", "D-Bus staged deployment should require reboot");
}

{
  const cancellable = new FakeCancellable();
  let fallbackStarted = false;
  const runPromise = checkDeploymentStatus(cancellable, {
    findProgramInPath: () => "/usr/bin/bootc",
    async runCommandOutputFn(_argv, commandCancellable) {
      return new Promise((_resolve, reject) => {
        commandCancellable.connect(() => reject(new Error("cancelled")));
      });
    },
    async readRpmOstreeDeploymentsFn() {
      fallbackStarted = true;
      return null;
    },
  });
  cancellable.cancel();
  let rejected = false;
  try {
    await runPromise;
  } catch (error) {
    rejected = error.message === "cancelled";
  }
  assert(rejected && !fallbackStarted, "cancelled bootc probe must not start D-Bus fallback");
}

{
  const cancellable = new FakeCancellable();
  let resolveDbus;
  const runPromise = checkDeploymentStatus(cancellable, {
    findProgramInPath: () => null,
    readRpmOstreeDeploymentsFn: () => new Promise(resolve => { resolveDbus = resolve; }),
  });
  cancellable.cancel();
  resolveDbus({ deployments: [{ booted: false }, { booted: true }] });
  let rejected = false;
  try {
    await runPromise;
  } catch (error) {
    rejected = error.message === "cancelled";
  }
  assert(rejected, "cancelled D-Bus reply must not publish deployment status");
}

// --- runCommandOutput: timeout/cancellation cleanup ---
{
  const activeSourceIds = new Set();
  let nextSourceId = 1;
  let timeoutCallback = null;
  let sourceRemoveCalls = 0;
  let forceExitCalls = 0;
  let disconnectCalls = 0;

  const fakeGLib = {
    PRIORITY_DEFAULT: 0,
    SOURCE_REMOVE: false,
    timeout_add(_priority, _timeoutMs, callback) {
      const id = nextSourceId++;
      activeSourceIds.add(id);
      timeoutCallback = () => {
        activeSourceIds.delete(id);
        return callback();
      };
      return id;
    },
    source_remove(id) {
      sourceRemoveCalls++;

      if (!activeSourceIds.delete(id))
        throw new Error(`source_remove called with invalid id ${id}`);

      return true;
    },
  };

  const fakeGio = {
    Cancellable: class extends FakeCancellable {
      disconnect(id) {
        disconnectCalls++;
        super.disconnect(id);
      }
    },
    SubprocessFlags: {
      STDOUT_PIPE: 1,
      STDERR_SILENCE: 2,
    },
  };

  const runPromise = runCommandOutput(["fake-command"], null, {
    glib: fakeGLib,
    gio: fakeGio,
    commandTimeoutMs: 1,
    subprocessFactory() {
      return {
        communicate_utf8_async(_stdin, cancellable, callback) {
          cancellable.connect(() => Promise.resolve().then(() => callback(null, null)));
        },
        communicate_utf8_finish() {
          throw new Error("cancelled");
        },
        force_exit() {
          forceExitCalls++;
        },
      };
    },
  });

  assert(timeoutCallback !== null, "runCommandOutput should register a timeout source");
  timeoutCallback();

  let rejected = false;

  try {
    await runPromise;
  } catch (error) {
    rejected = true;
    assert(error.message === "cancelled", "Timed out command should reject with cancellation");
  }

  assert(rejected, "Timed out command should reject");
  assert(sourceRemoveCalls === 0, "Expired timeout source should not be removed again in finally");
  assert(forceExitCalls >= 1, "Cancelled timed out command should force-exit the subprocess");
  assert(disconnectCalls === 1, "runCommandOutput should disconnect its cancellable handler during cleanup");
}

  
// A real GIO subprocess exercises the unmodified callback/finish API.
const echo = GLib.find_program_in_path("echo");
assert(echo !== null, "echo is required by this test");
assert((await runCommandOutput([echo, "probe"])).trim() === "probe",
  "native communicate_utf8 callback should return stdout");

// Cancelling a running probe removes the timeout immediately, not after
// its asynchronous completion. This is required when the extension is disabled.
{
  const cancellable = new FakeCancellable();
  let active = false;
  let exited = false;
  let finish;
  const pending = runCommandOutput(["fake-command"], cancellable, {
    glib: {
      PRIORITY_DEFAULT: 0,
      SOURCE_REMOVE: false,
      timeout_add() {
        active = true;
        return 1;
      },
      source_remove() {
        assert(active, "timeout must only be removed once");
        active = false;
        return true;
      },
    },
    gio: { SubprocessFlags: { STDOUT_PIPE: 1, STDERR_SILENCE: 2 } },
    subprocessFactory() {
      return {
        communicate_utf8_async(_stdin, _cancellable, callback) {
          finish = () => callback(null, null);
        },
        communicate_utf8_finish() {
          throw new Error("cancelled");
        },
        force_exit() {
          exited = true;
        },
      };
    },
  });
  cancellable.cancel();
  assert(!active, "cancellation must immediately remove the timeout");
  assert(exited, "cancellation must terminate the subprocess");
  finish();
  let rejected = false;
  try {
    await pending;
  } catch {
    rejected = true;
  }
  assert(rejected, "cancelled subprocess should reject");
}
