import Gio from "gi://Gio";
import {
  getVisibilityMode, getShowRebootRequired, SETTINGS_SCHEMA_ID,
  VISIBILITY_MODE_KEY, SHOW_REBOOT_REQUIRED_KEY,
} from "../dist/uupd-indicator@vyachean.github.io/lib/settings.js";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}
const source = Gio.SettingsSchemaSource.new_from_directory(
  "dist/uupd-indicator@vyachean.github.io/schemas", null, false);
const schema = source.lookup(SETTINGS_SCHEMA_ID, false);
const settings = new Gio.Settings({ settings_schema: schema });
const another = new Gio.Settings({ settings_schema: schema });
settings.reset(VISIBILITY_MODE_KEY);
settings.reset(SHOW_REBOOT_REQUIRED_KEY);
assert(getVisibilityMode(settings) === "auto", "schema defaults to Auto");
assert(getShowRebootRequired(settings) === true, "schema defaults to restart notices enabled");
assert(getVisibilityMode(null) === "auto" && getShowRebootRequired(null), "construction defaults");
let visibilityChanges = 0;
let restartChanges = 0;
const visibilityId = settings.connect("changed::visibility-mode", () => visibilityChanges++);
const restartId = settings.connect("changed::show-reboot-required", () => restartChanges++);
another.set_string(VISIBILITY_MODE_KEY, "always");
another.set_boolean(SHOW_REBOOT_REQUIRED_KEY, false);
assert(getVisibilityMode(settings) === "always", "real settings share visibility preference");
assert(!getShowRebootRequired(settings), "real settings share restart preference");
assert(visibilityChanges === 1 && restartChanges === 1, "native change notifications must be isolated");
settings.disconnect(visibilityId);
settings.disconnect(restartId);
another.reset(VISIBILITY_MODE_KEY);
another.reset(SHOW_REBOOT_REQUIRED_KEY);
assert(visibilityChanges === 1 && restartChanges === 1, "disconnect stops notifications");
