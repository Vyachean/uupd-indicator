import Gio from "gi://Gio";
import GLib from "gi://GLib";
import type { DeploymentDetails, DeploymentSource, DeploymentStatus } from "./contracts.js";

export type { DeploymentSource, DeploymentStatus };

export interface DeploymentCheckResult {
  status: DeploymentStatus;
  source: DeploymentSource;
  checkedAt: number;
  details?: DeploymentDetails;
}

export type Cancellable = Gio.Cancellable;
// Only the callback overload is used; do not require the promisified GI API in fixtures.
interface SubprocessLike {
  communicate_utf8_async(stdin: string | null, cancellable: Gio.Cancellable | null,
    callback: (source: Gio.Subprocess | null, result: Gio.AsyncResult) => void): void;
  communicate_utf8_finish(result: Gio.AsyncResult): [boolean, string, string];
  force_exit(): void;
  get_successful(): boolean;
}

interface GLibRuntime {
  PRIORITY_DEFAULT: number;
  SOURCE_REMOVE: boolean;
  timeout_add(priority: number, interval: number, callback: () => boolean): number;
  source_remove(id: number): boolean;
}
type GioRuntime = Pick<typeof Gio, "SubprocessFlags" | "Cancellable" | "Subprocess">;
interface RunCommandOutputOptions {
  glib?: GLibRuntime;
  gio?: GioRuntime;
  commandTimeoutMs?: number;
  subprocessFactory?: (argv: string[], flags: number) => SubprocessLike;
}

const COMMAND_TIMEOUT_MS = 10_000;
const BOOTC_RETRY_USEC = 300_000_000;

export interface BootcRetryState {
  requiresRoot: boolean;
  retryAt: number;
}

function isCancelled(cancellable: Cancellable | null): boolean {
  return cancellable?.is_cancelled() === true;
}

