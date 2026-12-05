import Gio from "gi://Gio";
import GLib from "gi://GLib";
import { checkStableRelease, parseReleaseResponse } from "../dist/uupd-indicator@vyachean.github.io/lib/releaseCheck.js";

const assert = (condition, message) => { if (!condition) throw new Error(message); };
const reply = (tag_name, overrides = {}) => JSON.stringify({ tag_name, draft: false, prerelease: false, ...overrides }) + "\n200";
assert(parseReleaseResponse(reply("v4"), 3).status === "available", "New stable version");
assert(parseReleaseResponse(reply("v3"), 3).status === "current", "Same version");
assert(parseReleaseResponse(reply("v3"), 4).status === "current", "Never suggest downgrade");
assert(parseReleaseResponse(reply("v4", {prerelease:true}), 3).status === "error", "Reject prereleases");
assert(parseReleaseResponse(reply("v4", {draft:true}), 3).status === "error", "Reject drafts");
assert(parseReleaseResponse(reply("v99999999999999999999"), 3).status === "error", "Reject excessive versions");
assert(parseReleaseResponse(reply("../v4"), 3).status === "error", "Reject malformed tags");
assert(parseReleaseResponse("{}\n404", 3).status === "unavailable", "No published stable release or unavailable");
assert(parseReleaseResponse("{}\n403", 3).status === "error", "Do not treat rate limit as up to date");
assert(parseReleaseResponse("not json\n200", 3).status === "error", "Reject malformed responses");
assert(parseReleaseResponse(reply("v4"), null).status === "error", "Unknown installed version");

/* Exercise the real process adapter with a local fake curl. No network. */
const directory = GLib.dir_make_tmp("uupd-release-check.XXXXXX");
const path = directory + "/curl";
const file = Gio.File.new_for_path(path);
const previousPath = GLib.getenv("PATH");
try {
  GLib.setenv("PATH", directory, true);
  assert((await checkStableRelease(4, new Gio.Cancellable())).status === "missing-curl", "Optional curl may be absent");
  GLib.file_set_contents(path, "#!/bin/sh\n[ \"$#\" = 14 ] || exit 2\n[ \"$1\" = -q ] && [ \"$3\" = --proto ] && [ \"$4\" = =https ] || exit 2\n[ \"${14}\" = https://api.github.com/repos/Vyachean/uupd-indicator/releases/latest ] || exit 2\nprintf '%s\\n%s' '{\"tag_name\":\"v5\",\"draft\":false,\"prerelease\":false}' 200\n");
  file.set_attribute_uint32("unix::mode", 0o700, Gio.FileQueryInfoFlags.NONE, null);
  const observed = await checkStableRelease(4, new Gio.Cancellable());
  assert(observed.status === "available" && observed.version === 5, "Real async command and fixed API target");
  const cancelled = new Gio.Cancellable();
  cancelled.cancel();
  assert((await checkStableRelease(4, cancelled)).status === "error", "Already cancelled lookup does not start");
} finally {
  if (previousPath === null) GLib.unsetenv("PATH");
  else GLib.setenv("PATH", previousPath, true);
  if (file.query_exists(null)) file.delete(null);
  Gio.File.new_for_path(directory).delete(null);
}
