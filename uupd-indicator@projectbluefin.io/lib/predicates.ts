export function isServiceUpdating(serviceActiveState: string | null): boolean {
  return serviceActiveState === "active" || serviceActiveState === "activating";
}

export function isServiceFailed(serviceActiveState: string | null): boolean {
  return serviceActiveState === "failed";
}
