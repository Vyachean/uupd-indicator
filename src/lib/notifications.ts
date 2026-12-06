import type Gio from "gi://Gio";
import type { IndicatorStateStore } from "./state.js";
import { NOTIFY_EVENTS_KEY, SHOW_REBOOT_REQUIRED_KEY, LAST_NOTIFIED_FAILURE_KEY, LAST_NOTIFIED_DEPLOYMENT_KEY } from "./settings.js";

type UpdateEvent = "failed" | "restart-required";

/** Event-driven; no timers. Persist identities, not notification history. */
export function connectUpdateNotifications(
  store: IndicatorStateStore,
  settings: Gio.Settings,
  notify: (event: UpdateEvent) => void,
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
    if (state.deploymentStatus === "clean" && settings.get_string(LAST_NOTIFIED_DEPLOYMENT_KEY))
      settings.set_string(LAST_NOTIFIED_DEPLOYMENT_KEY, "");
    if (!settings.get_boolean(NOTIFY_EVENTS_KEY))
      return;

    const exitedAt = state.serviceExecMainExitTimestamp;
    const failedAt = exitedAt !== null && exitedAt > 0 ? exitedAt : state.serviceInactiveEnterTimestamp;
    if (state.serviceActiveState === "failed" && failedAt !== null && failedAt > 0)
      once(LAST_NOTIFIED_FAILURE_KEY, String(failedAt), "failed");

    const pendingId = state.deploymentDetails.pendingId;
    if (settings.get_boolean(SHOW_REBOOT_REQUIRED_KEY) && state.deploymentStatus === "reboot-required" && pendingId) {
      const previous = settings.get_string(LAST_NOTIFIED_DEPLOYMENT_KEY);
      // Different identity namespaces cannot be compared. Do not repeat a pending episode solely on backend changes.
      if (!previous || previous.split(":")[0] === pendingId.split(":")[0])
        once(LAST_NOTIFIED_DEPLOYMENT_KEY, pendingId, "restart-required");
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
