import { assert, requireValue } from "./assert.js";
import Gio from "gi://Gio";
import { IndicatorStateStore } from "../src/lib/state.js";
import { connectUpdateNotifications } from "../src/lib/notifications.js";
import { SETTINGS_SCHEMA_ID, readLastSuccessfulRun, connectRunHistory } from "../src/lib/settings.js";
const source = Gio.SettingsSchemaSource.new_from_directory("dist/uupd-indicator@vyachean.github.io/schemas", null, false);
const settings = new Gio.Settings({ settings_schema: requireValue(source.lookup(SETTINGS_SCHEMA_ID, false), "Test schema must exist") });
const store = new IndicatorStateStore();
const events: Parameters<Parameters<typeof connectUpdateNotifications>[2]>[0][] = [];
let disconnect = connectUpdateNotifications(store, settings, event => { events.push(event); });
const pending = (id: string) => store.updateDeploymentStatus({status:"reboot-required", source:"rpm-ostree", checkedAt:Date.now(), details:{currentVersion:"45.1", pendingVersion:"45.2", pendingId:id}});
store.setSystemdState({serviceActiveState:"failed", serviceExecMainExitTimestamp:123});
pending("ostree:new");
assert(events.length === 0, "Notifications default off");
settings.set_boolean("notify-events", true);
assert(events.join(",") === "failed,restart-required", "Opt-in observes identified events");
pending("ostree:new");
store.updateDeploymentStatus({status:"unknown", source:null, checkedAt:null});
pending("ostree:new");
assert(events.length === 2, "Unknown or repeated snapshots must not duplicate notifications");
disconnect();
disconnect = connectUpdateNotifications(store, settings, event => { events.push(event); });
assert(events.length === 2, "Deduplicate across re-enable using settings");
store.setSystemdState({serviceActiveState:"failed", serviceExecMainExitTimestamp:124});
pending("ostree:next");
assert(events.length === 4, "A different failed run and deployment can notify");
settings.set_boolean("show-reboot-required", false);
pending("ostree:third");
assert(events.length === 4, "Restart preference suppresses notification");
settings.set_boolean("show-reboot-required", true);
assert(events.length === 5, "Re-enable restart notifications for an unseen pending deployment");
pending("image:incomparable");
assert(events.length === 5, "Incomparable identities must not duplicate a pending episode");
disconnect();
store.setSystemdState({serviceActiveState:"failed", serviceExecMainExitTimestamp:125});
assert(events.length === 5, "Teardown disconnects subscriptions");

const retained = new IndicatorStateStore();
const stopHistory = connectRunHistory(retained, settings);
retained.setSystemdState({ serviceActiveState:"inactive", serviceResult:"success",serviceExecMainStatus:0,serviceExecMainExitTimestamp:456 });
retained.setSystemdState({serviceActiveState:"failed",serviceExecMainExitTimestamp:789});
stopHistory();
assert(readLastSuccessfulRun(settings) === 456, "Persist last confirmed successful run");

const errors = new IndicatorStateStore();
const observation = { observed: false };
const stopError = connectUpdateNotifications(errors, settings, () => { throw new Error("test notification failure"); });
const stopObservation = errors.subscribe(() => { observation.observed = true; });
errors.setSystemdState({serviceActiveState:"failed", serviceExecMainExitTimestamp:99999});
assert(observation.observed && errors.getState().serviceActiveState === "failed", "Notification failure must not interrupt other state subscribers");
stopError();
stopObservation();

// Isolated deterministic boot contexts: missing identity, missed clean,
 // legacy migration, late identity enrichment, and retry after dispatch error.
