import GLib from "gi://GLib";

export function formatTimestamp(usec: number | null): string | null {
  if (!usec || usec <= 0)
    return null;

  try {
    return GLib.DateTime.new_from_unix_local(Math.floor(usec / 1_000_000))
      ?.format("%Y-%m-%d %H:%M:%S") ?? null;
  } catch {
    return null;
  }
}

export function formatElapsedDuration(usec: number | null): string | null {
  if (!usec || usec <= 0)
    return null;

  const nowUsec = GLib.DateTime.new_now_local().to_unix() * 1_000_000;
  const elapsedSeconds = Math.max(0, Math.floor((nowUsec - usec) / 1_000_000));
  const hours = Math.floor(elapsedSeconds / 3600);
  const minutes = Math.floor((elapsedSeconds % 3600) / 60);
  const seconds = elapsedSeconds % 60;

  if (hours > 0)
    return `${hours}h ${minutes}m`;
  if (minutes > 0)
    return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}