function createCancellationError(): Error {
  return new Error("cancelled");
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function runCommandOutput(
  argv: string[],
  cancellable: Cancellable | null = null,
  options: RunCommandOutputOptions = {},
): Promise<string> {
  const {
    glib = GLib,
    gio = Gio,
    commandTimeoutMs = COMMAND_TIMEOUT_MS,
    subprocessFactory = (subprocessArgv: string[], flags: number): SubprocessLike =>
      gio.Subprocess.new(subprocessArgv, flags),
  } = options;
  const commandCancellable = cancellable ?? new gio.Cancellable();

  if (isCancelled(commandCancellable))
    throw createCancellationError();

  let proc: SubprocessLike | null = null;
  let timeoutId = 0;
  function clearTimeoutSource(): void {
    if (timeoutId) {
      glib.source_remove(timeoutId);
      timeoutId = 0;
    }
  }

  timeoutId = glib.timeout_add(glib.PRIORITY_DEFAULT, commandTimeoutMs, () => {
    timeoutId = 0;
    commandCancellable.cancel();
    return glib.SOURCE_REMOVE;
  });
  const cancelSignalId = commandCancellable.connect(() => {
    clearTimeoutSource();
    proc?.force_exit();
  });

  try {
    const subprocess = subprocessFactory(
      argv,
      gio.SubprocessFlags.STDOUT_PIPE | gio.SubprocessFlags.STDERR_PIPE,
    );
    proc = subprocess;
    // Use the native callback API without modifying Gio.Subprocess.prototype.
    const { stdout, stderr } = await new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
      subprocess.communicate_utf8_async(null, commandCancellable, (_source, result) => {
        try {
          const [success, output, errorOutput] = subprocess.communicate_utf8_finish(result);
          if (!success || typeof output !== "string")
            reject(new Error(`${argv[0]} did not return status output`));
          else
            resolve({ stdout: output, stderr: errorOutput });
        } catch (error: unknown) {
          reject(error);
        }
      });
    });

    if (isCancelled(commandCancellable))
      throw createCancellationError();
    if (!subprocess.get_successful()) {
      // Only classify the documented privilege error; do not log arbitrary stderr.
      if (stderr.includes("This command must be executed as the root user"))
        throw new Error("bootc requires root privileges");
      throw new Error(`${argv[0]} failed`);
    }

    return stdout;
  } finally {
    commandCancellable.disconnect(cancelSignalId);
    clearTimeoutSource();
    proc = null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseBootcJson(json: unknown): DeploymentStatus {
  if (!isRecord(json)
      || !isRecord(json.status)
      || !isRecord(json.status.booted)
      || !("staged" in json.status))
    return "unknown";

  const staged = json.status.staged;
  if (staged === null || staged === undefined)
    return "clean";
  if (!isRecord(staged))
    return "unknown";
  if (staged.downloadOnly === true)
    return "clean";
  if (staged.downloadOnly !== undefined && typeof staged.downloadOnly !== "boolean")
    return "unknown";

  return "reboot-required";
}

export function parseRpmOstreeJson(json: unknown): DeploymentStatus {
  if (!isRecord(json) || !Array.isArray(json.deployments) || json.deployments.length === 0)
    return "unknown";

  const deployments: unknown[] = json.deployments;
  const first = deployments[0];
  if (!isRecord(first) || typeof first.booted !== "boolean")
    return "unknown";
  if (first.booted)
    return "clean";

  const hasBootedDeployment = deployments.some(deployment =>
    isRecord(deployment) && deployment.booted === true,
  );
  return hasBootedDeployment ? "reboot-required" : "unknown";
}

function safeLabel(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 && value.length <= 160
    && !/[\p{Cc}\p{Cf}]/u.test(value) ? value : null;
}

function identity(kind: string, value: unknown): string | null {
  const label = safeLabel(value);
  return label === null ? null : `${kind}:${label}`;
}

export function rpmOstreeDetails(json: unknown): DeploymentDetails {
  const empty = { currentVersion: null, pendingVersion: null, pendingId: null };
  if (!isRecord(json) || !Array.isArray(json.deployments))
    return empty;
  const deployments: unknown[] = json.deployments;
  const booted = deployments.find(entry => isRecord(entry) && entry.booted === true);
  const pending = parseRpmOstreeJson(json) === "reboot-required" ? deployments[0] : null;
  return {
    currentVersion: isRecord(booted) ? safeLabel(booted.version) : null,
    bootedId: isRecord(booted) ? identity("ostree", booted.checksum) ?? identity("deployment", booted.id) : null,
    pendingVersion: isRecord(pending) ? safeLabel(pending.version) : null,
    pendingId: isRecord(pending) ? identity("ostree", pending.checksum) ?? identity("deployment", pending.id) : null,
  };
}

export function bootcDetails(json: unknown): DeploymentDetails {
  const empty = { currentVersion: null, pendingVersion: null, pendingId: null };
  if (!isRecord(json) || !isRecord(json.status))
    return empty;
  const { booted, staged } = json.status;
  const pending = parseBootcJson(json) === "reboot-required" && isRecord(staged) ? staged : null;
  return {
    currentVersion: isRecord(booted) && isRecord(booted.image) ? safeLabel(booted.image.version) : null,
    bootedId: (isRecord(booted) && isRecord(booted.ostree) ? identity("ostree", booted.ostree.checksum) : null)
      ?? (isRecord(booted) && isRecord(booted.image) ? identity("image", booted.image.imageDigest) : null),
    pendingVersion: pending && isRecord(pending.image) ? safeLabel(pending.image.version) : null,
    pendingId: (pending && isRecord(pending.ostree) ? identity("ostree", pending.ostree.checksum) : null)
      ?? (pending && isRecord(pending.image) ? identity("image", pending.image.imageDigest) : null),
  };
}

// The rpm-ostree CLI serializes this same read-only Sysroot property.
export function readRpmOstreeDeployments(cancellable: Cancellable | null): Promise<unknown> {
  return new Promise((resolve, reject) => {
    Gio.bus_get(Gio.BusType.SYSTEM, cancellable, (_source, busResult) => {
      try {
        const bus = Gio.bus_get_finish(busResult);
        const property = new GLib.Variant("(ss)", ["org.projectatomic.rpmostree1.Sysroot", "Deployments"]);
        const rpmOstreeName = "org.projectatomic.rpmostree1";
        const sysrootPath = "/org/projectatomic/rpmostree1/Sysroot";
        const propertiesInterface = "org.freedesktop.DBus.Properties";
        const variantReplyType = new GLib.VariantType("(v)");
        const onPropertyRead = (_connection: Gio.DBusConnection | null, result: Gio.AsyncResult) => {
            try {
              const deployments = bus.call_finish(result).get_child_value(0).get_variant();
              if (deployments.get_type_string() !== "aa{sv}") {
                resolve(null);
                return;
              }
              const entries = [];
              for (let i = 0; i < deployments.n_children(); i++) {
                // GLib returns null for a missing key or mismatched type; the generated binding omits null.
                const entry = deployments.get_child_value(i);
                const booted = entry.lookup_value("booted", new GLib.VariantType("b")) as GLib.Variant | null;
                const readString = (key: string): string | null => {
                  const value = entry.lookup_value(key, new GLib.VariantType("s")) as GLib.Variant | null;
                  return value?.get_string()[0] ?? null;
                };
                entries.push({ booted: booted?.get_boolean(), version: readString("version"),
                  id: readString("id"), checksum: readString("checksum") });
              }
              resolve({ deployments: entries });
            } catch (error: unknown) {
              reject(error);
            }
        };
        bus.call(rpmOstreeName, sysrootPath, propertiesInterface, "Get", property, variantReplyType,
          Gio.DBusCallFlags.NONE, COMMAND_TIMEOUT_MS, cancellable, onPropertyRead);
      } catch (error: unknown) {
        reject(error);
      }
    });
  });
}

type RunCommandOutput = (argv: string[], cancellable: Cancellable) => Promise<string>;
interface DeploymentStatusOptions {
  findProgramInPath?: (command: string) => string | null;
  runCommandOutputFn?: RunCommandOutput;
  readRpmOstreeDeploymentsFn?: (cancellable: Cancellable | null) => Promise<unknown>;
  now?: () => number;
  monotonicNow?: () => number;
  bootcRetryState?: BootcRetryState;
}

async function runProbeCommand(
  argv: string[],
  parentCancellable: Cancellable | null,
  runCommandOutputFn: RunCommandOutput,
): Promise<string> {
  const commandCancellable = new Gio.Cancellable();
  const parentSignalId = parentCancellable?.connect(() => commandCancellable.cancel()) ?? 0;

  try {
    if (isCancelled(parentCancellable))
      throw createCancellationError();

    const stdout = await runCommandOutputFn(argv, commandCancellable);
    if (isCancelled(parentCancellable))
      throw createCancellationError();
    return stdout;
  } finally {
    if (parentSignalId)
      parentCancellable?.disconnect(parentSignalId);
  }
}

export async function checkDeploymentStatus(
  cancellable: Cancellable | null = null,
  options: DeploymentStatusOptions = {},
): Promise<DeploymentCheckResult> {
  const findProgramInPath = options.findProgramInPath ?? GLib.find_program_in_path;
  const runCommandOutputFn = options.runCommandOutputFn ?? runCommandOutput;
  const readRpmOstreeDeploymentsFn = options.readRpmOstreeDeploymentsFn ?? readRpmOstreeDeployments;
  const now = options.now ?? Date.now;
  const monotonicNow = options.monotonicNow ?? GLib.get_monotonic_time;
  const bootcRetryState = options.bootcRetryState ?? { requiresRoot: false, retryAt: 0 };
  const checkedAt = now();
  if (isCancelled(cancellable))
    throw createCancellationError();

  // Prefer the unprivileged read-only API. The presence of a bootc binary
  // does not imply that the logged-in user can query its status.
  try {
    const deployments = await readRpmOstreeDeploymentsFn(cancellable);
    if (isCancelled(cancellable))
      throw createCancellationError();
    const status = parseRpmOstreeJson(deployments);
    if (status !== "unknown")
      return { status, source: "rpm-ostree", checkedAt, details: rpmOstreeDetails(deployments) };
  } catch (error: unknown) {
    if (isCancelled(cancellable))
      throw error;
  }

  if (isCancelled(cancellable))
    throw createCancellationError();
  if (!bootcRetryState.requiresRoot && monotonicNow() >= bootcRetryState.retryAt
      && findProgramInPath("bootc")) {
    try {
      const stdout = await runProbeCommand(
        ["bootc", "status", "--json"],
        cancellable,
        runCommandOutputFn,
      );
      const json: unknown = JSON.parse(stdout);
      const status = parseBootcJson(json);
      if (status !== "unknown") {
        bootcRetryState.retryAt = 0;
        return { status, source: "bootc", checkedAt, details: bootcDetails(json) };
      }
      bootcRetryState.retryAt = monotonicNow() + BOOTC_RETRY_USEC;
    } catch (error: unknown) {
      if (isCancelled(cancellable))
        throw error;
      const message = errorMessage(error);
      if (message === "bootc requires root privileges") {
        // Expected unavailable capability in an unprivileged Shell session.
        bootcRetryState.requiresRoot = true;
      } else {
        bootcRetryState.retryAt = monotonicNow() + BOOTC_RETRY_USEC;
        console.warn(`[uupd-indicator] bootc status check failed: ${message}`);
      }
    }
  }

  return { status: "unknown", source: null, checkedAt };
}
