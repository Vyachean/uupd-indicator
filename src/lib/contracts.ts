/** Shared domain values kept free of GNOME Shell and GI dependencies. */
export const VISIBILITY_MODE_AUTO = "auto" as const;
export const VISIBILITY_MODE_ALWAYS = "always" as const;

export type VisibilityMode = typeof VISIBILITY_MODE_AUTO | typeof VISIBILITY_MODE_ALWAYS;
export type DeploymentStatus = "unknown" | "clean" | "reboot-required";
export type DeploymentSource = "bootc" | "rpm-ostree" | null;
