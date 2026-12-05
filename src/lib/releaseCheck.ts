import Gio from "gi://Gio";
import GLib from "gi://GLib";

export const RELEASES_URL = "https://github.com/Vyachean/uupd-indicator/releases";
const LATEST_API = "https://api.github.com/repos/Vyachean/uupd-indicator/releases/latest";

export type ReleaseCheckResult =
  | { status: "available" | "current"; version: number }
  | { status: "unavailable" | "error" | "missing-curl" };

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

/** Only called from the preferences process after an explicit user action. */
export async function checkStableRelease(installed: unknown, cancellable: Gio.Cancellable): Promise<ReleaseCheckResult> {
  const curl = GLib.find_program_in_path("curl");
  if (!curl)
    return { status: "missing-curl" };
  if (cancellable.is_cancelled())
    return { status: "error" };
  try {
    // No shell, redirects, credentials, local OS details or automatic installation.
    const subprocess = Gio.Subprocess.new([curl, "-q", "--silent", "--proto", "=https",
      "--connect-timeout", "5", "--max-time", "10", "--max-filesize", "262144",
      "--write-out", "\\n%{http_code}", "--", LATEST_API],
      Gio.SubprocessFlags.STDOUT_PIPE);
    const cancelId = cancellable.connect(() => subprocess.force_exit());
    try {
      const response = await new Promise<string>((resolve, reject) => {
        subprocess.communicate_utf8_async(null, cancellable, (_source, result) => {
          try {
            const [success, output] = subprocess.communicate_utf8_finish(result);
            if (!success || !subprocess.get_successful() || typeof output !== "string")
              reject(new Error("Release lookup failed"));
            else
              resolve(output);
          } catch (error: unknown) {
            reject(error);
          }
        });
      });
      return parseReleaseResponse(response, installed);
    } finally {
      cancellable.disconnect(cancelId);
    }
  } catch {
    return { status: "error" };
  }
}
