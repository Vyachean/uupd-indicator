import { assert, requireValue } from "./assert.js";
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import Soup from "gi://Soup?version=3.0";
import { checkStableRelease, parseReleaseResponse } from "../src/prefs/releaseCheck.js";

const reply = (tag_name: string, overrides: { draft?: boolean; prerelease?: boolean } = {}) => JSON.stringify({ tag_name, draft: false, prerelease: false, ...overrides }) + "\n200";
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


/* Real Soup transport with a local server. No external network access. */
const server = new Soup.Server();
let redirectTargetRequests = 0;
server.add_handler(null, (_server, message, path) => {
  if (path === "/redirect") {
    message.set_redirect(302, "/target");
    return;
  }
  if (path === "/target") redirectTargetRequests++;
  if (path === "/slow") {
    message.pause();
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 200, () => {
      message.set_status(200, null);
      message.unpause();
      return GLib.SOURCE_REMOVE;
    });
    return;
  }
  message.set_status(path === "/missing" ? 404 : 200, null);
  const body = path === "/oversize" ? "x".repeat(262145) : '{"tag_name":"v5","draft":false,"prerelease":false}';
  message.set_response("application/json", Soup.MemoryUse.COPY, new TextEncoder().encode(body));
});
server.listen_local(0, Soup.ServerListenOptions.IPV4_ONLY);
const base = requireValue(server.get_uris()[0], "Local Soup server must expose a URI").to_string().replace(/\/$/, "");
const request = (path: string) => checkStableRelease(4, new Gio.Cancellable(), base + path);
try {
  const observed = await request("/ok");
  assert(observed.status === "available" && observed.version === 5, "Real Soup async transport");
  assert((await request("/missing")).status === "unavailable", "Handle missing releases");
  assert((await request("/oversize")).status === "error", "Enforce maximum response size");
  assert((await request("/redirect")).status === "error" && redirectTargetRequests === 0, "Do not follow redirects");
  const cancellable = new Gio.Cancellable();
  const pending = checkStableRelease(4, cancellable, base + "/slow");
  GLib.timeout_add(GLib.PRIORITY_DEFAULT, 50, () => {
    cancellable.cancel();
    return GLib.SOURCE_REMOVE;
  });
  assert((await pending).status === "error", "Cancel an in-flight request");
  await new Promise<void>(resolve => { setTimeout(resolve, 250); });
} finally {
  server.disconnect();
}
