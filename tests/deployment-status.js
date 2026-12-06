import GLib from "gi://GLib";

import {
  checkDeploymentStatus,
  parseBootcJson,
  bootcDetails,
  rpmOstreeDetails,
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

// --- checkDeploymentStatus: priority, unavailable capabilities, backoff and cancellation ---
{
  const result = await checkDeploymentStatus(null, {
    findProgramInPath: () => null,
    readRpmOstreeDeploymentsFn: async () => { throw new Error("daemon unavailable"); },
  });
  assert(result.status === "unknown" && result.source === null, "No usable provider must stay unknown");
}
{
  const calls = [];
  const result = await checkDeploymentStatus(null, {
    findProgramInPath: () => "/usr/bin/bootc",
    async runCommandOutputFn() {
      calls.push("bootc");
      throw new Error("bootc requires root privileges");
    },
    async readRpmOstreeDeploymentsFn() {
      calls.push("dbus");
      return { deployments: [{ booted: true }, { booted: false }] };
    },
  });
  assert(calls.join(",") === "dbus", "Readable D-Bus must completely bypass bootc");
  assert(result.status === "clean" && result.source === "rpm-ostree", "Booted default plus rollback must be clean");
}
{
  const calls = [];
  const result = await checkDeploymentStatus(null, {
    findProgramInPath: () => "/usr/bin/bootc",
    async readRpmOstreeDeploymentsFn() {
      calls.push("dbus");
      throw new Error("daemon unavailable");
    },
    async runCommandOutputFn() {
      calls.push("bootc");
      return JSON.stringify({ status: { booted: {}, staged: { image: {} } } });
    },
  });
  assert(calls.join(",") === "dbus,bootc", "Unavailable D-Bus should fall back to bootc");
  assert(result.status === "reboot-required" && result.source === "bootc", "Fallback retains reboot semantics");
}
{
  const retry = { requiresRoot: false, retryAt: 0 };
  let count = 0;
  let dbusAvailable = false;
  const options = {
    bootcRetryState: retry,
    findProgramInPath: () => "/usr/bin/bootc",
    async readRpmOstreeDeploymentsFn() {
      if (!dbusAvailable) throw new Error("unavailable");
      return { deployments: [{ booted: false }, { booted: true }] };
    },
    async runCommandOutputFn() { count++; throw new Error("bootc requires root privileges"); },
  };
  assert((await checkDeploymentStatus(null, options)).status === "unknown", "Root-only bootc is unavailable");
  await checkDeploymentStatus(null, options);
  assert(count === 1 && retry.requiresRoot, "Do not rerun root-only bootc during this coordinator lifetime");
  dbusAvailable = true;
  assert((await checkDeploymentStatus(null, options)).status === "reboot-required", "D-Bus can recover independently");
  assert(count === 1, "Recovery must not invoke bootc");
}
{
  let count = 0;
  let time = 100;
  const parent = new FakeCancellable();
  const options = {
    bootcRetryState: { requiresRoot: false, retryAt: 0 },
    monotonicNow: () => time,
    findProgramInPath: () => "/usr/bin/bootc",
    readRpmOstreeDeploymentsFn: async () => null,
    async runCommandOutputFn(_argv, child) {
      count++;
      if (count === 1) {
        child.cancel();
        throw new Error("cancelled");
      }
      return JSON.stringify({ status: { booted: {}, staged: null } });
    },
  };
  assert((await checkDeploymentStatus(parent, options)).status === "unknown", "Timeout is unknown, not clean");
  assert(!parent.is_cancelled(), "Command timeout must not cancel parent");
  await checkDeploymentStatus(parent, options);
  assert(count === 1, "Transient failure must be throttled");
  time += 300_000_000;
  assert((await checkDeploymentStatus(parent, options)).status === "clean", "Retry should recover after cooldown");
  assert(count === 2, "Only one retry after cooldown");
}
{
  const cancellable = new FakeCancellable();
  let resolveDbus;
  let bootcStarted = false;
  const runPromise = checkDeploymentStatus(cancellable, {
    findProgramInPath: () => "/usr/bin/bootc",
    readRpmOstreeDeploymentsFn: () => new Promise(resolve => { resolveDbus = resolve; }),
    async runCommandOutputFn() { bootcStarted = true; return ""; },
  });
  cancellable.cancel();
  resolveDbus(null);
  let rejected = false;
  try { await runPromise; } catch (error) { rejected = error.message === "cancelled"; }
  assert(rejected && !bootcStarted, "Cancelled D-Bus probe must not start fallback");
}
{
  const parent = new FakeCancellable();
  let started;
  const ready = new Promise(resolve => { started = resolve; });
  const runPromise = checkDeploymentStatus(parent, {
    findProgramInPath: () => "/usr/bin/bootc",
    readRpmOstreeDeploymentsFn: async () => null,
    runCommandOutputFn: (_argv, child) => new Promise((_resolve, reject) => {
      child.connect(() => reject(new Error("cancelled")));
      started();
    }),
  });
  await ready;
  parent.cancel();
  let rejected = false;
  try { await runPromise; } catch (error) { rejected = error.message === "cancelled"; }
  assert(rejected, "Cancelling parent must cancel running bootc fallback");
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
      STDERR_PIPE: 2,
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

// Exercise the real stderr path used for the confirmed bootc privilege error.
{
  const shell = GLib.find_program_in_path("sh");
  assert(shell !== null, "sh is required for the privilege-error fixture");
  let message = "";
  try {
    await runCommandOutput([shell, "-c", "printf '%s\\n' 'This command must be executed as the root user' >&2; exit 1"]);
  } catch (error) {
    message = error.message;
  }
  assert(message === "bootc requires root privileges", "Root-only status must be recognized from actual subprocess stderr");
}

// A failed command without stderr remains a generic failure, not a privilege error.
{
  const shell = GLib.find_program_in_path("sh");
  assert(shell !== null, "sh is required for the empty stderr fixture");
  let message = "";
  try {
    await runCommandOutput([shell, "-c", "exit 1"]);
  } catch (error) {
    message = error.message;
  }
  assert(message === `${shell} failed`, "Empty stderr must preserve the generic failure");
}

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
    gio: { SubprocessFlags: { STDOUT_PIPE: 1, STDERR_PIPE: 2 } },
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

const detailFixture = bootcDetails({ status: { booted: { image: { version: "45.1" } },
  staged: { image: { version: "45.2", imageDigest: "digest" }, ostree: { checksum: "commit" } } } });
assert(detailFixture.currentVersion === "45.1" && detailFixture.pendingVersion === "45.2" && detailFixture.pendingId === "ostree:commit", "Read bootc observed versions and identity");
assert(bootcDetails({ status: { booted: {}, staged: { downloadOnly: true, image: { version: "45.2" } } } }).pendingVersion === null, "Download-only image is not the next boot");
assert(rpmOstreeDetails({ deployments: [{booted: true, version: "45.1"}, {booted: false, version: "old"}] }).pendingVersion === null, "Rollback image is not the pending version");

assert(rpmOstreeDetails({ deployments: [{booted:false,checksum:"commit"}, {booted:true}] }).pendingId === detailFixture.pendingId, "Both backends use the same OSTree identity");
assert(rpmOstreeDetails({ deployments: [{booted:true,version:"bad\u0000version"}] }).currentVersion === null, "Reject control characters in deployment labels");
