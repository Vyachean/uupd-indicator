import Gio from "gi://Gio";
import GLib from "gi://GLib";
import type { DeploymentSource, DeploymentStatus } from "./contracts.js";

Gio._promisify(Gio.Subprocess.prototype, "communicate_utf8_async", "communicate_utf8_finish");

export type { DeploymentSource, DeploymentStatus };

export interface DeploymentCheckResult {
  status: DeploymentStatus;
  source: DeploymentSource;
  checkedAt: number;
}

export interface Cancellable {
  cancel(): void;
  connect(callback: () => void): number;
  disconnect(id: number): void;
  is_cancelled(): boolean;
}

interface SubprocessLike {
  communicate_utf8_async(stdin: null, cancellable: Cancellable): Promise<[string | null, string | null]>;
  get_successful(): boolean;
  get_exit_status(): number;
  force_exit(): void;
}

interface GLibRuntime {
  readonly PRIORITY_DEFAULT: number;
  readonly SOURCE_REMOVE: boolean;
  timeout_add(priority: number, timeoutMs: number, callback: () => boolean): number;
  source_remove(id: number): boolean;
  find_program_in_path(program: string): string | null;
}

interface GioRuntime {
  readonly SubprocessFlags: { readonly STDOUT_PIPE: number; readonly STDERR_SILENCE: number };
  readonly Cancellable: new () => Cancellable;
  readonly Subprocess: { readonly new: (argv: string[], flags: number) => SubprocessLike };
}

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
    glib = GLib as GLibRuntime,
    gio = Gio as GioRuntime,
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
  let timeoutId = glib.timeout_add(glib.PRIORITY_DEFAULT, commandTimeoutMs, () => {
    commandCancellable.cancel();
    timeoutId = 0;
    return glib.SOURCE_REMOVE;
  });
  const cancelSignalId = commandCancellable.connect(() => {
    proc?.force_exit();
  });

  try {
    proc = subprocessFactory(
      argv,
      gio.SubprocessFlags.STDOUT_PIPE | gio.SubprocessFlags.STDERR_SILENCE,
    );
    const [stdout] = await proc.communicate_utf8_async(null, commandCancellable);

    if (!proc.get_successful())
      throw new Error(`${argv[0]} exited with status ${proc.get_exit_status()}`);

    return stdout ?? "";
  } catch (error: unknown) {
    if (commandCancellable.is_cancelled())
      proc?.force_exit();
    throw error;
  } finally {
    commandCancellable.disconnect(cancelSignalId);
    if (timeoutId > 0) {
      glib.source_remove(timeoutId);
      timeoutId = 0;
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseBootcJson(json: unknown): DeploymentStatus {
  if (!isRecord(json) || !isRecord(json.status) || !("staged" in json.status))
    return "unknown";

  return json.status.staged !== null && json.status.staged !== undefined
    ? "reboot-required"
    : "clean";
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

export async function checkDeploymentStatus(
  cancellable: Cancellable | null = null,
  {
    findProgramInPath = GLib.find_program_in_path,
    runCommandOutputFn = runCommandOutput,
    now = Date.now,
  }: {
    findProgramInPath?: (command: string) => string | null;
    runCommandOutputFn?: (argv: string[], cancellable: Cancellable | null) => Promise<string>;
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
      const stdout = await runCommandOutputFn(["bootc", "status", "--json"], cancellable);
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
      const stdout = await runCommandOutputFn(["rpm-ostree", "status", "--json"], cancellable);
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
