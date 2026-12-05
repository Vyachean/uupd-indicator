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
    if (settings.set_string(key, identity))
      notify(event);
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
    if (settings.get_boolean(SHOW_REBOOT_REQUIRED_KEY) && state.deploymentStatus === "reboot-required" && pendingId)
      once(LAST_NOTIFIED_DEPLOYMENT_KEY, pendingId, "restart-required");
  }

  const unsubscribe = store.subscribe(update);
  const changed = settings.connect(`changed::${NOTIFY_EVENTS_KEY}`, update);
  update();
  return () => {
    unsubscribe();
    settings.disconnect(changed);
  };
}
