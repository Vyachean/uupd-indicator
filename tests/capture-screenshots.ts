import GLib from "gi://GLib";
import Gio from "gi://Gio";
import Meta from "gi://Meta";
import St from "gi://St";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as Scripting from "resource:///org/gnome/shell/ui/scripting.js";
import { assert, requireValue } from "./assert.js";
import {
  activateMenuAction, captureActorPng, captureRegionPng, captureWindowPng, currentExtension, currentIndicator,
  disableExtension, getRow, indicatorActor, markSmokeCompleted, panelClockLabel, smokeCheckpoint, UUID, waitForIndicatorPresence,
} from "./shell-test-boundary.js";
import type { CaptureActor } from "./shell-test-boundary.js";

const title = "Uupd Activity Indicator";
const output = requireValue(GLib.getenv("SCREENSHOT_CAPTURE_DIR"), "SCREENSHOT_CAPTURE_DIR is required");
const out = (name: string) => GLib.build_filenamev([output, name]);
// Systemd wall-clock timestamps are microseconds; deployment checkedAt follows
// Date.now() and is milliseconds. Keep both dates fixed for repeatable captures.
const fixtureLastRunAt = 1_797_586_200_000_000; // 2026-12-18 09:30:00 UTC
const fixtureDeploymentCheckedAt = 1_797_588_000_000; // 2026-12-18 10:00:00 UTC
type Mode = "running" | "restart" | "failed" | "idle";

function snapshot(serviceActiveState: string, deployment: "clean" | "reboot-required") {
  const extension = requireValue(currentExtension(), "Extension unavailable");
  const state = requireValue(extension._state, "State store unavailable");
  state.setSystemdState({
    timerActiveState: "active", timerUnitFileState: "enabled", serviceActiveState,
    serviceSubState: serviceActiveState === "active" ? "running" : serviceActiveState,
    serviceResult: serviceActiveState === "failed" ? "exit-code" : "success",
    serviceExecMainStatus: serviceActiveState === "failed" ? 1 : 0,
    serviceInactiveExitTimestampMonotonic: serviceActiveState === "active" ? GLib.get_monotonic_time() - 600000000 : null,
    serviceInactiveEnterTimestamp: serviceActiveState === "failed" ? fixtureLastRunAt : null,
  });
  state.updateDeploymentStatus({
    status: deployment, source: deployment === "clean" ? null : "rpm-ostree", checkedAt: fixtureDeploymentCheckedAt,
    ...(deployment === "reboot-required" ? { details: { currentVersion: "45.1", pendingVersion: "45.2", pendingId: "demo" } } : {}),
  });
}

const expectedRows: Record<Mode, string[]> = {
  // Elapsed is intentionally optional: the production row is populated on the
  // first one-second timer tick after the menu opens. Capture immediately and
  // assert the stable rows that are present as soon as the popup maps.
  running: ["status", "automaticUpdates"],
  restart: ["status", "source", "lastChecked", "currentVersion", "pendingVersion"],
  failed: ["state", "serviceResult", "exitStatus", "lastRun"],
  idle: ["status", "automaticUpdates"],
};
const expectedIcons: Record<Mode, string> = {
  running: "folder-download-symbolic", restart: "system-reboot-symbolic",
  failed: "dialog-warning-symbolic", idle: "view-refresh-symbolic",
};

function assertScenario(mode: Mode, popup = false) {
  const indicator = requireValue(currentIndicator(), "Indicator unavailable");
  const state = requireValue(currentExtension()?._state, "State store unavailable").getState();
  const visibleRows = Object.entries(indicator._rows)
    .filter(([, row]) => row?.item.visible).map(([name]) => name).toSorted();
  assert(indicator._icon.icon_name === expectedIcons[mode], `Expected ${mode} icon ${expectedIcons[mode]}, got ${indicator._icon.icon_name}`);
  assert(indicator.visible, `Expected ${mode} indicator to be visible`);
  if (mode === "running") assert(state.serviceActiveState === "active", "Expected active service state");
  if (mode === "restart") assert(state.deploymentStatus === "reboot-required", "Expected restart-required deployment");
  if (mode === "failed") assert(state.serviceActiveState === "failed", "Expected failed service state");
  if (popup) {
    assert(indicator.menu.isOpen, "Expected popup menu to be open");
    assert(JSON.stringify(visibleRows) === JSON.stringify(expectedRows[mode].toSorted()),
      `Unexpected ${mode} popup rows: ${visibleRows.join(", ")}`);
    for (const name of expectedRows[mode]) {
      const row = getRow(indicator, name);
      assert(row.label.text.length > 0, `Expected a label for popup row ${name}`);
      if (name !== "lastRun") assert(row.value.text.length > 0, `Expected a value for popup row ${name}`);
      if (mode === "restart" && name === "lastChecked")
        assert(row.value.text === "2026-12-18 10:00:00", `Unexpected rendered last checked date: ${row.value.text}`);
    }
  }
  return indicator;
}

