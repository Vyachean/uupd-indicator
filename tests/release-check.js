import { parseReleaseResponse } from "../dist/uupd-indicator@vyachean.github.io/lib/releaseCheck.js";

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
