import Gio from "gi://Gio";
import GLib from "gi://GLib";
import type { DeploymentSource, DeploymentStatus } from "./contracts.js";

export type { DeploymentSource, DeploymentStatus };

export interface DeploymentCheckResult {
  status: DeploymentStatus;
  source: DeploymentSource;
  checkedAt: number;
}

export type Cancellable = Gio.Cancellable;
type SubprocessLike = InstanceType<typeof Gio.Subprocess>;

type GLibRuntime = Pick<typeof GLib,
  "PRIORITY_DEFAULT" | "SOURCE_REMOVE" | "timeout_add" | "source_remove" | "find_program_in_path">;
type GioRuntime = Pick<typeof Gio, "SubprocessFlags" | "Cancellable" | "Subprocess">;

const COMMAND_TIMEOUT_MS = 10_000;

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
  {
    glib = GLib,
    gio = Gio,
    commandTimeoutMs = COMMAND_TIMEOUT_MS,
    subprocessFactory = (subprocessArgv: string[], flags: number): SubprocessLike =>
      gio.Subprocess.new(subprocessArgv, flags),
  }: {
    glib?: GLibRuntime;
    gio?: GioRuntime;
    commandTimeoutMs?: number;
    subprocessFactory?: (argv: string[], flags: number) => SubprocessLike;
  } = {},
): Promise<string> {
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
      gio.SubprocessFlags.STDOUT_PIPE | gio.SubprocessFlags.STDERR_SILENCE,
    );
    proc = subprocess;
    // Use the native callback API without modifying Gio.Subprocess.prototype.
    const stdout = await new Promise<string>((resolve, reject) => {
      subprocess.communicate_utf8_async(null, commandCancellable, (_source, result) => {
        try {
          const [success, output] = subprocess.communicate_utf8_finish(result);
          if (!success || typeof output !== "string")
            reject(new Error(`${argv[0]} did not return status output`));
          else
            resolve(output);
        } catch (error: unknown) {
          reject(error);
        }
      });
    });

    if (isCancelled(commandCancellable))
      throw createCancellationError();
    if (!subprocess.get_successful())
      throw new Error(`${argv[0]} failed`);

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

type RunCommandOutput = (argv: string[], cancellable: Cancellable) => Promise<string>;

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
  {
    findProgramInPath = GLib.find_program_in_path,
    runCommandOutputFn = runCommandOutput,
    now = Date.now,
  }: {
    findProgramInPath?: (command: string) => string | null;
    runCommandOutputFn?: RunCommandOutput;
    now?: () => number;
  } = {},
): Promise<DeploymentCheckResult> {
  const checkedAt = now();
  if (isCancelled(cancellable))
    throw createCancellationError();

  if (findProgramInPath("bootc")) {
    try {
      if (isCancelled(cancellable))
        throw createCancellationError();
      const stdout = await runProbeCommand(
        ["bootc", "status", "--json"],
        cancellable,
        runCommandOutputFn,
      );
      const status = parseBootcJson(JSON.parse(stdout) as unknown);
      if (status !== "unknown")
        return { status, source: "bootc", checkedAt };
    } catch (error: unknown) {
      if (isCancelled(cancellable))
        throw error;
      console.warn(`[uupd-indicator] bootc status check failed: ${errorMessage(error)}`);
    }
  }

  if (isCancelled(cancellable))
    throw createCancellationError();
  if (findProgramInPath("rpm-ostree")) {
    try {
      if (isCancelled(cancellable))
        throw createCancellationError();
      const stdout = await runProbeCommand(
        ["rpm-ostree", "status", "--json"],
        cancellable,
        runCommandOutputFn,
      );
      const status = parseRpmOstreeJson(JSON.parse(stdout) as unknown);
      if (status !== "unknown")
        return { status, source: "rpm-ostree", checkedAt };
    } catch (error: unknown) {
      if (isCancelled(cancellable))
        throw error;
      console.warn(`[uupd-indicator] rpm-ostree status check failed: ${errorMessage(error)}`);
    }
  }

  return { status: "unknown", source: null, checkedAt };
}
