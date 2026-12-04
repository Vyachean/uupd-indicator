import GLib from "gi://GLib";

import {
  checkDeploymentStatus,
  parseBootcJson,
  parseRpmOstreeJson,
  runCommandOutput,
} from "../dist/uupd-indicator@projectbluefin.io/lib/deploymentStatusProvider.js";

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

// --- checkDeploymentStatus: missing-command handling ---
// This sandbox/CI runner does not have bootc or rpm-ostree installed, which lets us
// verify the missing-command path silently skips both checks without warning.

if (!GLib.find_program_in_path("bootc") && !GLib.find_program_in_path("rpm-ostree")) {
  // console.warn is read-only in this gjs environment and cannot be stubbed, so this
  // only verifies the resolved status; absence of warning output is checked by reading
  // the test's own stderr output manually (no Gjs-WARNING lines for "bootc"/"rpm-ostree").
  const result = await checkDeploymentStatus();

  assert(
    result.status === "unknown" && result.source === null,
    "checkDeploymentStatus should report unknown/null source when neither tool is installed"
  );
} else {
  console.warn(
    "[uupd-indicator tests] Skipping missing-command test: bootc or rpm-ostree is installed on this runner"
  );
}

// --- checkDeploymentStatus: cancellation stops fallback ---
{
  const calls = [];
  const result = await checkDeploymentStatus(null, {
    findProgramInPath: () => "/usr/bin/tool",
    async runCommandOutputFn(argv) {
      calls.push(argv[0]);
      if (argv[0] === "bootc")
        return JSON.stringify({ status: { booted: null, staged: null } });
      return JSON.stringify({ deployments: [{ booted: true }] });
    },
  });

  assert(calls.length === 2 && calls[0] === "bootc" && calls[1] === "rpm-ostree", "Unapplicable bootc output should fall back to rpm-ostree");
  assert(result.status === "clean" && result.source === "rpm-ostree", "rpm-ostree should answer when bootc has no booted deployment");
}

// A per-command timeout cancels only its child cancellable; the parent request
// remains live so an available fallback implementation can still be checked.
{
  const calls = [];
  const parentCancellable = new FakeCancellable();
  const result = await checkDeploymentStatus(parentCancellable, {
    findProgramInPath(command) {
      return command === "bootc" || command === "rpm-ostree";
    },
    async runCommandOutputFn(argv, commandCancellable) {
      calls.push(argv[0]);
      if (argv[0] === "bootc") {
        commandCancellable.cancel();
        throw new Error("cancelled");
      }
      return JSON.stringify({ deployments: [{ booted: true }] });
    },
  });

  assert(!parentCancellable.is_cancelled(), "Probe timeout should not cancel the caller's request");
  assert(calls.length === 2 && calls[0] === "bootc" && calls[1] === "rpm-ostree", "Timed-out bootc should fall back to rpm-ostree");
  assert(result.status === "clean" && result.source === "rpm-ostree", "rpm-ostree fallback should supply the result");
}

{
  const calls = [];
  const cancellable = new FakeCancellable();

  const runPromise = checkDeploymentStatus(cancellable, {
    findProgramInPath(command) {
      return command === "bootc" || command === "rpm-ostree";
    },
    async runCommandOutputFn(argv, commandCancellable) {
      calls.push(argv[0]);

      if (argv[0] === "rpm-ostree")
        throw new Error("rpm-ostree fallback should not run after cancellation");

      return new Promise((_resolve, reject) => {
        commandCancellable.connect(() => reject(new Error("cancelled")));
      });
    },
  });

  cancellable.cancel();

  let rejected = false;

  try {
    await runPromise;
  } catch (error) {
    rejected = true;
    assert(error.message === "cancelled", "Cancelled bootc probe should reject as cancelled");
  }

  assert(rejected, "Cancelled deployment check should reject");
  assert(calls.length === 1 && calls[0] === "bootc", "Cancelled bootc probe should not start rpm-ostree fallback");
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
