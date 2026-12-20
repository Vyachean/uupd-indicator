import type Gio from "gi://Gio";
import GLib from "gi://GLib";
import type { IndicatorStateStore } from "./state.js";
import { NOTIFY_EVENTS_KEY, SHOW_REBOOT_REQUIRED_KEY, LAST_NOTIFIED_FAILURE_KEY, LAST_NOTIFIED_DEPLOYMENT_KEY, LAST_NOTIFIED_DEPLOYMENT_CONTEXT_KEY } from "./settings.js";

type UpdateEvent = "failed" | "restart-required";

const EPISODE = "episode:unidentified";

/** One tiny local read per enable; never poll or start a subprocess. */
function readBootId(): string | null {
  try {
    // This is a bounded read of one small kernel procfs value, performed once
    // per enable. Keeping it synchronous avoids a new async lifecycle path.
    const [ok, bytes] = GLib.file_get_contents("/proc/sys/kernel/random/boot_id");
    const id = new TextDecoder().decode(bytes).trim();
    return ok && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

function comparable(a: string, b: string): boolean {
  return a !== EPISODE && b !== EPISODE && a.split(":")[0] === b.split(":")[0];
}

/** Event-driven; no timers. Persist identities, not notification history. */
export function connectUpdateNotifications(
  store: IndicatorStateStore,
  settings: Gio.Settings,
  notify: (event: UpdateEvent) => void,
  bootId: string | null = readBootId(),
): () => void {
  function once(key: string, identity: string, event: UpdateEvent): void {
    if (settings.get_string(key) === identity)
      return;
    try {
      notify(event);
      settings.set_string(key, identity);
    } catch (error: unknown) {
      console.warn(`[uupd-indicator] notification failed: ${String(error)}`);
    }
  }

  function update(): void {
    const state = store.getState();
    if (state.deploymentStatus === "clean") {
      if (settings.get_string(LAST_NOTIFIED_DEPLOYMENT_KEY))
        settings.set_string(LAST_NOTIFIED_DEPLOYMENT_KEY, "");
      if (settings.get_string(LAST_NOTIFIED_DEPLOYMENT_CONTEXT_KEY))
        settings.set_string(LAST_NOTIFIED_DEPLOYMENT_CONTEXT_KEY, "");
    }
    if (!settings.get_boolean(NOTIFY_EVENTS_KEY))
      return;

    const exitedAt = state.serviceExecMainExitTimestamp;
    const failedAt = exitedAt !== null && exitedAt > 0 ? exitedAt : state.serviceInactiveEnterTimestamp;
    if (state.serviceActiveState === "failed" && failedAt !== null && failedAt > 0)
      once(LAST_NOTIFIED_FAILURE_KEY, String(failedAt), "failed");

    if (!settings.get_boolean(SHOW_REBOOT_REQUIRED_KEY) || state.deploymentStatus !== "reboot-required")
      return;

    const pending = state.deploymentDetails.pendingId ?? EPISODE;
    const previous = settings.get_string(LAST_NOTIFIED_DEPLOYMENT_KEY);
    // Bind the boot context to the legacy identity so downgrades or manual
    // changes to the old key cannot make unrelated context authoritative.
    const [recordedIdentity, recordedBoot, recordedBooted] = settings.get_string(LAST_NOTIFIED_DEPLOYMENT_CONTEXT_KEY).split("\n");
    const booted = state.deploymentDetails.bootedId ?? null;
    const sameRecord = recordedIdentity === previous;
    const bootChanged = sameRecord && Boolean(recordedBoot)
      && bootId !== null && recordedBoot !== bootId;
    const bootedChanged = sameRecord && Boolean(recordedBooted) && booted !== null
      && comparable(recordedBooted ?? "", booted) && recordedBooted !== booted;

    const remember = (identity: string): void => {
      const context = [identity, bootId ?? (sameRecord ? recordedBoot : "") ?? "",
        booted ?? (sameRecord && !bootChanged ? recordedBooted : "") ?? ""].join("\n");
      if (settings.get_string(LAST_NOTIFIED_DEPLOYMENT_KEY) !== identity)
        settings.set_string(LAST_NOTIFIED_DEPLOYMENT_KEY, identity);
      if (settings.get_string(LAST_NOTIFIED_DEPLOYMENT_CONTEXT_KEY) !== context)
        settings.set_string(LAST_NOTIFIED_DEPLOYMENT_CONTEXT_KEY, context);
    };

    if (previous === pending && pending !== EPISODE) {
      // An exact known identity is still the same pending deployment.
      remember(previous);
      return;
    }

    if (previous && !bootChanged && !bootedChanged && !comparable(previous, pending)) {
      // Within a boot, ambiguity is not evidence of a second deployment.
      // Enrich an unidentified episode when a stable identity becomes known.
      // Legacy records without boot context conservatively adopt this boot.
      remember(previous === EPISODE ? pending : previous);
      return;
    }

    try {
      notify("restart-required");
      remember(pending);
    } catch (error: unknown) {
      console.warn(`[uupd-indicator] notification failed: ${String(error)}`);
    }
  }

  const unsubscribe = store.subscribe(update);
  const changed = settings.connect(`changed::${NOTIFY_EVENTS_KEY}`, update);
  const rebootChanged = settings.connect(`changed::${SHOW_REBOOT_REQUIRED_KEY}`, update);
  update();
  return () => {
    unsubscribe();
    settings.disconnect(changed);
    settings.disconnect(rebootChanged);
  };
}