async function settleCleanDesktop(window?: Meta.Window) {
  Main.overview.hide();

  // Test-tool startup can leave a desktop notification queued or visible over
  // the application. Destroy both the active banner and queued notifications
  // through their sources so another banner cannot slide in during capture.
  for (const source of Main.messageTray.getSources()) {
    for (const notification of source.notifications.slice()) notification.destroy();
  }

  let previous = "";
  let stableFrames = 0;
  for (let attempt = 0; attempt < 40; attempt++) {
    await Scripting.sleep(100);
    // Some session fixtures post a notification shortly after Shell startup.
    // Clear newly queued notifications as well as the active banner until the
    // desktop has stayed free of Shell overlays for several frames.
    for (const source of Main.messageTray.getSources()) {
      for (const notification of source.notifications.slice()) notification.destroy();
    }
    const rect = window?.get_frame_rect();
    const actor = window
      ? global.get_window_actors().find(candidate => candidate.meta_window === window)
      : null;
    const current = window && rect
      ? `${rect.x},${rect.y},${rect.width},${rect.height}`
      : `${global.stage.width},${global.stage.height}`;
    const windowSettled = !window || Boolean(actor?.mapped && actor.visible && rect
      && rect.width > 0 && rect.height > 0);
    const settled = windowSettled && !Main.overview.visible && !Main.messageTray.visible;
    stableFrames = settled && current === previous ? stableFrames + 1 : 0;
    previous = current;
    if (stableFrames >= 3) return rect ?? null;
  }
  throw new Error("Desktop, preferences window, or Shell overlays did not settle before capture");
}

async function shot(name: string, actor: CaptureActor, minimum: { width: number; height: number }) {
  await Scripting.sleep(100);
  const actual = await captureActorPng(actor, out(name));
  assert(actual.width >= minimum.width && actual.height >= minimum.height,
    `${name} bounds too small: ${actual.width}x${actual.height}`);
  GLib.file_set_contents(out(name.replace(/\.png$/, ".json")), JSON.stringify(actual));
  smokeCheckpoint(`Captured ${name} (${actual.width}x${actual.height})`);
}

async function contextualShot(name: string, bounds: { x: number; y: number; width: number; height: number }) {
  await settleCleanDesktop();
  await Scripting.sleep(100);
  // GNOME 51 binds this test-only label to the live wall clock. Set and check
  // its rendered value immediately before capturing the contextual desktop.
  const clock = panelClockLabel();
  clock.set_text("10:00");
  assert(clock.text === "10:00", `Panel clock rendered unexpected text: ${clock.text}`);
  const actual = await captureRegionPng(bounds, out(name));
  GLib.file_set_contents(out(name.replace(/\.png$/, ".json")), JSON.stringify(actual));
  smokeCheckpoint(`Captured ${name} (${actual.width}x${actual.height})`);
}

function actorBounds(actor: CaptureActor) {
  const [x, y] = actor.get_transformed_position();
  const [width, height] = actor.get_transformed_size();
  return { x, y, width, height };
}