settings.reset("last-notified-deployment");
settings.reset("last-notified-deployment-context");
const episodes = new IndicatorStateStore();
const observed: string[] = [];
const observe = (id: string | null) => episodes.updateDeploymentStatus({
  status: "reboot-required", source: "rpm-ostree", checkedAt: Date.now(),
  details: {currentVersion: "45.1", pendingVersion: "45.2", pendingId: id},
});
let stop = connectUpdateNotifications(episodes, settings, event => { observed.push(event); }, "boot-a");
observe(null);
assert(observed.length === 1, "Confirmed unidentified episode must notify");
episodes.updateDeploymentStatus({status:"unknown",source:null,checkedAt:null});
observe(null);
observe("ostree:first");
assert(observed.length === 1, "Unknown state and identity enrichment must not duplicate an episode");
observe("ostree:second");
assert(observed.length === 2, "A different comparable pending identity must notify");
observe("image:second");
assert(observed.length === 2, "Incomparable identity on the same boot is ambiguous");
stop();
episodes.updateDeploymentStatus({status:"unknown",source:null,checkedAt:null});
stop = connectUpdateNotifications(episodes, settings, event => { observed.push(event); }, "boot-b");
observe("image:third");
assert(observed.length === 3, "Incomparable pending identity after a missed clean and new boot must notify");
stop();
stop = connectUpdateNotifications(episodes, settings, event => { observed.push(event); }, "boot-b");
observe(null);
assert(observed.length === 3, "Re-enable and lost identity must not duplicate");
stop();
episodes.updateDeploymentStatus({status:"unknown",source:null,checkedAt:null});
stop = connectUpdateNotifications(episodes, settings, event => { observed.push(event); }, "boot-c");
observe("image:third");
assert(observed.length === 3, "Exact identity stays deduplicated across a new boot");
episodes.updateDeploymentStatus({status:"clean",source:"rpm-ostree",checkedAt:1});
observe(null);
assert(observed.length === 4, "Confirmed clean ends an unidentified episode");
stop();
settings.set_string("last-notified-deployment", "ostree:legacy");
settings.reset("last-notified-deployment-context");
episodes.updateDeploymentStatus({status:"unknown",source:null,checkedAt:null});
stop = connectUpdateNotifications(episodes, settings, event => { observed.push(event); }, "boot-c");
observe("image:legacy");
assert(observed.length === 4, "Legacy incomparable identity adopts current boot without guessing");
stop();
episodes.updateDeploymentStatus({status:"unknown",source:null,checkedAt:null});
stop = connectUpdateNotifications(episodes, settings, event => { observed.push(event); }, "boot-d");
observe("image:new");
assert(observed.length === 5, "Migrated identity cannot suppress future boots indefinitely");
stop();

settings.reset("last-notified-deployment");
settings.reset("last-notified-deployment-context");
episodes.updateDeploymentStatus({status:"unknown",source:null,checkedAt:null});
let attempts = 0;
stop = connectUpdateNotifications(episodes, settings, () => {
  attempts++;
  if (attempts === 1)
    throw new Error("test dispatch failure");
}, "boot-d");
observe(null);
assert(settings.get_string("last-notified-deployment") === "", "Failed restart dispatch must not persist an identity");
episodes.updateDeploymentStatus({status:"unknown",source:null,checkedAt:null});
observe(null);
assert(attempts === 2 && settings.get_string("last-notified-deployment") !== "", "Failed dispatch remains eligible for retry");
stop();

settings.reset("last-notified-deployment");
settings.reset("last-notified-deployment-context");
episodes.updateDeploymentStatus({status:"unknown",source:null,checkedAt:null});
stop = connectUpdateNotifications(episodes, settings, event => { observed.push(event); }, null);
episodes.updateDeploymentStatus({status:"reboot-required",source:"rpm-ostree",checkedAt:1,
  details:{currentVersion:null,pendingVersion:null,pendingId:"ostree:pending-a",bootedId:"ostree:booted-a"}});
episodes.updateDeploymentStatus({status:"reboot-required",source:"bootc",checkedAt:2,
  details:{currentVersion:null,pendingVersion:null,pendingId:"image:pending-b",bootedId:"ostree:booted-b"}});
assert(observed.length === 7, "Comparable changed booted deployment permits a new ambiguous episode without kernel boot ID");
stop();
