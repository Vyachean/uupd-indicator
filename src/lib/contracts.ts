/** Shared domain values kept free of GNOME Shell and GI dependencies. */
export const VISIBILITY_MODE_AUTO = "auto" as const;
export const VISIBILITY_MODE_ALWAYS = "always" as const;

export type VisibilityMode = typeof VISIBILITY_MODE_AUTO | typeof VISIBILITY_MODE_ALWAYS;
export type DeploymentStatus = "unknown" | "clean" | "reboot-required";
export type DeploymentSource = "bootc" | "rpm-ostree" | null;

/** Optional facts from the same deployment observation; never inferred from image names. */
export interface DeploymentDetails {
  currentVersion: string | null;
  pendingVersion: string | null;
  pendingId: string | null;
  bootedId?: string | null;
}