export async function run() {
  smokeCheckpoint("Starting rendered screenshot capture");
  await waitForIndicatorPresence(true);
  const extension = requireValue(currentExtension(), "Extension unavailable");
  const settings = requireValue(extension._settings, "Settings unavailable");
  // gnome-shell-test-tool enables animations regardless of the desktop setting.
  // Request disabled animations and record the effective Shell value. The repeat
  // run's decoded-pixel comparison rejects captures that remain visibly unstable.
  Gio.Settings.new("org.gnome.desktop.interface").set_boolean("enable-animations", false);
  smokeCheckpoint(`Requested animations off; Shell reports ${St.Settings.get().enable_animations ? "on" : "off"}`);
  settings.set_boolean("notify-events", false);
  settings.set_boolean("show-reboot-required", true);
  settings.set_string("visibility-mode", "auto");

  snapshot("active", "clean");
  const indicator = assertScenario("running");
  await shot("running-indicator.png", indicatorActor(indicator), { width: 20, height: 20 });
  // Show the complete panel and a restrained desktop strip below it.
  await contextualShot("doc-indicator.png", { x: 0, y: 0, width: global.stage.width, height: Math.min(150, global.stage.height) });
  indicator.menu.open();
  assertScenario("running", true);
  const popupActor = indicator.menu.actor;
  await shot("running-popup.png", popupActor, { width: 200, height: 120 });
  const runningPopup = actorBounds(popupActor);
  const popupContextWidth = Math.min(global.stage.width, runningPopup.width + 240);
  await contextualShot("doc-popup.png", {
    x: Math.max(0, Math.min(global.stage.width - popupContextWidth, runningPopup.x + runningPopup.width / 2 - popupContextWidth / 2)),
    y: 0, width: popupContextWidth, height: Math.min(global.stage.height, runningPopup.y + runningPopup.height + 100),
  });
  indicator.menu.close();

  snapshot("inactive", "reboot-required");
  assertScenario("restart");
  await shot("restart-required-indicator.png", indicatorActor(indicator), { width: 20, height: 20 });
  await contextualShot("doc-restart-indicator.png", { x: 0, y: 0, width: global.stage.width, height: Math.min(150, global.stage.height) });
  indicator.menu.open();
  assertScenario("restart", true);
  await shot("restart-required-popup.png", popupActor, { width: 200, height: 120 });
  const restartPopup = actorBounds(popupActor);
  // Give the panel clock extra room on the left of this right-aligned popup.
  const restartContextWidth = Math.min(global.stage.width, restartPopup.width + 360);
  await contextualShot("doc-restart-popup.png", {
    x: Math.max(0, Math.min(global.stage.width - restartContextWidth, restartPopup.x + restartPopup.width / 2 - restartContextWidth / 2)),
    y: 0, width: restartContextWidth, height: Math.min(global.stage.height, restartPopup.y + restartPopup.height + 100),
  });
  indicator.menu.close();

  snapshot("failed", "clean");
  indicator.menu.open();
  assertScenario("failed", true);
  await shot("failed-popup.png", popupActor, { width: 200, height: 120 });
  indicator.menu.close();

  settings.set_string("visibility-mode", "always");
  snapshot("inactive", "clean");
  assertScenario("idle");
  await shot("always-idle-indicator.png", indicatorActor(indicator), { width: 20, height: 20 });

  activateMenuAction(indicator._preferencesItem);
  let window = null;
  for (let i = 0; i < 60; i++) {
    await Scripting.sleep(100);
    window = global.get_window_actors().map(actor => actor.meta_window).find(candidate => candidate?.get_title() === title) ?? null;
    if (window) break;
  }
  const preferences = requireValue(window, "Preferences window did not map; cannot capture preferences");
  const settledFrame = requireValue(await settleCleanDesktop(preferences), "Preferences frame did not settle");
  const prefSize = await captureWindowPng(preferences, out("preferences.png"));
  assert(prefSize.width === settledFrame.width && prefSize.height === settledFrame.height,
    `Preferences capture did not use the settled frame bounds: ${prefSize.width}x${prefSize.height}`);
  assert(!Main.overview.visible && !Main.messageTray.visible, "Shell overlay appeared during preferences capture");
  assert(prefSize.width >= 400 && prefSize.height >= 300, `Preferences window bounds too small: ${prefSize.width}x${prefSize.height}`);
  GLib.file_set_contents(out("preferences.json"), JSON.stringify(prefSize));
  smokeCheckpoint(`Captured preferences.png (${prefSize.width}x${prefSize.height})`);
  const margin = 48;
  const frame = preferences.get_frame_rect();
  const docX = Math.max(0, frame.x - margin);
  const docY = Math.max(0, frame.y - margin);
  await contextualShot("doc-preferences.png", {
    x: docX, y: docY,
    width: Math.min(global.stage.width - docX, frame.width + margin * 2),
    height: Math.min(global.stage.height - docY, frame.height + margin * 2),
  });
  preferences.delete(global.get_current_time());
  disableExtension();
  await waitForIndicatorPresence(false);
  markSmokeCompleted();
}

export function finish() { console.info(`${UUID} screenshot capture finished`); }
