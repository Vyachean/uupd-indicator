import GLib from "gi://GLib";

export function formatTimestamp(usec: number | null): string | null {
  if (!usec || usec <= 0 || !Number.isFinite(usec))
    return null;

  try {
    return GLib.DateTime.new_from_unix_local(Math.floor(usec / 1_000_000))
      .format("%Y-%m-%d %H:%M:%S");
  } catch {
    return null;
  }
}

export function formatElapsedDuration(usec: number | null, nowUsec = GLib.get_monotonic_time()): string | null {
  if (!usec || usec <= 0 || !Number.isFinite(usec))
    return null;

  if (!Number.isFinite(nowUsec) || usec > nowUsec)
    return null;
  const elapsedSeconds = Math.floor((nowUsec - usec) / 1_000_000);
  const hours = Math.floor(elapsedSeconds / 3600);
  const minutes = Math.floor((elapsedSeconds % 3600) / 60);
  const seconds = elapsedSeconds % 60;

  if (hours > 0)
    return `${hours}h ${minutes}m`;
  if (minutes > 0)
    return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}
