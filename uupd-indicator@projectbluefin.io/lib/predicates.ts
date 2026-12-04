export function isServiceUpdating(
  serviceActiveState: string | null,
  serviceSubState: string | null = null,
): boolean {
  if (serviceActiveState === "active")
    return true;
  if (serviceActiveState !== "activating")
    return false;

  return serviceSubState !== "auto-restart" && serviceSubState !== "auto-restart-queued";
}

export function isServiceActiveOrStarting(serviceActiveState: string | null): boolean {
  return serviceActiveState === "active" || serviceActiveState === "activating";
}

export function isServiceFailed(serviceActiveState: string | null): boolean {
  return serviceActiveState === "failed";
}
