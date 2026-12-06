import Gio from "gi://Gio";
import GLib from "gi://GLib";

export const RELEASES_URL = "https://github.com/Vyachean/uupd-indicator/releases";
const LATEST_API = "https://api.github.com/repos/Vyachean/uupd-indicator/releases/latest";

export type ReleaseCheckResult =
  | { status: "available" | "current"; version: number }
  | { status: "unavailable" | "error" | "unavailable-http" };

/** Parse only a published stable numeric release. Never trust a returned URL. */
export function parseReleaseResponse(response: string, installed: unknown): ReleaseCheckResult {
  if (typeof installed !== "number" || !Number.isSafeInteger(installed) || installed < 1)
    return { status: "error" };
  const separator = response.lastIndexOf("\n");
  if (separator < 0)
    return { status: "error" };
  const code = response.slice(separator + 1).trim();
  if (code === "404")
    return { status: "unavailable" };
  if (code !== "200")
    return { status: "error" };
  try {
    const json: unknown = JSON.parse(response.slice(0, separator));
    if (typeof json !== "object" || json === null || !("tag_name" in json)
        || !("draft" in json) || !("prerelease" in json) || json.draft !== false || json.prerelease !== false
        || typeof json.tag_name !== "string" || !/^v[1-9][0-9]*$/.test(json.tag_name))
      return { status: "error" };
    const version = Number(json.tag_name.slice(1));
    if (!Number.isSafeInteger(version) || version > 2147483647)
      return { status: "error" };
    return { status: version > installed ? "available" : "current", version };
  } catch {
    return { status: "error" };
  }
}

const MAX_RESPONSE_BYTES = 262144;

/** The request runs in the preferences process, never in GNOME Shell.
 *  The URL override is used only by local transport tests.
 */
export async function checkStableRelease(
  installed: unknown,
  cancellable: Gio.Cancellable,
  url = LATEST_API,
): Promise<ReleaseCheckResult> {
  if (cancellable.is_cancelled())
    return { status: "error" };

  // Optional on non-Fedora systems: do not break the preferences window if missing.
  let Soup: typeof import("gi://Soup?version=3.0").default;
  try {
    Soup = (await import("gi://Soup?version=3.0")).default;
  } catch {
    return { status: "unavailable-http" };
  }
  if (cancellable.is_cancelled())
    return { status: "error" };

  const request = new Gio.Cancellable();
  const cancelId = cancellable.connect(() => request.cancel());
  let timeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 10, () => {
    timeoutId = 0;
    request.cancel();
    return GLib.SOURCE_REMOVE;
  });
  const session = new Soup.Session({ timeout: 10, user_agent: "uupd-indicator" });
  let stream: Gio.InputStream | null = null;
  try {
    const message = Soup.Message.new("GET", url);
    message.set_flags(Soup.MessageFlags.NO_REDIRECT);
    message.get_request_headers().replace("Accept", "application/vnd.github+json");

    stream = await new Promise<Gio.InputStream>((resolve, reject) => {
      session.send_async(message, GLib.PRIORITY_DEFAULT, request, (_source, result) => {
        try { resolve(session.send_finish(result)); } catch (error: unknown) { reject(error); }
      });
    });
    const code = message.get_status();
    if (code !== Soup.Status.OK)
      return parseReleaseResponse("\n" + String(code), installed);

    const input = stream;
    const buffer = new Uint8Array(MAX_RESPONSE_BYTES + 1);
    let length = 0;
    while (length < buffer.length) {
      // Reads on one GInputStream must be sequential; parallel operations fail with G_IO_ERROR_PENDING.
      // oxlint-disable-next-line eslint/no-await-in-loop
      const bytes = await new Promise<GLib.Bytes>((resolve, reject) => {
        input.read_bytes_async(Math.min(16384, buffer.length - length),
          GLib.PRIORITY_DEFAULT, request, (_source, result) => {
            try { resolve(input.read_bytes_finish(result)); } catch (error: unknown) { reject(error); }
          });
      });
      const chunk = bytes.get_data();
      if (!chunk || chunk.length === 0)
        break;
      buffer.set(chunk, length);
      length += chunk.length;
    }
    if (request.is_cancelled() || length > MAX_RESPONSE_BYTES)
      return { status: "error" };
    return parseReleaseResponse(new TextDecoder().decode(buffer.subarray(0, length)) + "\n200", installed);
  } catch {
    return { status: "error" };
  } finally {
    if (timeoutId)
      GLib.source_remove(timeoutId);
    cancellable.disconnect(cancelId);
    session.abort();
    if (stream) {
      const input = stream;
      input.close_async(GLib.PRIORITY_DEFAULT, null, (_source, result) => {
        try { input.close_finish(result); } catch { /* already closed */ }
      });
    }
  }
}
